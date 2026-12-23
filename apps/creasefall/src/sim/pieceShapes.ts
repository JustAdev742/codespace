import { BALANCE } from '../config/balance.ts';
import type { PieceKind } from './types.ts';

/**
 * The shapes of the four folded pieces and of every way to refold them. The physics, the drawing and
 * the cut preview are all built from these sheets, so what you see is what stops a shot.
 *
 * Local space: X runs to the right, Y up and -Z away from whoever folded it. A panel stands on its
 * lower edge at z = 0. The others sit in a grid square with the origin in the middle of its floor.
 */

export const PANEL = 0, SLOPE = 1, BRIDGE = 2, DOME = 3;
export const KIND_NAMES = ['Panel', 'Slope', 'Bridge', 'Dome'] as const;

export type P3 = readonly [number, number, number];
export type Sheet = readonly P3[];

const F = BALANCE.fold;
const W = F.cell / 2, H = F.level;

/** How many ways each kind can be cut, not counting whole. */
export const CUTS: readonly [number, number, number, number] = [7, 3, 5, 9];

export type CutStyle = 'door' | 'window' | 'gap';
export function cutStyle(kind: PieceKind, cut: number): CutStyle {
  if (kind === PANEL) return cut <= 3 ? 'door' : cut <= 6 ? 'window' : 'gap';
  if (kind === SLOPE) return cut === 3 ? 'window' : 'gap';
  if (kind === BRIDGE) return cut === 1 ? 'door' : 'gap';
  return cut <= 4 ? 'door' : cut <= 8 ? 'window' : 'gap';
}

/** Openings of a panel by column: left, middle, right. */
export const COLUMNS: ReadonlyArray<readonly [number, number]> = [[-1.75, -0.45], [-0.65, 0.65], [0.45, 1.75]];
export const DOOR_TOP = 2.3, SILL = 1.12, LINTEL = 2.18, LOW_WALL = 1.32;
const HATCH = 0.85;

const upright = (x0: number, x1: number, y0: number, y1: number): Sheet => [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]];
const flat = (x0: number, x1: number, z0: number, z1: number): Sheet => [[x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]];
/** Part of the slope between two shares of its length, 0 at the foot. */
const ramp = (x0: number, x1: number, t0: number, t1: number): Sheet => {
  const at = (x: number, t: number): P3 => [x, t * H, W - t * F.cell];
  return [at(x0, t0), at(x1, t0), at(x1, t1), at(x0, t1)];
};

// The dome is eight-sided. Each ring is given as height and distance from the axis to its flat sides.
export const DOME_RINGS: ReadonlyArray<readonly [number, number]> = [[0, 1.93], [2.02, 1.8], [2.86, 0.92]];
const CORNER = Math.tan(Math.PI / 8);

/** Corners of side `s` (0 faces -Z, then anticlockwise from above) at height `y` between rings `r` and `r + 1`. */
function domeEdge(s: number, r: number, y: number): [P3, P3] {
  const [y0, a0] = DOME_RINGS[r]!, [y1, a1] = DOME_RINGS[r + 1]!;
  const a = a0 + ((a1 - a0) * (y - y0)) / (y1 - y0), half = a * CORNER, turn = (s * Math.PI) / 4;
  const c = Math.cos(turn), n = Math.sin(turn);
  // Outside, looking in: the left corner first.
  const at = (x: number): P3 => [x * c - a * n, y, -x * n - a * c];
  return [at(half), at(-half)];
}
function domeSide(s: number, r: number, y0: number, y1: number): Sheet {
  const [a, b] = domeEdge(s, r, y0), [d, c] = domeEdge(s, r, y1);
  return [a, b, c, d];
}
const domeCap = (): Sheet => Array.from({ length: 8 }, (_, s) => domeEdge(s, 1, DOME_RINGS[2]![0])[0]);

function build(kind: PieceKind, cut: number): Sheet[] {
  if (kind === PANEL) {
    if (cut === 0) return [upright(-W, W, 0, H)];
    if (cut === 7) return [upright(-W, W, 0, LOW_WALL)];
    const [x0, x1] = COLUMNS[(cut - 1) % 3]!;
    const sides = [upright(-W, x0, 0, H), upright(x1, W, 0, H)];
    return cut <= 3
      ? [...sides, upright(x0, x1, DOOR_TOP, H)]
      : [...sides, upright(x0, x1, 0, SILL), upright(x0, x1, LINTEL, H)];
  }
  if (kind === SLOPE) {
    if (cut === 0) return [ramp(-W, W, 0, 1)];
    if (cut === 1) return [ramp(0, W, 0, 1)];
    if (cut === 2) return [ramp(-W, 0, 0, 1)];
    return [ramp(-W, -HATCH, 0, 1), ramp(HATCH, W, 0, 1), ramp(-HATCH, HATCH, 0, 0.36), ramp(-HATCH, HATCH, 0.74, 1)];
  }
  if (kind === BRIDGE) {
    if (cut === 0) return [flat(-W, W, -W, W)];
    if (cut === 1) return [flat(-W, -HATCH, -W, W), flat(HATCH, W, -W, W), flat(-HATCH, HATCH, -W, -HATCH), flat(-HATCH, HATCH, HATCH, W)];
    return [[flat(-W, W, 0, W), flat(0, W, -W, W), flat(-W, W, -W, 0), flat(-W, 0, -W, W)][cut - 2]!];
  }
  const top = DOME_RINGS[1]![0];
  const out: Sheet[] = [];
  for (let s = 0; s < 8; s++) {
    const mine = s % 2 === 0 ? s / 2 : -1;
    if (cut >= 1 && cut <= 4 && mine === cut - 1) { /* the doorway */ }
    else if (cut >= 5 && cut <= 8 && mine === cut - 5) out.push(domeSide(s, 0, 0, 1.08), domeSide(s, 0, 1.74, top));
    else out.push(domeSide(s, 0, 0, top));
    if (cut !== 9) out.push(domeSide(s, 1, top, DOME_RINGS[2]![0]));
  }
  if (cut !== 9) out.push(domeCap());
  return out;
}

const cache = new Map<number, readonly Sheet[]>();
export function pieceSheets(kind: PieceKind, cut: number): readonly Sheet[] {
  const key = kind * 16 + cut;
  let s = cache.get(key);
  if (!s) cache.set(key, (s = build(kind, cut)));
  return s;
}

/** Which cut a touch at this local point asks for. */
export function cutAt(kind: PieceKind, x: number, y: number, z: number): number {
  if (kind === PANEL) {
    if (y > 2.62) return 7;
    const column = x < -0.6 ? 0 : x > 0.6 ? 2 : 1;
    return (y < 1.05 ? 1 : 4) + column;
  }
  if (kind === SLOPE) return x < -HATCH ? 1 : x > HATCH ? 2 : 3;
  if (kind === BRIDGE) {
    if (Math.max(Math.abs(x), Math.abs(z)) < 1.05) return 1;
    return Math.abs(z) > Math.abs(x) ? (z < 0 ? 2 : 4) : x < 0 ? 3 : 5;
  }
  if (y > DOME_RINGS[1]![0]) return 9;
  const side = Math.abs(z) > Math.abs(x) ? (z < 0 ? 0 : 2) : x < 0 ? 1 : 3;
  return (y < 1 ? 1 : 5) + side;
}

/** Outline of what a cut takes away, for the dashed preview. */
export function cutOutline(kind: PieceKind, cut: number): Sheet | null {
  if (kind === PANEL) {
    if (cut === 7) return upright(-W, W, LOW_WALL, H);
    const [x0, x1] = COLUMNS[(cut - 1) % 3]!;
    return cut <= 3 ? upright(x0, x1, 0, DOOR_TOP) : upright(x0, x1, SILL, LINTEL);
  }
  if (kind === SLOPE) return cut === 1 ? ramp(-W, 0, 0, 1) : cut === 2 ? ramp(0, W, 0, 1) : ramp(-HATCH, HATCH, 0.36, 0.74);
  if (kind === BRIDGE) return cut === 1 ? flat(-HATCH, HATCH, -HATCH, HATCH) : [flat(-W, W, -W, 0), flat(-W, 0, -W, W), flat(-W, W, 0, W), flat(0, W, -W, W)][cut - 2]!;
  if (cut === 9) return Array.from({ length: 8 }, (_, s) => domeEdge(s, 0, DOME_RINGS[1]![0])[0]);
  return cut <= 4 ? domeSide((cut - 1) * 2, 0, 0, DOME_RINGS[1]![0]) : domeSide((cut - 5) * 2, 0, 1.08, 1.74);
}
