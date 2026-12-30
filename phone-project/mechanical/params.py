#!/usr/bin/env python3
"""Strata One geometry: one place for every dimension that more than one discipline uses.

Pure Python, so the thermal model, the layout drawing and the CAD model can all import it.

Phone coordinates, millimetres:
  t  down the phone from its top edge            (0 .. 163)
  a  across the phone, from the left edge as seen from the back   (0 .. 77)
  z  through the thickness from the front glass  (0 .. 8.4 at the back glass)

The main board (motherboard/gen/design.py) is drawn in its own top view: x runs down the
phone from the board's top edge and y across it. Its component side F carries the SoC and
faces the display, because the vapour chamber is on the display side of the mid-frame; so the
board's top view is what you see through the display, and what you see from the back is side
B. That fixes the handedness: board (x, y) -> phone (t, a) = (PCB_T0 + x, PCB_A0 + y), and the
camera cut-out at the board's origin corner is top-left when the phone is seen from the back.

Every value is marked in SOURCE as one of
  design    fixed by another design file (named)
  sourced   from a published figure (named)
  assumed   chosen here to make the layout close; no part selected, no supplier drawing
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "motherboard/gen"))
import design as board  # noqa: E402

# ----------------------------------------------------------------------------- outline
L, W, THICK = 163.0, 77.0, 8.4
CORNER_R = 9.0                 # assumed
WALL = 1.6                     # assumed aluminium frame wall

# ----------------------------------------------------------------------------- plan footprints (t0, t1, a0, a1)
PCB_T0, PCB_A0 = 4.0, 4.0
PCB = (PCB_T0, PCB_T0 + board.BOARD_W, PCB_A0, PCB_A0 + board.BOARD_H)          # 56 down x 69 across
NOTCH = (PCB_T0, PCB_T0 + board.NOTCH_W, PCB_A0, PCB_A0 + board.NOTCH_H)        # rear-camera cut-out, 22 x 24
BATTERY = (62.0, 150.0, 6.0, 71.0)                                             # 88 x 65 mm cell
VC = (6.0, 120.0, 12.0, 65.0)                                                  # 114 x 53 mm vapour chamber


def board_to_phone(x0: float, y0: float, x1: float, y1: float):
    """A box in board coordinates -> (t0, t1, a0, a1) in phone coordinates."""
    return (PCB_T0 + x0, PCB_T0 + x1, PCB_A0 + y0, PCB_A0 + y1)


def part_box(ref: str, margin: float = 0.0):
    """Body of a board part, from the board placement, as (t0, t1, a0, a1)."""
    p = board.PARTS[ref]
    bw, bh = (p.fp[-1], p.fp[-2]) if p.rot in (90, 270) else (p.fp[-2], p.fp[-1])
    x, y = p.pos
    return board_to_phone(x - bw / 2 - margin, y - bh / 2 - margin, x + bw / 2 + margin, y + bh / 2 + margin)


SOC = part_box("U1")                                                           # 13 x 13 mm package

# ----------------------------------------------------------------------------- display
DIAG_IN, PX_W, PX_H = 6.7, 1260, 2800
_d = DIAG_IN * 25.4 / (PX_W ** 2 + PX_H ** 2) ** 0.5
ACTIVE_W, ACTIVE_H = _d * PX_W, _d * PX_H                                       # 69.8 x 155.2 mm
PANEL_BORDER = 1.0             # assumed, each side beyond the active area
DISPLAY_R = 6.0                # assumed corner radius of the active area

# ----------------------------------------------------------------------------- thickness stacks (name, mm)
COVER_GLASS, PANEL = 0.60, 0.70            # assumed split of the 1.30 mm display stack
STACK_BOARD = [                            # through the thickness at the SoC, display side first
    ("Cover glass, OLED, touch, polariser", COVER_GLASS + PANEL),
    ("Adhesive, foam, graphite", 0.25),
    ("Aluminium mid-frame with vapour chamber", 0.55),
    ("Thermal gel", 0.15),
    ("Shield, SoC with DRAM stacked on it", 1.45),
    ("Main board, 10 layers", board_thickness := 0.65),
    ("Back-side parts and shield (flash package, SIM socket)", 1.60),
    ("Free height (speaker volume, taller parts)", 0.80),
    ("Antenna carrier", 0.80),
    ("NFC coil, ferrite, graphite film", 0.25),
    ("Back glass", 0.60),
]
BATTERY_T = 5.2
STACK_BATTERY = [
    ("Cover glass, OLED, touch, polariser", COVER_GLASS + PANEL),
    ("Adhesive, foam, graphite", 0.25),
    ("Aluminium mid-frame with vapour chamber", 0.55),
    ("Pull-tab adhesive", 0.10),
    ("Battery cell", BATTERY_T),
    ("Swelling allowance and graphite film", 0.40),
    ("Back glass", 0.60),
]


def _levels(stack):
    z, out = 0.0, []
    for name, t in stack:
        out.append((name, round(z, 3), round(z + t, 3)))
        z += t
    return out


ZB = {n: (z0, z1) for n, z0, z1 in _levels(STACK_BOARD)}
Z = {
    "cover": (0.0, COVER_GLASS), "panel": (COVER_GLASS, COVER_GLASS + PANEL),
    "foam": ZB["Adhesive, foam, graphite"], "plate": ZB["Aluminium mid-frame with vapour chamber"],
    "tim": ZB["Thermal gel"], "front_parts": ZB["Shield, SoC with DRAM stacked on it"],
    "pcb": ZB["Main board, 10 layers"], "back_parts": ZB["Back-side parts and shield (flash package, SIM socket)"],
    "carrier": ZB["Antenna carrier"], "coil": ZB["NFC coil, ferrite, graphite film"], "back_glass": ZB["Back glass"],
}
VC_T = 0.30
Z["vc"] = (Z["plate"][1] - VC_T, Z["plate"][1])                # set into the plate, flush with its back face
Z["battery"] = (Z["plate"][1] + 0.10, Z["plate"][1] + 0.10 + BATTERY_T)

# ----------------------------------------------------------------------------- modules (a0, a1, t0, t1, height)
# Rear cameras stand on the mid-frame plate inside the board cut-out; nothing else fits their height.
CAM_MAIN = dict(a=(13.5, 27.5), t=(2.0, 16.0), h=8.2)       # 14 x 14 mm body assumed; height: 7.2 mm optical
#                                                             track (published for a 1/1.3" stabilised module)
#                                                             plus 1.0 mm assumed for substrate and clearance
CAM_UW = dict(a=(16.0, 25.0), t=(16.5, 25.5), h=6.0)        # assumed
CAM_FRONT = dict(a=(5.5, 11.5), t=(10.0, 16.0), h=4.4, barrel_d=3.0, hole_d=3.6)   # assumed; in the free part of the cut-out
EARPIECE = dict(a=(4.5, 12.5), t=(16.5, 25.5), h=2.8)       # assumed; sound channel to the top edge not designed
ISLAND = dict(a=(11.5, 29.5), t=(0.6, 27.5), r=3.0, wall=1.0, cover=0.5, gap=0.15)
SPEAKER = dict(a=(8.0, 31.0), t=(151.5, 161.0), z=(2.6, 7.1))                  # assumed speaker box
DAUGHTER = dict(a=(32.0, 69.0), t=(152.0, 159.0), z=(5.2, 5.8))                # assumed
USB_C = dict(a=(W / 2 - 4.47, W / 2 + 4.47), t=(154.0, L - WALL), z=(2.62, 5.78))   # 8.94 x 3.16 mm receptacle class
HAPTIC = dict(a=(47.0, 62.0), t=(152.0, 160.0), z=(2.15, 5.15))                # assumed 15 x 8 x 3 mm x-axis motor
# Flex from the board to the bottom board: past the board in the 2.4 mm between its edge and the frame wall,
# then beside the cell. Its tail onto connector J3 is not modelled.
FLEX = dict(z=(3.0, 3.15), segments=[((73.3, 75.1), (30.0, 62.0)), ((71.8, 75.1), (61.9, 156.0))])
SIM_TRAY = dict(t=(41.5, 54.5), a=(0.0, 22.0), z=(4.75, 5.45))                 # position from the board's SIM socket J9
KEY_POWER = dict(edge="a0", t=(60.0, 74.0))                 # right edge seen from the front; below the SIM tray
KEY_VOLUME = dict(edge="a1", t=(36.0, 58.0))                # left edge seen from the front

# Heights claimed above the board surface, by part class (all assumed: no parts are selected)
PART_HEIGHT = {"U1": 1.45, "U2": 1.00, "J9": 1.40, "J1": 1.20, "MK1": 1.00}
CLASS_HEIGHT = {"GRID": 0.80, "B2B": 1.00, "C_0201": 0.33, "C_0402": 0.55, "C_0603": 0.90, "C_01005": 0.22,
                "R_0201": 0.26, "R_0402": 0.40, "R_0603": 0.50, "inductor": 1.20, "CHIP": 0.70, "PAD": 0.0, "TP": 0.0}
FRONT_ALLOWANCE = Z["front_parts"][1] - Z["front_parts"][0]
BACK_ALLOWANCE = Z["back_parts"][1] - Z["back_parts"][0]

# ----------------------------------------------------------------------------- what the first layout sheet assumed
# Kept so the interference check can show it rejects them (see build_cad.py --first-guess).
FIRST_GUESS = {"CAM_MAIN": dict(a=(9.0, 23.0), t=(3.5, 17.5), h=8.2),          # centred in the cut-out
               "CAM_FRONT": dict(a=(35.5, 41.5), t=(5.0, 11.0), h=4.4, barrel_d=3.0, hole_d=3.6)}   # top centre

assert abs(sum(t for _, t in STACK_BOARD) - THICK) < 1e-9, "board stack does not add up to the thickness"
assert abs(sum(t for _, t in STACK_BATTERY) - THICK) < 1e-9, "battery stack does not add up to the thickness"

if __name__ == "__main__":
    for name, stack in (("at the SoC", STACK_BOARD), ("at the battery", STACK_BATTERY)):
        print(f"Stack {name}: {sum(t for _, t in stack):.2f} mm")
        for n, z0, z1 in _levels(stack):
            print(f"  {z0:5.2f} .. {z1:5.2f}  {n}")
    print("SoC footprint (t0, t1, a0, a1):", SOC)
