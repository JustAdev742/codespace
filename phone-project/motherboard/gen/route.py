#!/usr/bin/env python3
"""Route the main board as far as it can be done without a layout engineer.

  plan     which power layer each rail goes on, and a via in every ground and power pad down
           to its plane (dropped where two would come too close)
  grid     every signal net and every small rail routed by gridroute.c (in this directory): a
           50 um grid on the four signal layers, a via between any two of them wherever those
           layers are clear (any-layer HDI), negotiated congestion between nets
  finish   the routes added to the board with the planned vias, the power planes shaped around
           every via barrel (planes.py), zones filled; a rail the planes leave in pieces is joined
           with tracks by a second, short run of gridroute.c; zones filled again, KiCad's
           design-rule check run, and every connection counted by KiCad

  export   the board for Freerouting 2.1.0, kept for comparison (`make autoroute`, then
           `finish --from ses`): supply nets taken out, plane layers closed to routing, keep-outs
           where the planned vias cross the signal layers, filled vias in deep ball-grid pads

What this is not: no impedance control, no length or skew matching, no differential-pair
routing, no return-path or current-density review. Via stacks through several layers stand in
for stacked microvias. The result lives beside the checked placement, not in place of it.

Run with the system Python (pcbnew). Usage: route.py plan|grid|finish|export [--work build/route]
"""
from __future__ import annotations

import argparse
import collections
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pcbnew

import design as d

# KiCad saves a net's tracks and vias in the order of their UUIDs, which are random unless the
# generator is seeded: seeded, the same copper gives the same file from one run to the next.
pcbnew.KIID.SeedGenerator(2611)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
KICAD = HERE.parent / "kicad"
SRC = KICAD / f"{d.PROJECT}.kicad_pcb"
ROUTED = KICAD / "routed"
VENV_PY = ROOT / ".venv/bin/python"
MM, FROM = pcbnew.ToMM, pcbnew.FromMM

GND_LAYERS = ["In1.Cu", "In3.Cu", "In6.Cu", "In8.Cu"]
WIDE = {"In4.Cu": "VDD_1V8", "In5.Cu": "VPH_PWR"}          # one board-wide rail on each power layer
PLANE_LAYERS = GND_LAYERS + list(WIDE)
SIGNAL_INNER = ["In2.Cu", "In7.Cu"]
ORDER = ["F.Cu"] + [f"In{k}.Cu" for k in range(1, 9)] + ["B.Cu"]
VIA_D, VIA_DRILL = 0.20, 0.10
TRACK_RAIL_PADS = 5                                        # a rail with no more pads than this is routed as tracks, not as a plane
STITCH_CELL = 3.0                                          # mm: one long ground via per cell and side


def lid(board, name):
    return board.GetLayerID(name)


def power_nets():
    """Nets the design marks as supplies: any net with a pin of electrical type power."""
    return sorted(n for n, pins in d.nets().items() if any(et.startswith("power") for *_, et in pins))


def origin(board):
    e = board.GetBoardEdgesBoundingBox()
    return MM(e.GetLeft()), MM(e.GetTop())


def outline_pts(ox, oy):
    w, h, nw, nh = d.BOARD_W, d.BOARD_H, d.NOTCH_W, d.NOTCH_H
    return [(ox + x, oy + y) for x, y in ((nw, 0), (w, 0), (w, h), (0, h), (0, nh), (nw, nh))]


def add_zone(board, net, layer, pts, prio, holes=()):
    z = pcbnew.ZONE(board)
    z.SetLayer(lid(board, layer))
    z.SetNetCode(board.GetNetcodeFromNetname(net))
    o = z.Outline()
    o.NewOutline()
    for x, y in pts:
        o.Append(FROM(x), FROM(y))
    for hole in holes:
        hi = o.NewHole()
        for x, y in hole:
            o.Append(FROM(x), FROM(y), 0, hi)
    z.SetAssignedPriority(prio)
    z.SetMinThickness(FROM(d.RULES["min_track_width"]))
    z.SetLocalClearance(FROM(d.RULES["min_clearance"]))     # a new zone otherwise keeps 0.5 mm from everything
    z.SetPadConnection(pcbnew.ZONE_CONNECTION_FULL)
    z.SetIslandRemovalMode(pcbnew.ISLAND_REMOVAL_MODE_ALWAYS)
    z.SetZoneName(f"{net}@{layer}")
    board.Add(z)
    return z


def add_via(board, x, y, net_code, top, bottom):
    v = pcbnew.PCB_VIA(board)
    v.SetPosition(pcbnew.VECTOR2I(x, y))
    through = (top, bottom) == ("F.Cu", "B.Cu")
    v.SetViaType(pcbnew.VIATYPE_THROUGH if through else pcbnew.VIATYPE_BLIND_BURIED)
    if not through:
        v.SetLayerPair(lid(board, top), lid(board, bottom))
    try:
        v.SetWidth(pcbnew.F_Cu, FROM(VIA_D))
    except TypeError:
        v.SetWidth(FROM(VIA_D))
    v.SetDrill(FROM(VIA_DRILL))
    v.SetNetCode(net_code)
    board.Add(v)
    return v


def span(top, bottom):
    a, b = sorted((ORDER.index(top), ORDER.index(bottom)))
    return set(range(a, b + 1))


def fill(board):
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    board.BuildConnectivity()


def open_connections(board):
    """Connections KiCad still counts as missing."""
    board.BuildConnectivity()
    conn = board.GetConnectivity()
    conn.RecalculateRatsnest()
    return conn.GetUnconnectedCount(False)


def rel(board, item, ox, oy):
    return [round(MM(item.GetPosition().x) - ox, 4), round(MM(item.GetPosition().y) - oy, 4)]


# --------------------------------------------------------------------------- stage 1
def stage_plan(work: Path):
    work.mkdir(parents=True, exist_ok=True)
    board = pcbnew.LoadBoard(str(SRC))
    ox, oy = origin(board)
    pnets = set(power_nets())
    count = collections.Counter(p.GetNetname() for p in board.GetPads())
    track_rails = sorted(n for n in pnets if n != "GND" and n not in WIDE.values() and count[n] <= TRACK_RAIL_PADS)
    pnets -= set(track_rails)                               # small rails go to the autorouter as wide tracks
    pads = [{"net": p.GetNetname(), "x": rel(board, p, ox, oy)[0], "y": rel(board, p, ox, oy)[1]}
            for p in board.GetPads() if p.GetNetname() in pnets and p.GetNetname() != "GND"]
    base = {"pads": pads, "wide": WIDE, "width": d.BOARD_W, "height": d.BOARD_H}
    (work / "pads.json").write_text(json.dumps(base))
    r = subprocess.run([str(VENV_PY), str(HERE / "planes.py"), "assign", str(work / "pads.json"), str(work / "layers.json")],
                       capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stdout + r.stderr)
    layer_of = json.loads((work / "layers.json").read_text())["layer_of"]

    plan, cells = [], set()
    for p in board.GetPads():
        name = p.GetNetname()
        if name not in pnets:
            continue
        back = p.GetParentFootprint().GetLayer() == pcbnew.B_Cu
        side = "B.Cu" if back else "F.Cu"
        if name == "GND":
            target = "In8.Cu" if back else "In1.Cu"
            x, y = rel(board, p, ox, oy)
            cell = (back, int(x / STITCH_CELL), int(y / STITCH_CELL))
            if cell not in cells:                           # the first ground pad in each cell ties three ground layers
                cells.add(cell)
                target = "In3.Cu" if back else "In6.Cu"
        else:
            target = layer_of[name]
        box = p.GetBoundingBox()                            # a pad with room lets its via move off-centre later
        roomy = max(box.GetWidth(), box.GetHeight()) - FROM(VIA_D) >= FROM(0.1)
        plan.append((p.GetPosition().x, p.GetPosition().y, name, side, target, roomy))
    # drop a via that would come closer than a via plus clearance to an accepted via of another net on a shared layer;
    # ground first, then pads with no room to move their via (the balls), then the rest
    grid, kept, dropped = collections.defaultdict(list), [], []
    need = FROM(VIA_D + d.RULES["min_clearance"] + 0.01)
    hole_need = FROM(VIA_DRILL + d.RULES["min_hole_to_hole"] + 0.01)
    for v in sorted(plan, key=lambda q: (q[2] != "GND", q[5], q[0], q[1])):
        x, y, name, side, target = v[:5]
        v = v[:5]
        sp = span(side, target)
        gx, gy = x // need, y // need
        # another net's via on a shared layer needs pad clearance; any via on a shared layer, of this net too, needs
        # the hole-to-hole distance (KiCad compares two holes only where their spans share a layer)
        clash = any(sp & sp2 and (x - x2) ** 2 + (y - y2) ** 2 < (need if n2 != name else hole_need) ** 2
                    for ix in (gx - 1, gx, gx + 1) for iy in (gy - 1, gy, gy + 1) for (x2, y2, n2, sp2) in grid[(ix, iy)])
        if clash:
            dropped.append(name)
            continue
        grid[(gx, gy)].append((x, y, name, sp))
        kept.append(v)
    crossing = [{"x": MM(x), "y": MM(y), "layers": [ORDER[i] for i in sorted(span(side, target)) if ORDER[i] in SIGNAL_INNER]}
                for x, y, name, side, target in kept]
    (work / "plan.json").write_text(json.dumps({
        "layer_of": layer_of, "track_rails": track_rails, "vias": [[x, y, name, side, target] for x, y, name, side, target in kept],
        "dropped": dict(collections.Counter(dropped)), "crossings": [c for c in crossing if c["layers"]]}))
    print(f"plan: {len(track_rails)} small rails left to the autorouter as tracks; {len(kept)} vias in pads ({sum(1 for v in kept if v[2] == 'GND')} ground), {len(dropped)} dropped for clearance "
          f"{dict(collections.Counter(dropped))}; {sum(1 for c in crossing if c['layers'])} cross a signal layer; {r.stdout.strip()}")


FANOUT_FROM_RING = 2                                       # a ball-grid signal pad this many rings in or deeper gets a via
EDGE_VIAS_ACROSS = False                                   # outer-ring balls of nets crossing sides get one too: tried, no gain on the 34-net test


def fanout_plan(board, pnets, planned):
    """Blind vias in ball-grid signal pads, so the autorouter starts inside a grid on an inner layer.

    Freerouting 2.1.0 changes layer only where a hole would be clear on all ten layers: its drill pages take out
    the items of every layer, whatever span the via has (DrillPage.get_drills). Under a ball grid with parts on the
    other side of the board there is no such place, so it could not bring a signal from the third ring or deeper
    out of the SoC or the NAND. HDI boards take 0.4 mm grids out with filled and capped vias in the pads (VIPPO);
    here they are placed before routing:
      a part on the front: rings 2-3 down to In2, rings 4 and deeper down to In7
      a part on the back:  rings 2-3 up to In7,  rings 4 and deeper up to In2
    With one track between two vias, each layer takes about two rings out. A two-pad net with a via at both ends
    gets the same layer at both ends, chosen by the bigger part; where the smaller part's pad is on its outer two
    rings and its pitch is 0.5 mm or more (room for two tracks between vias) it is given a via to that layer too.
    Such a net can be routed on one inner layer from end to end, under the parts on both sides of the board.
    A fan-out via is left out where it would come too close to a plane via or to another fan-out via on a layer both
    reach: under the SoC and the NAND a ball on one side often sits over a capacitor pad or a ball on the other.
    """
    grid = {ref: p.fp[1:4] for ref, p in d.PARTS.items()
            if isinstance(p.fp, tuple) and p.fp[0] == "grid" and min(p.fp[1], p.fp[2]) > 2}
    index = {}
    pads = collections.defaultdict(list)
    for f in board.GetFootprints():
        ref = f.GetReference()
        side = "B.Cu" if f.GetLayer() == pcbnew.B_Cu else "F.Cu"
        g = grid.get(ref)
        if g and g not in index:
            index[g] = {b: divmod(k, g[1]) for k, b in enumerate(d.ball_names(g[0], g[1]))}
        for p in f.Pads():
            net = p.GetNetname()
            if not net or net in pnets:
                continue
            q = {"ref": ref, "side": side, "x": p.GetPosition().x, "y": p.GetPosition().y, "ring": None, "pitch": None, "layer": None}
            if g and p.GetNumber() in index[g]:
                r, c = index[g][p.GetNumber()]
                q["ring"], q["pitch"] = min(r, c, g[0] - 1 - r, g[1] - 1 - c), g[2]
                if q["ring"] >= FANOUT_FROM_RING:
                    near, far = ("In2.Cu", "In7.Cu") if side == "F.Cu" else ("In7.Cu", "In2.Cu")
                    q["layer"] = near if q["ring"] < 4 else far
            pads[net].append(q)
    pads = {net: ps for net, ps in pads.items() if len(ps) > 1}   # a pin with nothing to join (no-connect) needs no via
    matched = 0
    for net, ps in pads.items():
        if len(ps) != 2:
            continue
        a, b = sorted(ps, key=lambda q: -len(d.PARTS[q["ref"]].pins))
        if a["ring"] is None or b["ring"] is None:
            continue
        if a["layer"] is None and EDGE_VIAS_ACROSS and a["side"] != b["side"]:
            # the two ends face opposite sides of the board and the bigger part's ball is on its outer two rings:
            # with no place to drill between the parts, both ends go to the bigger part's near inner layer
            a["layer"] = b["layer"] = "In2.Cu" if a["side"] == "F.Cu" else "In7.Cu"
            matched += 1
        elif a["layer"] is not None and b["layer"] != a["layer"] and (b["layer"] is not None or b["pitch"] >= 0.5):
            b["layer"] = a["layer"]
            matched += 1
    vias = [[q["x"], q["y"], net, q["side"], q["layer"]] for net, ps in sorted(pads.items()) for q in ps if q["layer"]]
    need = FROM(VIA_D + d.RULES["min_clearance"] + 0.01)       # the plan's spacing: another net's via, any shared layer
    hole_need = FROM(VIA_DRILL + d.RULES["min_hole_to_hole"] + 0.01)
    cell = max(need, hole_need)
    taken = collections.defaultdict(list)
    for x, y, name, side, target in planned:
        taken[(x // cell, y // cell)].append((x, y, name, span(side, target)))
    kept, skipped = [], 0
    for v in vias:
        x, y, name, side, layer = v
        sp = span(side, layer)
        if any(sp & sp2 and (x - x2) ** 2 + (y - y2) ** 2 < (need if n2 != name else hole_need) ** 2
               for ix in (x // cell - 1, x // cell, x // cell + 1) for iy in (y // cell - 1, y // cell, y // cell + 1)
               for x2, y2, n2, sp2 in taken[(ix, iy)]):
            skipped += 1
            continue
        taken[(x // cell, y // cell)].append((x, y, name, sp))
        kept.append(v)
    return kept, matched, skipped


# --------------------------------------------------------------------------- stage 2
def stage_export(work: Path):
    board = pcbnew.LoadBoard(str(SRC))
    plan = json.loads((work / "plan.json").read_text())
    pnets = set(power_nets()) - set(plan["track_rails"])
    for item in plan["crossings"]:
        for layer in item["layers"]:
            z = pcbnew.ZONE(board)
            z.SetIsRuleArea(True)
            z.SetDoNotAllowTracks(True)
            z.SetDoNotAllowVias(True)
            z.SetDoNotAllowCopperPour(False)
            z.SetDoNotAllowPads(False)
            z.SetDoNotAllowFootprints(False)
            ls = pcbnew.LSET()
            ls.AddLayer(lid(board, layer))
            z.SetLayerSet(ls)
            o = z.Outline()
            o.NewOutline()
            r = FROM(VIA_D / 2 + 0.01)
            x, y = FROM(item["x"]), FROM(item["y"])
            for dx, dy in ((-r, -r), (r, -r), (r, r), (-r, r)):
                o.Append(x + dx, y + dy)
            board.Add(z)
    fan, matched, skipped = fanout_plan(board, pnets, plan["vias"])
    for x, y, name, side, target in fan:
        v = add_via(board, x, y, board.GetNetcodeFromNetname(name), side, target)
        v.SetLocked(True)
    (work / "fanout.json").write_text(json.dumps({"vias": fan, "matched": matched, "skipped_for_clearance": skipped}))
    tmp = work / "signals_board.kicad_pcb"
    board.Save(str(tmp))
    shutil.copy(KICAD / f"{d.PROJECT}.kicad_pro", work / "signals_board.kicad_pro")
    board = pcbnew.LoadBoard(str(tmp))
    dsn = work / "signals_raw.dsn"
    if not pcbnew.ExportSpecctraDSN(board, str(dsn)):
        raise SystemExit("Specctra export failed")
    text = dsn.read_text()
    for layer in PLANE_LAYERS:                              # close the plane layers to routing
        text, n = re.subn(r"(\(layer %s\s*\(type )signal" % re.escape(layer), r"\1power", text)
        assert n == 1, layer
    text, removed = drop_nets(text, pnets)
    text = to_power_class(text, plan["track_rails"])
    text, stacks = hdi_vias(text)
    (work / "signals.dsn").write_text(text)
    print(f"signals.dsn written: {removed} supply nets taken out, {len(plan['crossings'])} planned vias kept out of the signal layers, "
          f"{len(fan)} fan-out vias in ball-grid pads ({collections.Counter(f'{s[0]}-{t[:3]}' for *_, s, t in fan)}; "
          f"{matched} moved to the layer of the other end, {skipped} left out for clearance), vias allowed in pads, via spans {', '.join(stacks)}")


# --------------------------------------------------------------------------- stage 2, with this repository's router
SIG = ["F.Cu", "In2.Cu", "In7.Cu", "B.Cu"]                 # the layers gridroute.c routes on, in its order
GRID_PITCH = 0.05                                          # mm: every ball of the 0.4 and 0.5 mm grids sits on it
GRID_SECONDS = 1500
LANE_NET = re.compile(r"ND\d+_(DQ\d+|DQS_[PN]|RE_[PN])")   # the NAND byte lanes and read-enable pairs tune.py matches
LANE_CRIT = 0.9                                            # their criticality in gridroute.c: they feel crowding a tenth as much


def grid_header(board):
    """The grid, the rules and the outline, as gridroute.c reads them; and the origin all its lengths start from."""
    ps = pcbnew.SHAPE_POLY_SET()
    board.GetBoardPolygonOutlines(ps)
    o = ps.Outline(0)
    pts = [(o.CPoint(k).x, o.CPoint(k).y) for k in range(o.PointCount())]
    x0, y0 = min(x for x, _ in pts), min(y for _, y in pts)
    pitch = FROM(GRID_PITCH)
    nx = (max(x for x, _ in pts) - x0) // pitch + 1
    ny = (max(y for _, y in pts) - y0) // pitch + 1
    r = d.RULES
    lines = [f"GRID {pitch} {nx} {ny}",
             f"RULES {FROM(r['min_clearance'])} {FROM(r['min_copper_edge_clearance'])} {FROM(VIA_D / 2)} {FROM(VIA_DRILL / 2)} "
             f"{FROM(r['min_hole_clearance'])} {FROM(r['min_hole_to_hole'])}",
             f"OUTLINE {len(pts)} " + " ".join(f"{x - x0} {y - y0}" for x, y in pts)]
    return lines, x0, y0


def net_line(code, name, width, routable):
    return f"NET {code} {width} {int(routable)} {re.sub(r'[^A-Za-z0-9_.+()/-]', '_', name) or 'none'}"


def pad_lines(board, x0, y0, group=None):
    """Every copper pad (paste-only apertures have none), as a polygon that contains it (1 um at most outside) or a
    circle; with `group`, a function giving a pad's group number or None."""
    lines, n = [], 0
    for p in board.GetPads():
        if not (p.IsOnLayer(pcbnew.F_Cu) or p.IsOnLayer(pcbnew.B_Cu)):
            continue
        layer = pcbnew.F_Cu if p.IsOnLayer(pcbnew.F_Cu) else pcbnew.B_Cu
        li = 0 if layer == pcbnew.F_Cu else 3
        pos = p.GetPosition()
        if p.GetShape() == pcbnew.PAD_SHAPE_CIRCLE:
            lines.append(f"PADC {n} {p.GetNetCode()} {li} {pos.x - x0} {pos.y - y0} {p.GetSize(layer).x // 2}")
        else:
            poly = pcbnew.SHAPE_POLY_SET()
            p.TransformShapeToPolygon(poly, layer, 0, 1000, pcbnew.ERROR_OUTSIDE)
            q = poly.Outline(0)
            lines.append(f"PAD {n} {p.GetNetCode()} {li} {q.PointCount()} "
                         + " ".join(f"{q.CPoint(k).x - x0} {q.CPoint(k).y - y0}" for k in range(q.PointCount())))
        g = group(p) if group else None
        if g is not None:
            lines.append(f"GROUP {n} {g}")
        n += 1
    return lines, n


def keepout_lines(board, x0, y0):
    """Keep-out areas, the board's and the footprints' (the SIM socket has six), on the signal layers."""
    lines = []
    for z in list(board.Zones()) + [z for f in board.GetFootprints() for z in f.Zones()]:
        if not z.GetIsRuleArea() or not (z.GetDoNotAllowTracks() or z.GetDoNotAllowVias()):
            continue
        what = (1 if z.GetDoNotAllowTracks() else 0) | (2 if z.GetDoNotAllowVias() else 0)
        for layer in z.GetLayerSet().Seq():
            if board.GetLayerName(layer) in SIG:
                q = z.Outline().Outline(0)
                lines.append(f"KEEP {SIG.index(board.GetLayerName(layer))} {what} {q.PointCount()} "
                             + " ".join(f"{q.CPoint(k).x - x0} {q.CPoint(k).y - y0}" for k in range(q.PointCount())))
    return lines


def run_grid(work: Path, tag: str, lines, args):
    """Compile gridroute.c, run it on `lines`, return its output lines."""
    (work / f"{tag}_in.txt").write_text("\n".join(lines) + "\n")
    exe = work / "gridroute"
    subprocess.run(["cc", "-O2", "-o", str(exe), str(HERE / "gridroute.c"), "-lm"], check=True)
    with open(work / f"{tag}_in.txt") as fin, open(work / f"{tag}_out.txt", "w") as fout, open(work / f"{tag}_log.txt", "w") as flog:
        rc = subprocess.run([str(exe)] + args, stdin=fin, stdout=fout, stderr=flog).returncode
    print((work / f"{tag}_log.txt").read_text().strip())
    if rc not in (0, 3):
        raise SystemExit(f"gridroute failed ({rc})")
    return (work / f"{tag}_out.txt").read_text().splitlines()


def parse_grid(out, names, x0, y0):
    segs, vias, open_, stats = [], [], {}, {}
    for ln in out:
        f = ln.split()
        if f[0] == "SEG":
            segs.append([names[int(f[1])], SIG[int(f[2])], int(float(f[3])) + x0, int(float(f[4])) + y0,
                         int(float(f[5])) + x0, int(float(f[6])) + y0, int(float(f[7]))])
        elif f[0] == "VIA":
            vias.append([names[int(f[1])], int(float(f[2])) + x0, int(float(f[3])) + y0, SIG[int(f[4])], SIG[int(f[5])]])
        elif f[0] == "OPEN":
            open_[names[int(f[1])]] = int(f[2])
        elif f[0] == "STAT":
            stats[f[1]] = float(f[2]) if "." in f[2] else int(f[2])
    if stats.get("conflicts_left"):
        raise SystemExit(f"gridroute left {stats['conflicts_left']} conflicts")
    return segs, vias, open_, stats


def stage_grid(work: Path, seconds: int = GRID_SECONDS, crit: float = LANE_CRIT):
    """Route every signal net and every small rail with gridroute.c, which joins any two signal layers with a via
    wherever those layers are clear (any-layer HDI), and keep its result for the finish stage. The NAND lanes go in
    as delay-critical (`crit`): other nets make way for them, so they keep near their straight length."""
    board = pcbnew.LoadBoard(str(SRC))
    plan = json.loads((work / "plan.json").read_text())
    pnets = set(power_nets()) - set(plan["track_rails"])
    lines, x0, y0 = grid_header(board)
    r = d.RULES
    copper = [p for p in board.GetPads() if p.IsOnLayer(pcbnew.F_Cu) or p.IsOnLayer(pcbnew.B_Cu)]   # paste-only apertures have none
    count = collections.Counter(p.GetNetCode() for p in copper)
    codes = {p.GetNetCode(): p.GetNetname() for p in copper}
    codes.update({board.GetNetcodeFromNetname(name): name for _, _, name, _, _ in plan["vias"]})
    routable = {c for c, name in codes.items() if c > 0 and name not in pnets and count[c] > 1}
    rails = set(plan["track_rails"])
    for c, name in sorted(codes.items()):
        lines.append(net_line(c, name, FROM(0.15) if name in rails else FROM(r["min_track_width"]), c in routable))
    critical = sorted(c for c, name in codes.items() if c in routable and LANE_NET.fullmatch(name))
    if crit > 0:
        lines += [f"CRIT {c} {crit}" for c in critical]
    pl, npad = pad_lines(board, x0, y0)
    keep = keepout_lines(board, x0, y0)
    lines += pl + keep
    print(f"grid input: {len(routable)} nets to route ({len(critical) if crit > 0 else 0} delay-critical, c = {crit}), "
          f"{npad} copper pads, {len(plan['vias'])} planned vias, {len(keep)} keep-out areas")
    for x, y, name, side, target in plan["vias"]:         # the planned vias to the planes: copper and a drill in the way
        code = board.GetNetcodeFromNetname(name)
        for li, layer in enumerate(SIG):
            if ORDER.index(layer) in span(side, target):
                lines.append(f"CIRC {code} {li} {x - x0} {y - y0} {FROM(VIA_D / 2)}")
        lines.append(f"HOLE {x - x0} {y - y0} {FROM(VIA_DRILL / 2)}")
    segs, vias, open_, stats = parse_grid(run_grid(work, "grid", lines, ["--seconds", str(seconds)]), codes, x0, y0)
    (work / "grid_routes.json").write_text(json.dumps({"segments": segs, "vias": vias, "open": open_, "stats": stats}))
    print(f"grid routes: {len(segs)} track segments, {len(vias)} vias, {sum(open_.values())} connections left open in {len(open_)} nets")


def to_power_class(text: str, names):
    """Move nets from the default class to the POWER class, whose tracks are 0.15 mm wide."""
    a, b = text.index("(class kicad_default"), text.index("(class POWER")
    head = text[a:b]
    moved = []
    for n in names:                                         # a rail already in another class stays there
        head, k = re.subn(r"(?<=\s)%s(?=\s)" % re.escape(n), "", head, count=1)
        moved += [n] * k
    return text[:a] + head + text[b:].replace("(class POWER", "(class POWER " + " ".join(moved), 1)


# via spans offered to the autorouter beside the full-depth one: (first layer, last layer, pad diameter in um)
VIA_SPANS = [(0, 2, 200), (7, 9, 200), (2, 7, 250), (0, 7, 200), (2, 9, 200)]


def hdi_vias(text: str):
    """What KiCad's export leaves out for a board like this: vias in pads, and vias that do not go all the way through.

    The names follow KiCad's own pattern, which is how its session import finds the drill and the layer pair.
    """
    text, n = re.subn(r"\(attach off\)", "(attach on)", text)
    assert n, "no pad stacks found"
    full = re.search(r'\(padstack ("Via\[0-9\]_\d+:(\d+)_um")', text)
    assert full, "full-depth via not found"
    drill = full.group(2)
    names, blocks = [], []
    for a, b, dia in VIA_SPANS:
        name = f'"Via[{a}-{b}]_{dia}:{drill}_um"'
        names.append(name)
        if f"(padstack {name}" in text:                     # the export already defines it for a fan-out via
            continue
        shapes = "\n".join(f"      (shape (circle {ORDER[k]} {dia}))" for k in range(a, b + 1))
        blocks.append(f"    (padstack {name}\n{shapes}\n      (attach on)\n    )\n")
    start = text.index("    (padstack " + full.group(1))
    text = text[:start] + "".join(blocks) + text[start:]
    # the autorouter takes the first via in this list that spans the layers it is joining, so the short ones go
    # first and the full-depth via, which blocks every layer, last
    vias = " ".join(names + [full.group(1)])
    # the structure's via list names every via the board already has (the fan-out vias), over several lines
    text, n = re.subn(r'\(via((?:\s+"[^"]+")+)\s*\)', f"(via {vias})\n    (control (via_at_smd on))", text)
    assert n == 1, f"{n} via lists in the structure"
    text, m = re.subn(r'\(use_via((?:\s+"[^"]+")+)\s*\)', f"(use_via {vias})", text)
    assert m, "no net class names its via"
    return text, [f"{ORDER[a]}-{ORDER[b]}" for a, b, _ in VIA_SPANS]


def late_vias(board, plan, pnets):
    """Supply pads the plan left without a via get one off-centre in the pad, where that clears everything on the board.

    The plan drops a via that would come too close to another net's; most of those are a capacitor pad on one side
    over a ball on the other. This runs after the signals are routed, so it also keeps clear of their tracks and vias.
    """
    import math
    layer_of, have = plan["layer_of"], {(x, y) for x, y, *_ in plan["vias"]}
    cell = FROM(0.5)
    hole_need = FROM(VIA_DRILL + d.RULES["min_hole_to_hole"])  # drill centres, whatever the nets, where spans share a layer
    grid = collections.defaultdict(list)                    # (x, y, x2, y2, half width, net, layers, is a via)
    for t in board.GetTracks():
        a, e = t.GetStart(), t.GetEnd()
        if t.Type() == pcbnew.PCB_VIA_T:
            layers = span(board.GetLayerName(t.TopLayer()), board.GetLayerName(t.BottomLayer()))
            e = a
        else:
            layers = {ORDER.index(board.GetLayerName(t.GetLayer()))}
        item = (a.x, a.y, e.x, e.y, t.GetWidth(pcbnew.F_Cu) / 2 if t.Type() == pcbnew.PCB_VIA_T else t.GetWidth() / 2, t.GetNetname(), layers,
                t.Type() == pcbnew.PCB_VIA_T)
        for gx in range(min(a.x, e.x) // cell - 1, max(a.x, e.x) // cell + 2):
            for gy in range(min(a.y, e.y) // cell - 1, max(a.y, e.y) // cell + 2):
                grid[(gx, gy)].append(item)

    def clear(x, y, name, layers):
        for x1, y1, x2, y2, half, net, ls, via in grid[(x // cell, y // cell)]:
            if via and ls & layers and (x - x1) ** 2 + (y - y1) ** 2 < hole_need ** 2:
                return False
            if net == name or not (ls & layers):
                continue
            dx, dy = x2 - x1, y2 - y1
            u = 0 if not (dx or dy) else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
            if math.hypot(x - x1 - u * dx, y - y1 - u * dy) < FROM(VIA_D / 2 + d.RULES["min_clearance"]) + half:
                return False
        return True

    added, still = 0, collections.Counter()
    for p in board.GetPads():
        name, pos = p.GetNetname(), p.GetPosition()
        if name not in pnets or (pos.x, pos.y) in have:
            continue
        back = p.GetParentFootprint().GetLayer() == pcbnew.B_Cu
        side = "B.Cu" if back else "F.Cu"
        target = ("In8.Cu" if back else "In1.Cu") if name == "GND" else layer_of[name]
        box = p.GetBoundingBox()
        rx, ry = (box.GetWidth() - FROM(VIA_D)) // 2, (box.GetHeight() - FROM(VIA_D)) // 2
        cands = sorted({(sx * rx * k // 2, sy * ry * k // 2) for sx in (-1, 0, 1) for sy in (-1, 0, 1) for k in (1, 2)},
                       key=lambda q: q[0] ** 2 + q[1] ** 2)
        for ox_, oy_ in cands:
            x, y = pos.x + ox_, pos.y + oy_
            if clear(x, y, name, span(side, target)):
                add_via(board, x, y, board.GetNetcodeFromNetname(name), side, target)
                for gx in (x // cell - 1, x // cell, x // cell + 1):     # every cell a later via could look in
                    for gy in (y // cell - 1, y // cell, y // cell + 1):
                        grid[(gx, gy)].append((x, y, x, y, FROM(VIA_D / 2), name, span(side, target), True))
                plan["vias"].append([x, y, name, side, target])
                added += 1
                break
        else:
            still[name] += 1
    return added, dict(still)


# --------------------------------------------------------------------------- stage 3
def add_track(board, net, layer, x0, y0, x1, y1, width):
    t = pcbnew.PCB_TRACK(board)
    t.SetStart(pcbnew.VECTOR2I(x0, y0))
    t.SetEnd(pcbnew.VECTOR2I(x1, y1))
    t.SetWidth(width)
    t.SetLayer(lid(board, layer))
    t.SetNetCode(board.GetNetcodeFromNetname(net))
    board.Add(t)
    return t


LINK_WIDTHS = (0.10, 0.05)                                 # mm: a link is tried at the first width, then the second
LINK_ROUNDS, LINK_SECONDS = 200, 3600                      # a link pass ends by the stall rule or these rounds; the clock is a safety net


def supply_links(board, work: Path):
    """Join the pieces a supply rail is left in after the planes are filled, with tracks on the signal layers.

    A rail's pads, with the copper that already joins them (plane islands, vias), form groups; gridroute.c joins the
    groups of each rail with everything else on the board fixed. Its vias stay on the outer layer pairs (F.Cu-In2.Cu,
    In7.Cu-B.Cu): they cross a ground plane but never a power layer, so the plane shapes the groups were counted on
    stay as they are. A last pass then allows a via between any two signal layers; such a via crosses the power
    layers, where the fill cuts a hole for it in the other rails' copper and may split them, so that pass is kept
    only if KiCad counts fewer connections open after it, and taken out again otherwise.
    A link is a connection, not a supply path: at 0.10 or 0.05 mm on 15-20 um copper it carries some tens of
    milliamps, and nothing here checks current.
    """
    import math
    supply = set(power_nets())
    out = {"rails_open_before": {}, "tracks": 0, "vias": 0, "length_mm": 0.0, "passes": []}
    for width, outer in [(w, True) for w in LINK_WIDTHS] + [(LINK_WIDTHS[-1], False)]:
        open_before = open_connections(board)
        board.BuildConnectivity()
        find, key, tracks, pads = copper_union(board)
        groups = collections.defaultdict(set)
        for p in pads:
            if p.GetNetname() in supply:
                groups[p.GetNetname()].add(find(key(p)))
        split = {n for n, g in groups.items() if len(g) > 1}
        if not split:
            break
        for n in sorted(split):                                 # sorted: a set's order changes from run to run
            out["rails_open_before"].setdefault(n, len(groups[n]) - 1)
        lines, x0, y0 = grid_header(board)
        codes = {it.GetNetCode(): it.GetNetname() for it in list(pads) + list(tracks)}
        for c, name in sorted(codes.items()):
            lines.append(net_line(c, name, FROM(width), name in split))
        gid = {}

        def group(p):
            return gid.setdefault((p.GetNetname(), find(key(p))), len(gid)) if p.GetNetname() in split else None

        pl, n = pad_lines(board, x0, y0, group)
        lines += pl + keepout_lines(board, x0, y0)
        for t in tracks:
            if t.Type() == pcbnew.PCB_VIA_T:
                lo, hi = sorted((ORDER.index(board.GetLayerName(t.TopLayer())), ORDER.index(board.GetLayerName(t.BottomLayer()))))
                pos, g = t.GetPosition(), gid.get((t.GetNetname(), find(key(t))))
                for li, layer in enumerate(SIG):
                    if lo <= ORDER.index(layer) <= hi:
                        r = t.GetWidth(lid(board, layer)) // 2
                        if g is not None:                   # a via of a rail in pieces: its pad on a signal layer is a way in
                            lines += [f"PADC {n} {t.GetNetCode()} {li} {pos.x - x0} {pos.y - y0} {r}", f"GROUP {n} {g}"]
                            n += 1
                        else:
                            lines.append(f"CIRC {t.GetNetCode()} {li} {pos.x - x0} {pos.y - y0} {r}")
                lines.append(f"HOLE {pos.x - x0} {pos.y - y0} {t.GetDrillValue() // 2}")
            elif board.GetLayerName(t.GetLayer()) in SIG:
                a, e = t.GetStart(), t.GetEnd()
                lines.append(f"SEGC {t.GetNetCode()} {SIG.index(board.GetLayerName(t.GetLayer()))} {a.x - x0} {a.y - y0} "
                             f"{e.x - x0} {e.y - y0} {t.GetWidth() // 2}")
        tag = f"links_{int(round(width * 1000))}um" + ("" if outer else "_any_layer")
        args = ["--iterations", str(LINK_ROUNDS), "--seconds", str(LINK_SECONDS)] + (["--outer-vias-only"] if outer else [])
        segs, vias, open_, stats = parse_grid(run_grid(work, tag, lines, args), codes, x0, y0)
        added = [add_track(board, net, layer, xa, ya, xb, yb, w) for net, layer, xa, ya, xb, yb, w in segs]
        added += [add_via(board, x, y, board.GetNetcodeFromNetname(net), top, bottom) for net, x, y, top, bottom in vias]
        fill(board)
        open_after = open_connections(board)
        rec = {"width_mm": width, "vias": "outer layer pairs only" if outer else "any two signal layers", "rails": len(split),
               "connections": stats["connections"], "made": stats["connections"] - stats["open"], "open_by_rail": open_,
               "kicad_open_before": open_before, "kicad_open_after": open_after, "rounds": stats["rounds"], "seconds": stats["seconds"],
               "stopped_by_time_limit": bool(stats.get("stopped_by_time_limit"))}
        if not outer and open_after >= open_before:            # it cost more than it joined: take it out again
            for item in added:
                board.Remove(item)
            fill(board)
            rec["kept"] = False
            out["passes"].append(rec)
            continue
        rec["kept"] = True
        out["passes"].append(rec)
        out["tracks"] += len(segs)
        out["vias"] += len(vias)
        out["length_mm"] = round(out["length_mm"] + sum(math.hypot(xb - xa, yb - ya) for _, _, xa, ya, xb, yb, _ in segs) / 1e6, 1)
    return out


def stage_finish(work: Path, planes_only: bool = False, source: str = "grid"):
    """source "grid": gridroute.c's result, the board of record. source "ses": Freerouting's session file, kept
    beside it for comparison (board in the work directory, results in motherboard_routing_freerouting.json)."""
    plan = json.loads((work / "plan.json").read_text())
    board = pcbnew.LoadBoard(str(SRC))
    ox, oy = origin(board)
    supply = set(power_nets())
    pnets = supply - set(plan["track_rails"])
    total = open_connections(board)
    before = open_per_net(board)
    assert sum(before.values()) == total, (sum(before.values()), total)
    fan, fan_added, grid, moved_back = [], 0, None, 0
    if source == "ses" and (work / "fanout.json").exists():
        fan = json.loads((work / "fanout.json").read_text())["vias"]
    if not planes_only and source == "grid":
        grid = json.loads((work / "grid_routes.json").read_text())
        for net, layer, x0, y0, x1, y1, width in grid["segments"]:
            add_track(board, net, layer, x0, y0, x1, y1, width)
        for net, x, y, top, bottom in grid["vias"]:
            add_via(board, x, y, board.GetNetcodeFromNetname(net), top, bottom)
    elif not planes_only:
        where = {f.GetReference(): (f.GetPosition().x, f.GetPosition().y) for f in board.GetFootprints()}
        if not pcbnew.ImportSpecctraSES(board, str(work / "signals.ses")):
            raise SystemExit("could not read the autorouter's session file")
        # the session's placement section is rounded to its resolution and the import applies it: parts came back moved
        # by a nanometre, enough to part a pad from its planned via, so they go back where they were
        for f in board.GetFootprints():
            if (f.GetPosition().x, f.GetPosition().y) != where[f.GetReference()]:
                f.SetPosition(pcbnew.VECTOR2I(*where[f.GetReference()]))
                moved_back += 1
        # the session file leaves out the vias the autorouter was given as fixed, so the fan-out goes back in here
        have = {(t.GetPosition().x, t.GetPosition().y) for t in board.GetTracks() if t.Type() == pcbnew.PCB_VIA_T}
        for x, y, name, side, target in fan:
            if (x, y) not in have:
                add_via(board, x, y, board.GetNetcodeFromNetname(name), side, target)
                fan_added += 1
    routed = [t for t in board.GetTracks()]
    after_signals = open_connections(board)
    sig_vias = [(rel(board, t, ox, oy), span(board.GetLayerName(t.TopLayer()), board.GetLayerName(t.BottomLayer())))
                for t in routed if t.Type() == pcbnew.PCB_VIA_T]
    for x, y, name, side, target in plan["vias"]:
        add_via(board, x, y, board.GetNetcodeFromNetname(name), side, target)
    late, no_via = late_vias(board, plan, pnets)
    print(f"vias: {len(plan['vias']) - late} planned in pad centres, {late} more placed off-centre, pads left without one: {no_via}")

    # What a plane joins is the via barrels that reach it, not the pads: a pad left without a via gets no island
    # (it would be copper that reaches nothing), and a via placed off-centre gets its island where it is. Every
    # barrel that passes through a power layer without belonging to the rail there is an obstacle on that layer.
    layer_of = plan["layer_of"]
    seeds, obstacles = [], {k: [] for k in WIDE}
    for t in board.GetTracks():
        if t.Type() != pcbnew.PCB_VIA_T:
            continue
        name, layers = t.GetNetname(), span(board.GetLayerName(t.TopLayer()), board.GetLayerName(t.BottomLayer()))
        xy = [round(MM(t.GetPosition().x) - ox, 4), round(MM(t.GetPosition().y) - oy, 4)]
        for k in WIDE:
            if ORDER.index(k) in layers:
                if layer_of.get(name) == k:
                    seeds.append({"net": name, "x": xy[0], "y": xy[1]})
                else:
                    obstacles[k].append(xy)
    base = json.loads((work / "pads.json").read_text())
    base.update({"pads": seeds, "layer_of": layer_of, "obstacles": obstacles})
    (work / "pads_shape.json").write_text(json.dumps(base))
    r = subprocess.run([str(VENV_PY), str(HERE / "planes.py"), "shape", str(work / "pads_shape.json"), str(work / "polygons.json")],
                       capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stdout + r.stderr)
    print("planes:", r.stdout.strip())
    shapes = json.loads((work / "polygons.json").read_text())
    outline = outline_pts(ox, oy)
    for layer in GND_LAYERS:
        add_zone(board, "GND", layer, outline, 0)
    for layer, net in WIDE.items():
        add_zone(board, net, layer, outline, 0)
    for s in shapes["polygons"]:
        add_zone(board, s["net"], s["layer"], [(ox + x, oy + y) for x, y in s["outline"]], 1,
                 [[(ox + x, oy + y) for x, y in h] for h in s["holes"]])
    fill(board)
    links = supply_links(board, work) if source == "grid" and not planes_only else None
    open_now = open_connections(board)
    loose = collections.Counter()
    open_by_net = open_per_net(board, loose)
    if open_now != sum(open_by_net.values()) + sum(loose.values()):
        raise SystemExit(f"KiCad's connectivity counts {open_now} missing links; the per-net count gives {sum(open_by_net.values())} "
                         f"open connections and {sum(loose.values())} pieces of copper that reach no pad")
    open_now = sum(open_by_net.values())
    label(board, open_now, total, "gridroute.c" if source == "grid" else "Freerouting")
    dest = work if planes_only or source != "grid" else ROUTED     # a trial or the comparison stays in the work directory
    dest.mkdir(exist_ok=True)
    out = dest / f"{d.PROJECT}-routed.kicad_pcb"
    board.Save(str(out))
    shutil.copy(KICAD / f"{d.PROJECT}.kicad_pro", dest / f"{d.PROJECT}-routed.kicad_pro")
    lib = KICAD / "strata.pretty"
    (dest / "fp-lib-table").write_text('(fp_lib_table\n  (version 7)\n  (lib (name "strata")(type "KiCad")(uri "%s")(options "")(descr "Generated footprints"))\n)\n'
                                      % ("${KIPRJMOD}/../strata.pretty" if dest == ROUTED else lib))

    rep = work / "drc_routed.json"
    subprocess.run(["kicad-cli", "pcb", "drc", "--format", "json", "--severity-all", "-o", str(rep), str(out)],
                   capture_output=True, text=True)
    drc = json.loads(rep.read_text())
    kinds = collections.Counter(f"{v['severity']}:{v['type']}" for v in drc.get("violations", []))
    if planes_only:
        print(f"planes only: {open_now} of {total} connections open, {sum(v for k, v in open_by_net.items() if k in supply)} of them supply; "
              f"supply nets still open: { {k: v for k, v in open_by_net.most_common() if k in supply} }; DRC {dict(kinds)}")
        return
    seg = [t for t in board.GetTracks() if t.Type() != pcbnew.PCB_VIA_T]
    res = {
        "router": "gridroute.c (this repository)" if source == "grid" else "Freerouting 2.1.0",
        "board": str(out.relative_to(ROOT)) if out.is_relative_to(ROOT) else None,   # None: left in the work directory
        "connections_total": total, "connections_made": total - open_now, "connections_open": open_now,
        "copper_pieces_reaching_no_pad": sum(loose.values()),
        "supply_connections_total": sum(v for k, v in before.items() if k in supply),
        "signal_connections_total": sum(v for k, v in before.items() if k not in supply),
        "open_after_signal_routing_only": after_signals,
        "open_power_and_ground": sum(v for k, v in open_by_net.items() if k in supply),
        "open_signal": sum(v for k, v in open_by_net.items() if k not in supply),
        "nets_with_open_connections": len(open_by_net),
        "open_by_net": dict(open_by_net.most_common(60)),
        "track_segments": len(seg), "track_length_mm": round(sum(MM(t.GetLength()) for t in seg), 1),
        "signal_vias": len(sig_vias),
        "signal_vias_by_span": dict(collections.Counter(f"{ORDER[min(l)]}-{ORDER[max(l)]}" for _, l in sig_vias).most_common()),
        **({"router_stats": grid["stats"], "router_open_by_net": grid["open"], "supply_links": links} if grid else
           {"fanout_vias_in_ball_grid_pads": len(fan), "fanout_vias_put_back_after_import": fan_added,
            "signal_vias_placed_by_the_router": len(sig_vias) - len(fan),     # signal_vias counts the fan-out vias too
            "fanout_vias_left_out_for_clearance": json.loads((work / "fanout.json").read_text()).get("skipped_for_clearance"),
            "parts_put_back_after_import": moved_back}),
        "vias_in_pads_to_planes": len(plan["vias"]), "vias_placed_off_centre": late, "pads_without_a_via": no_via,
        "rails_routed_as_tracks": plan["track_rails"],
        "plane_regions": len(shapes["polygons"]), "plane_links": shapes["links"], "plane_links_narrow": shapes["narrow_links"],
        "plane_links_through_another_rail": shapes["links_through_another_rail"],
        "rails_left_in_pieces_by_the_shaper": shapes["rails_left_in_pieces"],
        "power_layer_of_rail": layer_of,
        "drc_violations": dict(kinds), "drc_violation_count": sum(kinds.values()),
        "drc_unconnected_items": len(drc.get("unconnected_items", [])),
        "drc_note": "KiCad's report lists rule violations and, apart from them, every open connection as an unconnected item "
                    "(an error in its report); it stops listing a kind at a few hundred entries, so the connection counts above "
                    "come from the connectivity, not from these lists",
    }
    name = "motherboard_routing.json" if source == "grid" else "motherboard_routing_freerouting.json"
    (ROOT / "verification/results" / name).write_text(json.dumps(res, indent=1) + "\n")
    print(json.dumps({k: v for k, v in res.items() if k != "power_layer_of_rail"}, indent=1))


def label(board, open_now: int, total: int, router: str):
    """The placement board's title block and drawing note call it unrouted; the routed copy says what it is instead."""
    tb = board.GetTitleBlock()
    tb.SetComment(0, "MACHINE-ROUTED STUDY - NOT VERIFIED FOR FABRICATION")
    tb.SetComment(1, f"Placed by motherboard/gen/gen_pcb.py, routed by motherboard/gen/route.py ({router})")
    tb.SetComment(2, f"{open_now:,} of {total:,} connections open - no signal- or power-integrity work")
    for item in board.GetDrawings():
        if item.Type() == pcbnew.PCB_TEXT_T and "unrouted placement study" in item.GetText():
            item.SetText(item.GetText().replace("unrouted placement study", "machine-routed study"))


def copper_union(board):
    """Union-find over pads, tracks, vias and filled-zone islands: pads, tracks and vias joined as KiCad's
    connectivity reports them; a via joins a filled zone island of its net if it lies inside it on a layer it
    reaches. Returns find, key, tracks (vias included) and pads."""
    conn = board.GetConnectivity()
    idx = {board.GetLayerID(n): k for k, n in enumerate(ORDER)}
    parent = {}

    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def key(it):
        return (it.Type(), it.m_Uuid.AsString())

    tracks = list(board.GetTracks())
    pads = [p for p in board.GetPads() if p.GetNetCode() > 0]
    for it in tracks + pads:
        find(key(it))
        for q in list(conn.GetConnectedTracks(it)) + list(conn.GetConnectedPads(it)):
            parent[find(key(it))] = find(key(q))
    vias = collections.defaultdict(list)
    for t in tracks:
        if t.Type() == pcbnew.PCB_VIA_T:
            vias[t.GetNetCode()].append(t)
    for z in board.Zones():
        if z.GetIsRuleArea():
            continue
        for layer in z.GetLayerSet().Seq():
            ps = z.GetFilledPolysList(layer)
            ps.BuildBBoxCaches()
            for v in vias[z.GetNetCode()]:
                lo, hi = sorted((idx[v.TopLayer()], idx[v.BottomLayer()]))
                if lo <= idx[layer] <= hi:
                    for i in range(ps.OutlineCount()):
                        if ps.Contains(v.GetPosition(), i, v.GetWidth(layer) // 2, True):
                            parent[find(key(v))] = find(("island", z.m_Uuid.AsString(), layer, i))
                            break
    return find, key, tracks, pads


def open_per_net(board, loose=None):
    """Missing connections per net: groups of pads that copper joins, minus one. With `loose` (a Counter), also the
    pieces of track and via copper per net that reach no pad: KiCad's own total counts one more missing link for
    each, and the caller checks that total against the sum of the two."""
    find, key, tracks, pads = copper_union(board)
    groups = collections.defaultdict(set)
    for p in pads:
        groups[p.GetNetname()].add(find(key(p)))
    if loose is not None:
        padded = {find(key(p)) for p in pads}
        for net, roots in collections.Counter((t.GetNetname(), find(key(t))) for t in tracks if find(key(t)) not in padded):
            loose[net] += 1
    return collections.Counter({n: len(g) - 1 for n, g in groups.items() if len(g) > 1})


def drop_nets(text: str, names: set):
    """Remove (net NAME (pins ...)) blocks and the names from class lists, so those pins become plain obstacles."""
    out, i, removed = [], 0, 0
    pat = re.compile(r"\(net\s+(\"[^\"]*\"|[^\s()]+)")
    while True:
        m = pat.search(text, i)
        if not m:
            out.append(text[i:])
            break
        name = m.group(1).strip('"')
        depth, j = 0, m.start()
        while True:
            c = text[j]
            if c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        if name in names:
            out.append(text[i:m.start()])
            removed += 1
        else:
            out.append(text[i:j + 1])
        i = j + 1
    text = "".join(out)

    # class lists: names are bare or quoted, and a quoted name may hold brackets ("unconnected-(J1-NC-Pad3)"),
    # so the list is read token by token up to the first bracket outside quotes
    head = re.compile(r'\(class\s+("[^"]*"|[^\s()]+)')
    tok = re.compile(r'\s*("[^"]*"|[^\s()"]+)')
    out, i = [], 0
    while (m := head.search(text, i)):
        out.append(text[i:m.end()])
        j, keep = m.end(), []
        while (t := tok.match(text, j)):
            if t.group(1).strip('"') not in names or t.group(1) == '""':
                keep.append(t.group(1))
            j = t.end()
        out.append("".join(" " + k for k in keep) + "\n      ")
        i = j + len(text[j:]) - len(text[j:].lstrip())
    out.append(text[i:])
    return "".join(out), removed


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=["plan", "grid", "export", "finish"])
    ap.add_argument("--from", dest="source", choices=["grid", "ses"], default="grid",
                    help="finish from gridroute.c's result (the board of record) or from Freerouting's session file")
    ap.add_argument("--seconds", type=int, default=GRID_SECONDS, help="time the grid router may negotiate")
    ap.add_argument("--crit", type=float, default=LANE_CRIT, help="criticality of the NAND lanes in the grid router (0: none)")
    ap.add_argument("--work", default=str(ROOT / "build/route"))
    ap.add_argument("--planes-only", action="store_true", help="finish without the routed signals, to try the planes alone")
    a = ap.parse_args()
    if a.stage == "finish":
        stage_finish(Path(a.work), a.planes_only, a.source)
    elif a.stage == "grid":
        stage_grid(Path(a.work), a.seconds, a.crit)
    else:
        {"plan": stage_plan, "export": stage_export}[a.stage](Path(a.work))
