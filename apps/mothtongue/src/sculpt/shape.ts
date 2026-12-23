// Shapes to sculpt with. Each is a distance: how far a point is from the surface, negative inside.

import type { Layer } from '../render/textures.ts';

export type P3 = readonly [number, number, number];
export type Rgb = readonly [number, number, number];
export type Field = (x: number, y: number, z: number) => number;

export interface Skin {
  color: Rgb;
  layer: Layer;
  /** Repeats of the grain per metre. */
  scale: number;
  rough: number;
  fuzz: number;
  /** Gives off its own light. */
  glow?: number;
  /** For wood: which way the grain runs. */
  way?: P3;
}

/** One volume pressed on to a sculpture. */
export interface Lump {
  d: Field;
  /** Which bone it follows. */
  bone: number;
  /** For things that follow several bones at once: shares them out by place. */
  bones?: (x: number, y: number, z: number, give: (bone: number, weight: number) => void) => void;
  /** How softly it runs into what is already there, in metres. */
  k: number;
  skin: Skin;
  /** Pressed in instead of on. */
  cut?: boolean;
  /** Painted on afterwards: changes the colour near it and nothing else. */
  dab?: boolean;
  /** The same shape with nothing hollow about it, for the plain copies, which are made of lumps too big to make cloth with. */
  whole?: Field;
}

const hyp3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);

/** A turned frame: maps points in the world into a shape's own axes. */
function frame(at: P3, turn: P3 | undefined): (x: number, y: number, z: number, out: number[]) => void {
  const [ax, ay, az] = at;
  if (!turn) {
    return (x, y, z, out) => {
      out[0] = x - ax;
      out[1] = y - ay;
      out[2] = z - az;
    };
  }
  const [rx, ry, rz] = turn;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  // Columns of Ry * Rx * Rz.
  const m00 = cy * cz + sy * sx * sz;
  const m01 = -cy * sz + sy * sx * cz;
  const m02 = sy * cx;
  const m10 = cx * sz;
  const m11 = cx * cz;
  const m12 = -sx;
  const m20 = -sy * cz + cy * sx * sz;
  const m21 = sy * sz + cy * sx * cz;
  const m22 = cy * cx;
  return (x, y, z, out) => {
    const px = x - ax;
    const py = y - ay;
    const pz = z - az;
    out[0] = m00 * px + m10 * py + m20 * pz;
    out[1] = m01 * px + m11 * py + m21 * pz;
    out[2] = m02 * px + m12 * py + m22 * pz;
  };
}

const q = [0, 0, 0];

/** Which way one of a turned shape's own axes really points. */
export function axis(k: 0 | 1 | 2, turn: P3 = [0, 0, 0]): P3 {
  const to = frame([0, 0, 0], turn);
  const out = [0, 0, 0];
  return ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const).map((e) => {
    to(e[0], e[1], e[2], out);
    return out[k] as number;
  }) as unknown as P3;
}

export const ball = (c: P3, r: number): Field => (x, y, z) => hyp3(x - c[0], y - c[1], z - c[2]) - r;

export function egg(c: P3, r: P3, turn?: P3): Field {
  const to = frame(c, turn);
  const [a, b, d] = r;
  return (x, y, z) => {
    to(x, y, z, q);
    const px = (q[0] as number) / a;
    const py = (q[1] as number) / b;
    const pz = (q[2] as number) / d;
    const k0 = hyp3(px, py, pz);
    const k1 = hyp3(px / a, py / b, pz / d);
    return k1 < 1e-6 ? -Math.min(a, b, d) : (k0 * (k0 - 1)) / k1;
  };
}

/** A limb: fat at one end, thinner at the other, round at both. */
export function limb(a: P3, b: P3, ra: number, rb: number): Field {
  const [ax, ay, az] = a;
  const dx = b[0] - ax;
  const dy = b[1] - ay;
  const dz = b[2] - az;
  const l2 = dx * dx + dy * dy + dz * dz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return (x, y, z) => {
    const px = x - ax;
    const py = y - ay;
    const pz = z - az;
    const y0 = px * dx + py * dy + pz * dz;
    const z0 = y0 - l2;
    const ex = px * l2 - dx * y0;
    const ey = py * l2 - dy * y0;
    const ez = pz * l2 - dz * y0;
    const x2 = ex * ex + ey * ey + ez * ez;
    const y2 = y0 * y0 * l2;
    const z2 = z0 * z0 * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z0) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
    if (Math.sign(y0) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
    return (Math.sqrt(x2 * a2 * il2) + y0 * rr) * il2 - ra;
  };
}

/** A block with its corners rubbed off. */
export function slab(c: P3, half: P3, round: number, turn?: P3): Field {
  const to = frame(c, turn);
  const [a, b, d] = half;
  return (x, y, z) => {
    to(x, y, z, q);
    const px = Math.abs(q[0] as number) - a + round;
    const py = Math.abs(q[1] as number) - b + round;
    const pz = Math.abs(q[2] as number) - d + round;
    return hyp3(Math.max(px, 0), Math.max(py, 0), Math.max(pz, 0)) + Math.min(Math.max(px, py, pz), 0) - round;
  };
}

/** A ring lying flat in its own frame, squashed to an oval. */
export function ring(c: P3, rx: number, rz: number, thick: number, turn?: P3): Field {
  const to = frame(c, turn);
  return (x, y, z) => {
    to(x, y, z, q);
    const px = q[0] as number;
    const pz = q[2] as number;
    const a = Math.atan2(pz / rz, px / rx);
    const d = Math.hypot(px - Math.cos(a) * rx, pz - Math.sin(a) * rz);
    return Math.hypot(d, q[1] as number) - thick;
  };
}

/** A flat-ended drum along its own y axis. */
export function drum(c: P3, r0: number, r1: number, half: number, round: number, turn?: P3): Field {
  const to = frame(c, turn);
  return (x, y, z) => {
    to(x, y, z, q);
    const t = Math.max(0, Math.min(1, (q[1] as number) / (2 * half) + 0.5));
    const px = Math.hypot(q[0] as number, q[2] as number) - (r0 + (r1 - r0) * t) + round;
    const py = Math.abs(q[1] as number) - half + round;
    return Math.min(Math.max(px, py), 0) + Math.hypot(Math.max(px, 0), Math.max(py, 0)) - round;
  };
}

/** Thickness carved out of a solid, so that it becomes a shell. */
export const shell = (f: Field, thick: number): Field => (x, y, z) => Math.abs(f(x, y, z) + thick) - thick;

/** The part of one shape that is also inside another. */
export const both = (f: Field, g: Field): Field => (x, y, z) => Math.max(f(x, y, z), g(x, y, z));
export const without = (f: Field, g: Field, k = 0): Field =>
  k === 0
    ? (x, y, z) => Math.max(f(x, y, z), -g(x, y, z))
    : (x, y, z) => {
        const a = f(x, y, z);
        const b = -g(x, y, z);
        const h = Math.max(k - Math.abs(a - b), 0) / k;
        return Math.max(a, b) + h * h * k * 0.25;
      };
export const above = (y0: number): Field => (_x, y) => y0 - y;
export const below = (y0: number): Field => (_x, y) => y - y0;

/** Pushes a surface in and out. */
export const rough = (f: Field, by: Field): Field => (x, y, z) => {
  const d = f(x, y, z);
  return d > 0.12 || d < -0.12 ? d : d + by(x, y, z);
};

/** Cloth laid over cloth: the same shape a little further out, wherever `where` is negative. */
export const over = (base: Field, by: number, where: Field, k = 0.022): Field => (x, y, z) => {
  const w = where(x, y, z);
  if (w > 0.12) return w;
  return smax(base(x, y, z) - by, w, k);
};
/** The part between two heights, or inside every one of several limits. */
export const within = (...limits: readonly Field[]): Field => (x, y, z) => {
  let d = -Infinity;
  for (const f of limits) d = Math.max(d, f(x, y, z));
  return d;
};

/** Many shapes run together with one softness. */
export function blend(list: readonly Field[], k: number): Field {
  return (x, y, z) => {
    let d = Infinity;
    for (const f of list) {
      const e = f(x, y, z);
      if (d === Infinity) {
        d = e;
        continue;
      }
      const h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    return d;
  };
}

export interface Hang {
  /** Height, half width, half depth, and how far forward the middle is, from the top down. */
  rings: readonly (readonly [y: number, rx: number, rz: number, cz: number, cx?: number])[];
  /** How deep the folds are at the top and at the hem. */
  folds: readonly [number, number];
  /** How many folds go round, roughly. */
  count: number;
  seed: number;
  /** Height of the hem at each angle round the body, 0 being the front. */
  hem?: (a: number) => number;
  /** Thickness of the cloth below this height; above it, the body fills it. */
  hollow?: number;
  thick?: number;
}

/** The larger of two, with the corner rolled over. */
export const smax = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

/** The same cloth with everything under it filled in. */
export const filled = (o: Hang, noise: Field): Field => hang({ ...o, hollow: -9 }, noise);

/** Heavy cloth hanging round a body, with folds that start small and open towards the hem. */
export function hang(o: Hang, noise: Field): Field {
  const R = o.rings;
  const top = R[0]?.[0] ?? 1;
  const foot = R.at(-1)?.[0] ?? 0;
  const thick = o.thick ?? 0.026;
  const deepest = Math.max(o.folds[0], o.folds[1]) * 1.7;
  return (x, y, z) => {
    // Find the ring at this height.
    let i = 0;
    while (i < R.length - 2 && y < (R[i + 1] as (typeof R)[number])[0]) i++;
    const a = R[i] as (typeof R)[number];
    const b = R[i + 1] as (typeof R)[number];
    const t = Math.max(0, Math.min(1, (a[0] - y) / (a[0] - b[0])));
    const s = t * t * (3 - 2 * t);
    const rx = a[1] + (b[1] - a[1]) * s;
    const rz = a[2] + (b[2] - a[2]) * s;
    const px = x - ((a[4] ?? 0) + ((b[4] ?? 0) - (a[4] ?? 0)) * s);
    const pz = z - (a[3] + (b[3] - a[3]) * s);
    const r = Math.hypot(px / rx, pz / rz);
    const mean = Math.min(rx, rz) * 0.5 + (rx + rz) * 0.25;
    const plain = (r - 1) * mean;
    // Well clear of the cloth, the folds don't matter.
    if (plain > deepest + 0.12) return Math.max(plain - deepest, foot - 0.15 - y, y - top) * 0.8;
    const ang = Math.atan2(px / rx, pz / rz);
    const down = Math.max(0, Math.min(1, (top - y) / (top - foot)));
    const sa = Math.sin(ang);
    const ca = Math.cos(ang);
    // Folds wander as they fall, and no two are the same size.
    const drift = noise(sa * 1.5 + o.seed, y * 1.3, ca * 1.5) * 1.9 + noise(sa * 0.8 - o.seed, 3.1, ca * 0.8) * 2.4;
    const size = 0.72 + 0.6 * noise(sa * 2.1 + 9, y * 0.9 + o.seed, ca * 2.1);
    const deep = (o.folds[0] + (o.folds[1] - o.folds[0]) * down ** 1.6) * Math.max(0.25, size);
    // Round backs, tight valleys.
    const fold = (a: number): number => {
      const big = Math.abs(Math.sin((a * o.count) / 2 + drift + o.seed)) ** 0.8;
      const small = Math.abs(Math.sin(a * o.count * 1.5 - drift * 1.4 + o.seed * 2.3)) ** 0.8;
      return (big * 1.35 - 0.78) * deep + (small - 0.6) * deep * 0.38;
    };
    const slack = noise(x * 5 + o.seed, y * 7, z * 5) * 0.007;
    let d = plain - fold(ang) - slack;
    if (o.hollow !== undefined && y < o.hollow + 0.1) {
      const open = Math.max(0, Math.min(1, (o.hollow + 0.1 - y) / 0.1));
      // The side of a fold is as thick as the back of it, or it wears through there.
      const lean = d < 0.02 ? (fold(ang + 0.05) - fold(ang - 0.05)) / (0.1 * mean * Math.max(0.4, r)) : 0;
      d = smax(d, -(d + thick * 2 * Math.min(2, Math.hypot(1, lean))) - (1 - open) * 0.3, 0.016);
    }
    const hem = o.hem ? o.hem(ang) : foot;
    return smax(Math.max(d, y - top), hem - y, 0.026) * 0.8;
  };
}
