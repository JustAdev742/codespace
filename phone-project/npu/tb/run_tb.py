#!/usr/bin/env python3
"""Run the lamina_gemv testbench over several configurations in two simulators.

Each case generates fresh vectors from the numpy golden model, compiles the RTL
with Verilator and with Icarus Verilog (independent simulators), and records
whether the self-checking testbench reported PASS.

Usage: run_tb.py [--out results.json] [--build DIR] [--only NAME]
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "npu" / "model"))
sys.path.insert(0, str(ROOT / "verification"))
import lamina_model as lm  # noqa: E402
import simlib  # noqa: E402

RTL = [ROOT / "npu/rtl/lamina_dot64.sv", ROOT / "npu/rtl/lamina_gemv.sv"]
TB = HERE / "tb_lamina_gemv.v"


def cases() -> list[dict]:
    rng = np.random.default_rng(20261214)

    def rnd(rows, cols, nmag):
        qmax = (1 << nmag) - 1
        return rng.integers(-qmax, qmax + 1, size=(rows, cols), dtype=np.int16).astype(np.int8)

    def act(lanes, cols):
        return rng.integers(-128, 128, size=(lanes, cols), dtype=np.int16).astype(np.int8)

    real = np.load(HERE / "vectors" / "real_w_codes.npy")  # 16 x 576, 4-bit codes from SmolLM2-135M
    ext_q = np.where(rng.random((8, 128)) < 0.5, 7, -7).astype(np.int8)
    ext_x = np.where(rng.random((4, 128)) < 0.5, 127, -128).astype(np.int8)
    return [
        dict(name="rand_4bit_full",      q=rnd(32, 256, 3), x=act(1, 256), rows=8, nmag=3, k=3),
        dict(name="rand_4bit_top2",      q=rnd(32, 256, 3), x=act(1, 256), rows=8, nmag=3, k=2),
        dict(name="rand_4bit_top1",      q=rnd(32, 256, 3), x=act(1, 256), rows=8, nmag=3, k=1),
        dict(name="rand_8bit_2lanes",    q=rnd(16, 128, 7), x=act(2, 128), rows=4, nmag=7, k=7),
        dict(name="extremes_4lanes",     q=ext_q,            x=ext_x,       rows=4, nmag=3, k=3),
        dict(name="real_smollm2_ffn_up", q=real,             x=act(2, real.shape[1]), rows=8, nmag=3, k=3),
    ]


def simulate(case: dict, build: Path) -> dict:
    d = build / case["name"]
    if d.exists():
        shutil.rmtree(d)
    info = lm.write_vectors(d, case["q"], case["x"], case["rows"], case["nmag"], case["k"])
    return {"case": case["name"], **info, "simulators": simlib.run_two_sims("tb_lamina_gemv", [TB, *RTL], d)}


# Deliberate bugs. The testbench must catch every one of them.
MUTATIONS = [
    ("lamina_dot64.sv", "(x[i*ACT_W +: ACT_W] ^ {ACT_W{s[i]}})", "(x[i*ACT_W +: ACT_W])"),     # sign ignored
    ("lamina_dot64.sv", "assign t = root + corr;", "assign t = root;"),                        # two's-complement +1 lost
    ("lamina_gemv.sv", "a_i + (pe <<< cfg_trunc_shift)", "a_i + pe"),
    ("lamina_gemv.sv", "if (s_op == OP_MAG_LAST) chunk_q <= chunk_q + 1'b1;", ""),
]
MUTATION_CASE = "rand_4bit_top2"   # truncated-precision case, so the scale-restore shift matters


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/npu_gemv.json"))
    ap.add_argument("--build", default=str(ROOT / "build/npu"))
    ap.add_argument("--only")
    args = ap.parse_args()
    build = Path(args.build)
    results = []
    ok = True
    for c in cases():
        if args.only and c["name"] != args.only:
            continue
        r = simulate(c, build)
        results.append(r)
        v, i = r["simulators"]["verilator"], r["simulators"]["icarus"]
        ok &= v["result"] == "PASS" and i["result"] == "PASS"
        print(f"{c['name']:22s} rows={r['rows']} lanes={r['lanes']} cols={r['cols']:4d} k={r['k']}/{r['nmag']}  "
              f"verilator={v['result']} ({v['detail']})  icarus={i['result']}")
    mutants = []
    equiv = {}
    if not args.only:
        # the single-tree add unit against the original two-tree form and a behavioural sum
        equiv = simlib.run_two_sims("tb_dot64_equiv", [ROOT / "npu/tb/tb_dot64_equiv.v", RTL[0]], build / "dot64_equiv")
        print("dot64 single-tree vs two-tree vs reference: " + "  ".join(f"{k}={v['result']} ({v['detail']})" for k, v in equiv.items()))
        ok &= simlib.both_pass(equiv)
        mutants = simlib.mutation_check("tb_lamina_gemv", [TB], RTL, build / MUTATION_CASE, MUTATIONS)
        killed = sum(m["killed"] for m in mutants)
        print(f"mutation check: {killed}/{len(mutants)} deliberate bugs detected")
        ok &= killed == len(mutants)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps({"all_pass": ok, "cases": results, "dot64_equivalence": equiv, "mutation_check": mutants}, indent=2))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", args.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
