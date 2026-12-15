/**
 * Quantisation used by the snapshot and movement codecs. Every value on the wire is an
 * integer with a documented precision:
 *
 *   position     1 cm                (int, metres x 100)
 *   velocity     1 cm/s              (int, m/s x 100, clamped to +-1000 m/s)
 *   heading      2*pi / 65536 rad    (u16, ~0.0055 deg)
 *   rotation     smallest-three quaternion, 2 + 3 x 10 bits in one u32 (worst case 0.21 deg,
 *                measured over 2000 random rotations in snapshot.test.ts)
 *   unit floats  1/255 (u8) for [0,1], 1/127 (i8) for [-1,1]
 *   gait         1/64 (u8) for 0..3.98
 *   health/armor 0.1 (int, x 10)
 *   rpm          50 rpm (u8, 0..12750)
 *
 * Shared so the client reconstructs exactly what the server validated.
 */

export const POS_SCALE = 100;
export const VEL_SCALE = 100;
const POS_LIMIT = 2 ** 30;
const VEL_LIMIT = 100_000;
const TWO_PI = Math.PI * 2;

export function qPos(metres: number): number {
  const q = Math.round(metres * POS_SCALE);
  return q > POS_LIMIT ? POS_LIMIT : q < -POS_LIMIT ? -POS_LIMIT : q;
}

export function dqPos(q: number): number {
  return q / POS_SCALE;
}

export function qVel(mps: number): number {
  const q = Math.round(mps * VEL_SCALE);
  return q > VEL_LIMIT ? VEL_LIMIT : q < -VEL_LIMIT ? -VEL_LIMIT : q;
}

export function dqVel(q: number): number {
  return q / VEL_SCALE;
}

/** Heading in radians (any range) -> u16 turn fraction. */
export function qHeading(rad: number): number {
  let t = (rad % TWO_PI) / TWO_PI;
  if (t < 0) t += 1;
  return Math.round(t * 65536) & 0xffff;
}

/** u16 -> radians in [0, 2pi). */
export function dqHeading(q: number): number {
  return (q & 0xffff) * (TWO_PI / 65536);
}

/** Shortest signed difference between two u16 headings, in [-32768, 32767]. */
export function headingDelta(a: number, b: number): number {
  let d = (a - b) & 0xffff;
  if (d >= 32768) d -= 65536;
  return d;
}

export function qUnit(v: number): number {
  const q = Math.round(v * 255);
  return q > 255 ? 255 : q < 0 ? 0 : q;
}

export function dqUnit(q: number): number {
  return q / 255;
}

/** [-1, 1] -> [0, 254] stored as an unsigned byte (127 = zero). */
export function qSigned(v: number): number {
  const q = Math.round(v * 127);
  return (q > 127 ? 127 : q < -127 ? -127 : q) + 127;
}

export function dqSigned(q: number): number {
  return (q - 127) / 127;
}

export function qGait(g: number): number {
  const q = Math.round(g * 64);
  return q > 255 ? 255 : q < 0 ? 0 : q;
}

export function dqGait(q: number): number {
  return q / 64;
}

export function qVital(v: number): number {
  const q = Math.round(v * 10);
  return q > 65535 ? 65535 : q < 0 ? 0 : q;
}

export function dqVital(q: number): number {
  return q / 10;
}

export function qRpm(rpm: number): number {
  const q = Math.round(rpm / 50);
  return q > 255 ? 255 : q < 0 ? 0 : q;
}

export function dqRpm(q: number): number {
  return q * 50;
}

const QUAT_BITS = 10;
const QUAT_MAX = (1 << QUAT_BITS) - 1;
const QUAT_RANGE = Math.SQRT1_2;

/**
 * Smallest-three quaternion packing: the largest component is dropped (its index is stored
 * in the top 2 bits) and reconstructed from the unit-norm constraint; the other three lie in
 * [-1/sqrt2, 1/sqrt2] and get 10 bits each. Input need not be normalised.
 */
export function packQuat(x: number, y: number, z: number, w: number): number {
  const len = Math.hypot(x, y, z, w) || 1;
  x /= len; y /= len; z /= len; w /= len;
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z), aw = Math.abs(w);
  let idx = 0;
  let maxV = ax;
  if (ay > maxV) { idx = 1; maxV = ay; }
  if (az > maxV) { idx = 2; maxV = az; }
  if (aw > maxV) { idx = 3; maxV = aw; }
  const largest = idx === 0 ? x : idx === 1 ? y : idx === 2 ? z : w;
  const sign = largest < 0 ? -1 : 1;
  let a: number, b: number, c: number;
  if (idx === 0) { a = y; b = z; c = w; }
  else if (idx === 1) { a = x; b = z; c = w; }
  else if (idx === 2) { a = x; b = y; c = w; }
  else { a = x; b = y; c = z; }
  return ((idx << 30) | (encQuatComponent(a * sign) << 20) | (encQuatComponent(b * sign) << 10) | encQuatComponent(c * sign)) >>> 0;
}

function encQuatComponent(v: number): number {
  const t = Math.round(((v + QUAT_RANGE) / (2 * QUAT_RANGE)) * QUAT_MAX);
  return t < 0 ? 0 : t > QUAT_MAX ? QUAT_MAX : t;
}

/** Inverse of packQuat; writes [x, y, z, w] into `out`. */
export function unpackQuat(packed: number, out: [number, number, number, number]): [number, number, number, number] {
  const idx = (packed >>> 30) & 3;
  const dec = (t: number) => (t / QUAT_MAX) * 2 * QUAT_RANGE - QUAT_RANGE;
  const a = dec((packed >>> 20) & QUAT_MAX);
  const b = dec((packed >>> 10) & QUAT_MAX);
  const c = dec(packed & QUAT_MAX);
  const d = Math.sqrt(Math.max(0, 1 - a * a - b * b - c * c));
  if (idx === 0) { out[0] = d; out[1] = a; out[2] = b; out[3] = c; }
  else if (idx === 1) { out[0] = a; out[1] = d; out[2] = b; out[3] = c; }
  else if (idx === 2) { out[0] = a; out[1] = b; out[2] = d; out[3] = c; }
  else { out[0] = a; out[1] = b; out[2] = c; out[3] = d; }
  return out;
}

/** Packed identity rotation. */
export const QUAT_IDENTITY = packQuat(0, 0, 0, 1);
