#!/usr/bin/env python3
"""Render motherboard/gen/design.py as a KiCad 9 board: outline, 10-layer stack-up, footprints
placed and nets assigned. No copper is routed. Run with the system Python that ships pcbnew.
"""
from __future__ import annotations

import json
import re
import shutil
import sys
import uuid
from pathlib import Path

import pcbnew
from pcbnew import FromMM, ToMM, VECTOR2I

import design as d
import subprocess

# KiCad gives every item a random UUID and saves the board and footprints in UUID order: seeded,
# the same design gives the same files from one run to the next.
pcbnew.KIID.SeedGenerator(459)

import gen_sch
from gen_sch import uid

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "kicad")
OX, OY = 100.0, 50.0                    # position of the board's top-left corner on the KiCad page
KLIB = Path("/usr/share/kicad/footprints")
MARGIN = 0.15                           # courtyard margin around generated footprints, mm


def xy(x, y):
    return VECTOR2I(FromMM(x), FromMM(y))


def add_rect(fp, layer, w, h, width=0.05):
    s = pcbnew.PCB_SHAPE(fp, pcbnew.SHAPE_T_RECT)
    s.SetStart(xy(-w / 2, -h / 2))
    s.SetEnd(xy(w / 2, h / 2))
    s.SetLayer(layer)
    s.SetWidth(FromMM(width))
    fp.Add(s)


def add_pad(fp, num, x, y, w, h, round_=False):
    pad = pcbnew.PAD(fp)
    pad.SetNumber(num)
    pad.SetAttribute(pcbnew.PAD_ATTRIB_SMD)
    pad.SetLayerSet(pad.SMDMask())
    pad.SetShape(pcbnew.F_Cu, pcbnew.PAD_SHAPE_CIRCLE if round_ else pcbnew.PAD_SHAPE_ROUNDRECT)
    if not round_:
        pad.SetRoundRectRadiusRatio(pcbnew.F_Cu, 0.2)
    pad.SetSize(pcbnew.F_Cu, xy(w, h))
    pad.SetPosition(xy(x, y))
    fp.Add(pad)


def build_fp(board, part):
    """Generated land patterns. Grids, connectors and contacts are placeholders unless the part is custom."""
    k = part.fp
    fp = pcbnew.FOOTPRINT(board)
    fp.SetFPID(pcbnew.LIB_ID("strata", d.fp_name(part).split(":")[1]))
    fp.SetAttributes(pcbnew.FP_SMD)
    if k[0] == "grid":
        _, rows, cols, pitch, pad, bw, bh = k
        names = d.ball_names(rows, cols)
        for r in range(rows):
            for c in range(cols):
                add_pad(fp, names[r * cols + c], (c - (cols - 1) / 2) * pitch, (r - (rows - 1) / 2) * pitch, pad, pad, True)
        w, h = bw, bh
        fp.SetLibDescription(f"Pad grid {rows}x{cols}, pitch {pitch} mm, body {bw}x{bh} mm")
    elif k[0] == "chip":
        _, bl, bw, pl = k
        for n, sx in (("1", -1), ("2", 1)):
            add_pad(fp, n, sx * (bl - pl) / 2, 0, pl, bw * 0.9)
        w, h = bl, bw
        fp.SetLibDescription(f"Two-terminal chip component, body {bl}x{bw} mm")
    elif k[0] == "b2b":
        _, n, pitch = k
        half = n // 2
        for i in range(n):
            col, row = i % half, i // half
            add_pad(fp, str(i + 1), (col - (half - 1) / 2) * pitch, -1.0 if row == 0 else 1.0, 0.2, 0.6)
        w, h = (half - 1) * pitch + 2.2, 2.6
        for name, sx in (("MP1", -1), ("MP2", 1)):
            add_pad(fp, name, sx * (w / 2 - 0.3), 0, 0.4, 1.2)
        fp.SetLibDescription(f"PLACEHOLDER board-to-board connector, {n} contacts at {pitch} mm; replace with the vendor land pattern")
    elif k[0] == "batt":
        add_pad(fp, "P1", -3.0, 0, 2.0, 1.8)
        add_pad(fp, "P2", 3.0, 0, 2.0, 1.8)
        for i in range(4):
            add_pad(fp, str(i + 1), (i - 1.5) * 0.7, 0, 0.35, 1.2)
        w, h = 8.6, 2.6
        fp.SetLibDescription("PLACEHOLDER battery connector, 2 power blades + 4 signals; replace with the vendor land pattern")
    elif k[0] == "tp":
        add_pad(fp, "1", 0, 0, k[1], k[1], True)
        w = h = k[1] + 0.2
        fp.SetLibDescription(f"Test point, {k[1]} mm pad")
    elif k[0] == "pad":
        add_pad(fp, "1", 0, 0, k[1], k[2])
        w, h = k[1], k[2]
        fp.SetLibDescription(f"Contact landing pad {k[1]}x{k[2]} mm")
    add_rect(fp, pcbnew.F_Fab, w, h)
    add_rect(fp, pcbnew.F_CrtYd, w + 2 * MARGIN, h + 2 * MARGIN)
    return fp


def courtyard(fp):
    bb = fp.GetCourtyard(pcbnew.F_CrtYd).BBox()
    if bb.GetWidth() <= 0:
        bb = fp.GetBoundingBox(False)
    return ToMM(bb.GetWidth()), ToMM(bb.GetHeight())


def stackup_text():
    rows = ['(layer "F.SilkS" (type "Top Silk Screen"))', '(layer "F.Paste" (type "Top Solder Paste"))',
            '(layer "F.Mask" (type "Top Solder Mask") (thickness 0.015))']
    n = 0
    for name, kind, t in d.STACKUP:
        if kind == "copper":
            rows.append(f'(layer "{name}" (type "copper") (thickness {t}))')
        else:
            n += 1
            rows.append(f'(layer "dielectric {n}" (type "prepreg") (thickness {t}) (material "HDI prepreg") '
                        f'(epsilon_r {d.DIELECTRIC["epsilon_r"]}) (loss_tangent {d.DIELECTRIC["loss_tangent"]}))')
    rows += ['(layer "B.Mask" (type "Bottom Solder Mask") (thickness 0.015))', '(layer "B.Paste" (type "Bottom Solder Paste"))',
             '(layer "B.SilkS" (type "Bottom Silk Screen"))', '(copper_finish "ENIG")', "(dielectric_constraints yes)"]
    return "(stackup\n\t\t\t" + "\n\t\t\t".join(rows) + "\n\t\t)"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    board = pcbnew.BOARD()
    board.SetCopperLayerCount(10)
    ds = board.GetDesignSettings()
    ds.SetBoardThickness(FromMM(0.65))
    tb = board.GetTitleBlock()
    tb.SetTitle("Strata One main board")
    tb.SetRevision("0.1")
    tb.SetCompany("Strata One")
    tb.SetComment(0, "UNROUTED PLACEMENT STUDY - NOT VERIFIED FOR FABRICATION")
    tb.SetComment(1, "Generated from motherboard/gen/design.py")

    pts = [(d.NOTCH_W, 0), (d.BOARD_W, 0), (d.BOARD_W, d.BOARD_H), (0, d.BOARD_H), (0, d.NOTCH_H), (d.NOTCH_W, d.NOTCH_H)]
    for a, b in zip(pts, pts[1:] + pts[:1]):
        s = pcbnew.PCB_SHAPE(board, pcbnew.SHAPE_T_SEGMENT)
        s.SetStart(xy(OX + a[0], OY + a[1]))
        s.SetEnd(xy(OX + b[0], OY + b[1]))
        s.SetLayer(pcbnew.Edge_Cuts)
        s.SetWidth(FromMM(0.05))
        board.Add(s)
    note = pcbnew.PCB_TEXT(board)
    note.SetText("Strata One main board rev 0.1 - unrouted placement study - placeholder land patterns - not for fabrication")
    note.SetLayer(pcbnew.Cmts_User)
    note.SetPosition(xy(OX + d.BOARD_W / 2, OY + d.BOARD_H + 3))
    note.SetTextSize(xy(1.0, 1.0))
    board.Add(note)

    libdir = OUT / "strata.pretty"
    shutil.rmtree(libdir, ignore_errors=True)
    io = pcbnew.PCB_IO_MGR.PluginFind(pcbnew.PCB_IO_MGR.KICAD_SEXP)
    libdir.mkdir()                                          # a .pretty library is a directory of .kicad_mod files
    saved, nets, fps = set(), {}, {}
    for name in d.nets():
        nets[name] = pcbnew.NETINFO_ITEM(board, name)
        board.Add(nets[name])

    for part in d.PARTS.values():
        if part.fp[0] == "lib":
            fp = pcbnew.FootprintLoad(str(KLIB / f"{part.fp[1]}.pretty"), part.fp[2])
            fp.SetFPID(pcbnew.LIB_ID(part.fp[1], part.fp[2]))
        else:
            fp = build_fp(board, part)
            if d.fp_name(part) not in saved:
                saved.add(d.fp_name(part))
                fp.SetReference("REF**")
                fp.SetValue(d.fp_name(part).split(":")[1])
                io.FootprintSave(str(libdir), fp)
        fp.SetReference(part.ref)
        fp.SetValue(part.value)
        for t in (fp.Reference(), fp.Value()):
            t.SetLayer(pcbnew.F_Fab)
            t.SetTextSize(xy(0.3, 0.3))
            t.SetTextThickness(FromMM(0.05))
            t.SetVisible(False)
        fp.SetLibDescription(part.desc)
        sheet = uid("sheet", part.sheet)
        fp.SetPath(pcbnew.KIID_PATH(f"/{sheet}/{uid('sym', part.ref, 1)}"))
        fp.SetSheetname(f"/{part.sheet}/")
        fp.SetSheetfile(f"{part.sheet}.kicad_sch")
        pinmap = {num: net for num, _n, _e, net in part.pins}
        for pad in fp.Pads():
            net = pinmap.get(pad.GetNumber())
            if net:
                pad.SetNet(nets[net])
        board.Add(fp)
        fps[part.ref] = fp

    def put(part, x, y):
        fp = fps[part.ref]
        fp.SetPosition(xy(OX + x, OY + y))
        if part.rot:
            fp.SetOrientationDegrees(part.rot)
        if part.side == "B":
            fp.Flip(fp.GetPosition(), pcbnew.FLIP_DIRECTION_LEFT_RIGHT)

    # KiCad gives every unconnected pin a net named "unconnected-(...)" and expects the pad to carry it.
    # Those names (and only those) are read back from KiCad's own netlist export; real nets come from design.py.
    tmp = OUT / "_netlist.tmp"
    subprocess.run(["kicad-cli", "sch", "export", "netlist", "--format", "kicadsexpr", "-o", str(tmp), str(OUT / f"{d.PROJECT}.kicad_sch")],
                   check=True, capture_output=True)
    for name, ref, padnum in re.findall(r'\(name "(unconnected-[^"]+)"\)[^\n]*\n\s*\(node \(ref "([^"]+)"\) \(pin "([^"]+)"\)', tmp.read_text()):
        net = pcbnew.NETINFO_ITEM(board, name)
        board.Add(net)
        for pad in fps[ref].Pads():
            if pad.GetNumber() == padnum:
                pad.SetNet(net)
    tmp.unlink()

    overflow, usage = [], {}
    for part in d.PARTS.values():
        if part.pos:
            put(part, *part.pos)
    state = {r: {"x": v[1], "y": v[2], "rowh": 0.0, "used": 0.0, "n": 0} for r, v in d.REGIONS.items()}

    def try_place(rname, w, h, gap=0.02):
        side, x0, y0, x1, y1 = d.REGIONS[rname]
        s = state[rname]
        if s["x"] + w > x1 + 1e-6:
            s["x"], s["y"], s["rowh"] = x0, s["y"] + s["rowh"] + gap, 0.0
        if s["y"] + h > y1 + 1e-6 or s["x"] + w > x1 + 1e-6:
            return None
        pos = (s["x"] + w / 2, s["y"] + h / 2)
        s["x"], s["rowh"], s["used"], s["n"] = s["x"] + w + gap, max(s["rowh"], h), s["used"] + w * h, s["n"] + 1
        return side, pos

    for p in d.PARTS.values():
        if not p.region:
            continue
        w, h = courtyard(fps[p.ref])
        for rname in ([p.region] if isinstance(p.region, str) else p.region):
            got = try_place(rname, w, h)
            if got:
                p.side = got[0]
                put(p, *got[1])
                break
        else:
            overflow.append((str(p.region), p.ref))
    for rname, (side, x0, y0, x1, y1) in d.REGIONS.items():
        usage[rname] = {"side": side, "parts": state[rname]["n"], "area_mm2": round((x1 - x0) * (y1 - y0), 1),
                        "courtyard_mm2": round(state[rname]["used"], 1)}
    if overflow:
        from collections import Counter
        raise SystemExit(f"regions too small: {dict(Counter(r for r, _ in overflow))}")

    path = OUT / f"{d.PROJECT}.kicad_pcb"
    pcbnew.SaveBoard(str(path), board)
    text = path.read_text()
    text, n = re.subn(r"\(setup\n", "(setup\n\t\t" + stackup_text() + "\n", text, count=1)
    assert n == 1, "could not insert the stack-up"
    path.write_text(text)
    check = pcbnew.LoadBoard(str(path))                    # the file must load again with the stack-up in place
    gen_sch.OUT = OUT
    gen_sch.write_project()                                # pcbnew replaced the project file with defaults; restore ours
    area = {"F": 0.0, "B": 0.0}
    for part in d.PARTS.values():
        w, h = courtyard(fps[part.ref])
        area[part.side] += w * h
    board_area = d.BOARD_W * d.BOARD_H - d.NOTCH_W * d.NOTCH_H
    summary = {"board_outline_mm": [d.BOARD_W, d.BOARD_H], "camera_notch_mm": [d.NOTCH_W, d.NOTCH_H], "board_area_mm2": board_area,
               "copper_layers": check.GetCopperLayerCount(), "thickness_mm": ToMM(check.GetDesignSettings().GetBoardThickness()),
               "footprints": len(fps), "pads": sum(len(f.Pads()) for f in fps.values()), "nets": len(nets),
               "courtyard_area_mm2": {k: round(v, 1) for k, v in area.items()},
               "courtyard_fill": {k: round(v / board_area, 3) for k, v in area.items()}, "regions": usage,
               "generated_footprints": sorted(saved)}
    (OUT / "placement_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({k: v for k, v in summary.items() if k not in ("regions", "generated_footprints")}))


if __name__ == "__main__":
    main()
