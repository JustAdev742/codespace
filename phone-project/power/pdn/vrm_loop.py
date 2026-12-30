#!/usr/bin/env python3
"""Averaged model of a core-rail regulator, closed loop, for the droop studies (ngspice).

power/pdn/pdn_sim.py stands the regulator in as an ideal source behind a resistance and an
inductance: right above a few MHz, where the capacitors carry the load, and wrong below, where a
real buck can only raise its inductor current at (Vin - Vout)/L and its control loop takes about
a microsecond to respond. This module replaces that source with the regulator the board carries:
one TI TPS6287x per core rail with a 92 nH inductor (power/pdn/tps6287x_design.py, which follows
the datasheet's design procedure and is the one place the values are kept).

    remote sense at the die -> error -> current command  kp * (e + wz * integral(e)), clamped to
    the part's current limits -> the modulator makes the inductor current follow it -> switch node
    clamped to [0, Vin] -> the inductor into the board node of the pdn_sim network.

FROM THE DATASHEET (SLVSGC5E): gm, the emulated-current time constant tau and their tolerance, the
switching frequency, the current limits, the FET resistances, and RZ and CC from its equations; so
kp = tau / L * (1 + gm RZ) and wz = gm / CC / (1 + gm RZ) are not tuned here.

ASSUMED, because the datasheet gives no small-signal model of the modulator: how fast the inductor
current follows the command. The part switches with an on-time set by Vout / (Vin fsw) (its equation
1), and a constant-on-time current loop has its modulator poles near 1 / (2 tON), 5.7 MHz here (Li
and Lee, IEEE Trans. Power Electronics 25(5), 2010). MODULATOR["fast"] is below that on purpose: a
current-loop bandwidth of fsw / 2 and a lag of one on-time. MODULATOR["slow"] (fsw / 4 and half a
switching period) is run beside it to show how much of each result rests on the assumption.

Averaged means no switching ripple: the model is for the envelope of the transient, which is what
sets the guard band. It is a model of a part's datasheet, not a measurement of the part.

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
import tps6287x_design as ti  # noqa: E402

RAIL = "VDD_BIG"                 # the rail pdn_sim.py models (5 A step, 0.75 V)
REVISION = "C"                   # its network in pdn_sim.py: the capacitors the board carries
VIN_CASES = {"nominal battery, 3.8 V": ti.VIN["nom"], "low battery, 3.4 V": ti.VIN["min"]}
MODULATOR = {"fast": dict(f_current_of_fsw=1 / 2, lag="one on-time"),          # Vout / (Vin fsw): 88 ns at 3.8 V in
             "slow": dict(f_current_of_fsw=1 / 4, lag="half a switching period")}
# Tolerance corners. Capacitors: tps6287x_design.K_MIN of nominal (the least a ceramic part keeps; an assumption
# there) for both "least" corners. Loop gain kp = tau / L: weakest with tau low and L high, strongest the other way.
CORNERS = {
    "nominal": dict(k_cap=1.0, k_l=1.0, k_tau=1.0),
    "least capacitance, weakest loop": dict(k_cap=ti.K_MIN, k_l=1 + ti.INDUCTOR["tol"], k_tau=1 - ti.DEVICE["tol_tau"]),
    "least capacitance, strongest loop": dict(k_cap=ti.K_MIN, k_l=1 - ti.INDUCTOR["tol"], k_tau=1 + ti.DEVICE["tol_tau"]),
}


def regulator(rail: str = RAIL, corner: str = "nominal", modulator: str = "fast", vin: float | None = None) -> dict:
    """Every value the netlist needs for one rail's regulator, at one tolerance corner."""
    vin = vin or ti.VIN["nom"]
    r, des, c, dev = ti.RAILS[rail], ti.design(rail), CORNERS[corner], ti.DEVICE
    fsw = dev["fsel"][ti.FSEL]
    duty = ti.VOUT / vin
    l = ti.INDUCTOR["l"] * c["k_l"]
    rz, cc = des["rz_ohm"], des["cc_nf"] * 1e-9
    kp, wz = ti.loop_gains(rz, cc, l, dict(dev, tau=dev["tau"] * c["k_tau"]))
    m = MODULATOR[modulator]
    t_mod = duty / fsw if m["lag"] == "one on-time" else 0.5 / fsw
    return dict(
        part=r["part"], rail=rail, corner=corner, modulator=modulator, k_cap=c["k_cap"],
        l=l,                                                          # datasheet Table 9-2 part, with its tolerance
        r_series=ti.INDUCTOR["dcr"] + duty * dev["rds_hs"][0] + (1 - duty) * dev["rds_ls"][0],   # DCR + mean FET, typical
        fsw=fsw, d_max=1.0,                                           # equation 17 slews the inductor at (Vin - Vout) / L
        i_max=dev["ilim_hs"][r["part"]][0], i_min=-dev["ilim_ls_negative"][0],   # least current limits, A
        rz=rz, cc=cc, kp=kp, wz=wz,
        f_sense=1 / (2 * math.pi * rz * des["cc2_pf"] * 1e-12) if rz else 10e6,   # RZ with CC2; 10 MHz when RZ = 0
        f_current=m["f_current_of_fsw"] * fsw, t_mod=t_mod,           # ASSUMED (module docstring)
    )


def network_lines(rev: dict, k_cap: float = 1.0) -> list[str]:
    """The pdn_sim network without its regulator, load or control block (node 'board' is the
    regulator output, 'die' the load). k_cap scales the ceramic capacitors, on the board and on the
    package; the die's capacitance stays."""
    rev = dict(rev, board=[(n, c * k_cap, esr, esl, lab) for n, c, esr, esl, lab in rev["board"]],
               pkg=[(n, c * k_cap, esr, esl, lab) for n, c, esr, esl, lab in rev["pkg"]])
    keep = []
    for line in pdn_sim.netlist(rev).splitlines():
        if line.startswith(".control"):
            break
        if line.startswith(("Vreg", "Rvrm", "Lvrm", "Iload", "*")) or not line.strip():
            continue
        keep.append(line)
    return keep


def regulator_lines(p: dict, vin: float, ac: bool = False) -> list[str]:
    ri = 2 * math.pi * p["f_current"] * p["l"]             # gain that makes the inductor current follow the command, ohm
    vnom = pdn_sim.RAIL_V
    return [
        f"Vinj nfb die DC 0 AC {1 if ac else 0}",           # loop-gain injection point
        "Bes nes 0 V = -v(nfb)",                              # error: target - sensed
        "Res nes nef 1",
        f"Ces nef 0 {1 / (2 * math.pi * p['f_sense']):.6e}",
        "Bint 0 nint I = v(nef)",                             # integral of the error
        "Cint nint 0 1", "Rint nint 0 1e9",
        f"Bic nic 0 V = max(min({p['kp']:.6e}*(v(nef) + {p['wz']:.6e}*v(nint)), {p['i_max']}), {p['i_min']})",
        # switch-node command as a deviation from Vnom, so that "no load" sits mid-range and not
        # on a clamp (a start on a clamp stalls the DC solve)
        f"Bcmd ncmd 0 V = v(board) + {ri:.6e}*(v(nic) - i(Vil))",
        "Rmd ncmd nmd 1",
        f"Cmd nmd 0 {p['t_mod']:.6e}",
        f"Bsw nsw 0 V = max(min(v(nmd), {p['d_max'] * vin - vnom:.6f}), {-vnom})",
        f"Lph nsw nl {p['l']:.6e}",
        f"Rph nl nil {p['r_series']:.6e}",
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


def loop_gain(p: dict, vin: float, rev: dict | None = None):
    rev = rev or pdn_sim.REVISIONS[REVISION]
    body = network_lines(rev, p["k_cap"]) + regulator_lines(p, vin, ac=True) + [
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


def margins(p: dict, vin: float, rev: dict | None = None) -> dict:
    """Where the loop the datasheet values give crosses unity on this network, and its margins."""
    f, t = loop_gain(p, vin, rev)
    fc, pm = crossover(f, t)
    ph = np.unwrap(np.angle(t))
    below = np.nonzero(np.degrees(ph) <= -180.0)[0]
    gm = round(-20 * math.log10(abs(t[below[0]])), 1) if len(below) else None
    return {"kp_a_per_v": round(p["kp"], 1), "integrator_zero_khz": round(p["wz"] / (2 * math.pi) / 1e3, 2),
            "crossover_khz": round(fc / 1e3, 1), "phase_margin_deg": round(pm, 1), "gain_margin_db": gm,
            "dc_gain_db": round(20 * math.log10(abs(t[0])), 1)}


MEAS = re.compile(r"^(\w+)\s*=\s*([-+0-9.eE]+)(?:\s+at=\s*([-+0-9.eE]+))?", re.M)


def transient(p: dict, vin: float, pwl: list[tuple[float, float]], t_stop: float,
              t_split: float, max_step: float = 0.2e-9, wave: Path | None = None,
              rev: dict | None = None) -> dict:
    """Run a load profile and measure the die voltage: the deepest dip and highest rise over the
    whole run (mV, and when, in us), and the same after t_split, once the fast package and die
    ringing has died away, which leaves what the regulator and bulk capacitors do."""
    rev = rev or pdn_sim.REVISIONS[REVISION]
    pts = " ".join(f"{t:.6e} {i:.4f}" for t, i in pwl)
    ctl = [".control", f"tran 0.01n {t_stop:.6e} 0 {max_step:.3e}",
           "meas tran vmin MIN v(die)", "meas tran vmax MAX v(die)",
           f"meas tran smin MIN v(die) from={t_split:.6e} to={t_stop:.6e}",
           f"meas tran smax MAX v(die) from={t_split:.6e} to={t_stop:.6e}",
           "meas tran ilmax MAX i(Vil)"]
    if wave is not None:
        ctl.append("wrdata wave.txt v(die) i(Vil)")
    body = network_lines(rev, p["k_cap"]) + regulator_lines(p, vin) + [f"Iload die 0 PWL({pts})"] + ctl + ["quit", ".endc", ".end"]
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
    vin = ti.VIN["nom"]
    for mod in MODULATOR:
        for corner in CORNERS:
            print(f"{RAIL}, modulator {mod}, {corner}:", margins(regulator(RAIL, corner, mod, vin), vin))
