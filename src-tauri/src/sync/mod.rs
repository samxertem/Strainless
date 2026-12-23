//! Sync between a phone and a computer on the same network. No server and no account: the
//! devices meet directly. They are introduced once with a code shown on one of them, and
//! from then on share a secret that only the two know.

mod session;
mod store;
#[cfg(test)]
mod tests;
mod wire;

use std::fs;
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

use argon2::{Algorithm, Argon2, Params, Version};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use crate::files::data_dir;
use crate::seal::random;
use session::Me;
pub use store::Report;
use wire::{Channel, KeyId, Secret};

type Res<T> = Result<T, String>;

const TCP_PORT: u16 = 47655;
const UDP_PORT: u16 = 47654;
const QUESTION: &[u8; 12] = b"STRAINLESS?1";
const REPLY: &[u8; 12] = b"STRAINLESS!1";
const PAIRING: KeyId = [0; 16];
const DEVICES: &str = "devices.json";
/// No letters that look alike.
const CODE_LETTERS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH: usize = 10;
/// Wrong codes before a new one is needed.
/// Longer than any editor waits before it saves.
const TYPING: Duration = Duration::from_secs(5);
const MAX_WRONG: u32 = 20;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize, Deserialize, Clone)]
struct Peer {
    id: String,
    name: String,
    secret: Secret,
    address: Option<String>,
    last_sync: Option<String>,
}

/// This device's identity and the devices it knows. Next to the database but not in it:
/// a backup restored on another device must not make it believe it is this one.
#[derive(Serialize, Deserialize, Clone, Default)]
struct Devices {
    id: String,
    name: String,
    peers: Vec<Peer>,
}

#[derive(Serialize, Clone)]
pub struct PeerInfo {
    id: String,
    name: String,
    last_sync: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Invitation {
    code: String,
    /// For typing in when the devices don't find each other.
    addresses: Vec<String>,
}

#[derive(Serialize, Clone)]
struct Synced {
    peer: String,
    report: Report,
    /// The devices have just been introduced.
    paired: bool,
}

#[derive(Default)]
pub struct SyncState {
    /// One meeting at a time.
    meeting: Mutex<()>,
    devices: Mutex<()>,
    port: AtomicU16,
    invitation: Mutex<Option<(Invitation, Secret)>>,
    wrong: AtomicU32,
    /// When something was last typed here. An open note may not be saved yet, so callers wait.
    typed: Mutex<Option<Instant>>,
}

/// One failed meeting must not stop all later ones.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn key_id(secret: &Secret) -> KeyId {
    Sha256::digest([b"strainless key id".as_slice(), secret].concat())[..16].try_into().unwrap()
}

/// The code as typed, whatever the case and spacing.
fn clean_code(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_uppercase()
}

/// Slow on purpose: someone who records the connection can't try out all codes.
fn code_secret(code: &str) -> Res<Secret> {
    let mut secret = [0; 32];
    let params = Params::new(64 * 1024, 3, 1, Some(32)).map_err(err)?;
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(clean_code(code).as_bytes(), b"strainless pairing", &mut secret)
        .map_err(err)?;
    Ok(secret)
}

fn new_code() -> Res<String> {
    let letters: [u8; CODE_LENGTH] = random()?;
    let code: String = letters.iter().map(|b| CODE_LETTERS[(b % 32) as usize] as char).collect();
    Ok(format!("{}-{}", &code[..5], &code[5..]))
}

// ---------- known devices ----------

fn device_name() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "Strainless".into())
}

fn load(dir: &Path) -> Res<Devices> {
    match fs::read(dir.join(DEVICES)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(err),
        Err(e) if e.kind() == ErrorKind::NotFound => {
            let id: [u8; 16] = random()?;
            let devices = Devices { id: id.iter().map(|b| format!("{b:02x}")).collect(), name: device_name(), peers: vec![] };
            save(dir, &devices)?;
            Ok(devices)
        }
        Err(e) => Err(err(e)),
    }
}

fn save(dir: &Path, devices: &Devices) -> Res<()> {
    let partial = dir.join("devices.json.part");
    fs::write(&partial, serde_json::to_vec_pretty(devices).map_err(err)?).map_err(err)?;
    fs::rename(partial, dir.join(DEVICES)).map_err(err)
}

fn change(app: &AppHandle, edit: impl FnOnce(&mut Devices)) -> Res<()> {
    let state = app.state::<SyncState>();
    let _one = lock(&state.devices);
    let dir = data_dir(app)?;
    let mut devices = load(&dir)?;
    edit(&mut devices);
    save(&dir, &devices)
}

// ---------- commands ----------

#[derive(Serialize)]
pub struct Status {
    name: String,
    peers: Vec<PeerInfo>,
}

#[tauri::command(async)]
pub fn sync_status(app: AppHandle) -> Res<Status> {
    let devices = load(&data_dir(&app)?)?;
    let peers = devices.peers.into_iter().map(|p| PeerInfo { id: p.id, name: p.name, last_sync: p.last_sync }).collect();
    Ok(Status { name: devices.name, peers })
}

/// Called when the app starts. Listens only when there is a device to listen for.
#[tauri::command(async)]
pub fn sync_start(app: AppHandle, name: Option<String>) -> Res<()> {
    let dir = data_dir(&app)?;
    if let Some(name) = name {
        if load(&dir)?.name != name {
            change(&app, |d| d.name = name)?;
        }
    }
    if !load(&dir)?.peers.is_empty() {
        listen(&app)?;
    }
    Ok(())
}

/// Shows a code for another device to type in.
#[tauri::command(async)]
pub fn sync_invite(app: AppHandle) -> Res<Invitation> {
    let port = listen(&app)?;
    let state = app.state::<SyncState>();
    let code = new_code()?;
    let addresses = own_addresses().into_iter().map(|ip| if port == TCP_PORT { ip.to_string() } else { format!("{ip}:{port}") }).collect();
    let invitation = Invitation { code, addresses };
    let secret = code_secret(&invitation.code)?;
    state.wrong.store(0, Ordering::SeqCst);
    *lock(&state.invitation) = Some((invitation.clone(), secret));
    Ok(invitation)
}

#[tauri::command]
pub fn sync_stop_inviting(app: AppHandle) {
    *lock(&app.state::<SyncState>().invitation) = None;
}

/// Meets the device that shows `code`, for the first time.
#[tauri::command]
pub async fn sync_join(app: AppHandle, code: String, address: Option<String>) -> Res<Report> {
    apart(move || join(&app, &code, address.as_deref())).await
}

fn join(app: &AppHandle, code: &str, address: Option<&str>) -> Res<Report> {
    if clean_code(code).len() != CODE_LENGTH {
        return Err("that code isn’t complete".into());
    }
    let secret = code_secret(code)?;
    let port = listen(app)?;
    let targets = targets(address, None, PAIRING);
    meet(app, &targets, PAIRING, &secret, port, None)
}

#[tauri::command]
pub async fn sync_now(app: AppHandle, id: String) -> Res<Report> {
    apart(move || meet_again(&app, &id)).await
}

fn meet_again(app: &AppHandle, id: &str) -> Res<Report> {
    let port = listen(app)?;
    let peer = load(&data_dir(app)?)?.peers.into_iter().find(|p| p.id == id).ok_or("unknown device")?;
    let key = key_id(&peer.secret);
    meet(app, &targets(None, peer.address.as_deref(), key), key, &peer.secret, port, Some(&peer))
}

#[tauri::command]
pub fn sync_typing(app: AppHandle) {
    *lock(&app.state::<SyncState>().typed) = Some(Instant::now());
}

#[tauri::command(async)]
pub fn sync_forget(app: AppHandle, id: String) -> Res<()> {
    change(&app, |d| d.peers.retain(|p| p.id != id))
}

/// A meeting takes seconds and waits for the database step by step, which isn't allowed on the
/// threads that run commands.
async fn apart<T: Send + 'static>(work: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(err)?
}

// ---------- calling ----------

/// Typed address, then the last one that worked, then whoever answers on the network.
fn targets(typed: Option<&str>, last: Option<&str>, key: KeyId) -> Vec<SocketAddr> {
    let mut found = Vec::new();
    let mut add = |a: SocketAddr| if !found.contains(&a) { found.push(a) };
    if let Some(typed) = typed.map(str::trim).filter(|t| !t.is_empty()) {
        let with_port = if typed.contains(':') { typed.to_string() } else { format!("{typed}:{TCP_PORT}") };
        with_port.to_socket_addrs().into_iter().flatten().for_each(&mut add);
        return found;
    }
    last.and_then(|l| l.parse().ok()).into_iter().for_each(&mut add);
    discover(key).into_iter().for_each(&mut add);
    found
}

/// Asks the whole network "is the device with this key here?".
fn discover(key: KeyId) -> Vec<SocketAddr> {
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) else { return vec![] };
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(250)));
    let question = [QUESTION.as_slice(), &key].concat();
    let mut to = vec![Ipv4Addr::BROADCAST];
    for interface in if_addrs::get_if_addrs().unwrap_or_default() {
        if let if_addrs::IfAddr::V4(v4) = interface.addr {
            to.extend(v4.broadcast);
        }
    }
    let mut found = Vec::new();
    for _ in 0..4 {
        for address in &to {
            let _ = socket.send_to(&question, (*address, UDP_PORT));
        }
        let until = Instant::now() + Duration::from_millis(400);
        let mut buffer = [0; 64];
        while Instant::now() < until {
            let Ok((n, from)) = socket.recv_from(&mut buffer) else { continue };
            if n == 30 && buffer.starts_with(REPLY) && buffer[12..28] == key {
                let address = SocketAddr::new(from.ip(), u16::from_be_bytes([buffer[28], buffer[29]]));
                if !found.contains(&address) {
                    found.push(address);
                }
            }
        }
        if !found.is_empty() {
            break;
        }
    }
    found
}

fn meet(app: &AppHandle, targets: &[SocketAddr], key: KeyId, secret: &Secret, port: u16, known: Option<&Peer>) -> Res<Report> {
    let state = app.state::<SyncState>();
    let _one = lock(&state.meeting);
    let mut problem = "the other device wasn’t found; is Strainless open on it, on the same Wi-Fi?".to_string();
    for target in targets {
        let Ok(stream) = TcpStream::connect_timeout(target, Duration::from_secs(4)) else { continue };
        prepare(&stream);
        let mut channel = match Channel::connect(stream, key, secret) {
            Ok(channel) => channel,
            Err(e) if e == "refused" => {
                problem = if known.is_some() { "the other device doesn’t know this one any more; connect them again" } else { "that code doesn’t match" }.into();
                continue;
            }
            Err(e) => {
                problem = e;
                continue;
            }
        };
        let dir = data_dir(app)?;
        let devices = load(&dir)?;
        let me = Me { device_id: devices.id, name: devices.name, port, secret: None };
        let (other, report) = session::run(&mut channel, &dir, &me, true)?;
        let shared = match known {
            Some(peer) => peer.secret,
            None => other.secret.ok_or("unexpected message")?,
        };
        met(app, &other, shared, *target, &report, known.is_none())?;
        return Ok(report);
    }
    Err(problem)
}

fn prepare(stream: &TcpStream) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
}

/// Remembers the other device and tells the interface that there may be something new.
fn met(app: &AppHandle, other: &session::Hello, secret: Secret, address: SocketAddr, report: &Report, paired: bool) -> Res<()> {
    let now = tauri::async_runtime::block_on(async { store::Store::open(&data_dir(app)?).await?.now().await })?;
    change(app, |d| {
        d.peers.retain(|p| p.id != other.device_id);
        d.peers.push(Peer { id: other.device_id.clone(), name: other.name.clone(), secret, address: Some(address.to_string()), last_sync: Some(now) });
    })?;
    app.emit("synced", Synced { peer: other.name.clone(), report: report.clone(), paired }).map_err(err)
}

// ---------- being called ----------

/// Addresses to type in on the other device: the one used for the Wi-Fi first. Computers also have
/// some for virtual machines, which would only confuse.
fn own_addresses() -> Vec<IpAddr> {
    // Nothing is sent: this only asks the system which way out it would take.
    let main = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).and_then(|s| s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).and_then(|_| s.local_addr())).ok();
    if let Some(ip) = main.map(|a| a.ip()).filter(|ip| !ip.is_loopback() && !ip.is_unspecified()) {
        return vec![ip];
    }
    if_addrs::get_if_addrs().unwrap_or_default().into_iter().map(|i| i.ip()).filter(|ip| matches!(ip, IpAddr::V4(v) if !v.is_loopback() && !v.is_link_local())).collect()
}

/// Starts listening, once. Returns the port.
fn listen(app: &AppHandle) -> Res<u16> {
    let state = app.state::<SyncState>();
    let _one = lock(&state.devices);
    let port = state.port.load(Ordering::SeqCst);
    if port != 0 {
        return Ok(port);
    }
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, TCP_PORT)).or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))).map_err(err)?;
    let port = listener.local_addr().map_err(err)?.port();
    state.port.store(port, Ordering::SeqCst);

    let handle = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            match stream {
                Ok(stream) => {
                    let app = handle.clone();
                    std::thread::spawn(move || {
                        let _ = welcome(&app, stream);
                    });
                }
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
        }
    });
    if let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, UDP_PORT)) {
        let handle = app.clone();
        std::thread::spawn(move || answer_questions(&handle, &socket, port));
    }
    Ok(port)
}

fn answer_questions(app: &AppHandle, socket: &UdpSocket, port: u16) {
    let mut buffer = [0; 64];
    loop {
        let Ok((n, from)) = socket.recv_from(&mut buffer) else {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        };
        if n != 28 || !buffer.starts_with(QUESTION) {
            continue;
        }
        let key: KeyId = buffer[12..28].try_into().unwrap();
        if secret_for(app, key).is_some() {
            let reply = [REPLY.as_slice(), &key, &port.to_be_bytes()].concat();
            let _ = socket.send_to(&reply, from);
        }
    }
}

fn secret_for(app: &AppHandle, key: KeyId) -> Option<Secret> {
    if key == PAIRING {
        return lock(&app.state::<SyncState>().invitation).as_ref().map(|(_, secret)| *secret);
    }
    load(&data_dir(app).ok()?).ok()?.peers.into_iter().map(|p| p.secret).find(|s| key_id(s) == key)
}

fn welcome(app: &AppHandle, stream: TcpStream) -> Res<()> {
    prepare(&stream);
    let from = stream.peer_addr().map_err(err)?;
    let mut asked = None;
    let accepted = Channel::accept(stream, |key| {
        let secret = secret_for(app, key)?;
        asked = Some((key, secret));
        Some(secret)
    });
    let state = app.state::<SyncState>();
    let pairing = matches!(asked, Some((PAIRING, _)));
    let mut channel = match accepted {
        Ok(channel) => channel,
        Err(e) => {
            // Guessing codes: after enough wrong ones, this code is worth nothing.
            if pairing && state.wrong.fetch_add(1, Ordering::SeqCst) + 1 >= MAX_WRONG {
                sync_stop_inviting(app.clone());
            }
            return Err(e);
        }
    };
    let Some((_, secret)) = asked else { return Err("unknown device".into()) };
    // Both devices may call at the same moment; the second call then finds nothing left to do.
    let typing = lock(&state.typed).is_some_and(|t| t.elapsed() < TYPING);
    let free = match state.meeting.try_lock() {
        _ if typing => None,
        Ok(guard) => Some(guard),
        Err(TryLockError::Poisoned(e)) => Some(e.into_inner()),
        Err(TryLockError::WouldBlock) => None,
    };
    let Some(_one) = free else {
        channel.send_problem("the other device is syncing right now; try again in a moment");
        return Err("the other device is syncing right now; try again in a moment".into());
    };
    let dir: PathBuf = data_dir(app)?;
    let devices = load(&dir)?;
    let shared = if pairing { random()? } else { secret };
    let me = Me { device_id: devices.id, name: devices.name, port: state.port.load(Ordering::SeqCst), secret: pairing.then_some(shared) };
    let (other, report) = session::run(&mut channel, &dir, &me, false)?;
    if pairing {
        sync_stop_inviting(app.clone());
    }
    met(app, &other, shared, SocketAddr::new(from.ip(), other.port), &report, pairing)
}
