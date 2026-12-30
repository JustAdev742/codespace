#!/usr/bin/env python3
"""Supply droop when a compute block starts: abrupt load step against a ramped one (ngspice).

When the NPU or GPU goes from idle to full load in one clock, the current step rings the
package and die capacitance against the package inductance (the "first droop", typically
50-200 MHz) and the supply dips. Every block on the rail must then run with a voltage guardband
that covers the dip, and dynamic power goes as V^2. Starting the work over tens of nanoseconds
instead removes the high-frequency part of the step. This is a known technique (staggered
ramp-up, clock stretching, di/dt throttling: see power/README.md for the patents found); the
point here is to size it for this phone's power-delivery network.

Network: the core-rail model of power/pdn/pdn_sim.py (board capacitors, plane, balls, package
capacitors, on-die capacitance), used as a stand-in for the GPU and NPU rails, which have the same
structure and no extraction of their own yet. Load: 5 A, the rail's design step.

Two passes:
  1. lumped, on revision B of the network: the regulator as pdn_sim.py had it, an ideal source
     behind 1 mOhm and 1 nH (no control loop). Kept as the earlier result.
  2. with the regulator loop, on revision C (the capacitors the board carries): power/pdn/
     vrm_loop.py, an averaged model of the TPS62872 the board has on this rail, with the loop
     values the datasheet's procedure gives (power/pdn/tps6287x_design.py). Run at the part's
     tolerance corners and for two assumptions about its modulator; this pass sizes the ramp
     against the regulator as well as against the package resonance, with ramps out to 13.7 us.

The staircase cases are the current drawn under npu/rtl/lamina_ramp.v (8 steps of STEP_CYCLES
clocks at 300 MHz), the RTL that gates the weight stream at start-up (npu/tb/run_ramp_tb.py
checks STEP_CYCLES = 4 and 512 cycle-exact).

Writes power/results/droop_ramp.json.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pdn_sim  # noqa: E402
import vrm_loop  # noqa: E402
import tps6287x_design as ti  # noqa: E402

STEP_A = 5.0
T0 = 100e-9
RISE_TIMES_NS = [0.1, 1, 3, 10, 30, 100, 300, 1000]
RAMP_STEPS, RAMP_STEP_CYCLES, CLK_HZ = 8, 4, 300e6
LOOP_RISE_NS = [0.1, 1, 3, 10, 100, 1000, 3000, 10000]
LOOP_STAIRCASES = [(8, 4), (8, 32), (8, 128), (8, 512), (32, 128)]   # (stairs, clocks each)
RECOMMENDED = (32, 128)                        # 13.7 us: lamina_ramp.v's default
# (modulator assumption, tolerance corner) of power/pdn/vrm_loop.py; the first is the design case
LOOP_CASES = [("fast", "nominal"), ("fast", "least capacitance, weakest loop"), ("fast", "least capacitance, strongest loop"),
              ("slow", "nominal"), ("slow", "least capacitance, weakest loop"), ("slow", "least capacitance, strongest loop")]
SETTLE = 15e-6


def run(pwl: list[tuple[float, float]], t_stop: float) -> float:
    base = pdn_sim.netlist(pdn_sim.REVISIONS["B"])
    lines = [l for l in base.splitlines() if not l.startswith("Iload") and l.strip()]
    ctl = lines.index(".control")
    pts = " ".join(f"{t:.4e} {i:.4f}" for t, i in pwl)
    body = lines[:ctl] + [f"Iload die 0 PWL({pts})"]
    body += [".control", f"tran 10p {t_stop:.4e} 0 50p", "wrdata tran_out.txt v(die)", "quit", ".endc", ".end"]
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "t.cir").write_text("\n".join(body) + "\n")
        p = subprocess.run(["ngspice", "-b", "t.cir"], cwd=d, capture_output=True, text=True)
        out = Path(d) / "tran_out.txt"
        if not out.exists():
            raise SystemExit("ngspice failed:\n" + p.stdout[-600:] + p.stderr[-600:])
        v = [float(l.split()[1]) for l in out.read_text().split("\n") if l.strip()]
    return -min(v)                                   # deviation below the regulated level, volts


def staircase(step_cycles: int, steps: int = RAMP_STEPS) -> tuple[list[tuple[float, float]], float]:
    """Duty k/steps for step_cycles clocks each, 1 ns edges; returns the PWL and its end time."""
    pwl, t = [(0, 0), (T0, 0)], T0
    dt = step_cycles / CLK_HZ
    for k in range(1, steps + 1):
        pwl += [(t + 1e-9, STEP_A * k / steps), (t + dt, STEP_A * k / steps)]
        t += dt
    return pwl, t


def beats_lost(step_cycles: int, steps: int = RAMP_STEPS) -> float:
    return round(steps * step_cycles * (1 - (steps + 1) / (2 * steps)), 1)


def power_saved(saved_v: float) -> float:
    v = pdn_sim.RAIL_V
    return round(1 - ((v - saved_v) / v) ** 2, 4)


def loop_study() -> dict:
    vin = vrm_loop.VIN_CASES["nominal battery, 3.8 V"]
    low = vrm_loop.VIN_CASES["low battery, 3.4 V"]
    step = [(0, 0), (T0, 0), (T0 + 0.1e-9, STEP_A)]
    release = [(0, STEP_A), (T0, STEP_A), (T0 + 0.1e-9, 0)]
    out = {"note": "Averaged model of the regulator the board carries on this rail (power/pdn/vrm_loop.py): loop values "
                   "from the datasheet's design procedure (power/pdn/tps6287x_design.py); how fast its modulator follows "
                   "the current command is assumed, in two versions. A model of a datasheet, not a measurement.",
           "network": f"power/pdn pdn_sim.py revision {vrm_loop.REVISION}", "rail": vrm_loop.RAIL,
           "regulator": vrm_loop.regulator(vrm_loop.RAIL, "nominal", "fast", vin),
           "modulator_assumptions": vrm_loop.MODULATOR, "corners": vrm_loop.CORNERS, "cases": []}
    for mod, corner in LOOP_CASES:
        q = vrm_loop.regulator(vrm_loop.RAIL, corner, mod, vin)
        case = {"modulator": mod, "corner": corner, "loop": vrm_loop.margins(q, vin), "staircases": []}
        abrupt = vrm_loop.transient(q, vin, step, T0 + SETTLE, T0 + 300e-9)
        case["abrupt"] = abrupt
        for steps, sc in LOOP_STAIRCASES:
            pwl, t_end = staircase(sc, steps)
            r = vrm_loop.transient(q, vin, pwl, t_end + SETTLE, T0 + 300e-9)
            case["staircases"].append({"steps": steps, "cycles_per_step": sc,
                                       "ramp_us": round((t_end - T0) * 1e6, 3),
                                       "beats_lost_per_start": beats_lost(sc, steps), **r})
        case["release_abrupt"] = vrm_loop.transient(q, vin, release, T0 + SETTLE, T0 + 300e-9)
        if (mod, corner) == LOOP_CASES[0]:
            sweep = []
            for tr in LOOP_RISE_NS:
                t = tr * 1e-9
                r = vrm_loop.transient(q, vin, [(0, 0), (T0, 0), (T0 + t, STEP_A)], T0 + t + SETTLE,
                                       T0 + t + 300e-9, max_step=0.2e-9 if tr < 30 else 1e-9)
                sweep.append({"rise_ns": tr, **r})
            case["rise_time_sweep"] = sweep
        if corner != "least capacitance, strongest loop":
            ql = vrm_loop.regulator(vrm_loop.RAIL, corner, mod, low)
            pwl, t_end = staircase(RECOMMENDED[1], RECOMMENDED[0])
            case["low_battery_3v4"] = {
                "abrupt": vrm_loop.transient(ql, low, step, T0 + SETTLE, T0 + 300e-9),
                "staircase_32x128": vrm_loop.transient(ql, low, pwl, t_end + SETTLE, T0 + 300e-9)}
        g = lambda r: r["droop_mv"]
        first = next(s for s in case["staircases"] if (s["steps"], s["cycles_per_step"]) == (RAMP_STEPS, RAMP_STEP_CYCLES))
        rec = next(s for s in case["staircases"] if (s["steps"], s["cycles_per_step"]) == RECOMMENDED)
        case["guardband_mv"] = {"no_ramp": g(abrupt), "ramp_8x4_0p11us": g(first), "ramp_32x128_13p7us": g(rec)}
        case["dynamic_power_saved_fraction"] = {
            "ramp_8x4_0p11us": power_saved((g(abrupt) - g(first)) / 1e3),
            "ramp_32x128_13p7us": power_saved((g(abrupt) - g(rec)) / 1e3)}
        out["cases"].append(case)
        lp = case["loop"]
        print(f"  modulator {mod}, {corner}: crossover {lp['crossover_khz']} kHz, PM {lp['phase_margin_deg']} deg, GM {lp['gain_margin_db']} dB; "
              f"droop no ramp {g(abrupt)} mV, 8 x 4 ramp (0.11 us) {g(first)} mV, 32 x 128 ramp (13.7 us) {g(rec)} mV; "
              f"rise on an instant release {case['release_abrupt']['overshoot_mv']} mV")
    worst = lambda key: max(c["guardband_mv"][key] for c in out["cases"])
    out["worst_over_all_cases_mv"] = {k: worst(k) for k in ("no_ramp", "ramp_8x4_0p11us", "ramp_32x128_13p7us")}
    out["worst_rise_on_an_instant_release_mv"] = max(c["release_abrupt"]["overshoot_mv"] for c in out["cases"])
    return out


def plot(path: Path) -> None:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("  (matplotlib not installed: no plot)")
        return
    import numpy as np
    vin = vrm_loop.VIN_CASES["nominal battery, 3.8 V"]
    p = vrm_loop.regulator(vrm_loop.RAIL, "nominal", "fast", vin)
    runs = [("5 A in one clock", [(0, 0), (T0, 0), (T0 + 0.1e-9, STEP_A)], T0 + SETTLE)]
    for (steps, sc), name in (((8, 4), "lamina_ramp 8 x 4 clocks (0.11 us)"),
                              (RECOMMENDED, "lamina_ramp 32 x 128 clocks (13.7 us)")):
        pwl, t_end = staircase(sc, steps)
        runs.append((name, pwl, t_end + SETTLE))
    fig, ax = plt.subplots(1, 2, figsize=(10, 3.6))
    with tempfile.TemporaryDirectory() as d:
        for name, pwl, t_stop in runs:
            w = Path(d) / "w.txt"
            vrm_loop.transient(p, vin, pwl, t_stop, T0 + 300e-9, wave=w)
            a = np.loadtxt(w)
            t_us, v_mv = (a[:, 0] - T0) * 1e6, a[:, 1] * 1e3
            fast = t_us <= 0.3
            ax[0].plot(t_us[fast] * 1e3, v_mv[fast], label=name)
            ax[1].plot(t_us, v_mv, label=name)
    ax[0].set(xlabel="time after start (ns)", ylabel="die voltage - target (mV)", title="first 300 ns")
    ax[1].set(xlabel="time after start (us)", title="with the regulator loop (TPS62872, nominal)")
    for a_ in ax:
        a_.grid(alpha=0.3)
    ax[1].legend(fontsize=8, loc="lower right")
    fig.suptitle("Core rail, 5 A start: ngspice, averaged model of the regulator's datasheet (not a measurement)", fontsize=10)
    fig.tight_layout()
    fig.savefig(path, dpi=120)
    print(f"  plot -> {path}")


def main() -> None:
    res = []
    for tr in RISE_TIMES_NS:
        t = tr * 1e-9
        droop = run([(0, 0), (T0, 0), (T0 + t, STEP_A)], T0 + t + 1.5e-6)
        res.append({"rise_ns": tr, "droop_mv": round(droop * 1e3, 2)})
        print(f"  5 A in {tr:7.1f} ns: droop {droop * 1e3:6.2f} mV")
    # staircase from lamina_ramp.v: duty k/STEPS for STEP_CYCLES clocks each, 1 ns edges
    pwl, t = staircase(RAMP_STEP_CYCLES)
    dt = RAMP_STEP_CYCLES / CLK_HZ
    stair = run(pwl, t + 1.5e-6)
    ramp_ns = RAMP_STEPS * dt * 1e9
    print(f"  lamina_ramp staircase ({RAMP_STEPS} steps x {RAMP_STEP_CYCLES} clocks = {ramp_ns:.0f} ns): droop {stair * 1e3:.2f} mV")
    abrupt = res[0]["droop_mv"]
    v = pdn_sim.RAIL_V
    saved = (abrupt - stair * 1e3) / 1e3
    print("with the regulator loop (power/pdn/vrm_loop.py):")
    loop = loop_study()
    out = {"note": "Top level: lumped model, regulator as an ideal source behind 1 mOhm and 1 nH. "
                   "with_regulator_loop: averaged closed-loop regulator. Not measurements.",
           "rail_v": v, "step_a": STEP_A, "network": "power/pdn pdn_sim.py revision B",
           "rise_time_sweep": res,
           "staircase": {"steps": RAMP_STEPS, "cycles_per_step": RAMP_STEP_CYCLES, "clock_hz": CLK_HZ,
                         "ramp_ns": round(ramp_ns, 1), "droop_mv": round(stair * 1e3, 2),
                         "beats_lost_per_start": round(RAMP_STEPS * RAMP_STEP_CYCLES * (1 - (RAMP_STEPS + 1) / (2 * RAMP_STEPS)), 1)},
           "guardband_saved_mv": round(saved * 1e3, 2),
           "dynamic_power_saved_fraction": round(1 - ((v - saved) / v) ** 2, 4),
           "with_regulator_loop": loop}
    (HERE.parent / "results" / "droop_ramp.json").write_text(json.dumps(out, indent=1))
    plot(HERE.parent / "results" / "droop_loop.png")
    print(f"guardband that the ramp removes: {saved * 1e3:.1f} mV of {v} V -> dynamic power -{100 * out['dynamic_power_saved_fraction']:.1f}%"
          f"; beats lost per start: {out['staircase']['beats_lost_per_start']}")


if __name__ == "__main__":
    main()
