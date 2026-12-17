#!/usr/bin/env python3
"""External components of the five core-rail regulators, by the design procedure of the part's datasheet.

The core rails (VDD_BIG, VDD_GPU, VDD_LIT, VDD_SOC, VDD_AI) each take one TI TPS6287x: a 2.7-6 V input,
6/9/12/15 A, I2C-programmable buck in one 2.55 x 3.55 mm package and pin-out for all four ratings. This
module holds what the datasheet (TI SLVSGC5E, "TPS62870, TPS62871, TPS62872, TPS62873", revised October
2025) gives for the part and works through its section 9.2.2 for each rail:

    eq. 7   inductor ripple current
    eq. 13  compensation resistor RZ for the allowed transient deviation
    eq. 15  least output capacitance for the loop to stay in regulation (crossover <= fsw / 4)
    eq. 17  least output capacitance when the loop saturates and the inductor current slews
    eq. 19  inner-loop bandwidth at the greatest output capacitance
    eq. 22 / 24  compensation capacitor CC

It first reproduces the datasheet's own worked example (its equations 8, 14, 16, 18, 20 and 23) and stops
if any figure differs, so a mistake in transcribing an equation cannot pass silently.

The board generator (motherboard/gen/design.py) takes its regulator parts, strap resistors,
compensation values and capacitor counts from RAILS and design() here, and power/pdn/vrm_loop.py takes
its loop from the same values, so the board, the loop model and this calculation cannot drift apart.

What is from the datasheet and what is not:
  DATASHEET   transconductance, timing constant and their tolerances, current limits, on-resistances,
              the VSEL/FSEL strap table, the inductor and capacitor limits, the equations.
  ESTIMATE    each rail's load step and peak current. No power analysis of the S1 exists (no RTL-level
              activity, no netlist); the figures divide the 8 W burst case of thermal/README.md between
              the domains. The VDD_BIG step is the 5 A of power/pdn/pdn_sim.py.
  ASSUMPTION  capacitor derating (K_MIN, K_MAX): no capacitor part numbers are chosen, so no vendor
              bias curve is used. The inductor's tolerance is read from its part-number code.
Nothing here is a measurement, and no board or regulator exists.

Writes power/results/tps6287x_design.json.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# ----------------------------------------------------------------------------- the part (DATASHEET)
DEVICE = dict(
    datasheet="TI SLVSGC5E, TPS62870/TPS62871/TPS62872/TPS62873, January 2023, revised October 2025",
    package="RXS0016A VQFN-FCRLF, 2.55 x 3.55 x 1.0 mm, 16 pins and a thermal pad",
    vin_range=(2.7, 6.0),
    gm=1.5e-3,                 # error-amplifier transconductance, S (Table 9-1)
    tau=12.5e-6,               # emulated-current time constant, s (electrical characteristics)
    tol_tau=0.30,              # Table 9-1
    tol_fsw=0.10,              # Table 9-1 (equation 16 uses 10 %)
    tol_dc=0.01,               # output accuracy
    k_bw=4,                    # least ratio of switching frequency to loop bandwidth
    rds_hs=(7e-3, 16e-3),      # high-side FET, typical and maximum, ohm
    rds_ls=(4.1e-3, 9.4e-3),   # low-side FET
    rated_a={"TPS62870": 6, "TPS62871": 9, "TPS62872": 12, "TPS62873": 15},
    ilim_hs={"TPS62870": (9, 12, 14), "TPS62871": (12, 16, 18),          # high-side current limit, DC: min, typ, max, A
             "TPS62872": (15, 20, 22), "TPS62873": (18, 24, 26)},
    ilim_ls_negative=(7.5, 12),
    l_range=(55e-9, 330e-9),   # for fsw >= 2.25 MHz and Vout <= 1.675 V
    cin_min_per_pin=5e-6,      # effective, each of the two VIN pins
    cout_min=40e-6,            # effective
    en_series_min=15e3,        # EN needs at least 15 kohm in series
    strap_tolerance=0.02,      # VSEL and FSEL resistors
    # FSEL strap -> switching frequency
    fsel={"short to GND": 1.5e6, "6.2k to GND": 2.25e6, "47k to VIN": 2.5e6, "short to VIN": 3.0e6},
    # VSEL strap of the TPS6287xZ0 -> (start-up voltage, I2C address): four addresses on a bus at most
    vsel_z0={"6.2k to GND": (0.800, 0x40), "short to GND": (0.750, 0x41), "short to VIN": (0.875, 0x42),
             "47k to VIN": (0.800, 0x43)},
    vout_ranges=[(0.4, 0.71875, 1.25e-3), (0.4, 1.0375, 2.5e-3), (0.4, 1.675, 5e-3), (0.8, 3.35, 10e-3)],
    linux=dict(driver="drivers/regulator/tps6287x-regulator.c",
               binding="Documentation/devicetree/bindings/regulator/ti,tps62870.yaml"),
)

# The one inductor of the datasheet's Table 9-2 that is low enough for a phone board (1.2 mm; the others are
# 2.1-3.2 mm). DATASHEET for the row; the +/-30 % is read from the "N" of the part number (ASSUMPTION).
INDUCTOR = dict(part="Coilcraft XEL4012-920NE", l=92e-9, tol=0.30, dcr=5.2e-3, isat=24.0, size_mm=(4.0, 4.0, 1.2))

# ----------------------------------------------------------------------------- this board
FSEL = "6.2k to GND"                       # 2.25 MHz: the frequency of all the datasheet's application curves
VIN = dict(min=3.4, nom=3.8, max=4.5)      # VPH_PWR: empty cell, nominal, full cell on the charger (architecture: 4.48 V cell)
VOUT = 0.75                                # as power/pdn/pdn_sim.py; DVFS moves it by I2C between about 0.55 and 0.95 V
TOL_VOUT = 0.03                            # +/-3 % at the die, the budget pdn_sim.py uses
# Capacitance left of a ceramic capacitor's nominal value. ASSUMPTION, to be replaced by the vendor's curves once
# part numbers are chosen: least = -20 % tolerance, -10 % for 0.75 V bias and temperature on a 4 V part, -15 %
# small-signal and ageing; most = +20 % tolerance. Their ratio, 2, is what the datasheet calls typical.
K_MIN, K_MAX = 0.60, 1.20
C22, C4U7, C1U, CPKG = 22e-6, 4.7e-6, 1e-6, 0.47e-6

# name: regulator, load step and peak (ESTIMATES), I2C bus and VSEL strap, and the rail's capacitors:
# n22 at the SoC's edge on the regulator's side of the board, n4u7 and n1u under and round the SoC on the back,
# npkg on the package (0.47 uF land-side capacitors, pdn_sim.py revision B; not on the board's part list).
RAILS = {
    "VDD_BIG": dict(part="TPS62872", step_a=5.0, peak_a=7.0, bus="A", vsel="short to GND", side="north",
                    n22=10, n4u7=16, n1u=36, npkg=20, load="2 Kunminghu cores"),
    "VDD_GPU": dict(part="TPS62872", step_a=4.0, peak_a=7.0, bus="A", vsel="6.2k to GND", side="east",
                    n22=9, n4u7=10, n1u=12, npkg=12, load="GPU"),
    "VDD_LIT": dict(part="TPS62871", step_a=3.0, peak_a=4.0, bus="A", vsel="47k to VIN", side="west",
                    n22=7, n4u7=8, n1u=12, npkg=12, load="6 Nanhu cores"),
    "VDD_SOC": dict(part="TPS62870", step_a=2.0, peak_a=3.0, bus="B", vsel="short to GND", side="south",
                    n22=5, n4u7=6, n1u=10, npkg=8, load="interconnect, memory controllers, ISP, codec, display"),
    "VDD_AI": dict(part="TPS62870", step_a=1.0, peak_a=2.0, bus="B", vsel="6.2k to GND", side="west",
                   n22=3, n4u7=4, n1u=8, npkg=8, load="Lamina and the weight path"),
}

E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1]
E12 = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2]


def round_up(x: float, series: list[float]) -> float:
    """The next value of the series at or above x (the datasheet's example rounds both RZ and CC up)."""
    if x <= 0:
        return 0.0
    e = math.floor(math.log10(x))
    for d in (e, e + 1):
        for m in series:
            v = m * 10.0 ** d
            if v >= x * (1 - 1e-9):
                return v
    raise ValueError(x)


def ripple(vin: float, vout: float, l: float, fsw: float, phases: int = 1) -> float:
    return vout / vin * (vin - vout) / (phases * l * fsw)                                           # eq. 7


def rz_ideal(d_i: float, il_pp: float, l: float, d_v: float, tol_l: float, dev: dict = DEVICE, phases: int = 1) -> float:
    k = math.pi * (d_i + il_pp / 2) * (l / phases) / (4 * dev["tau"] * d_v) - 1
    return k / dev["gm"] * (1 + math.hypot(tol_l, dev["tol_tau"]))                                 # eq. 13


def cout_min_reg(rz: float, l: float, fsw: float, tol_l: float, dev: dict = DEVICE, phases: int = 1) -> float:
    c = dev["tau"] * (1 + dev["gm"] * rz) / (2 * math.pi * (l / phases) * fsw / dev["k_bw"])
    return c * (1 + math.sqrt(dev["tol_tau"] ** 2 + tol_l ** 2 + dev["tol_fsw"] ** 2))             # eq. 15


def cout_min_sat(d_i: float, il_pp: float, l: float, vout: float, d_v: float, tt: float, tol_l: float, phases: int = 1) -> float:
    q = (l / phases) * (d_i + il_pp / 2) ** 2 / (2 * vout) - d_i * tt / 2
    return q / d_v * (1 + tol_l)                                                                   # eq. 17


def bw_inner(l: float, cout_max: float, dev: dict = DEVICE, phases: int = 1) -> float:
    return dev["tau"] / (2 * math.pi * (l / phases) * cout_max)                                    # eq. 19


def cc_ideal(bw: float, rz: float, dev: dict = DEVICE) -> float:
    g = dev["gm"] * rz
    return 2 / (math.pi * bw * dev["gm"] * rz ** 2) if g > 1 else 2 * dev["gm"] / (math.pi * bw)   # eq. 22, eq. 24


def loop_gains(rz: float, cc: float, l: float, dev: dict = DEVICE) -> tuple[float, float]:
    """The averaged loop the datasheet's equations describe: the comparator sets the emulated inductor current
    I_L * L / tau equal to the error fed straight in (the "direct feedback loop") plus the error amplifier's
    output gm * (RZ + 1 / (s CC)) * e. So the current command is kp * (e + wz * integral(e)) with the two values
    returned: kp in A/V and wz in rad/s. With a capacitive load C this crosses unity at kp / (2 pi C): equation
    19 with RZ = 0, and equation 15 is that crossover held to fsw / 4."""
    kp = dev["tau"] / l * (1 + dev["gm"] * rz)
    wz = dev["gm"] / cc / (1 + dev["gm"] * rz)
    return kp, wz


def example_check() -> dict:
    """The worked example of the datasheet's section 9.2: its printed results must come out."""
    vin, vout, d_i, tt, fsw, l, tol_l = 3.3, 0.75, 7.5, 1e-6, 2.25e6, 110e-9, 0.20
    d_v = vout * (0.033 - DEVICE["tol_dc"])
    il = ripple(vin, vout, l, fsw)
    rz = rz_ideal(d_i, il, l, d_v, tol_l)
    rz_std = round_up(rz, E24)
    c_reg = cout_min_reg(rz_std, l, fsw, tol_l)
    c_sat = cout_min_sat(d_i, il, l, vout, d_v, tt, tol_l)
    bw = bw_inner(l, 406e-6)
    cc = cc_ideal(45e3, rz_std)                       # the datasheet rounds the bandwidth to 45 kHz before equation 23
    got = {"delta_v_mv": d_v * 1e3, "il_pp_a": il, "rz_ohm": rz, "rz_e24_ohm": rz_std, "cout_min_reg_uf": c_reg * 1e6,
           "cout_min_sat_uf": c_sat * 1e6, "bw_inner_khz": bw / 1e3, "cc_nf": cc * 1e9, "cc_e12_nf": round_up(cc, E12) * 1e9}
    want = {"delta_v_mv": (17.25, 0.005), "il_pp_a": (2.342, 0.0005), "rz_ohm": (2244, 0.5), "rz_e24_ohm": (2400, 0.01),
            "cout_min_reg_uf": (203.2, 0.05), "cout_min_sat_uf": (122.7, 0.05), "bw_inner_khz": (45, 0.5),
            "cc_nf": (1.638, 0.001), "cc_e12_nf": (1.8, 1e-6)}       # 1.6374 with pi; the printed 1.638 is with 3.14
    bad = {k: (got[k], w) for k, (w, tol) in want.items() if abs(got[k] - w) > tol}
    if bad:
        raise SystemExit(f"datasheet example not reproduced: {bad}")
    return {k: {"datasheet": want[k][0], "computed": round(got[k], 4)} for k in want}


def capacitance(r: dict) -> float:
    return r["n22"] * C22 + r["n4u7"] * C4U7 + r["n1u"] * C1U + r["npkg"] * CPKG


def design(name: str) -> dict:
    r = RAILS[name]
    l, tol_l, fsw = INDUCTOR["l"], INDUCTOR["tol"], DEVICE["fsel"][FSEL]
    d_v = VOUT * (TOL_VOUT - DEVICE["tol_dc"])
    il = ripple(VIN["max"], VOUT, l, fsw)                    # greatest ripple: full input voltage
    rz = round_up(rz_ideal(r["step_a"], il, l, d_v, tol_l), E24)
    c_nom = capacitance(r)
    c_lo, c_hi = c_nom * K_MIN, c_nom * K_MAX
    c_reg = cout_min_reg(rz, l, fsw, tol_l)
    c_sat0 = cout_min_sat(r["step_a"], il, l, VOUT, d_v, 0.0, tol_l)
    # the release time at which the capacitance fitted is just enough when the loop saturates
    q = l * (r["step_a"] + il / 2) ** 2 / (2 * VOUT)
    tt_need = max(0.0, 2 * (q - c_lo * d_v / (1 + tol_l)) / r["step_a"])
    bw = bw_inner(l, c_hi)
    cc = round_up(cc_ideal(bw, rz), E12)
    kp, wz = loop_gains(rz, cc, l)
    ilim = DEVICE["ilim_hs"][r["part"]]
    i_pk = r["peak_a"] + il / 2
    duty = VOUT / VIN["nom"]
    r_on = duty * DEVICE["rds_hs"][0] + (1 - duty) * DEVICE["rds_ls"][0] + INDUCTOR["dcr"]
    v0, addr = DEVICE["vsel_z0"][r["vsel"]]
    out = {
        "part": r["part"] + "Z0", "rated_a": DEVICE["rated_a"][r["part"]], "load": r["load"], "side_of_soc": r["side"],
        "i2c_bus": r["bus"], "i2c_address": f"0x{addr:02x}", "vsel_strap": r["vsel"], "startup_v": v0, "fsel_strap": FSEL,
        "fsw_mhz": fsw / 1e6, "load_step_a_estimate": r["step_a"], "peak_load_a_estimate": r["peak_a"],
        "delta_v_mv": round(d_v * 1e3, 2), "ripple_a_at_vin_max": round(il, 3),
        "rz_ohm": rz, "cc_nf": round(cc * 1e9, 3), "cc2_pf": 10,
        "capacitors": {"22uF": r["n22"], "4.7uF": r["n4u7"], "1uF": r["n1u"], "0.47uF on the package": r["npkg"]},
        "cout_nominal_uf": round(c_nom * 1e6, 1), "cout_least_uf": round(c_lo * 1e6, 1), "cout_most_uf": round(c_hi * 1e6, 1),
        "cout_min_in_regulation_uf": round(c_reg * 1e6, 1),
        "cout_min_saturated_instant_step_uf": round(c_sat0 * 1e6, 1),
        "step_time_for_saturated_case_us": round(tt_need * 1e6, 3),
        "bw_inner_khz_at_most_c": round(bw / 1e3, 1),
        "loop": {"kp_a_per_v": round(kp, 1), "zero_khz": round(wz / 2 / math.pi / 1e3, 2),
                 "crossover_khz_at_least_c": round(kp / (2 * math.pi * c_lo) / 1e3, 1),
                 "crossover_khz_at_most_c": round(kp / (2 * math.pi * c_hi) / 1e3, 1),
                 "crossover_limit_khz": round(fsw / DEVICE["k_bw"] / 1e3, 1)},
        "peak_inductor_current_a": round(i_pk, 2), "current_limit_a_min_typ_max": list(ilim),
        "inductor_isat_a": INDUCTOR["isat"],
        "conduction_loss_w_at_peak_load": round(r["peak_a"] ** 2 * r_on, 3),
        "checks": {
            "in regulation: least capacitance >= equation 15": c_lo >= c_reg,
            "datasheet minimum of 40 uF effective": c_lo >= DEVICE["cout_min"],
            "inductance within the part's range": DEVICE["l_range"][0] <= l * (1 - tol_l) and l * (1 + tol_l) <= DEVICE["l_range"][1],
            "peak inductor current below the least current limit": i_pk < ilim[0],
            "greatest current limit below the inductor's saturation current": ilim[2] <= INDUCTOR["isat"],
            "peak load within the rating": r["peak_a"] <= DEVICE["rated_a"][r["part"]],
            "input voltage within the part's range": DEVICE["vin_range"][0] <= VIN["min"] and VIN["max"] <= DEVICE["vin_range"][1],
        },
        # reported, not a pass/fail: an instant release of the whole step is the datasheet's saturated case with tt = 0
        "saturated_case_met_for_an_instant_step": c_lo >= c_sat0,
    }
    return out


def buses() -> dict:
    """No two regulators on a bus may share an address, and a bus holds four at most."""
    seen: dict = {}
    for name, r in RAILS.items():
        key = (r["bus"], DEVICE["vsel_z0"][r["vsel"]][1])
        if key in seen:
            raise SystemExit(f"{name} and {seen[key]} share I2C bus {key[0]} address 0x{key[1]:02x}")
        seen[key] = name
    return {b: {f"0x{a:02x}": n for (bb, a), n in sorted(seen.items()) if bb == b} for b in sorted({r["bus"] for r in RAILS.values()})}


def main() -> None:
    ex = example_check()
    print("datasheet example reproduced:", ", ".join(f"{k} {v['computed']:g}" for k, v in ex.items()))
    res = {"note": "Component values by the procedure of the part's datasheet. Load steps and peak currents are estimates "
                   "and capacitor derating is an assumption (see the module's docstring). Not a measurement.",
           "datasheet": DEVICE["datasheet"], "inductor": INDUCTOR, "vin": VIN, "vout": VOUT, "tol_vout": TOL_VOUT,
           "capacitor_derating_assumed": {"least": K_MIN, "most": K_MAX},
           "datasheet_example_check": ex, "i2c": buses(), "rails": {}}
    ok = True
    print(f"{'rail':8} {'part':10} {'step':>5} {'RZ':>7} {'CC':>7} {'Cnom':>6} {'Cleast':>6} {'need':>6} {'sat0':>6} {'tt':>6} {'fc(kHz)':>11} {'Ipk':>5}")
    for name in RAILS:
        d = design(name)
        res["rails"][name] = d
        fails = [k for k, v in d["checks"].items() if not v]
        ok &= not fails
        lp = d["loop"]
        print(f"{name:8} {d['part']:10} {d['load_step_a_estimate']:4.0f}A {d['rz_ohm']:6.0f}R {d['cc_nf']:5.1f}nF {d['cout_nominal_uf']:6.1f} "
              f"{d['cout_least_uf']:6.1f} {d['cout_min_in_regulation_uf']:6.1f} {d['cout_min_saturated_instant_step_uf']:6.1f} "
              f"{d['step_time_for_saturated_case_us']:5.2f}u {lp['crossover_khz_at_most_c']:5.0f}-{lp['crossover_khz_at_least_c']:<5.0f} "
              f"{d['peak_inductor_current_a']:5.2f}" + ("   FAIL: " + "; ".join(fails) if fails else ""))
    res["all_checks_pass"] = ok
    (HERE.parent / "results" / "tps6287x_design.json").write_text(json.dumps(res, indent=1) + "\n")
    print("capacitances in uF; 'need' is equation 15, 'sat0' equation 17 for an instant step, 'tt' the step time at which the")
    print("saturated case is met with the capacitance fitted")
    print("ALL CHECKS PASS" if ok else "CHECKS FAILED", "-> power/results/tps6287x_design.json")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
