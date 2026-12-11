"""``apex storage``: drive benchmark (own file only, every block verified), drive inventory, placement advice."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from .. import evidence, storage
from .common import results_dir, state_dir


def _named(items: list[str] | None) -> dict[str, Path]:
    out = {}
    for it in items or []:
        name, eq, path = it.partition("=")
        out[name if eq else Path(it).name or it] = Path(path if eq else it)
    return out


def cmd_storage(args) -> int:
    sd = state_dir(args)
    if args.action == "bench":
        folder = Path(args.path or Path.cwd() / "apex-storage-test")
        from ..ue5 import location_info
        loc = location_info(folder)
        print(f"Testing in {folder} with one {args.size_mib} MiB file of its own (deleted afterwards). "
              "Nothing else on the drive is read or written.")
        res = storage.bench(folder, args.size_mib, args.seconds, args.qd)
        out = results_dir(args, "storage")
        out.mkdir(parents=True, exist_ok=True)
        md = storage.bench_markdown(res, loc)
        (out / "storage.md").write_text(md, encoding="utf-8")
        (out / "storage.json").write_text(json.dumps({"location": loc, "results": [r.as_dict() for r in res]},
                                                     indent=2))
        evidence.ledger_append(sd, "storage", out / "storage.json",
                               {r.test + (f"_x{r.threads}" if r.test == "rand_read" else ""): r.value for r in res})
        print("\n" + md + f"\nWritten: {out}")
        if any(not r.ok and "INTEGRITY" in (r.error or "") for r in res):
            print("The drive returned different data than was written. Back up now and check the drive's health "
                  "(apex storage drives, the maker's tool).", file=sys.stderr)
            return 3
        return 0 if all(r.ok for r in res) else 1
    inv = storage.drives()
    if args.action == "drives":
        if inv.get("note") or inv.get("error"):
            print(inv.get("note") or inv.get("error"))
            return 0 if inv.get("note") else 1
        print(storage.placement_markdown([], inv))
        return 0
    paths = {} if args.no_defaults else storage.default_locations()
    paths.update(_named(args.folder))
    if not paths:
        print("Nothing to check: pass --folder NAME=PATH (e.g. --folder \"UE project=D:\\NY\").")
        return 2
    from ..ue5 import windows_build
    rows = storage.placement(paths, measure=not args.no_size, windows_build=windows_build())
    print(storage.placement_markdown(rows, inv if inv.get("volumes") else None))
    return 0


def register(sub) -> None:
    s = sub.add_parser("storage", help="storage lab: verified drive benchmark, drive inventory, placement advice")
    s.add_argument("action", choices=["bench", "drives", "placement"])
    s.add_argument("--path", help="bench: folder on the drive to test (default ./apex-storage-test)")
    s.add_argument("--size-mib", type=int, default=1024, help="bench: test file size (default 1024)")
    s.add_argument("--seconds", type=float, default=5.0, help="bench: seconds per random test")
    s.add_argument("--qd", type=int, default=8, help="bench: threads for the parallel random-read test")
    s.add_argument("--folder", action="append", metavar="NAME=PATH",
                   help="placement: a folder to check (repeat): UE project, models, Steam library ...")
    s.add_argument("--no-defaults", action="store_true", help="placement: skip the built-in cache folders")
    s.add_argument("--no-size", action="store_true", help="placement: do not total folder sizes")
    s.add_argument("--out", help="bench: output folder")
    s.set_defaults(fn=cmd_storage)


