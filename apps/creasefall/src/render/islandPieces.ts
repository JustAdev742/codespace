import { wedgePoints } from '../sim/physics.ts';
import type { Rng } from '../core/rng.ts';
import type { StaticPiece } from '../sim/types.ts';
import { add, boxFaces, foldedFace } from './faces.ts';
import type { Face } from './faces.ts';
import { clamp01 } from '../core/math.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { NONE } from './paperMesh.ts';
import type { P3, PaperMesh, Trait } from './paperMesh.ts';

const blush = mixRgb(PAPER.salmon, PAPER.cream, 0.55), sand = mixRgb(PAPER.kraft, PAPER.oat, 0.55);

export const ISLAND_TINTS: Record<string, readonly [Rgb, Rgb, Rgb]> = {
  wall: [PAPER.cream, PAPER.milk, blush],
  floor: [sand, PAPER.oat, mixRgb(PAPER.kraft, PAPER.salmon, 0.35)],
  cabinet: [PAPER.dusk, mixRgb(PAPER.mist, PAPER.dusk, 0.35), mixRgb(PAPER.slate, PAPER.dusk, 0.55)],
  drawer: [mixRgb(PAPER.mist, PAPER.milk, 0.3), mixRgb(PAPER.dusk, PAPER.mist, 0.45), PAPER.salmon],
  flute: [PAPER.kraft, mixRgb(PAPER.kraft, PAPER.oat, 0.5), mixRgb(PAPER.kraft, PAPER.coral, 0.45)],
  lantern: [PAPER.butter, mixRgb(PAPER.salmon, PAPER.butter, 0.35), mixRgb(PAPER.milk, PAPER.butter, 0.3)],
  staple: [PAPER.foil, PAPER.foil, PAPER.foil],
  pad: [PAPER.mist, mixRgb(PAPER.mist, PAPER.salmon, 0.4), mixRgb(PAPER.mist, PAPER.milk, 0.5)],
  pencil: [PAPER.butter, PAPER.coral, PAPER.dusk],
  eraser: [PAPER.salmon, PAPER.mist, PAPER.oat],
  pleat: [PAPER.coral, PAPER.butter, PAPER.mist],
  plank: [PAPER.kraft, mixRgb(PAPER.kraft, PAPER.umber, 0.45), sand],
  tower: [PAPER.milk, PAPER.coral, PAPER.slate],
  tape: [PAPER.butter, PAPER.mist, PAPER.coral],
};

const outward = (f: Face): P3 => [f.u[1] * f.v[2] - f.u[2] * f.v[1], f.u[2] * f.v[0] - f.u[0] * f.v[2], f.u[0] * f.v[1] - f.u[1] * f.v[0]];

/** A flat patch laid on a face, in the face's own metres. */
function patch(m: PaperMesh, f: Face, x0: number, y0: number, x1: number, y1: number, off: number, c: Rgb, t: Trait = {}): void {
  if (x1 - x0 < 0.02 || y1 - y0 < 0.02) return;
  const n = outward(f), at = (x: number, y: number): P3 => add(f.o, f.u, x, f.v, y, n, off);
  m.quad(at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), c, t);
}

/** Draws a piece only the island has. Returns false for the looks it shares with the yard. */
export function drawIslandPiece(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): boolean {
  const vary = (k = 0.04, c = base): Rgb => shade(c, 1 + rng.signed() * k);
  const faces = (): Face[] => boxFaces(p.sx, p.sy, p.sz);
  const thin = (f: Face, k = 0.6): boolean => Math.min(f.w, f.h) < k;
  if (p.shape === 'wedge') {
    if (p.look === 'plank') boardedWedge(m, p, base, rng);
    else return false;
    return true;
  }
  switch (p.look) {
    case 'wall':
      for (const f of faces()) foldedFace(m, f.o, f.u, f.v, f.w, f.h, thin(f) ? 'flat' : 'pyramid', 2.6, 0.045, (_, __, k) => shade(vary(0.018), k === 2 ? 1.03 : k === 0 ? 0.96 : 1), { thin: 0.12 });
      return true;
    case 'floor':
      for (const f of faces()) {
        if (f.side === 'bottom' && p.sy > 0.9) continue;
        foldedFace(m, f.o, f.u, f.v, f.w, f.h, f.side === 'top' || f.side === 'bottom' ? 'diag' : 'flat', 2.4, 0, () => vary(0.03));
      }
      return true;
    case 'lantern':
      if (p.shape === 'cylinder') drum(m, p, base, rng);
      else for (const f of faces()) {
        foldedFace(m, f.o, f.u, f.v, f.w, f.h, thin(f) ? 'flat' : 'pleat', 0.8, 0.05, (_, __, k) => shade(vary(0.02), k ? 1.03 : 0.94), { thin: 0.8, glow: 0.13 });
        if (!thin(f) && f.side !== 'top' && f.side !== 'bottom') for (const y of [0, f.h - 0.16]) patch(m, f, 0, y, f.w, y + 0.16, 0.07, PAPER.umber);
      }
      return true;
    case 'flute':
      for (const f of faces()) foldedFace(m, f.o, f.u, f.v, f.w, f.h, thin(f) ? 'flat' : 'pleat', 0.62, 0.07, (_, __, k) => shade(vary(0.02), k ? 1.03 : 0.9));
      return true;
    case 'pleat':
      for (const f of faces()) {
        const flat = f.side !== 'top';
        foldedFace(m, f.o, f.u, f.v, f.w, f.h, flat ? 'flat' : 'pleat', 0.95, 0.24, (i, __, k) => shade(mixRgb(base, PAPER.milk, i % 4 === 0 ? 0.5 : 0), (k ? 1.04 : 0.9) + rng.signed() * 0.015), { thin: 0.35 });
      }
      return true;
    case 'plank': boards(m, p, base, rng); return true;
    case 'cabinet': cabinet(m, p, base, rng); return true;
    case 'drawer': drawer(m, p, base); return true;
    case 'staple':
      for (const f of faces()) {
        if (f.side === 'bottom' && p.sy > 3) continue;
        const wide = !thin(f, 0.9), e = Math.min(f.w, f.h) * 0.16;
        foldedFace(m, f.o, f.u, f.v, f.w, f.h, 'flat', 1, 0, () => vary(0.05), { gloss: 1 });
        if (wide) patch(m, f, e, e, f.w - e, f.h - e, 0.012, shade(base, 1.08), { gloss: 1 });
      }
      return true;
    case 'eraser': eraser(m, p, base); return true;
    case 'tape': tape(m, p, base); return true;
    case 'pencil': pencilShape(m, p, base, rng); return true;
    case 'pad': pad(m, p, base, rng); return true;
    case 'tower': {
      const n = p.sx > 6 ? 16 : 10, rows = Math.max(1, Math.round(p.sy / 6));
      m.tube(Array.from({ length: rows + 1 }, (_, i) => ({ y: -p.sy / 2 + (p.sy * i) / rows, rx: p.sx / 2 })), n, () => vary(0.035), { thin: 0.1 });
      return true;
    }
    default: return false;
  }
}

/** A great paper lantern: a deep concertina held by dark hoops, with a zigzag printed round its middle and light in its folds. */
function drum(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const h = p.sy, r = p.sx / 2, lamp = p.sx > 6, n = Math.max(6, Math.round(h / (lamp ? 0.6 : 0.34)) & ~1), sides = lamp ? 12 : 14;
  const glow = lamp ? 0.75 : 0.3, wide = (t: number): number => r * (0.62 + 0.38 * Math.sin(Math.PI * (0.16 + t * 0.68)));
  const rings = Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return { y: -h / 2 + h * t, rx: wide(t) * (i % 2 ? 1 : lamp ? 0.955 : 0.915) }; });
  const mid = n / 2, print = mixRgb(base, PAPER.brick, 0.72), warm = mixRgb(base, PAPER.milk, 0.5);
  m.tube(rings, sides, (i, k) => {
    if (lamp) return shade(base, (i % 2 ? 1.04 : 0.95) + rng.signed() * 0.015);
    // Two rows of teeth that meet at the middle, and paler paper towards the ends, where the light is nearest.
    const d = Math.abs(i + 0.5 - mid), tooth = d < 1 || (d < 2 && k % 2 === (i < mid ? 0 : 1));
    return shade(tooth ? print : mixRgb(base, warm, clamp01(d / mid - 0.35)), (i % 2 ? 1.06 : 0.84) + rng.signed() * 0.02);
  }, { thin: 0.9, glow }, false);
  const hoop = (y: number, k: number, tall: number, c: Rgb): void => { m.tube([{ y: y - tall / 2, rx: k }, { y: y + tall / 2, rx: k }], sides, () => c, {}, false); };
  if (lamp) { for (const y of [-h / 2, h / 2]) hoop(y, r * 0.72, 0.24, PAPER.slate); return; }
  for (const t of [0.22, 0.78]) hoop(-h / 2 + h * t, wide(t) + 0.02, 0.07, PAPER.umber);
  hoop(-h / 2 + 0.1, r * 0.84, 0.3, PAPER.slate); hoop(h / 2, r * 0.8, 0.2, PAPER.slate);
  // The open top, with the glow of what burns inside.
  m.tube([{ y: h / 2 + 0.02, rx: r * 0.68 }, { y: h / 2 + 0.13, rx: r * 0.66 }], sides, () => PAPER.butter, { glow: 0.95 }, false);
}

function boards(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const long = p.sz >= p.sx, length = long ? p.sz : p.sx, n = Math.max(1, Math.min(40, Math.round(length / 0.85))), y = p.sy / 2;
  for (const f of boxFaces(p.sx, p.sy, p.sz)) if (f.side !== 'top') foldedFace(m, f.o, f.u, f.v, f.w, f.h, 'flat', 1, 0, () => shade(base, 0.92));
  for (let i = 0; i < n; i++) {
    const a = -length / 2 + (length * i) / n, b = a + length / n, c = shade(base, 1 + rng.signed() * 0.07);
    if (long) m.quad([-p.sx / 2, y, b], [p.sx / 2, y, b], [p.sx / 2, y, a], [-p.sx / 2, y, a], c);
    else m.quad([a, y, p.sz / 2], [b, y, p.sz / 2], [b, y, -p.sz / 2], [a, y, -p.sz / 2], c);
  }
}

function boardedWedge(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const w = wedgePoints(p.sx, p.sy, p.sz), at = (i: number): P3 => [w[i * 3]!, w[i * 3 + 1]!, w[i * 3 + 2]!];
  const n = Math.max(3, Math.round(p.sz / 0.6)), mix3 = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i < n; i++) m.quad(mix3(at(0), at(4), i / n), mix3(at(1), at(5), i / n), mix3(at(1), at(5), (i + 1) / n), mix3(at(0), at(4), (i + 1) / n), shade(base, 1 + rng.signed() * 0.07));
  const side = shade(base, 0.88);
  m.tri(at(1), at(3), at(5), side).tri(at(2), at(0), at(4), side).quad(at(3), at(2), at(4), at(5), side);
}

/** A filing cabinet the size of a house: drawer fronts in two columns with a label and a handle each. */
function cabinet(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  for (const f of boxFaces(p.sx, p.sy, p.sz)) {
    if (f.side === 'bottom') continue;
    if (f.side !== 'z') { foldedFace(m, f.o, f.u, f.v, f.w, f.h, f.side === 'top' ? 'diag' : 'pyramid', 3.4, 0.06, () => shade(base, 1 + rng.signed() * 0.04), { gloss: 0.16 }); continue; }
    foldedFace(m, f.o, f.u, f.v, f.w, f.h, 'flat', 1, 0, () => shade(base, 0.8), { gloss: 0.1 });
    const w = f.w / 2;
    for (let y = 1.0; y < f.h - 1.4; y += 2.1) for (let c = 0; c < 2; c++) front(m, f, c * w + 0.18, y + 0.62, w - 0.36, Math.min(1.86, f.h - y - 0.7), shade(base, 1.06 + rng.signed() * 0.05), 0.06);
  }
}

/** One drawer front on a face: a raised panel, its label and its handle. */
function front(m: PaperMesh, f: Face, x: number, y: number, w: number, h: number, c: Rgb, off: number): void {
  if (h < 0.7) return;
  patch(m, f, x, y, x + w, y + h, off, c, { gloss: 0.16 });
  const cx = x + w / 2;
  patch(m, f, cx - 0.62, y + h * 0.5, cx + 0.62, y + h * 0.5 + 0.46, off + 0.02, PAPER.milk);
  patch(m, f, cx - 0.46, y + h * 0.5 + 0.2, cx + 0.3, y + h * 0.5 + 0.25, off + 0.03, PAPER.slate);
  patch(m, f, cx - 0.5, y + h * 0.18, cx + 0.5, y + h * 0.18 + 0.13, off + 0.05, PAPER.foil, { gloss: 1 });
}

function drawer(m: PaperMesh, p: StaticPiece, base: Rgb): void {
  const dark = shade(base, 0.9);
  for (const f of boxFaces(p.sx, p.sy, p.sz)) {
    foldedFace(m, f.o, f.u, f.v, f.w, f.h, 'flat', 1, 0, () => (f.side === 'top' ? PAPER.oat : dark), { gloss: 0.1 });
    if (f.side === 'z' && f.o[2] > 0) front(m, f, 0.03, 0.03, f.w - 0.06, f.h - 0.06, base, 0.03);
    // The files inside, packed level: a row of tabs across the top.
    if (f.side === 'top') for (let y = 0.24; y < f.h - 0.2; y += 0.34) { const c = [PAPER.milk, PAPER.salmon, PAPER.mist, PAPER.butter][Math.round(y * 3) % 4]!, a = ((y * 7) % 3) / 3 * (f.w - 1.1); patch(m, f, 0.1, y, f.w - 0.1, y + 0.2, 0.012, PAPER.cream); patch(m, f, 0.2 + a, y + 0.03, 1 + a, y + 0.17, 0.022, c); }
  }
}

/** Two-tone, in a printed paper sleeve. */
function eraser(m: PaperMesh, p: StaticPiece, base: Rgb): void {
  const { sx, sy, sz } = p, cut = sx * 0.3, sleeve = base[2] > base[0] ? PAPER.slate : PAPER.mist, e = 0.03, bevel = Math.min(sy, sz) * 0.12;
  for (const s of [-1, 1]) {
    const a: P3[] = [[0, -sy / 2, -sz / 2], [0, -sy / 2, sz / 2], [0, sy / 2, sz / 2], [0, sy / 2, -sz / 2]].map(([, y, z]): P3 => [s * cut, y!, z!]);
    const b: P3[] = [[-sy / 2, -sz / 2], [-sy / 2, sz / 2], [sy / 2 - bevel, sz / 2 - bevel * 0.4], [sy / 2 - bevel, -sz / 2 + bevel * 0.4]].map(([y, z]): P3 => [s * sx / 2, y!, z!]);
    const c = s < 0 ? base : shade(base, 0.96);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; if (s > 0) m.quad(a[j]!, a[i]!, b[i]!, b[j]!, c); else m.quad(a[i]!, a[j]!, b[j]!, b[i]!, c); }
    m.poly(s > 0 ? [...b].reverse() : b, shade(c, 1.05));
  }
  m.box(0, 0, 0, cut * 2, sy + e, sz + e, (f) => shade(sleeve, f === 0 ? 1.04 : 0.98));
  for (const s of [-1, 1]) m.box(s * cut * 0.7, 0, 0, cut * 0.24, sy + e * 2, sz + e * 2, PAPER.milk, {}, 2);
}

/** A roll of tape standing on its edge in a holder. */
function tape(m: PaperMesh, p: StaticPiece, base: Rgb): void {
  const r = Math.min(p.sx, p.sy) / 2, inner = r * 0.5, n = 18, z = p.sz / 2, y0 = p.sy / 2 - r;
  const at = (i: number, k: number, zz: number): P3 => { const a = (i / n) * Math.PI * 2; return [Math.cos(a) * k, y0 + Math.sin(a) * k, zz]; };
  for (let i = 0; i < n; i++) {
    const c = shade(base, i % 2 ? 1.04 : 0.95), side = mixRgb(base, PAPER.milk, 0.35);
    m.quad(at(i, r, z), at(i, r, -z), at(i + 1, r, -z), at(i + 1, r, z), c, { gloss: 0.7, thin: 0.3 });
    m.quad(at(i, inner, -z), at(i, inner, z), at(i + 1, inner, z), at(i + 1, inner, -z), PAPER.kraft);
    m.quad(at(i, inner, z), at(i, r, z), at(i + 1, r, z), at(i + 1, inner, z), side, { gloss: 0.4 });
    m.quad(at(i, r, -z), at(i, inner, -z), at(i + 1, inner, -z), at(i + 1, r, -z), side, { gloss: 0.4 });
  }
  const foot = p.sy * 0.42;
  for (const s of [-1, 1]) m.sheet([[-p.sx / 2, -p.sy / 2, s * (z + 0.02)], [p.sx / 2, -p.sy / 2, s * (z + 0.02)], [p.sx * 0.26, -p.sy / 2 + foot, s * (z + 0.02)], [-p.sx * 0.26, -p.sy / 2 + foot, s * (z + 0.02)]], PAPER.slate, PAPER.slate);
}

/** Six flat sides, a sharpened end and a printed band. Boxes lie along their longest side, cylinders stand. */
function pencilShape(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const up = p.shape === 'cylinder', length = up ? p.sy : p.sz, r = p.sx / 2;
  const tip = up ? 0 : Math.min(1.5, length * 0.24);
  const put = (a: number, k: number, along: number): P3 => { const x = Math.sin(a) * r * k, y = Math.cos(a) * r * k; return up ? [x, along, y] : [x, y * (p.sy / p.sx), -along]; };
  const ring = (i: number): number => (i / 6) * Math.PI * 2 + (up ? 0 : Math.PI / 6);
  const k6 = up ? 1 : 1 / Math.cos(Math.PI / 6);
  const span = (from: number, to: number, k0: number, k1: number, c: Rgb, t: Trait = {}): void => {
    for (let i = 0; i < 6; i++) { const a = ring(i), b = ring(i + 1); m.quad(put(a, k0, from), put(b, k0, from), put(b, k1, to), put(a, k1, to), shade(c, (i % 2 ? 1.03 : 0.95) + rng.signed() * 0.01), t); }
  };
  const lo = -length / 2, hi = length / 2 - tip;
  span(lo, lo + Math.min(0.5, length * 0.08), k6, k6, up ? base : PAPER.salmon);
  span(lo + Math.min(0.5, length * 0.08), lo + Math.min(0.9, length * 0.14), k6 * 1.02, k6 * 1.02, PAPER.foil, { gloss: 1 });
  span(lo + Math.min(0.9, length * 0.14), hi, k6, k6, base, { gloss: 0.25 });
  if (tip > 0) { span(hi, hi + tip * 0.68, k6, k6 * 0.32, PAPER.oat); span(hi + tip * 0.68, hi + tip, k6 * 0.32, 0.02, PAPER.slate); } else { const cap = Array.from({ length: 6 }, (_, i) => put(ring(i), k6, hi)); m.poly(cap, PAPER.oat); }
  m.poly(Array.from({ length: 6 }, (_, i) => put(ring(5 - i), k6, lo)), PAPER.salmon);
}

/** A thick pad of blotting paper: pinked edge, soft layers, old stains. */
function pad(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const r = p.sx / 2, n = 44, layers = 4, h = p.sy / layers, y1 = p.sy / 2;
  const at = (i: number, k: number, y: number): P3 => { const a = (i / n) * Math.PI * 2, rr = r * k * (i % 2 ? 0.965 : 1); return [Math.sin(a) * rr, y, Math.cos(a) * rr]; };
  for (let l = 0; l < layers; l++) for (let i = 0; i < n; i++) {
    const y = -p.sy / 2 + l * h, k = 1 - (l % 2) * 0.012;
    m.quad(at(i, k, y), at(i + 1, k, y), at(i + 1, k, y + h), at(i, k, y + h), shade(base, (l % 2 ? 0.94 : 1.02) + rng.signed() * 0.02));
  }
  for (let i = 0; i < n; i++) m.tri([0, y1, 0], at(i, 1, y1), at(i + 1, 1, y1), shade(base, 1.04), NONE);
  const spots = 2 + Math.floor(rng.next() * 3);
  for (let s = 0; s < spots; s++) {
    const a = rng.range(0, 6.28), d = r * rng.range(0.2, 0.66), size = r * rng.range(0.1, 0.26), cx = Math.sin(a) * d, cz = Math.cos(a) * d, c = mixRgb(base, PAPER.ink, 0.42);
    const blob = Array.from({ length: 14 }, (_, i): P3 => { const b = (i / 14) * 6.283, q = size * (1 + 0.22 * Math.sin(b * 3 + s) + 0.12 * Math.sin(b * 5)); return [cx + Math.sin(b) * q, y1 + 0.012 + s * 0.004, cz + Math.cos(b) * q]; });
    for (let i = 0; i < 14; i++) m.tri([cx, y1 + 0.012 + s * 0.004, cz], blob[i]!, blob[(i + 1) % 14]!, c, NONE);
  }
}
