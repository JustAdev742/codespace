"""Component 4: CPU/GPU resource manager - workload profiles and bottleneck advice.

A profile is a *hypothesis* about how to split the laptop's shared power and
heat-pipe capacity between the Ryzen 7 250 and the RTX 5050 for one kind of
work. Nothing here claims a profile is faster: ``apex profile compare`` measures
each one on your own workload (interleaved, repeated) and reports the winner.

GPU values come from ``tuned.json``, which ``apex optimize`` writes after it has
validated a profile on this GPU. Without it the GPU part of every profile stays
stock - the suite never guesses offsets.

Why these CPU policies (mechanisms, see docs/RESEARCH.md):

* Precision Boost is the CPU's largest power/heat lever. Windows exposes it
  through the power scheme (boost mode, max processor state, EPP).
* The LOQ's CPU and GPU share heat pipes and an adapter/Dynamic Boost budget,
  so CPU watts can cost GPU clocks. ``apex model`` measures how many.
* Games are often limited by one CPU thread; turning boost off there loses
  frames. UE5 shader compiles and cooks use every core and want boost.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from .controller import Profile

TUNED_FILE = "tuned.json"
MODEL_FILE = "model.json"


@dataclass
class ResourceProfile:
    name: str
    purpose: str
    cpu: dict | None                   # CpuPolicy fields, None = leave the power scheme alone
    gpu: str = "stock"                 # stock | tuned | tuned_mem | efficiency
    why: list[str] = field(default_factory=list)


TEMPLATES: dict[str, ResourceProfile] = {p.name: p for p in [
    ResourceProfile("stock", "Windows and NVIDIA defaults", None, "stock",
                    ["Baseline for every comparison."]),
    ResourceProfile("gaming", "GPU-bound and CPU-sensitive games", {"boost_mode": 2, "max_state_pct": 100, "epp": 25},
                    "tuned",
                    ["Keeps full Precision Boost for the game's main thread.",
                     "Validated GPU offsets from 'apex optimize'."]),
    ResourceProfile("gaming_cool", "GPU-bound games where the GPU is power- or heat-limited",
                    {"boost_mode": 0, "max_state_pct": 99, "epp": 50}, "tuned",
                    ["CPU boost off: the CPU stops spiking to ~5 GHz, freeing shared heat-pipe and platform budget.",
                     "Wins only when the GPU is the limiter; 'apex advise' and 'apex profile compare' tell you."]),
    ResourceProfile("ue5_dev", "Unreal Editor, shader compiles, cooking", {"boost_mode": 2, "max_state_pct": 100,
                                                                           "min_state_pct": 5, "epp": 10},
                    "tuned_mem",
                    ["Compiles and cooks scale with all-core CPU clock: full boost, performance-leaning EPP.",
                     "GPU: memory offset only (editor viewport is rarely core-clock bound; keeps margin)."]),
    ResourceProfile("render", "Blender Cycles (OptiX/CUDA) and other GPU renders", {"boost_mode": 3, "epp": 50},
                    "tuned",
                    ["The GPU does the work; 'efficient enabled' boost keeps the CPU responsive for less heat.",
                     "For CPU (or hybrid) renders use 'max' instead."]),
    ResourceProfile("ai", "Local LLM inference (llama.cpp) and CUDA AI", {"boost_mode": 3, "epp": 40}, "tuned_mem",
                    ["Token generation is bound by VRAM bandwidth, so the memory offset matters most.",
                     "With layers on the CPU (model > 8 GB) use 'max': RAM bandwidth and CPU then decide."]),
    ResourceProfile("max", "Highest combined CPU+GPU throughput", {"boost_mode": 2, "max_state_pct": 100, "epp": 0},
                    "tuned",
                    ["Everything at full speed; the platform budget decides who gets what.",
                     "Often NOT the fastest for GPU-bound work - measure against gaming_cool."]),
    ResourceProfile("cpu_max", "All-core CPU work: compiles, cooks, compression, CPU renders",
                    {"boost_mode": 2, "max_state_pct": 100, "min_state_pct": 100, "epp": 0}, "stock",
                    ["Full boost, no clock ramp-down between bursts (min state 100%), EPP 0.",
                     "GPU left at stock: its idle power stays low and the shared budget goes to the CPU."]),
    ResourceProfile("gpu_max", "Pure GPU work: CUDA/OptiX renders, inference, GPU benchmarks",
                    {"boost_mode": 0, "max_state_pct": 90, "epp": 60}, "tuned",
                    ["CPU held well below boost so the platform budget and heat pipes favour the GPU.",
                     "Hurts anything that needs CPU speed - a hypothesis for GPU-only work, to be measured."]),
    ResourceProfile("everyday", "Everyday mixed use with the validated GPU tuning",
                    {"boost_mode": 1, "max_state_pct": 100, "epp": 40}, "tuned",
                    ["Boost enabled but not aggressive; moderate EPP.",
                     "The reference point for 'is a specialised profile worth switching to?'."]),
    ResourceProfile("efficiency", "Quiet, cool, best performance per watt (Target D)",
                    {"boost_mode": 3, "max_state_pct": 99, "epp": 70}, "efficiency",
                    ["GPU clock cap from the optimiser's perf/W sweep (at least 90% of peak).",
                     "CPU max state 99% (on most systems this stops boost) and efficiency-leaning EPP."]),
]}


def load_json(path: Path) -> dict | None:
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return None


def save_tuned(state_dir: Path, optimizer_result: dict) -> Path | None:
    """Keep the validated profile (and perf/W choice) for the resource profiles."""
    if optimizer_result.get("status") != "ok":
        return None
    eff = (optimizer_result.get("efficiency") or {}).get("choice")
    out = {"recommended": optimizer_result["recommended"],
           "efficiency": eff["profile"] if eff else None,
           "identity": optimizer_result.get("identity"),
           "gain_pct": optimizer_result.get("gain_pct")}
    p = Path(state_dir) / TUNED_FILE
    p.write_text(json.dumps(out, indent=2, default=str))
    return p


def gpu_values(kind: str, tuned: dict | None) -> tuple[dict, str]:
    """GPU Profile fields for a template's ``gpu`` kind, and a note on where they came from."""
    if kind == "stock":
        return {}, "stock"
    if not tuned:
        return {}, "stock (no validated tuning yet - run 'apex optimize')"
    rec = tuned.get("recommended") or {}
    if kind == "tuned":
        return ({"core_offset_mhz": rec.get("core_offset_mhz", 0), "mem_offset_mhz": rec.get("mem_offset_mhz", 0),
                 "gpu_clock_max_mhz": rec.get("gpu_clock_max_mhz")}, "validated by 'apex optimize'")
    if kind == "tuned_mem":
        return {"mem_offset_mhz": rec.get("mem_offset_mhz", 0)}, "memory offset validated by 'apex optimize'"
    if kind == "efficiency":
        eff = tuned.get("efficiency")
        if not eff:
            return {}, "stock (the optimiser's perf/W sweep did not run)"
        return ({"core_offset_mhz": eff.get("core_offset_mhz", 0), "mem_offset_mhz": eff.get("mem_offset_mhz", 0),
                 "gpu_clock_max_mhz": eff.get("gpu_clock_max_mhz")}, "perf/W choice from 'apex optimize'")
    raise ValueError(kind)


def all_names() -> list[str]:
    from .evidence import GOALS
    return list(GOALS) + list(TEMPLATES)


def build(name: str, state_dir: Path, cpu_available: bool = True) -> tuple[Profile, list[str]]:
    """Turn a template, or a goal profile resolved from measured evidence, into a
    controller Profile (GPU fields + ``cpu`` policy)."""
    from .evidence import GOALS, resolve
    if name in GOALS:
        res = resolve(name, state_dir)
        prof, notes = _build_template(res.candidate, state_dir, cpu_available)
        return prof, [f"{res.title} -> '{res.candidate}' [{res.status}]: {res.reason}", *notes]
    if name not in TEMPLATES:
        raise KeyError(f"unknown profile '{name}' (choose from {', '.join(all_names())})")
    return _build_template(name, state_dir, cpu_available)


def _build_template(name: str, state_dir: Path, cpu_available: bool) -> tuple[Profile, list[str]]:
    t = TEMPLATES[name]
    gpu, src = gpu_values(t.gpu, load_json(Path(state_dir) / TUNED_FILE))
    notes = [f"GPU: {src}"]
    cpu = t.cpu if cpu_available else None
    if t.cpu and not cpu_available:
        notes.append("CPU: power-scheme control unavailable here (Windows only) - CPU left alone")
    elif cpu:
        notes.append("CPU: temporary power scheme 'APEX " + name + "' (your schemes are never edited)")
    return Profile(name, cpu=cpu, **{k: v for k, v in gpu.items() if v is not None}), notes


# -------------------------------------------------------------------- advice
def advise(summary: dict, samples=None, model_fit: dict | None = None, vram_total_mib: float | None = None) -> dict:
    """Classify what limits a captured workload and say what would help.

    ``summary`` is :func:`telemetry.summarize` output; ``samples`` (optional) add
    CPU metrics from HWiNFO / Windows counters (``cpu_max_core_util_pct``,
    ``cpu_package_w``) and the shared-budget check.
    """
    from . import model as _model
    util = summary.get("util_gpu_avg_pct") or 0
    lim = summary.get("limiter")
    power_frac = summary.get("power_limited_frac") or 0
    thermal_frac = summary.get("thermal_limited_frac") or 0
    cpu_core = cpu_pkg = None
    if samples:
        def avg(key):
            xs = [v for v in (_model._get(s, key) for s in samples) if isinstance(v, (int, float))]
            return sum(xs) / len(xs) if xs else None
        cpu_core = avg("cpu_max_core_util_pct")
        cpu_pkg = avg("cpu_package_w") or avg("cpu_ppt_w")
    vram = max((m for m in (_model._get(s, "mem_used_mib") for s in samples or []) if m), default=None)
    findings, actions, profile = [], [], None

    if vram and vram_total_mib and vram >= 0.95 * vram_total_mib:
        findings.append(f"VRAM nearly full ({vram:.0f} of {vram_total_mib:.0f} MiB): stutter from paging over PCIe")
        actions += ["Games/UE5: lower texture pool / texture quality one step; use DLSS (renders at lower internal "
                    "resolution, smaller render targets)",
                    "LLMs: smaller quantisation or fewer GPU layers (-ngl), quantised KV cache (-ctk q8_0 -ctv q8_0)"]

    if util >= 90:
        if lim == "thermal" or thermal_frac > 0.2:
            findings.append("GPU-bound and thermally limited")
            profile = "gaming_cool"
            actions += ["Profile 'gaming_cool' (CPU boost off frees shared heat-pipe capacity)",
                        "A clock cap from 'apex optimize' (lower voltage, same sustained clock)",
                        "Cooling: raised rear, clean fans, Lenovo Performance mode (Fn+Q)"]
        elif lim == "power" or power_frac > 0.5:
            findings.append("GPU-bound at its power limit")
            profile = "gaming_cool"
            actions += ["Memory offset (more work per watt; validated by 'apex optimize')",
                        "Clock cap / perf-per-watt point: same clocks at lower voltage",
                        "If the shared budget check below fires, CPU boost off gives the GPU those watts"]
        else:
            findings.append("GPU-bound, not limited by power or temperature (voltage/clock ceiling)")
            profile = "gaming"
            actions += ["Core + memory offsets are the only remaining lever ('apex optimize')",
                        "DLSS Quality/Balanced: the biggest real gain at the same image size"]
    elif cpu_core is not None and cpu_core >= 85:
        findings.append(f"CPU-bound: busiest core at {cpu_core:.0f}% while the GPU waits ({util:.0f}% busy)")
        profile = "gaming"
        actions += ["Keep CPU boost on (profile 'gaming'); avoid 'gaming_cool' here",
                    "Lower CPU-heavy settings (view distance, crowd density, physics); DLSS will NOT help",
                    "Frame generation raises displayed FPS but not simulation rate or latency",
                    "UE5: profile with 'stat unit' - Game vs Draw thread; reduce draw calls (HISM, Nanite)"]
    elif util < 80:
        findings.append(f"neither GPU ({util:.0f}%) nor one CPU core is saturated: frame cap, V-Sync, streaming/IO "
                        "or engine stalls")
        actions += ["Check for an FPS cap / V-Sync; capture frame times with PresentMon ('apex lab' process capture)",
                    "UE5: 'stat streaming' / shader compile hitches - precompile PSOs, check the DDC"]

    budget = _model.shared_budget(samples) if samples else {}
    if "interpretation" in budget and budget.get("held_below_own_limit", 0) >= 10:
        findings.append("shared CPU+GPU budget: " + budget["interpretation"])
    th = (model_fit or {}).get("thermal", {}).get("gpu")
    if th and util >= 90 and (lim == "thermal" or thermal_frac > 0.2):
        findings.append(f"measured coupling: every 10 W of CPU adds {10 * th['c_per_cpu_w']:.1f} C to the GPU")
    return {"findings": findings or ["no clear limiter in this capture"], "actions": actions,
            "suggested_profile": profile, "gpu_util_avg": util, "cpu_max_core_util_avg": cpu_core,
            "cpu_package_avg_w": cpu_pkg, "limiter": lim, "shared_budget": budget}
