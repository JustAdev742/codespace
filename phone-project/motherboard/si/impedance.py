#!/usr/bin/env python3
"""Characteristic impedance of the main board's transmission lines from a 2-D field solution.

A finite-difference solution of Laplace's equation on the trace cross-section gives the
capacitance per unit length with and without the dielectric; Z0 = 1 / (c * sqrt(C * C_air)).
The solver is first checked against the exact result for a zero-thickness centred stripline
(Cohn, 1954), then applied to the 10-layer stack-up in motherboard/gen/design.py.

Limits: quasi-static (no dispersion, no loss, no roughness), rectangular traces, ideal planes.
Good for choosing geometries; not a substitute for the fabricator's stack-up solver.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import spsolve
from scipy.special import ellipk

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gen"))
import design as d  # noqa: E402

C0 = 299_792_458.0
EPS0 = 8.8541878128e-12


def solve(width, height, h, eps_cells, conductors, top_ground=True):
    """conductors: list of (x0, x1, y0, y1, volts) in metres. Bottom edge is ground; top edge too if top_ground.
    Returns the charge per unit length on each conductor (C/m)."""
    nx, ny = int(round(width / h)) + 1, int(round(height / h)) + 1
    eps = eps_cells(nx - 1, ny - 1, h)                                   # (ny-1, nx-1) relative permittivity per cell
    fixed = np.full((ny, nx), np.nan)
    fixed[0, :] = 0.0
    if top_ground:
        fixed[-1, :] = 0.0
    owner = np.full((ny, nx), -1)
    for k, (x0, x1, y0, y1, v) in enumerate(conductors):
        i0, i1, j0, j1 = (int(round(a / h)) for a in (x0, x1, y0, y1))
        fixed[j0:j1 + 1, i0:i1 + 1] = v
        owner[j0:j1 + 1, i0:i1 + 1] = k
    pad = np.pad(eps, 1, mode="edge")                                    # cells around node (j, i): pad[j:j+2, i:i+2]
    we = (pad[1:, 1:] + pad[:-1, 1:]) / 2                                # link weights to the east, west, north, south nodes
    ww = (pad[1:, :-1] + pad[:-1, :-1]) / 2
    wn = (pad[1:, 1:] + pad[1:, :-1]) / 2
    ws = (pad[:-1, 1:] + pad[:-1, :-1]) / 2
    idx = -np.ones((ny, nx), dtype=int)
    free = np.isnan(fixed)
    idx[free] = np.arange(free.sum())
    a = lil_matrix((free.sum(), free.sum()))
    b = np.zeros(free.sum())
    for j, i in zip(*np.nonzero(free)):
        r, tot = idx[j, i], 0.0
        for dj, di, w in ((0, 1, we[j, i]), (0, -1, ww[j, i]), (1, 0, wn[j, i]), (-1, 0, ws[j, i])):
            jj, ii = j + dj, i + di
            if not (0 <= jj < ny and 0 <= ii < nx):
                continue                                                 # open side wall: zero normal field
            tot += w
            if free[jj, ii]:
                a[r, idx[jj, ii]] = -w
            else:
                b[r] += w * fixed[jj, ii]
        a[r, r] = tot
    phi = fixed.copy()
    phi[free] = spsolve(a.tocsr(), b)
    q = np.zeros(len(conductors))
    for j, i in zip(*np.nonzero(owner >= 0)):
        for dj, di, w in ((0, 1, we[j, i]), (0, -1, ww[j, i]), (1, 0, wn[j, i]), (-1, 0, ws[j, i])):
            jj, ii = j + dj, i + di
            if 0 <= jj < ny and 0 <= ii < nx:
                q[owner[j, i]] += w * (phi[j, i] - phi[jj, ii])
    return q * EPS0


def line(w, t, below, above, er, s=None, h=None, mask=None, what="z"):
    """Z0 (single trace) or differential impedance (pair with gap s), or with what="eps_eff" the effective relative
    permittivity C / C_air, which sets the propagation delay. Dimensions in mm.
    `above` None means an outer-layer trace: solder mask (thickness, er) then air up to a far ground lid."""
    h = h or min(w, t if t > 0 else w, below) / 4
    mm = 1e-3
    lid = above if above is not None else 1.0                             # shield can about 1 mm above the board
    height = below + t + lid
    span = (w if s is None else 2 * w + s) + 8 * max(below, min(lid, 0.3))
    x0 = (span - (w if s is None else 2 * w + s)) / 2

    def eps_cells(nxc, nyc, hh):
        e = np.full((nyc, nxc), er if above is not None else 1.0)
        if above is None:
            e[: int(round(below * mm / hh)), :] = er
            if mask:
                j0, j1 = int(round(below * mm / hh)), int(round((below + t + mask[0]) * mm / hh))
                e[j0:j1, :] = mask[1]
        return e

    def run(with_dielectric):
        ec = eps_cells if with_dielectric else (lambda nxc, nyc, hh: np.ones((nyc, nxc)))
        cs = [(x0 * mm, (x0 + w) * mm, below * mm, (below + t) * mm, 1.0)]
        if s is not None:
            cs.append(((x0 + w + s) * mm, (x0 + 2 * w + s) * mm, below * mm, (below + t) * mm, -1.0))
        return solve(span * mm, height * mm, h * mm, ec, cs)[0]

    c, c_air = run(True), run(False)
    if what == "eps_eff":
        return float(c / c_air)
    z = 1.0 / (C0 * np.sqrt(c * c_air))
    return float(z if s is None else 2 * z)


def extrapolated(w, t, below, above, er, s=None, mask=None, h=None, what="z"):
    """Richardson extrapolation over two grids (the error is first order in the grid step at conductor edges)."""
    h = h or min(w, below) / 5
    a, b = line(w, t, below, above, er, s, h, mask, what), line(w, t, below, above, er, s, h / 2, mask, what)
    return 2 * b - a


def cohn_stripline(w, b, er):
    k = 1 / np.cosh(np.pi * w / (2 * b))
    return 30 * np.pi / np.sqrt(er) * ellipk(k ** 2) / ellipk(1 - k ** 2)


def main():
    out = {"method": "2-D finite-difference Laplace solution, quasi-static, Richardson-extrapolated over two grids"}
    val = []
    for w, b, er in ((0.10, 0.20, 4.0), (0.05, 0.20, 3.6), (0.20, 0.20, 1.0)):
        z = extrapolated(w, 0.0, b / 2, b / 2, er, h=b / 40)
        ref = cohn_stripline(w, b, er)
        val.append({"w_mm": w, "b_mm": b, "er": er, "solver_ohm": round(z, 2), "exact_ohm": round(float(ref), 2), "error_pct": round(float(100 * (z / ref - 1)), 2)})
    out["validation_zero_thickness_stripline"] = val
    er = d.DIELECTRIC["epsilon_r"]
    t_in, t_out, pp = 0.015, 0.020, 0.050
    H = 0.0025                                                            # grid step that divides every dimension used below exactly
    skip = pp + t_in + pp                                                 # distance to the next plane when the adjacent one is cut away
    out["stackup"] = {"dielectric_mm": pp, "inner_copper_mm": t_in, "outer_copper_mm": t_out, "epsilon_r": er}
    cases = []
    for w in (0.030, 0.035, 0.040, 0.050, 0.075):
        cases.append({"line": "inner stripline, planes on both adjacent layers", "w_mm": w, "z0_ohm": round(extrapolated(w, t_in, pp, pp, er, h=H), 1)})
    for w in (0.050, 0.075, 0.100):
        cases.append({"line": "inner stripline, one adjacent plane cut away under the trace", "w_mm": w, "z0_ohm": round(extrapolated(w, t_in, pp, skip, er, h=H), 1)})
    for w in (0.050, 0.075):
        cases.append({"line": "outer microstrip under solder mask", "w_mm": w, "z0_ohm": round(extrapolated(w, t_out, pp, None, er, mask=(0.015, 3.5), h=0.005), 1)})
    for w, s in ((0.040, 0.060), (0.050, 0.065), (0.050, 0.100)):
        cases.append({"line": "inner differential pair, planes on both adjacent layers", "w_mm": w, "gap_mm": s,
                      "zdiff_ohm": round(extrapolated(w, t_in, pp, pp, er, s, h=H), 1)})
    for w, s in ((0.050, 0.065), (0.060, 0.070), (0.075, 0.075), (0.075, 0.100)):
        cases.append({"line": "inner differential pair, one adjacent plane cut away", "w_mm": w, "gap_mm": s,
                      "zdiff_ohm": round(extrapolated(w, t_in, pp, skip, er, s, h=H), 1)})
    out["lines"] = cases
    out["delay_ps_per_mm"] = round(1e3 / (C0 / np.sqrt(er) * 1e-9 * 1e3), 2)
    # an outer-layer line runs partly in air, so it is faster than an inner one: matched lanes are matched in time
    ee = extrapolated(0.050, t_out, pp, None, er, mask=(0.015, 3.5), h=0.005, what="eps_eff")
    out["outer_microstrip_50um_epsilon_eff"] = round(ee, 3)
    out["outer_microstrip_50um_delay_ps_per_mm"] = round(1e3 / (C0 / np.sqrt(ee) * 1e-9 * 1e3), 2)
    path = Path(__file__).resolve().parent / "results/impedance.json"
    path.write_text(json.dumps(out, indent=2) + "\n")
    for r in val:
        print("validation", r)
    for c in cases:
        print(c)
    print("stripline delay", out["delay_ps_per_mm"], "ps/mm; 50 um outer microstrip", out["outer_microstrip_50um_delay_ps_per_mm"], "ps/mm ->", path)
    worst = max(abs(r["error_pct"]) for r in val)
    sys.exit(0 if worst < 2.0 else 1)


if __name__ == "__main__":
    main()
