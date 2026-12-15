#!/usr/bin/env python3
"""Supply droop when a compute block starts: abrupt load step against a ramped one (ngspice).

When the NPU or GPU goes from idle to full load in one clock, the current step rings the
package and die capacitance against the package inductance (the "first droop", typically
50-200 MHz) and the supply dips. Every block on the rail must then run with a voltage guardband
that covers the dip, and dynamic power goes as V^2. Starting the work over tens of nanoseconds
instead removes the high-frequency part of the step. This is a known technique (staggered
ramp-up, clock stretching, di/dt throttling: see power/README.md for the patents found); the
point here is to size it for this phone's power-delivery network.

Network: the rev B CPU core-rail model of power/pdn/pdn_sim.py (board capacitors, plane, balls,
package capacitors, on-die capacitance), used as a stand-in for the GPU and NPU rails, which have
the same structure and no extraction of their own yet. The regulator is that model's ideal
source behind 1 nH: its control loop (slower than 1 us) is out of scope, so ramps longer than
about 1 us are not modelled. Load: 5 A, the rail's design step.

The staircase case is the current drawn under npu/rtl/lamina_ramp.v (8 steps of 4 clocks at 300 MHz),
the RTL that gates the weight stream at start-up (tested by npu/tb/run_ramp_tb.py).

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

STEP_A = 5.0
T0 = 100e-9
RISE_TIMES_NS = [0.1, 1, 3, 10, 30, 100, 300, 1000]
RAMP_STEPS, RAMP_STEP_CYCLES, CLK_HZ = 8, 4, 300e6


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


def main() -> None:
    res = []
    for tr in RISE_TIMES_NS:
        t = tr * 1e-9
        droop = run([(0, 0), (T0, 0), (T0 + t, STEP_A)], T0 + t + 1.5e-6)
        res.append({"rise_ns": tr, "droop_mv": round(droop * 1e3, 2)})
        print(f"  5 A in {tr:7.1f} ns: droop {droop * 1e3:6.2f} mV")
    # staircase from lamina_ramp.v: duty k/STEPS for STEP_CYCLES clocks each, 1 ns edges
    pwl, t = [(0, 0), (T0, 0)], T0
    dt = RAMP_STEP_CYCLES / CLK_HZ
    for k in range(1, RAMP_STEPS + 1):
        pwl += [(t + 1e-9, STEP_A * k / RAMP_STEPS), (t + dt, STEP_A * k / RAMP_STEPS)]
        t += dt
    stair = run(pwl, t + 1.5e-6)
    ramp_ns = RAMP_STEPS * dt * 1e9
    print(f"  lamina_ramp staircase ({RAMP_STEPS} steps x {RAMP_STEP_CYCLES} clocks = {ramp_ns:.0f} ns): droop {stair * 1e3:.2f} mV")
    abrupt = res[0]["droop_mv"]
    v = pdn_sim.RAIL_V
    saved = (abrupt - stair * 1e3) / 1e3
    out = {"note": "Lumped model; regulator loop not modelled (ideal source behind 1 nH). Not a measurement.",
           "rail_v": v, "step_a": STEP_A, "network": "power/pdn pdn_sim.py revision B",
           "rise_time_sweep": res,
           "staircase": {"steps": RAMP_STEPS, "cycles_per_step": RAMP_STEP_CYCLES, "clock_hz": CLK_HZ,
                         "ramp_ns": round(ramp_ns, 1), "droop_mv": round(stair * 1e3, 2),
                         "beats_lost_per_start": round(RAMP_STEPS * RAMP_STEP_CYCLES * (1 - (RAMP_STEPS + 1) / (2 * RAMP_STEPS)), 1)},
           "guardband_saved_mv": round(saved * 1e3, 2),
           "dynamic_power_saved_fraction": round(1 - ((v - saved) / v) ** 2, 4)}
    (HERE.parent / "results" / "droop_ramp.json").write_text(json.dumps(out, indent=1))
    print(f"guardband that the ramp removes: {saved * 1e3:.1f} mV of {v} V -> dynamic power -{100 * out['dynamic_power_saved_fraction']:.1f}%"
          f"; beats lost per start: {out['staircase']['beats_lost_per_start']}")


if __name__ == "__main__":
    main()
