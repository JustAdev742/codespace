// Things that come out badly in cells of clay: a pole, or a blade beaten out of a strip of tin, which are
// too thin for it, and a wall of cobbles, which has too many edges. Each is drawn directly instead.

import { LAYER, laid } from '../render/textures.ts';
import { noise3 } from '../render/noise.ts';
import type { Skinned } from './mesh.ts';
import type { P3, Skin } from './shape.ts';

export type Line = (u: number) => P3;

const minus = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P3): P3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const along = (line: Line, u: number): P3 => unit(minus(line(Math.min(1, u + 0.01)), line(Math.max(0, u - 0.01))));

/** A smooth curve through a list of points. */
export function through(points: readonly P3[]): Line {
  const n = points.length - 1;
  return (u) => {
    const x = Math.min(n - 1e-6, Math.max(0, u * n));
    const i = Math.floor(x);
    const t = x - i;
    const [a, b, c, d] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(n, i + 2)]] as [P3, P3, P3, P3];
    const k = (j: 0 | 1 | 2): number => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t);
    return [k(0), k(1), k(2)];
  };
}

function put(into: Skinned, p: P3, n: P3, skin: Skin, tone: number, shade: number, bone: number, plain: boolean): void {
  into.position.push(...p);
  into.normal.push(...n);
  into.skinIndex.push(bone, 0, 0, 0);
  into.skinWeight.push(1, 0, 0, 0);
  if (plain) return;
  into.color.push(skin.color[0] * tone, skin.color[1] * tone, skin.color[2] * tone);
  into.surf.push(laid(LAYER[skin.layer], skin.way), skin.scale, skin.rough, skin.fuzz);
  into.bake.push(shade, 0);
}

/** A pole: straight ones are never quite round, or quite straight. */
export function pole(into: Skinned, line: Line, radius: (u: number) => number, skin: Skin, bone: number, o: { sides?: number; steps?: number; plain?: boolean; seed?: number; /** Something to put things in: how far down the inside goes, in radii. */ open?: number } = {}): void {
  const { sides = 9, steps = 14, plain = false, seed = 0, open } = o;
  skin = { ...skin, way: minus(line(1), line(0)) };
  const base = into.position.length / 3;
  let side: P3 = unit(cross(along(line, 0), [0.13, 0.2, 0.97]));
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const t = along(line, u);
    // Carried along the curve, so that it never twists.
    side = unit(minus(side, [t[0] * dot(side, t), t[1] * dot(side, t), t[2] * dot(side, t)]));
    const other = cross(t, side);
    const c = line(u);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const n: P3 = [side[0] * Math.cos(a) + other[0] * Math.sin(a), side[1] * Math.cos(a) + other[1] * Math.sin(a), side[2] * Math.cos(a) + other[2] * Math.sin(a)];
      const lump = noise3(u * 9 + seed, Math.cos(a) * 0.8 + seed, Math.sin(a) * 0.8);
      const r = radius(u) * (1 + 0.16 * lump);
      put(into, [c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r], n, skin, 0.86 + 0.34 * lump, 0.86, bone, plain);
    }
  }
  for (let i = 0; i < steps; i++)
    for (let k = 0; k < sides; k++) {
      const a = base + i * sides + k;
      const b = base + i * sides + ((k + 1) % sides);
      into.index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  // Both ends rounded over, unless one of them is for looking into.
  for (const end of [0, 1]) {
    const c = line(end);
    const t = along(line, end);
    const m = end ? 1 : -1;
    const r = radius(end) * (end && open !== undefined ? -open : 0.55);
    const tip = into.position.length / 3;
    put(into, [c[0] + t[0] * m * r, c[1] + t[1] * m * r, c[2] + t[2] * m * r], [t[0] * m, t[1] * m, t[2] * m], skin, 1.05, 0.9, bone, plain);
    const from = base + (end ? steps * sides : 0);
    for (let k = 0; k < sides; k++) {
      const a = from + k;
      const b = from + ((k + 1) % sides);
      if (end) into.index.push(a, b, tip);
      else into.index.push(b, a, tip);
    }
  }
}

const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export interface Thrown {
  sides?: number;
  /** How many rings there are between two points of the outline. */
  fine?: number;
  seed?: number;
  bone?: number;
  plain?: boolean;
  /** How far from round it has ended up. */
  wonky?: number;
  /** Puts it somewhere else than upright at the origin. */
  turn?: (p: P3) => P3;
  /** Paler or darker at each point up the outline. */
  tone?: (u: number, a: number) => number;
}

/**
 * Anything made on a wheel: round one way, and whatever shape it likes the other. The outline, as how far out
 * and how high up, starts underneath it and goes up the outside, over the lip, and down the inside if it has one.
 */
export function thrown(into: Skinned, outline: readonly (readonly [number, number])[], skin: Skin, o: Thrown = {}): void {
  const { sides = 18, fine = 3, seed = 0, bone = 0, plain = false, wonky = 0.03, turn = (p) => p, tone = () => 1 } = o;
  const line = through(outline.map(([r, y]) => [r, y, 0] as P3));
  const rings = (outline.length - 1) * fine;
  const base = into.position.length / 3;
  const o0 = turn([0, 0, 0]);
  // The lowest it gets on the inside is where the least light does.
  for (let i = 0; i <= rings; i++) {
    const u = i / rings;
    const p = line(u);
    const t = minus(line(Math.min(1, u + 0.004)), line(Math.max(0, u - 0.004)));
    const l = Math.hypot(t[0], t[1]) || 1;
    const [out, up] = [t[1] / l, -t[0] / l];
    const inside = out < -0.1 ? Math.min(1, -out * 1.2) : 0;
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * TURN;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const r = Math.max(0, p[0]) * (1 + wonky * noise3(c * 0.9 + seed, p[1] * 5, s * 0.9 + seed * 3));
      const n = minus(turn([c * out, up, s * out]), o0);
      const rub = 0.92 + 0.2 * noise3(p[1] * 26 + seed, a * 0.35, seed) + 0.1 * noise3(c * 3, p[1] * 7 + seed, s * 3);
      put(into, turn([c * r, p[1], s * r]), n, skin, rub * tone(u, a), 0.95 - 0.5 * inside, bone, plain);
      if (!plain && skin.glow) into.bake[into.bake.length - 1] = skin.glow * rub;
    }
  }
  const m = sides + 1;
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < sides; k++) {
      const a = base + i * m + k;
      into.index.push(a, a + m, a + 1, a + 1, a + m, a + m + 1);
    }
}
const TURN = Math.PI * 2;

/**
 * A blade: a stiff rib along the back of it, a thin web, and an edge somebody has been at with a stone.
 * `line` is the rib and `flat` is square on to it; the edge is to the left of anybody walking along the rib with `flat` for up.
 */
export function blade(into: Skinned, line: Line, wide: (u: number) => number, flat: P3, skin: Skin, bright: Skin, bone: number, o: { steps?: number; plain?: boolean; seed?: number } = {}): void {
  const { steps = 20, plain = false, seed = 0 } = o;
  const z = unit(flat);
  // Across it, from the rib to the edge: how far, how thick, which way it faces, how dark, and how sharp.
  const face: readonly (readonly [number, number, number, number, number])[] = [
    [0, 0.0105, 0.62, 1.25, 0],
    [0.13, 0.0095, 0.35, 0.8, 0],
    [0.2, 0.0042, 0.5, 0.5, 0],
    [0.7, 0.0032, 0, 0.95, 0],
    [0.74, 0.0032, 0.3, 1, 1],
    [1, 0, 0.36, 1.15, 1],
  ];
  const rows = plain ? [face[0]!, face[5]!] : face;
  for (const m of [1, -1]) {
    const base = into.position.length / 3;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const t = along(line, u);
      const down = unit(cross(z, t));
      const c = line(u);
      const w = wide(u);
      // Hammered thin, and not all of it equally.
      const dent = noise3(u * 7 + seed, seed * 1.7, m) * 0.0022;
      for (const [across, thick, lean, tone, sharp] of rows) {
        const nick = across === 1 ? 0.05 * Math.max(0, noise3(u * 23 + seed, 4.4, seed)) * w : 0;
        const d = across * w - nick;
        const h = m * (thick * Math.min(1, w / 0.04) + dent * (across > 0.2 && across < 1 ? 1 : 0));
        const p: P3 = [c[0] + down[0] * d + z[0] * h, c[1] + down[1] * d + z[1] * h, c[2] + down[2] * d + z[2] * h];
        const n = unit([z[0] * m - down[0] * lean * (across < 0.1 ? 1 : -1), z[1] * m - down[1] * lean * (across < 0.1 ? 1 : -1), z[2] * m - down[2] * lean * (across < 0.1 ? 1 : -1)]);
        const mottle = 0.78 + 0.5 * noise3(u * 11 + seed, across * 3, 7);
        put(into, p, n, sharp ? bright : skin, tone * mottle, across === 0.2 ? 0.62 : 0.9, bone, plain);
      }
    }
    const k = rows.length;
    for (let i = 0; i < steps; i++)
      for (let j = 0; j < k - 1; j++) {
        const a = base + i * k + j;
        if (m > 0) into.index.push(a, a + k, a + 1, a + 1, a + k, a + k + 1);
        else into.index.push(a, a + 1, a + k, a + 1, a + k + 1, a + k);
      }
  }
  // The back of the rib.
  if (plain) return;
  const base = into.position.length / 3;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const up = unit(cross(along(line, u), z));
    const c = line(u);
    const h = 0.0105 * Math.min(1, wide(u) / 0.04);
    for (const m of [1, -1]) put(into, [c[0] + up[0] * 0.003 + z[0] * h * m, c[1] + up[1] * 0.003 + z[1] * h * m, c[2] + up[2] * 0.003 + z[2] * h * m], unit([up[0] + z[0] * m * 0.4, up[1] + z[1] * m * 0.4, up[2] + z[2] * m * 0.4]), skin, 1.3, 0.95, bone, false);
  }
  for (let i = 0; i < steps; i++) {
    const a = base + i * 2;
    into.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
}

/** A cord: `strands` of them going round each other `turns` times, or with one strand and no turns, beads. */
export function cord(into: Skinned, line: Line, r: number, skin: Skin, bone: number, o: { turns: number; strands?: number; steps: number; sides?: number; beads?: number }): void {
  const { turns, strands = 2, steps, sides = 6, beads = 0 } = o;
  const base = into.position.length / 3;
  let side: P3 = unit(cross(along(line, 0), [0.13, 0.97, 0.2]));
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const t = along(line, u);
    side = unit(minus(side, [t[0] * dot(side, t), t[1] * dot(side, t), t[2] * dot(side, t)]));
    const other = cross(t, side);
    const c = line(u);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const fat = beads ? 0.55 + 0.45 * Math.abs(Math.sin(u * beads * Math.PI)) : 0.5 + 0.5 * Math.cos(strands * (a - turns * u * Math.PI * 2));
      const n: P3 = [side[0] * Math.cos(a) + other[0] * Math.sin(a), side[1] * Math.cos(a) + other[1] * Math.sin(a), side[2] * Math.cos(a) + other[2] * Math.sin(a)];
      const w = r * (beads ? fat : 0.78 + 0.3 * fat);
      put(into, [c[0] + n[0] * w, c[1] + n[1] * w, c[2] + n[2] * w], n, skin, 0.62 + 0.55 * fat, 0.6 + 0.4 * fat, bone, false);
    }
  }
  for (let i = 0; i < steps; i++)
    for (let k = 0; k < sides; k++) {
      const [a, b] = [base + i * sides + k, base + i * sides + ((k + 1) % sides)];
      into.index.push(a, b, a + sides, b, b + sides, a + sides);
    }
}

/** A strap: flat, closed round on itself, with its edges turned in. */
export function strap(into: Skinned, line: (a: number) => P3, wide: number, thick: number, skin: Skin, bone: number, steps: number): void {
  const base = into.position.length / 3;
  const rows: readonly (readonly [number, number, number, number, number])[] = [
    [0.5, -0.012, 0.9, 0.75, 0.55],
    [0.44, thick, 0.45, 1.3, 0.95],
    [0, thick * 1.15, 0, 0.95, 1],
    [-0.44, thick, -0.45, 1.1, 0.9],
    [-0.5, -0.012, -0.9, 0.7, 0.4],
  ];
  const last = rows.length;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const c = line(a);
    const t = unit(minus(line(a + 0.03), line(a - 0.03)));
    const out = unit(cross(t, [0, 1, 0]));
    for (const [up, off, lean, tone, shade] of rows) {
      const mottle = 0.85 + 0.3 * noise3(c[0] * 14, up * 3, c[2] * 14);
      put(into, [c[0] + out[0] * off, c[1] + up * wide, c[2] + out[2] * off], unit([out[0], lean, out[2]]), skin, tone * mottle, shade, bone, false);
    }
  }
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < last - 1; j++) {
      const [a, b] = [base + i * last + j, base + ((i + 1) % steps) * last + j];
      into.index.push(a, a + 1, b, b, a + 1, b + 1);
    }
}

/** A medal: flat, with a raised edge, facing `n`, and worn in the middle by somebody's thumb. */
export function coin(into: Skinned, c: P3, n: P3, r: number, skin: Skin, bone: number, sides = 14): void {
  const z = unit(n);
  const x = unit(cross([0, 1, 0], z));
  const y = cross(z, x);
  const base = into.position.length / 3;
  put(into, [c[0] + z[0] * 0.002, c[1] + z[1] * 0.002, c[2] + z[2] * 0.002], z, skin, 1.25, 1, bone, false);
  const rows: readonly (readonly [number, number, number, number])[] = [
    [0.7, 0.002, 0.25, 0.7],
    [0.86, 0.008, -0.1, 1.2],
    [1, 0.004, -0.9, 0.95],
    [0.96, -0.012, -1.4, 0.5],
  ];
  for (const [out, high, lean, tone] of rows)
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const [p, q] = [Math.cos(a), Math.sin(a)];
      const d: P3 = [x[0] * p + y[0] * q, x[1] * p + y[1] * q, x[2] * p + y[2] * q];
      put(into, [c[0] + d[0] * r * out + z[0] * high, c[1] + d[1] * r * out + z[1] * high, c[2] + d[2] * r * out + z[2] * high], unit([z[0] - d[0] * lean, z[1] - d[1] * lean, z[2] - d[2] * lean]), skin, tone, 0.95, bone, false);
    }
  for (let k = 0; k < sides; k++) {
    const j = (k + 1) % sides;
    into.index.push(base, base + 1 + k, base + 1 + j);
    for (let i = 0; i < rows.length - 1; i++) {
      const [a, b] = [base + 1 + i * sides + k, base + 1 + i * sides + j];
      into.index.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
}

/**
 * A feather, cut out of felt: a rib, and two halves that fall away either side of it like a roof. `up` is the
 * side of it that shows, and `tilt` is how far it leans over so that the next one can lie on it.
 */
export function feather(into: Skinned, line: Line, wide: (u: number) => number, up: P3, skin: Skin, bone: number, tilt = 0, steps = 4): void {
  const reach = minus(line(1), line(0));
  skin = { ...skin, way: reach };
  for (const m of [1, -1]) {
    const base = into.position.length / 3;
    for (let i = 0; i <= steps; i++) {
      // Closer together towards the end of it, where it is round.
      const u = 1 - (1 - i / steps) ** 1.35;
      const t = along(line, u);
      const flat = unit(cross(unit(up), t));
      const n = cross(t, flat);
      const c = line(u);
      const w = wide(u);
      for (const a of [-1, 0, 1]) {
        const h = (a === 0 ? 0.16 * w : -0.05 * w) + a * tilt * w - (m < 0 ? 0.0035 : 0);
        const p: P3 = [c[0] + flat[0] * a * w + n[0] * h, c[1] + flat[1] * a * w + n[1] * h, c[2] + flat[2] * a * w + n[2] * h];
        const k = a * 0.45;
        put(into, p, unit([n[0] * m + flat[0] * k, n[1] * m + flat[1] * k, n[2] * m + flat[2] * k]), skin, (a === 0 ? 0.8 : 1.25) * (m < 0 ? 0.7 : 1), Math.min(1, 0.4 + u * 1.5) * (m < 0 ? 0.75 : 1), bone, false);
      }
    }
    for (let i = 0; i < steps; i++)
      for (let j = 0; j < 2; j++) {
        const a = base + i * 3 + j;
        if (m > 0) into.index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
        else into.index.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
  }
}

/**
 * A board sawn by hand: from one end to the other, so wide along `up` and so thick across it. It has corners,
 * but none of them is quite where the saw meant it to be.
 */
export function board(into: Skinned, a: P3, b: P3, up: P3, wide: number, thick: number, skin: Skin, o: { bone?: number; steps?: number; plain?: boolean; seed?: number } = {}): void {
  const { bone = 0, steps = 5, plain = false, seed = 0 } = o;
  skin = { ...skin, way: minus(b, a) };
  const t = unit(minus(b, a));
  const u = unit(minus(up, [t[0] * dot(up, t), t[1] * dot(up, t), t[2] * dot(up, t)]));
  const n = cross(t, u);
  const [w, d] = [wide / 2, thick / 2];
  const tone = 0.8 + 0.4 * (0.5 + 0.5 * noise3(seed * 3.7, 1.3, 0.2));
  const corner = (i: number, x: number, z: number): P3 => {
    const k = i / steps;
    const off = noise3(k * 3 + seed, x * 2, z * 2 + seed) * 0.16;
    const [p, q] = [x * w * (1 + off), z * d * (1 + off * 1.4) + noise3(k * 2.2, seed, 5) * thick * 0.35];
    return [a[0] + (b[0] - a[0]) * k + u[0] * p + n[0] * q, a[1] + (b[1] - a[1]) * k + u[1] * p + n[1] * q, a[2] + (b[2] - a[2]) * k + u[2] * p + n[2] * q];
  };
  const faces: readonly (readonly [number, number, number, number, P3])[] = [
    [1, 1, -1, 1, n],
    [-1, 1, -1, -1, [-u[0], -u[1], -u[2]]],
    [-1, -1, 1, -1, [-n[0], -n[1], -n[2]]],
    [1, -1, 1, 1, u],
  ];
  for (const [x0, z0, x1, z1, m] of faces) {
    const base = into.position.length / 3;
    for (let i = 0; i <= steps; i++) {
      // Worn at the corners: they catch a little more light than the flat of it.
      const lean = 0.35;
      for (const [x, z] of [[x0, z0], [x1, z1]] as const) {
        const e: P3 = unit([m[0] + (u[0] * x + n[0] * z) * lean, m[1] + (u[1] * x + n[1] * z) * lean, m[2] + (u[2] * x + n[2] * z) * lean]);
        put(into, corner(i, x, z), e, skin, tone * (0.92 + 0.2 * noise3(i + seed, x, z)), 0.92, bone, plain);
      }
    }
    for (let i = 0; i < steps; i++) {
      const v = base + i * 2;
      into.index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  for (const end of [0, 1]) {
    const base = into.position.length / 3;
    const m: P3 = end ? t : [-t[0], -t[1], -t[2]];
    for (const [x, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) put(into, corner(end * steps, x, z), m, skin, tone * 1.25, 0.95, bone, plain);
    if (end) into.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else into.index.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
}

/** For each side of a stone: which way is along it, which way is up it, and which way it faces. */
const SIDES = {
  front: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  back: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  right: [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  left: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  top: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  foot: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
} as const;
export type Side = keyof typeof SIDES;
const OPPOSITE: Record<Side, Side> = { front: 'back', back: 'front', right: 'left', left: 'right', top: 'foot', foot: 'top' };
/** How square a stone out of the river is. Two would be an egg, and a very large number would be a box. */
const SQUARE = 2.8;

/**
 * A stone is one skin, drawn on from the front like a hat: rings of it, each so far out from the middle and so many
 * degrees round. One that is let into a wall only needs its face, down to where the mortar starts.
 */
interface Hat {
  steps: readonly number[];
  round: readonly (readonly [out: number, degrees: number])[];
}
const FACE: Hat = { steps: [-1, -0.5, 0.5, 1], round: [[0, 0], [0.5, 37], [1, 63]] };
const FINE_FACE: Hat = { steps: [-1, -0.56, 0, 0.56, 1], round: [[0, 0], [0.56, 41], [1, 66]] };
/** One that has been cut: eight corners to a ring, and each ring so big and so far back. The last is where nobody looks. */
const RIM = [[0.74, 1], [-0.74, 1], [-1, 0.74], [-1, -0.74], [-0.74, -1], [0.74, -1], [1, -0.74], [1, 0.74]] as const;
const CUT = [[0.76, 1], [1, 0.76], [1, -0.76], [0.76, -1]] as const;
const WHOLE: Hat = { steps: [-1, -0.6, -0.2, 0.2, 0.6, 1], round: [[0, 0], [0.2, 30], [0.6, 82], [1, 163]] };
const FINE_WHOLE: Hat = { steps: [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1], round: [[0, 0], [0.25, 30], [0.5, 58], [0.75, 96], [1, 165]] };

export interface Cobble {
  /** Round x, then y, then z. */
  turn?: P3;
  seed?: number;
  /** Only the sides that show. The first of them is the one that is looked at. */
  sides?: readonly Side[];
  plain?: boolean;
  fine?: boolean;
  /** How much grows on it at a place: 0 none, 1 nothing but. What grows is always the same, and `paint` puts it in the cracks. */
  moss?: (p: P3, n: P3) => number;
  /** How dark it is where it turns under and meets the next one: 0 black, 1 not at all. */
  deep?: number;
  /** Somebody has been at this one with a chisel. */
  cut?: boolean;
}

/** One stone, worn round at every edge, and not quite the shape of any other. */
export function cobble(into: Skinned, c: P3, half: P3, skin: Skin, o: Cobble = {}): void {
  const { turn = [0, 0, 0], seed = 0, sides = Object.keys(SIDES) as Side[], plain = false, fine = false, moss, deep = 0.42, cut = false } = o;
  const square = cut ? 5 : SQUARE;
  const [[sx, cx], [sy, cy], [sz, cz]] = turn.map((a) => [Math.sin(a), Math.cos(a)]) as [[number, number], [number, number], [number, number]];
  const turned = ([x, y, z]: P3): P3 => {
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    return [x * cz - y * sz, x * sz + y * cz, z];
  };
  /** One corner of it, `q` being which way that is from the middle. */
  const corner = (q: P3, crown: number, dark: number): void => {
    const f = (Math.abs(q[0]) ** square + Math.abs(q[1]) ** square + Math.abs(q[2]) ** square) ** (1 / square);
    const p: P3 = [q[0] / f, q[1] / f, q[2] / f];
    const n = turned(unit([0, 1, 2].map((i) => (Math.sign(p[i]!) * Math.abs(p[i]!) ** (square - 1)) / half[i]!) as unknown as P3));
    const dent = 1 + (cut ? 0.06 : 0.085) * noise3(p[0] * 1.4 + seed * 1.7, p[1] * 1.4 + seed, p[2] * 1.4 - seed);
    const at = turned([p[0] * half[0] * dent, p[1] * half[1] * dent, p[2] * half[2] * dent]);
    const here: P3 = [c[0] + at[0], c[1] + at[1], c[2] + at[2]];
    const green = moss && !plain ? Math.min(1, Math.max(0, moss(here, n))) : 0;
    const tone = 0.84 + 0.24 * crown + 0.16 * noise3(here[0] * 5 + seed, here[1] * 5, here[2] * 5);
    put(into, here, n, green > 0 ? { ...skin, fuzz: skin.fuzz + (1 - skin.fuzz) * green } : skin, tone, dark + (0.96 - dark) * crown, 0, plain);
  };
  if (plain) {
    // What throws the shadow is a box with its corners knocked off.
    for (const s of sides) {
      const [u, v, w] = SIDES[s];
      const base = into.position.length / 3;
      for (const b of [-1, 1]) for (const a of [-1, 1]) corner([u[0] * a + v[0] * b + w[0], u[1] * a + v[1] * b + w[1], u[2] * a + v[2] * b + w[2]], 1, 1);
      into.index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    return;
  }
  const only = sides.every((s) => s === sides[0] || s === OPPOSITE[sides[0] as Side]);
  if (cut)
    return (only ? sides : [sides[0] as Side]).forEach((s) => {
      const [u, v, w] = SIDES[s];
      const base = into.position.length / 3;
      const go = (a: number, b: number, c2: number): P3 => [u[0] * a + v[0] * b + w[0] * c2, u[1] * a + v[1] * b + w[1] * c2, u[2] * a + v[2] * b + w[2] * c2];
      corner(go(0, 0, 1), 1, deep);
      const rings = only ? CUT.slice(0, 3) : CUT;
      rings.forEach(([out, z], i) => RIM.forEach(([a, b]) => corner(go(a * out, b * out, z), i === 0 ? 1 : only ? 0 : i === 1 ? 0.8 : 0.45, only ? deep : deep + (1 - deep) * 0.3)));
      for (let i = 0; i < 8; i++) {
        const n = (i + 1) % 8;
        into.index.push(base, base + 1 + i, base + 1 + n);
        for (let j = 0; j + 1 < rings.length; j++) {
          const [a, b] = [base + 1 + j * 8, base + 9 + j * 8];
          into.index.push(a + i, b + i, a + n, a + n, b + i, b + n);
        }
      }
    });
  const hat = only ? (fine ? FINE_FACE : FACE) : fine ? FINE_WHOLE : WHOLE;
  const k = hat.steps.length;
  for (const s of only ? sides : [sides[0] as Side]) {
    const [u, v, w] = SIDES[s];
    const base = into.position.length / 3;
    for (const b of hat.steps)
      for (const a of hat.steps) {
        const r = Math.max(Math.abs(a), Math.abs(b));
        const j = Math.max(1, hat.round.findIndex(([out]) => out >= r - 1e-6));
        const [r0, d0] = hat.round[j - 1]!;
        const [r1, d1] = hat.round[j]!;
        const phi = ((d0 + ((d1 - d0) * (r - r0)) / (r1 - r0)) * Math.PI) / 180;
        const l = Math.hypot(a, b) || 1;
        const [qx, qy, qz] = [(Math.sin(phi) * a) / l, (Math.sin(phi) * b) / l, Math.cos(phi)];
        const q: P3 = [u[0] * qx + v[0] * qy + w[0] * qz, u[1] * qx + v[1] * qy + w[1] * qz, u[2] * qx + v[2] * qy + w[2] * qz];
        // Worn pale on the flat of every side, and dark where it goes in under its neighbours.
        const [, second] = q.map(Math.abs).sort((x, y) => y - x) as [number, number, number];
        const flat = Math.min(1, Math.max(0, (0.72 - second) / 0.34));
        corner(q, only ? flat * Math.min(1, Math.max(0, (qz - 0.4) / 0.42)) : 0.35 + 0.65 * flat, only ? deep : deep + (1 - deep) * 0.3);
      }
    for (let j = 0; j < k - 1; j++)
      for (let i = 0; i < k - 1; i++) {
        const a = base + j * k + i;
        into.index.push(a, a + 1, a + k, a + 1, a + k + 1, a + k);
      }
  }
}

/** What is behind the stones of a wall: earth, and the dark. `top` is how high it comes, and `wide` is half the length of it. */
export function core(into: Skinned, wide: number, deep: number, top: (x: number) => number, skin: Skin, plain: boolean): void {
  const n = 9;
  const at = (i: number): number => -wide + (2 * wide * i) / n;
  const quad = (p: readonly [P3, P3, P3, P3], m: P3): void => {
    const base = into.position.length / 3;
    for (const q of p) put(into, q, m, skin, 1, 0.3, 0, plain);
    into.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (let i = 0; i < n; i++) {
    const [a, b] = [at(i), at(i + 1)];
    const [h, k] = [top(a), top(b)];
    quad([[a, 0, deep], [b, 0, deep], [b, k, deep], [a, h, deep]], [0, 0, 1]);
    quad([[b, 0, -deep], [a, 0, -deep], [a, h, -deep], [b, k, -deep]], [0, 0, -1]);
    quad([[a, h, deep], [b, k, deep], [b, k, -deep], [a, h, -deep]], [0, 1, 0]);
  }
  for (const m of [-1, 1]) {
    const h = top(m * wide);
    const d = deep * m;
    quad([[m * wide, 0, d], [m * wide, 0, -d], [m * wide, h, -d], [m * wide, h, d]], [m, 0, 0]);
  }
}
