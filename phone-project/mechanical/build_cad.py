#!/usr/bin/env python3
"""Strata One mechanical model: every part as a solid in its place, then the checks.

What it is: a space-claim model. Each part is the box (or rounded plate) it needs, placed from
mechanical/params.py, which takes the board outline, cut-out and part positions from the board
design and the battery and vapour-chamber footprints from the thermal model. All 471 board
parts are in it, at the heights params.py claims for their class.

What it is not: an industrial design. There are no draft angles, ribs, screw bosses, gaskets,
snap fits or antenna breaks, and the frame is a plain wall with a plate.

Checks
  1. interference   no two parts share volume (OpenCascade booleans on every pair whose boxes touch)
  2. envelope       nothing is outside the 163 x 77 x 8.4 mm outline except what is listed
  3. heights        every board part is within the height its side of the board is given
  4. thermal path   the SoC is under the vapour chamber and the stack between them closes
  5. the same checks on the positions the first layout sheet assumed, which must fail
  6. mass           bottom-up, with what is computed from volume kept apart from what is estimated

Usage: build_cad.py [--placement build/mech/placement.json] [--out mechanical/out] [--no-render]
"""
from __future__ import annotations

import argparse
import copy
import json
import sys
import time
from pathlib import Path

import cadquery as cq
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mechanical"))
import params as g  # noqa: E402

L, W = g.L, g.W
Z = g.Z

# densities in g/cm3: (value, basis)
DENSITY = {
    "glass": (2.45, "aluminosilicate glass, handbook"),
    "oled": (1.6, "estimate: polymer films with thin glass and metal layers"),
    "foam": (1.0, "estimate: adhesive, foam and graphite sheet"),
    "aluminium": (2.75, "6000/7000-series alloy, handbook"),
    "vc": (6.0, "estimate: two 0.09 mm copper walls and a wick in 0.30 mm"),
    "gel": (2.6, "filled silicone gel, typical"),
    "pcb": (2.6, "estimate: FR-4 with ten copper layers"),
    "plastic": (1.2, "glass-filled polycarbonate, typical"),
    "coil": (4.0, "estimate: copper coil, ferrite sheet and graphite film"),
    "module": (2.5, "estimate for camera modules"),
    "ic": (2.3, "moulded package, typical"),
    "mlcc": (5.5, "ceramic capacitor, typical"),
    "resistor": (3.5, "chip resistor, typical"),
    "inductor": (5.5, "moulded power inductor, typical"),
    "connector": (3.0, "estimate"),
    "socket": (1.5, "estimate: hollow metal shell"),
    "flex": (1.6, "polyimide and copper, typical"),
    "steel": (7.9, "handbook"),
}
BATTERY_WH, BATTERY_WH_PER_KG = 25.0, 290.0     # energy from the power model; specific energy assumed
FIXED_MASS = {                                   # grams, for parts that are mostly air or mechanism
    "speaker": (2.0, "estimate for a 1 cm3 speaker box"),
    "earpiece": (0.5, "estimate"),
    "haptic": (2.4, "a published 13 x 13 mm phone actuator weighs 2.4 g; this one is assumed similar"),
    "usb_c": (0.6, "estimate"),
    "sim_tray": (0.3, "estimate"),
    "key_power": (0.15, "estimate"), "key_volume": (0.25, "estimate"),
}
NOT_MODELLED = [                                 # grams, estimates for what has no solid in the model
    ("Shield cans on both sides of the board", 6.5, "0.15 mm steel over about 70% of each side"),
    ("Display, camera and key flexes, connectors' mating halves", 2.5, "estimate"),
    ("Screws, 12 off", 0.6, "estimate"),
    ("Adhesives, gaskets, graphite films, labels", 3.5, "estimate"),
    ("Antenna feeds, springs, coaxial cable", 1.0, "estimate"),
    ("Thin-film stack on the back glass (ink, coating)", 0.5, "estimate"),
]

COLOUR = {
    "cover_glass": (22, 26, 36), "screen": (38, 52, 78), "punch_hole": (8, 10, 14), "panel": (30, 41, 59),
    "foam": (148, 163, 184), "frame": (200, 208, 219), "vapour_chamber": (190, 120, 58), "gel": (250, 196, 60),
    "soc": (37, 99, 235), "front_parts": (112, 126, 148), "pcb": (47, 111, 79), "back_parts": (112, 126, 148),
    "flash_package": (24, 30, 46), "battery": (160, 166, 178), "cam_main": (26, 30, 40), "cam_uw": (26, 30, 40),
    "cam_front": (26, 30, 40), "earpiece": (82, 96, 116), "carrier": (60, 70, 86), "coil": (176, 96, 30),
    "back_glass": (224, 229, 236), "island_ring": (170, 180, 194), "island_cover": (16, 22, 38),
    "lens_windows": (52, 66, 92), "speaker": (58, 72, 92), "daughter": (47, 111, 79), "usb_c": (205, 212, 222),
    "haptic": (128, 120, 114), "flex": (214, 124, 20), "sim_tray": (205, 212, 222), "key_power": (150, 160, 176),
    "key_volume": (150, 160, 176),
}


# --------------------------------------------------------------------------- solids
def slab(a, t, z, r: float = 0.0):
    wp = cq.Workplane("XY").box(a[1] - a[0], t[1] - t[0], z[1] - z[0], centered=False).translate((a[0], L - t[1], z[0]))
    if r > 0:
        wp = wp.edges("|Z").fillet(r)
    return wp.val()


def cyl(a: float, t: float, d: float, z):
    return cq.Workplane("XY").circle(d / 2).extrude(z[1] - z[0]).translate((a, L - t, z[0])).val()


class Part:
    def __init__(self, name, solid, material, label, source, members=None, cosmetic=False, explode=0.0, shift=(0, 0)):
        self.name, self.solid, self.material, self.label, self.source = name, solid, material, label, source
        self.members = members                    # [(ref, solid, material)] for the two board-part groups
        self.cosmetic, self.explode, self.shift = cosmetic, explode, shift


def board_parts(placement):
    """Boxes for every board part at its class height. Returns (front members, back members, tallest by side)."""
    front, back, tallest = [], [], {"F": (0.0, ""), "B": (0.0, "")}
    for p in placement["parts"]:
        ref, fpn = p["ref"], p["footprint"]
        if ref in ("U1", "U2"):
            continue
        key = fpn.split("_")[0]
        if key in ("C", "R"):
            cls = f"{key}_{fpn.split('_')[1]}"
            mat = "mlcc" if key == "C" else "resistor"
        elif key == "CHIP":
            cls, mat = ("inductor", "inductor") if p["value"].endswith("uH") else ("CHIP", "ic")
        elif key == "B2B":
            cls, mat = "B2B", "connector"
        else:
            cls, mat = key, "ic"
        h = g.PART_HEIGHT.get(ref, g.CLASS_HEIGHT.get(cls, g.CLASS_HEIGHT["GRID"]))
        if ref in ("J9",):
            mat = "socket"
        if ref in ("J1",):
            mat = "connector"
        if h <= 0:
            continue
        t0, t1, a0, a1 = g.board_to_phone(*p["box"])
        zr = (Z["pcb"][0] - h, Z["pcb"][0]) if p["side"] == "F" else (Z["pcb"][1], Z["pcb"][1] + h)
        (front if p["side"] == "F" else back).append((ref, slab((a0, a1), (t0, t1), zr), mat))
        if h > tallest[p["side"]][0]:
            tallest[p["side"]] = (h, ref)
    return front, back, tallest


def build(placement, cam_main=None, cam_front=None):
    cam_main, cam_front = cam_main or g.CAM_MAIN, cam_front or g.CAM_FRONT
    parts = []

    def add(*a, **k):
        parts.append(Part(*a, **k))

    full_a, full_t = (0, W), (0, L)
    add("cover_glass", slab(full_a, full_t, Z["cover"], g.CORNER_R), "glass", "Cover glass", "assumed 0.60 mm", explode=-46)

    pa0, pt0 = (W - g.ACTIVE_W) / 2 - g.PANEL_BORDER, (L - g.ACTIVE_H) / 2 - g.PANEL_BORDER
    fa, ft = sum(cam_front["a"]) / 2, sum(cam_front["t"]) / 2
    hole = cyl(fa, ft, cam_front["hole_d"], (Z["panel"][0] - 0.1, Z["foam"][1] + 0.1))
    add("panel", slab((pa0, W - pa0), (pt0, L - pt0), Z["panel"], g.DISPLAY_R + g.PANEL_BORDER).cut(hole), "oled",
        'OLED panel, 6.7"', "display size from the architecture; 1.0 mm border assumed", explode=-37)
    add("foam", slab((pa0, W - pa0), (pt0, L - pt0), Z["foam"], g.DISPLAY_R + g.PANEL_BORDER).cut(hole), "foam",
        "Adhesive, foam, graphite", "architecture stack", explode=-30)

    # frame: wall between the two glasses, plus the plate the display, chamber, cell and cameras sit on
    zr = (Z["cover"][1], Z["back_glass"][0])
    ring = slab(full_a, full_t, zr, g.CORNER_R).cut(
        slab((g.WALL, W - g.WALL), (g.WALL, L - g.WALL), (zr[0] - 1, zr[1] + 1), g.CORNER_R - g.WALL))
    lap = 0.2
    plate = slab((g.WALL - lap, W - g.WALL + lap), (g.WALL - lap, L - g.WALL + lap), Z["plate"], g.CORNER_R - g.WALL + lap)
    frame = ring.fuse(plate)
    vt0, vt1, va0, va1 = g.VC
    frame = frame.cut(slab((va0, va1), (vt0, vt1), (Z["vc"][0], Z["vc"][1] + 0.01), 3.0))
    c = 0.2
    frame = frame.cut(slab((cam_front["a"][0] - c, cam_front["a"][1] + c), (cam_front["t"][0] - c, cam_front["t"][1] + c),
                           (Z["plate"][0] - 0.01, Z["plate"][1] + 0.01)))
    frame = frame.cut(slab((g.USB_C["a"][0] - 0.05, g.USB_C["a"][1] + 0.05), (L - g.WALL - 0.01, L + 0.01),
                           (g.USB_C["z"][0] - 0.05, g.USB_C["z"][1] + 0.05)))
    frame = frame.cut(slab((-0.01, g.WALL + 0.01), (g.SIM_TRAY["t"][0] - 0.05, g.SIM_TRAY["t"][1] + 0.05),
                           (g.SIM_TRAY["z"][0] - 0.05, g.SIM_TRAY["z"][1] + 0.05)))
    add("frame", frame, "aluminium", "Aluminium frame and mid-plate", "1.6 mm wall and 9 mm corners assumed", explode=-20)
    add("vapour_chamber", slab((va0, va1), (vt0, vt1), Z["vc"], 3.0), "vc", "Vapour chamber, 114 × 53 mm",
        "footprint shared with the thermal model", explode=-12)

    st0, st1, sa0, sa1 = g.SOC
    add("gel", slab((sa0, sa1), (st0, st1), Z["tim"]), "gel", "Thermal gel", "architecture stack", explode=-8)
    add("soc", slab((sa0, sa1), (st0, st1), Z["front_parts"]), "ic", "SoC with DRAM stacked on it",
        "position from the board placement", explode=-3)

    front, back, tallest = board_parts(placement)
    add("front_parts", cq.Compound.makeCompound([s for _, s, _ in front]), None, "Display-side board parts",
        "positions from the board; heights assumed by class", members=front, explode=-3)
    pt0_, pt1_, pa0_, pa1_ = g.PCB
    nt0, nt1, na0, na1 = g.NOTCH
    notch = slab((na0 - 0.01, na1), (nt0 - 0.01, nt1), (0, 12))
    add("pcb", slab((pa0_, pa1_), (pt0_, pt1_), Z["pcb"]).cut(notch), "pcb", "Main board, 56 × 69 mm, 10 layers",
        "outline and cut-out from the board design")
    add("back_parts", cq.Compound.makeCompound([s for _, s, _ in back]), None, "Back-side board parts",
        "positions from the board; heights assumed by class", members=back, explode=3)
    ft0, ft1, fa0, fa1 = g.part_box("U2")
    add("flash_package", slab((fa0, fa1), (ft0, ft1), (Z["pcb"][1], Z["pcb"][1] + g.PART_HEIGHT["U2"])), "ic",
        "Flash package, 8 dies", "position from the board placement", explode=3)

    bt0, bt1, ba0, ba1 = g.BATTERY
    add("battery", slab((ba0, ba1), (bt0, bt1), Z["battery"], 2.0), None, "Battery, 25 Wh, 88 × 65 × 5.2 mm",
        "footprint shared with the thermal model")

    zc = Z["plate"][1]
    add("cam_main", slab(cam_main["a"], cam_main["t"], (zc, zc + cam_main["h"])), "module", "Main camera, 50 MP, stabilised",
        "14 × 14 mm assumed; height from a published 7.2 mm optical track plus 1.0 mm")
    add("cam_uw", slab(g.CAM_UW["a"], g.CAM_UW["t"], (zc, zc + g.CAM_UW["h"])), "module", "Ultrawide camera, 50 MP", "assumed")
    zf = Z["cover"][1] + 0.1
    fbody = slab(cam_front["a"], cam_front["t"], (Z["foam"][1] + 0.05, zf + cam_front["h"]))
    add("cam_front", fbody.fuse(cyl(fa, ft, cam_front["barrel_d"], (zf, Z["foam"][1] + 0.06))), "module",
        "Front camera, 12 MP", "assumed")
    add("earpiece", slab(g.EARPIECE["a"], g.EARPIECE["t"], (zc, zc + g.EARPIECE["h"])), None, "Earpiece speaker", "assumed")

    add("carrier", slab((pa0_, pa1_), (pt0_, pt1_), Z["carrier"]).cut(notch), "plastic", "Antenna carrier",
        "assumed; uses height the electronics do not need", explode=16)
    add("coil", slab((pa0_, pa1_), (pt0_, pt1_), Z["coil"]).cut(notch), "coil", "NFC coil, ferrite, graphite",
        "architecture stack", explode=23)

    isl = g.ISLAND
    top = zc + cam_main["h"] + isl["gap"] + isl["cover"]
    island_outer = slab(isl["a"], isl["t"], (Z["back_glass"][0], top - isl["cover"]), isl["r"])
    island_void = slab((isl["a"][0] + isl["wall"], isl["a"][1] - isl["wall"]), (isl["t"][0] + isl["wall"], isl["t"][1] - isl["wall"]),
                       (Z["back_glass"][0] - 1, top), isl["r"] - isl["wall"])
    add("back_glass", slab(full_a, full_t, Z["back_glass"], g.CORNER_R).cut(
        slab(isl["a"], isl["t"], (Z["back_glass"][0] - 1, Z["back_glass"][1] + 1), isl["r"])), "glass", "Back glass, 0.6 mm",
        "architecture stack", explode=32)
    add("island_ring", island_outer.cut(island_void), "aluminium", "Camera island", "height follows the main camera", explode=40)
    add("island_cover", slab(isl["a"], isl["t"], (top - isl["cover"], top), isl["r"]), "glass", "Camera cover glass",
        "0.5 mm assumed", explode=48)

    add("speaker", slab(g.SPEAKER["a"], g.SPEAKER["t"], g.SPEAKER["z"]), None, "Speaker box", "assumed")
    usb = slab(g.USB_C["a"], (g.USB_C["t"][0], L - 0.2), g.USB_C["z"])
    add("daughter", slab(g.DAUGHTER["a"], g.DAUGHTER["t"], g.DAUGHTER["z"]).cut(
        slab((g.USB_C["a"][0] - 0.1, g.USB_C["a"][1] + 0.1), (g.USB_C["t"][0] - 0.1, L), (0, 12))), "pcb",
        "Bottom board", "assumed")
    add("usb_c", usb, None, "USB-C receptacle", "8.94 × 3.16 mm receptacle class")
    add("haptic", slab(g.HAPTIC["a"], g.HAPTIC["t"], g.HAPTIC["z"]), None, "Haptic motor", "assumed 15 × 8 × 3 mm")
    fx = [slab(a_, t_, g.FLEX["z"]) for a_, t_ in g.FLEX["segments"]]
    add("flex", fx[0].fuse(fx[1]), "flex", "Flex to the bottom board", "assumed")
    add("sim_tray", slab(g.SIM_TRAY["a"], g.SIM_TRAY["t"], g.SIM_TRAY["z"]), None, "SIM tray",
        "position from the board's SIM socket", shift=(-14, 0))
    zk = (2.9, 5.5)
    add("key_power", slab((-0.45, 0.0), g.KEY_POWER["t"], zk), None, "Power key with fingerprint reader", "assumed", shift=(-6, 0))
    add("key_volume", slab((W, W + 0.45), g.KEY_VOLUME["t"], zk), None, "Volume key", "assumed", shift=(6, 0))

    # cosmetic marks so the pictures read as a phone: screen area, punch hole, lens windows. Not in any check.
    aa0, at0 = (W - g.ACTIVE_W) / 2, (L - g.ACTIVE_H) / 2
    add("screen", slab((aa0, W - aa0), (at0, L - at0), (-0.02, 0.0), g.DISPLAY_R), None, "", "", cosmetic=True, explode=-46)
    add("punch_hole", cyl(fa, ft, cam_front["hole_d"], (-0.04, -0.02)), None, "", "", cosmetic=True, explode=-46)
    lens = cyl(sum(cam_main["a"]) / 2, sum(cam_main["t"]) / 2, 10.5, (top, top + 0.02)).fuse(
        cyl(sum(g.CAM_UW["a"]) / 2, sum(g.CAM_UW["t"]) / 2, 7.5, (top, top + 0.02)))
    add("lens_windows", lens, None, "", "", cosmetic=True, explode=48)
    return parts, tallest, top


# --------------------------------------------------------------------------- checks
def aabb(s):
    b = s.BoundingBox()
    return (b.xmin, b.xmax, b.ymin, b.ymax, b.zmin, b.zmax)


def touch(b1, b2, eps=1e-4):
    return all(b1[2 * i] < b2[2 * i + 1] - eps and b2[2 * i] < b1[2 * i + 1] - eps for i in range(3))


ALLOWED = {frozenset(("sim_tray", "back_parts:J9"))}            # the tray goes into its socket


def interference(parts, vol_tol=1e-4):
    atoms = []
    for p in parts:
        if p.cosmetic:
            continue
        if p.members:
            atoms += [(f"{p.name}:{ref}", s, p.name) for ref, s, _ in p.members]
        else:
            atoms.append((p.name, p.solid, p.name))
    boxes = [aabb(s) for _, s, _ in atoms]
    found, tested = [], 0
    for i in range(len(atoms)):
        for j in range(i + 1, len(atoms)):
            if atoms[i][2] == atoms[j][2] or not touch(boxes[i], boxes[j]):
                continue
            if frozenset((atoms[i][0], atoms[j][0])) in ALLOWED:
                continue
            tested += 1
            v = atoms[i][1].intersect(atoms[j][1]).Volume()
            if v > vol_tol:
                found.append({"a": atoms[i][0], "b": atoms[j][0], "volume_mm3": round(v, 3)})
    return found, tested, len(atoms)


OUTSIDE_OK = {"island_ring", "island_cover", "cam_main", "key_power", "key_volume"}


def envelope(parts):
    outline = slab((0, W), (0, L), (0, g.THICK), g.CORNER_R)
    out = []
    for p in parts:
        if p.cosmetic or p.name in OUTSIDE_OK:
            continue
        b = aabb(p.solid)
        if b[0] > -1e-6 and b[1] < W + 1e-6 and b[2] > -1e-6 and b[3] < L + 1e-6 and b[4] > -1e-6 and b[5] < g.THICK + 1e-6 \
                and not near_corner(b):
            continue
        v = p.solid.cut(outline).Volume()
        if v > 1e-4:
            out.append({"part": p.name, "volume_outside_mm3": round(v, 3)})
    return out


def near_corner(b):
    r = g.CORNER_R
    return (b[0] < r or b[1] > W - r) and (b[2] < r or b[3] > L - r)


def mass_table(parts):
    rows = []
    for p in parts:
        if p.cosmetic:
            continue
        if p.name == "battery":
            rows.append((p.label, p.solid.Volume() / 1000, BATTERY_WH / BATTERY_WH_PER_KG * 1000,
                         f"{BATTERY_WH:.0f} Wh at an assumed {BATTERY_WH_PER_KG:.0f} Wh/kg", "estimate"))
        elif p.name in FIXED_MASS:
            m, why = FIXED_MASS[p.name]
            rows.append((p.label, p.solid.Volume() / 1000, m, why, "estimate"))
        elif p.members:
            m = sum(s.Volume() / 1000 * DENSITY[mat][0] for _, s, mat in p.members)
            rows.append((p.label, p.solid.Volume() / 1000, m, "courtyard box × class height × class density", "estimate"))
        else:
            d, why = DENSITY[p.material]
            basis = "volume × handbook density" if "handbook" in why else "volume × estimated density"
            rows.append((p.label, p.solid.Volume() / 1000, p.solid.Volume() / 1000 * d, f"{d} g/cm³: {why}",
                         "computed" if "handbook" in why else "estimate"))
            del basis
    for label, m, why in NOT_MODELLED:
        rows.append((label, None, m, why, "estimate"))
    return rows


def checks(parts, tallest):
    found, tested, atoms = interference(parts)
    env = envelope(parts)
    st0, st1, sa0, sa1 = g.SOC
    vt0, vt1, va0, va1 = g.VC
    heights = {"front_tallest_mm": tallest["F"][0], "front_tallest_ref": tallest["F"][1], "front_allowance_mm": round(g.FRONT_ALLOWANCE, 2),
               "back_tallest_mm": tallest["B"][0], "back_tallest_ref": tallest["B"][1], "back_allowance_mm": round(g.BACK_ALLOWANCE, 2)}
    heights["ok"] = tallest["F"][0] <= g.FRONT_ALLOWANCE + 1e-9 and max(tallest["B"][0], g.PART_HEIGHT["U2"]) <= g.BACK_ALLOWANCE + 1e-9
    thermal = {"soc_under_chamber": vt0 <= st0 and st1 <= vt1 and va0 <= sa0 and sa1 <= va1,
               "soc_edge_to_chamber_edge_mm": round(min(st0 - vt0, vt1 - st1, sa0 - va0, va1 - sa1), 2),
               "stack_closes": abs(Z["vc"][1] - Z["tim"][0]) < 1e-9 and abs(Z["tim"][1] - Z["front_parts"][0]) < 1e-9}
    return {"interference": found, "pairs_tested": tested, "solids": atoms, "outside_envelope": env, "heights": heights,
            "thermal_path": thermal}


def clearances(parts):
    by = {p.name: p.solid for p in parts}
    pairs = [("cam_main", "frame"), ("cam_main", "pcb"), ("cam_main", "cam_uw"), ("cam_uw", "pcb"), ("cam_front", "cam_main"),
             ("cam_front", "vapour_chamber"), ("cam_front", "frame"), ("earpiece", "cam_uw"), ("earpiece", "pcb"),
             ("battery", "pcb"), ("battery", "frame"), ("battery", "speaker"), ("battery", "flex"), ("battery", "back_glass"),
             ("haptic", "daughter"), ("usb_c", "speaker"), ("usb_c", "haptic"), ("flash_package", "carrier"), ("soc", "gel"),
             ("cam_main", "island_cover"), ("cam_main", "island_ring")]
    return [{"a": a, "b": b, "gap_mm": round(by[a].distToShape(by[b])[0] if hasattr(by[a], "distToShape") else by[a].distance(by[b]), 3)}
            for a, b in pairs]


# --------------------------------------------------------------------------- outputs
def mesh(solid, dz=0.0, shift=(0, 0), tol=0.05):
    v, t = solid.tessellate(tol, 0.3)
    vv = np.array([(p.x + shift[0], p.y + shift[1], p.z + dz) for p in v])
    return vv, np.array(t, dtype=np.int64)


def pictures(parts, top, out_fig: Path):
    import render as rd
    from PIL import Image, ImageDraw

    def meshes(hide=(), exploded=False):
        out = []
        for p in parts:
            if p.name in hide:
                continue
            v, t = mesh(p.solid, p.explode if exploded else 0.0, p.shift if exploded else (0, 0))
            out.append((v, t, COLOUR[p.name], p.name))
        return out

    up = (0, 1, 0)
    t0 = time.time()
    back, _ = rd.render(meshes(), (-0.42, -0.30, -0.86), up, 620, 1120)
    front, _ = rd.render(meshes(), (-0.42, -0.30, 0.86), up, 620, 1120)
    inside, cent = rd.render(meshes(hide=("back_glass", "island_ring", "island_cover", "lens_windows", "carrier", "coil")),
                             (0, 0, -1), up, 620, 1120)
    board_side, _ = rd.render(meshes(hide=("cover_glass", "screen", "punch_hole", "panel", "foam", "frame", "vapour_chamber", "gel")),
                              (0, 0, 1), up, 620, 1120)
    sheet = Image.new("RGB", (4 * 620 + 5 * 24, 1120 + 150), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    d.text((24, 18), "Strata One — pictures of the mechanical model", fill=(31, 41, 55), font=rd.font(30, True))
    d.text((24, 60), "Rendered from the solids in mechanical/build_cad.py: a space-claim model, not an industrial design. "
                     f"163 × 77 × 8.4 mm; the camera island stands {top - g.THICK:.2f} mm above the back.",
           fill=(75, 85, 99), font=rd.font(17))
    caps = ["Back", "Front", "Inside from the back: back glass, island and antenna carrier removed",
            "Inside from the front: display, frame and vapour chamber removed"]
    for i, (im, cap) in enumerate(zip((back, front, inside, board_side), caps)):
        x = 24 + i * (620 + 24)
        sheet.paste(im, (x, 100))
        d.text((x, 1120 + 108), cap, fill=(31, 41, 55), font=rd.font(15, True))
    sheet.save(out_fig / "strata-one-cad.png", optimize=True)

    ex, cent = rd.render(meshes(exploded=True), (-0.74, -0.34, -0.58), up, 1500, 1500, margin=30)
    canvas = Image.new("RGB", (2300, 1620), (255, 255, 255))
    canvas.paste(ex, (400, 100))
    cent = {k: (x + 400, y + 100) for k, (x, y) in cent.items()}
    d = ImageDraw.Draw(canvas)
    d.text((24, 18), "Strata One — exploded view of the mechanical model", fill=(31, 41, 55), font=rd.font(30, True))
    d.text((24, 60), "Parts are moved apart through the thickness only; the back is at the lower left, the display side at the upper right.",
           fill=(75, 85, 99), font=rd.font(17))
    labels = [(p.name, p.label) for p in parts if not p.cosmetic and p.label]
    rd.label_sides(canvas, cent, labels, size=17)
    canvas.save(out_fig / "strata-one-cad-exploded.png", optimize=True)
    print(f"pictures in {time.time() - t0:.0f} s -> {out_fig}/strata-one-cad.png, strata-one-cad-exploded.png")


def step_export(parts, path: Path):
    assy = cq.Assembly(name="strata_one")
    for p in parts:
        if p.cosmetic:
            continue
        r, gr, b = COLOUR[p.name]
        solid = p.solid
        if p.members:                              # leave out board parts under 2 mm2: 370 chip passives would be 6 MB
            keep = [s for _, s, _ in p.members if (lambda bb: (bb.xmax - bb.xmin) * (bb.ymax - bb.ymin))(s.BoundingBox()) >= 2.0]
            solid = cq.Compound.makeCompound(keep)
        assy.add(solid, name=p.name, color=cq.Color(r / 255, gr / 255, b / 255))
    assy.save(str(path), "STEP")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--placement", default=str(ROOT / "build/mech/placement.json"))
    ap.add_argument("--out", default=str(ROOT / "mechanical/out"))
    ap.add_argument("--figures", default=str(ROOT / "documentation/figures"))
    ap.add_argument("--results", default=str(ROOT / "verification/results/mechanical.json"))
    ap.add_argument("--no-render", action="store_true")
    a = ap.parse_args()
    placement = json.loads(Path(a.placement).read_text())
    t0 = time.time()
    parts, tallest, top = build(placement)
    res = checks(parts, tallest)
    res["clearances"] = clearances(parts)
    print(f"model: {res['solids']} solids, {res['pairs_tested']} pairs tested by boolean in {time.time() - t0:.0f} s")
    print(f"  interference: {len(res['interference'])}   outside the outline: {len(res['outside_envelope'])}   "
          f"heights ok: {res['heights']['ok']}   thermal path: {res['thermal_path']}")
    for f in res["interference"] + res["outside_envelope"]:
        print("   ", f)

    # the first layout sheet's assumed positions must be rejected
    first = {}
    for name, kw in (("main camera centred in the cut-out", {"cam_main": g.FIRST_GUESS["CAM_MAIN"]}),
                     ("front camera at the top centre", {"cam_front": g.FIRST_GUESS["CAM_FRONT"]})):
        p2, t2, _ = build(placement, **kw)
        f2, _, _ = interference(p2)
        first[name] = {"interferences": len(f2), "with": sorted({x["a"] if x["b"].startswith("cam") else x["b"] for x in f2})[:8]}
        print(f"  first guess, {name}: {len(f2)} interferences ({', '.join(first[name]['with'][:5])})")
    res["first_guess_rejected"] = first

    rows = mass_table(parts)
    total = sum(m for _, _, m, _, _ in rows)
    computed = sum(m for _, _, m, _, k in rows if k == "computed")
    res["mass"] = {"total_g": round(total, 1), "computed_from_volume_g": round(computed, 1), "estimated_g": round(total - computed, 1),
                   "rows": [{"item": lbl, "volume_cm3": None if v is None else round(v, 3), "mass_g": round(m, 2), "basis": why, "kind": k}
                            for lbl, v, m, why, k in rows]}
    print(f"  mass: {total:.1f} g ({computed:.1f} g from volume and handbook density, {total - computed:.1f} g estimated)")
    for lbl, v, m, why, k in sorted(rows, key=lambda r: -r[2])[:12]:
        print(f"     {m:6.1f} g  {lbl}")

    res["stacks"] = {"at_soc": [{"layer": n, "mm": t} for n, t in g.STACK_BOARD],
                     "at_battery": [{"layer": n, "mm": t} for n, t in g.STACK_BATTERY],
                     "at_main_camera_total_mm": round(top, 2), "camera_island_above_back_mm": round(top - g.THICK, 2)}
    res["parts"] = [{"name": p.name, "label": p.label, "source": p.source, "volume_cm3": round(p.solid.Volume() / 1000, 3),
                     "box_mm": [round(x, 2) for x in aabb(p.solid)]} for p in parts if not p.cosmetic]
    res["pass"] = (not res["interference"] and not res["outside_envelope"] and res["heights"]["ok"]
                   and all(res["thermal_path"][k] for k in ("soc_under_chamber", "stack_closes"))
                   and all(v["interferences"] > 0 for v in first.values()))
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    step_export(parts, out / "strata-one.step")
    print(f"  STEP: {out / 'strata-one.step'} ({(out / 'strata-one.step').stat().st_size / 1e6:.1f} MB)")
    Path(a.results).write_text(json.dumps(res, indent=1) + "\n")
    if not a.no_render:
        pictures(parts, top, Path(a.figures))
    print("PASS" if res["pass"] else "FAIL")
    sys.exit(0 if res["pass"] else 1)


if __name__ == "__main__":
    main()
