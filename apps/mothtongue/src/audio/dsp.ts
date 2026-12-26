// The tools everything you hear is made with: noise, filters, things that ring, and strings.
// Plain arithmetic on arrays, so that a sound can be made in a worker, or measured without a speaker.

export const RATE = 32000;

export type Rand = () => number;

/** A repeatable stream of numbers from 0 to 1. */
export function dice(seed: number): Rand {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const between = (r: Rand, a: number, b: number): number => a + (b - a) * r();
export const silence = (seconds: number): Float32Array => new Float32Array(Math.max(1, Math.round(seconds * RATE)));
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const ease = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** One filter with three ends. It can be turned while it is running. */
export class Filter {
  private a = 0;
  private b = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  low = 0;
  band = 0;
  high = 0;

  constructor(freq = 1000, q = 0.707) {
    this.tune(freq, q);
  }

  tune(freq: number, q: number): this {
    const g = Math.tan((Math.PI * Math.min(freq, RATE * 0.46)) / RATE);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }

  run(x: number): this {
    const v3 = x - this.b;
    const v1 = this.a1 * this.a + this.a2 * v3;
    const v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    this.band = v1 * this.k;
    this.high = x - this.band - v2;
    return this;
  }
}

/** Something that rings: how high, how loud, and how many seconds until it can't be heard. */
export type Mode = readonly [freq: number, gain: number, t60: number];

/** Strikes something at `at` seconds. */
export function ring(out: Float32Array, at: number, modes: readonly Mode[], gain = 1, r: Rand = Math.random): void {
  const from = Math.round(at * RATE);
  for (const [f, g, t60] of modes) {
    if (f >= RATE * 0.47) continue;
    const w = (2 * Math.PI * f) / RATE;
    const d = Math.exp(-6.91 / (t60 * RATE));
    const c = 2 * d * Math.cos(w);
    const dd = d * d;
    const p = r() * 0.6;
    let y1 = Math.sin(p - w) / d;
    let y2 = Math.sin(p - 2 * w) / dd;
    const n = Math.min(out.length, from + Math.ceil(t60 * RATE * 1.05));
    const a = g * gain;
    for (let i = Math.max(0, from); i < n; i++) {
      const y = c * y1 - dd * y2;
      y2 = y1;
      y1 = y;
      const on = Math.min(1, (i - from) / 14);
      out[i] = (out[i] as number) + y * a * on;
    }
  }
}

/** A thump: a note that falls as it dies. */
export function thud(out: Float32Array, at: number, from: number, to: number, long: number, gain: number, drop = 0.045): void {
  const s = Math.round(at * RATE);
  const n = Math.min(out.length, s + Math.round(long * 1.6 * RATE));
  let p = 0;
  for (let i = s; i < n; i++) {
    const t = (i - s) / RATE;
    p += (2 * Math.PI * (to + (from - to) * Math.exp(-t / drop))) / RATE;
    out[i] = (out[i] as number) + Math.sin(p) * gain * Math.exp((-6.91 * t) / long) * Math.min(1, t * 700);
  }
}

export interface Breath {
  at: number;
  long: number;
  gain: number;
  /** Where its middle is, from beginning to end. */
  freq: number | ((t: number) => number);
  q?: number;
  kind?: 'low' | 'band' | 'high';
  /** Its loudness from 0 to 1 as it goes by. A sharp start and a long tail unless told otherwise. */
  shape?: (t: number) => number;
}

/** Air, cloth, straw: noise through a hole. */
export function breath(out: Float32Array, r: Rand, o: Breath): void {
  const s = Math.round(o.at * RATE);
  const n = Math.round(o.long * RATE);
  const f = new Filter();
  const q = o.q ?? 0.8;
  const shape = o.shape ?? ((t: number): number => Math.min(1, t * 40) * Math.exp(-5 * t));
  const kind = o.kind ?? 'band';
  if (typeof o.freq === 'number') f.tune(o.freq, q);
  let g = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    if (typeof o.freq !== 'number' && i % 32 === 0) f.tune(o.freq(t), q);
    if (i % 16 === 0) g = shape(t) * o.gain;
    f.run(r() * 2 - 1);
    const at = s + i;
    if (at >= 0 && at < out.length) out[at] = (out[at] as number) + f[kind] * g;
  }
}

/** A plucked string: a burst of noise going round and round, losing its edge each time. */
export function pluck(out: Float32Array, at: number, freq: number, r: Rand, o: { gain?: number; long?: number; bright?: number; where?: number } = {}): void {
  const n = RATE / freq;
  const bright = o.bright ?? 0.5;
  const long = o.long ?? 2;
  // Averaging two neighbours holds things up by half a sample; the rest is made up with a fraction.
  const whole = Math.floor(n - 0.5);
  const part = n - 0.5 - whole;
  const ap = (1 - part) / (1 + part);
  const line = new Float32Array(whole);
  const lp = new Filter(700 + 7000 * bright, 0.6);
  let mean = 0;
  for (let i = 0; i < whole; i++) {
    line[i] = lp.run(r() * 2 - 1).low;
    mean += line[i] as number;
  }
  for (let i = 0; i < whole; i++) line[i] = (line[i] as number) - mean / whole;
  // Plucked nearer one end, some of the harmonics never get started.
  const off = Math.max(1, Math.round(whole * (o.where ?? 0.17)));
  const first = line.slice();
  for (let i = 0; i < whole; i++) line[i] = ((first[i] as number) - (first[(i + off) % whole] as number)) * 0.7;
  const loss = Math.exp(-6.91 / (long * freq));
  const s = Math.round(at * RATE);
  const end = Math.min(out.length, s + Math.round(long * 1.1 * RATE));
  let k = 0;
  let last = 0;
  let apx = 0;
  let apy = 0;
  const gain = o.gain ?? 1;
  const damp = 0.5 - 0.32 * bright;
  for (let i = s; i < end; i++) {
    const x = line[k] as number;
    const y = (x * (1 - damp) + last * damp) * loss;
    last = x;
    apy = ap * y + apx - ap * apy;
    apx = y;
    line[k] = apy;
    k = (k + 1) % whole;
    if (i >= 0) out[i] = (out[i] as number) + x * gain * Math.min(1, (end - i) / 400);
  }
}

/** Runs the whole thing through a box with these resonances. */
export function body(x: Float32Array, peaks: readonly (readonly [freq: number, q: number, gain: number])[], dry = 1): void {
  const f = peaks.map(([freq, q, g]) => ({ f: new Filter(freq, q), g }));
  for (let i = 0; i < x.length; i++) {
    const v = x[i] as number;
    let y = v * dry;
    for (const p of f) y += p.f.run(v).band * p.g;
    x[i] = y;
  }
}

export function filter(x: Float32Array, kind: 'low' | 'band' | 'high', freq: number, q = 0.707): void {
  const f = new Filter(freq, q);
  for (let i = 0; i < x.length; i++) x[i] = f.run(x[i] as number)[kind];
}

/** Pushes it into the tape. */
export function push(x: Float32Array, drive: number): void {
  const k = 1 / Math.tanh(drive);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh((x[i] as number) * drive) * k;
}

export function mix(out: Float32Array, x: Float32Array, at = 0, gain = 1): void {
  const s = Math.round(at * RATE);
  const n = Math.min(x.length, out.length - s);
  for (let i = Math.max(0, -s); i < n; i++) out[s + i] = (out[s + i] as number) + (x[i] as number) * gain;
}

export const loudest = (x: Float32Array): number => {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] as number));
  return m;
};

/** Brings the loudest moment to `peak`, takes out anything that doesn't move, and lets the end down gently. */
export function finish(x: Float32Array, peak = 0.9, tail = 0.02): Float32Array {
  const dc = new Filter(24, 0.7);
  for (let i = 0; i < x.length; i++) x[i] = dc.run(x[i] as number).high;
  const k = peak / Math.max(1e-6, loudest(x));
  const n = Math.min(x.length, Math.round(tail * RATE));
  for (let i = 0; i < x.length; i++) x[i] = (x[i] as number) * k * (n > 0 ? Math.min(1, (x.length - 1 - i) / n) : 1);
  return x;
}

/** Makes the end run into the beginning, so that it can go round for ever. */
export function loop(x: Float32Array, cross: number): Float32Array {
  const c = Math.round(cross * RATE);
  const n = x.length - c;
  const out = x.slice(0, n);
  for (let i = 0; i < c; i++) {
    const t = i / c;
    out[i] = (x[i] as number) * Math.sin((t * Math.PI) / 2) + (x[n + i] as number) * Math.cos((t * Math.PI) / 2);
  }
  return out;
}

/** A sound that nobody has asked to hear yet, in half the room. There are seventy megabytes of them unfolded. */
export interface Folded {
  x: Int16Array;
  /** How loud the loudest of it is. */
  peak: number;
}
export function folded(from: Float32Array): Folded {
  let peak = 1e-6;
  for (const v of from) peak = Math.max(peak, Math.abs(v));
  const x = new Int16Array(from.length);
  for (let i = 0; i < x.length; i++) x[i] = Math.round(((from[i] as number) / peak) * 32767);
  return { x, peak };
}
