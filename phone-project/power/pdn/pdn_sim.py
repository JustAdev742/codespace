#!/usr/bin/env python3
"""Power-delivery-network impedance of the SoC CPU core rail, simulated with ngspice.

Builds a lumped netlist (regulator, board capacitors with ESR/ESL and mounting
inductance, plane and ball-field inductance, package capacitors, on-die
capacitance), runs an AC sweep with a 1 A source at the die and compares |Z(f)|
with the target impedance  Z_target = allowed ripple / load step.

Component parasitics are typical datasheet-class values for the case sizes named;
they are design inputs to be replaced by vendor S-parameter models and a
field-solver extraction of the real layout before any board is released.

Usage: pdn_sim.py [--out power/results/pdn.json] [--plot DIR]
"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

RAIL_V = 0.75
RIPPLE = 0.03            # +/- 3 %
LOAD_STEP_A = 5.0
Z_TARGET = RAIL_V * RIPPLE / LOAD_STEP_A

# Capacitor groups: (count, capacitance F, ESR ohm, ESL H including mounting, label)
REVISIONS = {
    "A": dict(
        note="first sizing",
        board=[(4, 22e-6, 3.0e-3, 0.55e-9, "22 uF 0402 X5R, regulator output"),
               (12, 4.7e-6, 6.0e-3, 0.35e-9, "4.7 uF 0201, around the package"),
               (24, 1.0e-6, 12e-3, 0.22e-9, "1 uF 0201, under the BGA on the opposite side")],
        pkg=[(10, 0.22e-6, 15e-3, 0.06e-9, "0.22 uF land-side package capacitors")],
        vrm=(1.5e-3, 2.0e-9),            # closed-loop output impedance of a 2-phase buck (R, L)
        die=(120e-9, 0.6e-3)),           # on-die capacitance and its series resistance
    "B": dict(
        note="after the revision A failure: 3-phase regulator with higher loop bandwidth, doubled bulk, "
             "more under-BGA and land-side capacitors, 400 nF on-die (MIM + MOS) decoupling",
        board=[(8, 22e-6, 3.0e-3, 0.55e-9, "22 uF 0402 X5R, regulator output"),
               (16, 4.7e-6, 6.0e-3, 0.35e-9, "4.7 uF 0201, around the package"),
               (36, 1.0e-6, 12e-3, 0.22e-9, "1 uF 0201, under the BGA on the opposite side")],
        pkg=[(20, 0.47e-6, 12e-3, 0.04e-9, "0.47 uF land-side package capacitors")],
        vrm=(1.0e-3, 1.0e-9),
        die=(400e-9, 0.9e-3)),
    "C": dict(
        note="the VDD_BIG rail as the board carries it: one TI TPS62872 with a 92 nH inductor and the capacitors of "
             "power/pdn/tps6287x_design.py, whose equation 15 raised the 22 uF count from 8 to 10",
        board=[(10, 22e-6, 3.0e-3, 0.55e-9, "22 uF 0402 X5R, at the SoC's edge on the regulator's side"),
               (16, 4.7e-6, 6.0e-3, 0.35e-9, "4.7 uF 0201, around the package"),
               (36, 1.0e-6, 12e-3, 0.22e-9, "1 uF 0201, under the BGA on the opposite side")],
        pkg=[(20, 0.47e-6, 12e-3, 0.04e-9, "0.47 uF land-side package capacitors")],
        # The regulator below its crossover looks like 1 / kp (kp = tau / L * (1 + gm RZ) = 441.6 A/V, from the
        # datasheet values) and stops holding the rail where the loop crosses unity, kp / (2 pi C) = 206 kHz with
        # the nominal 340.6 uF: R = 1 / kp and the L that has R's reactance there. vrm_loop.py has the loop itself.
        vrm=(2.26e-3, 1.75e-9),
        die=(400e-9, 0.9e-3)),
}
PLANE_R, PLANE_L = 0.25e-3, 18e-12      # board plane from capacitors to the ball field
BALL_R, BALL_L = 0.20e-3, 9e-12         # ball field + package vias (many in parallel)
PKG_R, PKG_L = 0.15e-3, 6e-12           # package plane to bumps


def netlist(rev: dict) -> str:
    lines = ["* Strata S1 CPU core rail PDN", "Vreg nreg 0 DC 0 AC 0",
             f"Rvrm nreg n1 {rev['vrm'][0]}", f"Lvrm n1 board {rev['vrm'][1]}"]
    for gi, (n, c, esr, esl, _) in enumerate(rev["board"]):
        lines += [f"Cb{gi} board b{gi}a {c * n}", f"Rb{gi} b{gi}a b{gi}b {esr / n}", f"Lb{gi} b{gi}b 0 {esl / n}"]
    lines += [f"Rpl board p1 {PLANE_R}", f"Lpl p1 p2 {PLANE_L}", f"Rball p2 p3 {BALL_R}", f"Lball p3 pkg {BALL_L}"]
    for gi, (n, c, esr, esl, _) in enumerate(rev["pkg"]):
        lines += [f"Cp{gi} pkg q{gi}a {c * n}", f"Rp{gi} q{gi}a q{gi}b {esr / n}", f"Lp{gi} q{gi}b 0 {esl / n}"]
    lines += [f"Rpk pkg d1 {PKG_R}", f"Lpk d1 die {PKG_L}", f"Cdie die dd {rev['die'][0]}", f"Rdie dd 0 {rev['die'][1]}",
              "Iload 0 die DC 0 AC 1",
              ".control", "ac dec 60 1k 1g", "wrdata pdn_out.txt vm(die)", "quit", ".endc", ".end"]
    return "\n".join(lines) + "\n"


def simulate(name: str, rev: dict, here: Path, work: Path):
    (here / f"pdn_core_rail_rev{name}.cir").write_text(netlist(rev))
    (work / "pdn.cir").write_text(netlist(rev))
    out = work / "pdn_out.txt"
    out.unlink(missing_ok=True)
    p = subprocess.run(["ngspice", "-b", "pdn.cir"], cwd=work, capture_output=True, text=True)
    if p.returncode != 0 or not out.exists():
        raise SystemExit("ngspice failed:\n" + p.stdout[-800:] + p.stderr[-800:])
    data = np.loadtxt(out)
    f, z = data[:, 0], data[:, 1]
    over = f[z > Z_TARGET]
    peak = int(np.argmax(z))
    lo = z[f <= 2e7].max()
    return f, z, {"note": rev["note"], "max_z_mohm_up_to_20mhz": round(float(lo) * 1e3, 2),
                  "meets_target_up_to_20mhz": bool(lo <= Z_TARGET),
                  "first_frequency_over_target_mhz": round(float(over[0]) / 1e6, 2) if len(over) else None,
                  "resonance_peak_mohm": round(float(z[peak]) * 1e3, 2), "resonance_frequency_mhz": round(float(f[peak]) / 1e6, 1),
                  "board_capacitors": [{"count": n, "label": l} for n, _, _, _, l in rev["board"]],
                  "package_capacitors": [{"count": n, "label": l} for n, _, _, _, l in rev["pkg"]],
                  "on_die_capacitance_nf": rev["die"][0] * 1e9}


def main() -> None:
    ap = argparse.ArgumentParser()
    here = Path(__file__).resolve().parent
    ap.add_argument("--out", default=str(here.parent / "results/pdn.json"))
    ap.add_argument("--plot", default=str(here.parent / "results"))
    ap.add_argument("--work", default=str(here.parents[1] / "build/pdn"))
    args = ap.parse_args()
    work = Path(args.work)
    work.mkdir(parents=True, exist_ok=True)
    res = {"rail_v": RAIL_V, "ripple_fraction": RIPPLE, "load_step_a": LOAD_STEP_A, "z_target_mohm": round(Z_TARGET * 1e3, 2),
           "tool": "ngspice " + subprocess.run(["ngspice", "--version"], capture_output=True, text=True).stdout.split("ngspice-")[-1].split()[0],
           "revisions": {}}
    curves = {}
    for name, rev in REVISIONS.items():
        f, z, r = simulate(name, rev, here, work)
        res["revisions"][name] = r
        curves[name] = (f, z)
        print(f"rev {name}: max |Z| to 20 MHz {r['max_z_mohm_up_to_20mhz']} mOhm (target {res['z_target_mohm']}), "
              f"meets={r['meets_target_up_to_20mhz']}, first over target at {r['first_frequency_over_target_mhz']} MHz, "
              f"resonance {r['resonance_peak_mohm']} mOhm at {r['resonance_frequency_mhz']} MHz")
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(res, indent=2))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(7.5, 4.2), constrained_layout=True)
        for (name, (f, z)), colour in zip(curves.items(), ("#b8b8b8", "#7a9cc0", "#1f4e79")):
            ax.loglog(f, z * 1e3, color=colour, lw=1.8, label=f"|Z| at the die, revision {name}")
        ax.axhline(Z_TARGET * 1e3, color="#b03a2e", ls="--", lw=1.2, label=f"target {Z_TARGET * 1e3:.1f} mΩ")
        ax.set_xlabel("frequency (Hz)"); ax.set_ylabel("impedance (mΩ)")
        ax.set_title("CPU core rail PDN impedance (lumped model, ngspice)")
        ax.grid(True, which="both", alpha=0.25); ax.legend()
        fig.savefig(Path(args.plot) / "pdn_impedance.png", dpi=130)
    except Exception as e:
        print("plot skipped:", e)


if __name__ == "__main__":
    main()
