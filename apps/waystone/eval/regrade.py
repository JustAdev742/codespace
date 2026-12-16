#!/usr/bin/env python3
"""Re-applies the current graders to the replies stored in results/, after a grader bug is fixed.

    python3 regrade.py                                   # list the verdicts that would change; writes nothing
    python3 regrade.py --write --reason "sentence splitter treated U.S. as a sentence end"

Only graders that need no model run are replayed; `python_tests` is skipped, because stored
replies are cut at 4000 characters and the code tasks were not affected by any fix so far.
A changed record keeps what the run originally gave it in `pass_at_run` and `info_at_run`, and
says why in `regraded`, so report.py can disclose every verdict that was not the run's own.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from graders import grade  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--reason", default="")
    args = ap.parse_args()
    if args.write and not args.reason:
        sys.exit("--write needs --reason: say which grader bug was fixed")
    tasks = {t["id"]: t for t in json.load(open(os.path.join(HERE, "tasks", "trail.json")))["tasks"]}
    total = 0
    for path in sorted(glob.glob(os.path.join(HERE, "results", "*.jsonl"))):
        label = os.path.basename(path)[:-6]
        records, changed = [], 0
        for line in open(path):
            if not line.strip():
                continue
            r = json.loads(line)
            spec = tasks.get(r.get("id"), {}).get("grader")
            if spec and not r.get("error") and spec.get("type") != "python_tests":
                ok, info = grade({"content": r.get("content", ""), "tool_calls": r.get("tool_calls", [])}, spec)
                if bool(ok) != bool(r.get("pass")):
                    changed += 1
                    print(f"{label}/{r['id']}: {r.get('pass')} ({r.get('info', '')[:60]}) -> {bool(ok)} ({info[:60]})")
                    if args.write:
                        r.setdefault("pass_at_run", r.get("pass"))
                        r.setdefault("info_at_run", r.get("info"))
                        r["pass"], r["info"], r["regraded"] = bool(ok), info[:300], args.reason
            records.append(r)
        if changed and args.write:
            with open(path, "w") as f:
                for r in records:
                    f.write(json.dumps(r, ensure_ascii=False) + "\n")
        total += changed
    print(f"{total} verdict(s) {'changed' if args.write else 'would change'}")


if __name__ == "__main__":
    main()
