//! An encrypted connection between two devices that share a secret (Noise NNpsk0).
//! Someone without the secret can neither read nor join in, and every connection
//! gets fresh keys. Messages are JSON or a file, cut into frames.

use std::fs::File;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;

use serde::{de::DeserializeOwned, Serialize};
use snow::TransportState;

const NOISE: &str = "Noise_NNpsk0_25519_ChaChaPoly_BLAKE2s";
const MAGIC: &[u8; 8] = b"STRNLS/1";
const FRAME: usize = 65535;
const PLAIN: usize = FRAME - 16;
/// Far more than anyone's notes; stops a broken length from filling the memory.
const MAX_MESSAGE: u64 = 512 * 1024 * 1024;

pub(crate) type Secret = [u8; 32];
/// Says which secret is meant, without telling the secret.
pub(crate) type KeyId = [u8; 16];

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub(crate) struct Channel {
    stream: TcpStream,
    noise: TransportState,
    buffer: Vec<u8>,
}

fn write_frame(stream: &mut TcpStream, bytes: &[u8]) -> Res<()> {
    stream.write_all(&(bytes.len() as u16).to_be_bytes()).and_then(|_| stream.write_all(bytes)).map_err(|_| "the connection was lost".to_string())
}

fn read_frame(stream: &mut TcpStream) -> Res<Vec<u8>> {
    let mut size = [0; 2];
    let mut read = |b: &mut [u8]| stream.read_exact(b).map_err(|_| "the connection was lost".to_string());
    read(&mut size)?;
    let mut bytes = vec![0; u16::from_be_bytes(size) as usize];
    read(&mut bytes)?;
    Ok(bytes)
}

impl Channel {
    pub(crate) fn connect(mut stream: TcpStream, id: KeyId, secret: &Secret) -> Res<Self> {
        let hello = [MAGIC.as_slice(), &id].concat();
        stream.write_all(&hello).map_err(err)?;
        let mut noise = snow::Builder::new(NOISE.parse().map_err(err)?).prologue(&hello).map_err(err)?.psk(0, secret).map_err(err)?.build_initiator().map_err(err)?;
        let mut buffer = vec![0; FRAME];
        let n = noise.write_message(&[], &mut buffer).map_err(err)?;
        write_frame(&mut stream, &buffer[..n])?;
        let answer = read_frame(&mut stream).map_err(|_| "refused".to_string())?;
        noise.read_message(&answer, &mut buffer).map_err(|_| "refused".to_string())?;
        Ok(Self { stream, noise: noise.into_transport_mode().map_err(err)?, buffer })
    }

    /// The other end. `secret_of` finds the secret for an id; without one the caller is turned away.
    pub(crate) fn accept(mut stream: TcpStream, secret_of: impl FnOnce(KeyId) -> Option<Secret>) -> Res<Self> {
        let mut hello = [0; 24];
        stream.read_exact(&mut hello).map_err(err)?;
        if &hello[..8] != MAGIC {
            return Err("not Strainless".into());
        }
        let secret = secret_of(hello[8..].try_into().unwrap()).ok_or("unknown device")?;
        let mut noise = snow::Builder::new(NOISE.parse().map_err(err)?).prologue(&hello).map_err(err)?.psk(0, &secret).map_err(err)?.build_responder().map_err(err)?;
        let mut buffer = vec![0; FRAME];
        let first = read_frame(&mut stream)?;
        noise.read_message(&first, &mut buffer).map_err(|_| "wrong code")?;
        let n = noise.write_message(&[], &mut buffer).map_err(err)?;
        write_frame(&mut stream, &buffer[..n])?;
        Ok(Self { stream, noise: noise.into_transport_mode().map_err(err)?, buffer })
    }

    fn send_frame(&mut self, plain: &[u8]) -> Res<()> {
        let n = self.noise.write_message(plain, &mut self.buffer).map_err(err)?;
        write_frame(&mut self.stream, &self.buffer[..n])
    }

    fn receive_frame(&mut self) -> Res<Vec<u8>> {
        let sealed = read_frame(&mut self.stream)?;
        let n = self.noise.read_message(&sealed, &mut self.buffer).map_err(|_| "the connection was disturbed")?;
        Ok(self.buffer[..n].to_vec())
    }

    fn send_all(&mut self, size: u64, mut from: impl Read) -> Res<()> {
        self.send_frame(&size.to_be_bytes())?;
        let mut left = size;
        let mut chunk = vec![0; PLAIN];
        while left > 0 {
            let n = left.min(PLAIN as u64) as usize;
            from.read_exact(&mut chunk[..n]).map_err(err)?;
            self.send_frame(&chunk[..n])?;
            left -= n as u64;
        }
        Ok(())
    }

    fn receive_size(&mut self) -> Res<u64> {
        let bytes: [u8; 8] = self.receive_frame()?.try_into().map_err(|_| "unexpected message")?;
        Ok(u64::from_be_bytes(bytes))
    }

    fn receive_all(&mut self, size: u64, mut to: impl Write) -> Res<()> {
        let mut left = size;
        while left > 0 {
            let part = self.receive_frame()?;
            if part.is_empty() || part.len() as u64 > left {
                return Err("unexpected message".into());
            }
            to.write_all(&part).map_err(err)?;
            left -= part.len() as u64;
        }
        Ok(())
    }

    pub(crate) fn send<T: Serialize>(&mut self, message: &T) -> Res<()> {
        let bytes = serde_json::to_vec(&Ok::<_, String>(message)).map_err(err)?;
        self.send_all(bytes.len() as u64, bytes.as_slice())
    }

    /// Tells the other device why this one stops. It gets the reason instead of its next message.
    pub(crate) fn send_problem(&mut self, reason: &str) {
        if let Ok(bytes) = serde_json::to_vec(&Err::<(), _>(reason)) {
            let _ = self.send_all(bytes.len() as u64, bytes.as_slice());
        }
    }

    pub(crate) fn receive<T: DeserializeOwned>(&mut self) -> Res<T> {
        let size = self.receive_size()?;
        if size > MAX_MESSAGE {
            return Err("unexpected message".into());
        }
        let mut bytes = Vec::new();
        self.receive_all(size, &mut bytes)?;
        serde_json::from_slice::<Result<T, String>>(&bytes).map_err(err)?
    }

    pub(crate) fn send_file(&mut self, path: &Path) -> Res<()> {
        let file = File::open(path).map_err(err)?;
        let size = file.metadata().map_err(err)?.len();
        self.send_all(size, file)
    }

    pub(crate) fn receive_file(&mut self, path: &Path) -> Res<()> {
        let size = self.receive_size()?;
        let mut file = std::io::BufWriter::new(File::create(path).map_err(err)?);
        self.receive_all(size, &mut file)?;
        file.flush().map_err(err)
    }
}
