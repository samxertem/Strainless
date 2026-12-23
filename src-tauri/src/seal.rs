//! Backups with a password. The password becomes a key with Argon2id (slow on purpose, so
//! guessing is expensive), and the zip is encrypted in chunks with XChaCha20-Poly1305 in the
//! STREAM construction: a chunk that was changed, moved or cut off is noticed.
//!
//! File: MAGIC, memory, passes, lanes (u32 LE each), salt (16), nonce (19), then the chunks.

use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::stream::{DecryptorBE32, EncryptorBE32};
use chacha20poly1305::{KeyInit, XChaCha20Poly1305};
use serde::{Deserialize, Serialize};

const MAGIC: &[u8; 16] = b"STRAINLESS-LOCK1";
const SALT: usize = 16;
const NONCE: usize = 19;
const HEADER: usize = MAGIC.len() + 12 + SALT + NONCE;
const CHUNK: usize = 64 * 1024;
const TAG: usize = 16;

/// Told apart by the interface, which then asks for the password.
pub(crate) const NEEDS_PASSWORD: &str = "needs-password";
pub(crate) const WRONG_PASSWORD: &str = "wrong-password";

/// How hard the password is to guess. Stored in the file, so it can be raised later.
const MEMORY_KIB: u32 = 64 * 1024;
const PASSES: u32 = 3;
const LANES: u32 = 1;

/// A key made from a password. This is what a device remembers, never the password itself.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Key {
    memory: u32,
    passes: u32,
    lanes: u32,
    salt: [u8; SALT],
    key: [u8; 32],
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub(crate) fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(err)?;
    Ok(bytes)
}

impl Key {
    pub(crate) fn new(password: &str) -> Result<Self, String> {
        Self::derive(password, MEMORY_KIB, PASSES, LANES, random()?)
    }

    fn derive(password: &str, memory: u32, passes: u32, lanes: u32, salt: [u8; SALT]) -> Result<Self, String> {
        let params = Params::new(memory, passes, lanes, Some(32)).map_err(err)?;
        let mut key = [0; 32];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(password.as_bytes(), &salt, &mut key)
            .map_err(err)?;
        Ok(Self { memory, passes, lanes, salt, key })
    }

    fn same_origin(&self, other: &Header) -> bool {
        (self.memory, self.passes, self.lanes, self.salt) == (other.memory, other.passes, other.lanes, other.salt)
    }
}

struct Header {
    memory: u32,
    passes: u32,
    lanes: u32,
    salt: [u8; SALT],
    nonce: [u8; NONCE],
}

pub(crate) fn is_sealed(path: &Path) -> bool {
    let mut start = [0; MAGIC.len()];
    File::open(path).and_then(|mut f| f.read_exact(&mut start)).is_ok() && &start == MAGIC
}

/// Fills `buffer` as far as the file goes.
fn read_chunk(from: &mut impl Read, buffer: &mut [u8]) -> Result<usize, String> {
    let mut filled = 0;
    while filled < buffer.len() {
        match from.read(&mut buffer[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => return Err(err(e)),
        }
    }
    Ok(filled)
}

pub(crate) fn seal(source: &Path, dest: &Path, key: &Key) -> Result<(), String> {
    let nonce: [u8; NONCE] = random()?;
    let mut out = BufWriter::new(File::create(dest).map_err(err)?);
    out.write_all(MAGIC).map_err(err)?;
    for n in [key.memory, key.passes, key.lanes] {
        out.write_all(&n.to_le_bytes()).map_err(err)?;
    }
    out.write_all(&key.salt).map_err(err)?;
    out.write_all(&nonce).map_err(err)?;

    let mut cipher = EncryptorBE32::from_aead(XChaCha20Poly1305::new(&key.key.into()), nonce.as_ref().into());
    let mut input = BufReader::new(File::open(source).map_err(err)?);
    let mut chunk = vec![0; CHUNK];
    let mut size = read_chunk(&mut input, &mut chunk)?;
    let mut next = vec![0; CHUNK];
    loop {
        let next_size = if size == CHUNK { read_chunk(&mut input, &mut next)? } else { 0 };
        if next_size == 0 {
            out.write_all(&cipher.encrypt_last(&chunk[..size]).map_err(err)?).map_err(err)?;
            break;
        }
        out.write_all(&cipher.encrypt_next(&chunk[..size]).map_err(err)?).map_err(err)?;
        std::mem::swap(&mut chunk, &mut next);
        size = next_size;
    }
    out.flush().map_err(err)?;
    out.into_inner().map_err(err)?.sync_all().map_err(err)
}

fn read_header(input: &mut impl Read) -> Result<Header, String> {
    let mut bytes = [0; HEADER];
    input.read_exact(&mut bytes).map_err(err)?;
    let at = MAGIC.len();
    let number = |i: usize| u32::from_le_bytes(bytes[at + i * 4..at + i * 4 + 4].try_into().unwrap());
    let header = Header {
        memory: number(0),
        passes: number(1),
        lanes: number(2),
        salt: bytes[at + 12..at + 12 + SALT].try_into().unwrap(),
        nonce: bytes[at + 12 + SALT..].try_into().unwrap(),
    };
    // A made-up file could ask for gigabytes of memory.
    if header.memory > 512 * 1024 || header.passes > 16 || header.lanes > 8 {
        return Err("this backup is damaged".into());
    }
    Ok(header)
}

/// Opens a sealed file into `dest`, with the password or the key this device remembers.
/// Returns the key that worked.
pub(crate) fn unseal(source: &Path, dest: &Path, password: Option<&str>, remembered: Option<&Key>) -> Result<Key, String> {
    let mut input = BufReader::new(File::open(source).map_err(err)?);
    let header = read_header(&mut input)?;
    let key = match (password, remembered) {
        (Some(p), _) => Key::derive(p, header.memory, header.passes, header.lanes, header.salt)?,
        (None, Some(k)) if k.same_origin(&header) => k.clone(),
        _ => return Err(NEEDS_PASSWORD.into()),
    };
    let result = unseal_chunks(&mut input, dest, &key, &header);
    if result.is_err() {
        let _ = fs::remove_file(dest);
    }
    result.map(|()| key)
}

fn unseal_chunks(input: &mut impl Read, dest: &Path, key: &Key, header: &Header) -> Result<(), String> {
    let mut cipher = DecryptorBE32::from_aead(XChaCha20Poly1305::new(&key.key.into()), header.nonce.as_ref().into());
    let mut out = BufWriter::new(File::create(dest).map_err(err)?);
    let mut chunk = vec![0; CHUNK + TAG];
    let mut size = read_chunk(input, &mut chunk)?;
    let mut next = vec![0; CHUNK + TAG];
    let mut first = true;
    loop {
        let next_size = if size == chunk.len() { read_chunk(input, &mut next)? } else { 0 };
        let failed = if first { WRONG_PASSWORD } else { "this backup is damaged" };
        if next_size == 0 {
            out.write_all(&cipher.decrypt_last(&chunk[..size]).map_err(|_| failed)?).map_err(err)?;
            break;
        }
        out.write_all(&cipher.decrypt_next(&chunk[..size]).map_err(|_| failed)?).map_err(err)?;
        std::mem::swap(&mut chunk, &mut next);
        size = next_size;
        first = false;
    }
    out.flush().map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("strainless-seal-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Cheap to compute, so the tests stay quick.
    fn quick(password: &str) -> Key {
        Key::derive(password, 64, 1, 1, random().unwrap()).unwrap()
    }

    #[test]
    fn opens_again_with_the_password_or_the_remembered_key() {
        let d = dir("roundtrip");
        let key = quick("çay ve simit");
        for size in [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 3 * CHUNK] {
            let plain: Vec<u8> = (0..size).map(|i| (i * 7 % 251) as u8).collect();
            fs::write(d.join("a"), &plain).unwrap();
            seal(&d.join("a"), &d.join("b"), &key).unwrap();
            assert!(is_sealed(&d.join("b")) && !is_sealed(&d.join("a")));
            unseal(&d.join("b"), &d.join("c"), Some("çay ve simit"), None).unwrap();
            assert!(fs::read(d.join("c")).unwrap() == plain, "size {size}");
            unseal(&d.join("b"), &d.join("c"), None, Some(&key)).unwrap();
            assert!(fs::read(d.join("c")).unwrap() == plain, "size {size}");
        }
    }

    #[test]
    fn asks_for_a_password_and_notices_a_wrong_one() {
        let d = dir("wrong");
        fs::write(d.join("a"), "secret diary").unwrap();
        seal(&d.join("a"), &d.join("b"), &quick("right")).unwrap();
        let open = |password, key: Option<&Key>| unseal(&d.join("b"), &d.join("c"), password, key).err().unwrap();
        assert_eq!(open(None, None), NEEDS_PASSWORD);
        assert_eq!(open(None, Some(&quick("right"))), NEEDS_PASSWORD, "another salt is another key");
        assert_eq!(open(Some("wrong"), None), WRONG_PASSWORD);
        assert!(!d.join("c").exists(), "nothing half-opened is left behind");
        assert!(!fs::read(d.join("b")).unwrap().windows(6).any(|w| w == b"secret"));
    }

    #[test]
    fn notices_changed_and_missing_parts() {
        let d = dir("damaged");
        fs::write(d.join("a"), vec![5; 3 * CHUNK]).unwrap();
        let key = quick("p");
        seal(&d.join("a"), &d.join("b"), &key).unwrap();
        let good = fs::read(d.join("b")).unwrap();
        let mut changed = good.clone();
        changed[HEADER + CHUNK + TAG + 9] ^= 1;
        let cut = good[..HEADER + 2 * (CHUNK + TAG)].to_vec();
        for bad in [changed, cut] {
            fs::write(d.join("b"), bad).unwrap();
            assert_eq!(unseal(&d.join("b"), &d.join("c"), None, Some(&key)).err().unwrap(), "this backup is damaged");
        }
        let mut greedy = good;
        greedy[MAGIC.len()..MAGIC.len() + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        fs::write(d.join("b"), greedy).unwrap();
        assert!(unseal(&d.join("b"), &d.join("c"), Some("p"), None).is_err());
    }
}
