#!/usr/bin/env python3
"""Match the delays of the routed board's NAND byte lanes with serpentines.

Each of the eight ONFI channels has a byte lane of ten nets (DQ0-DQ7, DQS_P, DQS_N) that a 2400 MT/s
interface wants matched to a few picoseconds (motherboard/README.md, "Signal integrity"). gridroute.c
routes these nets as delay-critical, so they keep near their shortest paths, but a lane's members
still come out millimetres apart: their balls are at different distances and they leave the ball grids
by different escapes and layers. This step measures each net's delay along its routed path, takes the
slowest net of each lane as the lane's target, and adds serpentine bumps to the others until they
reach it or no room is left. The read-enable pair of each channel (RE_P, RE_N) is matched within the
pair the same way.

  delay   per layer, from si/results/impedance.json: an outer-layer line runs partly in air and is
          faster than an inner one, so lanes are matched in picoseconds, not millimetres. A via barrel
          counts as inner line over the height the signal crosses.
  space   each signal layer rasterised at 10 um. A bump keeps CLEAR_OTHER from other nets' copper,
          GAP_SELF from its own net's copper, and nothing lies inside it.
  bumps   one-sided, legs P apart, 45-degree corners; inner layers first (a stripline serpentine has
          no far-end crosstalk between its legs), then the outer layers.
  check   KiCad's design-rule check before and after: no new violation and no connection lost, or the
          tuned board is not saved.

What this is not: the packages' own pin delays are left out (the parts are placeholders, with no
package length data), the legs' coupling is held small by spacing rather than simulated, and the
command and address signals (single data rate) are not matched. Where a lane runs as a bus at 0.1 mm
pitch there is no room for a bump, so most lanes stay far outside a few picoseconds; the residual is
what the channel PHY's per-bit deskew has to absorb (memory/strata-architecture.md, section 3.1).

Run with the system Python (pcbnew), after route.py finish. Usage: tune.py [--board FILE] [--out FILE]
"""
from __future__ import annotations

import argparse
import collections
import heapq
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pcbnew

import design as d

# KiCad gives every new track a UUID and saves in UUID order: seeded, the same board gives the same file.
pcbnew.KIID.SeedGenerator(1640)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ROUTED = HERE.parent / "kicad/routed" / f"{d.PROJECT}-routed.kicad_pcb"
RESULT = ROOT / "verification/results/nand_length_matching.json"
MM, FROM = pcbnew.ToMM, pcbnew.FromMM

ORDER = ["F.Cu"] + [f"In{k}.Cu" for k in range(1, 9)] + ["B.Cu"]
SIGNAL = ["F.Cu", "In2.Cu", "In7.Cu", "B.Cu"]
LANE = [f"DQ{i}" for i in range(8)] + ["DQS_P", "DQS_N"]
CHANNELS = 8
MARK = "NAND lanes delay-matched by motherboard/gen/tune.py"

W = d.RULES["min_track_width"]                 # the NAND nets' width
CLEAR = d.RULES["min_clearance"]
CLEAR_OTHER = 2 * CLEAR                        # bump to other nets' copper: twice the board minimum, to hold coupling down (--clear-other)
GAP_SELF = 0.15                                # bump legs to each other and to their own net: three heights above the plane
E = 0.05                                       # 45-degree chamfer at every corner
P = W + GAP_SELF                               # leg pitch
A_MIN, A_MAX = 2 * E, 1.0                      # bump height, centre line to centre line
LOSS = (8 - 4 * math.sqrt(2)) * E              # a bump of height A adds 2A - LOSS: its four chamfers cut corners
RES = 0.01                                     # raster cell, mm
STEP = RES / 2                                 # sampling step along and across a baseline
SLACK = 1.25 * RES                             # stamps grow by this, so that a free sample means free copper
TOL_PS = 0.25                                  # a net this close to its target is left alone
COL_E, COL_P = round(E / STEP), round(P / STEP)


def delays():
    imp = json.loads((HERE.parent / "si/results/impedance.json").read_text())
    inner, outer = imp["delay_ps_per_mm"], imp["outer_microstrip_50um_delay_ps_per_mm"]
    return {L: (inner if L.startswith("In") else outer) for L in ORDER}, inner


def layer_z():
    """Height of each copper layer's middle above the top surface, mm."""
    z, out = 0.0, {}
    for name, kind, t in d.STACKUP:
        if kind == "copper":
            out[name] = z + t / 2
        z += t
    return out


PER_MM, VIA_PER_MM = delays()
Z = layer_z()


def pads_by_net(board):
    out = collections.defaultdict(list)
    for p in board.GetPads():
        if p.GetNetCode() > 0:
            out[p.GetNetCode()].append(p)
    return out


def measure(board, code, pads):
    """The routed path between a two-pad net's pads: delay (ps), millimetres by layer and in vias, the segments
    on the path and the length of any track off it. None if the pads are not joined."""
    items = [t.Cast() for t in board.TracksInNet(code)]          # TracksInNet hands back the base class
    segs = [t for t in items if t.Type() == pcbnew.PCB_TRACE_T]
    vias = [t for t in items if t.Type() == pcbnew.PCB_VIA_T]
    adj = collections.defaultdict(list)

    def link(a, b, ps, mm, layer, seg):
        adj[a].append((b, ps, mm, layer, seg))
        adj[b].append((a, ps, mm, layer, seg))

    for s in segs:
        layer, mm = board.GetLayerName(s.GetLayer()), MM(s.GetLength())
        link((layer, s.GetStart().x, s.GetStart().y), (layer, s.GetEnd().x, s.GetEnd().y), mm * PER_MM[layer], mm, layer, s)
    for v in vias:
        lo, hi = sorted((ORDER.index(board.GetLayerName(v.TopLayer())), ORDER.index(board.GetLayerName(v.BottomLayer()))))
        x, y, r = v.GetPosition().x, v.GetPosition().y, v.GetWidth(v.TopLayer()) // 2
        for i in range(lo, hi):
            dz = Z[ORDER[i + 1]] - Z[ORDER[i]]
            link((ORDER[i], x, y), (ORDER[i + 1], x, y), dz * VIA_PER_MM, dz, "via", None)
        for node in list(adj):                                    # a track that ends inside the via pad, off its centre
            if node[0] in ORDER[lo:hi + 1] and node[1:] != (x, y) and math.hypot(node[1] - x, node[2] - y) <= r:
                link(node, (node[0], x, y), 0.0, 0.0, "pad", None)
    ends, nodes = [], list(adj)
    for p in pads:
        pn = ("pad", p.GetParentFootprint().GetReference(), p.GetNumber())
        ends.append(pn)
        for node in nodes:
            if p.IsOnLayer(board.GetLayerID(node[0])) and p.HitTest(pcbnew.VECTOR2I(node[1], node[2])):
                link(pn, node, 0.0, 0.0, "pad", None)
    if len(ends) != 2:
        raise SystemExit(f"{board.GetNetsByNetcode()[code].GetNetname()}: {len(ends)} pads, expected two")
    dist, prev, heap, n = {ends[0]: 0.0}, {}, [(0.0, 0, ends[0])], 1
    while heap:
        du, _, u = heapq.heappop(heap)
        if u == ends[1]:
            break
        if du > dist[u]:
            continue
        for v, ps, mm, layer, seg in adj[u]:
            if du + ps < dist.get(v, math.inf) - 1e-9:
                dist[v], prev[v] = du + ps, (u, mm, layer, seg)
                heapq.heappush(heap, (du + ps, n, v))
                n += 1
    if ends[1] not in dist:
        return None
    mm_by, on_path, v = collections.Counter(), [], ends[1]
    while v != ends[0]:
        v, mm, layer, seg = prev[v]
        mm_by[layer] += mm
        if seg is not None:
            on_path.append(seg)
    return {"ps": dist[ends[1]], "mm": mm_by, "segs": on_path,
            "off_path_mm": sum(MM(s.GetLength()) for s in segs) - sum(MM(s.GetLength()) for s in on_path)}


def seg_dist(X, Y, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return np.hypot(X - ax, Y - ay)
    t = np.clip(((X - ax) * dx + (Y - ay) * dy) / l2, 0.0, 1.0)
    return np.hypot(X - (ax + t * dx), Y - (ay + t * dy))


def poly_dist(X, Y, pts):
    """Distance to a closed polygon, 0 inside it."""
    dist, inside = np.full(X.shape, np.inf), np.zeros(X.shape, bool)
    for k in range(len(pts)):
        (ax, ay), (bx, by) = pts[k], pts[(k + 1) % len(pts)]
        dist = np.minimum(dist, seg_dist(X, Y, ax, ay, bx, by))
        if ay != by:
            inside ^= ((ay > Y) != (by > Y)) & (X < (bx - ax) * (Y - ay) / (by - ay) + ax)
    dist[inside] = 0.0
    return dist


class Space:
    """The signal layers rasterised: each cell counts the stamps that cover it, and a sample is free where the count
    is 0. A stamp is an item grown by the distance a serpentine's centre line must keep from it."""

    def __init__(self, x0, y0, x1, y1):
        self.x0, self.y0 = x0, y0
        self.nx, self.ny = int(math.ceil((x1 - x0) / RES)), int(math.ceil((y1 - y0) / RES))
        self.g = {layer: np.zeros((self.ny, self.nx), np.uint8) for layer in SIGNAL}

    def stamp(self, layer, shape, r, sign=1):
        kind = shape[0]
        if kind == "seg":
            _, ax, ay, bx, by = shape
            box = (min(ax, bx), max(ax, bx), min(ay, by), max(ay, by))
        elif kind == "circle":
            _, cx, cy = shape
            box = (cx, cx, cy, cy)
        else:
            pts = shape[1]
            box = (min(p[0] for p in pts), max(p[0] for p in pts), min(p[1] for p in pts), max(p[1] for p in pts))
        m = r + SLACK
        i0, i1 = max(0, math.floor((box[0] - m - self.x0) / RES)), min(self.nx, math.ceil((box[1] + m - self.x0) / RES))
        j0, j1 = max(0, math.floor((box[2] - m - self.y0) / RES)), min(self.ny, math.ceil((box[3] + m - self.y0) / RES))
        if i0 >= i1 or j0 >= j1:
            return
        X, Y = np.meshgrid(self.x0 + (np.arange(i0, i1) + 0.5) * RES, self.y0 + (np.arange(j0, j1) + 0.5) * RES)
        if kind == "seg":
            dist = seg_dist(X, Y, ax, ay, bx, by)
        elif kind == "circle":
            dist = np.hypot(X - cx, Y - cy)
        else:
            dist = poly_dist(X, Y, pts)
        hit = (dist <= m).astype(np.uint8)
        view = self.g[layer][j0:j1, i0:i1]
        if sign > 0:
            if int(view.max(initial=0)) >= 250:
                raise SystemExit("raster count overflow")
            view += hit
        else:
            view -= hit

    def heights(self, layer, a, b, n_max):
        """For each sample along the baseline a-b and each side, the height up to which the column is free."""
        (ax, ay), (bx, by) = a, b
        length = math.hypot(bx - ax, by - ay)
        ux, uy = (bx - ax) / length, (by - ay) / length
        us = np.arange(int(length / STEP) + 1) * STEP
        ns = np.arange(0.0, n_max + STEP / 2, STEP)
        out = {}
        for side in (1, -1):
            nx, ny = -uy * side, ux * side
            X = ax + us[:, None] * ux + ns[None, :] * nx
            Y = ay + us[:, None] * uy + ns[None, :] * ny
            i, j = np.floor((X - self.x0) / RES).astype(int), np.floor((Y - self.y0) / RES).astype(int)
            ok = (i >= 0) & (i < self.nx) & (j >= 0) & (j < self.ny)
            blocked = np.ones(X.shape, bool)
            blocked[ok] = self.g[layer][j[ok], i[ok]] > 0
            first = np.where(blocked.any(axis=1), blocked.argmax(axis=1), len(ns))
            out[side] = np.where(first == 0, -1.0, ns[np.maximum(first - 1, 0)])
        return us, out


def plan_bumps(us, h):
    """Most length a row of bumps can add on one baseline: dynamic programming over leg positions, a bump on either
    side, legs P apart and bumps 2P apart, each as tall as its columns allow (A_MAX at most). [(column, side, A)]"""
    win = 2 * COL_E + COL_P + 1                                # a bump's columns, chamfers included
    k_count = len(us)
    if k_count < win:
        return []
    best_a = np.full(k_count, -1.0)
    best_s = np.zeros(k_count, int)
    for side in (1, -1):
        m = np.lib.stride_tricks.sliding_window_view(h[side], win).min(axis=1)  # m[i]: columns i .. i + win - 1
        a = np.full(k_count, -1.0)
        a[COL_E:COL_E + len(m)] = m                            # leg at column k uses k - COL_E .. k + COL_P + COL_E
        a = np.minimum(a, A_MAX)
        better = a > best_a
        best_a[better], best_s[better] = a[better], side
    gain = np.where(best_a >= A_MIN, 2 * best_a - LOSS, -1.0)
    f = np.zeros(k_count + 2 * COL_P + 1)
    take = np.zeros(k_count, bool)
    for k in range(k_count - 1, -1, -1):
        f[k] = f[k + 1]
        if gain[k] > 0 and gain[k] + f[k + 2 * COL_P] > f[k]:
            f[k], take[k] = gain[k] + f[k + 2 * COL_P], True
    out, k = [], 0
    while k < k_count:
        if take[k]:
            out.append((k, int(best_s[k]), float(best_a[k])))
            k += 2 * COL_P
        else:
            k += 1
    return out


def fit(bumps, need):
    """The bumps, lowered or left out, so that together they add `need` mm (as nearly as the smallest bump allows)."""
    order = sorted(bumps, key=lambda b: -b[2])
    chosen, total = [], 0.0
    for b in order:
        if total >= need:
            break
        chosen.append(list(b))
        total += 2 * b[2] - LOSS
    excess = total - need
    for b in reversed(chosen):                                 # lower the smallest bumps first
        if excess <= 1e-9:
            break
        cut = min(excess, 2 * (b[2] - A_MIN))
        b[2] -= cut / 2
        excess -= cut
    return sorted((tuple(b) for b in chosen), key=lambda b: b[0])


def serpentine(a_nm, b_nm, us, bumps):
    """Polyline from a to b (KiCad units, nm) along the baseline with the bumps on it. The ends are the baseline's own
    end points, exactly: pcbnew.FromMM truncates, and a track end one nanometre off is not joined."""
    (ax, ay), (bx, by) = (MM(a_nm[0]), MM(a_nm[1])), (MM(b_nm[0]), MM(b_nm[1]))
    length = math.hypot(bx - ax, by - ay)
    ux, uy = (bx - ax) / length, (by - ay) / length
    pts = [(0.0, 0.0)]
    for k, side, h in bumps:
        u = float(us[k])
        pts += [(u - E, 0), (u, side * E), (u, side * (h - E)), (u + E, side * h), (u + P - E, side * h), (u + P, side * (h - E)),
                (u + P, side * E), (u + P + E, 0)]
    pts.append((length, 0.0))
    out = [tuple(a_nm)]
    for u, n in pts[1:-1]:
        q = (round((ax + u * ux - n * uy) * 1e6), round((ay + u * uy + n * ux) * 1e6))
        if q != out[-1]:
            out.append(q)
    if out[-1] == tuple(b_nm):
        out.pop()
    return out + [tuple(b_nm)]


class Tuner:
    def __init__(self, board):
        self.board = board
        self.pads = pads_by_net(board)
        self.width = W

    def lanes(self):
        names = {str(n) for n in self.board.GetNetsByName().keys()}
        out = []
        for ch in range(CHANNELS):
            lane = [f"ND{ch}_{s}" for s in LANE]
            out.append(("byte lane", f"ND{ch}", [n for n in lane if n in names]))
        for ch in range(CHANNELS):
            pair = [f"ND{ch}_RE_P", f"ND{ch}_RE_N"]
            out.append(("read-enable pair", f"ND{ch}", [n for n in pair if n in names]))
        return out

    def item_shapes(self, it):
        """(layer, shape, size) for each signal layer an item has copper on; size is the copper's own reach."""
        b = self.board
        if it.Type() == pcbnew.PCB_TRACE_T:
            layer = b.GetLayerName(it.GetLayer())
            if layer not in SIGNAL:
                return []
            return [(layer, ("seg", MM(it.GetStart().x), MM(it.GetStart().y), MM(it.GetEnd().x), MM(it.GetEnd().y)), MM(it.GetWidth()) / 2)]
        if it.Type() == pcbnew.PCB_VIA_T:
            lo, hi = sorted((ORDER.index(b.GetLayerName(it.TopLayer())), ORDER.index(b.GetLayerName(it.BottomLayer()))))
            # the pad's reach plus CLEAR_OTHER covers the hole's own rule (drill / 2 + min_hole_clearance) too
            r = MM(it.GetWidth(it.TopLayer())) / 2
            assert r + CLEAR_OTHER >= MM(it.GetDrillValue()) / 2 + d.RULES["min_hole_clearance"]
            return [(L, ("circle", MM(it.GetPosition().x), MM(it.GetPosition().y)), r)
                    for L in ORDER[lo:hi + 1] if L in SIGNAL]
        out = []
        for L in SIGNAL:
            lid = b.GetLayerID(L)
            if it.IsOnLayer(lid):
                poly = it.GetEffectivePolygon(lid, pcbnew.ERROR_OUTSIDE)
                ol = poly.Outline(0)
                pts = [(MM(ol.CPoint(i).x), MM(ol.CPoint(i).y)) for i in range(ol.PointCount())]
                out.append((L, ("poly", pts), 0.0))
        return out

    def build_space(self, lane_codes):
        b = self.board
        xs, ys = [], []
        for code in lane_codes:
            for t in b.TracksInNet(code):
                for p in (t.GetStart(), t.GetEnd()):
                    xs.append(MM(p.x))
                    ys.append(MM(p.y))
        m = A_MAX + 1.0
        e = b.GetBoardEdgesBoundingBox()
        x0, x1 = max(MM(e.GetLeft()), min(xs) - m), min(MM(e.GetRight()), max(xs) + m)
        y0, y1 = max(MM(e.GetTop()), min(ys) - m), min(MM(e.GetBottom()), max(ys) + m)
        self.space = Space(x0, y0, x1, y1)
        self.records = collections.defaultdict(list)          # net code -> [(item uuid, layer, shape, size)]
        for t in b.GetTracks():
            for layer, shape, size in self.item_shapes(t):
                self.space.stamp(layer, shape, size + CLEAR_OTHER + W / 2)
                if t.GetNetCode() in lane_codes:
                    self.records[t.GetNetCode()].append((t.m_Uuid.AsString(), layer, shape, size))
        for p in b.GetPads():
            for layer, shape, size in self.item_shapes(p):
                self.space.stamp(layer, shape, size + CLEAR_OTHER + W / 2)
                if p.GetNetCode() in lane_codes:
                    self.records[p.GetNetCode()].append(("pad", layer, shape, size))
        outline = pcbnew.SHAPE_POLY_SET()
        b.GetBoardPolygonOutlines(outline)
        for i in range(outline.OutlineCount()):
            ol = outline.Outline(i)
            n = ol.PointCount()
            for k in range(n):
                p, q = ol.CPoint(k), ol.CPoint((k + 1) % n)
                for layer in SIGNAL:
                    self.space.stamp(layer, ("seg", MM(p.x), MM(p.y), MM(q.x), MM(q.y)), d.RULES["min_copper_edge_clearance"] + W / 2)
        for z in b.Zones():
            for layer in SIGNAL:
                if not z.IsOnLayer(b.GetLayerID(layer)):
                    continue
                if z.GetIsRuleArea() and not z.GetDoNotAllowTracks():
                    continue
                ol = z.Outline().Outline(0)
                pts = [(MM(ol.CPoint(i).x), MM(ol.CPoint(i).y)) for i in range(ol.PointCount())]
                self.space.stamp(layer, ("poly", pts), W / 2 + (0 if z.GetIsRuleArea() else CLEAR_OTHER))

    def restamp(self, code, frm, to):
        """Move a net's stamps from one reach to the other (foreign: CLEAR_OTHER, own: GAP_SELF)."""
        for _, layer, shape, size in self.records[code]:
            self.space.stamp(layer, shape, size + frm + W / 2, -1)
            self.space.stamp(layer, shape, size + to + W / 2, 1)

    def lengthen(self, code, name, need_ps, report):
        """Add bumps to net `code` worth need_ps; returns what was added (ps)."""
        b = self.board
        self.restamp(code, CLEAR_OTHER, GAP_SELF)
        path = measure(b, code, self.pads[code])
        cand = [s for s in path["segs"] if b.GetLayerName(s.GetLayer()) in SIGNAL and MM(s.GetLength()) >= P + 2 * E + 2 * STEP]
        cand.sort(key=lambda s: (not b.GetLayerName(s.GetLayer()).startswith("In"), -s.GetLength(), s.GetStart().x, s.GetStart().y))
        added = 0.0
        for s in cand:
            left = need_ps - added
            if left <= TOL_PS:
                break
            layer = b.GetLayerName(s.GetLayer())
            a, z = (MM(s.GetStart().x), MM(s.GetStart().y)), (MM(s.GetEnd().x), MM(s.GetEnd().y))
            uid = s.m_Uuid.AsString()
            rec = [r for r in self.records[code] if r[0] == uid]
            for _, L, shape, size in rec:
                self.space.stamp(L, shape, size + GAP_SELF + W / 2, -1)
            us, h = self.space.heights(layer, a, z, A_MAX + STEP)
            bumps = plan_bumps(us, h)
            cap = sum(2 * x[2] - LOSS for x in bumps)
            want = left / PER_MM[layer]
            if cap < 2 * A_MIN - LOSS - 1e-9:
                for _, L, shape, size in rec:
                    self.space.stamp(L, shape, size + GAP_SELF + W / 2, 1)
                continue
            bumps = fit(bumps, min(cap, max(want, 2 * A_MIN - LOSS)))
            pts = serpentine((s.GetStart().x, s.GetStart().y), (s.GetEnd().x, s.GetEnd().y), us, bumps)
            old_mm, width, lid = MM(s.GetLength()), s.GetWidth(), s.GetLayer()
            self.records[code] = [r for r in self.records[code] if r[0] != uid]
            b.Remove(s)
            new_mm = 0.0
            for p, q in zip(pts, pts[1:]):
                t = pcbnew.PCB_TRACK(b)
                t.SetStart(pcbnew.VECTOR2I(*p))
                t.SetEnd(pcbnew.VECTOR2I(*q))
                t.SetWidth(width)
                t.SetLayer(lid)
                t.SetNetCode(code)
                b.Add(t)
                new_mm += MM(t.GetLength())
                for L, shape, size in self.item_shapes(t):
                    self.space.stamp(L, shape, size + GAP_SELF + W / 2, 1)
                    self.records[code].append((t.m_Uuid.AsString(), L, shape, size))
            added += (new_mm - old_mm) * PER_MM[layer]
            report["bumps"] += len(bumps)
            report["added_mm"][layer] = round(report["added_mm"].get(layer, 0.0) + new_mm - old_mm, 3)
        self.restamp(code, GAP_SELF, CLEAR_OTHER)
        return added

    def run(self):
        b = self.board
        groups = self.lanes()
        codes = {b.GetNetcodeFromNetname(n) for _, _, names in groups for n in names}
        self.build_space(codes)
        results = []
        for kind, ch, names in groups:
            before = {}
            for n in names:
                code = b.GetNetcodeFromNetname(n)
                m = measure(b, code, self.pads[code])
                if m is None:
                    before[n] = None
                    continue
                before[n] = m
            live = [n for n in names if before[n] is not None]
            target = max(before[n]["ps"] for n in live)
            nets = []
            for n in sorted(live, key=lambda n: before[n]["ps"]):
                code = b.GetNetcodeFromNetname(n)
                rep = {"net": n, "bumps": 0, "added_mm": {}}
                need = target - before[n]["ps"]
                if need > TOL_PS:
                    self.lengthen(code, n, need, rep)
                after = measure(b, code, self.pads[code])
                rep.update({
                    "before_ps": round(before[n]["ps"], 2), "after_ps": round(after["ps"], 2),
                    "before_mm": round(sum(v for k, v in before[n]["mm"].items() if k != "via"), 2),
                    "after_mm": round(sum(v for k, v in after["mm"].items() if k != "via"), 2),
                    "outer_layer_share": round(sum(v for k, v in after["mm"].items() if k in ("F.Cu", "B.Cu"))
                                               / sum(v for k, v in after["mm"].items() if k != "via"), 3),
                    "off_path_mm": round(after["off_path_mm"], 3),
                    "short_of_target_ps": round(max(0.0, target - after["ps"]), 2),
                })
                nets.append(rep)
            after_ps = [x["after_ps"] for x in nets]
            before_ps = [x["before_ps"] for x in nets]
            results.append({
                "group": kind, "channel": ch, "target_ps": round(target, 2),
                "spread_before_ps": round(max(before_ps) - min(before_ps), 2),
                "spread_after_ps": round(max(after_ps) - min(after_ps), 2),
                "within_3ps": max(after_ps) - min(after_ps) <= 3.0,
                "open_nets": [n for n in names if before[n] is None],
                "nets": sorted(nets, key=lambda x: names.index(x["net"])),
            })
            print(f"{ch} {kind}: spread {results[-1]['spread_before_ps']:.2f} -> {results[-1]['spread_after_ps']:.2f} ps, "
                  f"{sum(x['bumps'] for x in nets)} bumps")
        return results


def drc(board_path: Path, work: Path, tag: str):
    rep = work / f"drc_{tag}.json"
    subprocess.run(["kicad-cli", "pcb", "drc", "--format", "json", "--severity-all", "-o", str(rep), str(board_path)],
                   capture_output=True, text=True)
    r = json.loads(rep.read_text())
    return collections.Counter(f"{v['severity']}:{v['type']}" for v in r.get("violations", [])), len(r.get("unconnected_items", []))


def unconnected(board):
    board.BuildConnectivity()
    conn = board.GetConnectivity()
    conn.RecalculateRatsnest()
    return conn.GetUnconnectedCount(False)


def main():
    global CLEAR_OTHER
    ap = argparse.ArgumentParser()
    ap.add_argument("--board", default=str(ROUTED))
    ap.add_argument("--out", default=None, help="where to save the tuned board (default: in place)")
    ap.add_argument("--work", default=str(ROOT / "build/route"))
    ap.add_argument("--results", default=str(RESULT))
    ap.add_argument("--clear-other", type=float, default=CLEAR_OTHER, help="mm from a bump to other nets' copper")
    a = ap.parse_args()
    if a.clear_other < CLEAR:
        raise SystemExit(f"--clear-other below the board's {CLEAR} mm clearance")
    CLEAR_OTHER = a.clear_other
    src, work = Path(a.board), Path(a.work)
    out = Path(a.out) if a.out else src
    work.mkdir(parents=True, exist_ok=True)
    board = pcbnew.LoadBoard(str(src))
    if board.GetTitleBlock().GetComment(3).startswith(MARK):
        print(f"{src.name} is already tuned ({board.GetTitleBlock().GetComment(3)}); route.py finish makes an untuned one")
        return 0
    kinds_before, unconn_items_before = drc(src, work, "before_tuning")
    open_before = unconnected(board)
    results = Tuner(board).run()
    open_after = unconnected(board)
    lanes = [r for r in results if r["group"] == "byte lane"]
    pairs = [r for r in results if r["group"] != "byte lane"]
    ok_lanes = sum(r["spread_after_ps"] <= 3.0 for r in lanes)
    tb = board.GetTitleBlock()
    tb.SetComment(3, f"{MARK}: {ok_lanes} of {len(lanes)} byte lanes within 3 ps")
    tmp = work / f"tuned-{src.name}"
    board.Save(str(tmp))
    pro = src.with_suffix(".kicad_pro")
    if pro.exists():
        shutil.copy(pro, tmp.with_suffix(".kicad_pro"))
    (work / "fp-lib-table").write_text('(fp_lib_table\n  (version 7)\n  (lib (name "strata")(type "KiCad")(uri "%s")(options "")'
                                      '(descr "Generated footprints"))\n)\n' % (HERE.parent / "kicad/strata.pretty"))
    kinds_after, unconn_items_after = drc(tmp, work, "after_tuning")
    new = {k: v - kinds_before.get(k, 0) for k, v in kinds_after.items() if v > kinds_before.get(k, 0)}
    res = {
        "method": "delay along each net's routed path (Dijkstra over tracks and via barrels), per-layer delay from "
                  "motherboard/si/results/impedance.json; one-sided 45-degree serpentines placed by dynamic programming in "
                  "the free space of a 10 um raster of each signal layer; KiCad's DRC before and after",
        "board": str(out.relative_to(ROOT)) if out.resolve().is_relative_to(ROOT) else str(out),
        "delay_ps_per_mm": {"inner stripline": PER_MM["In2.Cu"], "outer microstrip": PER_MM["F.Cu"], "via barrel": VIA_PER_MM},
        "rules": {"requirement_ps": 3.0, "requirement_note": "byte lane within +-0.5 mm (+-3 ps) at 2400 MT/s, motherboard/README.md",
                  "tuned_to_within_ps": TOL_PS, "bump_to_other_nets_mm": CLEAR_OTHER, "bump_to_own_net_mm": GAP_SELF,
                  "leg_pitch_mm": P, "chamfer_mm": E, "height_mm": [A_MIN, A_MAX], "track_mm": W},
        "summary": {
            "byte_lanes": len(lanes), "byte_lanes_within_3ps": ok_lanes,
            "worst_byte_lane_spread_before_ps": max(r["spread_before_ps"] for r in lanes),
            "worst_byte_lane_spread_after_ps": max(r["spread_after_ps"] for r in lanes),
            "byte_lane_nets_short_of_target": sum(x["short_of_target_ps"] > 3.0 for r in lanes for x in r["nets"]),
            "read_enable_pairs_within_1ps": sum(r["spread_after_ps"] <= 1.0 for r in pairs),
            "bumps": sum(x["bumps"] for r in results for x in r["nets"]),
            "added_mm": round(sum(v for r in results for x in r["nets"] for v in x["added_mm"].values()), 2),
        },
        "drc": {"violations_before": dict(kinds_before), "violations_after": dict(kinds_after), "new_violations": new,
                "unconnected_items_before": unconn_items_before, "unconnected_items_after": unconn_items_after,
                "connections_open_before": open_before, "connections_open_after": open_after},
        "groups": results,
        "not_included": "package pin delays (placeholder parts), the legs' self-coupling (held small by spacing, not simulated), "
                        "command and address signals",
    }
    Path(a.results).write_text(json.dumps(res, indent=1) + "\n")
    print(json.dumps(res["summary"], indent=1), json.dumps(res["drc"], indent=1))
    if new or open_after != open_before or unconn_items_after != unconn_items_before:
        print("the tuned board breaks a rule or a connection: not saved")
        return 1
    shutil.copy(tmp, out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
