#!/usr/bin/env python3
"""Averaged model of the rev B core-rail regulator, closed loop, for the droop studies (ngspice).

power/pdn/pdn_sim.py stands the regulator in as an ideal source behind 1 mOhm and 1 nH: right
above a few MHz, where the capacitors carry the load, and wrong below, where a real buck can
only raise its inductor current at (Vin - Vout)/L and its control loop takes about a
microsecond to respond. This module replaces that source with an averaged multiphase buck:

    remote sense at the die -> error, 2 MHz pole -> PI voltage loop -> current command (clamped)
    -> inner current loop (bandwidth ~fsw/4) and modulator delay -> duty clamped to [0, Dmax]
    -> N phases lumped as one inductor L/N into the board node of the pdn_sim network.

Averaged means no switching ripple and no phase-current imbalance: the model is for the
envelope of the transient, which is what sets the guard band. Every regulator value below is
an ASSUMPTION typical of a phone PMIC buck phase (2-3 MHz, 0.2-0.5 uH); none comes from a chosen
part, because no PMIC is chosen yet (motherboard/README.md). The outer loop's gain is tuned in
an AC run so that it crosses unity at F_CROSS, and the run reports the phase margin it got.

Voltages are deviations from the regulated level (0 = on target), as in pdn_sim.py.
"""
from __future__ import annotations

import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pdn_sim  # noqa: E402

REG = dict(
    phases=3,            # rev B: 3-phase (pdn_sim.py, revision B note)
    l_phase=0.24e-6,     # H per phase                                   ASSUMPTION
    r_phase=30e-3,       # ohm per phase: inductor DCR + mean switch R    ASSUMPTION
    fsw=2.4e6,           # Hz per phase                                  ASSUMPTION
    d_max=0.85,          # maximum duty (minimum off-time)               ASSUMPTION
    i_limit=18.0,        # A, total current limit (3 x 6 A)              ASSUMPTION
    f_current=600e3,     # inner current-loop bandwidth, ~fsw/4          ASSUMPTION
    t_mod=0.1e-6,        # modulator delay, 3 interleaved phases (lag)   ASSUMPTION
    f_sense=2e6,         # sense amplifier / compensator HF pole         ASSUMPTION
    f_cross=200e3,       # outer-loop crossover the gain is tuned to     DESIGN TARGET
    zero_ratio=5.0,      # PI zero at f_cross / zero_ratio               DESIGN CHOICE
)
VIN_CASES = {"nominal battery, 3.8 V": 3.8, "low battery, 3.4 V": 3.4}


def network_lines(rev: dict) -> list[str]:
    """The pdn_sim network without its regulator, load or control block (node 'board' is the
    regulator output, 'die' the load)."""
    keep = []
    for line in pdn_sim.netlist(rev).splitlines():
        if line.startswith(".control"):
            break
        if line.startswith(("Vreg", "Rvrm", "Lvrm", "Iload", "*")) or not line.strip():
            continue
        keep.append(line)
    return keep


def regulator_lines(p: dict, vin: float, kp: float, ac: bool = False) -> list[str]:
    n = p["phases"]
    l_eq, r_eq = p["l_phase"] / n, p["r_phase"] / n
    ri = 2 * math.pi * p["f_current"] * l_eq               # inner-loop gain, ohm
    wz = 2 * math.pi * p["f_cross"] / p["zero_ratio"]
    vnom = pdn_sim.RAIL_V
    return [
        f"Vinj nfb die DC 0 AC {1 if ac else 0}",           # loop-gain injection point
        "Bes nes 0 V = -v(nfb)",                              # error: target - sensed
        "Res nes nef 1",
        f"Ces nef 0 {1 / (2 * math.pi * p['f_sense']):.6e}",
        "Bint 0 nint I = v(nef)",                             # integral of the error
        "Cint nint 0 1", "Rint nint 0 1e9",
        f"Bic nic 0 V = max(min({kp:.6e}*(v(nef) + {wz:.6e}*v(nint)), {p['i_limit']}), {-p['i_limit']})",
        # switch-node command as a deviation from Vnom, so that "no load" sits mid-range and not
        # on a clamp (a start on a clamp stalls the DC solve)
        f"Bcmd ncmd 0 V = v(board) + {ri:.6e}*(v(nic) - i(Vil))",
        "Rmd ncmd nmd 1",
        f"Cmd nmd 0 {p['t_mod']:.6e}",
        f"Bsw nsw 0 V = max(min(v(nmd), {p['d_max'] * vin - vnom:.6f}), {-vnom})",
        f"Lph nsw nl {l_eq:.6e}",
        f"Rph nl nil {r_eq:.6e}",
        "Vil nil board 0",
    ]


def _ngspice(body: list[str], outname: str | None) -> tuple[str, Path | None, tempfile.TemporaryDirectory]:
    d = tempfile.TemporaryDirectory()
    (Path(d.name) / "t.cir").write_text("\n".join(["* Strata S1 rail with averaged regulator"] + body) + "\n")
    p = subprocess.run(["ngspice", "-b", "t.cir"], cwd=d.name, capture_output=True, text=True)
    out = Path(d.name) / outname if outname else None
    if p.returncode != 0 or (out is not None and not out.exists()):
        raise SystemExit("ngspice failed:\n" + p.stdout[-1500:] + p.stderr[-800:])
    return p.stdout, out, d


def loop_gain(p: dict, vin: float, kp: float, rev: dict | None = None):
    rev = rev or pdn_sim.REVISIONS["B"]
    body = network_lines(rev) + regulator_lines(p, vin, kp, ac=True) + [
        "Iload die 0 DC 0",
        ".control", "ac dec 100 1k 20meg", "let t = -v(die)/v(nfb)",
        "wrdata ac_out.txt real(t) imag(t)", "quit", ".endc", ".end"]
    _, out, d = _ngspice(body, "ac_out.txt")
    a = np.loadtxt(out)
    d.cleanup()
    f, t = a[:, 0], a[:, 1] + 1j * a[:, 3]
    return f, t


def crossover(f: np.ndarray, t: np.ndarray) -> tuple[float, float]:
    mag = np.abs(t)
    k = int(np.nonzero(mag < 1)[0][0])                  # first frequency below unity gain
    x = (math.log(mag[k - 1])) / (math.log(mag[k - 1]) - math.log(mag[k]))
    fc = math.exp(math.log(f[k - 1]) + x * (math.log(f[k]) - math.log(f[k - 1])))
    ph = np.unwrap(np.angle(t))
    pc = ph[k - 1] + x * (ph[k] - ph[k - 1])
    return fc, 180.0 + math.degrees(pc)


def tune(p: dict, vin: float) -> dict:
    """Set the outer-loop gain so the loop crosses unity at f_cross; return gain, crossover,
    phase and gain margins."""
    f, t1 = loop_gain(p, vin, 1.0)
    k = int(np.argmin(np.abs(f - p["f_cross"])))
    kp = 1.0 / abs(t1[k])
    f, t = loop_gain(p, vin, kp)
    fc, pm = crossover(f, t)
    ph = np.unwrap(np.angle(t))
    below = np.nonzero(np.degrees(ph) <= -180.0)[0]
    gm = None
    if len(below):
        gm = round(-20 * math.log10(abs(t[below[0]])), 1)
    return {"kp_a_per_v": round(float(kp), 1), "crossover_khz": round(fc / 1e3, 1),
            "phase_margin_deg": round(pm, 1), "gain_margin_db": gm,
            "dc_gain_db": round(20 * math.log10(abs(t[0])), 1)}


MEAS = re.compile(r"^(\w+)\s*=\s*([-+0-9.eE]+)(?:\s+at=\s*([-+0-9.eE]+))?", re.M)


def transient(p: dict, vin: float, kp: float, pwl: list[tuple[float, float]], t_stop: float,
              t_split: float, max_step: float = 0.2e-9, wave: Path | None = None,
              rev: dict | None = None) -> dict:
    """Run a load profile and measure the die voltage: the deepest dip and highest rise over the
    whole run (mV, and when, in us), and the same after t_split, once the fast package and die
    ringing has died away, which leaves what the regulator and bulk capacitors do."""
    rev = rev or pdn_sim.REVISIONS["B"]
    pts = " ".join(f"{t:.6e} {i:.4f}" for t, i in pwl)
    ctl = [".control", f"tran 0.01n {t_stop:.6e} 0 {max_step:.3e}",
           "meas tran vmin MIN v(die)", "meas tran vmax MAX v(die)",
           f"meas tran smin MIN v(die) from={t_split:.6e} to={t_stop:.6e}",
           f"meas tran smax MAX v(die) from={t_split:.6e} to={t_stop:.6e}",
           "meas tran ilmax MAX i(Vil)"]
    if wave is not None:
        ctl.append("wrdata wave.txt v(die) i(Vil)")
    body = network_lines(rev) + regulator_lines(p, vin, kp) + [f"Iload die 0 PWL({pts})"] + ctl + ["quit", ".endc", ".end"]
    stdout, out, d = _ngspice(body, "wave.txt" if wave is not None else None)
    m = {k: (float(v), float(at) if at else None) for k, v, at in MEAS.findall(stdout)}
    if wave is not None:
        a = np.loadtxt(out)
        step = max(1, len(a) // 20000)
        np.savetxt(wave, a[::step][:, [0, 1, 3]], fmt="%.6e")
    d.cleanup()
    if not {"vmin", "vmax", "smin", "smax", "ilmax"} <= m.keys():
        raise SystemExit("ngspice measurement missing:\n" + stdout[-1500:])
    mv = lambda k: round(abs(m[k][0]) * 1e3, 2)
    us = lambda k: round(m[k][1] * 1e6, 3)
    return {"droop_mv": mv("vmin") if m["vmin"][0] < 0 else 0.0, "droop_at_us": us("vmin"),
            "overshoot_mv": mv("vmax") if m["vmax"][0] > 0 else 0.0, "overshoot_at_us": us("vmax"),
            "slow_droop_mv": mv("smin") if m["smin"][0] < 0 else 0.0, "slow_droop_at_us": us("smin"),
            "slow_overshoot_mv": mv("smax") if m["smax"][0] > 0 else 0.0, "slow_overshoot_at_us": us("smax"),
            "peak_inductor_current_a": round(m["ilmax"][0], 2)}


if __name__ == "__main__":
    for name, vin in VIN_CASES.items():
        print(name, tune(REG, vin))
