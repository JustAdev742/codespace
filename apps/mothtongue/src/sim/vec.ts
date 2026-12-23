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
