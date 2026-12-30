#!/usr/bin/env python3
"""Shape the split power planes of the main board from where each rail's pads are.

Three inner layers carry power. Each has one board-wide net: the 1.8 V rail on one power layer, the
battery-path rail on the other, and ground on a ground layer that takes a few rails as islands. Every
other rail is put on one of the layers that may take it and given

  1. a small island round each of its pads;
  2. links between its islands: least-cost paths, LINK wide where that fits and NARROW where
     only the web between two via barrels is left, clear of every barrel that passes through
     the layer. A link prefers copper that is still the board-wide rail's; it may cut a channel
     through another rail's copper if that rail, and the board-wide rail, stay as connected as
     they were. Links on one layer cannot cross, so the order decides who gets through: the
     rails that carry amperes (pads.json "pour") go first, in the order given, which is by
     current; the rest follow, the most scattered first. What is then cut off is a rail that
     a track can carry;
  3. the free copper nearest its pads, up to REACH from them, where taking it does not split
     the board-wide rail.

What is left of the layer stays with the board-wide rail. This is synthesis by proximity, not
a power-integrity design: it knows nothing of current, and a narrow link is a connection, not
a supply path. Whether every pad ends up connected is counted afterwards by KiCad, not here.

Runs in the project virtualenv (numpy, scipy, shapely, scikit-image).

Usage: planes.py assign pads.json layers.json
       planes.py shape  pads.json polygons.json      (pads.json then also has layer_of and obstacles)
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

RES = 0.05          # mm per cell
REACH = 1.2         # mm: how far from its pads a rail claims copper
REACH_POUR = 3.6    # mm: the same for a rail that carries amperes (pads.json "pour"), tried in steps of REACH_STEP
REACH_STEP = 0.6
SEED = 0.30         # mm: the island each pad gets before the links are drawn
LINK = 0.25         # mm: width of a link between two pieces of a rail
NARROW = 0.10       # mm: width where only the web between two via barrels is left
POUR_LINKS = (1.5, 0.75)   # mm: a rail that carries amperes tries these widths before LINK
CROSS = 25.0        # cost of a cell of another rail's copper, against 1 for free copper
VIA_R, CLEAR = 0.10, 0.05


def cells(pts, nx, ny):
    return [(min(max(int(x / RES), 0), nx - 1), min(max(int(y / RES), 0), ny - 1)) for x, y in pts]


def assign_layers(pads, wide, allowed=None, fixed=None):
    """Greedy: biggest rails first, each to the layer where fewer competing pads sit close to its own. A layer named in
    allowed takes only the rails listed for it (a ground layer that carries a few rails as islands); a rail named in
    fixed goes to the layer given for it."""
    allowed = allowed or {}
    by = defaultdict(list)
    for p in pads:
        by[p["net"]].append((p["x"], p["y"]))
    layer = {net: k for k, net in wide.items()}
    placed = {k: [np.array(by[net])] if net in by else [] for k, net in wide.items()}
    for net, k in (fixed or {}).items():
        if net in by:
            layer[net] = k
            placed[k].append(np.array(by[net]))
    for net in sorted((n for n in by if n not in layer), key=lambda n: -len(by[n])):
        pts = np.array(by[net])
        score = {}
        for k in (q for q in wide if q not in allowed or net in allowed[q]):
            other = np.vstack(placed[k]) if placed[k] else np.zeros((0, 2))
            score[k] = 0 if not len(other) else int(sum(len(h) for h in cKDTree(other).query_ball_point(pts, 1.5)))
        k = min(score, key=lambda q: (score[q], q))
        layer[net] = k
        placed[k].append(pts)
    return layer, by


def disk(r_cells):
    y, x = np.ogrid[-r_cells:r_cells + 1, -r_cells:r_cells + 1]
    return x * x + y * y <= r_cells * r_cells


def near(points, nx, ny, radius_mm):
    """Cells within radius_mm of any of the points."""
    m = np.zeros((nx, ny), dtype=bool)
    for c in cells(points, nx, ny):
        m[c] = True
    return ndimage.binary_dilation(m, structure=disk(int(round(radius_mm / RES)))) if m.any() else m


def shape_layer(layer_name, names, by, wide_net, obstacles, w, h, stats, pour=()):
    from skimage.graph import MCP_Geometric

    nx, ny = int(round(w / RES)), int(round(h / RES))
    label = np.zeros((nx, ny), dtype=np.int32)
    for i, net in enumerate(names, 1):
        for c in cells(by[net], nx, ny):
            label[c] = i
    dist, idx = ndimage.distance_transform_edt(label == 0, sampling=RES, return_indices=True)
    nearest = label[idx[0], idx[1]]
    wide_i = names.index(wide_net) + 1
    owner = np.where(dist <= SEED, nearest, 0).astype(np.int32)   # step 1: a small island round every pad
    owner[owner == wide_i] = 0                                  # the board-wide rail is the background

    pad_cells = {i: cells(by[net], nx, ny) for i, net in enumerate(names, 1)}

    def pieces(i, own=None):
        """Groups of rail i's pads that its copper joins."""
        comp, _ = ndimage.label((owner if own is None else own) == i)
        groups = defaultdict(list)
        for c in pad_cells[i]:
            groups[int(comp[c])].append(c)
        groups.pop(0, None)
        return groups

    # copper the board-wide rail cannot use: within a barrel's clearance of anything that is not its own
    not_wide = [q for j, other in enumerate(names, 1) if j != wide_i for q in by[other]] + list(obstacles)
    hole = near(not_wide, nx, ny, VIA_R + CLEAR)

    def wide_pieces(own):
        comp, _ = ndimage.label((own == 0) & ~hole)
        return len({int(comp[c]) for c in pad_cells[wide_i]} - {0})

    # step 2: links, the rails that carry amperes first and in their given order, then the most scattered, at
    # full width where it fits and narrow where it does not. A link may cut a channel through another rail's
    # copper, never through its barrels, and only if that rail and the board-wide rail each stay as connected
    # as they were.
    rails = [i for i in range(1, len(names) + 1) if i != wide_i]
    wide_now = wide_pieces(owner)
    order = list(pour)
    for i in sorted(rails, key=lambda q: (order.index(names[q - 1]) if names[q - 1] in order else len(order), -len(pieces(q)))):
        net = names[i - 1]
        xs, ys = [c[0] for c in pad_cells[i]], [c[1] for c in pad_cells[i]]
        m = int(4.0 / RES)
        x0, x1, y0, y1 = max(min(xs) - m, 0), min(max(xs) + m, nx), max(min(ys) - m, 0), min(max(ys) + m, ny)
        win = (slice(x0, x1), slice(y0, y1))
        pts = [q for j, other in enumerate(names, 1) if j != i for q in by[other]] + list(obstacles)
        pts = [(x - x0 * RES, y - y0 * RES) for x, y in pts if 0 <= x - x0 * RES < (x1 - x0) * RES and 0 <= y - y0 * RES < (y1 - y0) * RES]
        # a link's centre line keeps half its width plus the clearance from every barrel that is not its own;
        # for the narrow link that distance is cut to what KiCad's fill still joins
        own = near([(c[0] * RES + RES / 2 - x0 * RES, c[1] * RES + RES / 2 - y0 * RES) for c in pad_cells[i]], x1 - x0, y1 - y0, VIA_R + CLEAR)
        widths = (POUR_LINKS if net in pour else ()) + (LINK, NARROW)
        barrel = {width: near(pts, x1 - x0, y1 - y0, VIA_R + CLEAR + width / 2 + (-RES / 2 if width == NARROW else RES)) & ~own
                  for width in widths}                          # a pad next to a foreign barrel can still be left on its far side
        avoid = np.zeros((x1 - x0, y1 - y0), dtype=bool)
        fails = 0
        while fails < 12:
            groups = pieces(i)
            if len(groups) <= 1:
                break
            main = max(groups, key=lambda g: len(groups[g]))
            starts = [(c[0] - x0, c[1] - y0) for c in groups[main]]
            ends = [(c[0] - x0, c[1] - y0) for g, cs in groups.items() if g != main for c in cs[:1]]
            done = False
            for width in widths:
                sub = owner[win]
                foreign = (sub != i) & (sub != 0)
                side = disk(int(round((width / 2 + CLEAR) / RES)) + 1)
                cost = np.where(ndimage.binary_dilation(foreign, structure=side), CROSS, 1.0)
                cost[sub == i] = 0.01                           # free ride on copper the rail already has
                cost[barrel[width] | avoid] = -1.0
                mcp = MCP_Geometric(cost, fully_connected=True)
                cum, _ = mcp.find_costs(starts)
                best = min(ends, key=lambda e: cum[e])
                if not np.isfinite(cum[best]):
                    continue
                line = np.zeros(cost.shape, dtype=bool)
                for q in mcp.traceback(best):
                    line[q] = True
                trial = owner.copy()
                tsub = trial[win]
                cut = ndimage.binary_dilation(line, structure=side) & foreign
                hurt = sorted(set(np.unique(tsub[cut]).tolist()))
                before = {j: len(pieces(j)) for j in hurt}
                tsub[cut] = 0
                core = ndimage.binary_dilation(line, structure=disk(int(round(width / 2 / RES))))
                tsub[core & (tsub == 0)] = i
                if any(len(pieces(j, trial)) > before[j] for j in hurt) or wide_pieces(trial) > wide_now:
                    avoid |= line & (foreign | (sub == 0))     # that way splits a rail: do not go there again
                    continue
                owner[:] = trial
                stats["narrow_links" if width == NARROW else "links"] += 1
                stats["wide_links"] += width > LINK
                stats["channels"] += bool(hurt)
                done = True
                break
            if not done:
                if not avoid.any():
                    break                                       # no way at all, and nothing was ruled out that could be retried
                fails += 1
        left = len(pieces(i)) - 1
        if left > 0:
            stats["unlinked"][net] = left

    # step 3: each rail takes the free copper nearest its pads, up to REACH, without touching another rail's
    # and without cutting the board-wide rail into more pieces
    # A rail that carries amperes reaches further, a step at a time, and keeps the last step that leaves the board-wide
    # rail whole: its copper between the inductor, the capacitors and the balls is then an area, not a link.
    gap = disk(int(round(CLEAR * 2 / RES)) + 1)
    for i in rails:
        net = names[i - 1]
        reaches = [REACH] + ([round(REACH + REACH_STEP * k, 2) for k in range(1, int(round((REACH_POUR - REACH) / REACH_STEP)) + 1)] if net in pour else [])
        reached = None
        for reach in reaches:
            grow = (owner == 0) & (nearest == i) & (dist <= reach) & ~ndimage.binary_dilation((owner != 0) & (owner != i), structure=gap)
            trial = owner.copy()
            trial[grow] = i
            if wide_pieces(trial) > wide_now:
                break
            owner[:] = trial
            reached = reach
        if reached is None:
            stats["not_grown"] += 1
        elif net in pour:
            stats["pour_reach"][net] = reached

    if stats.get("dump"):
        np.savez_compressed(f"{stats['dump']}/{layer_name}.npz", owner=owner, names=np.array(names), wide=wide_i,
                            obstacles=np.array(obstacles), label=label)
    out = []
    edge = np.ones((3, 3), dtype=bool)
    for i in rails:
        net = names[i - 1]
        mask = no_pinch((owner == i) & ~ndimage.binary_dilation((owner != i) & (owner != 0), structure=edge))
        comp, n = ndimage.label(mask)
        keep_ids = sorted({int(comp[c]) for c in cells(by[net], nx, ny) if comp[c]})
        for c in keep_ids:
            out += polygons(comp == c, net, layer_name)
    return out


def no_pinch(mask):
    """Clear one cell of every pair that touches by a corner only. Two pieces of a rail that meet at a point become
    two zones, and KiCad counts zones of one priority that touch as intersecting."""
    m = mask.copy()
    while True:
        a, b, c, e = m[:-1, :-1], m[1:, :-1], m[:-1, 1:], m[1:, 1:]
        d1, d2 = a & e & ~b & ~c, b & c & ~a & ~e
        if not (d1.any() or d2.any()):
            return m
        d1, d2 = d1.copy(), d2.copy()
        m[:-1, :-1][d1] = False
        m[1:, :-1][d2] = False


def polygons(mask, net, layer_name):
    from shapely.geometry import box
    from shapely.ops import unary_union

    xs, ys = np.nonzero(mask)
    x0, y0 = xs.min(), ys.min()
    sub = mask[x0:xs.max() + 1, y0:ys.max() + 1]
    boxes = []
    for r in range(sub.shape[0]):
        row = np.concatenate(([0], sub[r].astype(np.int8), [0]))
        dd = np.diff(row)
        for a, b in zip(np.nonzero(dd == 1)[0], np.nonzero(dd == -1)[0]):
            boxes.append(box((x0 + r) * RES, (y0 + a) * RES, (x0 + r + 1) * RES, (y0 + b) * RES))
    poly = unary_union(boxes).buffer(0).simplify(0.015)
    res = []
    for g in (poly.geoms if hasattr(poly, "geoms") else [poly]):
        if g.is_empty or g.area < 0.03:
            continue
        res.append({"net": net, "layer": layer_name, "area_mm2": round(g.area, 2),
                    "outline": [[round(x, 3), round(y, 3)] for x, y in g.exterior.coords[:-1]],
                    "holes": [[[round(x, 3), round(y, 3)] for x, y in r.coords[:-1]] for r in g.interiors]})
    return res


def main() -> None:
    mode, src_path, out_path = sys.argv[1:4]
    src = json.loads(open(src_path).read())
    wide = src["wide"]
    if mode == "assign":
        layer, _ = assign_layers(src["pads"], wide, src.get("allowed"), src.get("fixed"))
        json.dump({"layer_of": layer}, open(out_path, "w"))
        print(f"{len(layer)} rails: " + ", ".join(f"{k} {sum(1 for v in layer.values() if v == k)}" for k in wide))
        return
    layer = src["layer_of"]
    by = defaultdict(list)
    for p in src["pads"]:
        by[p["net"]].append((p["x"], p["y"]))
    polys, stats = [], {"links": 0, "narrow_links": 0, "wide_links": 0, "channels": 0, "not_grown": 0, "unlinked": {}, "pour_reach": {},
                        "dump": sys.argv[4] if len(sys.argv) > 4 else None}
    for k, wide_net in wide.items():
        names = sorted(n for n, l in layer.items() if l == k and n in by)
        polys += shape_layer(k, names, by, wide_net, [tuple(o) for o in src["obstacles"][k]], src["width"], src["height"], stats,
                             list(src.get("pour", [])))
    per = defaultdict(int)
    for p in polys:
        per[p["net"]] += 1
    json.dump({"polygons": polys, "links": stats["links"], "narrow_links": stats["narrow_links"],
               "links_through_another_rail": stats["channels"], "rails_not_grown": stats["not_grown"],
               "rails_left_in_pieces": stats["unlinked"], "wide_links": stats["wide_links"], "pour_reach_mm": stats["pour_reach"],
               "reach_mm": REACH, "link_mm": LINK, "narrow_link_mm": NARROW, "cell_mm": RES}, open(out_path, "w"))
    print(f"{len(polys)} regions for {len(per)} rails, {stats['links']} links and {stats['narrow_links']} narrow ones, "
          f"{stats['channels']} of them through another rail's copper, {stats['wide_links']} wider than {LINK} mm; "
          f"reach of the high-current rails {stats['pour_reach']}; {stats['not_grown']} rails not grown; left in pieces: "
          + (", ".join(f"{n} (+{c})" for n, c in sorted(stats["unlinked"].items(), key=lambda kv: -kv[1])) or "none"))


if __name__ == "__main__":
    main()
