"""Component 4: find the best *stable* configuration, not the highest clock.

Search order and stopping rules:

1. Baseline: stock FMA (compute) and bandwidth (memory), repeated, to measure
   run-to-run noise.
2. Memory offset ladder. Stop at the first data error or driver reset, or when
   bandwidth stops rising / falls: GDDR7 retries failed transfers, so an
   unstable memory clock first shows up as *lower* bandwidth before data is
   corrupted. Back off one step from the best point.
3. Core offset ladder (with the chosen memory offset). Stop at the first
   computation error, driver reset or temperature limit. Back off a margin.
4. If telemetry says the GPU is power- or thermally limited, try clock caps
   (fewer volts for the same work) and keep one only if it measurably helps.
5. Validate the final profile with a long verified stress run. On failure,
   step back and validate again.

Every step goes through :class:`Controller` (range checks, readback, restore on
error). Nothing is persisted: NVML settings vanish on reboot, and the result
is a profile you choose to apply.
"""

from __future__ import annotations

import datetime as dt
import json
import statistics
from dataclasses import asdict, dataclass, field
from pathlib import Path

from . import model, winsys
from .controller import Controller, Profile, ProfileRejected
from .telemetry import Telemetry, summarize


@dataclass
class OptimizerConfig:
    mem_step: int = 250
    core_step: int = 30
    core_backoff: int = 45            # margin below the last passing core offset
    mem_backoff_steps: int = 1
    fma_seconds: float = 15.0
    bw_seconds: float = 8.0
    step_stress_seconds: float = 45.0
    final_stress_seconds: float = 600.0
    baseline_repeats: int = 3
    min_gain_sigmas: float = 2.0      # gains smaller than this many SDs are noise
    temp_margin_c: float = 3.0        # stop raising clocks this close to the abort temp
    try_caps: bool = True
    max_validation_retries: int = 3
    efficiency_sweep: bool = True     # Target D: perf/W across clock caps after validation
    efficiency_caps: tuple = (0.70, 0.76, 0.82, 0.88, 0.94)   # fractions of the sustained clock
    efficiency_floor: float = 0.90    # keep at least this share of peak performance

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class Trial:
    phase: str
    profile: dict
    ok: bool
    fma_tflops: float | None = None
    read_gbps: float | None = None
    errors: int = 0
    events: int = 0
    telemetry: dict = field(default_factory=dict)
    reason: str = ""


class Optimizer:
    def __init__(self, backend, bench_factory, controller: Controller, outdir: Path,
                 config: OptimizerConfig | None = None, log=print):
        self.backend, self.bench_factory, self.ctl = backend, bench_factory, controller
        self.cfg = config or OptimizerConfig()
        self.outdir = Path(outdir)
        self.log = log
        self.bench = None
        self.trials: list[Trial] = []
        self.caps = backend.capabilities()

    # ----------------------------------------------------------- helpers
    def _bench(self):
        if self.bench is None:
            self.bench = self.bench_factory()
        return self.bench

    def _drop_bench(self):
        if self.bench is not None:
            try:
                self.bench.close()
            except Exception:  # noqa: BLE001
                pass
        self.bench = None

    def _limit(self, kind: str) -> tuple[int, int]:
        rng = self.caps.core_offset if kind == "core" else self.caps.mem_offset
        L = self.ctl.limits
        lo_cap, hi_cap = ((L.core_offset_min, L.core_offset_max) if kind == "core"
                          else (L.mem_offset_min, L.mem_offset_max))
        if rng is None:
            return 0, 0
        if L.expert:
            return rng.min, rng.max
        return max(rng.min, lo_cap), min(rng.max, hi_cap)

    def _measure(self, phase: str, prof: Profile, fma: bool, bw: bool, stress_s: float = 0.0) -> Trial:
        t0 = dt.datetime.now().astimezone()
        trial = Trial(phase, prof.as_dict(), ok=False)
        try:
            if prof.is_stock():
                self.ctl.restore()
            else:
                self.ctl.apply(prof, self.caps)
        except ProfileRejected as e:
            trial.reason = f"rejected: {e}"
            self.trials.append(trial)
            return trial
        except Exception as e:  # noqa: BLE001
            trial.reason = f"apply failed: {e}"
            self.trials.append(trial)
            return trial
        tele = Telemetry(self.backend).start()
        try:
            b = self._bench()
            if fma:
                r = b.fma(seconds=self.cfg.fma_seconds)
                trial.fma_tflops, trial.errors = r.tflops, trial.errors + r.errors
            if bw and not trial.errors:
                r2 = b.bandwidth(seconds=self.cfg.bw_seconds)
                trial.read_gbps, trial.errors = r2.read_gbps, trial.errors + r2.errors
            if stress_s and not trial.errors:
                st = b.stress(stress_s)
                trial.errors += st["fma_errors"] + st["mem_errors"]
        except Exception as e:  # noqa: BLE001 - CUDA error after a GPU reset, etc.
            trial.reason = f"workload crashed: {type(e).__name__}: {e}"
            trial.errors += 1
            self.ctl.restore()
            self._drop_bench()
        finally:
            samples = tele.stop()
        trial.telemetry = summarize(samples)
        trial.events = len(winsys.driver_events_since(t0))
        hot = (trial.telemetry.get("temp_max_c") or 0) >= self.ctl.limits.temp_abort_c - self.cfg.temp_margin_c
        trial.ok = trial.errors == 0 and trial.events == 0 and not hot
        if not trial.reason:
            trial.reason = ("ok" if trial.ok else
                            f"errors={trial.errors}" if trial.errors else
                            f"driver events={trial.events}" if trial.events else "temperature limit")
        self.trials.append(trial)
        self.log(f"[opt] {phase:9s} {prof.label():38s} tflops={_f(trial.fma_tflops)} "
                 f"bw={_f(trial.read_gbps)} clk={trial.telemetry.get('gpu_clock_avg_mhz')} "
                 f"P={trial.telemetry.get('power_avg_w')}W T={trial.telemetry.get('temp_max_c')}C "
                 f"lim={trial.telemetry.get('limiter')} -> {trial.reason}")
        return trial

    def _efficiency(self, tuned: Profile, tuned_trial: Trial) -> dict:
        """Target D. Sweep clock caps below the tuned profile's sustained clock and
        keep the best perf/W that still delivers ``efficiency_floor`` of peak. A cap
        lowers the voltage the GPU picks, so power falls faster than clock."""
        cfg = self.cfg
        # Re-measure the uncapped profile with the same FMA-only run as the caps:
        # the validation trial also ran bandwidth and stress, so its power differs.
        ref = self._measure("efficiency", tuned, fma=True, bw=False)
        sustained = ref.telemetry.get("gpu_clock_avg_mhz") or tuned_trial.telemetry.get("gpu_clock_avg_mhz") or 0
        points = [_point("tuned (no cap)", tuned, ref)]
        for frac in cfg.efficiency_caps:
            cap = int(round(sustained * frac / 15) * 15)
            if cap < self.ctl.limits.gpu_clock_cap_min:
                continue
            p = Profile(f"eff{cap}", core_offset_mhz=tuned.core_offset_mhz, mem_offset_mhz=tuned.mem_offset_mhz,
                        gpu_clock_max_mhz=cap)
            t = self._measure("efficiency", p, fma=True, bw=False)
            if t.ok:
                points.append(_point(f"cap {cap}", p, t))
        good = [pt for pt in points if pt["ok"]]
        choice = model.efficiency_choice(good, cfg.efficiency_floor)
        return {"points": points, "pareto": [pt["label"] for pt in model.pareto(good)],
                "choice": choice, "floor": cfg.efficiency_floor,
                "note": "perf = FP32 FMA TFLOPS; a game or render may tolerate a different cap - confirm with "
                        "'apex research' on your own workload"}

    # -------------------------------------------------------------- search
    def run(self) -> dict:
        self.outdir.mkdir(parents=True, exist_ok=True)
        self.ctl.recover_if_needed()
        with self.ctl.session():
            result = self._search()
        result["trials"] = [asdict(t) for t in self.trials]
        result["config"] = self.cfg.as_dict()
        result["safety_limits"] = self.ctl.limits.as_dict()
        result["identity"] = self.backend.identity()
        (self.outdir / "optimizer.json").write_text(json.dumps(result, indent=2, default=str))
        (self.outdir / "optimizer.md").write_text(render_markdown(result))
        self.log(f"[opt] report written to {self.outdir / 'optimizer.md'}")
        return result

    def _search(self) -> dict:
        cfg = self.cfg
        # 1. baseline
        base = [self._measure("baseline", Profile("stock"), fma=True, bw=True)
                for _ in range(cfg.baseline_repeats)]
        if not all(t.ok for t in base):
            return {"status": "stock is not stable - fix this first (cooling, driver) before tuning",
                    "recommended": Profile("stock").as_dict()}
        tf = [t.fma_tflops for t in base]
        bw = [t.read_gbps for t in base]
        tf_sd = max(statistics.stdev(tf) if len(tf) > 1 else 0.0, 0.002 * statistics.fmean(tf))
        bw_sd = max(statistics.stdev(bw) if len(bw) > 1 else 0.0, 0.002 * statistics.fmean(bw))
        base_tf, base_bw = statistics.fmean(tf), statistics.fmean(bw)
        base_tel = base[-1].telemetry

        # 2. memory ladder
        mem_final = 0
        lo, hi = self._limit("mem")
        if self.caps.mem_offset is None or hi <= 0:
            self.log(f"[opt] memory offset not available: {self.caps.mem_offset_error}")
        else:
            best_bw, best_off, off = base_bw, 0, cfg.mem_step
            while off <= hi:
                t = self._measure("memory", Profile(f"mem{off:+d}", mem_offset_mhz=off), fma=False, bw=True)
                if not t.ok:
                    break
                if t.read_gbps > best_bw + cfg.min_gain_sigmas * bw_sd:
                    best_bw, best_off = t.read_gbps, off
                elif t.read_gbps < best_bw - cfg.min_gain_sigmas * bw_sd:
                    self.log("[opt] bandwidth fell: memory error-retry - stopping memory ladder")
                    break
                off += cfg.mem_step
            mem_final = max(0, best_off - cfg.mem_backoff_steps * cfg.mem_step) if best_off else 0

        # 3. core ladder
        core_final = 0
        lo, hi = self._limit("core")
        last_pass = 0
        if self.caps.core_offset is None or hi <= 0:
            self.log(f"[opt] core offset not available: {self.caps.core_offset_error}")
        else:
            off = cfg.core_step
            while off <= hi:
                t = self._measure("core", Profile(f"core{off:+d}", core_offset_mhz=off,
                                                  mem_offset_mhz=mem_final),
                                  fma=True, bw=False, stress_s=cfg.step_stress_seconds)
                if not t.ok:
                    break
                last_pass = off
                off += cfg.core_step
            core_final = max(0, last_pass - cfg.core_backoff)

        best = Profile("optimised", core_offset_mhz=core_final, mem_offset_mhz=mem_final)
        perf = self._measure("candidate", best, fma=True, bw=True)

        # 4. clock caps, only if power or thermal limited
        cap_note = "not tried"
        lim = perf.telemetry.get("limiter")
        if cfg.try_caps and perf.ok and lim in ("power", "thermal"):
            sustained = perf.telemetry.get("gpu_clock_avg_mhz") or 0
            best_tf, chosen = perf.fma_tflops, None
            for k in (1, 2, 3):
                cap = int(sustained - 15 * k)
                if cap < self.ctl.limits.gpu_clock_cap_min:
                    break
                p = Profile(f"cap{cap}", core_offset_mhz=core_final, mem_offset_mhz=mem_final,
                            gpu_clock_max_mhz=cap)
                t = self._measure("cap", p, fma=True, bw=False)
                if t.ok and t.fma_tflops > best_tf + cfg.min_gain_sigmas * tf_sd:
                    best_tf, chosen = t.fma_tflops, p
            if chosen:
                best = chosen
                cap_note = f"cap {chosen.gpu_clock_max_mhz} MHz helped ({lim}-limited)"
            else:
                cap_note = f"{lim}-limited, but no cap beat the uncapped profile"
        elif lim:
            cap_note = f"skipped: limiter is '{lim}', a cap can only lower performance"

        # 5. validation, stepping back on failure
        validated = None
        for attempt in range(cfg.max_validation_retries + 1):
            if best.is_stock():
                break
            t = self._measure("validate", best, fma=True, bw=True, stress_s=cfg.final_stress_seconds)
            if t.ok:
                validated = (best, t)
                break
            best = Profile("optimised", core_offset_mhz=max(0, best.core_offset_mhz - cfg.core_step),
                           mem_offset_mhz=max(0, best.mem_offset_mhz - (cfg.mem_step if attempt % 2 else 0)),
                           gpu_clock_max_mhz=best.gpu_clock_max_mhz)

        if not validated:
            return {"status": "no profile better than stock survived validation",
                    "recommended": Profile("stock").as_dict(),
                    "baseline": {"fma_tflops": base_tf, "read_gbps": base_bw, "telemetry": base_tel}}
        prof, t = validated
        eff = self._efficiency(prof, t) if cfg.efficiency_sweep else None
        return {
            "efficiency": eff,
            "status": "ok",
            "recommended": prof.as_dict(),
            "baseline": {"fma_tflops": base_tf, "fma_sd": tf_sd, "read_gbps": base_bw, "bw_sd": bw_sd,
                         "telemetry": base_tel},
            "result": {"fma_tflops": t.fma_tflops, "read_gbps": t.read_gbps, "telemetry": t.telemetry},
            "gain_pct": {"fma": (t.fma_tflops / base_tf - 1) * 100 if t.fma_tflops else None,
                         "bandwidth": (t.read_gbps / base_bw - 1) * 100 if t.read_gbps else None},
            "clock_cap": cap_note,
            "last_passing_core_offset": last_pass,
        }


def _point(label: str, prof: Profile, t: Trial) -> dict:
    p = t.telemetry.get("power_avg_w")
    return {"label": label, "profile": prof.as_dict(), "ok": t.ok, "perf": t.fma_tflops, "power": p,
            "perf_per_w": (t.fma_tflops / p) if t.fma_tflops and p else None,
            "clock": t.telemetry.get("gpu_clock_avg_mhz"), "temp_max": t.telemetry.get("temp_max_c")}


def _f(v):
    return "-" if v is None else f"{v:.3f}"


def render_markdown(r: dict) -> str:
    rec = r.get("recommended", {})
    lines = ["# APEX Blackwell Engineering Suite - optimiser result", "",
             f"**Status:** {r.get('status')}", "",
             f"**Recommended profile:** core {rec.get('core_offset_mhz', 0):+d} MHz, "
             f"memory {rec.get('mem_offset_mhz', 0):+d} MHz, clock cap {rec.get('gpu_clock_max_mhz') or 'none'}",
             ""]
    if r.get("status") == "ok":
        b, res, g = r["baseline"], r["result"], r["gain_pct"]
        lines += ["| | Stock | Recommended | Gain |", "|---|---|---|---|",
                  f"| FP32 FMA (TFLOPS) | {_f(b['fma_tflops'])} | {_f(res['fma_tflops'])} | {g['fma']:.1f}% |",
                  f"| VRAM read (GB/s) | {_f(b['read_gbps'])} | {_f(res['read_gbps'])} | {g['bandwidth']:.1f}% |",
                  f"| Avg core clock (MHz) | {b['telemetry'].get('gpu_clock_avg_mhz')} | "
                  f"{res['telemetry'].get('gpu_clock_avg_mhz')} | |",
                  f"| Avg power (W) | {b['telemetry'].get('power_avg_w')} | {res['telemetry'].get('power_avg_w')} | |",
                  f"| Max temp (C) | {b['telemetry'].get('temp_max_c')} | {res['telemetry'].get('temp_max_c')} | |",
                  "", f"Clock cap: {r.get('clock_cap')}", ""]
    eff = r.get("efficiency")
    if eff and eff.get("points"):
        lines += ["## Performance per watt (Target D)", "",
                  "| Config | TFLOPS | Avg W | TFLOPS/kW | Avg MHz | Max C | Pareto |", "|---|---|---|---|---|---|---|"]
        for pt in eff["points"]:
            ppw = pt["perf_per_w"] * 1000 if pt.get("perf_per_w") else None
            lines.append(f"| {pt['label']} | {_f(pt['perf'])} | {pt['power']} | "
                         f"{'-' if ppw is None else f'{ppw:.1f}'} | {pt['clock']} | {pt['temp_max']} | "
                         f"{'yes' if pt['label'] in eff['pareto'] else ''} |")
        ch = eff.get("choice")
        if ch:
            lines += ["", f"Efficiency choice (at least {eff['floor']:.0%} of peak): **{ch['label']}**. {eff['note']}.", ""]
    lines += ["## Every step", "", "| Phase | Profile | TFLOPS | GB/s | Avg MHz | W | Max C | Limiter | Result |",
              "|---|---|---|---|---|---|---|---|---|"]
    for t in r.get("trials", []):
        p, tel = t["profile"], t["telemetry"]
        lines.append(f"| {t['phase']} | core {p['core_offset_mhz']:+d} / mem {p['mem_offset_mhz']:+d}"
                     f"{' / cap ' + str(p['gpu_clock_max_mhz']) if p.get('gpu_clock_max_mhz') else ''} "
                     f"| {_f(t['fma_tflops'])} | {_f(t['read_gbps'])} | {tel.get('gpu_clock_avg_mhz')} "
                     f"| {tel.get('power_avg_w')} | {tel.get('temp_max_c')} | {tel.get('limiter')} | {t['reason']} |")
    lines += ["", "Apply the recommended profile with `apex apply` only after reviewing this table. "
              "It is not persistent: a reboot or driver reset returns the GPU to stock.", ""]
    return "\n".join(lines)
