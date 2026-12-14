// Tiny pure helpers shared by every audio module.

export const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (lo = 0, hi = 1) => lo + Math.random() * (hi - lo);
/** x scaled by a random factor in [1 - amt, 1 + amt]. */
export const vary = (x, amt) => x * (1 + (Math.random() * 2 - 1) * amt);
export const pick = (list) => list[(Math.random() * list.length) | 0];
export const chance = (p) => Math.random() < p;
export const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
export const semis = (s) => 2 ** (s / 12);
export const cents = (c) => 2 ** (c / 1200);
export const db = (d) => 10 ** (d / 20);
export const fin = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** Exponential smoothing factor for a time constant, frame-rate independent. */
export const smooth = (dt, tau) => 1 - Math.exp(-Math.max(0, dt) / Math.max(1e-4, tau));
