#!/usr/bin/env python3
"""Draw the Strata One layout sheet (front, back, inside, thickness stack) to scale.

Every dimension comes from mechanical/params.py, which takes the board outline, the
camera cut-out and the part positions from motherboard/gen/design.py and shares the
battery and vapour-chamber footprints with the thermal model. The camera, key and
bottom-module positions are the ones the mechanical model (mechanical/build_cad.py)
checks for interference; what params.py marks as assumed is listed on the sheet.

This is a layout drawing, not an industrial design and not a render.

Usage: layout_drawing.py [--out documentation/figures/strata-one-layout.svg]
"""
from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "thermal"))
sys.path.insert(0, str(ROOT / "motherboard/gen"))
sys.path.insert(0, str(ROOT / "mechanical"))
import design as board  # noqa: E402
import params as geo  # noqa: E402
import thermal_sim as th  # noqa: E402

S = 3.0                                             # pixels per millimetre in the three plan views
L, W = th.LX * 1e3, th.LY * 1e3                     # 163 x 77 mm
THICK = 8.4                                         # mm at the battery (system-architecture.md section 5)
DIAG_IN, PX_W, PX_H = 6.7, 1260, 2800               # display (system-architecture.md section 3)
_STACK_COL = ["#334155", "#94a3b8", "#b45309", "#fbbf24", "#1d4ed8", "#2f6f4f", "#64748b", "#e2e8f0", "#475569", "#c2410c", "#334155"]
STACK = [(n, t, c) for (n, t), c in zip(geo.STACK_BOARD, _STACK_COL)]
_fc = geo.CAM_FRONT
ASSUMED = {"corner_r": geo.CORNER_R, "display_r": geo.DISPLAY_R,
           "front_cam": (sum(_fc["a"]) / 2, sum(_fc["t"]) / 2, _fc["hole_d"] / 2),
           "daughter": (*geo.DAUGHTER["t"], *geo.DAUGHTER["a"]), "usb_w": geo.USB_C["a"][1] - geo.USB_C["a"][0]}
ISLAND_TOP = geo.Z["plate"][1] + geo.CAM_MAIN["h"] + geo.ISLAND["gap"] + geo.ISLAND["cover"]
INK, MUTED, FONT = "#1f2937", "#6b7280", "DejaVu Sans, Arial, sans-serif"


def mm(v: float) -> str:
    return f"{v * S:.1f}"


def rect(a0, t0, a1, t1, **kw) -> str:
    """Rectangle from (across, from-top) corners in mm."""
    attrs = " ".join(f'{k.replace("_", "-")}="{v}"' for k, v in kw.items())
    return f'<rect x="{mm(a0)}" y="{mm(t0)}" width="{mm(a1 - a0)}" height="{mm(t1 - t0)}" {attrs}/>'


def text(x, y, s, size=11, anchor="start", fill=INK, weight="normal") -> str:
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-family="{FONT}" font-size="{size}" text-anchor="{anchor}" '
            f'fill="{fill}" font-weight="{weight}">{s}</text>')


def dim_h(a0, a1, t, label) -> str:
    """Horizontal dimension line below a view (mm coordinates)."""
    y = t * S
    return (f'<path d="M{mm(a0)} {y - 4} v8 M{mm(a1)} {y - 4} v8 M{mm(a0)} {y} H{mm(a1)}" stroke="{MUTED}" fill="none"/>'
            + text((a0 + a1) / 2 * S, y + 14, label, 11, "middle", MUTED))


def dim_v(t0, t1, a, label) -> str:
    x = a * S
    return (f'<path d="M{x - 4} {mm(t0)} h8 M{x - 4} {mm(t1)} h8 M{x} {mm(t0)} V{mm(t1)}" stroke="{MUTED}" fill="none"/>'
            f'<text transform="translate({x - 6:.1f} {(t0 + t1) / 2 * S:.1f}) rotate(-90)" font-family="{FONT}" font-size="11" '
            f'text-anchor="middle" fill="{MUTED}">{label}</text>')


def body(fill: str) -> str:
    return rect(0, 0, W, L, rx=mm(ASSUMED["corner_r"]), fill=fill, stroke=INK, stroke_width=1.5)


def front() -> str:
    """Seen from the front: `a` (from the left seen from the back) is mirrored."""
    d = DIAG_IN * 25.4
    dw, dh = d * PX_W / math.hypot(PX_W, PX_H), d * PX_H / math.hypot(PX_W, PX_H)
    a0, t0 = (W - dw) / 2, (L - dh) / 2
    ca, ct, cr = ASSUMED["front_cam"]
    ca = W - ca
    kp, kv = geo.KEY_POWER["t"], geo.KEY_VOLUME["t"]
    keys = rect(W, kp[0], W + 1.2, kp[1], rx=2, fill=INK) + rect(-1.2, kv[0], 0, kv[1], rx=2, fill=INK)
    sim = geo.SIM_TRAY["t"]
    return (body("#e5e7eb") + keys + rect(a0, t0, a0 + dw, t0 + dh, rx=mm(ASSUMED["display_r"]), fill="#0f172a")
            + f'<circle cx="{mm(ca)}" cy="{mm(ct)}" r="{mm(cr)}" fill="#475569"/>'
            + rect(W / 2 - 6, 1.0, W / 2 + 6, 1.8, rx=1, fill=INK)
            + rect(W - 0.5, sim[0], W + 0.5, sim[1], fill="#9ca3af")
            + text(W / 2 * S, L / 2 * S - 8, f'{DIAG_IN}" LTPO AMOLED', 13, "middle", "#e2e8f0", "bold")
            + text(W / 2 * S, L / 2 * S + 10, f"{PX_W} × {PX_H}, 1–120 Hz", 11, "middle", "#cbd5e1")
            + text(W / 2 * S, L / 2 * S + 26, f"{dw:.1f} × {dh:.1f} mm", 11, "middle", "#cbd5e1")
            + text((ca - 4) * S, ct * S + 4, "12 MP front camera", 10, "end", "#cbd5e1")
            + dim_h(0, W, L + 6, f"{W:.0f} mm") + dim_v(0, L, -9, f"{L:.0f} mm")
            + text((W + 3) * S, (sim[0] + sim[1]) / 2 * S + 4, "SIM tray", 10, fill=MUTED)
            + text((W + 3) * S, (kp[0] + kp[1]) / 2 * S, "power +", 10, fill=MUTED)
            + text((W + 3) * S, (kp[0] + kp[1]) / 2 * S + 12, "fingerprint", 10, fill=MUTED)
            + text(-3 * S, (kv[0] + kv[1]) / 2 * S + 20, "volume", 10, "end", fill=MUTED))


def notch():
    """Camera cut-out in phone coordinates (across from the left seen from the back, from the top)."""
    p = [v * 1e3 for v in th.PCB]                    # t0, t1, a0, a1
    return p, (p[2], p[0], p[2] + board.NOTCH_H, p[0] + board.NOTCH_W)


def cameras(inside: bool) -> str:
    isl, out = geo.ISLAND, ""
    if not inside:
        out = rect(isl["a"][0], isl["t"][0], isl["a"][1], isl["t"][1], rx=mm(isl["r"]), fill="#cbd5e1", stroke=INK)
    for cam, r in ((geo.CAM_MAIN, 5.25), (geo.CAM_UW, 3.75)):
        ca, ct = sum(cam["a"]) / 2, sum(cam["t"]) / 2
        if inside:
            out += rect(cam["a"][0], cam["t"][0], cam["a"][1], cam["t"][1], fill="#1f2937", stroke="#475569")
        out += f'<circle cx="{mm(ca)}" cy="{mm(ct)}" r="{mm(r)}" fill="#111827" stroke="#475569" stroke-width="2"/>'
        out += f'<circle cx="{mm(ca)}" cy="{mm(ct)}" r="{mm(r * 0.45)}" fill="#334155"/>'
    led = board.PARTS[next(k for k, p in board.PARTS.items() if p.value == "FLASH LED")].pos
    out += f'<circle cx="{mm(geo.PCB_A0 + led[1])}" cy="{mm(geo.PCB_T0 + led[0])}" r="{mm(1.3)}" fill="#fde68a" stroke="{INK}"/>'
    if inside:
        for m, lab in ((geo.CAM_FRONT, "front"), (geo.EARPIECE, "ear")):
            out += rect(m["a"][0], m["t"][0], m["a"][1], m["t"][1], fill="#475569", stroke=INK)
            out += text(sum(m["a"]) / 2 * S, sum(m["t"]) / 2 * S + 3, lab, 8, "middle", "#ffffff")
    return out


def back() -> str:
    isl = geo.ISLAND
    lx = (isl["a"][1] + 4) * S
    return (body("#e5e7eb") + cameras(False)
            + text(lx, sum(geo.CAM_MAIN["t"]) / 2 * S + 4, "50 MP main, stabilised", 10, fill=MUTED)
            + text(lx, sum(geo.CAM_UW["t"]) / 2 * S + 4, "50 MP ultrawide", 10, fill=MUTED)
            + text(lx, isl["t"][1] * S + 12, f"island {ISLAND_TOP - THICK:.2f} mm proud", 10, fill=MUTED)
            + text(W / 2 * S, L / 2 * S, "back glass 0.6 mm", 11, "middle", MUTED)
            + text(W / 2 * S, L / 2 * S + 16, "NFC coil behind the glass, over the board", 10, "middle", MUTED)
            + rect(W / 2 - ASSUMED["usb_w"] / 2, L - 0.8, W / 2 + ASSUMED["usb_w"] / 2, L + 0.6, rx=2, fill=INK))


def inside() -> str:
    (pt0, pt1, pa0, pa1), (na0, nt0, na1, nt1) = notch()
    bt0, bt1, ba0, ba1 = (v * 1e3 for v in th.BATTERY)
    vt0, vt1, va0, va1 = (v * 1e3 for v in th.VC)
    st0, st1, sa0, sa1 = (v * 1e3 for v in th.SOC)
    dt0, dt1, da0, da1 = ASSUMED["daughter"]
    poly = [(na1, pt0), (pa1, pt0), (pa1, pt1), (pa0, pt1), (pa0, nt1), (na1, nt1)]
    pts = " ".join(f"{mm(a)},{mm(t)}" for a, t in poly)
    return (body("#f3f4f6")
            + f'<polygon points="{pts}" fill="#2f6f4f" stroke="{INK}"/>'
            + rect(sa0, st0, sa1, st1, fill="none", stroke="#bfdbfe", stroke_width=1.5, stroke_dasharray="4 3")
            + text((sa0 + sa1) / 2 * S, (st0 + st1) / 2 * S + 4, "SoC", 11, "middle", "#ffffff", "bold")
            + text((pa0 + pa1) / 2 * S, (pt1 - 5) * S, f"main board {board.BOARD_W:.0f} × {board.BOARD_H:.0f} mm", 11, "middle", "#ffffff")
            + cameras(True)
            + rect(ba0, bt0, ba1, bt1, rx=mm(2), fill="#9ca3af", stroke=INK)
            + text((ba0 + ba1) / 2 * S, (bt0 + bt1) / 2 * S - 6, "battery, 25 Wh", 13, "middle", INK, "bold")
            + text((ba0 + ba1) / 2 * S, (bt0 + bt1) / 2 * S + 12, f"{bt1 - bt0:.0f} × {ba1 - ba0:.0f} × 5.2 mm", 11, "middle", INK)
            + rect(da0, dt0, da1, dt1, rx=mm(1), fill="#2f6f4f", stroke=INK)
            + rect(*[geo.SPEAKER[k][i] for i in (0,) for k in ("a", "t")], *[geo.SPEAKER[k][1] for k in ("a", "t")], rx=mm(1), fill="#334155", stroke=INK)
            + text(sum(geo.SPEAKER["a"]) / 2 * S, sum(geo.SPEAKER["t"]) / 2 * S + 4, "speaker", 10, "middle", "#ffffff")
            + rect(geo.HAPTIC["a"][0], geo.HAPTIC["t"][0], geo.HAPTIC["a"][1], geo.HAPTIC["t"][1], fill="#78716c", stroke=INK)
            + text(sum(geo.HAPTIC["a"]) / 2 * S, sum(geo.HAPTIC["t"]) / 2 * S + 4, "haptic", 10, "middle", "#ffffff")
            + "".join(rect(sa[0], st[0], sa[1], st[1], fill="#d97706") for sa, st in geo.FLEX["segments"])
            + rect(geo.SIM_TRAY["a"][0], geo.SIM_TRAY["t"][0], geo.SIM_TRAY["a"][1], geo.SIM_TRAY["t"][1], fill="none", stroke="#e5e7eb", stroke_dasharray="3 3")
            + text((geo.SIM_TRAY["a"][0] + 5) * S, sum(geo.SIM_TRAY["t"]) / 2 * S + 3, "SIM", 9, fill="#ffffff")
            + rect(W / 2 - ASSUMED["usb_w"] / 2, L - 0.8, W / 2 + ASSUMED["usb_w"] / 2, L + 0.6, rx=2, fill=INK)
            + rect(va0, vt0, va1, vt1, rx=mm(3), fill="none", stroke="#c2410c", stroke_width=1.5, stroke_dasharray="7 4")
            + text((va0 + 3) * S, (bt0 + 6) * S, f"vapour chamber {vt1 - vt0:.0f} × {va1 - va0:.0f} mm,", 10, fill="#9a3412")
            + text((va0 + 3) * S, (bt0 + 6) * S + 12, "on the display side of the frame", 10, fill="#9a3412"))


def stack(x0: float, y0: float) -> str:
    k, wbar = 38.0, 70.0                             # pixels per millimetre of thickness; bar width
    out, y = text(x0, y0 - 28, "Through the thickness at the SoC", 13, weight="bold"), y0
    out += text(x0, y0 - 12, "display side at the top; thickness × 12.7 against the plan views", 10, fill=MUTED)
    for name, t, col in STACK:
        out += f'<rect x="{x0}" y="{y:.1f}" width="{wbar}" height="{t * k:.1f}" fill="{col}" stroke="#ffffff"/>'
        out += text(x0 + wbar + 8, y + t * k / 2 + 4, f"{t:.2f} mm  {name}", 11)
        y += t * k
    total = sum(t for _, t, _ in STACK)
    out += text(x0, y + 20, f"{total:.2f} mm at the board and at the battery (5.2 mm cell);", 11, weight="bold")
    out += text(x0, y + 36, f"{ISLAND_TOP:.2f} mm at the main camera: the island stands {ISLAND_TOP - THICK:.2f} mm proud.", 11, weight="bold")
    return out, y + 36


def sheet() -> str:
    px, py, gap = 70.0, 96.0, 62.0
    vw = W * S
    views = [("Front", front()), ("Back", back()), ("Inside, from the back", inside())]
    out = []
    for i, (title, g) in enumerate(views):
        x = px + 30 + i * (vw + gap + 36)
        out.append(text(x, py - 14, title, 13, weight="bold") + f'<g transform="translate({x:.1f} {py:.1f})">{g}</g>')
    sx = px + 30 + 3 * vw + 3 * gap + 2 * 36 + 60
    st, sy = stack(sx, py + 24)
    notes = ["Mass about 220 g, bottom-up (mechanical/README.md). Glass front and back,",
             "aluminium frame, IP68 as a design goal.",
             "Positions are those of the mechanical model (mechanical/build_cad.py), which",
             "checks every part against every other for interference. Assumed there, with no",
             "part selected or supplier drawing: corner radii, frame wall, module sizes, the",
             "island outline, key positions. Not an industrial design."]
    nt = "".join(text(sx, sy + 34 + 16 * i, s, 11, fill=MUTED) for i, s in enumerate(notes))
    wpx, hpx = sx + 540, py + L * S + 44
    head = (text(px, 40, "Strata One — layout drawing, to scale", 20, weight="bold")
            + text(px, 60, f"{L:.0f} × {W:.0f} × {THICK} mm. A layout drawing generated from the design files; not a render, and no phone has been built.", 12, fill=MUTED))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{wpx:.0f}" height="{hpx:.0f}" viewBox="0 0 {wpx:.0f} {hpx:.0f}">'
            f'<rect width="100%" height="100%" fill="#ffffff"/>{head}{"".join(out)}{st}{nt}</svg>\n')


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "documentation/figures/strata-one-layout.svg"))
    a = ap.parse_args()
    Path(a.out).write_text(sheet())
    print("wrote", a.out)
