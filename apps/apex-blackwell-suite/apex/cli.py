"""Command line: ``python -m apex <command>`` (or ``apex <command>`` once installed).

Read-only: discover, status, monitor, bench, advise, model fit, membench, opencl,
lab compare, cpu status, profile list/show, recovery status, dashboard.
Changing settings: apply, profile apply, research, optimize, profile compare,
model probe (load only), lab run (load only), recovery install. Each prints what
it will change and asks first (``--yes`` skips the question).

What can change: NVML clock offsets/caps (cleared by a reboot or driver reset) and
a temporary Windows power scheme ``APEX <name>`` (survives a reboot, so it goes
through the recovery journal). Nothing touches firmware, voltage tables, the EC,
or your own power schemes.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import time
from pathlib import Path

from . import __version__, gpu_db, recovery, winsys
from .backend import BackendError
from .controller import Controller, Profile, ProfileRejected, SafetyLimits
from .recovery import Journal, boot_id

KEPT_FILE = "kept_profile.json"


# ------------------------------------------------------------------ setup
def default_state_dir(simulate: bool) -> Path:
    if winsys.IS_WINDOWS:
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "APEX"
    else:
        base = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state")) / "apex"
    return base / ("simulated" if simulate else "gpu0")


def results_dir(args, command: str) -> Path:
    if getattr(args, "out", None):
        return Path(args.out)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    tag = "-sim" if args.simulate else ""
    return Path.cwd() / "apex-results" / f"{command}{tag}-{stamp}"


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
        self.state_dir.mkdir(parents=True, exist_ok=True)
        limits = SafetyLimits(expert=args.expert)
        if args.temp_abort:
            limits.temp_abort_c = args.temp_abort
        self.ctl = Controller(self.backend, self.state_dir, limits)
        self.journal = Journal(self.state_dir)
        self.cpu = None
        self.cpu_why = ""
        from .cpu_policy import CpuPolicyManager, FakePowercfg
        if self.simulate:
            fake = FakePowercfg(str(self.state_dir / "fake_powercfg.json"))
            self.cpu = CpuPolicyManager(self.journal, runner=fake)
            self.gpu.cpu_policy_source = fake.active_values
        elif winsys.IS_WINDOWS:
            self.cpu = CpuPolicyManager(self.journal)
        else:
            self.cpu_why = "CPU power policy uses Windows power schemes; not available on this OS"
        self.extra_sources = []
        if not self.simulate and not getattr(args, "no_hwinfo", False):
            if winsys.IS_WINDOWS:
                from . import hwinfo
                src, why = hwinfo.try_source()
                if src:
                    self.extra_sources.append(src)
                print(f"[hwinfo] {why}")
            from . import winperf
            sys_src, why = winperf.try_source()
            if sys_src:
                self.extra_sources.append(sys_src.flat)
        self._release: Path | None = None

    # ---------------------------------------------------------- watchdog
    def start_watchdog(self) -> None:
        """A detached process that restores everything if this one dies without
        cleaning up (killed, crashed, console closed)."""
        if self._release is not None or getattr(self.args, "no_watchdog", False):
            return
        extra = (["--simulate"] if self.simulate else []) + \
                (["--device", str(self.args.device)] if self.args.device is not None else [])
        proc, rel = recovery.spawn_watchdog(self.state_dir, extra)
        if proc is None:
            print("[recovery] watchdog could not start; the journal still recovers on the next run")
            return
        self._release = rel

    def release_watchdog(self) -> None:
        if self._release is not None:
            try:
                self._release.write_text("released")
            except OSError:
                pass
            self._release = None

    def vram_total_mib(self):
        try:
            return self.backend.identity().get("memory_total_mib")
        except Exception:  # noqa: BLE001
            return None

    @property
    def kept_path(self) -> Path:
        return self.state_dir / KEPT_FILE

    def forget_kept(self) -> None:
        if self.kept_path.exists():
            self.kept_path.unlink()


def recover_all(env: Env, log=print) -> list[str]:
    """Every recovery layer in one place (used by 'recover', the watchdog and the logon task)."""
    from .cpu_policy import RESOURCE
    notes: list[str] = []
    if env.ctl.recover_if_needed():
        notes.append("GPU: stock restored from the crash marker")
    from .ue5 import FILE_RESOURCE, undo_file
    handlers = {RESOURCE: env.cpu.undo} if env.cpu else {}
    handlers[FILE_RESOURCE] = undo_file          # an interrupted UE config write
    from . import winopt
    handlers[winopt.RESOURCE] = winopt.undo_registry   # an interrupted per-user Windows setting write
    notes += recovery.replay(env.journal, handlers, log=log, include_persistent="other_boot")
    if env.cpu:
        try:
            notes += env.cpu.cleanup_orphans()
        except OSError as e:
            notes.append(f"power scheme check failed: {e}")
    if env.kept_path.exists():
        try:
            kept = json.loads(env.kept_path.read_text())
        except ValueError:
            kept = {}
        if kept.get("boot") != boot_id():
            env.forget_kept()
            notes.append("kept GPU profile was cleared by a reboot (re-apply it if you want it)")
    env.journal.compact()
    return notes


RESULT_KINDS = {"report": "Desktop-replacement report", "lab": "Lab run", "baseline": "Baseline",
                "cpu-bench": "CPU benchmark", "cpu-sustain": "CPU sustained", "storage": "Storage",
                "windows-audit": "Windows audit", "ai-sweep": "AI sweep", "ue5-tune": "UE5 tuning",
                "experiment": "Profile comparison", "optimize": "GPU optimiser"}


def latest_results(state_dir: Path) -> list[dict]:
    """The newest ledger entry of each kind, for the dashboard. Failed results are in the ledger too."""
    from . import evidence
    try:
        rows = evidence.ledger(state_dir)
    except OSError:
        return []
    out: dict[str, dict] = {}
    for r in rows:
        if r.get("kind") in RESULT_KINDS:
            out[r["kind"]] = r
    return [{"kind": RESULT_KINDS[k], "time": r.get("time"), "path": r.get("path"),
             "summary": ", ".join(f"{a.replace('_', ' ')}: {b}" for a, b in (r.get("summary") or {}).items()
                                  if b is not None)[:200]}
            for k, r in sorted(out.items(), key=lambda kv: kv[1].get("time") or "", reverse=True)]


def confirm(args, lines: list[str], cpu: bool = False) -> bool:
    print("\nThis will change settings:")
    for line in lines:
        print(f"  - {line}")
    print("  (GPU: NVML clock settings, cleared by 'apex restore', a driver reset or a reboot.)")
    if cpu:
        print("  (CPU: a temporary power scheme 'APEX <name>'; your own schemes are untouched. Undone by "
              "'apex restore' or, after a crash, by the watchdog / next APEX run.)")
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


def _hold(env: Env, prof: Profile, keep: bool, duration: float) -> int:
    """Apply a profile (GPU and/or CPU part) and either keep it or hold it until exit."""
    import contextlib
    from .cpu_policy import CpuPolicy
    from .telemetry import format_sample
    caps = env.backend.capabilities()
    if prof.cpu and env.cpu is None:
        print(f"Rejected: {env.cpu_why}")
        return 2
    if keep:
        rep = None
        if prof.cpu:
            env.cpu.apply(CpuPolicy.from_dict(prof.cpu), prof.name, persistent=True)
        if not prof.gpu_is_stock():
            rep = env.ctl.apply(prof, caps)
            env.ctl.marker_path.unlink(missing_ok=True)
            print("Applied:", ", ".join(rep.actions))
            print("Readback:", rep.readback)
        env.kept_path.write_text(json.dumps({"profile": prof.as_dict(), "applied_at": time.time(),
                                             "boot": boot_id(), "readback": rep.readback if rep else None},
                                            indent=2))
        print("Kept. Undo with: python -m apex restore" +
              ("  (a reboot clears the GPU part; the next APEX run then removes the CPU part)" if prof.cpu
               else "  (or reboot)"))
        return 0
    env.start_watchdog()
    gpu_ctx = env.ctl.session() if not prof.gpu_is_stock() else contextlib.nullcontext()
    try:
        with gpu_ctx:
            if prof.cpu:
                env.cpu.apply(CpuPolicy.from_dict(prof.cpu), prof.name, persistent=False)
            if not prof.gpu_is_stock():
                rep = env.ctl.apply(prof, caps)
                print("Applied:", ", ".join(rep.actions))
            print("Holding. Ctrl+C or close this window to restore.")
            left = duration
            try:
                while True:
                    if env.simulate:
                        env.gpu.run(1.0, activity=1.0)
                    s = env.backend.sample()
                    print(time.strftime("%H:%M:%S"), format_sample(s), flush=True)
                    if s.temp_c is not None and s.temp_c >= env.ctl.limits.temp_abort_c:
                        print(f"[safety] {s.temp_c} C >= {env.ctl.limits.temp_abort_c} C - restoring")
                        break
                    if duration and duration > 0:
                        left -= 1
                        if left <= 0:
                            break
                    if not env.simulate:
                        time.sleep(1.0)
            except KeyboardInterrupt:
                pass
    finally:
        if prof.cpu and env.cpu:
            env.cpu.restore(include_persistent=False)
        env.release_watchdog()
    env.forget_kept()
    return 0


def cmd_apply(args) -> int:
    env = Env(args)
    recover_all(env)
    prof = _profile_from_args(args)
    problems = env.ctl.validate(prof, env.backend.capabilities())
    if problems:
        print("Rejected:\n  " + "\n  ".join(problems))
        return 2
    if prof.is_stock():
        print("Nothing to apply (all values stock). Use 'apex restore' to return to stock.")
        return 0
    if not confirm(args, [prof.label()] + (["kept after exit (no temperature watchdog)"] if args.keep else
                                           ["held while this window is open; stock restored on exit"])):
        print("Cancelled.")
        return 1
    return _hold(env, prof, args.keep, args.duration)


def cmd_restore(args) -> int:
    env = Env(args)
    notes = env.ctl.restore(zero=args.zero)
    if env.cpu:
        try:
            notes += env.cpu.restore(include_persistent=True)
        except OSError as e:
            notes.append(f"FAILED power scheme restore: {e}")
    env.forget_kept()
    failed = [n for n in notes if n.startswith("FAILED")]
    print("Stock restored." if not failed else "Some steps failed - reboot to be certain (GPU), or "
          "select your usual plan in Control Panel > Power Options (CPU).")
    return 1 if failed else 0


def cmd_recover(args) -> int:
    env = Env(args)
    log_path = env.state_dir / "recovery.log"

    def log(msg):
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(f"{dt.datetime.now().isoformat(timespec='seconds')} {msg}\n")
        if not args.quiet:
            print(msg)
    notes = recover_all(env, log=log)
    log(f"[recover] done: {len(notes)} action(s)" if notes else "[recover] nothing to recover")
    return 0


def cmd_watchdog(args) -> int:
    env = Env(args)
    log_path = env.state_dir / "watchdog.log"

    def log(msg):
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(f"{dt.datetime.now().isoformat(timespec='seconds')} {msg}\n")
    log(f"[watchdog] watching pid {args.parent}")
    how = recovery.watch(args.parent, lambda: recover_all(env, log=log), stop_file=Path(args.release_file))
    log(f"[watchdog] {how}")
    return 0


def cmd_applied(args) -> int:
    """Everything APEX has changed right now, with the command that undoes each (read-only).
    Exit code 0: nothing applied; 3: something is (the uninstaller relies on this)."""
    from . import applied
    note = ""
    try:
        env = Env(args)
        items = applied.collect(env.state_dir, backend=env.backend, stock=env.ctl.stock_state(),
                                cpu=env.cpu, journal=env.journal)
    except Exception as e:  # noqa: BLE001 - no NVML (driver missing or reset): check everything else
        from .cpu_policy import CpuPolicyManager
        state_dir = Path(args.state_dir) if args.state_dir else default_state_dir(args.simulate)
        cpu = CpuPolicyManager(Journal(state_dir)) if winsys.IS_WINDOWS else None
        items = applied.collect(state_dir, cpu=cpu)
        note = f"GPU not readable ({str(e)[:120]}); live GPU clocks were not checked"
    if args.json:
        _print_json({"applied": [i.as_dict() for i in items], "note": note or None})
    else:
        print(applied.markdown(items))
        if note:
            print(f"\nNote: {note}")
    return 3 if items else 0


def cmd_recovery(args) -> int:
    env = Env(args)
    if not winsys.IS_WINDOWS:
        print("The logon task is a Windows Task Scheduler entry; on this OS run 'apex recover' yourself.")
        return 2
    launcher = recovery.write_task_launcher(env.state_dir) if args.action == "install" else None
    cmd = recovery.schtasks_args(args.action, launcher)
    if args.action == "install":
        print(f"Creates the scheduled task '{recovery.TASK_NAME}' that runs at logon (elevated):")
        print(f"  {recovery.task_command(launcher)}")
        print("It only undoes APEX changes left behind by a crash or power loss; remove it with "
              "'apex recovery uninstall'.")
        if not args.yes and input("Create it? [y/N] ").strip().lower() not in ("y", "yes"):
            return 1
    code, out = winsys.run_tool(cmd, timeout=30)
    print(out.strip() or f"schtasks exit code {code}")
    if code == 0 and args.action == "uninstall":
        (env.state_dir / recovery.LAUNCHER).unlink(missing_ok=True)     # 'apex applied' treats it as a sign of the task
    return 0 if code == 0 else 1


def _cpu_bench(args) -> int:
    from . import cpubench, evidence
    out = results_dir(args, "cpu-" + args.action)
    out.mkdir(parents=True, exist_ok=True)
    if args.action == "bench":
        res = cpubench.bench(args.seconds or 5.0)
        sus, data = None, {"results": [r.as_dict() for r in res]}
    else:
        probes = []
        if winsys.IS_WINDOWS and not args.no_hwinfo:
            from . import hwinfo
            src, why = hwinfo.try_source()
            print(f"[hwinfo] {why}")
            if src:
                probes.append(src)
        from . import winperf
        sys_src, _ = winperf.try_source()
        if sys_src:
            probes.append(sys_src.flat)

        def probe():
            d = {}
            for p in probes:
                d.update(p())
            return d
        secs = args.seconds or 180.0
        print(f"All {args.threads or os.cpu_count()} threads on {args.kernel} for {secs:.0f} s, reported every "
              f"{args.window:.0f} s. Every result is checked; a wrong one stops the run.")
        sus = cpubench.sustain(secs, args.window, args.threads, args.kernel, probe=probe)
        res, data = [], {"sustain": sus.as_dict()}
    md = cpubench.bench_markdown(res, sus) if res or sus else ""
    (out / "cpu.json").write_text(json.dumps(data, indent=2))
    (out / "cpu.md").write_text(md, encoding="utf-8")
    sd = Path(args.state_dir) if args.state_dir else default_state_dir(args.simulate)
    sd.mkdir(parents=True, exist_ok=True)
    evidence.ledger_append(sd, "cpu-" + args.action, out / "cpu.json",
                           {f"{r.kernel}_x{r.threads}": r.mb_s for r in res} if res else
                           {"burst": sus.burst_mb_s, "sustained": sus.sustained_mb_s, "limiter": sus.limiter})
    print("\n" + md + f"\nWritten: {out}")
    failed = [r for r in res if not r.ok] or ([sus] if sus and not sus.ok else [])
    return 3 if failed else 0


def cmd_cpu(args) -> int:
    if args.action in ("bench", "sustain"):
        return _cpu_bench(args)
    env = Env(args)
    if env.cpu is None:
        print(env.cpu_why)
        return 2
    from .cpu_policy import BOOST_MODES, PREFIX
    active = env.cpu.active()
    schemes = env.cpu.schemes()
    vals = env.cpu.read(active)
    print(f"Active power scheme: {schemes.get(active, '?')} ({active})")
    for k, v in vals.items():
        extra = f" ({BOOST_MODES.get(v, '?')})" if k == "boost_mode" else ""
        print(f"  {k:14s} {v}{extra}")
    apex = {g: n for g, n in schemes.items() if n.startswith(PREFIX)}
    print("APEX schemes present: " + (", ".join(f"{n} ({g})" for g, n in apex.items()) or "none"))
    open_s = env.journal.open_sessions(include_persistent=True)
    print(f"Open journal sessions: {len(open_s)}" + "".join(
        f"\n  {x['kind']} (pid {x.get('pid')}, {'kept' if x.get('persistent') else 'temporary'})" for x in open_s))
    return 0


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
    from .workloads import from_spec
    env = Env(args)
    plan = json.loads(Path(args.plan).read_text()) if args.plan else QUICK_PLAN
    if args.repeats:
        plan["repeats"] = args.repeats
    profiles = [Profile.from_dict(p) for p in plan["profiles"]]
    workloads = [from_spec(w) for w in plan["workloads"]]
    if any(p.cpu for p in profiles) and env.cpu is None:
        print(f"Rejected: the plan has CPU policies but {env.cpu_why}")
        return 2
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
    if not confirm(args, lines, cpu=any(p.cpu for p in profiles)):
        print("Cancelled.")
        return 1
    out = results_dir(args, "research")
    return _run_experiment(env, workloads, profiles, plan, out)


def _run_experiment(env: Env, workloads, profiles, plan: dict, out: Path) -> int:
    from .research import Experiment
    exp = Experiment(env.backend, env.bench_factory, env.ctl, workloads, profiles, out,
                     repeats=plan.get("repeats", 3), warmup_s=plan.get("warmup_s", 10),
                     cooldown_s=plan.get("cooldown_s", 20), extra_sources=env.extra_sources,
                     sleep=env.sleep, cpu_manager=env.cpu)
    env.start_watchdog()
    try:
        exp.run()
    finally:
        env.release_watchdog()
    env.forget_kept()
    _record_experiment(env, out)
    print(f"\nReport: {out / 'report.md'}")
    return 0


def _record_experiment(env: Env, out: Path) -> None:
    """Ledger entry + profile evidence for every experiment, failed rows included."""
    from . import evidence
    rep = out / "experiment.json"
    try:
        report = json.loads(rep.read_text())
    except (OSError, ValueError):
        evidence.ledger_append(env.state_dir, "experiment", None, {"error": f"no report in {out}"})
        return
    n = evidence.ingest_experiment(env.state_dir, report, str(rep),
                                   "simulated" if env.simulate else os.environ.get("COMPUTERNAME", ""))
    evidence.ledger_append(env.state_dir, "experiment", rep, {"rows": n, "failed": report.get("failed_profiles")})
    print(f"[evidence] {n} measurements recorded; 'apex profile evidence' shows what the goal profiles now use")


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
    if args.no_efficiency:
        cfg.efficiency_sweep = False
    L = env.ctl.limits
    caps = env.backend.capabilities()
    rng = lambda r, lo, hi: (f"{max(r.min, lo) if not L.expert else r.min}.."  # noqa: E731
                             f"{min(r.max, hi) if not L.expert else r.max}") if r else "unavailable"
    lines = [f"memory offset ladder in {cfg.mem_step} MHz steps within "
             f"{rng(caps.mem_offset, L.mem_offset_min, L.mem_offset_max)}",
             f"core offset ladder in {cfg.core_step} MHz steps within "
             f"{rng(caps.core_offset, L.core_offset_min, L.core_offset_max)}, each with a verified stress run",
             "clock caps (lower voltage) only if power/thermal limited",
             f"final {cfg.final_stress_seconds:.0f}s verified stress"
             + ("; then a perf-per-watt sweep of clock caps" if cfg.efficiency_sweep else "")
             + "; stock restored at the end",
             f"abort at {L.temp_abort_c} C or on any computation error / driver reset"]
    if not confirm(args, lines):
        print("Cancelled.")
        return 1
    out = results_dir(args, "optimize")
    env.start_watchdog()
    try:
        r = Optimizer(env.backend, env.bench_factory, env.ctl, out, cfg).run()
    finally:
        env.release_watchdog()
    env.forget_kept()
    from .resource import save_tuned
    from . import evidence
    evidence.ledger_append(env.state_dir, "optimize", out / "optimizer.json",
                           {"status": r.get("status"), "recommended": r.get("recommended"), "gain_pct": r.get("gain_pct")})
    tuned = save_tuned(env.state_dir, r)
    if tuned:
        print(f"Saved for 'apex profile': {tuned}")
    rec = r["recommended"]
    print(f"\n{r['status']}")
    print(f"Recommended: core {rec['core_offset_mhz']:+d} MHz, memory {rec['mem_offset_mhz']:+d} MHz, "
          f"cap {rec.get('gpu_clock_max_mhz') or 'none'}")
    print(f"Report: {out / 'optimizer.md'}")
    if r["status"] == "ok":
        print(f"To use it: python -m apex apply --core {rec['core_offset_mhz']} --mem {rec['mem_offset_mhz']}"
              + (f" --cap {rec['gpu_clock_max_mhz']}" if rec.get("gpu_clock_max_mhz") else ""))
    return 0


# --------------------------------------------------- component 4: profiles
def cmd_profile(args) -> int:
    from . import resource
    env = Env(args)
    if args.action == "evidence":
        from . import evidence
        print(evidence.evidence_markdown(env.state_dir))
        return 0
    if args.action == "list":
        from . import evidence
        print("Goal profiles (resolve to the candidate that measured best on that kind of work):")
        for r in evidence.resolve_all(env.state_dir):
            print(f"  {r.goal:15s} {r.title:36s} -> {r.candidate} [{r.status}]")
        print("\nCandidate configurations:")
        for name, t in resource.TEMPLATES.items():
            prof, notes = resource.build(name, env.state_dir, cpu_available=env.cpu is not None)
            print(f"{name:12s} {t.purpose}")
            print(f"{'':12s} {prof.label()}")
        print("\nThese are hypotheses: 'apex profile compare' measures them on your workload.")
        return 0
    if args.action == "show":
        from . import evidence
        if args.name in evidence.GOALS:
            res = evidence.resolve(args.name, env.state_dir)
            prof, notes = resource.build(args.name, env.state_dir, cpu_available=env.cpu is not None)
            _print_json({"goal": res.as_dict(), "candidates": list(evidence.GOALS[args.name].candidates),
                         "resolved": prof.as_dict(), "notes": notes})
            return 0
        t = resource.TEMPLATES.get(args.name)
        if not t:
            print(f"Unknown profile. Choose from: {', '.join(resource.all_names())}")
            return 2
        prof, notes = resource.build(args.name, env.state_dir, cpu_available=env.cpu is not None)
        _print_json({"name": t.name, "purpose": t.purpose, "why": t.why, "resolved": prof.as_dict(), "notes": notes})
        return 0
    if args.action == "restore":
        return cmd_restore(args)
    if args.action == "apply":
        recover_all(env)
        try:
            prof, notes = resource.build(args.name, env.state_dir, cpu_available=env.cpu is not None)
        except KeyError as e:
            print(e.args[0])
            return 2
        problems = env.ctl.validate(prof, env.backend.capabilities())
        if problems:
            print("Rejected:\n  " + "\n  ".join(problems))
            return 2
        if prof.is_stock():
            print("Profile resolves to stock - nothing to apply. " + " ".join(notes))
            return 0
        if not confirm(args, [prof.label(), *notes, "kept after exit" if args.keep else "held while this window is open"],
                       cpu=bool(prof.cpu)):
            print("Cancelled.")
            return 1
        return _hold(env, prof, args.keep, args.duration)
    if args.action == "compare":
        from .workloads import from_spec
        from . import evidence
        if args.goal:
            names = ["stock", *evidence.GOALS[args.goal].candidates]
        else:
            names = ([args.name] if args.name else []) + list(args.names) or \
                ["stock", "gaming", "gaming_cool", "max", "efficiency"]
        names = [evidence.resolve(n, env.state_dir).candidate if n in evidence.GOALS else n for n in names]
        names = list(dict.fromkeys(names))
        if "stock" not in names:
            names.insert(0, "stock")      # evidence is always relative to stock in the same run
        profiles = []
        for n in names:
            prof, _ = resource.build(n, env.state_dir, cpu_available=env.cpu is not None)
            profiles.append(prof)
        if args.plan:
            plan = json.loads(Path(args.plan).read_text())
            workloads = [from_spec(w) for w in plan["workloads"]]
        elif env.simulate:
            from .sim import SimGameWorkload
            plan = {"repeats": 2, "warmup_s": 5, "cooldown_s": 10}
            workloads = [SimGameWorkload(env.gpu, 60, cpu_load=0.6, cpu_heavy=0.4),
                         SimGameWorkload(env.gpu, 60, cpu_load=0.9, cpu_heavy=1.3)]
        else:
            print("Give --plan with your workload (a game via PresentMon, Blender, llama-bench, a UE5 command; "
                  "see examples/). Built-in GPU kernels alone cannot judge a CPU/GPU split.")
            return 2
        if args.repeats:
            plan["repeats"] = args.repeats
        caps = env.backend.capabilities()
        for prof in profiles:
            bad = env.ctl.validate(prof, caps)
            if bad:
                print(f"Rejected {prof.name}: {'; '.join(bad)}")
                return 2
        if not confirm(args, [p.label() for p in profiles if not p.is_stock()] +
                       [f"workloads: {', '.join(w.name for w in workloads)}; repeats {plan.get('repeats', 3)}, "
                        "profiles interleaved; stock restored after each"], cpu=any(p.cpu for p in profiles)):
            print("Cancelled.")
            return 1
        return _run_experiment(env, workloads, profiles, plan, results_dir(args, "profile-compare"))
    return 2


def _capture(env: Env, seconds: float, label: str = "capture"):
    """Telemetry while the user runs their own workload (simulated: a game)."""
    from .telemetry import Telemetry
    tele = Telemetry(env.backend, interval=0.5, extra_sources=env.extra_sources).start()
    try:
        if env.simulate:
            from .sim import SimGameWorkload
            heavy = getattr(env.args, "sim_cpu_heavy", 0.5)
            SimGameWorkload(env.gpu, seconds, cpu_load=0.7, cpu_heavy=heavy).run(None)
        else:
            print(f"[{label}] recording {seconds:.0f} s - run your game / UE5 / render now. Ctrl+C ends early.")
            try:
                time.sleep(seconds)
            except KeyboardInterrupt:
                pass
    finally:
        samples = tele.stop()
    return samples


def cmd_advise(args) -> int:
    from . import resource
    from .resource import MODEL_FILE, load_json
    from .telemetry import summarize, write_csv
    env = Env(args)
    samples = _capture(env, args.duration, "advise")
    if not samples:
        print("No telemetry captured.")
        return 1
    summ = summarize(samples)
    adv = resource.advise(summ, samples, load_json(env.state_dir / MODEL_FILE), env.vram_total_mib())
    print(f"\nGPU busy {adv['gpu_util_avg']}%, limiter: {adv['limiter']}, "
          f"avg {summ.get('gpu_clock_avg_mhz')} MHz, {summ.get('power_avg_w')} W, max {summ.get('temp_max_c')} C")
    if adv["cpu_max_core_util_avg"] is not None:
        print(f"Busiest CPU core {adv['cpu_max_core_util_avg']:.0f}%"
              + (f", CPU package {adv['cpu_package_avg_w']:.0f} W" if adv["cpu_package_avg_w"] else ""))
    print("\nFindings:")
    for f in adv["findings"]:
        print(f"  - {f}")
    if adv["actions"]:
        print("What would help (measure each with 'apex profile compare' / 'apex research'):")
        for a in adv["actions"]:
            print(f"  - {a}")
    if adv["suggested_profile"]:
        print(f"Profile to try first: {adv['suggested_profile']}")
    if args.out:
        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        write_csv(samples, out / "capture.csv")
        (out / "advice.json").write_text(json.dumps({"summary": summ, "advice": adv}, indent=2, default=str))
        print(f"Saved {out}")
    return 0


# ------------------------------------------------------ stage 4: modelling
PROBE_PHASES = [("idle", 0.0, 0.0), ("gpu", 1.0, 0.0), ("cpu", 0.0, 1.0), ("both", 1.0, 1.0),
                ("gpu+cpu50", 1.0, 0.5), ("cpu50", 0.0, 0.5), ("gpu+cpu25", 1.0, 0.25)]


def cmd_model(args) -> int:
    from . import model
    from .resource import MODEL_FILE
    from .telemetry import Telemetry, write_csv
    env = Env(args)
    out = results_dir(args, "model")
    out.mkdir(parents=True, exist_ok=True)
    if args.action == "fit":
        samples = _read_samples(Path(args.csv))
    else:
        if not confirm(args, [f"load only: {len(PROBE_PHASES)} phases x {args.phase:.0f} s mixing a verified GPU "
                              "stress and an all-core CPU load; no settings change",
                              f"stops if the GPU reaches {env.ctl.limits.temp_abort_c} C"]):
            return 1
        samples = []
        if env.simulate:
            for name, gload, cload in PROBE_PHASES:
                env.gpu.cpu_load = cload
                samples += env.gpu.run(args.phase, activity=max(0.03, gload))
            env.gpu.cpu_load = 0.0
        else:
            from .cpuload import CpuBurner
            bench = env.bench_factory()
            try:
                for name, gload, cload in PROBE_PHASES:
                    print(f"[probe] {name}: GPU {'on' if gload else 'off'}, CPU {cload:.0%}")
                    tele = Telemetry(env.backend, interval=0.5, extra_sources=env.extra_sources).start()
                    with CpuBurner(duty=cload):
                        if gload:
                            st = bench.stress(args.phase)
                            if st.get("fma_errors") or st.get("mem_errors"):
                                print("[probe] GPU computation errors at stock settings - stopping")
                                tele.stop()
                                break
                        else:
                            time.sleep(args.phase)
                    ph = tele.stop()
                    samples += ph
                    if any((x.temp_c or 0) >= env.ctl.limits.temp_abort_c for x in ph):
                        print("[probe] temperature limit reached - stopping")
                        break
            finally:
                bench.close()
        write_csv(samples, out / "probe.csv")
    rep = model.report(samples)
    (out / "model.json").write_text(json.dumps(rep, indent=2))
    (out / "model.md").write_text(model.render_markdown(rep))
    (env.state_dir / MODEL_FILE).write_text(json.dumps(rep, indent=2))
    print(model.render_markdown(rep))
    print(f"Saved {out}")
    return 0


def _read_samples(path: Path) -> list[dict]:
    import csv
    rows = []
    with path.open(encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            d = {}
            for k, v in r.items():
                try:
                    d[k] = float(v) if v not in ("", None) else None
                except ValueError:
                    d[k] = v
            rows.append(d)
    return rows


# ------------------------------------------------------ cross-vendor tools
def cmd_membench(args) -> int:
    from . import membench
    from dataclasses import asdict
    r = membench.run(buffer_mib=args.buffer, seconds=args.seconds)
    _print_json(asdict(r))
    if args.mts:
        _print_json(membench.interpret(r.copy_gbps, args.mts, args.modules))
    return 0


def cmd_opencl(args) -> int:
    from .opencl import ClBench, OpenCl
    try:
        devs = OpenCl().devices()
    except OSError as e:
        print(f"OpenCL not available: {e}")
        return 1
    for i, d in enumerate(devs):
        print(f"[{i}] {d.platform} | {d.name} | {d.compute_units} CU | {d.global_mem_bytes // 2**20} MiB")
    if args.list:
        return 0
    with ClBench(prefer=args.device) as b:
        print(f"Using: {b.dev.name}")
        f = b.fma(seconds=args.seconds)
        print(f"FP32 FMA: {f.tflops:.3f} TFLOPS, verification errors {f.errors}")
        bw = b.bandwidth(buffer_mib=args.buffer, seconds=args.seconds)
        print(f"Memory: read {bw.read_gbps:.1f} GB/s, write {bw.write_gbps:.1f} GB/s, copy {bw.copy_gbps:.1f} GB/s, "
              f"errors {bw.errors}")
    return 0


# ------------------------------------------------- component 5: laboratory
def cmd_lab(args) -> int:
    from . import lab
    if args.action == "compare":
        bundles = [lab.load_bundle(Path(b)) for b in args.bundles]
        md = lab.compare_markdown(bundles)
        print(md)
        if args.out:
            Path(args.out).mkdir(parents=True, exist_ok=True)
            (Path(args.out) / "compare.md").write_text(md)
            (Path(args.out) / "compare.json").write_text(json.dumps(lab.compare(bundles), indent=2, default=str))
        return 0
    specs = json.loads(Path(args.suite).read_text())["workloads"] if args.suite else list(lab.STANDARD_SUITE)
    backend = bench_factory = None
    extra = []
    settings = {}
    if args.simulate:
        from .sim import SimBackend, SimBench, SimGpu
        g = SimGpu()
        backend, bench_factory = SimBackend(g), (lambda: SimBench(g))
        specs = list(lab.CUDA_SUITE) + [x for x in specs if x["type"] != "opencl_fma"]
    else:
        try:
            from .backend import NvmlBackend
            backend = NvmlBackend(args.device)
            dev = args.device or 0

            def bench_factory():
                from .cuda import CudaBench
                return CudaBench(dev)
            if not args.suite:
                specs = list(lab.CUDA_SUITE) + specs
            settings["gpu_state"] = backend.state().as_dict()
        except Exception as e:  # noqa: BLE001 - AMD desktop / no NVIDIA driver
            print(f"[lab] no NVIDIA GPU telemetry ({type(e).__name__}); using system counters only")
        if winsys.IS_WINDOWS and not args.no_hwinfo:
            from . import hwinfo
            src, why = hwinfo.try_source()
            if src:
                extra.append(src)
            print(f"[hwinfo] {why}")
        from . import winperf
        sys_src, _ = winperf.try_source()
        if sys_src:
            extra.append(sys_src.flat)
    label = args.label or (("sim-" if args.simulate else "") + lab._cpu_name().split()[0].lower() + "-" +
                           dt.datetime.now().strftime("%Y%m%d"))
    print(f"Lab suite '{label}': " + ", ".join(x["type"] for x in specs) + f"; {args.repeats} repeats, round-robin. "
          "Settings are NOT changed: run 'apex profile apply ...' first to test a profile.")
    out = results_dir(args, "lab-" + (re.sub(r"[^A-Za-z0-9._-]+", "_", label).strip("_") or "run"))
    lab.run_suite(specs, out, label, repeats=args.repeats, backend=backend, bench_factory=bench_factory,
                  extra_sources=extra, settings=settings, cooldown_s=0 if args.simulate else args.cooldown)
    from . import evidence
    sd = Path(args.state_dir) if args.state_dir else default_state_dir(args.simulate)
    sd.mkdir(parents=True, exist_ok=True)
    evidence.ledger_append(sd, "lab", out / "bundle.json", {"label": label})
    print(f"Make it the immutable stock baseline (once, at stock settings): python -m apex baseline set {out}")
    print(f"Compare with another machine: python -m apex lab compare {out} <other bundle folder>")
    return 0


# -------------------------------------------------- component 6: dashboard
def cmd_dashboard(args) -> int:
    from .dashboard.server import Dashboard
    env = Env(args)
    hw_sources = [s for s in env.extra_sources if s.__class__.__name__ == "HwinfoSource"]

    from . import applied as applied_mod
    task_cache: dict = {}

    def task_query():                       # schtasks is slow-ish: ask it at most every 5 minutes
        if time.monotonic() - task_cache.get("t", -1e9) > 300:
            task_cache.update(t=time.monotonic(), code=applied_mod.schtasks_status())
        return task_cache["code"]

    def state():
        ident = env.backend.identity()
        kept = json.loads(env.kept_path.read_text()) if env.kept_path.exists() else None
        scheme = profile = None
        if env.cpu:
            try:
                schemes = env.cpu.schemes()
                scheme = schemes.get(env.cpu.active())
            except OSError:
                pass
        from .director import read_state
        auto = read_state(env.state_dir)
        if kept:
            profile = {"name": kept["profile"]["name"], "detail": "kept: " + Profile.from_dict(kept["profile"]).label()}
        elif auto and auto.get("running"):
            profile = {"name": auto["profile"] if auto["profile"] != "stock" else "Stock (auto)",
                       "detail": f"workload optimiser: {auto['goal'] or 'no app matched'}"
                                 + (f" for {auto['app']}" if auto.get("app") else "")}
        elif scheme and scheme.startswith("APEX "):
            profile = {"name": scheme[5:], "detail": "held by a running APEX command"}
        elif env.ctl.marker_path.exists():
            profile = {"name": "Experiment", "detail": "an APEX command is changing GPU settings"}
        notes = []
        if not env.simulate and winsys.IS_WINDOWS and not hw_sources:
            notes.append("CPU temperature/power and GPU hotspot need HWiNFO running with 'Shared Memory Support' on.")
        if env.simulate:
            notes.append("Simulated laptop: values come from the built-in model, not hardware.")
        notes.append("Restore only ever returns settings to stock. The page is served on 127.0.0.1 only.")
        return {"identity": ident, "vram_total_mib": ident.get("memory_total_mib"),
                "temp_abort_c": env.ctl.limits.temp_abort_c, "simulated": env.simulate,
                "cpu_scheme": scheme, "profile": profile, "notes": notes, "results": latest_results(env.state_dir),
                "applied": applied_now()}

    def applied_now():
        try:
            return [i.as_dict() for i in applied_mod.collect(
                env.state_dir, backend=env.backend, stock=env.ctl.stock_state(), cpu=env.cpu, journal=env.journal,
                task_query=task_query if winsys.IS_WINDOWS and not env.simulate else (lambda: 1))]
        except Exception:  # noqa: BLE001 - the panel says "not available"; telemetry must keep running
            return None

    def restore():
        notes = env.ctl.restore()
        if env.cpu:
            notes += env.cpu.restore(include_persistent=True)
        env.forget_kept()
        return notes

    dash = Dashboard(env.backend, env.extra_sources, state, restore, port=args.port,
                     sim_gpu=env.gpu if env.simulate else None).start()
    print(f"APEX dashboard: {dash.url}")
    print("Local only (127.0.0.1). Ctrl+C to stop.")
    if not args.no_browser:
        import webbrowser
        webbrowser.open(dash.url)
    try:
        if args.duration:
            time.sleep(args.duration)
        else:
            while True:
                time.sleep(3600)
    except KeyboardInterrupt:
        pass
    finally:
        dash.stop()
    return 0


# ------------------------------------------------------------------ parser
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="apex", description="APEX Blackwell Engineering Suite")
    p.add_argument("--version", action="version", version=__version__)
    p.add_argument("--simulate", action="store_true", help="use the built-in simulated GPU (no hardware)")
    p.add_argument("--device", type=int, default=None, help="NVML/CUDA device index (default: first)")
    p.add_argument("--state-dir", help="where stock snapshot and crash marker live")
    p.add_argument("--expert", action="store_true",
                   help="allow the driver's full offset range instead of the suite's tighter caps")
    p.add_argument("--temp-abort", type=float, default=None, help="restore stock at this GPU temp (C), default 90")
    p.add_argument("-y", "--yes", action="store_true", help="do not ask for confirmation")
    p.add_argument("--no-watchdog", action="store_true", help="do not start the crash-recovery watchdog process")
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

    s = sub.add_parser("optimize", help="search for the best stable profile (+ perf-per-watt sweep)")
    s.add_argument("--quick", action="store_true", help="shorter runs (less certain result)")
    s.add_argument("--final-stress", type=float, help="seconds of verified stress for the final profile")
    s.add_argument("--no-caps", action="store_true", help="do not try clock caps")
    s.add_argument("--no-efficiency", action="store_true", help="skip the perf-per-watt sweep")
    s.add_argument("--out")
    s.set_defaults(fn=cmd_optimize)

    s = sub.add_parser("recover", help="undo anything a crash, kill or power loss left applied")
    s.add_argument("--quiet", action="store_true")
    s.set_defaults(fn=cmd_recover)

    s = sub.add_parser("applied", help="list everything APEX has changed right now, and how to undo each")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_applied, no_hwinfo=True)

    s = sub.add_parser("recovery", help="Windows logon task that runs 'apex recover' (install/uninstall/status)")
    s.add_argument("action", choices=["install", "uninstall", "status"])
    s.set_defaults(fn=cmd_recovery)

    s = sub.add_parser("_watchdog")          # internal: spawned by commands that change settings
    s.add_argument("--parent", type=int, required=True)
    s.add_argument("--release-file", required=True)
    s.set_defaults(fn=cmd_watchdog)

    s = sub.add_parser("cpu", help="CPU: power policy status, verified benchmark, burst-vs-sustained test")
    s.add_argument("action", choices=["status", "bench", "sustain"], nargs="?", default="status")
    s.add_argument("--seconds", type=float, help="bench: seconds per test (5); sustain: total seconds (180)")
    s.add_argument("--window", type=float, default=5.0, help="sustain: window length in seconds")
    s.add_argument("--threads", type=int, help="sustain: threads (default: all)")
    s.add_argument("--kernel", choices=["zlib", "lzma", "blake2"], default="zlib", help="sustain: kernel")
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_cpu)

    s = sub.add_parser("profile", help="CPU/GPU workload profiles: list, show, apply, restore, compare")
    s.add_argument("action", choices=["list", "show", "apply", "restore", "compare", "evidence"])
    s.add_argument("--goal", help="compare: stock plus this goal profile's candidates (e.g. max_gaming)")
    s.add_argument("name", nargs="?", help="profile name (show/apply)")
    s.add_argument("names", nargs="*", help="profiles to compare (default: stock gaming gaming_cool max efficiency)")
    s.add_argument("--keep", action="store_true", help="apply: leave applied after exit")
    s.add_argument("--duration", type=int, default=0, help="apply: hold this many seconds, then restore")
    s.add_argument("--zero", action="store_true", help=argparse.SUPPRESS)
    s.add_argument("--plan", help="compare: plan JSON whose workloads are used")
    s.add_argument("--repeats", type=int)
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_profile)

    s = sub.add_parser("advise", help="record your workload and say what limits it (GPU, CPU, VRAM, heat)")
    s.add_argument("--duration", type=float, default=60.0)
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.add_argument("--sim-cpu-heavy", type=float, default=0.5, help=argparse.SUPPRESS)
    s.set_defaults(fn=cmd_advise)

    s = sub.add_parser("model", help="CPU/GPU thermal and power model: probe (measure) or fit (from a CSV)")
    s.add_argument("action", choices=["probe", "fit"])
    s.add_argument("--phase", type=float, default=120.0, help="probe: seconds per phase")
    s.add_argument("--csv", help="fit: telemetry CSV from monitor/advise/probe")
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_model)

    s = sub.add_parser("membench", help="system RAM bandwidth (single vs dual channel check)")
    s.add_argument("--buffer", type=int, default=1024, help="MiB")
    s.add_argument("--seconds", type=float, default=2.0)
    s.add_argument("--mts", type=int, help="RAM speed in MT/s (e.g. 5600) to interpret the result")
    s.add_argument("--modules", type=int, help="number of RAM modules installed")
    s.set_defaults(fn=cmd_membench)

    s = sub.add_parser("lab", help="benchmark laboratory: run a suite here, compare bundles across machines")
    s.add_argument("action", choices=["run", "compare"])
    s.add_argument("bundles", nargs="*", help="compare: bundle folders or bundle.json files (first = baseline)")
    s.add_argument("--suite", help="run: suite JSON (see examples/lab-suite.json); default: built-in")
    s.add_argument("--label", help="run: name for this machine/configuration, e.g. loq-stock or desktop")
    s.add_argument("--repeats", type=int, default=3)
    s.add_argument("--cooldown", type=float, default=10.0, help="seconds between runs")
    s.add_argument("--out")
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_lab)

    from .cmds import register_all
    register_all(sub)

    s = sub.add_parser("dashboard", help="live diagnostic dashboard in your browser (local only)")
    s.add_argument("--port", type=int, default=0, help="0 = pick a free port")
    s.add_argument("--no-browser", action="store_true")
    s.add_argument("--duration", type=float, default=0.0, help=argparse.SUPPRESS)
    s.add_argument("--no-hwinfo", action="store_true")
    s.set_defaults(fn=cmd_dashboard)

    s = sub.add_parser("opencl", help="vendor-neutral GPU FMA/bandwidth test (NVIDIA or AMD)")
    s.add_argument("--list", action="store_true")
    s.add_argument("--device", help="substring of the device name to prefer")
    s.add_argument("--seconds", type=float, default=5.0)
    s.add_argument("--buffer", type=int, default=512)
    s.set_defaults(fn=cmd_opencl)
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
