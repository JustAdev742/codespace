"""``apex report``: the desktop-replacement matrix (16 areas, desktop vs laptop stock vs optimised)."""

from __future__ import annotations

import json
from pathlib import Path

from .. import evidence, matrix
from .common import results_dir, state_dir


def _load(spec: str | None, sd: Path) -> dict | None:
    """A bundle folder / bundle.json, or ``baseline:NAME`` for an immutable baseline (hash-checked)."""
    if not spec:
        return None
    if spec.startswith("baseline:"):
        return evidence.load_baseline(sd, spec.split(":", 1)[1])
    return matrix.load(Path(spec))


def cmd_report(args) -> int:
    sd = state_dir(args)
    try:
        desktop = _load(args.desktop, sd)
        stock = _load(args.stock, sd)
        optimised = [_load(o, sd) for o in args.optimised or []]
        rep = matrix.build(desktop, stock, optimised)
    except (evidence.BaselineError, OSError, ValueError, KeyError) as e:
        print(f"apex report: {e}")
        return 2
    if args.stock and not args.stock.startswith("baseline:"):
        print("[report] the stock column is a plain bundle; 'baseline:NAME' uses the immutable, hash-checked one")
    out = results_dir(args, "report")
    out.mkdir(parents=True, exist_ok=True)
    (out / "report.json").write_text(json.dumps(rep, indent=2, default=str))
    md = matrix.markdown(rep)
    (out / "report.md").write_text(md, encoding="utf-8")
    evidence.ledger_append(sd, "report", out / "report.json", {k.replace(" ", "_"): v for k, v in rep["tally"].items()})
    print(md if args.print else "\n".join(md.splitlines()[:6]))
    print(f"\nWritten: {out / 'report.md'} and report.json")
    return 0


def register(sub) -> None:
    s = sub.add_parser("report", help="desktop-replacement matrix: 16 areas, desktop vs laptop stock vs optimised")
    s.add_argument("--desktop", help="desktop lab bundle (folder or bundle.json)")
    s.add_argument("--stock", help="laptop stock: bundle, or baseline:NAME for the immutable baseline")
    s.add_argument("--optimised", action="append", metavar="BUNDLE",
                   help="laptop optimised bundle; repeat for one per profile (each workload takes the best "
                        "comparable one)")
    s.add_argument("--out", help="output folder")
    s.add_argument("--print", action="store_true", help="print the whole report")
    s.set_defaults(fn=cmd_report)
