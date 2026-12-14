// Small, allocation-free math helpers shared by the simulation and the client.
// Convention: +y is up. Yaw 0 faces +z; forward(yaw) = (sin yaw, 0, cos yaw).

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (v - a) / (b - a);
export const remap = (v, a, b, c, d) => c + ((v - a) / (b - a)) * (d - c);
export const remapClamped = (v, a, b, c, d) => c + clamp01((v - a) / (b - a)) * (d - c);

export function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
/** Signed shortest rotation from a to b. */
export const angleDiff = (a, b) => wrapAngle(b - a);
export const lerpAngle = (a, b, t) => a + angleDiff(a, b) * t;

export function approach(v, target, maxDelta) {
  if (v < target) return Math.min(v + maxDelta, target);
  return Math.max(v - maxDelta, target);
}
export function approachAngle(a, target, maxDelta) {
  const d = angleDiff(a, target);
  if (Math.abs(d) <= maxDelta) return target;
  return a + Math.sign(d) * maxDelta;
}
/** Frame-rate independent exponential smoothing factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

export const dist2D = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);
export const distSq2D = (ax, az, bx, bz) => (bx - ax) * (bx - ax) + (bz - az) * (bz - az);
export const dist3D = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
export const yawTo = (ax, az, bx, bz) => Math.atan2(bx - ax, bz - az);

/** Distance from point p to segment ab in 2D; writes the segment parameter to out.t when given. */
export function distToSegment(px, pz, ax, az, bx, bz, out) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 1e-9 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
  t = clamp01(t);
  if (out) out.t = t;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

// ---------------------------------------------------------------------------
// vec3 / quaternion helpers on plain arrays. Used by the vehicle physics.
// ---------------------------------------------------------------------------
export const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
export const v3set = (o, x, y, z) => { o[0] = x; o[1] = y; o[2] = z; return o; };
export const v3copy = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
export const v3add = (o, a, b) => { o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2]; return o; };
export const v3sub = (o, a, b) => { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; };
export const v3scale = (o, a, s) => { o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o; };
export const v3addScaled = (o, a, b, s) => { o[0] = a[0] + b[0] * s; o[1] = a[1] + b[1] * s; o[2] = a[2] + b[2] * s; return o; };
export const v3dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const v3len = (a) => Math.hypot(a[0], a[1], a[2]);
export function v3cross(o, a, b) {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z;
  return o;
}
export function v3normalize(o, a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l > 1e-9) { o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; } else { o[0] = 0; o[1] = 1; o[2] = 0; }
  return o;
}

export const quat = () => [0, 0, 0, 1];
export function quatFromYaw(o, yaw) {
  o[0] = 0; o[1] = Math.sin(yaw / 2); o[2] = 0; o[3] = Math.cos(yaw / 2);
  return o;
}
export function quatFromEuler(o, pitch, yaw, roll) {
  // Order: yaw (Y), then pitch (X), then roll (Z) - i.e. q = qy * qx * qz
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cx = Math.cos(pitch / 2), sx = Math.sin(pitch / 2);
  const cz = Math.cos(roll / 2), sz = Math.sin(roll / 2);
  o[0] = cy * sx * cz + sy * cx * sz;
  o[1] = sy * cx * cz - cy * sx * sz;
  o[2] = cy * cx * sz - sy * sx * cz;
  o[3] = cy * cx * cz + sy * sx * sz;
  return o;
}
export function quatMul(o, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
export function quatNormalize(o, a) {
  const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
  o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; o[3] = a[3] / l;
  return o;
}
/** Rotate vector v by quaternion q. */
export function quatRotate(o, q, v) {
  const x = v[0], y = v[1], z = v[2];
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  o[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  o[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  o[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  return o;
}
/** Rotate vector v by the inverse of q (world -> local). */
export function quatRotateInv(o, q, v) {
  const c = [-q[0], -q[1], -q[2], q[3]];
  return quatRotate(o, c, v);
}
/** Integrate angular velocity w (world space, rad/s) into q over dt. */
export function quatIntegrate(q, w, dt) {
  const hx = w[0] * dt * 0.5, hy = w[1] * dt * 0.5, hz = w[2] * dt * 0.5;
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  q[0] = qx + hx * qw + hy * qz - hz * qy;
  q[1] = qy + hy * qw + hz * qx - hx * qz;
  q[2] = qz + hz * qw + hx * qy - hy * qx;
  q[3] = qw - hx * qx - hy * qy - hz * qz;
  return quatNormalize(q, q);
}
export function quatSlerp(o, a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let s0, s1;
  if (1 - cos > 1e-6) {
    const om = Math.acos(cos), sn = Math.sin(om);
    s0 = Math.sin((1 - t) * om) / sn; s1 = Math.sin(t * om) / sn;
  } else { s0 = 1 - t; s1 = t; }
  o[0] = s0 * a[0] + s1 * bx; o[1] = s0 * a[1] + s1 * by; o[2] = s0 * a[2] + s1 * bz; o[3] = s0 * a[3] + s1 * bw;
  return o;
}
/** Yaw (heading about +y) of a quaternion's forward (+z) axis. */
export function quatYaw(q) {
  const f = quatRotate([0, 0, 0], q, [0, 0, 1]);
  return Math.atan2(f[0], f[2]);
}
