#!/usr/bin/env python3
"""Dump every footprint of the main board with its side and courtyard box, for the mechanical model.

Runs under the Python that has KiCad's pcbnew module (the system python3 here); the CAD
script runs in its own environment and reads the JSON this writes.

Usage: export_placement.py [--board motherboard/kicad/strata-one-mainboard.kicad_pcb] [--out build/mech/placement.json]
"""
import argparse
import json
from pathlib import Path

import pcbnew

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--board", default=str(ROOT / "motherboard/kicad/strata-one-mainboard.kicad_pcb"))
    ap.add_argument("--out", default=str(ROOT / "build/mech/placement.json"))
    a = ap.parse_args()
    b = pcbnew.LoadBoard(a.board)
    edge = b.GetBoardEdgesBoundingBox()
    ox, oy = pcbnew.ToMM(edge.GetLeft()), pcbnew.ToMM(edge.GetTop())
    parts = []
    for fp in b.GetFootprints():
        back = fp.GetLayer() == pcbnew.B_Cu
        bb = fp.GetCourtyard(pcbnew.B_CrtYd if back else pcbnew.F_CrtYd).BBox()
        if bb.GetWidth() == 0:
            bb = fp.GetBoundingBox(False, False)
        parts.append({"ref": fp.GetReference(), "value": fp.GetValue(), "side": "B" if back else "F",
                      "footprint": str(fp.GetFPID().GetLibItemName()),
                      "box": [round(pcbnew.ToMM(bb.GetLeft()) - ox, 3), round(pcbnew.ToMM(bb.GetTop()) - oy, 3),
                              round(pcbnew.ToMM(bb.GetRight()) - ox, 3), round(pcbnew.ToMM(bb.GetBottom()) - oy, 3)]})
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"board": Path(a.board).name, "outline_mm": [round(pcbnew.ToMM(edge.GetWidth()), 3),
                                                                         round(pcbnew.ToMM(edge.GetHeight()), 3)],
                               "parts": sorted(parts, key=lambda p: p["ref"])}, indent=1) + "\n")
    print(f"{len(parts)} footprints -> {out}")


if __name__ == "__main__":
    main()
