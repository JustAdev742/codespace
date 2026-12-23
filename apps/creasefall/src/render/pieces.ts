import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { Rng } from '../core/rng.ts';
import { pieceQuat, wedgePoints } from '../sim/physics.ts';
import type { StaticPiece } from '../sim/types.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import type { P3, PaperMesh, Trait } from './paperMesh.ts';

type Style = 'pyramid' | 'pleat' | 'flat' | 'diag';

const add = (o: P3, u: P3, a: number, v: P3, b: number, n: P3, c: number): P3 => [
  o[0] + u[0] * a + v[0] * b + n[0] * c, o[1] + u[1] * a + v[1] * b + n[1] * c, o[2] + u[2] * a + v[2] * b + n[2] * c,
];

/** Fills a rectangle with folded cells. `u` cross `v` must point out of the surface. */
export function foldedFace(
  m: PaperMesh, o: P3, u: P3, v: P3, w: number, h: number, style: Style, cell: number, relief: number,
  color: (i: number, j: number, k: number) => Rgb, t: Trait = {},
): void {
  const n: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const nu = style === 'flat' ? 1 : Math.max(1, Math.round(w / cell));
  const nv = style === 'flat' || style === 'pleat' ? 1 : Math.max(1, Math.round(h / cell));
  const du = w / nu, dv = h / nv;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const at = (a: number, b: number, c = 0): P3 => add(o, u, (i + a) * du, v, (j + b) * dv, n, c);
      if (style === 'flat') m.quad(at(0, 0), at(1, 0), at(1, 1), at(0, 1), color(i, j, 0), t);
      else if (style === 'pleat') {
        m.quad(at(0, 0), at(0.5, 0, relief), at(0.5, 1, relief), at(0, 1), color(i, j, 0), t);
        m.quad(at(0.5, 0, relief), at(1, 0), at(1, 1), at(0.5, 1, relief), color(i, j, 1), t);
      } else if (style === 'diag') {
        if ((i + j) % 2) m.tri(at(0, 0), at(1, 0), at(1, 1), color(i, j, 0), 7, t).tri(at(0, 0), at(1, 1), at(0, 1), color(i, j, 1), 7, t);
        else m.tri(at(0, 0), at(1, 0), at(0, 1), color(i, j, 0), 7, t).tri(at(1, 0), at(1, 1), at(0, 1), color(i, j, 1), 7, t);
      } else {
        const c = at(0.5, 0.5, relief);
        m.tri(at(0, 0), at(1, 0), c, color(i, j, 0), 7, t).tri(at(1, 0), at(1, 1), c, color(i, j, 1), 7, t)
          .tri(at(1, 1), at(0, 1), c, color(i, j, 2), 7, t).tri(at(0, 1), at(0, 0), c, color(i, j, 3), 7, t);
      }
    }
  }
}

const TINTS: Record<string, readonly [Rgb, Rgb, Rgb]> = {
  panel: [PAPER.cream, PAPER.milk, PAPER.salmon],
  envelope: [PAPER.milk, PAPER.cream, PAPER.oat],
  card: [PAPER.kraft, mixRgb(PAPER.kraft, PAPER.oat, 0.45), mixRgb(PAPER.kraft, PAPER.umber, 0.35)],
  stack: [PAPER.milk, PAPER.salmon, PAPER.mist],
  ruler: [PAPER.butter, PAPER.oat, PAPER.kraft],
  foil: [PAPER.foil, PAPER.foil, PAPER.foil],
  vellum: [PAPER.vellum, PAPER.vellum, PAPER.vellum],
  post: [PAPER.umber, PAPER.kraft, PAPER.slate],
  crate: [PAPER.kraft, PAPER.coral, PAPER.oat],
  counter: [PAPER.oat, PAPER.coral, PAPER.slate],
  roof: [PAPER.coral, PAPER.brick, PAPER.salmon],
  base: [PAPER.slate, PAPER.kraft, PAPER.oat],
};

interface Face { o: P3; u: P3; v: P3; w: number; h: number; side: 'top' | 'bottom' | 'x' | 'z' }

function boxFaces(sx: number, sy: number, sz: number): Face[] {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  return [
    { o: [-x, y, z], u: [1, 0, 0], v: [0, 0, -1], w: sx, h: sz, side: 'top' },
    { o: [-x, -y, -z], u: [1, 0, 0], v: [0, 0, 1], w: sx, h: sz, side: 'bottom' },
    { o: [-x, -y, z], u: [1, 0, 0], v: [0, 1, 0], w: sx, h: sy, side: 'z' },
    { o: [x, -y, -z], u: [-1, 0, 0], v: [0, 1, 0], w: sx, h: sy, side: 'z' },
    { o: [x, -y, z], u: [0, 0, -1], v: [0, 1, 0], w: sz, h: sy, side: 'x' },
    { o: [-x, -y, -z], u: [0, 0, 1], v: [0, 1, 0], w: sz, h: sy, side: 'x' },
  ];
}

const q = new Quaternion();
const one = new Vector3(1, 1, 1);

/** Draws one solid piece of the level as the paper object it stands for. */
export function drawPiece(m: PaperMesh, p: StaticPiece, index: number): void {
  if (p.look === 'hidden') return;
  const rng = new Rng(9001 + index * 17);
  const r = pieceQuat(p);
  m.push(new Matrix4().compose(new Vector3(p.x, p.y, p.z), q.set(r.x, r.y, r.z, r.w), one));
  const base = TINTS[p.look]![p.tint % 3]!;
  const vary = (amount = 0.05): Rgb => shade(base, 1 + rng.signed() * amount);

  if (p.shape === 'cylinder') {
    const round = p.look === 'base' ? 14 : 6;
    m.tube([{ y: -p.sy / 2, rx: p.sx / 2 }, { y: p.sy / 2, rx: p.sx / 2 }], round, () => vary(0.07), {}, false);
    if (p.look === 'post' && p.sy > 8) spiralBand(m, p);
  } else if (p.shape === 'wedge') {
    drawWedge(m, p, base, rng);
  } else {
    switch (p.look) {
      case 'stack': drawStack(m, p, rng); break;
      case 'crate': drawCrate(m, p, base, rng); break;
      case 'counter': drawCounter(m, p, base, rng); break;
      case 'ruler': drawRuler(m, p, base); break;
      case 'roof': drawRoof(m, p, base, rng); break;
      case 'envelope': drawEnvelope(m, p, base, rng); break;
      case 'card':
        for (const f of boxFaces(p.sx, p.sy, p.sz)) {
          const thin = Math.min(f.w, f.h) < 0.6;
          foldedFace(m, f.o, f.u, f.v, f.w, f.h, thin ? 'flat' : 'pleat', 0.24, 0.026, (_, __, k) => shade(vary(0.025), k ? 1.0 : 0.95));
        }
        break;
      case 'foil':
        for (const f of boxFaces(p.sx, p.sy, p.sz)) foldedFace(m, f.o, f.u, f.v, f.w, f.h, Math.min(f.w, f.h) < 0.5 ? 'flat' : 'pyramid', 0.42, 0.035, () => vary(0.08), { gloss: 1 });
        break;
      default:
        for (const f of boxFaces(p.sx, p.sy, p.sz)) {
          const thin = Math.min(f.w, f.h) < 0.6;
          foldedFace(m, f.o, f.u, f.v, f.w, f.h, thin ? 'flat' : 'pyramid', 1.7, 0.05, () => vary(0.035));
        }
    }
  }
  m.pop();
}

function drawStack(m: PaperMesh, p: StaticPiece, rng: Rng): void {
  const layers = Math.max(1, Math.min(26, Math.round(p.sy / 0.17)));
  const h = p.sy / layers;
  const cards = [PAPER.milk, PAPER.cream, PAPER.salmon, PAPER.oat, PAPER.mist, PAPER.cream];
  const bias = p.tint;
  for (let i = 0; i < layers; i++) {
    const top = i === layers - 1;
    const slip = top ? 0 : 0.035;
    const c = top ? shade(cards[bias]!, 1.0) : shade(cards[(rng.int(4) + bias) % cards.length]!, 1 + rng.signed() * 0.05);
    const y = -p.sy / 2 + (i + 0.5) * h;
    // Every sheet but the top hides its upper face.
    m.box(rng.signed() * slip, y, rng.signed() * slip, p.sx, h, p.sz, c, {}, top ? 0 : 1 | (i ? 2 : 0));
  }
  // Ruled lines printed on the top card.
  if (Math.min(p.sx, p.sz) > 1.5) {
    const y = p.sy / 2 + 0.006;
    const x = p.sx / 2 - 0.12;
    const line = mixRgb(cards[bias]!, PAPER.dusk, 0.35);
    for (let z = -p.sz / 2 + 0.55; z < p.sz / 2 - 0.1; z += 0.3) {
      m.quad([-x, y, z + 0.012], [x, y, z + 0.012], [x, y, z - 0.012], [-x, y, z - 0.012], line);
    }
    const z = -p.sz / 2 + 0.32;
    m.quad([-x, y, z + 0.02], [x, y, z + 0.02], [x, y, z - 0.02], [-x, y, z - 0.02], PAPER.coral);
  }
}

function drawCrate(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const { sx, sy, sz } = p;
  const x = sx / 2, y = sy / 2, z = sz / 2;
  for (const f of boxFaces(sx, sy, sz)) {
    foldedFace(m, f.o, f.u, f.v, f.w, f.h, f.side === 'top' || f.side === 'bottom' ? 'flat' : 'pyramid', 9, 0.02, () => shade(base, 1 + rng.signed() * 0.06));
  }
  // Two flaps meet under a strip of tape that runs down the sides.
  const flap = shade(base, 1.06), tape = mixRgb(PAPER.butter, PAPER.cream, 0.5);
  const e = 0.03, seam = 0.015;
  m.quad([-x, y + e, z], [x, y + e, z], [x, y + 0.012, seam], [-x, y + 0.012, seam], flap);
  m.quad([-x, y + 0.012, -seam], [x, y + 0.012, -seam], [x, y + e, -z], [-x, y + e, -z], flap);
  const t = Math.min(0.16, sz * 0.1);
  m.quad([-x - 0.008, y + 0.026, t], [x + 0.008, y + 0.026, t], [x + 0.008, y + 0.026, -t], [-x - 0.008, y + 0.026, -t], tape);
  for (const s of [-1, 1]) {
    const px = s * (x + 0.026);
    const a: P3 = [px, y + 0.026, s * t], b: P3 = [px, y - sy * 0.24, s * t], c: P3 = [px, y - sy * 0.24, -s * t], d: P3 = [px, y + 0.026, -s * t];
    m.quad(a, b, c, d, tape);
  }
  // "This way up" arrows on the front.
  const s = Math.min(sx, sy) * 0.16;
  const zf = z + 0.024;
  for (const k of [-1, 1]) {
    const cx = -x + sx * 0.5 + k * s * 1.05;
    const cy = -sy * 0.1;
    m.tri([cx - s * 0.7, cy + s * 0.2, zf], [cx + s * 0.7, cy + s * 0.2, zf], [cx, cy + s * 1.2, zf], PAPER.slate, 0);
    m.quad([cx - s * 0.26, cy - s, zf], [cx + s * 0.26, cy - s, zf], [cx + s * 0.26, cy + s * 0.2, zf], [cx - s * 0.26, cy + s * 0.2, zf], PAPER.slate);
  }
}

function drawCounter(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const top = 0.09;
  const body = p.sy - top;
  for (const f of boxFaces(p.sx - 0.14, body, p.sz - 0.12)) {
    if (f.side === 'top') continue;
    const o: P3 = [f.o[0], f.o[1] - top / 2, f.o[2]];
    foldedFace(m, o, f.u, f.v, f.w, f.h, f.w > 0.7 ? 'pleat' : 'flat', 0.45, 0.03, (_, __, k) => shade(base, (k ? 1.02 : 0.95) + rng.signed() * 0.02));
  }
  m.box(0, p.sy / 2 - top / 2, 0, p.sx, top, p.sz, shade(mixRgb(base, PAPER.milk, 0.55), 1));
}

function drawRuler(m: PaperMesh, p: StaticPiece, base: Rgb): void {
  m.box(0, 0, 0, p.sx, p.sy, p.sz, base);
  ticks(m, p.sx, p.sz, (z) => p.sy / 2 + 0.006 + z * 0);
}

function ticks(m: PaperMesh, width: number, length: number, yAt: (z: number) => number): void {
  const x = width / 2;
  let i = 0;
  for (let z = length / 2 - 0.1; z > -length / 2 + 0.05; z -= 0.2, i++) {
    const l = i % 5 === 0 ? 0.62 : 0.3;
    const a = z + 0.014, b = z - 0.014;
    m.quad([-x + 0.04, yAt(a), a], [-x + l, yAt(a), a], [-x + l, yAt(b), b], [-x + 0.04, yAt(b), b], PAPER.slate);
    m.quad([x - l, yAt(a), a], [x - 0.04, yAt(a), a], [x - 0.04, yAt(b), b], [x - l, yAt(b), b], PAPER.slate);
  }
}

function drawWedge(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  const w = wedgePoints(p.sx, p.sy, p.sz);
  const at = (i: number): P3 => [w[i * 3]!, w[i * 3 + 1]!, w[i * 3 + 2]!];
  // 0,1 front bottom; 2,3 back bottom; 4,5 back top.
  const n = Math.max(1, Math.round(p.sz / 1.3));
  const lerp3 = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n;
    m.quad(lerp3(at(0), at(4), t0), lerp3(at(1), at(5), t0), lerp3(at(1), at(5), t1), lerp3(at(0), at(4), t1), shade(base, 1 + rng.signed() * 0.03));
  }
  const side = shade(base, 0.92);
  m.tri(at(1), at(3), at(5), side);
  m.tri(at(2), at(0), at(4), side);
  m.quad(at(3), at(2), at(4), at(5), side);
  if (p.look === 'ruler') {
    const slope = p.sy / p.sz;
    ticks(m, p.sx, p.sz, (z) => -slope * z + 0.01);
  }
}

function drawRoof(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  for (const f of boxFaces(p.sx, p.sy, p.sz)) {
    const wide = f.side === 'top';
    foldedFace(m, f.o, f.u, f.v, f.w, f.h, wide ? 'pleat' : 'flat', 0.7, 0.16, (_, __, k) => shade(base, (k ? 1.03 : 0.93) + rng.signed() * 0.02), { thin: 0.35 });
  }
}

/** Walls made from opened envelopes: gummed flaps on the faces, airmail edging along the top. */
function drawEnvelope(m: PaperMesh, p: StaticPiece, base: Rgb, rng: Rng): void {
  for (const f of boxFaces(p.sx, p.sy, p.sz)) {
    const thin = Math.min(f.w, f.h) < 0.5;
    foldedFace(m, f.o, f.u, f.v, f.w, f.h, thin ? 'flat' : 'pyramid', 2.7, 0.045, (_, __, k) => shade(base, (k === 2 ? 1.03 : k === 0 ? 0.965 : 1) + rng.signed() * 0.015), { thin: 0.12 });
    if (f.side !== 'x' && f.side !== 'z') continue;
    if (thin || f.w < 0.9 || f.h < 0.6) continue;
    const n: P3 = [f.u[1] * f.v[2] - f.u[2] * f.v[1], f.u[2] * f.v[0] - f.u[0] * f.v[2], f.u[0] * f.v[1] - f.u[1] * f.v[0]];
    const count = Math.round(f.w / 0.46);
    const step = f.w / count;
    for (let i = 0; i < count; i++) {
      if (i % 2) continue;
      const a = i * step, lean = Math.min(0.13, step * 0.3);
      const lo = f.h - 0.26, hi = f.h - 0.08;
      m.quad(
        add(f.o, f.u, a + 0.05, f.v, lo, n, 0.055), add(f.o, f.u, a + step * 0.9 - lean + 0.05, f.v, lo, n, 0.055),
        add(f.o, f.u, Math.min(a + step * 0.9 + 0.05, f.w), f.v, hi, n, 0.055), add(f.o, f.u, a + lean + 0.05, f.v, hi, n, 0.055),
        i % 4 ? PAPER.dusk : PAPER.coral,
      );
    }
  }
}

function spiralBand(m: PaperMesh, p: StaticPiece): void {
  const r = p.sx / 2 + 0.015;
  const n = Math.round(p.sy / 0.34);
  for (let i = 0; i < n; i++) {
    const a0 = i * 0.8, a1 = a0 + 0.8;
    const y0 = -p.sy / 2 + (i / n) * p.sy, y1 = y0 + p.sy / n;
    m.quad(
      [Math.sin(a0) * r, y0, Math.cos(a0) * r], [Math.sin(a1) * r, y1, Math.cos(a1) * r],
      [Math.sin(a1) * r, y1 + 0.16, Math.cos(a1) * r], [Math.sin(a0) * r, y0 + 0.16, Math.cos(a0) * r], PAPER.coral,
    );
  }
}
