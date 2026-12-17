#!/usr/bin/env python3
"""lamina_ramp against a cycle-exact Python model, in Verilator and Icarus, with planted bugs.

Usage: run_ramp_tb.py [--out results.json] [--build DIR]
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "verification"))
import simlib  # noqa: E402

RTL = [ROOT / "npu/rtl/lamina_ramp.v"]
TB = HERE / "tb_lamina_ramp.v"


def model(active: list[int], steps: int, step_cycles: int) -> list[int]:
    level, acc, tick, out = 1, 0, 0, []
    for a in active:
        if not a:
            out.append(0)
            level, acc, tick = 1, 0, 0
            continue
        s = acc + level
        out.append(int(s >= steps))
        acc = s - steps if s >= steps else s
        if level != steps:
            if tick == step_cycles - 1:
                tick, level = 0, level + 1
            else:
                tick += 1
    return out


MUTATIONS = [
    ("lamina_ramp.v", "assign allow = active && (sum >= STEPS);", "assign allow = active;"),          # no ramp
    ("lamina_ramp.v", "level <= 1; acc <= 0; tick <= 0;\n        end else begin", "acc <= 0;\n        end else begin"),  # no re-arm
    ("lamina_ramp.v", "if (tick == STEP_CYCLES - 1)", "if (tick == STEP_CYCLES)"),                    # stair too long
]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/lamina_ramp.json"))
    ap.add_argument("--build", default=str(ROOT / "build/ramp"))
    a = ap.parse_args()
    ok, cases = True, []
    # (32, 128): the 13.7 us default that power/pdn/droop_ramp.py sizes against the regulator loop
    for steps, sc in ((8, 4), (4, 2), (16, 1), (32, 128)):
        active = [1] * max(70, steps * sc + 38) + [0] * 5 + [1] * max(50, steps * sc // 2)
        exp = model(active, steps, sc)
        d = Path(a.build) / f"s{steps}_c{sc}"
        if d.exists():
            shutil.rmtree(d)
        d.mkdir(parents=True)
        (d / "ramp.mem").write_text("".join(f"{x}{y}\n" for x, y in zip(active, exp)))
        (d / "ramp_params.vh").write_text(f"`define STEPS {steps}\n`define STEP_CYCLES {sc}\n`define N_CYC {len(active)}\n")
        sims = simlib.run_two_sims("tb_lamina_ramp", [TB, *RTL], d, [])
        ok &= simlib.both_pass(sims)
        first = exp[:steps * sc]
        cases.append({"steps": steps, "step_cycles": sc, "ramp_cycles": steps * sc,
                      "slots_lost_in_ramp": steps * sc - sum(first), "simulators": sims})
        print(f"STEPS={steps:2d} STEP_CYCLES={sc}: ramp {steps * sc} clocks, {steps * sc - sum(first)} slots lost  "
              + "  ".join(f"{k}={v['result']}" for k, v in sims.items()))
    mut = simlib.mutation_check("tb_lamina_ramp", [TB], RTL, Path(a.build) / "s8_c4", MUTATIONS)
    killed = sum(m["killed"] for m in mut)
    ok &= killed == len(mut)
    print(f"mutation check: {killed}/{len(mut)} deliberate bugs detected")
    Path(a.out).write_text(json.dumps({"all_pass": ok, "cases": cases, "mutation_check": mut}, indent=1))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
