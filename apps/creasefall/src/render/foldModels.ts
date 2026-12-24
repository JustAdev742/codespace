import { BufferAttribute } from 'three/webgpu';
import type { BufferGeometry } from 'three/webgpu';
import { BALANCE } from '../config/balance.ts';
import { hypot } from '../core/math.ts';
import { BRIDGE, COLUMNS, DOME, DOME_RINGS, DOOR_TOP, LINTEL, LOW_WALL, PANEL, SILL, SLOPE, pieceSheets } from '../sim/pieceShapes.ts';
import type { PieceKind } from '../sim/types.ts';
import { ALL, PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import type { Rgb } from './palette.ts';

const W = BALANCE.fold.cell / 2, H = BALANCE.fold.level, C = BALANCE.fold.cell;
const RUN = hypot(C, H);
/** Half the drawn thickness of a sheet, and how far its folds stand out. */
const T = 0.045, BUMP = 0.034;

/** Palette slots, filled per paper stock. */
export const Tone = { main: 1, hem: 2, accent: 3 } as const;

const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix3 = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const len = (a: P3): number => hypot(a[0], a[1], a[2]);
const grey = (k: number): Rgb => [k * 0.93, k * 0.93, k * 0.93];

/**
 * How a kind lies in space: the point it unfolds from, the direction it unfolds in, the side its folds
 * stand out to, and the length of one strip of the accordion it starts as.
 */
export const FRAMES: Record<0 | 1 | 2, { from: P3; along: P3; out: P3; strip: number }> = {
  [PANEL]: { from: [0, 0, 0], along: [0, 1, 0], out: [0, 0, 1], strip: H / 4 },
  [SLOPE]: { from: [0, 0, W], along: [0, H / RUN, -C / RUN], out: [0, C / RUN, H / RUN], strip: RUN / 6 },
  [BRIDGE]: { from: [0, 0, W], along: [0, 0, -1], out: [0, 1, 0], strip: 1 },
};

/** Builds a piece and remembers how its cut-away flaps swing. */
class Builder {
  readonly mesh = new PaperMesh();
  private readonly swings: Array<readonly [vertex: number, x: number, y: number, z: number, angle: number]> = [];
  private count = 0;

  private tone(slot: number): void { this.mesh.currentSlot = slot; }

  /**
   * A flat rectangle of folded paper: a quilt of diamonds inside a turned-over hem. `a` is a corner,
   * `u` and `v` run along its sides. The grid is that of the whole piece, so a cut piece keeps its pattern.
   */
  quilt(at: (x: number, y: number, lift: number) => P3, x0: number, x1: number, y0: number, y1: number, xs: readonly number[], ys: readonly number[], hem: (x: number, y: number) => boolean): void {
    const m = this.mesh;
    const lines = (all: readonly number[], lo: number, hi: number): number[] => [lo, ...all.filter((v) => v > lo + 0.05 && v < hi - 0.05), hi];
    const gx = lines(xs, x0, x1), gy = lines(ys, y0, y1);
    const lift = (x: number, y: number): number => {
      const i = xs.indexOf(x), j = ys.indexOf(y);
      if (i <= 1 || j <= 0 || i >= xs.length - 2 || j >= ys.length - 1 || x === x0 || x === x1 || y === y0 || y === y1) return 0;
      return (i + j) % 2 ? BUMP : -BUMP;
    };
    for (let j = 0; j + 1 < gy.length; j++) {
      for (let i = 0; i + 1 < gx.length; i++) {
        const X0 = gx[i]!, X1 = gx[i + 1]!, Y0 = gy[j]!, Y1 = gy[j + 1]!;
        const edge = hem((X0 + X1) / 2, (Y0 + Y1) / 2);
        this.tone(edge ? Tone.hem : Tone.main);
        const li = xs.findIndex((v) => v >= X0 - 1e-6), lj = ys.findIndex((v) => v >= Y0 - 1e-6);
        const odd = (li + lj) % 2 === 1;
        for (const s of [1, -1]) {
          const p = (x: number, y: number): P3 => at(x, y, T * s + lift(x, y));
          const a = p(X0, Y0), b = p(X1, Y0), c = p(X1, Y1), d = p(X0, Y1);
          const l = 0.965 + ((li * 7 + lj * 13) % 5) * 0.016, k = grey(l), k2 = grey(l + (odd ? 0.045 : -0.045));
          if (edge) { if (s > 0) m.quad(a, b, c, d, k); else m.quad(b, a, d, c, k); } else if (odd) {
            if (s > 0) m.tri(a, b, c, k, ALL).tri(a, c, d, k2, ALL); else m.tri(b, a, c, k, ALL).tri(c, a, d, k2, ALL);
          } else if (s > 0) m.tri(a, b, d, k, ALL).tri(b, c, d, k2, ALL); else m.tri(b, a, d, k, ALL).tri(c, b, d, k2, ALL);
        }
      }
    }
    // The cut edges of the board.
    this.tone(Tone.hem);
    const rim = (p: P3, q: P3, r: P3, s: P3): void => { m.quad(p, q, r, s, grey(0.9)); };
    for (let i = 0; i + 1 < gx.length; i++) {
      const X0 = gx[i]!, X1 = gx[i + 1]!;
      rim(at(X0, y0, -T), at(X1, y0, -T), at(X1, y0, T), at(X0, y0, T));
      rim(at(X1, y1, -T), at(X0, y1, -T), at(X0, y1, T), at(X1, y1, T));
    }
    for (let j = 0; j + 1 < gy.length; j++) {
      const Y0 = gy[j]!, Y1 = gy[j + 1]!;
      rim(at(x0, Y1, -T), at(x0, Y0, -T), at(x0, Y0, T), at(x0, Y1, T));
      rim(at(x1, Y0, -T), at(x1, Y1, -T), at(x1, Y1, T), at(x1, Y0, T));
    }
  }

  /** Paper cut on three sides and folded back about `hinge`. `reach` runs from the hinge over the opening; `out` is the side it swings to. */
  flap(hinge: readonly [P3, P3], reach: P3, out: P3, angle: number, taper = 0): void {
    const l = len(reach), c = Math.cos(angle), s = Math.sin(angle);
    const swung: P3 = [reach[0] * c + out[0] * l * s, reach[1] * c + out[1] * l * s, reach[2] * c + out[2] * l * s];
    const [a, b] = hinge;
    const lift = (p: P3): P3 => add(p, out, T + 0.02);
    const far = (p: P3, q: P3): P3 => lift(add(mix3(p, q, taper), swung));
    const pts: P3[] = [lift(a), lift(b), far(b, a), far(a, b)];
    const start = this.mesh.count;
    this.tone(Tone.accent);
    this.mesh.sheet(pts, grey(1), grey(0.93), { thin: 0.35 });
    const P = this.mesh.position;
    for (let v = start; v < this.mesh.count; v++) {
      const p: P3 = [P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!];
      const moves = Math.min(len(add(p, pts[2]!, -1)), len(add(p, pts[3]!, -1))) < 1e-4;
      if (moves) this.swings.push([v, reach[0], reach[1], reach[2], angle]);
    }
  }

  /** One side of a dome between two heights, bulging a little towards its middle. */
  shell(points: readonly P3[], out: (p: P3) => P3, slot: number, k: number): void {
    const m = this.mesh, n = points.length;
    const mid = points.reduce<P3>((s, p) => add(s, p, 1 / n), [0, 0, 0]);
    this.tone(slot);
    for (const s of [1, -1]) {
      const at = (p: P3, lift: number): P3 => add(p, out(p), lift);
      const c = at(mid, T * s + 0.05);
      points.forEach((p, i) => {
        const q = points[(i + 1) % n]!, l = grey(k * (0.965 + (i % 4) * 0.022));
        if (s > 0) m.tri(at(p, T), at(q, T), c, l, ALL); else m.tri(at(q, -T), at(p, -T), c, l, ALL);
      });
    }
    this.tone(Tone.hem);
    points.forEach((p, i) => {
      const q = points[(i + 1) % n]!, o = out(p), u = out(q);
      m.quad(add(p, o, -T), add(q, u, -T), add(q, u, T), add(p, o, T), grey(0.92));
    });
  }

  build(): BufferGeometry {
    const g = this.mesh.build();
    this.count = g.getAttribute('position').count;
    const swing = new Float32Array(this.count * 4);
    for (const [v, x, y, z, a] of this.swings) swing.set([x, y, z, a], v * 4);
    g.setAttribute('swing', new BufferAttribute(swing, 4));
    return g;
  }
}

const HEM = 0.15;
const XS = [-W, -W + HEM, -1, 0, 1, W - HEM, W];

function flat(b: Builder, kind: 0 | 1 | 2, cut: number): void {
  const f = FRAMES[kind];
  const at = (x: number, s: number, lift: number): P3 => add(add(add(f.from, [1, 0, 0], x), f.along, s), f.out, lift);
  const total = kind === PANEL ? H : kind === SLOPE ? RUN : C;
  const rows = kind === PANEL ? 4 : kind === SLOPE ? 6 : 4;
  const ys = Array.from({ length: rows + 1 }, (_, i) => (i / rows) * total);
  // Slopes climb between two side hems; the others have a hem all the way round.
  const near = kind !== SLOPE;
  const lines = near ? [0, ...(kind === BRIDGE ? [HEM] : []), ...ys.slice(1, -1), total - HEM, total] : ys;
  const hem = (x: number, s: number): boolean => Math.abs(x) > W - HEM || (near && (s > total - HEM || (kind === BRIDGE && s < HEM)));
  for (const sheet of pieceSheets(kind, cut)) {
    const xs = sheet.map((p) => p[0]);
    const ss = sheet.map((p) => (p[0] - f.from[0]) * f.along[0] + (p[1] - f.from[1]) * f.along[1] + (p[2] - f.from[2]) * f.along[2]);
    b.quilt(at, Math.min(...xs), Math.max(...xs), Math.min(...ss), Math.max(...ss), XS, lines, hem);
  }
  if (cut === 0) return;
  const wide = 0.97 * Math.PI, along = (k: number): P3 => [f.along[0] * k, f.along[1] * k, f.along[2] * k];
  const under: P3 = [-f.out[0], -f.out[1], -f.out[2]];
  if (kind === PANEL) {
    if (cut === 7) { b.flap([at(W, LOW_WALL, 0), at(-W, LOW_WALL, 0)], along(0.5), f.out, wide, 0.03); return; }
    const [x0, x1] = COLUMNS[(cut - 1) % 3]!;
    if (cut <= 3) b.flap([at(x1, DOOR_TOP, 0), at(x1, 0.02, 0)], [x0 - x1, 0, 0], f.out, 0.93 * Math.PI);
    else b.flap([at(x1, SILL, 0), at(x0, SILL, 0)], along(LINTEL - SILL), f.out, wide, 0.02);
  } else if (kind === SLOPE) {
    if (cut < 3) b.flap([at(0, 0.03, 0), at(0, RUN - 0.03, 0)], [cut === 1 ? -0.45 : 0.45, 0, 0], under, wide, 0.04);
    else { b.flap([at(-0.85, RUN * 0.36, 0), at(0.85, RUN * 0.36, 0)], along(RUN * 0.18), under, wide, 0.04); b.flap([at(0.85, RUN * 0.74, 0), at(-0.85, RUN * 0.74, 0)], along(-RUN * 0.18), under, wide, 0.04); }
  } else if (cut === 1) {
    b.flap([at(-0.85, W - 0.85, 0), at(0.85, W - 0.85, 0)], along(0.83), under, wide, 0.04);
    b.flap([at(0.85, W + 0.85, 0), at(-0.85, W + 0.85, 0)], along(-0.83), under, wide, 0.04);
  } else b.flap([at(-W, W, 0), at(W, W, 0)], along(0.45), under, wide, 0.03);
}

function dome(b: Builder, cut: number): void {
  const top = DOME_RINGS[1]![0], cap = DOME_RINGS[2]![0];
  const out = (p: P3): P3 => {
    const r = hypot(p[0], p[2]) || 1, up = p[1] > cap - 0.01 ? 0.86 : p[1] > top - 0.01 ? 0.5 : 0, side = Math.sqrt(1 - up * up);
    return [(p[0] / r) * side, up, (p[2] / r) * side];
  };
  let side = 0;
  for (const s of pieceSheets(DOME, cut)) {
    const y = s.reduce((m, p) => m + p[1], 0) / s.length;
    if (s.length > 4) b.shell(s, () => [0, 1, 0], Tone.accent, 1);
    else b.shell(s, out, y > top && side++ % 2 === 0 ? Tone.hem : Tone.main, 1);
  }
  if (cut === 0 || cut === 9) return;
  const whole = pieceSheets(DOME, 0)[0]!, [a, c, d, e] = whole as unknown as [P3, P3, P3, P3];
  // `a` and `c` are the bottom corners seen from outside, `d` and `e` the top ones above `c` and `a`.
  const front: P3 = [0, 0.06, -1];
  if (cut <= 4) {
    b.flap([mix3(e, a, 0.02), mix3(e, a, 0.98)], [(c[0] - a[0]) * 0.48, 0, 0], front, 0.72 * Math.PI);
    b.flap([mix3(c, d, 0.02), mix3(c, d, 0.98)], [(a[0] - c[0]) * 0.48, 0, 0], front, 0.72 * Math.PI);
  } else {
    const at = (y: number, p: P3, q: P3): P3 => mix3(p, q, y / top);
    b.flap([at(1.08, a, e), at(1.08, c, d)], [0, 0.64, 0.04], front, 0.96 * Math.PI, 0.03);
  }
}

/** Geometry variants of each kind. The other cuts are quarter turns of these. */
export const VARIANTS: ReadonlyArray<readonly number[]> = [[0, 1, 2, 4, 5, 7], [0, 1, 2, 3], [0, 1, 2], [0, 1, 5, 9]];

/** Which variant draws a cut, and how many quarter turns it needs. */
export function variantOf(kind: PieceKind, cut: number): readonly [index: number, turns: number] {
  if (kind === PANEL) return cut === 3 ? [1, 2] : cut === 6 ? [3, 2] : cut === 7 ? [5, 0] : [cut < 3 ? cut : cut - 1, 0];
  if (kind === SLOPE) return [cut, 0];
  if (kind === BRIDGE) return cut < 2 ? [cut, 0] : [2, cut - 2];
  return cut === 0 ? [0, 0] : cut === 9 ? [3, 0] : cut <= 4 ? [1, cut - 1] : [2, cut - 5];
}

export function pieceGeometry(kind: PieceKind, cut: number): BufferGeometry {
  const b = new Builder();
  if (kind === DOME) dome(b, cut); else flat(b, kind, cut);
  return b.build();
}

/** The bare outline of a whole piece, for the ghost. */
export function ghostGeometry(kind: PieceKind): BufferGeometry {
  const m = new PaperMesh();
  for (const s of pieceSheets(kind, 0)) m.sheet([...s], [1, 1, 1], [1, 1, 1]);
  return m.build();
}
