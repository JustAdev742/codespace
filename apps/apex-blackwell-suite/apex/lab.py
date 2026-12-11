"""Component 5: Benchmark Laboratory - the same suite on the LOQ and the desktop.

``apex lab run`` executes a suite at the machine's *current* settings, round-robin
(A B C A B C ...) so slow drift (heat soak, background tasks) spreads evenly over
workloads, and writes a self-describing bundle: machine fingerprint, driver
versions, the exact workload specs, every run, mean / SD / CV and telemetry.

``apex lab compare`` lines bundles up against each other and against the sourced
references in :mod:`gpu_db`, and says when a comparison is *not* like for like:

* different workload specs (settings hash) -> "settings differ"
* a difference within twice the combined standard deviation -> "within noise"
* a reference that is a theoretical peak, a pooled median or one review device
  is labelled as such; a workload only gets a reference when its spec names one
  (``"reference": "3dmark_timespy_graphics"``) so a llama.cpp run on a different
  model is never compared with the Llama 2 7B scoreboard by accident.

It runs without NVIDIA hardware (the RX 6700 XT desktop): telemetry then comes from
Windows counters and HWiNFO only, and CUDA workloads are skipped.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import os
import platform
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

from . import __version__, gpu_db
from .backend import Sample
from .workloads import RunContext, from_spec

STANDARD_SUITE = [
    {"type": "opencl_fma", "seconds": 10},
    {"type": "opencl_bandwidth", "seconds": 6, "buffer_mib": 512},
    {"type": "ram_bandwidth", "seconds": 2, "buffer_mib": 1024},
]
CUDA_SUITE = [{"type": "fma", "seconds": 15}, {"type": "bandwidth", "seconds": 8}]
# Built-in kernels compare against spec-sheet peaks (labelled theoretical) without opting in.
DEFAULT_REFS = {"fma": "fma", "opencl_fma": "fma", "bandwidth": "bandwidth", "opencl_bandwidth": "bandwidth"}


# ---------------------------------------------------------------- machine
def _cpu_name() -> str:
    if sys.platform == "win32":
        try:
            import winreg
            k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
            return winreg.QueryValueEx(k, "ProcessorNameString")[0].strip()
        except OSError:
            return platform.processor()
    try:
        m = re.search(r"model name\s*:\s*(.+)", Path("/proc/cpuinfo").read_text())
        return m.group(1).strip() if m else platform.processor()
    except OSError:
        return platform.processor()


def _ram_total_mib() -> int | None:
    try:
        from .winperf import try_source
        src, _ = try_source()
        return src.flat().get("ram_total_mib") if src else None
    except Exception:  # noqa: BLE001
        return None


def _windows_gpus() -> list[dict]:
    if sys.platform != "win32":
        return []
    ps = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0",
                      "powershell.exe")
    try:
        out = subprocess.run([ps, "-NoProfile", "-Command",
                              "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,"
                              "PNPDeviceID | ConvertTo-Json"], capture_output=True, text=True, timeout=30).stdout
        data = json.loads(out or "[]")
        return data if isinstance(data, list) else [data]
    except (OSError, ValueError, subprocess.SubprocessError):
        return []


def fingerprint(identity: dict | None = None, opencl_devices: list | None = None) -> dict:
    fp = {"hostname_hash": hashlib.sha256(platform.node().encode()).hexdigest()[:10],
          "os": f"{platform.system()} {platform.release()} ({platform.version()})",
          "cpu": _cpu_name(), "logical_cpus": os.cpu_count(), "ram_total_mib": _ram_total_mib(),
          "python": platform.python_version(), "apex": __version__,
          "gpus_windows": _windows_gpus()}
    if identity:
        fp["nvidia"] = {k: identity.get(k) for k in ("name", "pci_device_id", "pci_subsystem_id", "vbios_version",
                                                      "driver_version", "memory_total_mib", "simulated")}
    if opencl_devices is not None:
        fp["opencl"] = [{"name": d.name, "platform": d.platform, "driver": d.driver, "cu": d.compute_units}
                        for d in opencl_devices]
    return fp


_PATH_RE = re.compile(r"^(?:[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/]|~[\\/])")


def _strip_dir(v):
    """'C:\\models\\x.gguf' -> 'x.gguf'. The same file in another folder on the other
    machine is the same setting; its name (model, project, map) still counts."""
    if isinstance(v, str):
        if _PATH_RE.match(v):
            return re.split(r"[\\/]", v.rstrip("\\/"))[-1]
        k, eq, rest = v.partition("=")
        if eq and _PATH_RE.match(rest):          # -project=C:\\p\\NY.uproject
            return k + "=" + _strip_dir(rest)
        return v
    if isinstance(v, list):
        return [_strip_dir(x) for x in v]
    return v


def spec_hash(spec: dict) -> str:
    """Hash of the settings that make two runs comparable. Tool locations (exe, cli,
    cwd) and folders are left out; labels, report areas and reference keys too."""
    keep = {k: _strip_dir(v) for k, v in spec.items() if k not in ("reference", "label", "area", "exe", "cli", "cwd")}
    return hashlib.sha256(json.dumps(keep, sort_keys=True).encode()).hexdigest()[:12]


# -------------------------------------------------------------------- run
class NullBackend:
    """Telemetry backend for machines without NVML: extra sources fill ``extra``."""
    name = "none"

    def sample(self) -> Sample:
        return Sample(t=time.monotonic())

    def identity(self) -> dict:
        return {}


def stats(values: list[float]) -> dict:
    if not values:
        return {"n": 0, "mean": None, "sd": None, "cv_pct": None}
    m = statistics.fmean(values)
    sd = statistics.stdev(values) if len(values) > 1 else 0.0
    return {"n": len(values), "mean": round(m, 4), "sd": round(sd, 4),
            "cv_pct": round(100 * sd / m, 2) if m else None, "min": min(values), "max": max(values)}


def run_suite(specs: list[dict], outdir: Path, label: str, repeats: int = 3, backend=None, bench_factory=None,
              extra_sources=(), settings: dict | None = None, cooldown_s: float = 5.0, sleep=time.sleep,
              log=print) -> dict:
    from .telemetry import Telemetry, summarize
    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    backend = backend or NullBackend()
    workloads = []
    for spec in specs:
        if spec.get("type") in ("fma", "bandwidth", "stress") and bench_factory is None:
            log(f"[lab] skip {spec['type']}: needs the NVIDIA CUDA driver")
            continue
        workloads.append((spec, from_spec(spec)))
    bench = bench_factory() if bench_factory and any(s.get("type") in ("fma", "bandwidth", "stress")
                                                     for s, _ in workloads) else None
    try:
        cl_devs = None
        try:
            from .opencl import OpenCl
            cl_devs = OpenCl().devices()
        except Exception:  # noqa: BLE001 - OpenCL optional
            pass
        bundle = {"label": label, "created": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
                  "fingerprint": fingerprint(getattr(backend, "identity", dict)(), cl_devs),
                  "settings": settings or {}, "repeats": repeats, "workloads": {}}
        runs: dict[str, list] = {w.name + "#" + spec_hash(s): [] for s, w in workloads}
        for rep in range(repeats):
            for spec, w in workloads:
                key = w.name + "#" + spec_hash(spec)
                tele = Telemetry(backend, interval=0.5, extra_sources=extra_sources).start()
                t0 = time.perf_counter()
                try:
                    r = w.run(RunContext(bench=bench, workdir=outdir))
                except Exception as e:  # noqa: BLE001 - a workload crash is a result
                    from .workloads import WorkloadResult
                    r = WorkloadResult(w.name, w.metric, w.unit, None, w.higher_is_better, valid=False,
                                       error=f"{type(e).__name__}: {e}")
                finally:
                    samples = tele.stop()
                runs[key].append({"rep": rep, "value": r.value, "valid": r.valid, "error": r.error,
                                  "seconds": round(time.perf_counter() - t0, 2), "details": r.details,
                                  "telemetry": summarize(samples) if samples else {}})
                log(f"[lab] {rep + 1}/{repeats} {w.name}: {r.value} {w.unit}" + ("" if r.valid else f"  INVALID {r.error}"))
                if cooldown_s:
                    sleep(cooldown_s)
        for spec, w in workloads:
            key = w.name + "#" + spec_hash(spec)
            vals = [x["value"] for x in runs[key] if x["valid"] and x["value"] is not None]
            bundle["workloads"][key] = {"name": w.name, "metric": w.metric, "unit": w.unit,
                                        "higher_is_better": w.higher_is_better, "spec": spec,
                                        "spec_hash": spec_hash(spec), "reference": spec.get("reference"),
                                        "stats": stats(vals), "invalid_runs": len(runs[key]) - len(vals),
                                        "runs": runs[key]}
    finally:
        if bench is not None:
            bench.close()
    (outdir / "bundle.json").write_text(json.dumps(bundle, indent=2, default=str))
    (outdir / "bundle.md").write_text(compare_markdown([bundle]))
    log(f"[lab] bundle written to {outdir / 'bundle.json'}")
    return bundle


# ---------------------------------------------------------------- compare
def compare(bundles: list[dict]) -> list[dict]:
    """One row per workload key present in any bundle."""
    keys: dict[str, dict] = {}
    for b in bundles:
        for k, w in b["workloads"].items():
            keys.setdefault(w["name"] + "|" + w["metric"], w)
    rows = []
    base = bundles[0]
    for nk, proto in keys.items():
        name, metric = nk.split("|")
        cells = []
        for b in bundles:
            w = next((x for x in b["workloads"].values() if x["name"] == name and x["metric"] == metric), None)
            cells.append(w)
        b0 = cells[0]
        out_cells = []
        for b, w in zip(bundles, cells):
            if w is None:
                out_cells.append({"label": b["label"], "mean": None, "note": "not run"})
                continue
            c = {"label": b["label"], "mean": w["stats"]["mean"], "sd": w["stats"]["sd"],
                 "cv_pct": w["stats"]["cv_pct"], "n": w["stats"]["n"], "note": ""}
            if b is not base and b0 and b0["stats"]["mean"] and c["mean"]:
                hib = proto["higher_is_better"]
                ratio = c["mean"] / b0["stats"]["mean"] if hib else b0["stats"]["mean"] / c["mean"]
                c["vs_first_pct"] = round((ratio - 1) * 100, 1)
                if w["spec_hash"] != b0["spec_hash"]:
                    c["note"] = "settings differ: not like for like"
                else:
                    noise = 2 * math.hypot(c["sd"] or 0, b0["stats"]["sd"] or 0)
                    if abs(c["mean"] - b0["stats"]["mean"]) <= noise:
                        c["note"] = "within noise"
            out_cells.append(c)
        ref_key = proto.get("reference") or DEFAULT_REFS.get(name)
        refs = {}
        if ref_key:
            for gpu in ("RTX 5050 Laptop", "RTX 5060 Laptop", "RTX 5070 Laptop", "RX 6700 XT"):
                r = gpu_db.best_reference(ref_key, gpu)
                if r:
                    refs[gpu] = r
        rows.append({"workload": name, "metric": metric, "unit": proto["unit"],
                     "higher_is_better": proto["higher_is_better"], "cells": out_cells, "references": refs,
                     "reference_key": ref_key})
    return rows


def _fmt(v, nd=2):
    if v is None:
        return "-"
    return f"{v:.{nd}f}" if isinstance(v, float) else str(v)


def compare_markdown(bundles: list[dict]) -> str:
    L = ["# APEX Benchmark Laboratory", ""]
    for b in bundles:
        fp = b["fingerprint"]
        gpu = (fp.get("nvidia") or {}).get("name") or ", ".join(g.get("Name", "?") for g in fp.get("gpus_windows", [])) \
            or ", ".join(d["name"] for d in fp.get("opencl", []) or [])
        drv = (fp.get("nvidia") or {}).get("driver_version") or ", ".join(
            str(g.get("DriverVersion")) for g in fp.get("gpus_windows", [])) or "-"
        L.append(f"- **{b['label']}** ({b['created']}): {fp.get('cpu')}, {fp.get('ram_total_mib')} MiB RAM, GPU {gpu}, "
                 f"driver {drv}, {b['repeats']} repeats" + (f", settings {b['settings']}" if b.get("settings") else ""))
    rows = compare(bundles)
    hdr = ["Workload"] + [b["label"] for b in bundles] + ["RTX 5060 L ref", "RTX 5070 L ref", "RX 6700 XT ref"]
    L += ["", "| " + " | ".join(hdr) + " |", "|" + "---|" * len(hdr)]
    for r in rows:
        cells = []
        for c in r["cells"]:
            if c["mean"] is None:
                cells.append(c["note"] or "-")
                continue
            txt = f"{_fmt(c['mean'])} ±{_fmt(c['sd'])}"
            if "vs_first_pct" in c:
                txt += f" ({c['vs_first_pct']:+.1f}%)"
            if c["note"]:
                txt += f" *{c['note']}*"
            cells.append(txt)
        refs = [gpu_db.ref_label(r["references"].get(g)) for g in ("RTX 5060 Laptop", "RTX 5070 Laptop", "RX 6700 XT")]
        arrow = "higher" if r["higher_is_better"] else "lower"
        L.append(f"| {r['workload']} ({r['unit']}, {arrow} is better) | " + " | ".join(cells + refs) + " |")
    L += ["", "Percentages are relative to the first bundle, oriented so + is better. ± is one standard "
          "deviation across repeats. References appear only where a workload spec names one; their kind "
          "(median / 1 device / vendor claim / theoretical) says how far to trust the comparison. "
          "Sources: `apex/gpu_db.py`.", ""]
    return "\n".join(L)


def load_bundle(path: Path) -> dict:
    p = Path(path)
    if p.is_dir():
        p = p / "bundle.json"
    return json.loads(p.read_text())
