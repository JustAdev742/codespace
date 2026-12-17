#!/usr/bin/env python3
"""Build and run the strata_flash tests.

Three kinds of run:
  1. the test suite, optimised build, several seeds;
  2. the same suite under AddressSanitizer and UndefinedBehaviorSanitizer (one seed);
  3. the suite against eight builds of the library that each have one fault planted
     (-DSF_MUTATE=n). Every one of them must make at least one test fail; a fault that
     goes unnoticed means the tests are weaker than they look.

Writes verification/results/flash_ftl.json. Exit status 0 only if everything held.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC = ["strata_flash.c", "nand_sim.c", "test_flash.c"]
CFLAGS = ["-std=c11", "-Wall", "-Wextra", "-Werror", "-g"]
MUTATIONS = {
    1: "mount keeps the oldest copy of a page instead of the newest",
    2: "garbage collection drops every other live page",
    3: "mount takes the first copy of an extent block it finds, complete or not",
    4: "blocks are never refreshed, however often they are read",
    5: "static wear levelling never runs",
    6: "the page checksum is not checked on read",
    7: "a block that fails a program is retired without moving its data",
    8: "block summaries are written one entry out of step",
}


def build(out: Path, extra: list[str]) -> None:
    subprocess.run(["gcc", *CFLAGS, *extra, *[str(HERE / s) for s in SRC], "-o", str(out)], check=True)


def run(exe: Path, seed: int, iters: int, timeout: int = 900) -> dict:
    t0 = time.time()
    try:
        p = subprocess.run([str(exe), str(seed), str(iters)], capture_output=True, text=True, timeout=timeout)
        rc, out, err = p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired as e:
        rc, out, err = -1, (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or ""), "timeout"
    tests = []
    for line in out.splitlines():
        try:
            tests.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return {"seed": seed, "exit": rc, "seconds": round(time.time() - t0, 1), "tests": tests,
            "failed": [t["test"] for t in tests if not t["pass"]], "stderr_tail": err[-400:]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default=str(ROOT / "build/flash"))
    ap.add_argument("--out", default=str(ROOT / "verification/results/flash_ftl.json"))
    ap.add_argument("--seeds", type=int, default=5)
    ap.add_argument("--iters", type=int, default=400, help="power cuts per run of the torture test")
    ap.add_argument("--no-mutations", action="store_true")
    a = ap.parse_args()
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    gcc = subprocess.run(["gcc", "--version"], capture_output=True, text=True).stdout.splitlines()[0]
    res: dict = {"compiler": gcc, "geometry": "512-byte pages, 32 pages per block, 64 to 200 blocks per test",
                 "note": "simulation against operating-system/flash/nand_sim.c; no NAND device was used"}

    build(work / "test_flash", ["-O2"])
    res["runs"] = [run(work / "test_flash", s, a.iters) for s in range(1, a.seeds + 1)]
    for r in res["runs"]:
        print(f"seed {r['seed']}: {len(r['tests']) - len(r['failed'])}/{len(r['tests'])} tests pass ({r['seconds']} s)", r["failed"] or "")

    build(work / "test_flash_san", ["-O1", "-fsanitize=address,undefined", "-fno-sanitize-recover=undefined", "-fno-omit-frame-pointer"])
    res["sanitizer_run"] = run(work / "test_flash_san", 1, a.iters)
    s = res["sanitizer_run"]
    print(f"sanitizers: {len(s['tests']) - len(s['failed'])}/{len(s['tests'])} tests pass, exit {s['exit']} ({s['seconds']} s)")

    ok = all(r["exit"] == 0 and len(r["tests"]) == 12 for r in res["runs"]) and s["exit"] == 0 and len(s["tests"]) == 12
    res["mutations"] = []
    if not a.no_mutations:
        for n, what in MUTATIONS.items():
            exe = work / f"test_flash_m{n}"
            build(exe, ["-O2", f"-DSF_MUTATE={n}", "-Wno-unused-function", "-Wno-unused-parameter", "-Wno-unused-variable"])
            r = run(exe, 1, min(a.iters, 150), timeout=600)
            caught = r["exit"] != 0
            res["mutations"].append({"n": n, "fault": what, "caught": caught, "failing_tests": r["failed"],
                                     "crashed_or_timed_out": r["exit"] < 0 or (r["exit"] != 0 and not r["failed"])})
            print(f"planted fault {n} ({what}): {'caught by ' + ', '.join(r['failed'] or ['a crash']) if caught else 'NOT CAUGHT'}")
            ok = ok and caught
    res["all_pass"] = ok
    Path(a.out).write_text(json.dumps(res, indent=2) + "\n")
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
