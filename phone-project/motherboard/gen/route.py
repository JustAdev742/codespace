#!/usr/bin/env python3
"""Route the main board as far as it can be done without a layout engineer.

  plan     which power layer each rail goes on, and a via in every ground and power pad down
           to its plane (dropped where two would come too close)
  export   the board for the autorouter, signals only: supply nets taken out, plane layers
           closed to routing, keep-outs where the planned vias cross the signal layers
  finish   the autorouter's result read back, the planned vias added, the power planes shaped
           around every via barrel (planes.py), zones filled, KiCad's design-rule check run,
           and every connection counted by KiCad

What this is not: no impedance control, no length or skew matching, no differential-pair
routing, no return-path or current-density review. Via stacks through several layers stand in
for stacked microvias. The result lives beside the checked placement, not in place of it.

Run with the system Python (pcbnew). Usage: route.py plan|export|finish [--work build/route]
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
    for v in sorted(plan, key=lambda q: (q[2] != "GND", q[5], q[0], q[1])):
        x, y, name, side, target = v[:5]
        v = v[:5]
        sp = span(side, target)
        gx, gy = x // need, y // need
        clash = any(n2 != name and sp & sp2 and (x - x2) ** 2 + (y - y2) ** 2 < need ** 2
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
          f"vias allowed in pads, via spans {', '.join(stacks)}")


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
        shapes = "\n".join(f"      (shape (circle {ORDER[k]} {dia}))" for k in range(a, b + 1))
        blocks.append(f"    (padstack {name}\n{shapes}\n      (attach on)\n    )\n")
    start = text.index("    (padstack " + full.group(1))
    text = text[:start] + "".join(blocks) + text[start:]
    assert f"(via {full.group(1)})" in text
    text = text.replace(f"(via {full.group(1)})", f"(via {full.group(1)} {' '.join(names)})\n    (control (via_at_smd on))")
    text, m = re.subn(r"\(use_via %s\)" % re.escape(full.group(1)), f"(use_via {full.group(1)} {' '.join(names)})", text)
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
    grid = collections.defaultdict(list)                    # (x, y, x2, y2, half width, net, layers)
    for t in board.GetTracks():
        a, e = t.GetStart(), t.GetEnd()
        if t.Type() == pcbnew.PCB_VIA_T:
            layers = span(board.GetLayerName(t.TopLayer()), board.GetLayerName(t.BottomLayer()))
            e = a
        else:
            layers = {ORDER.index(board.GetLayerName(t.GetLayer()))}
        item = (a.x, a.y, e.x, e.y, t.GetWidth(pcbnew.F_Cu) / 2 if t.Type() == pcbnew.PCB_VIA_T else t.GetWidth() / 2, t.GetNetname(), layers)
        for gx in range(min(a.x, e.x) // cell - 1, max(a.x, e.x) // cell + 2):
            for gy in range(min(a.y, e.y) // cell - 1, max(a.y, e.y) // cell + 2):
                grid[(gx, gy)].append(item)

    def clear(x, y, name, layers):
        for x1, y1, x2, y2, half, net, ls in grid[(x // cell, y // cell)]:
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
                grid[(x // cell, y // cell)].append((x, y, x, y, FROM(VIA_D / 2), name, span(side, target)))
                plan["vias"].append([x, y, name, side, target])
                added += 1
                break
        else:
            still[name] += 1
    return added, dict(still)


# --------------------------------------------------------------------------- stage 3
def stage_finish(work: Path, planes_only: bool = False):
    plan = json.loads((work / "plan.json").read_text())
    board = pcbnew.LoadBoard(str(SRC))
    ox, oy = origin(board)
    supply = set(power_nets())
    pnets = supply - set(plan["track_rails"])
    total = open_connections(board)
    before = open_per_net(board)
    assert sum(before.values()) == total, (sum(before.values()), total)
    if not planes_only and not pcbnew.ImportSpecctraSES(board, str(work / "signals.ses")):
        raise SystemExit("could not read the autorouter's session file")
    routed = [t for t in board.GetTracks()]
    after_signals = open_connections(board)
    sig_vias = [(rel(board, t, ox, oy), span(board.GetLayerName(t.TopLayer()), board.GetLayerName(t.BottomLayer())))
                for t in routed if t.Type() == pcbnew.PCB_VIA_T]
    for x, y, name, side, target in plan["vias"]:
        add_via(board, x, y, board.GetNetcodeFromNetname(name), side, target)
    late, no_via = late_vias(board, plan, pnets)
    print(f"vias: {len(plan['vias']) - late} planned in pad centres, {late} more placed off-centre, pads left without one: {no_via}")

    # every barrel that passes through a power layer without belonging to a rail on it is an obstacle there
    layer_of = plan["layer_of"]
    obstacles = {k: [xy for xy, layers in sig_vias if ORDER.index(k) in layers] for k in WIDE}
    for x, y, name, side, target in plan["vias"]:
        for k in WIDE:
            if ORDER.index(k) in span(side, target) and layer_of.get(name) != k:
                obstacles[k].append([round(MM(x) - ox, 4), round(MM(y) - oy, 4)])
    base = json.loads((work / "pads.json").read_text())
    base.update({"layer_of": layer_of, "obstacles": obstacles})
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
    dest = work if planes_only else ROUTED                  # a planes-only trial stays in the work directory
    dest.mkdir(exist_ok=True)
    out = dest / f"{d.PROJECT}-routed.kicad_pcb"
    board.Save(str(out))
    shutil.copy(KICAD / f"{d.PROJECT}.kicad_pro", dest / f"{d.PROJECT}-routed.kicad_pro")

    rep = work / "drc_routed.json"
    subprocess.run(["kicad-cli", "pcb", "drc", "--format", "json", "--severity-all", "-o", str(rep), str(out)],
                   capture_output=True, text=True)
    drc = json.loads(rep.read_text())
    kinds = collections.Counter(f"{v['severity']}:{v['type']}" for v in drc.get("violations", []))
    open_now = open_connections(board)
    open_by_net = open_per_net(board)
    if open_now != sum(open_by_net.values()):
        raise SystemExit(f"KiCad's connectivity counts {open_now} open connections, the per-net count {sum(open_by_net.values())}")
    if planes_only:
        print(f"planes only: {open_now} of {total} connections open, {sum(v for k, v in open_by_net.items() if k in supply)} of them supply; "
              f"supply nets still open: { {k: v for k, v in open_by_net.most_common() if k in supply} }; DRC {dict(kinds)}")
        return
    seg = [t for t in board.GetTracks() if t.Type() != pcbnew.PCB_VIA_T]
    res = {
        "board": str(out.relative_to(ROOT)),
        "connections_total": total, "connections_made": total - open_now, "connections_open": open_now,
        "supply_connections_total": sum(v for k, v in before.items() if k in supply),
        "signal_connections_total": sum(v for k, v in before.items() if k not in supply),
        "open_after_signal_routing_only": after_signals,
        "open_power_and_ground": sum(v for k, v in open_by_net.items() if k in supply),
        "open_signal": sum(v for k, v in open_by_net.items() if k not in supply),
        "nets_with_open_connections": len(open_by_net),
        "open_by_net": dict(open_by_net.most_common(60)),
        "track_segments": len(seg), "track_length_mm": round(sum(MM(t.GetLength()) for t in seg), 1),
        "signal_vias": len(sig_vias), "vias_in_pads_to_planes": len(plan["vias"]), "vias_placed_off_centre": late, "pads_without_a_via": no_via,
        "rails_routed_as_tracks": plan["track_rails"],
        "plane_regions": len(shapes["polygons"]), "plane_links": shapes["links"], "plane_links_narrow": shapes["narrow_links"],
        "plane_links_through_another_rail": shapes["links_through_another_rail"],
        "rails_left_in_pieces_by_the_shaper": shapes["rails_left_in_pieces"],
        "power_layer_of_rail": layer_of,
        "drc_violations": dict(kinds), "drc_violation_count": sum(kinds.values()),
        "drc_note": "KiCad stops listing a kind of violation at a few hundred entries; the connection counts above do not come from that list",
    }
    (ROOT / "verification/results/motherboard_routing.json").write_text(json.dumps(res, indent=1) + "\n")
    print(json.dumps({k: v for k, v in res.items() if k != "power_layer_of_rail"}, indent=1))


def open_per_net(board):
    """Missing connections per net: groups of pads that copper joins, minus one.

    Pads, tracks and vias are joined as KiCad's connectivity reports them; a via joins a filled zone island of
    its net if it lies inside it on a layer it reaches. The caller checks the sum against KiCad's own total.
    """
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
    groups = collections.defaultdict(set)
    for p in pads:
        groups[p.GetNetname()].add(find(key(p)))
    return collections.Counter({n: len(g) - 1 for n, g in groups.items() if len(g) > 1})


def drop_nets(text: str, names: set):
    """Remove (net NAME (pins ...)) blocks and the names from class lists, so those pins become plain obstacles."""
    out, i, removed = [], 0, 0
    pat = re.compile(r"\(net\s+(\"[^\"]*\"|\S+)")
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

    def fix_class(m):
        head, body = m.group(1), m.group(2)
        toks = re.findall(r"\"[^\"]*\"|\S+", body)
        keep = [t for t in toks if t.strip('"') not in names]
        return head + " " + " ".join(keep) + "\n      "
    text = re.sub(r"(\(class\s+\S+(?:\s+\"\")?)([^()]*)", fix_class, text)
    return text, removed


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=["plan", "export", "finish"])
    ap.add_argument("--work", default=str(ROOT / "build/route"))
    ap.add_argument("--planes-only", action="store_true", help="finish without the routed signals, to try the planes alone")
    a = ap.parse_args()
    if a.stage == "finish":
        stage_finish(Path(a.work), a.planes_only)
    else:
        {"plan": stage_plan, "export": stage_export}[a.stage](Path(a.work))
