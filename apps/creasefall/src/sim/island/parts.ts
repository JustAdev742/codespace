import { hypot } from '../../core/math.ts';
import type { LevelBuilder, Opening } from '../builder.ts';
import type { HousePlan, PieceLook } from '../types.ts';

/** Height of one storey. The folding grid uses the same, so pieces line up with floors. */
export const STOREY = 3.2;
const WALL = 0.24;

export interface House {
  w: number; d: number;
  storeys?: number;
  roof?: 'pitch' | 'flat' | 'pleat';
  wall?: PieceLook;
  tint?: number;
  roofTint?: number;
  /** A second way in, opposite the front door. */
  back?: boolean;
  /** Stairs all the way up onto a flat roof. */
  up?: boolean;
  /** Places for loot on each floor, and whether an envelope waits upstairs (or in the corner). */
  loot?: number;
  envelope?: boolean;
  /** Metres of the slab under the floor, for sloping ground. */
  deep?: number;
}

const middle = (length: number, width: number, bottom: number, top: number): Opening => ({ from: length / 2 - width / 2, to: length / 2 + width / 2, bottom, top });

/**
 * A folded house in its own frame: front door towards +Z, floor at height 0. Doors are 2.2 m wide so that
 * nobody gets caught in them, and stairs run along alternate walls.
 */
export function house(b: LevelBuilder, o: House): void {
  const { w, d } = o, storeys = o.storeys ?? 1, look = o.wall ?? 'wall', tint = o.tint ?? 0, x = w / 2, z = d / 2, roof = o.roof ?? 'pitch';
  const deep = o.deep ?? 1.2;
  b.box('floor', 0, -deep, 0, w + 0.5, deep, d + 0.5, { tint });
  const plan: HousePlan = { ...b.point(0, 0, 0), ry: b.yaw, w, d, stairs: [] };
  b.houses.push(plan);
  const stairs = (n: number): boolean => n < storeys - 1 || (o.up === true && roof !== 'pitch');
  for (let n = 0; n < storeys; n++) {
    const y = n * STOREY, h = STOREY, wide = w >= 8.5;
    const panes = (length: number, on: boolean): Opening[] => (!on ? [] : length >= 8.5 ? [{ from: 1.3, to: 2.9, bottom: 1, top: 2.2 }, { from: length - 2.9, to: length - 1.3, bottom: 1, top: 2.2 }] : [middle(length, 1.7, 1, 2.2)]);
    const front: Opening[] = n === 0 ? [middle(w, 2.2, 0, 2.5), ...(wide ? panes(w, true) : [])] : panes(w, true);
    const back: Opening[] = n === 0 && o.back ? [middle(w, 2.2, 0, 2.5)] : panes(w, true);
    // The wall beside the stairs stays whole.
    const side = n % 2 ? 1 : -1, blind = stairs(n) ? side : 0;
    b.wall(look, -x, z - WALL / 2, x, z - WALL / 2, y, h, WALL, front, { tint });
    b.wall(look, -x, -z + WALL / 2, x, -z + WALL / 2, y, h, WALL, back, { tint });
    b.wall(look, -x + WALL / 2, -z + WALL, -x + WALL / 2, z - WALL, y, h, WALL, panes(d - WALL * 2, blind !== -1), { tint });
    b.wall(look, x - WALL / 2, -z + WALL, x - WALL / 2, z - WALL, y, h, WALL, panes(d - WALL * 2, blind !== 1), { tint });
    const top = y + STOREY - 0.2, last = n === storeys - 1;
    if (stairs(n)) {
      const run = 4.7, wide2 = 1.6, sx = side * (x - WALL - wide2 / 2), z0 = Math.min(z - WALL - 0.9, run - z + WALL + 2.2), z1 = z0 - run;
      b.wedge('floor', sx, y, z0 - run / 2, wide2, STOREY, run, { tint: 1 });
      plan.stairs[n] = { side: b.point(sx - side * 1.5, y, z0 + 0.42), foot: b.point(sx, y, z0 + 0.42), top: b.point(sx - side * 0.2, y + STOREY, z1 - 0.7) };
      // The floor above leaves the stairs open.
      const inner = side * (x - WALL - wide2 - 0.1), far = -side * x;
      const slab = (x0: number, x1: number, za: number, zb: number): void => { if (Math.abs(zb - za) > 0.05) b.box(last ? (roof === 'pleat' ? 'pleat' : 'floor') : 'floor', (x0 + x1) / 2, top, (za + zb) / 2, Math.abs(x1 - x0), 0.2, Math.abs(zb - za), { tint }); };
      slab(inner, far, -z, z);
      slab(inner, side * x, -z, z1);
      slab(inner, side * x, z0 - 0.7, z);
    } else if (!last) b.box('floor', 0, top, 0, w, 0.2, d, { tint });
    for (let k = 0; k < (o.loot ?? 1); k++) {
      // Upstairs, keep clear of the hole the stairs come through.
      const a = k + n * 1.3, lx = n === 0 ? -side * (x - 1.5) * (k % 2 ? 0.35 : 1) : (k % 2 ? -0.3 : 0.3) * x, lz = (z - 1.5) * (k < 2 ? -1 : 0.8) * (n % 2 ? -1 : 1);
      b.loot(lx, y + 0.02, lz, false, a);
    }
  }
  const y = storeys * STOREY;
  if (o.envelope) b.loot((storeys > 1 && storeys % 2 ? -1 : 1) * (x - 1.3), (storeys - 1) * STOREY + 0.02, -z + 0.95, true, 0);
  if (roof === 'pitch') pitch(b, w, d, y, o.roofTint ?? tint, tint, look);
  else {
    if (!o.up) b.box(roof === 'pleat' ? 'pleat' : 'floor', 0, y - 0.2, 0, w + (roof === 'pleat' ? 1.4 : 0), roof === 'pleat' ? 0.34 : 0.2, d + (roof === 'pleat' ? 1.4 : 0), { tint: o.roofTint ?? tint });
    if (roof === 'flat') {
      for (const s of [-1, 1]) {
        b.box(look, 0, y, s * (z - 0.12), w, 0.75, WALL, { tint });
        b.box(look, s * (x - 0.12), y, 0, WALL, 0.75, d - WALL * 2, { tint });
      }
    }
  }
}

/** Two leaning sheets with closed gables. Shallow enough to walk on. */
export function pitch(b: LevelBuilder, w: number, d: number, y: number, tint: number, wallTint: number, wall: PieceLook = 'wall', steep = 0.6): void {
  const half = d / 2 + 0.55, rise = half * steep, slant = hypot(half, rise), a = Math.atan2(rise, half);
  for (const s of [-1, 1]) {
    b.box('roof', 0, y + rise / 2 - 0.18, (s * half) / 2, w + 0.9, 0.16, slant + 0.1, { rx: s * a, tint });
    for (const e of [-1, 1]) b.wedge(wall, e * (w / 2 - WALL / 2), y, (s * d) / 4, WALL, (rise * (d / 2)) / half - 0.12, d / 2, { ry: s < 0 ? Math.PI : 0, tint: wallTint });
  }
}

/** A deck from bank to bank in the current frame, along local Z, arched a little so that boats and ink pass under it. */
export function deck(b: LevelBuilder, length: number, width: number, y0: number, y1: number, arch: number): void {
  const n = Math.max(2, Math.round(length / 9)), at = (t: number): number => y0 + (y1 - y0) * t + arch * Math.sin(Math.PI * t);
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n, h0 = at(t0), h1 = at(t1), run = length / n, z = -length / 2 + (i + 0.5) * run;
    const a = Math.atan2(h1 - h0, run);
    b.box('ruler', 0, (h0 + h1) / 2 - 0.3, z, width, 0.3, hypot(run, h1 - h0) + 0.12, { rx: -a, tint: 0 });
    for (const s of [-1, 1]) b.box('plank', s * (width / 2 - 0.1), (h0 + h1) / 2, z, 0.16, 0.62, hypot(run, h1 - h0), { rx: -a, tint: 1 });
    if (i > 0) for (const s of [-1, 1]) b.cylinder('pencil', s * (width / 2 - 0.35), h0 - 9, -length / 2 + i * run, 0.5, 8.8, { tint: (i + (s + 1) / 2) % 3 });
  }
}

/** A lying pencil: cover you can also run along. */
export function pencil(b: LevelBuilder, x: number, y: number, z: number, length: number, ry: number, tint: number): void {
  b.box('pencil', x, y, z, 0.95, 0.95, length, { ry, tint });
}

/** Stacked cartons, a little askew. */
export function crates(b: LevelBuilder, x: number, z: number, n: number, seed: number): void {
  for (let i = 0; i < n; i++) {
    const s = 1.15 + ((seed * 7 + i * 13) % 5) * 0.09, up = i === 2 ? 1.2 : 0;
    b.box('crate', x + (i === 1 ? 1.45 : i === 2 ? 0.55 : 0), up, z + (i === 3 ? 1.5 : 0), s, s, s, { ry: ((seed + i * 3) % 7) * 0.09 - 0.25, tint: (seed + i) % 3 });
  }
}

/** An open shed: three walls and a lid. */
export function shed(b: LevelBuilder, w: number, d: number, tint: number): void {
  b.wall('card', -w / 2, -d / 2, w / 2, -d / 2, -0.3, 2.9, 0.2, [], { tint });
  b.wall('card', -w / 2, -d / 2, -w / 2, d / 2, -0.3, 2.9, 0.2, [middle(d, 1.3, 1.3, 2.2)], { tint });
  b.wall('card', w / 2, -d / 2, w / 2, d / 2, -0.3, 2.9, 0.2, [], { tint });
  b.box('roof', 0, 2.6, 0.2, w + 0.8, 0.16, d + 1.2, { tint: (tint + 1) % 3, rx: 0.09 });
}
