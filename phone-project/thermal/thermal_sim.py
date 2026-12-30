#!/usr/bin/env python3
"""Three-layer 2-D thermal model of the phone: what SoC power can be sustained?

Layers (each a grid of CELL x CELL mm cells over the 163 x 77 mm outline):
  front  display stack and cover glass       (a skin surface)
  mid    aluminium mid-frame + graphite + optional vapour chamber (the spreader)
  back   back cover with graphite film        (a skin surface)
Heat enters the mid layer under each source footprint, spreads in-plane, crosses
to the two skins and leaves by natural convection plus radiation (one lumped
coefficient). The model answers three questions:
  1. Steady state: the SoC power at which the hottest skin cell reaches the limit.
  2. Transient: how long a burst can run before the limit is reached.
  3. How much the vapour chamber and a phase-change buffer are worth.

All material values are handbook-class estimates (listed in MATERIALS). This is a
design-sizing model, not a validated CFD result; it has not been compared with a
physical phone. A sanity check against the isothermal upper bound is printed.

Usage: thermal_sim.py [--out thermal/results/thermal.json] [--plot DIR]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

CELL = 3.0e-3                     # m
LX, LY = 0.163, 0.077             # phone outline, m
NX, NY = round(LX / CELL), round(LY / CELL)
T_SKIN_LIMIT = 43.0               # deg C, prolonged-contact comfort limit used as design target
H_SURF = 11.0                     # W/m2K natural convection + linearised radiation

MATERIALS = {   # in-plane conductance sheet k*t in W/K, areal heat capacity in J/m2K
    "front": {"kt": 1.2 * 0.9e-3, "c": 2.4e6 * 1.3e-3},                      # glass + OLED stack, 1.3 mm
    "mid_frame": {"kt": 160 * 0.45e-3 + 1300 * 0.10e-3, "c": 2.4e6 * 0.55e-3},  # Al 0.45 mm + graphite 0.10 mm
    "back": {"kt": 1.1 * 0.6e-3 + 1300 * 0.07e-3, "c": 2.2e6 * 0.7e-3},      # glass 0.6 mm + graphite film
    "vc_kt": 6000 * 0.30e-3,       # vapour chamber, effective 6000 W/mK, 0.30 mm
    "g_mid_front": 250.0,          # W/m2K mid -> front skin (adhesive, air gaps, panel)
    "g_mid_back_batt": 180.0,      # W/m2K mid -> back through the battery
    "g_mid_back_pcb": 120.0,       # W/m2K mid -> back through PCB, shields and gap
    "c_battery": 2.6e6 * 5.2e-3,   # J/m2K lumped on the mid layer over the battery footprint
    "c_pcb": 1.8e6 * 2.5e-3,
}

# Footprints come from mechanical/params.py, which ties them to the board placement.
# Here they are in metres: (x0, x1, y0, y1); the top of the phone is x = 0.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mechanical"))
import params as geo  # noqa: E402


def _m(fp):
    return tuple(v * 1e-3 for v in fp)


PCB, BATTERY, VC = _m(geo.PCB), _m(geo.BATTERY), _m(geo.VC)   # 56 x 69 mm board, 88 x 65 mm cell, 114 x 53 mm chamber


def on_board(ref: str, margin_mm: float = 0.0):
    """Footprint of a part of the main board, from the board placement."""
    return _m(geo.part_box(ref, margin_mm))


SOC = on_board("U1")                       # 13 x 13 mm package, where the board places it
OTHER_SOURCES = {                           # W, spread evenly over the listed footprints
    "display": (0.9, [(0.0, LX, 0.0, LY)], "front"),
    # the five core-rail regulators (U40-U44, TI TPS6287x, round the SoC), the always-on and
    # platform PMICs and the two chargers, each with the inductors around it
    "pmic_charger": (0.35, [on_board(r, 2.0) for r in ("U40", "U41", "U42", "U43", "U44",
                                                         "U3", "U4", "U5", "U6")], "mid"),
    # modem baseband, transceiver and the three power-amplifier modules
    "modem_rf": (0.45, [on_board(r, 1.0) for r in ("U12", "U14", "U16", "U17", "U18")], "mid"),
}


def mask(fp):
    """Cells whose centre lies in a footprint, or in any of a list of footprints."""
    x = (np.arange(NX) + 0.5) * CELL
    y = (np.arange(NY) + 0.5) * CELL
    m = np.zeros((NX, NY), dtype=bool)
    for f in (fp if isinstance(fp, list) else [fp]):
        e = 1e-9                                       # a centre exactly on an edge counts at the low edge only
        m |= ((x[:, None] >= f[0] - e) & (x[:, None] < f[1] - e) & (y[None, :] >= f[2] - e) & (y[None, :] < f[3] - e))
    assert m.any(), f"footprint {fp} covers no cell"
    return m


def build(use_vc: bool, pcm_j_per_m2: float = 0.0):
    """Return (G matrix, C vector, index helper). Unknowns: T - T_ambient for 3 layers."""
    n = NX * NY
    idx = lambda layer, i, j: layer * n + i * NY + j   # noqa: E731
    kt = np.zeros((3, NX, NY))
    kt[0] = MATERIALS["front"]["kt"]
    kt[1] = MATERIALS["mid_frame"]["kt"] + (MATERIALS["vc_kt"] * mask(VC) if use_vc else 0.0)
    kt[2] = MATERIALS["back"]["kt"]
    cap = np.zeros((3, NX, NY))
    cap[0] = MATERIALS["front"]["c"]
    cap[1] = MATERIALS["mid_frame"]["c"] + MATERIALS["c_battery"] * mask(BATTERY) + MATERIALS["c_pcb"] * mask(PCB)
    cap[2] = MATERIALS["back"]["c"]
    cap *= CELL * CELL
    rows, cols, vals = [], [], []

    def couple(a, b, g):
        rows.extend([a, b, a, b]); cols.extend([a, b, b, a]); vals.extend([g, g, -g, -g])

    for layer in range(3):
        for i in range(NX):
            for j in range(NY):
                if i + 1 < NX:
                    couple(idx(layer, i, j), idx(layer, i + 1, j), 2 * kt[layer, i, j] * kt[layer, i + 1, j] / (kt[layer, i, j] + kt[layer, i + 1, j]))
                if j + 1 < NY:
                    couple(idx(layer, i, j), idx(layer, i, j + 1), 2 * kt[layer, i, j] * kt[layer, i, j + 1] / (kt[layer, i, j] + kt[layer, i, j + 1]))
    a = CELL * CELL
    g_back = np.where(mask(BATTERY), MATERIALS["g_mid_back_batt"], MATERIALS["g_mid_back_pcb"])
    for i in range(NX):
        for j in range(NY):
            couple(idx(1, i, j), idx(0, i, j), MATERIALS["g_mid_front"] * a)
            couple(idx(1, i, j), idx(2, i, j), g_back[i, j] * a)
            for layer in (0, 2):                       # skins lose heat to ambient
                rows.append(idx(layer, i, j)); cols.append(idx(layer, i, j)); vals.append(H_SURF * a)
    G = sp.csc_matrix((vals, (rows, cols)), shape=(3 * n, 3 * n))
    return G, cap.reshape(-1), idx, pcm_j_per_m2


def source_vector(soc_w: float, idx) -> np.ndarray:
    q = np.zeros(3 * NX * NY)
    layer_no = {"front": 0, "mid": 1, "back": 2}
    for w, fp, layer in [(soc_w, SOC, "mid")] + [(w, fp, l) for w, fp, l in OTHER_SOURCES.values()]:
        m = mask(fp)
        for i, j in zip(*np.nonzero(m)):
            q[idx(layer_no[layer], i, j)] += w / m.sum()
    return q


def skin_max(t: np.ndarray) -> float:
    n = NX * NY
    return float(max(t[:n].max(), t[2 * n:].max()))


def sustained_power(use_vc: bool, ambient: float) -> tuple[float, np.ndarray]:
    G, _, idx, _ = build(use_vc)
    lu = spla.splu(G)
    t0 = lu.solve(source_vector(0.0, idx))
    t1 = lu.solve(source_vector(1.0, idx))          # linear system: T = t0 + P * (t1 - t0)
    p = (T_SKIN_LIMIT - ambient - skin_max(t0)) / (skin_max(t1) - skin_max(t0))
    # the hottest cell can move as P changes; refine by bisection on the true maximum
    lo, hi = 0.0, 3 * max(p, 0.1)
    for _ in range(40):
        mid = 0.5 * (lo + hi)
        if skin_max(lu.solve(source_vector(mid, idx))) + ambient > T_SKIN_LIMIT:
            hi = mid
        else:
            lo = mid
    return lo, lu.solve(source_vector(lo, idx)) + ambient


def burst_time(use_vc: bool, ambient: float, idle_w: float, burst_w: float, pcm_j: float = 0.0,
               pcm_melt: float = 39.0, dt: float = 1.0, t_max: float = 3600.0) -> float:
    """Seconds a burst can run from idle steady state before the skin limit. A phase-change
    buffer of pcm_j joules sits on the SoC footprint in the mid layer and absorbs heat at pcm_melt."""
    G, cap, idx, _ = build(use_vc)
    t = spla.splu(G).solve(source_vector(idle_w, idx))
    A = spla.splu(sp.csc_matrix(sp.diags(cap / dt) + G))
    q = source_vector(burst_w, idx)
    soc_cells = [idx(1, i, j) for i, j in zip(*np.nonzero(mask(SOC)))]
    pcm_left = pcm_j
    time = 0.0
    while time < t_max:
        t = A.solve(q + cap / dt * t)
        if pcm_left > 0:                               # clamp the SoC cells at the melt point while PCM remains
            over = np.array([max(0.0, t[c] + ambient - pcm_melt) for c in soc_cells])
            absorb = min(pcm_left, float((over * cap[soc_cells]).sum()))
            if over.sum() > 0:
                t[soc_cells] -= over * (absorb / float((over * cap[soc_cells]).sum()))
                pcm_left -= absorb
        time += dt
        if skin_max(t) + ambient > T_SKIN_LIMIT:
            return time
    return float("inf")


def main() -> None:
    ap = argparse.ArgumentParser()
    root = Path(__file__).resolve().parent
    ap.add_argument("--out", default=str(root / "results/thermal.json"))
    ap.add_argument("--plot", default=str(root / "results"))
    args = ap.parse_args()
    area = 2 * LX * LY
    other = sum(w for w, _, _ in OTHER_SOURCES.values())
    res = {"model": "3-layer 2-D finite volume, %dx%d cells of %.0f mm" % (NX, NY, CELL * 1e3),
           "skin_limit_c": T_SKIN_LIMIT, "h_surface_w_m2k": H_SURF, "other_sources_w": other, "cases": {}}
    print(f"grid {NX}x{NY}, surface area {area * 1e4:.0f} cm2, other heat sources {other:.2f} W")
    fields = {}
    for ambient in (25.0, 35.0):
        bound = H_SURF * area * (T_SKIN_LIMIT - ambient)
        for use_vc in (False, True):
            p, field = sustained_power(use_vc, ambient)
            key = f"ambient{ambient:.0f}_{'vc' if use_vc else 'graphite_only'}"
            n = NX * NY
            res["cases"][key] = {"sustained_soc_w": round(p, 2), "total_phone_w": round(p + other, 2),
                                 "isothermal_upper_bound_total_w": round(bound, 2),
                                 "mean_skin_c": round(float(np.concatenate([field[:n], field[2 * n:]]).mean()), 1),
                                 "soc_spreader_c": round(float(field[n:2 * n].max()), 1)}
            fields[key] = field
            print(f"{key:28s} sustained SoC {p:5.2f} W (phone total {p + other:5.2f} W; isothermal bound {bound:5.2f} W); "
                  f"mean skin {res['cases'][key]['mean_skin_c']} C, spreader under SoC {res['cases'][key]['soc_spreader_c']} C")
    res["bursts_25c"] = {}
    for use_vc in (False, True):
        for burst in (6.0, 8.0):
            for pcm in (0.0, 600.0):
                s = burst_time(use_vc, 25.0, 0.4, burst, pcm)
                key = f"{'vc' if use_vc else 'graphite_only'}_burst{burst:.0f}w_pcm{pcm:.0f}j"
                res["bursts_25c"][key] = None if s == float("inf") else round(s)
                print(f"burst {burst:.0f} W from idle, {'VC' if use_vc else 'graphite only'}, PCM {pcm:4.0f} J: "
                      f"{'never reaches limit' if s == float('inf') else f'{s:.0f} s to skin limit'}")
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(res, indent=2))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        n = NX * NY
        fig, axes = plt.subplots(2, 2, figsize=(11, 6.2), constrained_layout=True)
        for row, key in enumerate(("ambient25_graphite_only", "ambient25_vc")):
            for col, (name, sl) in enumerate((("front skin", slice(0, n)), ("back skin", slice(2 * n, 3 * n)))):
                im = axes[row, col].imshow(fields[key][sl].reshape(NX, NY).T, origin="lower", cmap="inferno", vmin=30, vmax=43,
                                           extent=(0, LX * 1e3, 0, LY * 1e3))
                axes[row, col].set_title(f"{name}, {'vapour chamber' if 'vc' in key else 'graphite only'}, "
                                         f"SoC {res['cases'][key]['sustained_soc_w']} W sustained", fontsize=9)
                axes[row, col].set_xlabel("mm from top of phone"); axes[row, col].set_ylabel("mm")
        fig.colorbar(im, ax=axes, label="°C at 25 °C ambient, hottest cell at the 43 °C limit")
        fig.savefig(Path(args.plot) / "skin_temperature.png", dpi=130)
        print("wrote", Path(args.plot) / "skin_temperature.png")
    except Exception as e:  # plotting is optional
        print("plot skipped:", e)
    print("wrote", args.out)


if __name__ == "__main__":
    main()
