"""Command line: ``python -m lbes <command>`` (or ``lbes <command>`` once installed).

Read-only commands: discover, status, monitor, bench.
Commands that change GPU settings: apply, restore, research, optimize. Each
prints exactly what it will change and asks first (``--yes`` skips the
question). All changes are NVML clock/offset settings that a reboot or driver
reset also clears; nothing touches firmware, voltage or Lenovo EC settings.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
from pathlib import Path

from . import __version__, gpu_db, winsys
from .backend import BackendError
from .controller import Controller, Profile, ProfileRejected, SafetyLimits

KEPT_FILE = "kept_profile.json"


# ------------------------------------------------------------------ setup
def default_state_dir(simulate: bool) -> Path:
    if winsys.IS_WINDOWS:
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "LBES"
    else:
        base = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state")) / "lbes"
    return base / ("simulated" if simulate else "gpu0")


def results_dir(args, command: str) -> Path:
    if getattr(args, "out", None):
        return Path(args.out)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    tag = "-sim" if args.simulate else ""
    return Path.cwd() / "lbes-results" / f"{command}{tag}-{stamp}"


class Env:
    """Backend, benchmark factory and controller for one invocation."""

    def __init__(self, args):
        self.args = args
        self.simulate = args.simulate
        if self.simulate:
            from .sim import SimBackend, SimBench, SimGpu
            self.gpu = SimGpu()
            self.backend = SimBackend(self.gpu)
            self.bench_factory = lambda: SimBench(self.gpu)
            self.sleep = lambda s: self.gpu.run(s, activity=0.02)
        else:
            from .backend import NvmlBackend
            self.backend = NvmlBackend(args.device)
            dev = args.device or 0

            def factory():
                from .cuda import CudaBench
                return CudaBench(dev)
            self.bench_factory = factory
            self.sleep = time.sleep
        self.state_dir = Path(args.state_dir) if args.state_dir else default_state_dir(self.simulate)
        limits = SafetyLimits(expert=args.expert)
        if args.temp_abort:
            limits.temp_abort_c = args.temp_abort
        self.ctl = Controller(self.backend, self.state_dir, limits)
        self.extra_sources = []
        if winsys.IS_WINDOWS and not self.simulate and not getattr(args, "no_hwinfo", False):
            from . import hwinfo
            src, why = hwinfo.try_source()
            if src:
                self.extra_sources.append(src)
            print(f"[hwinfo] {why}")

    @property
    def kept_path(self) -> Path:
        return self.state_dir / KEPT_FILE

    def forget_kept(self) -> None:
        if self.kept_path.exists():
            self.kept_path.unlink()


def confirm(args, lines: list[str]) -> bool:
    print("\nThis will change GPU settings:")
    for line in lines:
        print(f"  - {line}")
    print("  (NVML settings only: cleared by 'lbes restore', a driver reset or a reboot.)")
    if args.yes:
        return True
    try:
        return input("Proceed? [y/N] ").strip().lower() in ("y", "yes")
    except EOFError:
        return False


def _print_json(obj) -> None:
    print(json.dumps(obj, indent=2, default=str))


# --------------------------------------------------------------- commands
def cmd_discover(args) -> int:
    from .discover import discover
    backend = None
    if args.simulate:
        from .sim import SimBackend
        backend = SimBackend()
    out = results_dir(args, "discover")
    rep = discover(backend=backend, outdir=out, redact=not args.no_redact,
                   run_collector=not args.no_collector and not args.simulate,
                   cuda=not args.no_cuda)
    print("\nFindings:")
    for f in rep["findings"]:
        print(f"  [{f['level']:6s}] {f['topic']}: {f['text']}")
    print(f"\nReport: {out / 'discovery.md'}")
    print("Send discovery.json (and the collector zip from your Desktop, if you ran it separately).")
    return 0


def cmd_status(args) -> int:
    env = Env(args)
    out = {"state_dir": str(env.state_dir),
           "stock_snapshot": env.ctl.stock_state().as_dict() if env.ctl.stock_state() else None,
           "crash_marker": env.ctl.marker_path.exists(),
           "kept_profile": json.loads(env.kept_path.read_text()) if env.kept_path.exists() else None,
           "current": env.backend.state().as_dict(),
           "capabilities": env.backend.capabilities().as_dict(),
           "safety_limits": env.ctl.limits.as_dict()}
    _print_json(out)
    return 0


def cmd_monitor(args) -> int:
    from .telemetry import format_sample, summarize, write_csv
    env = Env(args)
    env.ctl.recover_if_needed()
    samples = []
    t_end = time.monotonic() + args.duration if args.duration else None
    print("Ctrl+C to stop.")
    try:
        while t_end is None or time.monotonic() < t_end:
            if env.simulate:
                env.gpu.run(args.interval, activity=1.0)
            s = env.backend.sample()
            for src in env.extra_sources:
                try:
                    s.extra.update(src())
                except Exception as e:  # noqa: BLE001
                    s.extra["hwinfo_error"] = str(e)[:60]
            samples.append(s)
            print(time.strftime("%H:%M:%S"), format_sample(s), flush=True)
            if not env.simulate:
                time.sleep(args.interval)
    except KeyboardInterrupt:
        pass
    if samples:
        _print_json(summarize(samples, util_threshold=0))
    if args.csv and samples:
        write_csv(samples, Path(args.csv))
        print(f"CSV: {args.csv}")
    return 0


def cmd_bench(args) -> int:
    from .research import _safe
    from .telemetry import Telemetry, summarize
    from .workloads import BandwidthWorkload, FmaWorkload, RunContext, StressWorkload
    env = Env(args)
    env.ctl.recover_if_needed()
    out = results_dir(args, "bench")
    out.mkdir(parents=True, exist_ok=True)
    work = [FmaWorkload(args.fma), BandwidthWorkload(args.bw)]
    if args.stress:
        work.append(StressWorkload(args.stress))
    bench = env.bench_factory()
    results = {"identity": _safe(env.backend.identity), "state": env.backend.state().as_dict(),
               "bench_device": bench.info.as_dict(), "workloads": []}
    try:
        for w in work:
            t0 = dt.datetime.now().astimezone()
            tele = Telemetry(env.backend, extra_sources=env.extra_sources).start()
            try:
                r = w.run(RunContext(bench=bench, workdir=out))
            finally:
                samples = tele.stop()
            s = summarize(samples)
            ev = winsys.driver_events_since(t0)
            results["workloads"].append({"result": r.as_dict(), "telemetry": s, "driver_events": ev})
            refs = gpu_db.references_for(w.name)
            ref_txt = "  ".join(f"{x['gpu']} peak {x['value']}" for x in refs)
            print(f"{w.name:10s} {r.value} {r.unit}  valid={r.valid}  clock {s.get('gpu_clock_avg_mhz')} MHz  "
                  f"power {s.get('power_avg_w')} W  max {s.get('temp_max_c')} C  limiter: {s.get('limiter')}")
            if ref_txt:
                print(f"           theoretical: {ref_txt}")
            if ev:
                print(f"           WARNING: {len(ev)} display-driver event(s) during this run")
    finally:
        bench.close()
    (out / "bench.json").write_text(json.dumps(results, indent=2, default=str))
    print(f"\nSaved {out / 'bench.json'}")
    return 0


def _profile_from_args(args) -> Profile:
    return Profile(args.name or "manual", core_offset_mhz=args.core, mem_offset_mhz=args.mem,
                   gpu_clock_max_mhz=args.cap, gpu_clock_min_mhz=None, power_limit_w=args.power)


def cmd_apply(args) -> int:
    from .telemetry import format_sample
    env = Env(args)
    env.ctl.recover_if_needed()
    prof = _profile_from_args(args)
    caps = env.backend.capabilities()
    problems = env.ctl.validate(prof, caps)
    if problems:
        print("Rejected:\n  " + "\n  ".join(problems))
        return 2
    if prof.is_stock():
        print("Nothing to apply (all values stock). Use 'lbes restore' to return to stock.")
        return 0
    if not confirm(args, [prof.label()] + (["kept after exit (no temperature watchdog)"] if args.keep else
                                           ["held while this window is open; stock restored on exit"])):
        print("Cancelled.")
        return 1
    if args.keep:
        rep = env.ctl.apply(prof, caps)
        env.ctl.marker_path.unlink(missing_ok=True)
        env.kept_path.write_text(json.dumps({"profile": prof.as_dict(), "applied_at": time.time(),
                                             "readback": rep.readback}, indent=2))
        print("Applied:", ", ".join(rep.actions))
        print("Readback:", rep.readback)
        print("Kept. Undo with: python -m lbes restore  (or reboot)")
        return 0
    with env.ctl.session():
        rep = env.ctl.apply(prof, caps)
        print("Applied:", ", ".join(rep.actions))
        print("Holding. Ctrl+C or close this window to restore stock.")
        try:
            while True:
                if env.simulate:
                    env.gpu.run(1.0, activity=1.0)
                s = env.backend.sample()
                print(time.strftime("%H:%M:%S"), format_sample(s), flush=True)
                if s.temp_c is not None and s.temp_c >= env.ctl.limits.temp_abort_c:
                    print(f"[safety] {s.temp_c} C >= {env.ctl.limits.temp_abort_c} C - restoring stock")
                    break
                if args.duration and args.duration > 0:
                    args.duration -= 1
                    if args.duration <= 0:
                        break
                if not env.simulate:
                    time.sleep(1.0)
        except KeyboardInterrupt:
            pass
    env.forget_kept()
    return 0


def cmd_restore(args) -> int:
    env = Env(args)
    notes = env.ctl.restore(zero=args.zero)
    env.forget_kept()
    failed = [n for n in notes if n.startswith("FAILED")]
    print("Stock restored." if not failed else "Some steps failed - reboot to be certain.")
    return 1 if failed else 0


QUICK_PLAN = {
    "repeats": 3, "warmup_s": 10, "cooldown_s": 20,
    "workloads": [{"type": "fma", "seconds": 20}, {"type": "bandwidth", "seconds": 12}],
    "profiles": [
        {"name": "mem+500", "mem_offset_mhz": 500},
        {"name": "mem+1000", "mem_offset_mhz": 1000},
        {"name": "core+100", "core_offset_mhz": 100},
        {"name": "core+100_mem+1000", "core_offset_mhz": 100, "mem_offset_mhz": 1000},
    ],
}


def cmd_research(args) -> int:
    from .research import Experiment
    from .workloads import from_spec
    env = Env(args)
    plan = json.loads(Path(args.plan).read_text()) if args.plan else QUICK_PLAN
    if args.repeats:
        plan["repeats"] = args.repeats
    profiles = [Profile.from_dict(p) for p in plan["profiles"]]
    workloads = [from_spec(w) for w in plan["workloads"]]
    caps = env.backend.capabilities()
    bad = {p.name: env.ctl.validate(p, caps) for p in profiles}
    bad = {k: v for k, v in bad.items() if v}
    if bad:
        for k, v in bad.items():
            print(f"Rejected {k}: {'; '.join(v)}")
        return 2
    lines = [p.label() for p in profiles if not p.is_stock()]
    lines.append(f"workloads: {', '.join(w.name for w in workloads)}; repeats {plan.get('repeats', 3)}; "
                 "stock restored after each profile and at the end")
    if not confirm(args, lines):
        print("Cancelled.")
        return 1
    out = results_dir(args, "research")
    exp = Experiment(env.backend, env.bench_factory, env.ctl, workloads, profiles, out,
                     repeats=plan.get("repeats", 3), warmup_s=plan.get("warmup_s", 10),
                     cooldown_s=plan.get("cooldown_s", 20), extra_sources=env.extra_sources,
                     sleep=env.sleep)
    exp.run()
    env.forget_kept()
    print(f"\nReport: {out / 'report.md'}")
    return 0


def cmd_optimize(args) -> int:
    from .optimizer import Optimizer, OptimizerConfig
    env = Env(args)
    cfg = OptimizerConfig()
    if args.quick:
        cfg = OptimizerConfig(fma_seconds=6, bw_seconds=4, step_stress_seconds=15,
                              final_stress_seconds=120, baseline_repeats=2)
    if args.final_stress:
        cfg.final_stress_seconds = args.final_stress
    if args.no_caps:
        cfg.try_caps = False
    L = env.ctl.limits
    caps = env.backend.capabilities()
    rng = lambda r, lo, hi: (f"{max(r.min, lo) if not L.expert else r.min}.."  # noqa: E731
                             f"{min(r.max, hi) if not L.expert else r.max}") if r else "unavailable"
    lines = [f"memory offset ladder in {cfg.mem_step} MHz steps within "
             f"{rng(caps.mem_offset, L.mem_offset_min, L.mem_offset_max)}",
             f"core offset ladder in {cfg.core_step} MHz steps within "
             f"{rng(caps.core_offset, L.core_offset_min, L.core_offset_max)}, each with a verified stress run",
             "clock caps (lower voltage) only if power/thermal limited",
             f"final {cfg.final_stress_seconds:.0f}s verified stress; stock restored at the end",
             f"abort at {L.temp_abort_c} C or on any computation error / driver reset"]
    if not confirm(args, lines):
        print("Cancelled.")
        return 1
    out = results_dir(args, "optimize")
    r = Optimizer(env.backend, env.bench_factory, env.ctl, out, cfg).run()
    env.forget_kept()
    rec = r["recommended"]
    print(f"\n{r['status']}")
    print(f"Recommended: core {rec['core_offset_mhz']:+d} MHz, memory {rec['mem_offset_mhz']:+d} MHz, "
          f"cap {rec.get('gpu_clock_max_mhz') or 'none'}")
    print(f"Report: {out / 'optimizer.md'}")
    if r["status"] == "ok":
        print(f"To use it: python -m lbes apply --core {rec['core_offset_mhz']} --mem {rec['mem_offset_mhz']}"
              + (f" --cap {rec['gpu_clock_max_mhz']}" if rec.get("gpu_clock_max_mhz") else ""))
    return 0


# ------------------------------------------------------------------ parser
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="lbes", description="LOQ Blackwell Engineering Suite")
    p.add_argument("--version", action="version", version=__version__)
    p.add_argument("--simulate", action="store_true", help="use the built-in simulated GPU (no hardware)")
    p.add_argument("--device", type=int, default=None, help="NVML/CUDA device index (default: first)")
    p.add_argument("--state-dir", help="where stock snapshot and crash marker live")
    p.add_argument("--expert", action="store_true",
                   help="allow the driver's full offset range instead of the suite's tighter caps")
    p.add_argument("--temp-abort", type=float, default=None, help="restore stock at this GPU temp (C), default 90")
    p.add_argument("-y", "--yes", action="store_true", help="do not ask for confirmation")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("discover", help="read-only hardware/firmware identification report")
    s.add_argument("--out")
    s.add_argument("--no-redact", action="store_true", help="keep serial numbers and UUIDs")
    s.add_argument("--no-collector", action="store_true", help="skip the PowerShell laptop/firmware collector")
    s.add_argument("--no-cuda", action="store_true")
    s.set_defaults(fn=cmd_discover)

    s = sub.add_parser("status", help="show stock snapshot, current settings and capabilities")
    s.set_defaults(fn=cmd_status)

    s = sub.add_parser("monitor", help="live telemetry")
    s.add_argument("--interval", type=float, default=1.0)
    s.add_argument("--duration", type=float, default=0.0, help="seconds (0 = until Ctrl+C)")
    s.add_argument("--csv")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_monitor)

    s = sub.add_parser("bench", help="built-in CUDA workloads at the current settings")
    s.add_argument("--fma", type=float, default=20.0, help="FP32 FMA seconds")
    s.add_argument("--bw", type=float, default=12.0, help="bandwidth seconds")
    s.add_argument("--stress", type=float, default=0.0, help="verified stress seconds (0 = skip)")
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_bench)

    s = sub.add_parser("apply", help="apply a profile (relative to stock)")
    s.add_argument("--core", type=int, default=0, help="core clock offset, MHz")
    s.add_argument("--mem", type=int, default=0, help="memory clock offset, MHz")
    s.add_argument("--cap", type=int, default=None, help="maximum core clock, MHz (lowers voltage)")
    s.add_argument("--power", type=float, default=None, help="power limit W (only if NVML allows a range)")
    s.add_argument("--name")
    s.add_argument("--keep", action="store_true", help="leave applied after exit")
    s.add_argument("--duration", type=int, default=0, help="hold this many seconds, then restore")
    s.set_defaults(fn=cmd_apply)

    s = sub.add_parser("restore", help="return to the saved stock state")
    s.add_argument("--zero", action="store_true", help="ignore the snapshot and set all offsets to 0")
    s.set_defaults(fn=cmd_restore)

    s = sub.add_parser("research", help="compare profiles across workloads, repeated, with full telemetry")
    s.add_argument("--plan", help="plan JSON (see examples/); default: a quick built-in plan")
    s.add_argument("--repeats", type=int)
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_research)

    s = sub.add_parser("optimize", help="search for the best stable profile")
    s.add_argument("--quick", action="store_true", help="shorter runs (less certain result)")
    s.add_argument("--final-stress", type=float, help="seconds of verified stress for the final profile")
    s.add_argument("--no-caps", action="store_true", help="do not try clock caps")
    s.add_argument("--out")
    s.set_defaults(fn=cmd_optimize)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.fn(args)
    except ProfileRejected as e:
        print(f"Rejected: {e}", file=sys.stderr)
        return 2
    except BackendError as e:
        print(f"GPU backend error: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Interrupted.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
