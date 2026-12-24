// Small plain-number geometry. The simulation never imports the renderer's maths.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const copy = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

/** Moves `v` towards `to` by at most `step`. */
export const approach = (v: number, to: number, step: number): number =>
  v < to ? Math.min(to, v + step) : Math.max(to, v - step);

/** Wraps an angle to (-PI, PI]. */
export function wrap(a: number): number {
  let r = (a + Math.PI) % TAU;
  if (r <= 0) r += TAU;
  return r - Math.PI;
}

/** Turns angle `from` towards `to` by at most `step`. */
export const turn = (from: number, to: number, step: number): number => {
  const d = wrap(to - from);
  return Math.abs(d) <= step ? to : wrap(from + Math.sign(d) * step);
};

/** Distance on the ground plane. */
export const flat = (a: { x: number; z: number }, b: { x: number; z: number }): number =>
  Math.hypot(a.x - b.x, a.z - b.z);

/** Facing that looks from `a` to `b`. Yaw 0 looks along +z; forward is (sin yaw, cos yaw). */
export const yawTo = (a: { x: number; z: number }, b: { x: number; z: number }): number =>
  Math.atan2(b.x - a.x, b.z - a.z);

export const forward = (yaw: number): { x: number; z: number } => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
/** The right hand of someone facing `yaw`. */
export const rightOf = (yaw: number): { x: number; z: number } => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });

/** A smooth way through all of these, with `n` steps from each to the next. */
export function bend(way: readonly { x: number; z: number }[], n: number): { x: number; z: number }[] {
  const at = (i: number): { x: number; z: number } => way[Math.max(0, Math.min(way.length - 1, i))] as { x: number; z: number };
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < way.length - 1; i++)
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const c = (a: number, b: number, d: number, e: number): number => 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
      out.push({ x: c(at(i - 1).x, at(i).x, at(i + 1).x, at(i + 2).x), z: c(at(i - 1).z, at(i).z, at(i + 1).z, at(i + 2).z) });
    }
  out.push({ ...at(way.length - 1) });
  return out;
}

/** How far this is from the nearest bit of the way, and which bit that is. */
export function offWay(way: readonly { readonly x: number; readonly z: number }[], x: number, z: number): { d: number; i: number } {
  // Everybody asks this, all the time, so it is done without a single square root until the end.
  let least = Infinity;
  let i = 0;
  let a = way[0] as { x: number; z: number };
  for (let k = 0; k < way.length - 1; k++) {
    const b = way[k + 1] as { x: number; z: number };
    const lx = b.x - a.x;
    const lz = b.z - a.z;
    const px = x - a.x;
    const pz = z - a.z;
    let t = (px * lx + pz * lz) / (lx * lx + lz * lz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - lx * t;
    const ez = pz - lz * t;
    const e = ex * ex + ez * ez;
    if (e < least) {
      least = e;
      i = k + t;
    }
    a = b;
  }
  return { d: Math.sqrt(least), i };
}
