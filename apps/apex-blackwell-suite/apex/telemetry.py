"""Background telemetry sampling, CSV logging and limiter analysis."""

from __future__ import annotations

import csv
import statistics
import threading
import time
from dataclasses import asdict
from pathlib import Path
from typing import Callable, Iterable

from .backend import REASONS, Sample, decode_reasons

POWER_BITS = 0x4 | 0x80          # sw_power_cap, hw_power_brake
THERMAL_BITS = 0x20 | 0x40       # sw_thermal, hw_thermal
HW_SLOWDOWN_BIT = 0x8


class Telemetry:
    """Samples a backend on a thread. Extra sources add keys to ``Sample.extra``."""

    def __init__(self, backend, interval: float = 0.25,
                 extra_sources: Iterable[Callable[[], dict]] = (),
                 on_sample: Callable[[Sample], None] | None = None):
        self.backend = backend
        self.interval = interval
        self.extra_sources = list(extra_sources)
        self.on_sample = on_sample
        self.samples: list[Sample] = []
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.errors: list[str] = []

    def _loop(self) -> None:
        while not self._stop.is_set():
            t0 = time.monotonic()
            try:
                s = self.backend.sample()
                for src in self.extra_sources:
                    try:
                        s.extra.update(src() or {})
                    except Exception as e:  # noqa: BLE001 - optional sources
                        if len(self.errors) < 20:
                            self.errors.append(f"extra source: {e}")
                self.samples.append(s)
                if self.on_sample:
                    self.on_sample(s)
            except Exception as e:  # noqa: BLE001 - keep sampling
                if len(self.errors) < 20:
                    self.errors.append(str(e))
            self._stop.wait(max(0.0, self.interval - (time.monotonic() - t0)))

    def start(self) -> "Telemetry":
        self.samples = []
        self._stop.clear()
        if hasattr(self.backend, "drain_virtual"):
            self.backend.drain_virtual()        # simulated GPU: discard old samples
            return self
        self._thread = threading.Thread(target=self._loop, name="lbes-telemetry", daemon=True)
        self._thread.start()
        return self

    def stop(self) -> list[Sample]:
        if hasattr(self.backend, "drain_virtual"):
            self.samples = self.backend.drain_virtual()
            if self.on_sample:
                for s in self.samples:
                    self.on_sample(s)
            return self.samples
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)
        return self.samples

    def __enter__(self):
        return self.start()

    def __exit__(self, *exc):
        self.stop()


def _mean(xs: list[float]) -> float | None:
    return statistics.fmean(xs) if xs else None


def summarize(samples: list[Sample], util_threshold: int = 60) -> dict:
    """Aggregate a run. Clock and limiter figures use loaded samples only."""
    if not samples:
        return {"samples": 0}
    loaded = [s for s in samples if (s.util_gpu_pct or 0) >= util_threshold] or samples
    duration = samples[-1].t - samples[0].t if len(samples) > 1 else 0.0

    def vals(attr: str, pool=loaded) -> list[float]:
        return [getattr(s, attr) for s in pool if getattr(s, attr) is not None]

    energy = None
    if samples[0].energy_j is not None and samples[-1].energy_j is not None and duration > 0:
        energy = samples[-1].energy_j - samples[0].energy_j
    power_avg = energy / duration if energy and duration > 0 else _mean(vals("power_w", samples))

    reason_frac = {}
    with_reasons = [s for s in loaded if s.reasons is not None]
    for bit, name in REASONS.items():
        if with_reasons:
            reason_frac[name] = sum(1 for s in with_reasons if s.reasons & bit) / len(with_reasons)

    def frac(mask: int) -> float:
        if not with_reasons:
            return 0.0
        return sum(1 for s in with_reasons if s.reasons & mask) / len(with_reasons)

    gclk = vals("gpu_clock_mhz")
    out = {
        "samples": len(samples),
        "loaded_samples": len(loaded),
        "duration_s": round(duration, 2),
        "gpu_clock_avg_mhz": _r(_mean(gclk)),
        "gpu_clock_min_mhz": min(gclk) if gclk else None,
        "gpu_clock_max_mhz": max(gclk) if gclk else None,
        "gpu_clock_p10_mhz": _pct(gclk, 10),
        "mem_clock_avg_mhz": _r(_mean(vals("mem_clock_mhz"))),
        "power_avg_w": _r(power_avg, 1),
        "power_max_w": _r(max(vals("power_w", samples), default=None), 1),
        "energy_j": _r(energy, 1),
        "temp_avg_c": _r(_mean(vals("temp_c")), 1),
        "temp_max_c": max(vals("temp_c", samples), default=None),
        "util_gpu_avg_pct": _r(_mean(vals("util_gpu_pct")), 1),
        "power_limit_w": _r(_mean(vals("power_limit_w", samples)), 1),
        "reason_fraction": {k: round(v, 3) for k, v in reason_frac.items() if v},
        "power_limited_frac": round(frac(POWER_BITS), 3),
        "thermal_limited_frac": round(frac(THERMAL_BITS), 3),
        "hw_slowdown_frac": round(frac(HW_SLOWDOWN_BIT), 3),
    }
    extra_keys = sorted({k for s in samples for k in s.extra})
    for k in extra_keys:
        xs = [s.extra[k] for s in samples if isinstance(s.extra.get(k), (int, float))]
        if xs:
            out[f"{k}_avg"] = _r(_mean(xs), 2)
            out[f"{k}_max"] = max(xs)
    out["limiter"] = classify_limiter(out)
    return out


def classify_limiter(summary: dict) -> str:
    """Name what held the clocks down. NVML has no voltage-limit flag, so a busy
    GPU with no limiter flag set is running at the top of its V/F curve."""
    if summary.get("samples", 0) == 0:
        return "no data"
    util = summary.get("util_gpu_avg_pct") or 0
    if summary.get("power_limited_frac", 0) >= 0.3:
        return "power"
    if summary.get("thermal_limited_frac", 0) >= 0.1:
        return "thermal"
    if summary.get("hw_slowdown_frac", 0) >= 0.1:
        return "hardware slowdown (power brake / platform)"
    if util < 85:
        return "not GPU-bound (CPU, driver or frame cap)"
    return "voltage/frequency curve (no NVML limiter active)"


def _r(v, nd: int = 0):
    if v is None:
        return None
    return round(v, nd) if nd else int(round(v))


def _pct(xs: list[float], p: int):
    if not xs:
        return None
    xs = sorted(xs)
    k = max(0, min(len(xs) - 1, int(round((p / 100) * (len(xs) - 1)))))
    return xs[k]


CSV_FIELDS = [f for f in Sample.__dataclass_fields__ if f != "extra"]


def write_csv(samples: list[Sample], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    extra_keys = sorted({k for s in samples for k in s.extra})
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(CSV_FIELDS + ["reasons_decoded"] + extra_keys)
        for s in samples:
            d = asdict(s)
            w.writerow([d[f] for f in CSV_FIELDS] + ["|".join(decode_reasons(s.reasons))]
                       + [s.extra.get(k) for k in extra_keys])


def format_sample(s: Sample) -> str:
    """One status line for live monitoring."""
    def f(v, unit, nd=0):
        if v is None:
            return "--" + unit
        return (f"{v:.{nd}f}" if isinstance(v, float) else str(v)) + unit
    reasons = ",".join(decode_reasons(s.reasons)) or "none"
    extra = " ".join(f"{k}={v}" for k, v in s.extra.items() if not k.startswith("sim_"))
    return (f"core {f(s.gpu_clock_mhz, 'MHz')} mem {f(s.mem_clock_mhz, 'MHz')} "
            f"{f(s.power_w, 'W', 1)}/{f(s.power_limit_w, 'W', 0)} {f(s.temp_c, 'C')} "
            f"util {f(s.util_gpu_pct, '%')} P{s.pstate if s.pstate is not None else '-'} "
            f"limit[{reasons}] {extra}").rstrip()
