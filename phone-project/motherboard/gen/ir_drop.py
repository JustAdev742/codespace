#!/usr/bin/env python3
"""DC voltage drop of the core rails in the board's copper, from each regulator's inductor to the SoC's balls.

planes.py joins a rail's pads by proximity and knows nothing of current: a 0.25 mm link is a connection there, not
a supply path. This reads the routed board back and asks what its copper does with the rail's current:

  copper   every filled zone, pad and track of the rail, on every layer, as a grid of RES squares; each layer is a
           sheet of its stack-up thickness (design.STACKUP)
  vias     every via of the rail: a copper-filled barrel of the drill diameter between the layers it joins, landing
           on each layer over the via's own land
  source   the inductor's output pad, held at one potential
  load     the rail's current, shared equally by the SoC's balls on the rail

and solves the resistor network. It gives the drop at each ball, the loss, and the current in each via. Balls the
copper does not reach from the inductor are counted, not solved.

What it leaves out: the return path through ground (four ground layers, far less resistance than one rail island),
the package and the die, temperature rise from the loss itself, and how the die really shares its current
between balls. The regulator senses at the SoC (VOSNS/GOSNS on Kelvin balls), so it corrects the mean drop; what it
cannot correct is the spread between balls.

Usage: ir_drop.py [routed board]            (system Python: pcbnew; then the solve in the project virtualenv)
       ir_drop.py solve copper.json result.json plot.png
"""
from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "power" / "pdn"))

RES = 0.05              # mm: grid square
RHO_20 = 1.72e-8        # ohm metre: copper at 20 C
ALPHA = 0.00393         # per kelvin
T_BOARD = 70.0          # C: board temperature the figures are given at (ASSUMPTION; the skin limit is 43 C, the SoC is hotter)
VIA_GUIDE_A = 1.0       # A in one 0.1 mm copper-filled via: the guide used here to flag a via (ASSUMPTION, not a qualified limit)


def extract(board_path: Path, out: Path):
    import pcbnew
    import design as d
    import route
    import tps6287x_design as vrm

    board = pcbnew.LoadBoard(str(board_path))
    ox, oy = route.origin(board)
    mm = pcbnew.ToMM
    stack, z = {}, 0.0                                      # centre depth and thickness of every copper layer, mm
    for name, kind, t in d.STACKUP:
        if kind == "copper":
            stack[name] = {"z": round(z + t / 2, 4), "t": t}
        z += t
    rails = {}
    for rail, spec in vrm.RAILS.items():
        sw = "SW_" + rail[4:]
        r = {"current_a": spec["peak_a"], "zones": [], "pads": [], "tracks": [], "vias": [], "source": [], "sinks": []}
        for zone in board.Zones():
            if zone.GetNetname() != rail or zone.GetIsRuleArea():
                continue
            for layer in zone.GetLayerSet().Seq():
                ps = zone.GetFilledPolysList(layer)
                for i in range(ps.OutlineCount()):
                    o = ps.Outline(i)
                    r["zones"].append({"layer": board.GetLayerName(layer),
                                       "pts": [[round(mm(o.CPoint(k).x) - ox, 4), round(mm(o.CPoint(k).y) - oy, 4)] for k in range(o.PointCount())]})
        for p in board.GetPads():
            if p.GetNetname() != rail:
                continue
            fp = p.GetParentFootprint()
            layer = pcbnew.B_Cu if fp.GetLayer() == pcbnew.B_Cu else pcbnew.F_Cu
            poly = pcbnew.SHAPE_POLY_SET()
            p.TransformShapeToPolygon(poly, layer, 0, 1000, pcbnew.ERROR_INSIDE)
            o = poly.Outline(0)
            k = len(r["pads"])
            r["pads"].append({"ref": fp.GetReference(), "pad": p.GetNumber(), "layer": board.GetLayerName(layer),
                              "x": round(mm(p.GetPosition().x) - ox, 4), "y": round(mm(p.GetPosition().y) - oy, 4),
                              "pts": [[round(mm(o.CPoint(q).x) - ox, 4), round(mm(o.CPoint(q).y) - oy, 4)] for q in range(o.PointCount())]})
            if fp.GetReference() == "U1":
                r["sinks"].append(k)
            elif any(q.GetNetname() == sw for q in fp.Pads()):
                r["source"].append(k)                           # the part that has the switch node on its other pad: the inductor
        for t in board.GetTracks():
            if t.GetNetname() != rail:
                continue
            if t.Type() == pcbnew.PCB_VIA_T:
                r["vias"].append({"x": round(mm(t.GetPosition().x) - ox, 4), "y": round(mm(t.GetPosition().y) - oy, 4),
                                  "top": board.GetLayerName(t.TopLayer()), "bottom": board.GetLayerName(t.BottomLayer())})
            else:
                r["tracks"].append({"layer": board.GetLayerName(t.GetLayer()), "w": mm(t.GetWidth()),
                                    "a": [round(mm(t.GetStart().x) - ox, 4), round(mm(t.GetStart().y) - oy, 4)],
                                    "b": [round(mm(t.GetEnd().x) - ox, 4), round(mm(t.GetEnd().y) - oy, 4)]})
        rails[rail] = r
    out.write_text(json.dumps({"board": str(board_path.relative_to(ROOT)) if board_path.is_relative_to(ROOT) else board_path.name,
                               "stack": stack, "order": route.ORDER, "via_land_mm": route.VIA_D, "via_drill_mm": route.VIA_DRILL,
                               "rails": rails}))


def solve_rail(name, r, src, plot=None):
    import numpy as np
    from scipy import sparse
    from scipy.sparse import csgraph
    from scipy.sparse.linalg import spsolve
    from shapely.geometry import LineString
    from skimage.draw import polygon

    order, stack = src["order"], src["stack"]
    rho = RHO_20 * (1 + ALPHA * (T_BOARD - 20.0))
    layers = sorted({q["layer"] for q in r["zones"] + r["pads"] + r["tracks"]}, key=order.index)
    xs = [p[0] for q in r["zones"] + r["pads"] for p in q["pts"]]
    ys = [p[1] for q in r["zones"] + r["pads"] for p in q["pts"]]
    x0, y0 = min(xs) - 0.5, min(ys) - 0.5
    nx, ny = int((max(xs) + 0.5 - x0) / RES) + 1, int((max(ys) + 0.5 - y0) / RES) + 1

    def paint(mask, pts):
        rr, cc = polygon([(p[0] - x0) / RES - 0.5 for p in pts], [(p[1] - y0) / RES - 0.5 for p in pts], mask.shape)
        mask[rr, cc] = True
        return rr, cc

    mask = {k: np.zeros((nx, ny), dtype=bool) for k in layers}
    for q in r["zones"]:
        paint(mask[q["layer"]], q["pts"])
    for t in r["tracks"]:
        paint(mask[t["layer"]], list(LineString([t["a"], t["b"]]).buffer(t["w"] / 2).exterior.coords))
    pad_cells = []
    for q in r["pads"]:
        pad_cells.append(paint(mask[q["layer"]], q["pts"]))

    idx, n = {}, 0
    for k in layers:
        idx[k] = np.full((nx, ny), -1, dtype=np.int64)
        m = mask[k]
        idx[k][m] = np.arange(n, n + int(m.sum()))
        n += int(m.sum())
    rows, cols, vals = [], [], []

    def edges(a, b, g):
        rows.append(a); cols.append(b); vals.append(np.full(len(a), g) if np.isscalar(g) else g)

    for k in layers:
        g = stack[k]["t"] * 1e-3 / rho                           # siemens per square
        i = idx[k]
        for a, b in ((i[:-1, :], i[1:, :]), (i[:, :-1], i[:, 1:])):
            both = (a >= 0) & (b >= 0)
            edges(a[both], b[both], g)
    # vias: a node per layer the barrel lands on, tied to the copper under its land; a barrel between consecutive ones
    land = int(round(src["via_land_mm"] / 2 / RES))
    area = math.pi * (src["via_drill_mm"] * 1e-3 / 2) ** 2
    disk = [(dx, dy) for dx in range(-land, land + 1) for dy in range(-land, land + 1) if dx * dx + dy * dy <= land * land]
    barrels = []                                                 # (node a, node b, conductance, x, y, layer a, layer b)
    for v in r["vias"]:
        cx, cy = int((v["x"] - x0) / RES), int((v["y"] - y0) / RES)
        a, b = sorted((order.index(v["top"]), order.index(v["bottom"])))
        prev = None
        for k in layers:
            if not a <= order.index(k) <= b:
                continue
            cells = [idx[k][cx + dx, cy + dy] for dx, dy in disk if 0 <= cx + dx < nx and 0 <= cy + dy < ny]
            cells = np.array([c for c in cells if c >= 0], dtype=np.int64)
            if not len(cells):
                continue
            node = n
            n += 1
            edges(np.full(len(cells), node), cells, 1e4)
            if prev is not None:
                h = abs(stack[k]["z"] - stack[prev[1]]["z"]) * 1e-3
                g = area / (rho * h)
                edges(np.array([prev[0]]), np.array([node]), g)
                barrels.append((prev[0], node, g, v["x"], v["y"], prev[1], k))
            prev = (node, k)
    a, b, g = np.concatenate(rows), np.concatenate(cols), np.concatenate(vals)
    lap = sparse.coo_matrix((np.concatenate([g, g, -g, -g]), (np.concatenate([a, b, a, b]), np.concatenate([a, b, b, a]))), shape=(n, n)).tocsr()

    def cells_of(k):
        rr, cc = pad_cells[k]
        return idx[r["pads"][k]["layer"]][rr, cc]

    fixed = np.unique(np.concatenate([cells_of(k) for k in r["source"]])) if r["source"] else np.array([], dtype=np.int64)
    res = {"current_a": r["current_a"], "balls": len(r["sinks"]), "plane_layers": [k for k in layers if k not in ("F.Cu", "B.Cu")],
           "vias": len(r["vias"]), "source_pads": [f"{r['pads'][k]['ref']}.{r['pads'][k]['pad']}" for k in r["source"]]}
    if not len(fixed) or not r["sinks"]:
        return {**res, "error": "no inductor pad or no ball found on the rail"}, None
    _, comp = csgraph.connected_components(lap, directed=False)
    home = comp[fixed[0]]
    reached = [k for k in r["sinks"] if (comp[cells_of(k)] == home).all()]
    res["balls_reached"] = len(reached)
    if not reached:
        return res, None
    inject = np.zeros(n)
    each = r["current_a"] / len(r["sinks"])                      # a ball the copper does not reach still has its share: it is missing
    for k in reached:
        c = cells_of(k)
        inject[c] -= each / len(c)
    free = np.where(comp == home)[0]
    free = free[~np.isin(free, fixed)]
    v = np.zeros(n)
    v[free] = spsolve(lap[free][:, free].tocsc(), inject[free])
    drop = np.array([-v[cells_of(k)].mean() for k in reached])   # volts below the inductor pad
    flow = [(abs((v[p] - q_v) * g_), x, y, la, lb) for (p, q, g_, x, y, la, lb) in barrels for q_v in (v[q],)]
    worst = max(flow) if flow else (0, 0, 0, "", "")
    from_source = sorted((f for f in flow if any(abs(f[1] - r["pads"][k]["x"]) < 2.1 and abs(f[2] - r["pads"][k]["y"]) < 2.1 for k in r["source"])
                          and "F.Cu" in (f[3], f[4])), reverse=True)
    res.update({
        "drop_mv": {"mean": round(float(drop.mean()) * 1e3, 2), "worst_ball": round(float(drop.max()) * 1e3, 2), "best_ball": round(float(drop.min()) * 1e3, 2),
                    "spread": round(float(drop.max() - drop.min()) * 1e3, 2)},
        "resistance_mohm": round(float(drop.mean()) / (each * len(reached)) * 1e3, 3),
        "loss_w": round(float((drop * each).sum()), 4),
        "worst_via_a": round(float(worst[0]), 2), "worst_via_at": [worst[1], worst[2], worst[3], worst[4]],
        "vias_over_guide": int(sum(1 for f in flow if f[0] > VIA_GUIDE_A)),
        "vias_at_the_inductor_pad": len(from_source),
        "most_loaded_via_at_the_inductor_a": round(float(from_source[0][0]), 2) if from_source else None,
    })
    plane = res["plane_layers"][0] if res["plane_layers"] else layers[0]
    field = np.where(idx[plane] >= 0, -v[np.clip(idx[plane], 0, None)] * 1e3, np.nan)
    field[(idx[plane] >= 0) & (comp[np.clip(idx[plane], 0, None)] != home)] = np.nan
    return res, {"field": field, "extent": (x0, x0 + nx * RES, y0 + ny * RES, y0), "plane": plane,
                 "source": [(r["pads"][k]["x"], r["pads"][k]["y"]) for k in r["source"]],
                 "sinks": [(r["pads"][k]["x"], r["pads"][k]["y"]) for k in r["sinks"]],
                 "unreached": [(r["pads"][k]["x"], r["pads"][k]["y"]) for k in r["sinks"] if k not in reached]}


def solve(src_path: Path, out_path: Path, plot_path: Path | None):
    src = json.loads(src_path.read_text())
    rho = RHO_20 * (1 + ALPHA * (T_BOARD - 20.0))
    step = abs(src["stack"]["In1.Cu"]["z"] - src["stack"]["F.Cu"]["z"]) * 1e-3
    out = {"board": src["board"], "grid_mm": RES, "board_temperature_c": T_BOARD,
           "copper_resistivity_ohm_m": round(rho, 12),
           "sheet_resistance_mohm": {k: round(rho / (v["t"] * 1e-3) * 1e3, 3) for k, v in src["stack"].items() if k in ("F.Cu", "In4.Cu")},
           "via_barrel_mohm_per_layer_step": round(rho * step / (math.pi * (src["via_drill_mm"] * 1e-3 / 2) ** 2) * 1e3, 3),
           "via_current_guide_a": VIA_GUIDE_A,
           "assumptions": ["copper-filled vias of the drill diameter", f"the board at {T_BOARD:.0f} C", "each ball of a rail takes an equal share of its current",
                           "currents are the peak estimates of power/pdn/tps6287x_design.py", "ground return, package and die not included",
                           "the via current guide is a working figure, not a qualified limit"],
           "rails": {}}
    maps = {}
    for name, r in src["rails"].items():
        res, m = solve_rail(name, r, src)
        out["rails"][name] = res
        maps[name] = m
        d = res.get("drop_mv")
        print(f"{name}: {res.get('balls_reached', 0)}/{res['balls']} balls reached at {res['current_a']} A"
              + (f"; drop mean {d['mean']} mV, worst ball {d['worst_ball']} mV, spread {d['spread']} mV; {res['resistance_mohm']} mohm, "
                 f"{res['loss_w']} W; {res['vias_at_the_inductor_pad']} vias at the inductor, the most loaded {res['most_loaded_via_at_the_inductor_a']} A; "
                 f"{res['vias_over_guide']} vias over {VIA_GUIDE_A} A" if d else f"; {res.get('error', 'no ball reached')}"))
    solved = [v for v in out["rails"].values() if "drop_mv" in v]
    out["all_balls_reached"] = all(v.get("balls_reached") == v["balls"] for v in out["rails"].values())
    out["no_via_over_guide"] = bool(solved) and all(v["vias_over_guide"] == 0 for v in solved) and len(solved) == len(out["rails"])
    out_path.write_text(json.dumps(out, indent=1) + "\n")
    if plot_path:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, axes = plt.subplots(1, len(maps), figsize=(3.4 * len(maps), 4.2), constrained_layout=True)
        for ax, (name, m) in zip(axes, maps.items()):
            ax.set_title(name, fontsize=10)
            ax.set_xticks([]); ax.set_yticks([])
            if m is None:
                ax.text(0.5, 0.5, "not solved", ha="center", transform=ax.transAxes)
                continue
            im = ax.imshow(m["field"].T, extent=m["extent"], cmap="viridis", interpolation="nearest")
            ax.plot(*zip(*m["source"]), "s", color="white", markeredgecolor="black", markersize=7, label="inductor pad")
            ax.plot(*zip(*m["sinks"]), ".", color="white", markersize=2, label="SoC balls")
            if m["unreached"]:
                ax.plot(*zip(*m["unreached"]), "x", color="red", markersize=5, label="ball not reached")
            res = out["rails"][name]
            ax.set_xlabel(f"{m['plane']}, {res['current_a']} A\nmean {res['drop_mv']['mean']} mV, spread {res['drop_mv']['spread']} mV", fontsize=8)
            fig.colorbar(im, ax=ax, shrink=0.75, label="mV below the inductor pad")
        axes[0].legend(fontsize=6, loc="lower left")
        fig.suptitle(f"Core rails: DC drop in the board copper at the peak-current estimates ({T_BOARD:.0f} C board). Model output, no board exists.", fontsize=9)
        fig.savefig(plot_path, dpi=130)
    print("->", out_path)


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "solve":
        solve(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]) if len(sys.argv) > 4 else None)
        return
    sys.path.insert(0, str(HERE))
    board = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else HERE.parent / "kicad/routed/strata-one-mainboard-routed.kicad_pcb"
    work = ROOT / "build/route"
    work.mkdir(parents=True, exist_ok=True)
    extract(board, work / "ir_copper.json")
    record = board == (HERE.parent / "kicad/routed/strata-one-mainboard-routed.kicad_pcb").resolve()
    out = ROOT / "verification/results/motherboard_ir_drop.json" if record else work / "ir_drop_trial.json"
    plot = HERE.parent / "kicad/plots/core-rail-drop.png" if record else work / "ir_drop_trial.png"
    r = subprocess.run([str(ROOT / ".venv/bin/python"), str(Path(__file__).resolve()), "solve", str(work / "ir_copper.json"), str(out), str(plot)])
    sys.exit(r.returncode)


if __name__ == "__main__":
    main()
