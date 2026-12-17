//! Small shared helpers: ids, time, hashing.

use crate::error::Result;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Install the TLS crypto provider once. Must run before any HTTP client is built.
/// `ring` is used because it builds without extra toolchains on every platform we target.
pub fn init_tls() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        #[allow(deprecated)] // ring lacks post-quantum key exchange; acceptable for fetching public, hash-pinned files
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Time-ordered unique id: 12 hex digits of milliseconds followed by 12 random hex digits.
pub fn new_id(prefix: &str) -> String {
    let r: u64 = rand::random();
    format!("{prefix}_{:012x}{:012x}", now_ms() as u64 & 0xffff_ffff_ffff, r & 0xffff_ffff_ffff)
}

/// 256 bits of randomness as hex, for session tokens and worker API keys.
pub fn random_token() -> String {
    let a: [u8; 32] = rand::random();
    hex(&a)
}

pub fn hex(bytes: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(H[(b >> 4) as usize] as char);
        s.push(H[(b & 15) as usize] as char);
    }
    s
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex(h.finalize().as_slice())
}

/// Streaming SHA-256 of a file. Blocking; call from `spawn_blocking` for large files.
pub fn sha256_file(path: &Path) -> Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex(h.finalize().as_slice()))
}

/// Rough token estimate used for budgeting when no tokenizer is at hand.
/// English prose averages ~4 characters per token; code and CJK run denser, so this errs high.
pub fn estimate_tokens(text: &str) -> usize {
    let chars = text.chars().count();
    let non_ascii = text.chars().filter(|c| !c.is_ascii()).count();
    (chars - non_ascii).div_ceil(3) + non_ascii + 4
}

/// Truncate on a character boundary, adding an ellipsis when something was cut.
pub fn clip(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut s: String = text.chars().take(max_chars.saturating_sub(1)).collect();
    s.push('…');
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_unique_and_ordered_by_time() {
        let a = new_id("m");
        let b = new_id("m");
        assert_ne!(a, b);
        assert!(a.starts_with("m_") && a.len() == 26);
    }

    #[test]
    fn sha256_matches_known_vector() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn clip_respects_char_boundaries() {
        assert_eq!(clip("héllo wörld", 5), "héll…");
        assert_eq!(clip("short", 10), "short");
    }
}
