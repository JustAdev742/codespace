//! Hardware probe: what this device can actually run.
//!
//! Everything here is measured or read from the operating system at run time. Nothing is
//! guessed from a device name. GPU devices are whatever the bundled inference engine itself
//! reports as usable (`llama-server --list-devices`), because a GPU the engine cannot use is
//! of no interest to the router.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Gpu {
    pub name: String,
    pub description: String,
    pub total_mb: u64,
    pub free_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DeviceClass {
    Phone,
    Tablet,
    Laptop,
    Desktop,
    Workstation,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Hardware {
    pub os: String,
    pub os_version: String,
    pub arch: String,
    pub cpu_brand: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub simd: Vec<String>,
    pub ram_total_mb: u64,
    pub ram_available_mb: u64,
    pub gpus: Vec<Gpu>,
    pub battery: Option<Battery>,
    pub disk_free_mb: Option<u64>,
    /// Multi-threaded copy bandwidth in GiB/s, measured at start-up. A relative index used to
    /// estimate speed before any model is installed; see docs/MEASUREMENTS.md for its accuracy.
    pub mem_bandwidth_gibs: Option<f64>,
    pub class: DeviceClass,
}

impl Hardware {
    /// RAM the engine may plan to use right now, keeping a reserve for the OS and the app.
    pub fn usable_ram_mb(&self) -> u64 {
        let reserve = (self.ram_total_mb * 12 / 100).max(1024);
        self.ram_available_mb.saturating_sub(reserve)
    }

    /// Largest free GPU memory among usable devices, if any.
    pub fn best_gpu_free_mb(&self) -> Option<u64> {
        self.gpus.iter().map(|g| g.free_mb).max()
    }

    /// Threads to give the engine: physical cores, capped, because SMT siblings do not help
    /// memory-bound inference and on phones the efficiency cores slow the whole batch down.
    pub fn engine_threads(&self) -> usize {
        self.physical_cores.clamp(1, 16)
    }

    pub fn on_battery(&self) -> bool {
        matches!(&self.battery, Some(b) if !b.charging)
    }
}

/// Parse the output of `llama-server --list-devices`.
/// Lines look like `  Vulkan0: NVIDIA GeForce RTX 4070 (12282 MiB, 11000 MiB free)`.
pub fn parse_device_list(out: &str) -> Vec<Gpu> {
    let mut gpus = Vec::new();
    let mut in_list = false;
    for line in out.lines() {
        if line.trim_start().starts_with("Available devices") {
            in_list = true;
            continue;
        }
        if !in_list {
            continue;
        }
        let t = line.trim();
        if t.is_empty() || t == "(none)" {
            continue;
        }
        let Some((name, rest)) = t.split_once(": ") else { continue };
        let Some(open) = rest.rfind('(') else { continue };
        let desc = rest[..open].trim().to_string();
        let mem = rest[open + 1..].trim_end_matches(')');
        let mut nums = mem.split(',').filter_map(|p| p.trim().split_whitespace().next()?.parse::<u64>().ok());
        let (Some(total), Some(free)) = (nums.next(), nums.next()) else { continue };
        gpus.push(Gpu { name: name.to_string(), description: desc, total_mb: total, free_mb: free });
    }
    gpus
}

/// Ask the engine binary which accelerators it can use. Empty when the binary is missing.
pub fn engine_devices(engine_bin: &Path) -> Vec<Gpu> {
    let out = std::process::Command::new(engine_bin)
        .arg("--list-devices")
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    match out {
        Ok(o) => parse_device_list(&String::from_utf8_lossy(&o.stdout)),
        Err(_) => Vec::new(),
    }
}

fn simd_features() -> Vec<String> {
    let mut v = Vec::new();
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        for (name, on) in [
            ("sse4.2", std::arch::is_x86_feature_detected!("sse4.2")),
            ("avx", std::arch::is_x86_feature_detected!("avx")),
            ("avx2", std::arch::is_x86_feature_detected!("avx2")),
            ("fma", std::arch::is_x86_feature_detected!("fma")),
            ("f16c", std::arch::is_x86_feature_detected!("f16c")),
            ("avx512f", std::arch::is_x86_feature_detected!("avx512f")),
            ("avx512vnni", std::arch::is_x86_feature_detected!("avx512vnni")),
        ] {
            if on {
                v.push(name.to_string());
            }
        }
    }
    #[cfg(target_arch = "aarch64")]
    {
        v.push("neon".to_string());
        for (name, on) in [
            ("dotprod", std::arch::is_aarch64_feature_detected!("dotprod")),
            ("i8mm", std::arch::is_aarch64_feature_detected!("i8mm")),
            ("sve", std::arch::is_aarch64_feature_detected!("sve")),
        ] {
            if on {
                v.push(name.to_string());
            }
        }
    }
    v
}

/// Measure multi-threaded memory copy bandwidth for roughly `budget`.
///
/// Token generation on a CPU streams the whole weight file through the cores once per token,
/// so memory bandwidth, not arithmetic, is what limits speed for 4-bit models. This probe is a
/// cheap proxy for that limit.
pub fn measure_bandwidth(threads: usize, budget: Duration) -> f64 {
    const CHUNK: usize = 24 << 20;
    let threads = threads.clamp(1, 16);
    let start = Instant::now();
    let total: u64 = std::thread::scope(|s| {
        let handles: Vec<_> = (0..threads)
            .map(|i| {
                s.spawn(move || {
                    let src = vec![(i as u8).wrapping_add(1); CHUNK];
                    let mut dst = vec![0u8; CHUNK];
                    let mut copied = 0u64;
                    let t0 = Instant::now();
                    while t0.elapsed() < budget {
                        dst.copy_from_slice(&src);
                        std::hint::black_box(&mut dst);
                        copied += CHUNK as u64;
                    }
                    copied
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap_or(0)).sum()
    });
    let secs = start.elapsed().as_secs_f64().max(1e-6);
    total as f64 / secs / (1u64 << 30) as f64
}

#[cfg(target_os = "linux")]
fn battery() -> Option<Battery> {
    let dir = std::fs::read_dir("/sys/class/power_supply").ok()?;
    for e in dir.flatten() {
        let p = e.path();
        let ty = std::fs::read_to_string(p.join("type")).unwrap_or_default();
        if ty.trim() != "Battery" {
            continue;
        }
        let Ok(cap) = std::fs::read_to_string(p.join("capacity")) else { continue };
        let Ok(percent) = cap.trim().parse::<u8>() else { continue };
        let status = std::fs::read_to_string(p.join("status")).unwrap_or_default();
        let charging = matches!(status.trim(), "Charging" | "Full" | "Not charging");
        return Some(Battery { percent: percent.min(100), charging });
    }
    None
}

#[cfg(target_os = "macos")]
fn battery() -> Option<Battery> {
    // `pmset -g batt` prints e.g. "-InternalBattery-0 (id=1234)\t87%; discharging; 4:10 remaining".
    let out = std::process::Command::new("pmset").args(["-g", "batt"]).output().ok()?;
    parse_pmset(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(any(target_os = "macos", test))]
fn parse_pmset(text: &str) -> Option<Battery> {
    let line = text.lines().find(|l| l.contains("InternalBattery"))?;
    let pct_end = line.find('%')?;
    let pct_start = line[..pct_end].rfind(|c: char| !c.is_ascii_digit()).map(|i| i + 1).unwrap_or(0);
    let percent: u8 = line[pct_start..pct_end].parse().ok()?;
    let charging = !line.contains("discharging");
    Some(Battery { percent: percent.min(100), charging })
}

#[cfg(windows)]
fn battery() -> Option<Battery> {
    #[repr(C)]
    #[allow(non_snake_case)]
    struct SystemPowerStatus {
        ACLineStatus: u8,
        BatteryFlag: u8,
        BatteryLifePercent: u8,
        SystemStatusFlag: u8,
        BatteryLifeTime: u32,
        BatteryFullLifeTime: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
    }
    let mut s = SystemPowerStatus {
        ACLineStatus: 255,
        BatteryFlag: 255,
        BatteryLifePercent: 255,
        SystemStatusFlag: 0,
        BatteryLifeTime: 0,
        BatteryFullLifeTime: 0,
    };
    // SAFETY: the pointer is to a properly sized, initialised struct that lives for the call.
    let ok = unsafe { GetSystemPowerStatus(&mut s) };
    // BatteryFlag 128 = no system battery, 255 = unknown.
    if ok == 0 || s.BatteryFlag == 128 || s.BatteryFlag == 255 || s.BatteryLifePercent > 100 {
        return None;
    }
    Some(Battery { percent: s.BatteryLifePercent, charging: s.ACLineStatus == 1 })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn battery() -> Option<Battery> {
    None
}

fn disk_free_mb(dir: &Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list().ok()?;
    let dir = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    disks
        .iter()
        .filter(|d| dir.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| d.available_space() >> 20)
}

fn classify(ram_total_mb: u64, gpus: &[Gpu], battery: &Option<Battery>) -> DeviceClass {
    if cfg!(target_os = "android") || cfg!(target_os = "ios") {
        return DeviceClass::Phone;
    }
    let vram = gpus.iter().map(|g| g.total_mb).max().unwrap_or(0);
    if battery.is_some() {
        DeviceClass::Laptop
    } else if ram_total_mb >= 48_000 || vram >= 16_000 {
        DeviceClass::Workstation
    } else {
        DeviceClass::Desktop
    }
}

/// Probe the device. `data_dir` is where models are stored (for free-space reporting) and
/// `engine_bin` is the inference engine binary, if one was found.
pub fn probe(data_dir: &Path, engine_bin: Option<&Path>, measure: bool) -> Hardware {
    let mut ram_total_mb = 0;
    let mut ram_available_mb = 0;
    let mut cpu_brand = String::new();
    let mut logical = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    if let Ok(sys) = sysinfo::System::new_all() {
        ram_total_mb = sys.total_memory() >> 20;
        ram_available_mb = sys.available_memory() >> 20;
        if let Some(c) = sys.cpus().first() {
            cpu_brand = c.brand().trim().to_string();
        }
        if !sys.cpus().is_empty() {
            logical = sys.cpus().len();
        }
    }
    let physical = sysinfo::System::physical_core_count().unwrap_or(logical).max(1);
    let gpus = engine_bin.map(engine_devices).unwrap_or_default();
    let battery = battery();
    let class = classify(ram_total_mb, &gpus, &battery);
    Hardware {
        os: std::env::consts::OS.to_string(),
        os_version: sysinfo::System::long_os_version().unwrap_or_default(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_brand,
        physical_cores: physical,
        logical_cores: logical,
        simd: simd_features(),
        ram_total_mb,
        ram_available_mb,
        gpus,
        battery,
        disk_free_mb: disk_free_mb(data_dir),
        mem_bandwidth_gibs: measure.then(|| (measure_bandwidth(physical, Duration::from_millis(120)) * 10.0).round() / 10.0),
        class,
    }
}

/// Refresh only the fields that change while the app runs.
pub fn refresh(hw: &mut Hardware, data_dir: &Path) {
    if let Ok(sys) = sysinfo::System::new_all() {
        hw.ram_available_mb = sys.available_memory() >> 20;
    }
    hw.battery = battery();
    hw.disk_free_mb = disk_free_mb(data_dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_engine_device_list() {
        let out = "Available devices:\n  Vulkan0: NVIDIA GeForce RTX 4070 (12282 MiB, 11000 MiB free)\n  Vulkan1: Intel(R) UHD Graphics (770) (7900 MiB, 7000 MiB free)\n";
        let g = parse_device_list(out);
        assert_eq!(g.len(), 2);
        assert_eq!(g[0], Gpu { name: "Vulkan0".into(), description: "NVIDIA GeForce RTX 4070".into(), total_mb: 12282, free_mb: 11000 });
        assert_eq!(g[1].description, "Intel(R) UHD Graphics (770)");
        assert!(parse_device_list("Available devices:\n  (none)\n").is_empty());
        assert!(parse_device_list("garbage").is_empty());
    }

    #[test]
    fn parses_pmset_output() {
        let t = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t87%; discharging; 4:10 remaining present: true\n";
        assert_eq!(parse_pmset(t), Some(Battery { percent: 87, charging: false }));
        let t2 = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true\n";
        assert_eq!(parse_pmset(t2), Some(Battery { percent: 100, charging: true }));
        assert_eq!(parse_pmset("Now drawing from 'AC Power'\n"), None);
    }

    #[test]
    fn probe_reports_plausible_values() {
        let hw = probe(Path::new("."), None, true);
        assert!(hw.ram_total_mb > 256, "ram {}", hw.ram_total_mb);
        assert!(hw.logical_cores >= 1 && hw.physical_cores >= 1);
        assert!(hw.usable_ram_mb() <= hw.ram_available_mb);
        assert!(hw.mem_bandwidth_gibs.unwrap() > 0.1);
        assert!(hw.engine_threads() >= 1);
    }

    #[test]
    fn classifies_devices() {
        if cfg!(any(target_os = "android", target_os = "ios")) {
            return;
        }
        assert_eq!(classify(16_000, &[], &Some(Battery { percent: 50, charging: false })), DeviceClass::Laptop);
        assert_eq!(classify(16_000, &[], &None), DeviceClass::Desktop);
        assert_eq!(classify(64_000, &[], &None), DeviceClass::Workstation);
    }
}
