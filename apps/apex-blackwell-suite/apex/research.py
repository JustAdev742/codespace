"""Component 3: automated, repeatable comparison of GPU configurations.

For every repeat, the profile order is rotated so that heat soak and battery or
fan state do not systematically favour one profile. Each run records the score,
full telemetry, and any display-driver resets Windows logged during the run.
A profile that produces a wrong result, a driver reset or an over-temperature
event is dropped from the remaining repeats. Stock is restored at the end and
on any error.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import json
import statistics
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

from . import gpu_db, winsys
from .controller import Controller, Profile, ProfileRejected
from .telemetry import Telemetry, summarize, write_csv
from .workloads import RunContext, Workload


@dataclass
class RunRecord:
    profile: str
    label: str
    repeat: int
    workload: str
    result: dict
    telemetry: dict
    driver_events: list
    started_at: str
    stable: bool
    notes: list = field(default_factory=list)


class Experiment:
    def __init__(self, backend, bench_factory, controller: Controller, workloads: list[Workload],
                 profiles: list[Profile], outdir: Path, repeats: int = 3, warmup_s: float = 10.0,
                 cooldown_s: float = 20.0, extra_sources=(), log=print, sleep=time.sleep,
                 cpu_manager=None):
        self.backend, self.bench_factory, self.ctl = backend, bench_factory, controller
        self.workloads, self.repeats = workloads, repeats
        self.warmup_s, self.cooldown_s = warmup_s, cooldown_s
        self.outdir = Path(outdir)
        self.extra_sources = list(extra_sources)
        self.log, self.sleep = log, sleep
        if not any(p.is_stock() for p in profiles):
            profiles = [Profile("stock")] + list(profiles)
        self.profiles = profiles
        self.records: list[RunRecord] = []
        self.failed: dict[str, str] = {}
        self.bench = None
        self._overtemp = False
        self.cpu = cpu_manager

    @contextlib.contextmanager
    def _cpu_guard(self):
        """Put the Windows power scheme back however the run ends."""
        try:
            yield
        finally:
            if self.cpu is not None:
                try:
                    self.cpu.restore(include_persistent=False)
                except Exception as e:  # noqa: BLE001 - journal keeps it for the next run
                    self.log(f"[research] CPU policy restore failed ({e}); 'apex recover' will retry")

    def _on_sample(self, s) -> None:
        if s.temp_c is not None and s.temp_c >= self.ctl.limits.temp_abort_c and not self._overtemp:
            self._overtemp = True
            self.log(f"[safety] GPU at {s.temp_c} C >= {self.ctl.limits.temp_abort_c} C - restoring stock now")
            self.ctl.restore()

    def _ensure_bench(self):
        if self.bench is None and self.bench_factory is not None:
            self.bench = self.bench_factory()
        return self.bench

    def _reset_bench(self):
        if self.bench is not None:
            try:
                self.bench.close()
            except Exception:  # noqa: BLE001
                pass
        self.bench = None

    def run(self) -> dict:
        self.outdir.mkdir(parents=True, exist_ok=True)
        caps = self.backend.capabilities()
        bad = {p.name: self.ctl.validate(p, caps) for p in self.profiles}
        bad = {k: v for k, v in bad.items() if v}
        if bad:
            raise ProfileRejected("; ".join(f"{k}: {'; '.join(v)}" for k, v in bad.items()))
        self.ctl.recover_if_needed()
        started = dt.datetime.now().astimezone()
        with self.ctl.session(), self._cpu_guard():
            for rep in range(self.repeats):
                order = self.profiles[rep % len(self.profiles):] + self.profiles[:rep % len(self.profiles)]
                for prof in order:
                    if prof.name in self.failed:
                        continue
                    self._run_profile(prof, rep)
                    if self.cooldown_s:
                        self.sleep(self.cooldown_s)
            if self.cpu is not None:
                self.cpu.restore(include_persistent=False)
        report = self.aggregate()
        report["started_at"] = started.isoformat()
        report["finished_at"] = dt.datetime.now().astimezone().isoformat()
        report["identity"] = _safe(self.backend.identity)
        report["capabilities"] = _safe(lambda: self.backend.capabilities().as_dict())
        report["safety_limits"] = self.ctl.limits.as_dict()
        report["profiles"] = [p.as_dict() for p in self.profiles]
        report["records"] = [asdict(r) for r in self.records]
        (self.outdir / "experiment.json").write_text(json.dumps(report, indent=2, default=str))
        (self.outdir / "report.md").write_text(render_markdown(report))
        self.log(f"[research] report written to {self.outdir / 'report.md'}")
        return report

    def _run_profile(self, prof: Profile, rep: int) -> None:
        self.log(f"[research] repeat {rep + 1}/{self.repeats}: {prof.label()}")
        try:
            if self.cpu is not None:
                self.cpu.restore(include_persistent=False)
            if prof.cpu:
                if self.cpu is None:
                    raise RuntimeError("profile has a CPU policy but CPU control is unavailable (Windows only)")
                from .cpu_policy import CpuPolicy
                self.cpu.apply(CpuPolicy.from_dict(prof.cpu), prof.name)
            if prof.gpu_is_stock():
                self.ctl.restore()
            else:
                self.ctl.apply(prof)
        except Exception as e:  # noqa: BLE001
            self.failed[prof.name] = f"apply failed: {e}"
            self.log(f"[research]   apply failed: {e}")
            return
        for w in self.workloads:
            self._overtemp = False
            t0 = dt.datetime.now().astimezone()
            notes: list[str] = []
            try:
                bench = self._ensure_bench()
                if bench is not None and self.warmup_s:
                    bench.fma(seconds=self.warmup_s, verify=False)
                tele = Telemetry(self.backend, extra_sources=self.extra_sources, on_sample=self._on_sample)
                tele.start()
                try:
                    res = w.run(RunContext(bench=bench, workdir=self.outdir))
                finally:
                    samples = tele.stop()
                if tele.errors:
                    notes += tele.errors[:3]
            except Exception as e:  # noqa: BLE001 - a crash is a result
                from .workloads import WorkloadResult
                res = WorkloadResult(w.name, w.metric, w.unit, None, w.higher_is_better, valid=False,
                                     error=f"{type(e).__name__}: {e}")
                samples = []
                self._reset_bench()
            summary = summarize(samples)
            events = winsys.driver_events_since(t0)
            stable = res.valid and not events and not self._overtemp
            if self._overtemp:
                notes.append("aborted: over temperature")
            if events:
                notes.append(f"{len(events)} display-driver event(s) logged during run")
            tag = f"{prof.name}_r{rep + 1}_{w.name}"
            if samples:
                write_csv(samples, self.outdir / "telemetry" / f"{tag}.csv")
            rec = RunRecord(prof.name, prof.label(), rep + 1, w.name, res.as_dict(), summary, events,
                            t0.isoformat(), stable, notes)
            self.records.append(rec)
            val = f"{res.value} {res.unit}" if res.value is not None else res.error
            self.log(f"[research]   {w.name}: {val}  power {summary.get('power_avg_w')} W  "
                     f"clock {summary.get('gpu_clock_avg_mhz')} MHz  max {summary.get('temp_max_c')} C  "
                     f"limiter: {summary.get('limiter')}  {'OK' if stable else 'UNSTABLE'}")
            if not stable:
                self.failed[prof.name] = res.error or "; ".join(notes) or "unstable"
                if not prof.is_stock():
                    self.ctl.restore()
                    if self.cpu is not None:
                        self.cpu.restore(include_persistent=False)
                return

    def aggregate(self) -> dict:
        table = []
        for w in self.workloads:
            rows = [self._row(w, p) for p in self.profiles]
            base = next((r["mean"] for r, p in zip(rows, self.profiles) if p.is_stock()), None)
            for r in rows:
                if base and r["mean"] is not None:
                    d = (r["mean"] - base) / base * 100
                    r["delta_pct"] = round(d if w.higher_is_better else -d, 2)
            table += rows
        return {"table": table, "failed_profiles": self.failed}

    def _row(self, w: Workload, p: Profile) -> dict:
        runs = [r for r in self.records if r.profile == p.name and r.workload == w.name]
        ok = [r for r in runs if r.stable and r.result["value"] is not None]
        vals = [r.result["value"] for r in ok]
        row = {"workload": w.name, "metric": w.metric, "unit": w.unit,
               "higher_is_better": w.higher_is_better, "profile": p.name, "label": p.label(),
               "is_stock": p.is_stock(), "runs": len(runs), "stable_runs": len(ok),
               "failed": self.failed.get(p.name),
               "mean": statistics.fmean(vals) if vals else None,
               "stdev": (statistics.stdev(vals) if len(vals) > 1 else 0.0) if vals else None}
        for key in ("power_avg_w", "gpu_clock_avg_mhz", "mem_clock_avg_mhz", "temp_max_c",
                    "energy_j", "cpu_package_w_avg", "gpu_hotspot_c_max"):
            xs = [r.telemetry.get(key) for r in ok if r.telemetry.get(key) is not None]
            row[key] = round(statistics.fmean(xs), 2) if xs else None
        lim = [r.telemetry.get("limiter") for r in ok if r.telemetry.get("limiter")]
        row["limiter"] = max(set(lim), key=lim.count) if lim else None
        if row["mean"] and row["power_avg_w"]:
            row["perf_per_w"] = row["mean"] / row["power_avg_w"]
        return row


def _safe(fn):
    try:
        return fn()
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)}


def _fmt(v, nd=1, unit=""):
    if v is None:
        return "-"
    return f"{v:.{nd}f}{unit}" if isinstance(v, float) else f"{v}{unit}"


def headline_rows(report: dict) -> list[dict]:
    """Stock vs best stable modified result vs RTX 5060/5070 references."""
    rows = []
    for wname in dict.fromkeys(r["workload"] for r in report["table"]):
        rs = [r for r in report["table"] if r["workload"] == wname]
        stock = next((r for r in rs if r.get("is_stock")), None)
        mods = [r for r in rs if r is not stock and r["mean"] is not None and not r.get("failed")]
        hib = rs[0]["higher_is_better"]
        best = (max if hib else min)(mods, key=lambda r: r["mean"]) if mods else None
        rows.append({"workload": wname, "unit": rs[0]["unit"], "stock": stock, "best": best,
                     "ref_5060": gpu_db.best_reference(wname, "RTX 5060 Laptop"),
                     "ref_5070": gpu_db.best_reference(wname, "RTX 5070 Laptop"),
                     "ref_desktop": gpu_db.best_reference(wname, "RX 6700 XT")})
    return rows


def render_markdown(report: dict) -> str:
    ident = report.get("identity") or {}
    lines = [
        "# APEX Blackwell Engineering Suite - configuration comparison",
        "",
        f"- GPU: {ident.get('name')}  (device {ident.get('pci_device_id')}, subsystem {ident.get('pci_subsystem_id')})",
        f"- VBIOS {ident.get('vbios_version')}, driver {ident.get('driver_version')}",
        f"- Run: {report.get('started_at')} to {report.get('finished_at')}",
        "",
        "## Headline: stock vs best stable configuration vs RTX 5060/5070 Laptop references",
        "",
        "| Workload | Stock 5050 | Best modified 5050 | Gain | Power stock / mod | Max temp stock / mod "
        "| Stable runs | RTX 5060 Laptop ref | RTX 5070 Laptop ref | RX 6700 XT ref | Mod as % of 5060 / 5070 / 6700 XT |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for h in headline_rows(report):
        s, b, r6, r7, rd = h["stock"], h["best"], h["ref_5060"], h["ref_5070"], h["ref_desktop"]
        sm = s["mean"] if s else None
        bm = b["mean"] if b else None
        hib = (b or s or {}).get("higher_is_better", True)

        def pct(ref):
            if not (bm and ref):
                return "-"
            return f"{(bm / ref['value'] if hib else ref['value'] / bm) * 100:.0f}%"
        lines.append(
            f"| {h['workload']} ({h['unit']}) | {_fmt(sm, 2)} | {_fmt(bm, 2)} {('[' + b['label'] + ']') if b else ''} "
            f"| {_fmt(b.get('delta_pct') if b else None, 1, '%')} "
            f"| {_fmt(s.get('power_avg_w') if s else None)} / {_fmt(b.get('power_avg_w') if b else None)} W "
            f"| {_fmt(s.get('temp_max_c') if s else None)} / {_fmt(b.get('temp_max_c') if b else None)} C "
            f"| {(b['stable_runs'] if b else 0)}/{(b['runs'] if b else 0)} "
            f"| {gpu_db.ref_label(r6)} | {gpu_db.ref_label(r7)} | {gpu_db.ref_label(rd)} "
            f"| {pct(r6)} / {pct(r7)} / {pct(rd)} |")
    lines += ["", "Each reference says what it is: *theoretical* = spec-sheet peak (no real kernel reaches it), "
              "*median* = many other machines pooled across power limits, *1 device* = one review machine, "
              "*vendor claim* = manufacturer figure, *unverified* = seen only in a search snippet. None was "
              "measured on this laptop with these settings, so a percentage is directional, not definitive. "
              "Sources: `apex/gpu_db.py`.", ""]
    lines += ["## All configurations", "",
              "| Workload | Profile | Mean | SD | vs stock | Avg power | Perf/W | Avg core MHz | Avg mem MHz "
              "| Max temp | Limiter | Stable |", "|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in report["table"]:
        lines.append(
            f"| {r['workload']} | {r['label']} | {_fmt(r['mean'], 3)} | {_fmt(r['stdev'], 3)} "
            f"| {_fmt(r.get('delta_pct'), 1, '%')} | {_fmt(r['power_avg_w'])} W | {_fmt(r.get('perf_per_w'), 4)} "
            f"| {_fmt(r['gpu_clock_avg_mhz'], 0)} | {_fmt(r['mem_clock_avg_mhz'], 0)} | {_fmt(r['temp_max_c'])} "
            f"| {r['limiter'] or '-'} | {r['stable_runs']}/{r['runs']}{' FAILED: ' + r['failed'] if r.get('failed') else ''} |")
    if report.get("failed_profiles"):
        lines += ["", "## Profiles dropped as unstable", ""]
        for k, v in report["failed_profiles"].items():
            lines.append(f"- **{k}**: {v}")
    lines += ["", "## How to read this", "",
              "- *Limiter* is what held clocks down while the GPU was busy: `power` (TGP reached), `thermal`, "
              "or `voltage/frequency curve` (no NVML limiter set: the GPU is at the top of its V/F curve, "
              "where only a core offset raises clocks and a higher power limit would change nothing).",
              "- A run counts as stable only if the workload verified its own results, no display-driver "
              "reset was logged by Windows, and the GPU stayed below the abort temperature.",
              "- Differences smaller than about two standard deviations are noise.", ""]
    return "\n".join(lines)
