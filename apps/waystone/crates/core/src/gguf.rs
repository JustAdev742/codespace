//! Minimal GGUF header reader.
//!
//! Waystone never trusts a file name to know what a model is. For catalog models the manifest
//! is authoritative; for models the user imports, the facts shown in the UI (architecture,
//! parameter label, trained context length, licence, quantisation) are read from the file itself.
//! Only the metadata section is parsed; tensor data is never loaded here.

use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{BufReader, Read};
use std::path::Path;

const MAX_STRING: u64 = 16 << 20; // chat templates and token lists can be large, but not this large
const MAX_KV: u64 = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct GgufInfo {
    pub version: u32,
    pub tensor_count: u64,
    pub name: Option<String>,
    pub architecture: Option<String>,
    pub size_label: Option<String>,
    pub license: Option<String>,
    pub basename: Option<String>,
    pub quantized_by: Option<String>,
    pub file_type: Option<u32>,
    pub context_length: Option<u64>,
    pub block_count: Option<u64>,
    pub embedding_length: Option<u64>,
    pub head_count: Option<u64>,
    pub head_count_kv: Option<u64>,
    /// Width of one attention head's keys and of its values, when the file states them
    /// (they need not equal embedding_length / head_count).
    pub key_length: Option<u64>,
    pub value_length: Option<u64>,
    /// Hybrid models: one layer in every `full_attention_interval` keeps full attention and
    /// the rest are recurrent, with a state that does not grow with the context.
    pub full_attention_interval: Option<u64>,
    /// Hybrid models that list it per layer instead: how many layers are not recurrent.
    pub attention_layers: Option<u64>,
    /// Extra next-token-prediction layers at the end of the stack (MTP heads).
    pub nextn_predict_layers: Option<u64>,
    pub sliding_window: Option<u64>,
    pub has_chat_template: bool,
    pub vocab_size: Option<u64>,
}

#[derive(Debug, Clone)]
enum Value {
    U(u64),
    I(i64),
    Other,
    S(String),
    ArrayLen(u64),
    /// An array of booleans: how many are false.
    Bools { falses: u64 },
}

struct Rd<R: Read> {
    r: R,
}

impl<R: Read> Rd<R> {
    fn bytes<const N: usize>(&mut self) -> Result<[u8; N]> {
        let mut b = [0u8; N];
        self.r.read_exact(&mut b).map_err(|_| Error::Invalid("GGUF file is truncated".into()))?;
        Ok(b)
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.bytes()?))
    }
    fn u64(&mut self) -> Result<u64> {
        Ok(u64::from_le_bytes(self.bytes()?))
    }
    fn skip(&mut self, n: u64) -> Result<()> {
        let copied = std::io::copy(&mut (&mut self.r).take(n), &mut std::io::sink())?;
        if copied != n {
            return Err(Error::Invalid("GGUF file is truncated".into()));
        }
        Ok(())
    }
    fn string(&mut self, keep: bool) -> Result<String> {
        let len = self.u64()?;
        if len > MAX_STRING {
            return Err(Error::Invalid("GGUF string is implausibly long".into()));
        }
        if !keep {
            self.skip(len)?;
            return Ok(String::new());
        }
        let mut buf = vec![0u8; len as usize];
        self.r.read_exact(&mut buf).map_err(|_| Error::Invalid("GGUF file is truncated".into()))?;
        Ok(String::from_utf8_lossy(&buf).into_owned())
    }
    fn scalar_size(ty: u32) -> Option<u64> {
        Some(match ty {
            0 | 1 | 7 => 1,
            2 | 3 => 2,
            4 | 5 | 6 => 4,
            10 | 11 | 12 => 8,
            _ => return None,
        })
    }
    fn value(&mut self, ty: u32, keep_string: bool) -> Result<Value> {
        Ok(match ty {
            0 => Value::U(self.bytes::<1>()?[0] as u64),
            1 => Value::I(self.bytes::<1>()?[0] as i8 as i64),
            2 => Value::U(u16::from_le_bytes(self.bytes()?) as u64),
            3 => Value::I(i16::from_le_bytes(self.bytes()?) as i64),
            4 => Value::U(self.u32()? as u64),
            5 => Value::I(i32::from_le_bytes(self.bytes()?) as i64),
            6 => {
                self.bytes::<4>()?;
                Value::Other
            }
            7 => {
                self.bytes::<1>()?;
                Value::Other
            }
            8 => Value::S(self.string(keep_string)?),
            9 => {
                let inner = self.u32()?;
                let n = self.u64()?;
                if inner == 7 && n <= 1 << 20 {
                    // Per-layer flags (for example which layers are recurrent) are short.
                    let mut falses = 0u64;
                    for _ in 0..n {
                        if self.bytes::<1>()?[0] == 0 {
                            falses += 1;
                        }
                    }
                    return Ok(Value::Bools { falses });
                }
                if let Some(sz) = Self::scalar_size(inner) {
                    self.skip(sz.checked_mul(n).ok_or_else(|| Error::Invalid("GGUF array too large".into()))?)?;
                } else if inner == 8 {
                    if n > 10_000_000 {
                        return Err(Error::Invalid("GGUF array too large".into()));
                    }
                    for _ in 0..n {
                        self.string(false)?;
                    }
                } else {
                    return Err(Error::Invalid("GGUF nested arrays are not supported".into()));
                }
                Value::ArrayLen(n)
            }
            10 => Value::U(self.u64()?),
            11 => Value::I(i64::from_le_bytes(self.bytes()?)),
            12 => {
                self.bytes::<8>()?;
                Value::Other
            }
            _ => return Err(Error::Invalid(format!("GGUF value type {ty} is unknown"))),
        })
    }
}

/// Read the metadata of a GGUF file.
pub fn read_info(path: &Path) -> Result<GgufInfo> {
    let f = std::fs::File::open(path)?;
    let mut rd = Rd { r: BufReader::with_capacity(1 << 16, f) };
    if &rd.bytes::<4>()? != b"GGUF" {
        return Err(Error::Invalid("This file is not a GGUF model (wrong magic bytes).".into()));
    }
    let version = rd.u32()?;
    if !(2..=3).contains(&version) {
        return Err(Error::Invalid(format!("GGUF version {version} is not supported")));
    }
    let tensor_count = rd.u64()?;
    let kv_count = rd.u64()?;
    if kv_count > MAX_KV {
        return Err(Error::Invalid("GGUF metadata is implausibly large".into()));
    }
    let mut kv: BTreeMap<String, Value> = BTreeMap::new();
    for _ in 0..kv_count {
        let key = rd.string(true)?;
        let ty = rd.u32()?;
        // The chat template is long and we only need to know that it exists.
        let keep = key != "tokenizer.chat_template";
        let v = rd.value(ty, keep)?;
        kv.insert(key, v);
    }
    let s = |k: &str| match kv.get(k) {
        Some(Value::S(v)) if !v.is_empty() => Some(v.clone()),
        _ => None,
    };
    let u = |k: &str| match kv.get(k) {
        Some(Value::U(v)) => Some(*v),
        Some(Value::I(v)) if *v >= 0 => Some(*v as u64),
        _ => None,
    };
    let arch = s("general.architecture");
    let a = arch.clone().unwrap_or_default();
    Ok(GgufInfo {
        version,
        tensor_count,
        name: s("general.name"),
        size_label: s("general.size_label"),
        license: s("general.license"),
        basename: s("general.basename"),
        quantized_by: s("general.quantized_by"),
        file_type: u("general.file_type").map(|v| v as u32),
        context_length: u(&format!("{a}.context_length")),
        block_count: u(&format!("{a}.block_count")),
        embedding_length: u(&format!("{a}.embedding_length")),
        head_count: u(&format!("{a}.attention.head_count")),
        head_count_kv: u(&format!("{a}.attention.head_count_kv")),
        key_length: u(&format!("{a}.attention.key_length")),
        value_length: u(&format!("{a}.attention.value_length")),
        full_attention_interval: u(&format!("{a}.full_attention_interval")),
        attention_layers: match kv.get(&format!("{a}.attention.recurrent_layers")) {
            Some(Value::Bools { falses }) => Some(*falses),
            _ => None,
        },
        nextn_predict_layers: u(&format!("{a}.nextn_predict_layers")),
        sliding_window: u(&format!("{a}.attention.sliding_window")),
        has_chat_template: kv.contains_key("tokenizer.chat_template"),
        vocab_size: match kv.get("tokenizer.ggml.tokens") {
            Some(Value::ArrayLen(n)) => Some(*n),
            _ => None,
        },
        architecture: arch,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn put_str(b: &mut Vec<u8>, s: &str) {
        b.extend_from_slice(&(s.len() as u64).to_le_bytes());
        b.extend_from_slice(s.as_bytes());
    }

    fn sample() -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(b"GGUF");
        b.extend_from_slice(&3u32.to_le_bytes());
        b.extend_from_slice(&7u64.to_le_bytes()); // tensors
        b.extend_from_slice(&5u64.to_le_bytes()); // kv pairs
        put_str(&mut b, "general.architecture");
        b.extend_from_slice(&8u32.to_le_bytes());
        put_str(&mut b, "testarch");
        put_str(&mut b, "general.name");
        b.extend_from_slice(&8u32.to_le_bytes());
        put_str(&mut b, "Tiny Test");
        put_str(&mut b, "testarch.context_length");
        b.extend_from_slice(&4u32.to_le_bytes());
        b.extend_from_slice(&4096u32.to_le_bytes());
        put_str(&mut b, "tokenizer.ggml.tokens");
        b.extend_from_slice(&9u32.to_le_bytes());
        b.extend_from_slice(&8u32.to_le_bytes());
        b.extend_from_slice(&2u64.to_le_bytes());
        put_str(&mut b, "a");
        put_str(&mut b, "bc");
        put_str(&mut b, "tokenizer.chat_template");
        b.extend_from_slice(&8u32.to_le_bytes());
        put_str(&mut b, "{{ messages }}");
        b
    }

    #[test]
    fn reads_metadata() {
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(&sample()).unwrap();
        let info = read_info(f.path()).unwrap();
        assert_eq!(info.architecture.as_deref(), Some("testarch"));
        assert_eq!(info.name.as_deref(), Some("Tiny Test"));
        assert_eq!(info.context_length, Some(4096));
        assert_eq!(info.vocab_size, Some(2));
        assert!(info.has_chat_template);
        assert_eq!(info.tensor_count, 7);
    }

    #[test]
    fn reads_the_attention_layout_of_a_hybrid_model() {
        let mut b = Vec::new();
        b.extend_from_slice(b"GGUF");
        b.extend_from_slice(&3u32.to_le_bytes());
        b.extend_from_slice(&0u64.to_le_bytes());
        b.extend_from_slice(&5u64.to_le_bytes());
        put_str(&mut b, "general.architecture");
        b.extend_from_slice(&8u32.to_le_bytes());
        put_str(&mut b, "qwen4exp");
        put_str(&mut b, "qwen4exp.attention.key_length");
        b.extend_from_slice(&4u32.to_le_bytes());
        b.extend_from_slice(&256u32.to_le_bytes());
        put_str(&mut b, "qwen4exp.full_attention_interval");
        b.extend_from_slice(&4u32.to_le_bytes());
        b.extend_from_slice(&4u32.to_le_bytes());
        put_str(&mut b, "qwen4exp.attention.recurrent_layers");
        b.extend_from_slice(&9u32.to_le_bytes());
        b.extend_from_slice(&7u32.to_le_bytes());
        b.extend_from_slice(&5u64.to_le_bytes());
        b.extend_from_slice(&[1, 1, 1, 0, 0]);
        put_str(&mut b, "qwen4exp.attention.compress_ratios");
        b.extend_from_slice(&9u32.to_le_bytes());
        b.extend_from_slice(&4u32.to_le_bytes());
        b.extend_from_slice(&2u64.to_le_bytes());
        b.extend_from_slice(&0u32.to_le_bytes());
        b.extend_from_slice(&4u32.to_le_bytes());
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(&b).unwrap();
        let info = read_info(f.path()).unwrap();
        assert_eq!(info.key_length, Some(256));
        assert_eq!(info.value_length, None);
        assert_eq!(info.full_attention_interval, Some(4));
        assert_eq!(info.attention_layers, Some(2), "two layers are not recurrent");
    }

    #[test]
    fn rejects_non_gguf_and_truncated_files() {
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(b"not a model at all").unwrap();
        assert!(matches!(read_info(f.path()), Err(Error::Invalid(_))));
        let mut g = tempfile::NamedTempFile::new().unwrap();
        g.write_all(&sample()[..40]).unwrap();
        assert!(matches!(read_info(g.path()), Err(Error::Invalid(_))));
    }
}
