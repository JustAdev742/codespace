// Plan of the proving ground, in metres. x east, z south, y up. Shared by physics and visuals.
export interface P3 { x: number; y: number; z: number }

export const STRIP = { x0: -450, x1: 438, z: 0, half: 12 };
export const WALL = { x: 440, z: 0, half: 11, height: 3.2, depth: 4 };
export const CRASH_LANE = { x0: -210, x1: 210, z: 45, half: 7 };
export const JUMP = { x0: -270, x1: 190, z: -42, half: 7, lip: -70, ramp: 28, height: 1.9, gap: 13, land: 58 };
export const SKIDPAD = { x: -335, z: 128, r: 82 };
export const ROUGH = { x0: -230, x1: -20, z: 78, half: 9 };
export const WET = { x0: 20, x1: 210, z: 78, half: 9 };
export const MUD = { x: 90, z: 150, hx: 54, hz: 30 };
export const HILL = { x: 285, z0: 78, lane: 13, height: 9, grades: [0.2, 0.3, 0.45], top: 372 };
/** A steel pole of 305 mm in the crash lane, as in the pole tests of the US road administration. */
export const POLE = { x: 150, z: 45, r: 0.1525, height: 3.4 };
/** Things that stand about and that a car can hit: round posts, and boxes with their centres and half sizes. */
export const LAMPS = { x0: -400, x1: 400, step: 100, z: 17, r0: 0.24, r1: 0.13, height: 18 };
export const BLOCKS: { x: number; y: number; z: number; hx: number; hy: number; hz: number }[] = [
  { x: -120, y: 3.4, z: 118, hx: 23, hy: 3.5, hz: 8 }, { x: -76, y: 6, z: 118, hx: 3.5, hy: 6, hz: 3.5 }, { x: -154, y: 3.5, z: -90.6, hx: 0.25, hy: 3.5, hz: 0.25 }, { x: -154, y: 3.5, z: -105.4, hx: 0.25, hy: 3.5, hz: 0.25 },
];
export const GRAVEL = { x: -95, z: 150, hx: 60, hz: 30 };

/** Handling course, driven in this order (starts eastwards). */
export const COURSE: P3[] = [
  [-230, 0, -98], [-60, 0, -98], [110, 0, -98], [232, 0.4, -104], [304, 2, -158], [288, 5, -232], [205, 8, -262], [138, 9, -228], [78, 8.2, -192], [16, 7.6, -216], [2, 9, -292], [58, 12, -346], [150, 14, -362], [208, 15, -408], [130, 15.6, -448], [10, 14, -430], [-90, 11, -388], [-130, 8, -312], [-190, 6, -262], [-270, 5, -286], [-338, 6, -342], [-410, 5, -296], [-404, 2.5, -200], [-338, 0.4, -120],
].map(([x, y, z]) => ({ x, y, z }));
export const COURSE_HALF = 5.6;

/** Closed Catmull-Rom curve sampled about every `step` metres, with a unit tangent and signed curvature (positive turns left). */
export interface Sample extends P3 { tx: number; tz: number; k: number; s: number }
export function sampleLoop(pts: P3[], step: number): Sample[] {
  const n = pts.length, at = (i: number) => pts[((i % n) + n) % n], raw: P3[] = [];
  for (let i = 0; i < n; ++i) { const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    for (let k = 0; k < 48; ++k) { const t = k / 48, t2 = t * t, t3 = t2 * t, f = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t2 + (3 * q - p - 3 * r + s) * t3); raw.push({ x: f(a.x, b.x, c.x, d.x), y: f(a.y, b.y, c.y, d.y), z: f(a.z, b.z, c.z, d.z) }); } }
  const cum = [0]; for (let i = 0; i < raw.length; ++i) { const p = raw[i], q = raw[(i + 1) % raw.length]; cum.push(cum[i] + Math.hypot(q.x - p.x, q.z - p.z)); }
  const L = cum[raw.length], m = Math.round(L / step), out: Sample[] = []; let j = 0;
  for (let i = 0; i < m; ++i) { const s = (L * i) / m; while (cum[j + 1] < s) ++j; const t = (s - cum[j]) / (cum[j + 1] - cum[j]), p = raw[j], q = raw[(j + 1) % raw.length]; out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t, tx: 0, tz: 0, k: 0, s }); }
  for (let i = 0; i < m; ++i) { const a = out[(i + m - 1) % m], b = out[(i + 1) % m], l = Math.hypot(b.x - a.x, b.z - a.z); out[i].tx = (b.x - a.x) / l; out[i].tz = (b.z - a.z) / l; }
  for (let i = 0; i < m; ++i) { const a = out[(i + m - 2) % m], b = out[(i + 2) % m]; out[i].k = -(a.tx * b.tz - a.tz * b.tx) / (4 * (L / m)); }
  return out;
}
export const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function h2(x: number, y: number): number { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
export function noise(x: number, y: number): number { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v); const a = h2(i, j), b = h2(i + 1, j), c = h2(i, j + 1), d = h2(i + 1, j + 1); return a + (b - a) * s + (c - a) * t + (a - b - c + d) * s * t; }
export const fbm = (x: number, y: number, o = 4): number => { let s = 0, a = 0.5, n = 0; for (let i = 0; i < o; ++i) { s += a * noise(x, y); n += a; a *= 0.5; const t = x * 1.7 + y * 1.1 + 11.3; y = y * 1.7 - x * 1.1 + 4.7; x = t; } return s / n; };
