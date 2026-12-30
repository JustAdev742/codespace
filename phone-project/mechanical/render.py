#!/usr/bin/env python3
"""A small orthographic z-buffer renderer for the CAD model's triangle meshes.

It exists because the container has no display or GPU for a CAD viewer. Flat shading,
outlines where the part, the depth or the surface direction changes, 3x supersampling.
"""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def font(size: int, bold: bool = False):
    try:
        return ImageFont.truetype(FONT_BOLD if bold else FONT_PATH, size)
    except OSError:
        return ImageFont.load_default()


def _unit(v):
    v = np.asarray(v, dtype=float)
    return v / np.linalg.norm(v)


def render(meshes, forward, up, width, height, margin=40, ss=3, bg=(255, 255, 255), light=(-0.35, 0.45, -0.82)):
    """meshes: list of (vertices Nx3, triangles Mx3, rgb 0..255, name). Returns (image, {name: (x, y)} centroids)."""
    f = _unit(forward)
    r = _unit(np.cross(f, up))
    u = np.cross(r, f)
    lt = _unit(light)
    pts = [np.c_[v @ r, v @ u, v @ f] for v, _, _, _ in meshes]
    allp = np.vstack(pts)
    lo, hi = allp.min(0), allp.max(0)
    w, h = width * ss, height * ss
    scale = min((w - 2 * margin * ss) / (hi[0] - lo[0]), (h - 2 * margin * ss) / (hi[1] - lo[1]))
    ox = (w - scale * (hi[0] - lo[0])) / 2 - scale * lo[0]
    oy = (h - scale * (hi[1] - lo[1])) / 2 + scale * hi[1]

    zbuf = np.full((h, w), np.inf)
    ids = np.full((h, w), -1, dtype=np.int32)
    col = np.empty((h, w, 3), dtype=np.float32)
    col[:] = bg
    nrm = np.zeros((h, w, 3), dtype=np.float32)

    for k, ((verts, tris, rgb, _), p) in enumerate(zip(meshes, pts)):
        sx, sy, sz = ox + scale * p[:, 0], oy - scale * p[:, 1], p[:, 2]
        n = np.cross(verts[tris[:, 1]] - verts[tris[:, 0]], verts[tris[:, 2]] - verts[tris[:, 0]])
        ln = np.linalg.norm(n, axis=1)
        ok = ln > 1e-12
        n[ok] /= ln[ok][:, None]
        n[(n @ f) > 0] *= -1                                   # face the viewer
        shade = 0.50 + 0.50 * np.clip(n @ (-lt), 0, 1)
        base = np.asarray(rgb, dtype=np.float32)
        for ti in np.nonzero(ok)[0]:
            i0, i1, i2 = tris[ti]
            x0, y0, x1, y1, x2, y2 = sx[i0], sy[i0], sx[i1], sy[i1], sx[i2], sy[i2]
            xa, xb = max(int(np.floor(min(x0, x1, x2))), 0), min(int(np.ceil(max(x0, x1, x2))) + 1, w)
            ya, yb = max(int(np.floor(min(y0, y1, y2))), 0), min(int(np.ceil(max(y0, y1, y2))) + 1, h)
            if xa >= xb or ya >= yb:
                continue
            den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
            if abs(den) < 1e-9:
                continue
            gx = np.arange(xa, xb) + 0.5
            gy = (np.arange(ya, yb) + 0.5)[:, None]
            l0 = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den
            l1 = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den
            l2 = 1 - l0 - l1
            inside = (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
            if not inside.any():
                continue
            z = l0 * sz[i0] + l1 * sz[i1] + l2 * sz[i2]
            zb = zbuf[ya:yb, xa:xb]
            win = inside & (z < zb - 1e-6)
            if not win.any():
                continue
            zb[win] = z[win]
            ids[ya:yb, xa:xb][win] = k
            col[ya:yb, xa:xb][win] = base * shade[ti]
            nrm[ya:yb, xa:xb][win] = n[ti]

    # outlines: part changes, depth jumps, or the surface turns
    edge = np.zeros((h, w), dtype=bool)
    zf = np.where(np.isfinite(zbuf), zbuf, 1e6)
    for dy, dx in ((0, 1), (1, 0)):
        a_id, b_id = ids[: h - dy, : w - dx], ids[dy:, dx:]
        a_z, b_z = zf[: h - dy, : w - dx], zf[dy:, dx:]
        dot = (nrm[: h - dy, : w - dx] * nrm[dy:, dx:]).sum(-1)
        e = (a_id != b_id) | (np.abs(a_z - b_z) > 0.35) | ((a_id >= 0) & (dot < 0.7))
        edge[: h - dy, : w - dx] |= e
    col[edge] = col[edge] * 0.25
    img = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).resize((width, height), Image.LANCZOS)

    cent = {}
    for k, (_, _, _, name) in enumerate(meshes):
        ys, xs = np.nonzero(ids == k)
        if len(xs):
            cent[name] = (float(xs.mean()) / ss, float(ys.mean()) / ss)
    return img, cent


def label_sides(img, cent, labels, size=15, pad=8):
    """Draw labels in the left and right margins with leader lines to the parts' visible centroids."""
    d = ImageDraw.Draw(img)
    fnt = font(size)
    items = [(n, cent[n], text) for n, text in labels if n in cent]
    left = sorted([i for i in items if i[1][0] < img.width / 2], key=lambda i: i[1][1])
    right = sorted([i for i in items if i[1][0] >= img.width / 2], key=lambda i: i[1][1])
    for side, group in (("L", left), ("R", right)):
        if not group:
            continue
        step = max(size + 8, (img.height - 2 * pad - 40) / max(len(group), 1))
        step = min(step, 44)
        y = max(pad + 30, group[0][1][1] - 10)
        for name, (cx, cy), text in group:
            y = max(y, pad + 30)
            tw = d.textlength(text, font=fnt)
            x = pad if side == "L" else img.width - pad - tw
            d.text((x, y), text, fill=(31, 41, 55), font=fnt)
            ax = x + tw + 6 if side == "L" else x - 6
            d.line([(ax, y + size * 0.6), (cx, cy)], fill=(107, 114, 128), width=1)
            d.ellipse([cx - 2.5, cy - 2.5, cx + 2.5, cy + 2.5], fill=(31, 41, 55))
            y += step
    return img
