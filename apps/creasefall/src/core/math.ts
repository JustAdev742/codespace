export interface Vec3 { x: number; y: number; z: number }

export const DEG = Math.PI / 180;
export const TAU = Math.PI * 2;

/**
 * Length of a vector. `Math.hypot` guards against numbers no game has, makes garbage doing so, and may round differently
 * from browser to browser. A plain root is exact everywhere, which a simulation shared over a network will need.
 */
export const hypot = (x: number, y: number, z = 0): number => Math.sqrt(x * x + y * y + z * z);

export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const approach = (v: number, target: number, step: number): number =>
  v < target ? Math.min(v + step, target) : Math.max(v - step, target);
/** Frame-rate independent exponential blend factor. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const lerpAngle = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;

export const set = (o: Vec3, x: number, y: number, z: number): Vec3 => {
  o.x = x; o.y = y; o.z = z;
  return o;
};
export const copy = (o: Vec3, a: Vec3): Vec3 => set(o, a.x, a.y, a.z);
export const addScaled = (o: Vec3, a: Vec3, b: Vec3, s: number): Vec3 =>
  set(o, a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const sub = (o: Vec3, a: Vec3, b: Vec3): Vec3 => set(o, a.x - b.x, a.y - b.y, a.z - b.z);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (o: Vec3, a: Vec3, b: Vec3): Vec3 =>
  set(o, a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const len = (a: Vec3): number => hypot(a.x, a.y, a.z);
export const dist = (a: Vec3, b: Vec3): number => hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const normalize = (o: Vec3): number => {
  const l = len(o);
  if (l > 1e-9) { o.x /= l; o.y /= l; o.z /= l; }
  return l;
};

/** Yaw 0 looks down -Z and grows anticlockwise seen from above, as a three.js camera does. */
export const forwardOf = (o: Vec3, yaw: number, pitch: number): Vec3 => {
  const c = Math.cos(pitch);
  return set(o, -Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c);
};
export const rightOf = (o: Vec3, yaw: number): Vec3 => set(o, Math.cos(yaw), 0, -Math.sin(yaw));
export const yawOf = (x: number, z: number): number => Math.atan2(-x, -z);
