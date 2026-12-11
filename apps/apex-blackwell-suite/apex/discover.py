"""Component 1: hardware discovery (read-only).

Collects identity, capabilities and live telemetry from every documented
interface we can reach without changing anything:

* NVML (nvidia-ml-py): identity, power-limit constraints, clock-offset ranges,
  supported clocks, live sample.
* NVAPI (public, read-only entry points): VBIOS string, PCI IDs incl.
  revision, core count, architecture, GSP firmware, P-state 2.0 table with the
  driver's offset ranges and base voltages, thermal sensors.
* CUDA driver API: SM count, L2 size, bus width (cross-checks NVML).
* HWiNFO shared memory, if HWiNFO is running with shared memory enabled:
  CPU package power, GPU hotspot and memory junction temperature, voltage.
* The PowerShell collector (diagnostics/Collect-LOQDiagnostics.ps1) for the
  laptop side: BIOS/EC versions, machine type, memory channels, Lenovo
  firmware WMI (getters only), Secure Boot state, driver-reset history.

Then it compares the result with the reference database and writes plain-
language findings. Serial numbers and UUIDs are redacted unless asked.
"""

from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from . import gpu_db, winsys
from .backend import BackendError

COLLECTOR = Path(__file__).resolve().parent.parent / "diagnostics" / "Collect-LOQDiagnostics.ps1"
REDACT_KEYS = {"uuid", "serial", "gpu_serial", "board_serial"}


def _redact(obj, enabled: bool = True):
    if not enabled:
        return obj
    if isinstance(obj, dict):
        return {k: ("REDACTED" if k.lower() in REDACT_KEYS and obj[k] not in (None, "") else _redact(v))
                for k, v in obj.items()}
    if isinstance(obj, list):
        return [_redact(v) for v in obj]
    return obj


def _section(fn):
    try:
        return fn()
    except Exception as e:  # noqa: BLE001 - discovery must never crash
        return {"error": f"{type(e).__name__}: {e}"}


def nvml_section(backend, samples: int = 8, interval: float = 0.25) -> dict:
    ident = backend.identity()
    caps = backend.capabilities().as_dict()
    state = backend.state().as_dict()
    live = []
    for _ in range(samples):
        s = backend.sample()
        live.append({k: v for k, v in s.__dict__.items() if k != "extra"})
        time.sleep(interval)
    return {"identity": ident, "capabilities": caps, "state": state, "samples": live}


def nvapi_section() -> dict:
    if not winsys.IS_WINDOWS:
        return {"available": False, "error": "NVAPI is Windows-only"}
    from . import nvapi
    return nvapi.query_all()


def cuda_section() -> dict:
    from . import cuda
    ok, why = cuda.available()
    if not ok:
        return {"available": False, "error": why}
    with cuda.CudaBench() as cb:
        return {"available": True, **cb.info.as_dict()}


def hwinfo_section() -> dict:
    if not winsys.IS_WINDOWS:
        return {"available": False, "error": "HWiNFO shared memory is Windows-only"}
    from . import hwinfo
    src, why = hwinfo.try_source()
    if src is None:
        return {"available": False, "error": why,
                "hint": "Start HWiNFO64 (sensors-only), enable Settings > Shared Memory Support, re-run."}
    table = hwinfo.parse_table(hwinfo._read_shared_memory())
    return {"available": True, "selected": src(), "reading_count": len(table),
            "readings": [r for r in table if r.get("label")][:600]}


def collector_section(timeout: float = 300.0, redact: bool = True) -> dict:
    if not winsys.IS_WINDOWS:
        return {"available": False, "error": "collector is a Windows PowerShell script"}
    if not COLLECTOR.exists():
        return {"available": False, "error": f"missing {COLLECTOR}"}
    out_root = Path(tempfile.mkdtemp(prefix="apex-diag-"))
    args = [winsys.powershell_exe(), "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(COLLECTOR),
            "-OutputRoot", str(out_root), "-JsonOnly"]
    if not redact:
        args.append("-NoRedact")
    flags = 0x08000000 if winsys.IS_WINDOWS else 0
    p = subprocess.run(args, capture_output=True, text=True, timeout=timeout, creationflags=flags)
    jsons = sorted(out_root.glob("LOQ-Diagnostics-*/loq-diagnostics.json"))
    if not jsons:
        return {"available": False, "error": f"collector produced no JSON (exit {p.returncode}): "
                                             f"{(p.stderr or p.stdout)[-800:]}"}
    data = json.loads(jsons[-1].read_text(encoding="utf-8-sig"))
    data["_raw_folder"] = str(jsons[-1].parent)
    return {"available": True, **data}


# ----------------------------------------------------------------- analysis
def _get(d, *path, default=None):
    for p in path:
        if isinstance(d, dict):
            d = d.get(p)
        elif isinstance(d, list) and isinstance(p, int) and len(d) > p:
            d = d[p]
        else:
            return default
    return default if d is None else d


def analyse(report: dict) -> list[dict]:
    """Turn raw data into findings: {level: info|good|warn|action, topic, text}."""
    f: list[dict] = []

    def add(level, topic, text):
        f.append({"level": level, "topic": topic, "text": text})

    ident = _get(report, "nvml", "identity", default={})
    caps = _get(report, "nvml", "capabilities", default={})
    nvapi_gpu = _get(report, "nvapi", "gpus", 0, default={})
    coll = report.get("collector") or {}

    did = ident.get("pci_device_id") or _get(nvapi_gpu, "pci", "device_id")
    if did is None:
        for g in coll.get("gpus") or []:
            if _get(g, "ids", "vendor_id") == "0x10DE":
                did = _get(g, "ids", "device_id")
    idn = gpu_db.identify(did)
    if idn.get("known"):
        add("info", "silicon", f"PCI device {idn['device_id']} = {idn['product']} on {idn['chip']} "
                               f"(NVIDIA open-gpu-kernel-modules ID table).")
        if idn["chip"] == "GB207":
            add("info", "silicon", "GB207 is a different die from the RTX 5060/5070 Laptop (GB206). "
                                   "Their extra SMs do not exist on this chip, so no firmware can enable them.")
    elif did:
        add("warn", "silicon", f"Device ID {did} is not in the reference table ({idn.get('chip') or 'unknown chip'}). "
                               "Send this report so the table can be extended.")

    cores = ident.get("cuda_cores") or nvapi_gpu.get("gpu_core_count")
    sms = _get(report, "cuda", "sm_count")
    if cores:
        msg = f"{cores} CUDA cores reported"
        if sms:
            msg += f", {sms} SMs ({cores // sms if sms else '?'} per SM)"
        if cores == 2560:
            msg += " - matches the full 20-SM GB207 configuration NVIDIA ships as RTX 5050."
        add("info", "silicon", msg + ".")

    sub = ident.get("pci_subsystem_id") or _get(nvapi_gpu, "pci", "subsystem_id")
    if sub:
        add("info", "board", f"Subsystem ID {sub} (low 16 bits = board vendor; 0x17AA = Lenovo). "
                             "This plus the VBIOS version identifies the exact board/firmware variant.")
    vb = ident.get("vbios_version") or nvapi_gpu.get("vbios_version")
    if vb:
        add("info", "firmware", f"VBIOS {vb}. Keep this string: any future firmware discussion starts from it.")

    pl = caps.get("power_limit") or {}
    if pl:
        if caps.get("power_limit_adjustable"):
            add("action", "power", f"NVML reports an adjustable power limit {pl.get('min')}-{pl.get('max')} W "
                                   f"(default {pl.get('default')} W). The controller can use this range.")
        else:
            add("info", "power", f"NVML power limit is fixed at {pl.get('current')} W (min = max). On laptops the "
                                 "limit is owned by the platform (Lenovo firmware + NVIDIA Dynamic Boost), not NVML.")
    co, mo = caps.get("core_offset"), caps.get("mem_offset")
    if co:
        add("action", "clocks", f"Core clock offset available through NVML: range {co['min']}..{co['max']} MHz "
                                f"(current {co['current']}). This is the main documented control.")
    elif caps.get("core_offset_error"):
        add("warn", "clocks", f"Core offset not available via NVML: {caps['core_offset_error']}")
    if mo:
        add("action", "memory", f"Memory clock offset available: range {mo['min']}..{mo['max']} MHz. "
                                "GDDR7 bandwidth is identical on 5050/5060/5070 Laptop (384 GB/s), so memory "
                                "overclocking is the one lever that can put this GPU ahead of them in "
                                "bandwidth-bound work (LLM token generation).")

    ps20 = nvapi_gpu.get("pstates20") or {}
    for ps in ps20.get("pstates", [])[:1]:
        for c in ps.get("clocks", []):
            if c.get("editable"):
                add("info", "clocks", f"NVAPI P-state {ps['pstate']} {c['domain']} offset range "
                                      f"{c['offset_min_mhz']:g}..{c['offset_max_mhz']:g} MHz (driver-reported).")
        for v in ps.get("base_voltages", []):
            if v.get("editable") or v.get("delta_max_mv"):
                add("info", "voltage", f"Base voltage domain {v['domain']}: {v['mv']:g} mV, driver delta range "
                                       f"{v['delta_min_mv']:g}..{v['delta_max_mv']:g} mV. (Reported only - the suite "
                                       "never raises voltage.)")

    thr = ident.get("temperature_thresholds_c") or {}
    if thr:
        add("info", "thermal", "Temperature thresholds (NVML): " +
            ", ".join(f"{k} {v} C" for k, v in thr.items() if v is not None))

    gen, width = ident.get("pcie_max_gen"), ident.get("pcie_max_width")
    if gen and width:
        add("info", "pcie", f"PCIe maximum link reported by the driver: Gen{gen} x{width}. Check the current "
                            "link under load in the monitor; it drops to a lower generation at idle by design.")

    # ---- laptop side, from the PowerShell collector
    mem = coll.get("memory") or {}
    if mem.get("channel_assessment", "").startswith("SINGLE"):
        add("action", "memory", "System RAM is SINGLE-CHANNEL (one SODIMM). Adding a matching DDR5-5600 SODIMM "
                                "doubles CPU memory bandwidth - typically a large gain in CPU-bound games and "
                                "frame-time stability, and it costs no GPU headroom. Highest value-for-risk upgrade.")
    elif mem.get("channel_assessment"):
        add("good", "memory", f"System RAM: {mem.get('channel_assessment')}.")

    sec = coll.get("security") or {}
    if sec.get("testsigning"):
        add("warn", "security", "Windows test-signing is ON. Something (for example the Nvpwrcontrol v1 installer) "
                                "enabled it. Turn it off unless you knowingly need it: bcdedit /set testsigning off")
    if sec.get("secure_boot") is False:
        add("warn", "security", "Secure Boot is OFF. Nothing in this suite needs that; re-enable it in BIOS setup.")
    sw = coll.get("software") or {}
    if sw.get("nvpwr_service") or sw.get("nvpwr_driver_file") or sw.get("nvpwr_root_cert"):
        add("warn", "security", "Nvpwrcontrol remnants found (service/driver/certificate). See docs/RESEARCH.md "
                                "section on Nvpwrcontrol for why the suite excludes it and how to remove them.")

    lw = coll.get("lenovo_wmi") or {}
    gm = _get(lw, "getters", "LENOVO_GPU_METHOD", default={})
    ctgp = gm.get("GPU_Get_cTGP_PowerLimit") or {}
    ppab = gm.get("GPU_Get_PPAB_PowerLimit") or {}
    if ctgp or ppab:
        add("info", "lenovo", f"Lenovo firmware GPU limits - cTGP current/min/max: "
                              f"{ctgp.get('Current_cTGP_PowerLimit')}/{ctgp.get('Min_cTGP_PowerLimit')}/"
                              f"{ctgp.get('Max_cTGP_PowerLimit')} W; PPAB (Dynamic Boost) current/min/max: "
                              f"{ppab.get('CurrentPPAB_PowerLimit')}/{ppab.get('MinPPAB_PowerLimit')}/"
                              f"{ppab.get('MaxPPAB_PowerLimit')} W.")
        try:
            if float(ctgp.get("Max_cTGP_PowerLimit") or 0) > float(ctgp.get("Current_cTGP_PowerLimit") or 0):
                add("action", "lenovo", "The firmware reports cTGP headroom above the current value. This is the "
                                        "OEM-sanctioned power lever (what Lenovo's own Custom mode uses). Not "
                                        "applied automatically - see docs/RESEARCH.md, path P3.")
        except (TypeError, ValueError):
            pass
    elif lw.get("classes"):
        add("info", "lenovo", f"{len(lw['classes'])} LENOVO_* WMI classes present, but no GPU power getters "
                              "answered. The LOQ may not expose cTGP/PPAB control.")
    elif coll.get("available"):
        add("info", "lenovo", "No Lenovo WMI data (run the collector as Administrator to read it).")

    ev = coll.get("driver_events") or {}
    if ev.get("display_tdr_4101_30d"):
        add("warn", "stability", f"{ev['display_tdr_4101_30d']} display driver resets (Event 4101) in the last 30 "
                                 "days at stock or with earlier tuning. Investigate before overclocking.")
    for g in coll.get("gpus") or []:
        if _get(g, "ids", "vendor_id") == "0x1002" and g.get("current_resolution"):
            add("info", "display", "The internal panel is currently driven by the AMD iGPU (hybrid/Advanced "
                                   "Optimus). For benchmarking, use dGPU-only mode or let Advanced Optimus "
                                   "switch to direct mode in full-screen games; the copy through the iGPU costs "
                                   "frames at high frame rates.")
            break
    _platform_findings(add, coll, ident)
    return f


BOOST_MODES = {0: "Disabled", 1: "Enabled", 2: "Aggressive", 3: "Efficient Enabled",
               4: "Efficient Aggressive", 5: "Aggressive At Guaranteed", 6: "Efficient Aggressive At Guaranteed"}


def _num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def _platform_findings(add, coll: dict, ident: dict) -> None:
    """Findings from the collector's 2.0 'platform' section. Every check here is a
    read of a documented Windows setting; none of them changes anything."""
    pf = coll.get("platform") or {}
    if not pf:
        return
    bar1 = _num(_get(pf, "resizable_bar", "bar1_total_mib"))
    vram = _num(ident.get("memory_total_mib"))
    if bar1:
        if bar1 <= 512:
            add("action", "pcie", f"Resizable BAR looks OFF (BAR1 = {bar1:.0f} MiB). The CPU can only map a "
                                  "256 MiB window of VRAM. Lenovo LOQ BIOS versions differ on whether ReBAR is "
                                  "exposed; check BIOS setup and update the BIOS/driver. Gains are game-specific "
                                  "(0 to ~10%), so measure with `apex lab` before and after.")
        elif vram is None or bar1 >= 0.9 * vram:
            add("good", "pcie", f"Resizable BAR is active (BAR1 = {bar1:.0f} MiB).")
    hags = _num(pf.get("hags_hwschmode"))
    if hags == 1:
        add("info", "scheduling", "Hardware-accelerated GPU scheduling is OFF. DLSS Frame Generation requires it "
                                  "ON (Settings > System > Display > Graphics). Its effect without FG is small "
                                  "and can go either way, so treat it as a measured A/B, not a default.")
    elif hags == 2:
        add("good", "scheduling", "Hardware-accelerated GPU scheduling is ON (required for DLSS Frame Generation).")

    pp = pf.get("processor_power") or {}
    boost = _num(_get(pp, "boost_mode", "ac"))
    maxs = _num(_get(pp, "max_state_pct", "ac"))
    epp = _num(_get(pp, "epp", "ac"))
    if boost == 0:
        add("action", "cpu", "CPU Precision Boost is DISABLED in the active power plan (AC). This caps the Ryzen 7 250 "
                             "at base clock - a large single-thread loss. `apex profile apply ue5_dev` (or any "
                             "profile other than efficiency) re-enables it in a separate, reversible plan.")
    elif boost is not None:
        add("info", "cpu", f"CPU boost mode (AC): {BOOST_MODES.get(int(boost), int(boost))}.")
    if maxs is not None and maxs < 100:
        add("action", "cpu", f"Maximum processor state on AC is {maxs:.0f}%. Below 100% this usually also stops boost. "
                             "Intentional for a cool/quiet profile, a performance loss otherwise.")
    if epp is not None and epp > 50:
        add("info", "cpu", f"Energy-performance preference (AC) is {epp:.0f}/100 (higher = favour efficiency). "
                           "The CPU ramps clocks more slowly; profiles set it per workload.")

    if _num(pf.get("hvci_enabled")) == 1:
        add("info", "security", "Memory Integrity (HVCI) is ON. It can cost a few percent in some games. The suite "
                                "never recommends turning it off: it is a Windows security boundary and the "
                                "difference is within the noise of most measurements. Reported for completeness.")

    whea = _num(pf.get("whea_errors_30d"))
    if whea:
        add("warn", "stability", f"{whea:.0f} WHEA hardware-error events in the last 30 days. Corrected errors can "
                                 "come from PCIe link retraining or an unstable memory/CPU setting. Resolve before "
                                 "any tuning; the optimiser treats a rising count as instability.")
    kp = _num(pf.get("kernel_power_41_30d"))
    if kp:
        add("warn", "stability", f"{kp:.0f} unexpected shutdowns (Kernel-Power 41) in the last 30 days. If any "
                                 "happened under load, the adapter, battery or a previous tuning attempt is "
                                 "suspect. APEX recovery restores stock after such a restart.")

    for d in pf.get("displays") or []:
        hz, mx = _num(d.get("refresh_hz")), _num(d.get("max_refresh_hz"))
        if hz and mx and hz < mx and mx >= 100:
            add("info", "display", f"{d.get('adapter')} runs at {hz:.0f} Hz but supports up to {mx:.0f} Hz. "
                                   "Frame-rate tests above the refresh rate need V-Sync off or VRR on.")
    online = _get(coll, "power", "battery_status", "PowerOnline")
    if online is False:
        add("warn", "power", "The laptop was on battery during collection. The GPU drops to a far lower limit "
                             "on battery; run every benchmark on the 245 W adapter.")
    if pf.get("apex_state_present"):
        add("info", "apex", "An APEX state folder exists. Run `apex recovery status` and `apex restore` before a "
                            "stock baseline, so no profile from an earlier session is still active.")


def render_markdown(report: dict) -> str:
    ident = _get(report, "nvml", "identity", default={})
    lines = ["# APEX Blackwell hardware discovery", "",
             f"Generated {report.get('generated')} - suite {report.get('suite_version')} - "
             f"redacted={report.get('redacted')}", ""]
    lines += ["## Findings", ""]
    for x in report.get("findings", []):
        lines.append(f"- **{x['level'].upper()}** [{x['topic']}] {x['text']}")
    lines += ["", "## GPU identity (NVML)", "", "| Field | Value |", "|---|---|"]
    for k, v in ident.items():
        lines.append(f"| {k} | {v} |")
    caps = _get(report, "nvml", "capabilities", default={})
    if caps:
        lines += ["", "## Control capabilities (NVML)", "", "```json", json.dumps(caps, indent=2), "```"]
    s = _get(report, "nvml", "samples", default=[])
    if s:
        lines += ["", "## Live sample", "", "```json", json.dumps(s[-1], indent=2), "```"]
    for sec in ("nvapi", "cuda", "hwinfo"):
        d = report.get(sec)
        if isinstance(d, dict) and d.get("available") is False:
            lines += ["", f"## {sec}", "", f"Unavailable: {d.get('error')}"]
    lines += ["", "Full data: discovery.json in the same folder."]
    return "\n".join(lines) + "\n"


def discover(backend=None, outdir: Path | None = None, redact: bool = True, run_collector: bool = True,
             cuda: bool = True, log=print) -> dict:
    from . import __version__
    report: dict = {"generated": dt.datetime.now().astimezone().isoformat(), "suite_version": __version__,
                    "platform": sys.platform, "redacted": redact, "admin": winsys.is_admin()}
    if backend is None:
        try:
            from .backend import NvmlBackend
            backend = NvmlBackend()
        except BackendError as e:
            report["nvml"] = {"error": str(e)}
    if backend is not None:
        log("[discover] NVML ...")
        report["nvml"] = _section(lambda: nvml_section(backend))
    log("[discover] NVAPI ...")
    report["nvapi"] = _section(nvapi_section)
    if cuda and not getattr(backend, "name", "") == "simulated":
        log("[discover] CUDA ...")
        report["cuda"] = _section(cuda_section)
    log("[discover] HWiNFO ...")
    report["hwinfo"] = _section(hwinfo_section)
    if run_collector:
        log("[discover] laptop/firmware collector (PowerShell, read-only, ~1 min) ...")
        report["collector"] = _section(lambda: collector_section(redact=redact))
    report["findings"] = analyse(report)
    report = _redact(report, redact)
    if outdir is not None:
        outdir = Path(outdir)
        outdir.mkdir(parents=True, exist_ok=True)
        (outdir / "discovery.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
        (outdir / "discovery.md").write_text(render_markdown(report), encoding="utf-8")
        log(f"[discover] wrote {outdir / 'discovery.md'} and discovery.json")
    return report
