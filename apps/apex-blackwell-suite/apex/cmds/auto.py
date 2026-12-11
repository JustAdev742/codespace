"""``apex auto``: the Workload Optimiser - hold each application's measured goal profile while it runs."""

from __future__ import annotations

import argparse

from .. import director, evidence, procs
from .common import state_dir


def _resolver(sd):
    def resolve(goal):
        r = evidence.resolve(goal, sd)
        return r.candidate, r.status, r.reason
    return resolve


def cmd_rules(args) -> int:
    sd = state_dir(args)
    rules = director.load_rules(sd)
    print("| Process | Goal | Priority | Resolves to | Status |\n|---|---|---|---|---|")
    for r in sorted(rules, key=lambda r: -r.priority):
        res = evidence.resolve(r.goal, sd)
        print(f"| {r.process} | {r.goal} | {r.priority} | {res.candidate} | {res.status} |")
    print("\nOnly 'measured' goals are applied (pass --allow-unmeasured to 'apex auto run' to use the default "
          "hypotheses). Measure with: apex profile compare --goal <goal> --plan <your workload>")
    return 0


def cmd_add(args) -> int:
    if args.goal not in evidence.GOALS:
        print(f"Unknown goal; choose from {', '.join(evidence.GOALS)}")
        return 2
    sd = state_dir(args)
    rules = [r for r in director.load_rules(sd) if r.key != director.Rule(args.process, args.goal).key]
    rules.append(director.Rule(args.process, args.goal, args.priority))
    director.save_rules(sd, rules)
    print(f"{args.process} -> {args.goal} (priority {args.priority})")
    return 0


def cmd_remove(args) -> int:
    sd = state_dir(args)
    rules = director.load_rules(sd)
    keep = [r for r in rules if r.key != director.Rule(args.process, "").key]
    director.save_rules(sd, keep)
    print("removed" if len(keep) < len(rules) else f"no rule for {args.process}")
    return 0


def cmd_status(args) -> int:
    st = director.read_state(state_dir(args))
    if not st:
        print("The optimiser has not run.")
        return 1
    print(f"{'running' if st['running'] else 'stopped'} - goal {st['goal'] or 'none'}, profile {st['profile']}"
          + (f", for {st['app']}" if st.get("app") else ""))
    if st.get("last_event"):
        print(f"last: {st['last_event']['kind']}: {st['last_event']['detail']}")
    return 0


def cmd_run(args) -> int:
    from ..cli import Env, recover_all
    from ..cpu_policy import CpuPolicy
    from .. import resource
    env = Env(args)
    sd = env.state_dir
    recover_all(env)
    if env.kept_path.exists():
        print("A profile is kept (apex profile apply --keep). Run 'apex restore' first: the optimiser manages "
              "profiles itself.")
        return 2
    caps = env.backend.capabilities()

    def apply(name):
        prof, _notes = resource.build(name, sd, cpu_available=env.cpu is not None)
        bad = env.ctl.validate(prof, caps)
        if bad:
            raise ValueError("; ".join(bad))
        if prof.cpu and env.cpu:
            env.cpu.apply(CpuPolicy.from_dict(prof.cpu), f"auto {name}", persistent=False)
        if not prof.gpu_is_stock():
            env.ctl.apply(prof, caps)

    def restore():
        if env.cpu:
            env.cpu.restore(include_persistent=False)
        env.ctl.restore()

    def hot():
        try:
            if env.simulate:
                env.gpu.run(0.5, activity=0.3)
            t = env.backend.sample().temp_c
            return t is not None and t >= env.ctl.limits.temp_abort_c
        except Exception:  # noqa: BLE001
            return False

    rules = director.load_rules(sd)
    d = director.Director(rules, _resolver(sd), apply, restore, idle_goal=args.idle,
                          enter_polls=args.enter_polls, exit_polls=args.exit_polls,
                          allow_unmeasured=args.allow_unmeasured)
    print(f"Workload optimiser: watching {len(rules)} rule(s) every {args.interval:g} s"
          f"{' (unmeasured goals allowed)' if args.allow_unmeasured else ''}. Ctrl+C to stop; stock is restored.")
    for r in sorted(rules, key=lambda r: -r.priority):
        res = evidence.resolve(r.goal, sd)
        acts = res.status == "measured" or (res.status == "default" and args.allow_unmeasured)
        print(f"  {r.process:<22} -> {r.goal:<14} -> {res.candidate if acts else 'stock'} ({res.status})")
    unmeasured = [r.goal for r in rules if evidence.resolve(r.goal, sd).status == "default"]
    if args.allow_unmeasured and unmeasured:
        from ..cli import confirm
        if not confirm(args, [f"unmeasured hypotheses for: {', '.join(sorted(set(unmeasured)))} - applied while "
                              "their app runs, stock restored when it closes"], cpu=env.cpu is not None):
            print("Cancelled.")
            return 1
    evidence.ledger_append(sd, "auto-start", None, {"rules": len(rules), "allow_unmeasured": args.allow_unmeasured})
    env.start_watchdog()
    try:
        with env.ctl.session():
            director.run_loop(d, sd, procs.list_processes, args.interval, args.duration, hot=hot)
    except KeyboardInterrupt:
        pass
    finally:
        if env.cpu:
            env.cpu.restore(include_persistent=False)
        env.release_watchdog()
    applied = [e for e in d.events if e.kind == "apply"]
    evidence.ledger_append(sd, "auto-stop", None, {"switches": len(applied)})
    print(f"Stopped after {len(applied)} profile switch(es); stock restored.")
    return 0


def register(sub) -> None:
    s = sub.add_parser("auto", help="workload optimiser: apply each app's measured goal profile while it runs")
    a = s.add_subparsers(dest="auto_cmd", required=True)
    p = a.add_parser("rules", help="which process maps to which goal, and what each goal resolves to now")
    p.set_defaults(fn=cmd_rules)
    p = a.add_parser("add", help="map a process (e.g. Cyberpunk2077.exe) to a goal")
    p.add_argument("process")
    p.add_argument("goal")
    p.add_argument("--priority", type=int, default=40, help="higher wins when several apps run (games: 40)")
    p.set_defaults(fn=cmd_add)
    p = a.add_parser("remove", help="remove a process rule")
    p.add_argument("process")
    p.set_defaults(fn=cmd_remove)
    p = a.add_parser("status", help="what the optimiser is doing")
    p.set_defaults(fn=cmd_status)
    p = a.add_parser("run", help="start watching (foreground; Ctrl+C restores stock)")
    p.add_argument("--interval", type=float, default=3.0)
    p.add_argument("--enter-polls", type=int, default=2, help="polls an app must be seen before switching")
    p.add_argument("--exit-polls", type=int, default=4, help="polls an app must be gone before releasing")
    p.add_argument("--idle", help="goal to hold when no rule matches (default: stock)")
    p.add_argument("--allow-unmeasured", action="store_true",
                   help="apply a goal's default hypothesis when it has no measurement yet")
    p.add_argument("--duration", type=float, help="stop after this many seconds")
    p.add_argument("--yes", action="store_true", default=argparse.SUPPRESS, help="do not ask before using unmeasured hypotheses")
    p.set_defaults(fn=cmd_run)
