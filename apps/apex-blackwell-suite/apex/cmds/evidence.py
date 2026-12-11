"""``apex baseline`` and ``apex ledger``: immutable baselines and the append-only results index."""

from __future__ import annotations

from .. import evidence
from .common import state_dir


def cmd_baseline(args) -> int:
    sd = state_dir(args)
    if args.action == "set":
        if not args.bundle:
            print("Give the lab bundle folder (from 'apex lab run') to freeze as the baseline.")
            return 2
        try:
            b = evidence.set_baseline(sd, args.bundle, args.name)
        except (evidence.BaselineError, OSError, ValueError) as e:
            print(f"Refused: {e}")
            return 2
        print(f"Baseline '{b['name']}' frozen (read-only, sha256 {b['sha256'][:16]}...): {b['path']}")
        return 0
    rows = evidence.baselines(sd)
    if not rows:
        print("No baseline yet. Run 'apex lab run --label loq-stock' at stock settings, then "
              "'apex baseline set <bundle folder>'.")
        return 0 if args.action == "list" else 1
    bad = 0
    for b in rows:
        ok = "intact" if b["intact"] else "MODIFIED - do not trust"
        bad += not b["intact"]
        print(f"{b['name']:24s} {b['created'][:19]}  {b.get('machine') or '':40s} {ok}")
    return 1 if (args.action == "verify" and bad) else 0


def cmd_ledger(args) -> int:
    rows = evidence.ledger(state_dir(args))
    if args.kind:
        rows = [r for r in rows if r["kind"] == args.kind]
    for r in rows[-args.last:]:
        summ = ", ".join(f"{k}={v}" for k, v in (r.get("summary") or {}).items())[:110]
        print(f"{r['time'][:19]}  {r['kind']:11s} {summ}\n{'':21s}{r.get('path') or ''}")
    print(f"\n{len(rows)} entr{'y' if len(rows) == 1 else 'ies'}. The ledger is append-only: failed runs stay in it.")
    return 0


def register(sub) -> None:
    s = sub.add_parser("baseline", help="freeze a stock lab bundle as an immutable, hash-verified baseline")
    s.add_argument("action", choices=["set", "list", "verify"])
    s.add_argument("bundle", nargs="?", help="set: lab bundle folder or bundle.json")
    s.add_argument("--name", help="set: baseline name (default: the bundle's label)")
    s.set_defaults(fn=cmd_baseline)
    s = sub.add_parser("ledger", help="every result APEX has produced, failed ones included")
    s.add_argument("--kind", help="only this kind: lab, experiment, optimize, ai-sweep, baseline, ...")
    s.add_argument("--last", type=int, default=30)
    s.set_defaults(fn=cmd_ledger)
