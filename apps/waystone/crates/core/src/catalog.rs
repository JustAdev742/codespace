//! The model catalog: what Waystone can install, where it comes from, and how to check it.
//!
//! The catalog is compiled into the app. Each entry names the upstream model it packages, who
//! published and who quantised it, its licence, and exactly one file pinned to a repository
//! revision and a SHA-256. Waystone's tier names (Pebble, Cobble, Boulder, Summit) are roles in
//! the product; the weights are the upstream publishers' work and are always credited as such.

use crate::error::{Error, Result};
use crate::hardware::Hardware;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

const BUILTIN: &str = include_str!("../../../models/catalog.json");

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    /// Phones and tablets.
    Pebble,
    /// Laptops.
    Cobble,
    /// Desktops.
    Boulder,
    /// Workstations and large GPUs.
    Summit,
    /// Helper models (embeddings), not chat models.
    Tool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Chat,
    Embed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CatalogFile {
    pub repo: String,
    pub revision: String,
    pub name: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CatalogModel {
    pub id: String,
    pub tier: Tier,
    pub role: Role,
    /// Waystone's product name for this slot.
    pub name: String,
    /// The upstream model this file contains.
    pub base: String,
    pub publisher: String,
    pub packager: String,
    pub license: String,
    pub params_b: f64,
    pub active_params_b: Option<f64>,
    pub quant: String,
    pub architecture: String,
    pub context_max: u32,
    pub default_ctx: u32,
    pub kv_bytes_per_token: u64,
    pub capabilities: Vec<String>,
    pub file: CatalogFile,
    /// Generation speed relative to a 4-bit model of the same file size (measured; 1.0 = same).
    pub speed_factor: f64,
    /// Whether this project has run the model on its own test hardware.
    pub measured_here: bool,
    pub summary: String,
    /// How the model is told how much to reason (absent: an on/off switch with a budget).
    #[serde(default)]
    pub reasoning: crate::engine::ReasoningControl,
    /// The publisher's recommended sampling, for models documented to need it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sampling: Option<crate::engine::Sampling>,
    /// Set for a model beside its tier's main line: "lite", "ternary", "moe" or "reasoning".
    /// The set suggested for a device is drawn from the main line only, so what a model is
    /// called never decides what the app recommends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
}

impl CatalogModel {
    pub fn can(&self, capability: &str) -> bool {
        self.capabilities.iter().any(|c| c == capability)
    }

    /// Size for ordering models by capability before any are measured. A mixture-of-experts
    /// model is counted as the geometric mean of its total and active parameters, a common
    /// rule of thumb for the dense model it compares with; calibration replaces the guess.
    pub fn effective_params_b(&self) -> f64 {
        match self.active_params_b {
            Some(active) if active > 0.0 && active < self.params_b => (active * self.params_b).sqrt(),
            _ => self.params_b,
        }
    }

    /// Bytes of weights streamed per generated token (smaller for mixture-of-experts models,
    /// where only the active experts are read).
    pub fn bytes_per_token(&self) -> u64 {
        match self.active_params_b {
            Some(active) if self.params_b > 0.0 => (self.file.bytes as f64 * (active / self.params_b).clamp(0.05, 1.0) * 1.3) as u64,
            _ => self.file.bytes,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub version: u32,
    pub updated: String,
    pub host: String,
    pub note: String,
    pub models: Vec<CatalogModel>,
}

impl Catalog {
    pub fn builtin() -> &'static Catalog {
        static CATALOG: OnceLock<Catalog> = OnceLock::new();
        CATALOG.get_or_init(|| serde_json::from_str(BUILTIN).expect("the built-in catalog is valid (checked by tests)"))
    }

    pub fn get(&self, id: &str) -> Result<&CatalogModel> {
        self.models.iter().find(|m| m.id == id).ok_or_else(|| Error::NotFound(format!("There is no model called {id} in the catalog.")))
    }

    pub fn by_sha256(&self, sha256: &str) -> Option<&CatalogModel> {
        self.models.iter().find(|m| m.file.sha256.eq_ignore_ascii_case(sha256))
    }

    /// Download URL, pinned to the manifest's revision.
    pub fn url(&self, m: &CatalogModel) -> String {
        format!("https://{}/{}/resolve/{}/{}", self.host, m.file.repo, m.file.revision, m.file.name)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Fit {
    /// Fits with room to spare.
    Good,
    /// Fits, but other apps may need to be closed and the context window is reduced.
    Tight,
    /// Does not fit in this device's memory.
    TooBig,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Assessment {
    pub fit: Fit,
    /// Memory the model needs at its default context, in MiB.
    pub need_mb: u64,
    /// Where it would run: "gpu" when it fits in usable VRAM, otherwise "cpu".
    pub device: String,
    /// Estimated tokens per second on this device (None when there is nothing to base it on).
    pub est_tps: Option<f64>,
    /// True when `est_tps` is a measurement of this model on this device, not an estimate.
    pub tps_is_measured: bool,
    pub enough_disk: bool,
    pub reason: String,
}

/// Memory needed in MiB for `bytes` of weights at `ctx` tokens (see `LoadSpec::estimate_mb`).
pub fn need_mb(bytes: u64, ctx: u32, kv_bytes_per_token: u64) -> u64 {
    let per_token = if kv_bytes_per_token > 0 { kv_bytes_per_token } else { 48 << 10 };
    (bytes >> 20) + ((ctx as u64 * per_token) >> 20) + 250
}

/// A speed measurement of some model on this device, used to estimate the speed of others.
#[derive(Debug, Clone, Copy)]
pub struct SpeedRef {
    pub bytes_per_token: u64,
    pub speed_factor: f64,
    pub gen_tps: f64,
}

/// Fixed per-token cost that does not depend on model size (sampling, threading), in seconds.
/// Fitted on the reference machine with nothing else running: milliseconds per token =
/// 2.1 + 58.9 x GiB read per token (docs/MEASUREMENTS.md, section 2.3).
const FIXED_S_PER_TOKEN: f64 = 0.0021;
/// Effective weight-streaming bandwidth as a fraction of the start-up copy-bandwidth probe:
/// 17.0 GiB/s effective (the fit above) against a median probe of 31.8 GiB/s on the same
/// quiet machine (docs/MEASUREMENTS.md, section 2.4).
const PROBE_TO_EFFECTIVE: f64 = 0.53;

/// Estimate CPU generation speed from the "bandwidth law": a token costs a fixed overhead plus
/// one pass over the weights at the machine's effective memory bandwidth.
pub fn estimate_tps(bytes_per_token: u64, speed_factor: f64, hw: &Hardware, reference: Option<SpeedRef>) -> Option<f64> {
    let gib = bytes_per_token as f64 / (1u64 << 30) as f64;
    let bandwidth = match reference {
        Some(r) if r.gen_tps > 0.0 => {
            let per_token = 1.0 / (r.gen_tps / r.speed_factor.max(0.05));
            let stream = (per_token - FIXED_S_PER_TOKEN).max(per_token * 0.2);
            (r.bytes_per_token as f64 / (1u64 << 30) as f64) / stream
        }
        _ => hw.mem_bandwidth_gibs? * PROBE_TO_EFFECTIVE,
    };
    if bandwidth <= 0.0 {
        return None;
    }
    Some(speed_factor / (FIXED_S_PER_TOKEN + gib / bandwidth))
}

/// Judge whether `m` suits this device.
pub fn assess(m: &CatalogModel, hw: &Hardware, measured_tps: Option<f64>, reference: Option<SpeedRef>) -> Assessment {
    let need = need_mb(m.file.bytes, m.default_ctx, m.kv_bytes_per_token);
    let need_min = need_mb(m.file.bytes, 2048.min(m.default_ctx), m.kv_bytes_per_token);
    // What could be used if other models were unloaded: total RAM minus the OS reserve.
    let reserve = (hw.ram_total_mb * 12 / 100).max(1024);
    let ram_budget = hw.ram_total_mb.saturating_sub(reserve);
    let gpu_free = hw.best_gpu_free_mb().unwrap_or(0);
    let on_gpu = gpu_free > 0 && need + 512 <= gpu_free;
    let (fit, reason) = if on_gpu {
        (Fit::Good, format!("Fits in GPU memory ({:.1} of {:.1} GB free).", need as f64 / 1024.0, gpu_free as f64 / 1024.0))
    } else if need + (hw.ram_total_mb / 5).max(1536) <= ram_budget {
        (Fit::Good, format!("Needs about {:.1} GB of this device's {:.0} GB of memory.", need as f64 / 1024.0, hw.ram_total_mb as f64 / 1024.0))
    } else if need_min <= ram_budget {
        (Fit::Tight, format!("Needs about {:.1} GB; it will run with a shorter context window and little room for other apps.", need_min as f64 / 1024.0))
    } else {
        (Fit::TooBig, format!("Needs about {:.1} GB but this device can spare {:.1} GB.", need_min as f64 / 1024.0, ram_budget as f64 / 1024.0))
    };
    let (est_tps, tps_is_measured) = match measured_tps {
        Some(t) => (Some(t), true),
        None if on_gpu => (None, false), // GPU speed is not predicted; it is measured after install
        None => (estimate_tps(m.bytes_per_token(), m.speed_factor, hw, reference), false),
    };
    let enough_disk = hw.disk_free_mb.map(|free| free > (m.file.bytes >> 20) + 512).unwrap_or(true);
    Assessment { fit, need_mb: need, device: if on_gpu { "gpu".into() } else { "cpu".into() }, est_tps: est_tps.map(|t| (t * 10.0).round() / 10.0), tps_is_measured, enough_disk, reason }
}

/// The tier Waystone suggests as a starting point for this device.
pub fn recommended_tier(hw: &Hardware) -> Tier {
    let ram_gb = hw.ram_total_mb as f64 / 1024.0;
    let vram_gb = hw.gpus.iter().map(|g| g.total_mb).max().unwrap_or(0) as f64 / 1024.0;
    if vram_gb >= 20.0 || ram_gb >= 40.0 {
        Tier::Summit
    } else if vram_gb >= 7.5 || ram_gb >= 14.0 {
        Tier::Boulder
    } else if ram_gb >= 7.0 {
        Tier::Cobble
    } else {
        Tier::Pebble
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::{DeviceClass, Gpu};
    use std::collections::HashSet;

    fn hw(ram_gb: u64, gpu_free_mb: Option<u64>) -> Hardware {
        Hardware {
            os: "linux".into(),
            os_version: String::new(),
            arch: "x86_64".into(),
            cpu_brand: "test".into(),
            physical_cores: 4,
            logical_cores: 8,
            simd: vec![],
            ram_total_mb: ram_gb * 1024,
            ram_available_mb: ram_gb * 1024 * 3 / 4,
            gpus: gpu_free_mb.map(|f| vec![Gpu { name: "Vulkan0".into(), description: "Test GPU".into(), total_mb: f + 500, free_mb: f }]).unwrap_or_default(),
            battery: None,
            disk_free_mb: Some(100_000),
            mem_bandwidth_gibs: Some(30.0),
            class: DeviceClass::Desktop,
        }
    }

    #[test]
    fn builtin_catalog_is_well_formed() {
        let c = Catalog::builtin();
        assert!(c.models.len() >= 8);
        let mut ids = HashSet::new();
        let mut hashes = HashSet::new();
        for m in &c.models {
            assert!(ids.insert(&m.id), "duplicate id {}", m.id);
            assert!(hashes.insert(&m.file.sha256), "duplicate hash in {}", m.id);
            assert_eq!(m.file.sha256.len(), 64, "{}", m.id);
            assert!(m.file.sha256.chars().all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase()), "{}", m.id);
            assert_eq!(m.file.revision.len(), 40, "{} must pin a full commit", m.id);
            assert!(m.file.bytes > 100 << 20, "{}", m.id);
            assert!(m.file.name.ends_with(".gguf") && !m.file.name.contains(".."), "{}", m.id);
            // Only licences that allow free redistribution and commercial use are accepted.
            assert!(matches!(m.license.as_str(), "Apache-2.0" | "MIT"), "{} has licence {}", m.id, m.license);
            assert!(!m.base.is_empty() && !m.publisher.is_empty() && !m.packager.is_empty(), "{} must credit its source", m.id);
            assert!(m.default_ctx <= m.context_max);
            // The planner sizes the context's memory from this; 0 would fall back to a guess.
            assert!(m.role == Role::Embed || m.kv_bytes_per_token > 0, "{} does not state its KV cache size", m.id);
            assert!(c.url(m).starts_with("https://huggingface.co/"));
            assert!(c.url(m).contains(&m.file.revision));
        }
        assert!(c.models.iter().any(|m| m.role == Role::Embed));
        // The main line, which recommendations come from: one dense 4-bit chat model per tier.
        let mut main_tiers = HashSet::new();
        for m in &c.models {
            match m.variant.as_deref() {
                None if m.role == Role::Chat => {
                    assert!(m.quant.starts_with("Q4") && m.active_params_b.is_none(), "{} is on the main line but is not a dense 4-bit model", m.id);
                    assert!(main_tiers.insert(format!("{:?}", m.tier)), "two main-line models in the tier of {}", m.id);
                }
                None => {}
                Some(v) => assert!(matches!(v, "lite" | "ternary" | "moe" | "reasoning"), "{} has unknown variant {v}", m.id),
            }
            if m.active_params_b.is_some() {
                assert!(m.variant.is_some(), "{} is a mixture of experts, so it is not on the main line", m.id);
            }
        }
        assert!(c.get("nope").is_err());
        let first = &c.models[0];
        assert_eq!(c.by_sha256(&first.file.sha256.to_uppercase()).unwrap().id, first.id);
    }

    #[test]
    fn assessment_follows_memory() {
        let c = Catalog::builtin();
        let small = c.get("qwen3.5-0.8b-q4km").unwrap();
        let big = c.get("qwen3.5-9b-q4km").unwrap();
        assert_eq!(assess(small, &hw(4, None), None, None).fit, Fit::Good);
        assert_eq!(assess(big, &hw(4, None), None, None).fit, Fit::TooBig);
        assert_eq!(assess(big, &hw(8, None), None, None).fit, Fit::Tight);
        assert_eq!(assess(big, &hw(16, None), None, None).fit, Fit::Good);
        let on_gpu = assess(big, &hw(8, Some(12_000)), None, None);
        assert_eq!((on_gpu.fit, on_gpu.device.as_str()), (Fit::Good, "gpu"));
        let mut low_disk = hw(16, None);
        low_disk.disk_free_mb = Some(1000);
        assert!(!assess(big, &low_disk, None, None).enough_disk);
    }

    #[test]
    fn speed_estimate_scales_with_size_and_uses_measurements() {
        let h = hw(16, None);
        let small = estimate_tps(500 << 20, 1.0, &h, None).unwrap();
        let large = estimate_tps(5 << 30, 1.0, &h, None).unwrap();
        assert!(small > large * 4.0, "{small} vs {large}");
        // With a measured reference the estimate reproduces the reference itself.
        let r = SpeedRef { bytes_per_token: 1 << 30, speed_factor: 1.0, gen_tps: 12.0 };
        let same = estimate_tps(1 << 30, 1.0, &h, Some(r)).unwrap();
        assert!((same - 12.0).abs() < 0.01, "{same}");
        let c = Catalog::builtin();
        let m = c.get("qwen3.5-2b-q4km").unwrap();
        let a = assess(m, &h, Some(11.5), None);
        assert_eq!((a.est_tps, a.tps_is_measured), (Some(11.5), true));
        let moe = c.get("qwen3.6-35b-a3b-q4km").unwrap();
        assert!(moe.bytes_per_token() < moe.file.bytes / 5, "only the active experts are read per token");
    }

    #[test]
    fn recommends_a_tier_for_the_device() {
        assert_eq!(recommended_tier(&hw(4, None)), Tier::Pebble);
        assert_eq!(recommended_tier(&hw(8, None)), Tier::Cobble);
        assert_eq!(recommended_tier(&hw(16, None)), Tier::Boulder);
        assert_eq!(recommended_tier(&hw(64, None)), Tier::Summit);
        assert_eq!(recommended_tier(&hw(8, Some(24_000))), Tier::Summit);
    }
}
