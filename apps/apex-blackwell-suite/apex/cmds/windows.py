"""``apex windows``: read-only audit of the Windows stack, and reversible per-user fixes."""

from __future__ import annotations

import argparse

import json
import sys
from dataclasses import asdict

from .. import evidence, winopt, winsys
from .common import optional_backend, results_dir, state_dir


def cmd_windows(args) -> int:
    sd = state_dir(args)
    if args.action == "audit":
        backend = optional_backend(args)
        print(f"Reading Windows, Lenovo and NVIDIA settings (sampling background CPU for {args.sample:.0f} s); "
              "nothing is changed.")
        facts = winopt.gather(backend=backend, apps=args.app, sample_s=args.sample)
        fs = winopt.audit(facts)
        out = results_dir(args, "windows-audit")
        out.mkdir(parents=True, exist_ok=True)
        md = winopt.audit_markdown(fs, facts)
        (out / "audit.md").write_text(md, encoding="utf-8")
        (out / "audit.json").write_text(json.dumps({"facts": facts, "findings": [asdict(x) for x in fs]},
                                                   indent=2, default=str))
        evidence.ledger_append(sd, "windows-audit", out / "audit.json",
                               {"findings": len(fs), "high": sum(x.severity == "high" for x in fs)})
        print("\n" + md + f"\nWritten: {out}")
        return 0
    if args.action == "status":
        vals = winopt.applied(sd)
        if not vals:
            print("APEX has not changed any Windows setting.")
        for k, r in vals.items():
            print(f"{r['op']:14s} {k}\n{'':15s}was {r['previous']!r}, APEX wrote {r['written']!r} ({r['t']})")
        return 0
    if args.action == "revert":
        for n in winopt.revert(sd, force=args.force, only=args.ops or None):
            print(n)
        return 0
    if not args.ops:
        print("Name the changes: game-mode, windowed-opt, gpu-pref:<full path to the .exe> (see 'apex windows audit').")
        return 2
    try:
        winsys.refuse_store_python()
        plans = [(op, winopt.plan_op(op, winopt.default_reg())) for op in args.ops]
    except (ValueError, OSError) as e:
        print(f"apex windows: {e}")
        return 2
    print("\nThis will change per-user Windows settings (the same values the Settings app writes):")
    for op, (hive, path, name, value, _t) in plans:
        print(f"  - {op}: {hive}\\{path}\\{name} = {value!r}")
    print("  (Undone by 'apex windows revert'; the previous values are recorded first.)")
    if not args.yes:
        try:
            if input("Proceed? [y/N] ").strip().lower() not in ("y", "yes"):
                print("Nothing changed.")
                return 1
        except EOFError:
            return 1
    try:
        done = winopt.apply_ops(sd, args.ops)
    except (OSError, PermissionError) as e:
        print(f"apex windows: {e}", file=sys.stderr)
        return 1
    for d in done:
        print(f"{d['op']}: " + ("already set" if not d["changed"] else f"{d['previous']!r} -> {d['written']!r}"))
    evidence.ledger_append(sd, "windows-apply", None, {"ops": [d["op"] for d in done if d["changed"]]})
    print("Measure it: run the same 'apex lab run' or 'apex profile compare' as before; 'apex windows revert' undoes.")
    return 0


def register(sub) -> None:
    s = sub.add_parser("windows", help="Windows audit (read-only) and reversible per-user fixes")
    s.add_argument("action", choices=["audit", "apply", "revert", "status"])
    s.add_argument("ops", nargs="*", help="apply/revert: game-mode, windowed-opt, gpu-pref:<path to .exe>")
    s.add_argument("--app", action="append", help="audit: also check this program's GPU preference (repeat)")
    s.add_argument("--sample", type=float, default=5.0, help="audit: seconds of background-CPU sampling")
    s.add_argument("--force", action="store_true", help="revert: restore even values changed since APEX wrote them")
    s.add_argument("--yes", action="store_true", default=argparse.SUPPRESS, help="apply: do not ask")
    s.add_argument("--out")
    s.set_defaults(fn=cmd_windows)
