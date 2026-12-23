// What only the player can see: a knot of gold cord wherever a lie is possible, and gold thread wound round the
// real thing that would be mistaken for part of her. Nothing here is a label. It is the thing itself, sewn.

import type { P3 } from '../sculpt/shape.ts';
import { through } from '../sculpt/sweep.ts';
import { SCYTHES, THORN_BEAMS, scytheLines } from '../sculpt/things.ts';
import { hash } from './noise.ts';
import { tint } from './palette.ts';
import { Pattern } from './stitch.ts';

const red = tint('madderBright', 1.05);
const UP: P3 = [0, 1, 0];

const gilt = (seed: number, by = 1.2): readonly [number, number, number] => tint('gold', by * (0.86 + 0.28 * hash(seed)));

/** A knot in gold cord, couched down on the ground, one unit in radius. It lies flat, facing up. */
export function groundKnot(): Pattern {
  const o = new Pattern();
  // Twice round and five times across: a line that ends where it began.
  const at = (t: number): P3 => {
    const r = 0.8 + 0.18 * Math.cos(t * 5);
    return [Math.sin(t * 2) * r, 0.026 + 0.018 * Math.sin(t * 5), Math.cos(t * 2) * r];
  };
  const n = 132;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const a = at(t);
    const b = at(t + (Math.PI * 2) / n);
    const d: P3 = [(b[0] - a[0]) * 1.5, (b[1] - a[1]) * 1.5, (b[2] - a[2]) * 1.5];
    o.stitch(a, d, UP, 0.058, gilt(i), 0.62, (i / n) * 0.92, { a: 0 });
    if (i % 4 === 0) {
      // Held down every hand's breadth with a stitch of red.
      const l = Math.hypot(d[0], d[2]) || 1;
      o.stitch([a[0], a[1] + 0.014, a[2]], [(-d[2] / l) * 0.095, 0, (d[0] / l) * 0.095], UP, 0.02, red, 0.4, (i / n) * 0.92 + 0.02, { a: 0 });
    }
  }
  return o;
}

const GLOW = 0.5;

/** Thread wound round and round something long and thin, from one end of it to the other. */
function wind(o: Pattern, line: (u: number) => P3, radius: (u: number) => number, turns: number, w: number, from: number, to: number): void {
  const per = 5;
  const n = Math.round(turns * per);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const c = line(u);
    const e = line(Math.min(1, u + 0.01));
    const f = line(Math.max(0, u - 0.01));
    const l = Math.hypot(e[0] - f[0], e[1] - f[1], e[2] - f[2]) || 1;
    const t: P3 = [(e[0] - f[0]) / l, (e[1] - f[1]) / l, (e[2] - f[2]) / l];
    // Any two ways across it will do, as long as they don't change suddenly.
    const k: P3 = Math.abs(t[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0];
    let x: P3 = [t[1] * k[2] - t[2] * k[1], t[2] * k[0] - t[0] * k[2], t[0] * k[1] - t[1] * k[0]];
    const xl = Math.hypot(...x) || 1;
    x = [x[0] / xl, x[1] / xl, x[2] / xl];
    const y: P3 = [t[1] * x[2] - t[2] * x[1], t[2] * x[0] - t[0] * x[2], t[0] * x[1] - t[1] * x[0]];
    const a = (i / per) * Math.PI * 2;
    const r = radius(u) + w * 0.4;
    const out: P3 = [x[0] * Math.cos(a) + y[0] * Math.sin(a), x[1] * Math.cos(a) + y[1] * Math.sin(a), x[2] * Math.cos(a) + y[2] * Math.sin(a)];
    const go: P3 = [-x[0] * Math.sin(a) + y[0] * Math.cos(a), -x[1] * Math.sin(a) + y[1] * Math.cos(a), -x[2] * Math.sin(a) + y[2] * Math.cos(a)];
    const long = ((r * Math.PI * 2) / per) * 1.12;
    o.stitch([c[0] + out[0] * r * 0.9, c[1] + out[1] * r * 0.9, c[2] + out[2] * r * 0.9], [go[0] * long + t[0] * w * 0.5, go[1] * long + t[1] * w * 0.5, go[2] * long + t[2] * w * 0.5], out, w, gilt(i + turns), GLOW, from + (to - from) * u, { a: 0 });
  }
}

/** Running stitch: over, under, over. */
function run(o: Pattern, line: (u: number) => P3, n: number, w: number, up: P3 | ((u: number) => P3), from: number, to: number, share = 0.62): void {
  for (let i = 0; i < n; i++) {
    const a = line(i / n);
    const b = line((i + share) / n);
    const u = (i + share / 2) / n;
    o.stitch([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [b[0] - a[0], b[1] - a[1], b[2] - a[2]], typeof up === 'function' ? up(u) : up, w, gilt(i * 3 + n), GLOW, from + (to - from) * u, { a: 0 });
  }
}

const hoopOf = (r: number, y: number, x = 0, z = 0, wave = 0): ((u: number) => P3) => (u) => {
  const a = u * Math.PI * 2;
  const k = r * (1 + wave * Math.sin(a * 9));
  return [x + Math.sin(a) * k, y, z + Math.cos(a) * k];
};

/** Gold thread round one of the things in the field, where it stands: the origin is its foot. */
export function wound(prop: string): Pattern {
  const o = new Pattern();
  if (prop === 'bonfire') {
    // Round the stones, twice.
    run(o, hoopOf(1.62, 0.05, 0, 0, 0.02), 34, 0.05, UP, 0, 0.6);
    run(o, hoopOf(1.78, 0.05, 0, 0, 0.02), 38, 0.04, UP, 0.3, 0.95, 0.4);
  } else if (prop === 'thorn') {
    wind(o, through([[0.03, 1.25, 0], [0.04, 1.6, -0.02], [0, 1.98, 0]]), (u) => 0.27 - 0.03 * u, 5, 0.045, 0, 0.25);
    THORN_BEAMS.forEach((b, i) => wind(o, through(b), (u) => 0.128 - 0.1 * u, 21, 0.034, 0.15 + 0.03 * i, 0.98));
  } else if (prop === 'scythes') {
    for (let i = 0; i < SCYTHES; i++) {
      const { pole, rib, m } = scytheLines(i);
      wind(o, (u) => pole(0.5 + 0.46 * u), () => 0.024, 9, 0.022, 0.1, 0.5);
      // And along the back of the blade.
      run(o, (u) => rib(0.04 + 0.92 * u), 9, 0.034, [0, 0.75, m * 0.66], 0.5, 0.98, 0.7);
    }
  } else if (prop === 'crows') {
    for (const s of [-1, 1]) wind(o, through([[s * 0.2, 1.57, 0], [s * 0.5, 1.56, 0], [s * 0.9, 1.555, 0.01]]), () => 0.125, 9, 0.032, 0.3, 0.98);
    wind(o, through([[0, 1.62, 0], [0, 1.72, 0], [0, 1.8, 0.01]]), () => 0.13, 3, 0.03, 0.2, 0.5);
    run(o, hoopOf(0.34, 0.72, 0, 0.02), 14, 0.036, (u) => [Math.sin(u * 6.283), 0, Math.cos(u * 6.283)], 0, 0.4);
  } else if (prop === 'lantern') {
    run(o, hoopOf(0.42, 0.05), 14, 0.04, UP, 0, 0.5);
    for (const y of [0.1, 0.42]) wind(o, (u) => hoopOf(0.17, y)(u), () => 0.02, 14, 0.018, 0.4, 0.95);
  } else if (prop === 'brazier') {
    run(o, hoopOf(0.62, 0.05), 18, 0.04, UP, 0, 0.6);
    wind(o, hoopOf(0.4, 0.98), () => 0.03, 20, 0.022, 0.3, 0.95);
  } else if (prop === 'moon') {
    // Round the moon, as wide as the sky is far: one unit is the middle of it to its edge, and it faces +z.
    const face: P3 = [0, 0, 1];
    const n = 44;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const [x, y] = [Math.sin(a), Math.cos(a)];
      const long = i % 2 ? 0.34 : 0.62;
      o.stitch([x * (1.42 + long / 2), y * (1.42 + long / 2), 0], [x * long, y * long, 0], face, 0.07, gilt(i, 1.35), 0.75, 0.5 + 0.45 * (i / n), { a: 0 });
      const b = ((i + 0.5) / n) * Math.PI * 2;
      o.stitch([Math.sin(b) * 1.32, Math.cos(b) * 1.32, 0], [Math.cos(b) * 0.2, -Math.sin(b) * 0.2, 0], face, 0.075, gilt(i + 60, 1.35), 0.75, 0.5 * (i / n), { a: 0 });
    }
  }
  return o;
}
