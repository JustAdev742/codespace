"""Desktop-replacement matrix: the final report the project is judged by.

Takes lab bundles (``apex lab run``) from up to three states -

* the **desktop** (Ryzen 5 5600 + RX 6700 XT),
* the **laptop at stock** (preferably the immutable baseline),
* the **laptop optimised** (one or more bundles, e.g. one per profile),

and sorts every workload into the 16 areas of the brief. Per area it reports the desktop,
stock and optimised results, the improvement, the remaining gap, power, temperature,
stability and the exact configuration, and names **what limits the laptop** in that area
with the change most likely to help.

Rules, all deliberate:

* Two results are compared only if their settings match. ``like for like`` means the
  same spec hash. ``best backend each`` means the specs match apart from the backend
  keys (Blender device, llama.cpp build, encoder, decoder): that is the comparison the
  brief asks for (each machine's fastest backend), and it is labelled as such. Anything
  else - another model, scene, resolution, frame generation - is listed as excluded.
* A difference counts only when it exceeds twice the combined standard deviation and 2%.
  With fewer than three valid runs on either side a result is marked *indicative*.
* With several optimised bundles, each workload takes the best one that is comparable
  with stock, and the report says which configuration that was.
* The bottleneck is read from the run's own telemetry first. Only when there is none is a
  prior used, and the report says "prior (not measured)".
"""
from __future__ import annotations

import math
import re
import statistics
from collections import Counter
from pathlib import Path

from .lab import spec_hash

BACKEND_KEYS = ("device_type", "backend", "encoder", "hwaccel", "device")
MIN_EFFECT = 0.02          # below 2% nobody would notice, whatever the statistics say

# key, title, workload-name pattern. A workload may belong to several areas
# (sevenzip is CPU and compression; ue5_ddc_fill_cold is UE5 and shader compilation).
AREAS = [
    ("gaming", "Gaming", r"^presentmon|^3dmark_(timespy|steel|speedway|firestrike)|^cyberpunk|^game_|_fps$"),
    ("ue5", "Unreal Engine 5", r"^ue5_"),
    ("blender", "Blender", r"^blender"),
    ("ai", "Local AI", r"^llama|^ollama|^ai_"),
    ("cpu", "CPU computation", r"^cpu_|^cinebench|^sevenzip|_cpp_rebuild$|^compile_"),
    ("gpu", "GPU computation", r"^fma$|^opencl_fma$|^stress$|^cuda_|^gpu_"),
    ("video_encode", "Video encoding", r"^video_encode"),
    ("video_decode", "Video decoding", r"^video_decode"),
    ("shaders", "Shader compilation", r"_ddc_fill|shader"),
    ("assets", "Asset processing", r"_cook$|^asset_|^texture_"),
    ("compression", "File compression", r"^sevenzip|compress|^cpu_(zlib|lzma)_"),
    ("storage", "Storage", r"^storage_"),
    ("multitask", "Multitasking", r"^multitask"),
    ("memory", "Memory bandwidth", r"^ram_bandwidth$|^bandwidth$|^opencl_bandwidth$|^membench"),
    ("rendering", "Rendering", r"^3dmark_port_royal|^blender|render"),
    ("responsiveness", "Windows responsiveness", r"latency|responsive|^app_launch"),
]
_AREA_RE = {k: re.compile(p) for k, _, p in AREAS}
TITLES = {k: t for k, t, _ in AREAS}

# What usually limits the LOQ in each area, used only when a run has no telemetry.
PRIORS = {
    "gaming": "GPU power limit",
    "ue5": "System RAM capacity",
    "blender": "GPU clock ceiling",
    "ai": "VRAM bandwidth / capacity",
    "cpu": "CPU (all cores)",
    "gpu": "GPU power limit",
    "video_encode": "Fixed-function video engine",
    "video_decode": "Fixed-function video engine",
    "shaders": "CPU (all cores)",
    "assets": "CPU (all cores)",
    "compression": "CPU (all cores)",
    "storage": "Storage",
    "multitask": "System RAM capacity",
    "memory": "System memory bandwidth",
    "rendering": "GPU clock ceiling",
    "responsiveness": "Storage",
}

# component -> (what to do, how APEX measures it, risk)
ACTIONS = {
    "System RAM capacity": (
        "Add a second 16 GB DDR5-5600 SO-DIMM (32 GB, dual channel; PSREF lists two slots)",
        "apex membench and the same lab suite before and after", "none: a reversible, user-serviceable part"),
    "System memory bandwidth": (
        "Second matching SO-DIMM for dual channel (theoretical bandwidth doubles from 44.8 to 89.6 GB/s)",
        "apex membench", "none: a reversible, user-serviceable part"),
    "VRAM capacity": (
        "Fit the working set into 8 GB: smaller quantisation or partial offload, UE texture pool and "
        "streaming budget", "apex ai plan / apex ue5 audit", "none"),
    "VRAM bandwidth / capacity": (
        "Pick the quantisation and offload split that keeps the model in VRAM; flash attention, q8 KV cache",
        "apex ai sweep", "none"),
    "GPU power limit": (
        "Lenovo Performance mode (GPU gets its Dynamic Boost share), then a clock cap that holds clocks "
        "higher per watt", "apex profile compare --goal max_gpu, apex optimize", "low: documented NVML controls"),
    "GPU temperature": (
        "Cooling first (fan mode, raised rear, clean intake), then a clock-cap profile that runs cooler",
        "apex model probe, apex optimize (perf-per-watt sweep)", "low"),
    "GPU clock ceiling": (
        "Stability-checked core and memory offsets", "apex optimize", "low: reverts on crash and on reboot"),
    "Platform power brake": (
        "Check the adapter wattage and Lenovo mode: the embedded controller is capping combined power",
        "diagnostics (adapter, EC mode) and apex lab with HWiNFO", "none"),
    "CPU (all cores)": (
        "Lenovo Performance mode and the CPU power policy measured best for this work; do not starve the CPU "
        "for GPU clocks", "apex profile compare --goal max_cpu", "none: power plans are reversible"),
    "CPU (single thread)": (
        "Power plan with aggressive boost; when a game is CPU-bound, spend the idle GPU on image quality "
        "(DLAA, higher resolution) instead of chasing clocks", "apex profile compare --goal max_gaming", "none"),
    "Fixed-function video engine": (
        "Already on dedicated hardware: core clocks barely matter. Use the encoder/decoder measured fastest",
        "apex backend video / apex backend profiles", "none"),
    "Storage": (
        "Keep the project and DDC on the internal NVMe (not OneDrive), use a Dev Drive for the UE project, "
        "add a second SSD", "apex ue5 audit (location checks)", "none"),
}


# ------------------------------------------------------------------ helpers
# Workload type -> areas; a suite line may also say {"area": "gaming"} (or a list) for its own commands.
TYPE_AREAS = {
    "presentmon": ["gaming"], "unreal": ["ue5"], "blender": ["blender", "rendering"],
    "blender_render": ["blender", "rendering"], "llama": ["ai"], "sevenzip": ["cpu", "compression"],
    "video_encode": ["video_encode"], "video_decode": ["video_decode"], "ram_bandwidth": ["memory"],
    "bandwidth": ["memory"], "opencl_bandwidth": ["memory"], "fma": ["gpu"], "opencl_fma": ["gpu"],
    "stress": ["gpu"], "storage": ["storage"], "cpu": ["cpu"], "responsiveness": ["responsiveness"],
    "multitask": ["multitask"],
}


def areas_for(name: str, spec: dict | None = None) -> list[str]:
    spec = spec or {}
    explicit = spec.get("area")
    if explicit:
        return [a for a in ([explicit] if isinstance(explicit, str) else explicit) if a in TITLES]
    out = list(TYPE_AREAS.get(spec.get("type"), []))
    out += [k for k, rx in _AREA_RE.items() if rx.search(name) and k not in out]
    return [k for k, _, _ in AREAS if k in out]


def platform_hash(spec: dict) -> str:
    return spec_hash({k: v for k, v in (spec or {}).items() if k not in BACKEND_KEYS})


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _mean(xs):
    xs = [x for x in xs if x is not None]
    return round(statistics.fmean(xs), 2) if xs else None


def _max(xs):
    xs = [x for x in xs if x is not None]
    return max(xs) if xs else None


def telemetry(w: dict) -> dict:
    """Average the valid runs' telemetry (max for maxima) and pull the facts the
    classifier needs out of the run details."""
    runs = [r for r in w.get("runs", []) if r.get("valid")]
    tel = [r.get("telemetry") or {} for r in runs]

    def avg(k):
        return _mean([_num(t.get(k)) for t in tel])

    def mx(k):
        return _max([_num(t.get(k)) for t in tel])
    out = {
        "gpu_w": avg("power_avg_w") or avg("gpu_power_w_avg"),
        "cpu_w": avg("cpu_package_w_avg") or avg("cpu_ppt_w_avg"),
        "gpu_temp_max_c": mx("temp_max_c"),
        "gpu_hotspot_max_c": mx("gpu_hotspot_c_max"),
        "cpu_temp_max_c": mx("cpu_tctl_c_max"),
        "gpu_util_pct": avg("util_gpu_avg_pct") or avg("gpu_engine_util_max_pct_avg"),
        "gpu_clock_avg_mhz": avg("gpu_clock_avg_mhz"),
        "power_limited_frac": avg("power_limited_frac"),
        "thermal_limited_frac": avg("thermal_limited_frac"),
        "hw_slowdown_frac": avg("hw_slowdown_frac"),
        "cpu_util_pct": avg("cpu_util_pct_avg"),
        "cpu_max_core_pct": avg("cpu_max_core_util_pct_avg"),
        "vram_max_mib": mx("vram_dedicated_max_mib_max"),
        "ram_used_max_mib": mx("ram_used_mib_max"),
        "ram_total_mib": avg("ram_total_mib_avg"),
    }
    lim = Counter(t.get("limiter") for t in tel if t.get("limiter") and t.get("limiter") != "no data")
    out["limiter"] = lim.most_common(1)[0][0] if lim else None
    over = [(r.get("details") or {}).get("sampler", {}).get("overcommitted_samples") for r in runs]
    out["overcommitted_samples"] = sum(x for x in over if isinstance(x, int)) if any(
        isinstance(x, int) for x in over) else None
    d = (runs[-1].get("details") or {}) if runs else {}
    out["backend_used"] = d.get("device") or d.get("encoder") or d.get("hwaccel") or \
        (w.get("spec") or {}).get("device_type") or (w.get("spec") or {}).get("backend")
    out["hardware_path"] = d.get("hardware")
    out["impl"] = d.get("impl")                       # software that did the work (cpubench: CPython + zlib)
    return out


def cell(w: dict, bundle: dict) -> dict:
    st = w.get("stats") or {}
    total = len(w.get("runs", [])) or (st.get("n", 0) + w.get("invalid_runs", 0))
    return {"label": bundle.get("label"), "profile": (bundle.get("settings") or {}).get("profile") or "stock",
            "mean": st.get("mean"), "sd": st.get("sd") or 0.0, "n": st.get("n", 0), "cv_pct": st.get("cv_pct"),
            "invalid": w.get("invalid_runs", 0), "runs": total, "unit": w.get("unit"),
            "spec_hash": w.get("spec_hash"), "platform_hash": platform_hash(w.get("spec")),
            "telemetry": telemetry(w)}


def stability(c: dict | None) -> str:
    if not c or c["mean"] is None:
        return "-" if not c else f"all {c['runs']} runs failed"
    if c["invalid"]:
        return f"{c['invalid']} of {c['runs']} runs failed"
    if c["n"] < 2:
        return "1 run (unrepeated)"
    if c["cv_pct"] is not None and c["cv_pct"] > 5:
        return f"stable, noisy (CV {c['cv_pct']:.1f}%)"
    return f"stable ({c['n']} runs" + (f", CV {c['cv_pct']:.1f}%)" if c["cv_pct"] is not None else ")")


def versus(a: dict | None, b: dict | None, hib: bool) -> dict | None:
    """How ``b`` does against ``a``: ratio > 1 means b is better whatever the metric's direction."""
    if not a or not b or not a["mean"] or not b["mean"]:
        return None
    ia, ib = a["telemetry"].get("impl"), b["telemetry"].get("impl")
    if ia and ib and ia != ib:
        return {"kind": "settings differ", "ratio": None, "why": f"different software ({ia} / {ib})"}
    ua, ub = a["telemetry"].get("backend_used"), b["telemetry"].get("backend_used")
    if a["spec_hash"] == b["spec_hash"] and not (ua and ub and ua != ub):
        kind = "like for like"
    elif a["platform_hash"] == b["platform_hash"]:
        kind = "best backend each"          # same settings, each machine on its own backend ("auto" included)
    else:
        return {"kind": "settings differ", "ratio": None, "why": "settings differ"}
    ratio = b["mean"] / a["mean"] if hib else a["mean"] / b["mean"]
    if a["n"] >= 2 and b["n"] >= 2:
        sig = abs(b["mean"] - a["mean"]) > 2 * math.hypot(a["sd"], b["sd"]) and abs(ratio - 1) >= MIN_EFFECT
        indicative = min(a["n"], b["n"]) < 3          # two runs cannot estimate the noise reliably
    else:
        sig, indicative = abs(ratio - 1) > 0.05, True
    outcome = ("better" if ratio > 1 else "worse") if sig else "tie"
    return {"kind": kind, "ratio": round(ratio, 4), "pct": round((ratio - 1) * 100, 1), "outcome": outcome,
            "significant": sig, "indicative": indicative}


def _vram_total(bundle: dict | None) -> float | None:
    return _num(((bundle or {}).get("fingerprint") or {}).get("nvidia", {}).get("memory_total_mib")) \
        if bundle else None


def bottleneck(name: str, c: dict | None, area: str, bundle: dict | None = None) -> dict:
    """Name what limits this workload on the laptop, from its own telemetry where possible."""
    t = (c or {}).get("telemetry") or {}
    ev = []
    if name.startswith("ram_bandwidth") or name.startswith("membench"):
        return {"component": "System memory bandwidth", "source": "measured", "evidence": "the workload measures it"}
    if name.startswith("storage_"):
        return {"component": "Storage", "source": "measured", "evidence": "the workload measures it"}
    if not c or not c.get("mean"):
        return {"component": "-", "source": "no valid result", "evidence": "every run failed or none ran"}
    if name.startswith(("video_encode", "video_decode")) and t.get("hardware_path") is not None:
        if t["hardware_path"]:
            return {"component": "Fixed-function video engine", "source": "measured",
                    "evidence": f"ran on {t.get('backend_used')}"}
        return {"component": "CPU (all cores)", "source": "measured",
                "evidence": "ran in software" + ("" if t.get("backend_used") in (None, "software") else
                                                 f" ({t['backend_used']})") + ": no hardware path worked"}
    if t.get("overcommitted_samples"):
        return {"component": "System RAM capacity", "source": "measured",
                "evidence": f"memory commit exceeded physical RAM in {t['overcommitted_samples']} samples"}
    used, total = t.get("ram_used_max_mib"), t.get("ram_total_mib")
    if used and total and used >= 0.92 * total:
        return {"component": "System RAM capacity", "source": "measured",
                "evidence": f"{used / 1024:.1f} of {total / 1024:.1f} GiB RAM in use at peak"}
    vram, vtot = t.get("vram_max_mib"), _vram_total(bundle)
    if vram and vtot and vram >= 0.95 * vtot:
        return {"component": "VRAM capacity", "source": "measured",
                "evidence": f"{vram / 1024:.1f} of {vtot / 1024:.1f} GiB VRAM in use at peak"}
    util = t.get("gpu_util_pct")
    if util is not None:
        ev.append(f"GPU {util:.0f}% busy")
        if util >= 85:
            if (t.get("power_limited_frac") or 0) >= 0.3:
                comp = "GPU power limit"
                ev.append(f"power-limited {100 * t['power_limited_frac']:.0f}% of the time"
                          + (f" at {t['gpu_w']:.0f} W" if t.get("gpu_w") else ""))
            elif (t.get("thermal_limited_frac") or 0) >= 0.1:
                comp = "GPU temperature"
                ev.append(f"thermal-limited {100 * t['thermal_limited_frac']:.0f}% of the time")
            elif (t.get("hw_slowdown_frac") or 0) >= 0.1:
                comp = "Platform power brake"
                ev.append(f"hardware slowdown {100 * t['hw_slowdown_frac']:.0f}% of the time")
            else:
                comp = "GPU clock ceiling"
                ev.append("no NVML limiter active: top of the voltage/frequency curve")
            return {"component": comp, "source": "measured", "evidence": "; ".join(ev)}
        cu, core = t.get("cpu_util_pct"), t.get("cpu_max_core_pct")
        if util < 75 and cu is not None and cu >= 85:
            return {"component": "CPU (all cores)", "source": "measured", "evidence": f"GPU {util:.0f}%, CPU {cu:.0f}%"}
        if util < 75 and core is not None and core >= 90:
            return {"component": "CPU (single thread)", "source": "measured",
                    "evidence": f"GPU {util:.0f}%, busiest core {core:.0f}%"}
    elif t.get("cpu_util_pct") is not None and t["cpu_util_pct"] >= 85:
        return {"component": "CPU (all cores)", "source": "measured", "evidence": f"CPU {t['cpu_util_pct']:.0f}% busy"}
    return {"component": PRIORS.get(area, "unknown"), "source": "prior (not measured)",
            "evidence": "no telemetry that settles it: run with NVML and HWiNFO" if not ev else "; ".join(ev)
            + "; not decisive"}


def efficiency(c: dict | None, hib: bool) -> str | None:
    """Performance per watt (higher-is-better metrics) or energy per task (timed ones),
    over GPU + CPU power where both were measured."""
    if not c or not c["mean"]:
        return None
    t = c["telemetry"]
    w = (t.get("gpu_w") or 0) + (t.get("cpu_w") or 0)
    if not w:
        return None
    parts = "GPU+CPU" if t.get("gpu_w") and t.get("cpu_w") else ("GPU" if t.get("gpu_w") else "CPU")
    if hib:
        return f"{c['mean'] / w:.3g} {c['unit']}/W ({parts})"
    return f"{c['mean'] * w / 3600:.3g} Wh per run ({parts})"


# ------------------------------------------------------------------ build
def _index(bundle: dict | None) -> dict[str, dict]:
    """name|metric, or name|metric|<settings> when a bundle has the same workload twice
    with different settings, so neither copy is dropped."""
    if not bundle:
        return {}
    ws = list(bundle["workloads"].values())
    seen = Counter(w["name"] + "|" + w["metric"] for w in ws)
    out = {}
    for w in ws:
        k = w["name"] + "|" + w["metric"]
        out[k if seen[k] == 1 else f"{k}|{w.get('spec_hash') or spec_hash(w.get('spec') or {})}"] = w
    return out


def build(desktop: dict | None, stock: dict | None, optimised: list[dict] | None = None) -> dict:
    optimised = optimised or []
    if sum(1 for x in (desktop, stock) if x) + (1 if optimised else 0) < 2:
        raise ValueError("need at least two of: desktop, laptop stock, laptop optimised")
    D, S = _index(desktop), _index(stock)
    O = [(b, _index(b)) for b in optimised]
    keys = list(dict.fromkeys(list(S) + list(D) + [k for _, ix in O for k in ix]))
    rows, excluded = [], []
    for k in keys:
        name, metric = k.split("|")[:2]
        proto = S.get(k) or D.get(k) or next(ix[k] for _, ix in O if k in ix)
        hib = proto["higher_is_better"]
        d = cell(D[k], desktop) if k in D else None
        s = cell(S[k], stock) if k in S else None
        best, best_v, best_b = None, None, None
        for b, ix in O:
            if k not in ix:
                continue
            o = cell(ix[k], b)
            v = versus(s, o, hib) if s else None
            if s and (v is None or v["kind"] == "settings differ"):
                excluded.append({"workload": name, "between": f"{s['label']} / {o['label']}",
                                 "why": v.get("why", "settings differ") if v else "no valid result"})
                continue
            if o["mean"] and (best is None or (o["mean"] > best["mean"]) == hib):
                best, best_v, best_b = o, v, b
        lap = best or s
        row = {"workload": name, "metric": metric, "unit": proto["unit"], "higher_is_better": hib,
               "areas": areas_for(name, proto.get("spec")) or ["other"], "desktop": d, "stock": s, "optimised": best,
               "stock_vs_desktop": versus(d, s, hib), "optimised_vs_desktop": versus(d, best, hib) if best else None,
               "optimised_vs_stock": best_v}
        for key, a, b in (("stock_vs_desktop", d, s), ("optimised_vs_desktop", d, best)):
            v = row[key]
            if v and v["kind"] == "settings differ":
                excluded.append({"workload": name, "between": f"{a['label']} / {b['label']}",
                                 "why": v.get("why", "settings differ")})
                row[key] = None
        final = row["optimised_vs_desktop"] or row["stock_vs_desktop"]
        row["gap_pct"] = round((1 / final["ratio"] - 1) * 100, 1) if final and final["ratio"] and \
            final["ratio"] < 1 and final["outcome"] == "worse" else (0.0 if final else None)
        row["bottleneck"] = bottleneck(name, lap, row["areas"][0], best_b or stock)
        rows.append(row)
    areas = [area_summary(key, [r for r in rows if key in r["areas"]]) for key, _, _ in AREAS]
    other = [r for r in rows if r["areas"] == ["other"]]
    tally = Counter(a["verdict"] for a in areas)
    return {"labels": {"desktop": desktop and desktop.get("label"), "stock": stock and stock.get("label"),
                       "optimised": [b.get("label") for b in optimised]},
            "machines": {k: _machine(b) for k, b in (("desktop", desktop), ("stock", stock)) if b},
            "configurations": [{"label": b.get("label"), "settings": b.get("settings") or {}}
                               for b in [x for x in (desktop, stock) if x] + optimised],
            "areas": areas, "rows": rows, "other": [r["workload"] for r in other], "excluded": excluded,
            "tally": dict(tally), "opportunities": opportunities(areas)}


def _machine(b: dict) -> dict:
    fp = b.get("fingerprint") or {}
    nv = fp.get("nvidia") or {}
    gpus = nv.get("name") or ", ".join(g.get("Name", "?") for g in fp.get("gpus_windows", []) or []) or \
        ", ".join(d.get("name", "?") for d in fp.get("opencl", []) or [])
    drv = nv.get("driver_version") or ", ".join(str(g.get("DriverVersion")) for g in fp.get("gpus_windows", []) or [])
    return {"label": b.get("label"), "created": b.get("created"), "cpu": fp.get("cpu"),
            "ram_mib": fp.get("ram_total_mib"), "gpu": gpus or None, "driver": drv or None, "os": fp.get("os"),
            "repeats": b.get("repeats")}


def _geomean(xs: list[float]) -> float | None:
    xs = [x for x in xs if x]
    return round(math.exp(sum(math.log(x) for x in xs) / len(xs)), 4) if xs else None


def area_summary(key: str, rows: list[dict]) -> dict:
    out = {"area": key, "title": TITLES[key], "workloads": [r["workload"] for r in rows]}
    stock = [r["stock_vs_desktop"] for r in rows if r["stock_vs_desktop"]]
    opt = [r["optimised_vs_desktop"] or r["stock_vs_desktop"] for r in rows
           if r["optimised_vs_desktop"] or r["stock_vs_desktop"]]
    gain = [r["optimised_vs_stock"] for r in rows if r["optimised_vs_stock"]]
    out["stock_vs_desktop"] = _geomean([v["ratio"] for v in stock])
    out["final_vs_desktop"] = _geomean([v["ratio"] for v in opt])
    out["optimised_vs_stock"] = _geomean([v["ratio"] for v in gain])
    out["indicative"] = any(v.get("indicative") for v in opt + gain)
    outcomes = Counter(v["outcome"] for v in opt)
    if not opt:
        out["verdict"] = "not measured" if not rows else ("laptop only" if any(r["stock"] or r["optimised"]
                                                                                for r in rows) else "not measured")
    elif outcomes["better"] and not outcomes["worse"]:
        out["verdict"] = "laptop wins"
    elif outcomes["worse"] and not outcomes["better"]:
        out["verdict"] = "desktop wins"
    elif not outcomes["better"] and not outcomes["worse"]:
        out["verdict"] = "tie"
    else:
        out["verdict"] = "mixed"
    gaps = [r["gap_pct"] for r in rows if r.get("gap_pct")]
    out["remaining_gap_pct"] = max(gaps) if gaps else (0.0 if opt else None)
    lap = [r["optimised"] or r["stock"] for r in rows if r["optimised"] or r["stock"]]
    tel = [c["telemetry"] for c in lap]
    out["gpu_w"] = _mean([t.get("gpu_w") for t in tel])
    out["cpu_w"] = _mean([t.get("cpu_w") for t in tel])
    out["gpu_temp_max_c"] = _max([t.get("gpu_temp_max_c") for t in tel])
    out["cpu_temp_max_c"] = _max([t.get("cpu_temp_max_c") for t in tel])
    fails = sum(c["invalid"] for c in lap)
    out["stability"] = ("-" if not lap else f"{fails} failed run(s)" if fails else "all runs valid")
    out["configuration"] = sorted({f"{c['label']} ({c['profile']})" for c in lap})
    bn = Counter(r["bottleneck"]["component"] for r in rows if r["bottleneck"]["component"] != "-")
    measured = [r["bottleneck"] for r in rows if r["bottleneck"]["source"] == "measured"]
    if measured:
        comp = Counter(b["component"] for b in measured).most_common(1)[0][0]
        out["bottleneck"] = {"component": comp, "source": "measured"}
    elif bn:
        out["bottleneck"] = {"component": bn.most_common(1)[0][0], "source": "prior (not measured)"}
    else:
        out["bottleneck"] = {"component": PRIORS[key], "source": "prior (not measured)"}
    return out


def opportunities(areas: list[dict]) -> list[dict]:
    """Rank the next changes: a component that limits areas the laptop loses outranks
    one that limits areas it already wins; measured bottlenecks outrank priors."""
    by: dict[str, dict] = {}
    for a in areas:
        comp = a["bottleneck"]["component"]
        if comp == "-":
            continue
        e = by.setdefault(comp, {"component": comp, "areas": [], "max_gap_pct": None, "measured": False,
                                 "score": 0.0})
        e["areas"].append(a["title"])
        e["measured"] = e["measured"] or a["bottleneck"]["source"] == "measured"
        gap = a.get("remaining_gap_pct")
        if gap is not None:
            e["max_gap_pct"] = max(e["max_gap_pct"] or 0.0, gap)
        gap = gap or 0.0
        weight = {"desktop wins": 3, "mixed": 2, "tie": 1.5, "not measured": 1, "laptop only": 1,
                  "laptop wins": 0.5}[a["verdict"]]
        e["score"] += weight * (1 + gap / 100)
    out = []
    for e in by.values():
        e["score"] = round(e["score"] * (1.5 if e["measured"] else 1.0), 2)
        act = ACTIONS.get(e["component"], ("Investigate", "apex lab with telemetry", "-"))
        e.update(action=act[0], measure_with=act[1], risk=act[2])
        out.append(e)
    return sorted(out, key=lambda e: -e["score"])


# ------------------------------------------------------------------ output
def _pct(r):
    return "-" if r is None else f"{(r - 1) * 100:+.1f}%"


def _val(c):
    if not c or c["mean"] is None:
        return "-"
    return f"{c['mean']:.4g} ±{c['sd']:.2g}"


def _v(v):
    if not v:
        return "-"
    txt = f"{v['pct']:+.1f}%"
    if v["outcome"] == "tie":
        txt += " (noise)"
    if v["indicative"]:
        txt += "*"
    if v["kind"] == "best backend each":
        txt += " †"
    return txt


VERDICT_MARK = {"laptop wins": "LAPTOP", "desktop wins": "desktop", "tie": "tie", "mixed": "mixed",
                "not measured": "not measured", "laptop only": "laptop only"}


def markdown(rep: dict) -> str:
    L = ["# APEX desktop-replacement report", ""]
    for k, m in rep["machines"].items():
        L.append(f"- **{k}** `{m['label']}` ({m['created']}): {m['cpu']}, {m['ram_mib']} MiB RAM, GPU {m['gpu']}, "
                 f"driver {m['driver']}, {m['repeats']} repeats")
    if rep["labels"]["optimised"]:
        L.append(f"- **optimised**: {', '.join(rep['labels']['optimised'])}")
    t = rep["tally"]
    L += ["", f"**Laptop wins {t.get('laptop wins', 0)} of 16 areas**, desktop {t.get('desktop wins', 0)}, "
          f"tie {t.get('tie', 0)}, mixed {t.get('mixed', 0)}, not measured {t.get('not measured', 0)}"
          + (f", laptop only {t['laptop only']}" if t.get("laptop only") else "") + ".", "",
          "Ratios are geometric means over the area's comparable workloads; + means the laptop is faster. "
          "`*` fewer than three valid runs on a side (indicative). `†` each machine on its own best backend.", "",
          "## Matrix", "",
          "| Area | Verdict | Stock vs desktop | Optimised vs desktop | Optimised vs stock | Remaining gap | "
          "GPU / CPU power | GPU / CPU max temp | Stability | Limits the laptop | Configuration |",
          "|---|---|---|---|---|---|---|---|---|---|---|"]
    for a in rep["areas"]:
        ind = "*" if a["indicative"] else ""
        pw = " / ".join("-" if x is None else f"{x:.0f} W" for x in (a["gpu_w"], a["cpu_w"]))
        tp = " / ".join("-" if x is None else f"{x:.0f} °C" for x in (a["gpu_temp_max_c"], a["cpu_temp_max_c"]))
        gap = "-" if a["remaining_gap_pct"] is None else ("none" if not a["remaining_gap_pct"]
                                                          else f"{a['remaining_gap_pct']:.1f}%")
        bn = a["bottleneck"]["component"] + ("" if a["bottleneck"]["source"] == "measured" else " (prior)")
        L.append(f"| {a['title']} | {VERDICT_MARK[a['verdict']]} | {_pct(a['stock_vs_desktop'])}{ind} | "
                 f"{_pct(a['final_vs_desktop'])}{ind} | {_pct(a['optimised_vs_stock'])} | {gap} | {pw} | {tp} | "
                 f"{a['stability']} | {bn} | {', '.join(a['configuration']) or '-'} |")
    L += ["", "## Next changes, ranked", "",
          "| # | Limiting component | Areas | Largest gap | Change | Measure with | Risk |", "|---|---|---|---|---|---|---|"]
    for i, o in enumerate(rep["opportunities"], 1):
        L.append(f"| {i} | {o['component']}{'' if o['measured'] else ' (prior)'} | {', '.join(o['areas'])} | "
                 f"{'-' if o['max_gap_pct'] is None else format(o['max_gap_pct'], '.1f') + '%'} | {o['action']} | `{o['measure_with']}` | {o['risk']} |")
    L += ["", "## Every workload", "",
          "| Workload | Unit | Desktop | Laptop stock | Laptop optimised | Stock vs desktop | Optimised vs desktop | "
          "Optimised vs stock | Efficiency (laptop) | Stability | Bottleneck (evidence) |",
          "|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in rep["rows"]:
        lap = r["optimised"] or r["stock"]
        b = r["bottleneck"]
        opt = _val(r["optimised"]) + (f" `{r['optimised']['label']}`" if r["optimised"] else "")
        L.append(f"| {r['workload']} | {r['unit']}{'' if r['higher_is_better'] else ' (lower is better)'} | "
                 f"{_val(r['desktop'])} | {_val(r['stock'])} | {opt} | {_v(r['stock_vs_desktop'])} | "
                 f"{_v(r['optimised_vs_desktop'])} | {_v(r['optimised_vs_stock'])} | "
                 f"{efficiency(lap, r['higher_is_better']) or '-'} | {stability(lap)} | "
                 f"{b['component']} ({b['source']}: {b['evidence']}) |")
    if rep["excluded"]:
        L += ["", "## Excluded: not like for like", ""]
        L += [f"- {e['workload']}: {e['between']} - {e['why']}" for e in rep["excluded"]]
    if rep["other"]:
        L += ["", "Workloads in no area: " + ", ".join(rep["other"])]
    L += ["", "## Exact configurations", ""]
    for c in rep["configurations"]:
        L.append(f"- `{c['label']}`: {c['settings'] or 'no settings recorded (stock)'}")
    missing = [a["title"] for a in rep["areas"] if a["verdict"] == "not measured"]
    if missing:
        L += ["", "Not measured yet: " + ", ".join(missing) + ". `examples/lab-suite.json` and the `apex ue5 suite`, "
              "`apex backend` and `apex storage` commands produce workloads for them."]
    return "\n".join(L) + "\n"


def load(path: Path) -> dict:
    from .lab import load_bundle
    return load_bundle(Path(path))
