#!/usr/bin/env python3
"""Shared helpers for the self-checking RTL testbenches.

Every testbench prints one line `TB_RESULT PASS ...` or `TB_RESULT FAIL ...`.
`run_two_sims` compiles and runs it in Verilator and in Icarus Verilog (two
independent simulators); `mutation_check` proves a testbench can fail by
re-running it against deliberately broken copies of the RTL.
"""
from __future__ import annotations

import re
import shutil
import subprocess
import time
from pathlib import Path

VERILATOR_FLAGS = ["--binary", "--timing", "-Wno-fatal", "-Wno-WIDTH", "-Wno-UNOPTFLAT", "-j", "4"]


def sh(cmd, cwd, timeout=1800) -> tuple[int, str]:
    p = subprocess.run([str(c) for c in cmd], cwd=cwd, capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout + p.stderr


def _verdict(out: str, t0: float) -> dict:
    m = re.search(r"TB_RESULT (\w+)(.*)", out)
    return {"result": m.group(1) if m else "ERROR",
            "detail": m.group(2).strip() if m else out[-600:],
            "seconds": round(time.time() - t0, 1)}


def run_verilator(top: str, sources: list[Path], workdir: Path, plusargs: list[str] = ()) -> dict:
    t0 = time.time()
    rc, out = sh(["verilator", *VERILATOR_FLAGS, f"-I{workdir}", "--top-module", top,
                  "-Mdir", "obj", "-o", "sim", *sources], workdir)
    if rc == 0:
        rc, out = sh(["./obj/sim", *plusargs], workdir)
    return _verdict(out, t0)


def run_icarus(top: str, sources: list[Path], workdir: Path, plusargs: list[str] = ()) -> dict:
    t0 = time.time()
    rc, out = sh(["iverilog", "-g2012", f"-I{workdir}", "-s", top, "-o", "sim.vvp", *sources], workdir)
    if rc == 0:
        rc, out = sh(["vvp", "sim.vvp", *plusargs], workdir)
    return _verdict(out, t0)


def run_two_sims(top: str, sources: list[Path], workdir: Path, plusargs: list[str] = ()) -> dict:
    workdir.mkdir(parents=True, exist_ok=True)
    return {"verilator": run_verilator(top, sources, workdir, plusargs),
            "icarus": run_icarus(top, sources, workdir, plusargs)}


def both_pass(sims: dict) -> bool:
    return all(s["result"] == "PASS" for s in sims.values())


def mutation_check(top: str, tb: list[Path], rtl: list[Path], workdir: Path,
                   mutations: list[tuple[str, str, str]], jobs: int = 1) -> list[dict]:
    """Each mutation is (rtl file name, exact text, replacement). The mutated
    design is simulated in Icarus with the unchanged testbench and vectors found
    in `workdir`; a healthy testbench must report FAIL (or time out / error).
    With jobs > 1 that many mutants are simulated at a time."""
    def one(item):
        n, (fname, old, new) = item
        mdir = workdir / f"mutant{n}"
        if mdir.exists():
            shutil.rmtree(mdir)
        mdir.mkdir(parents=True)
        srcs = []
        for r in rtl:
            text = r.read_text()
            if r.name == fname:
                if text.count(old) != 1:
                    raise SystemExit(f"mutation {n}: {old!r} occurs {text.count(old)} times in {fname}")
                text = text.replace(old, new)
            (mdir / r.name).write_text(text)
            srcs.append(mdir / r.name)
        t0 = time.time()
        rc, out = sh(["iverilog", "-g2012", f"-I{workdir}", "-s", top, "-o", mdir / "sim.vvp", *tb, *srcs], workdir)
        if rc == 0:
            try:
                rc, out = sh(["vvp", mdir / "sim.vvp"], workdir, timeout=300)
            except subprocess.TimeoutExpired:
                out = "TB_RESULT FAIL simulation hung (timeout)"
        v = _verdict(out, t0)
        return {"file": fname, "from": old, "to": new, "tb_result": v["result"],
                "killed": v["result"] != "PASS", "detail": v["detail"][:200]}

    if jobs > 1:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(jobs) as ex:
            return list(ex.map(one, enumerate(mutations)))
    return [one(m) for m in enumerate(mutations)]
