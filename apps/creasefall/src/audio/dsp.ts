import type { Rng } from '../core/rng.ts';

export const RATE = 44100;
const TAU = Math.PI * 2;

export type Env = (t: number) => number;

/** Linear attack, exponential decay. */
export const hit = (attack: number, decay: number): Env => (t) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));
export const swell = (rise: number, hold: number, fall: number): Env => (t) => {
  if (t < rise) return Math.sin((t / rise) * Math.PI * 0.5);
  if (t < rise + hold) return 1;
  const k = (t - rise - hold) / fall;
  return k >= 1 ? 0 : Math.cos(k * Math.PI * 0.5);
};

/** A mono sound being drawn. Every method adds to what is there. */
export class Sketch {
  readonly data: Float32Array<ArrayBuffer>;
  readonly rng: Rng;

  constructor(seconds: number, rng: Rng) {
    this.data = new Float32Array(Math.ceil(seconds * RATE));
    this.rng = rng;
  }

  /** A sine that glides from f0 to f1 with time constant `glide`. */
  tone(at: number, f0: number, f1: number, glide: number, env: Env, gain: number, length = 1): this {
    const i0 = Math.floor(at * RATE), n = Math.min(this.data.length - i0, Math.floor(length * RATE));
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      phase += (TAU * (f1 + (f0 - f1) * Math.exp(-t / glide))) / RATE;
      this.data[i0 + i]! += Math.sin(phase) * env(t) * gain;
    }
    return this;
  }

  /** Struck metal or glass: partials with their own decay. */
  ring(at: number, partials: ReadonlyArray<readonly [hz: number, gain: number, decay: number]>, gain: number): this {
    for (const [f, g, d] of partials) this.tone(at, f, f, 1, hit(0.0008, d), g * gain, d * 7);
    return this;
  }

  /** Filtered noise. `f` is the centre or cutoff over time. */
  noise(at: number, length: number, kind: 'low' | 'high' | 'band', f: number | Env, q: number, env: Env, gain: number): this {
    const i0 = Math.floor(at * RATE), n = Math.min(this.data.length - i0, Math.floor(length * RATE));
    // A state-variable filter stays stable while its cutoff moves.
    let low = 0, band = 0;
    const damp = 1 / Math.max(0.5, q);
    const fixed = typeof f === 'number' ? f : null;
    let g = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      if (i % 16 === 0) g = Math.tan((Math.PI * Math.min(fixed ?? (f as Env)(t), RATE * 0.45)) / RATE);
      const x = this.rng.signed();
      const a = 1 / (1 + g * (g + damp));
      const hp = (x - (g + damp) * band - low) * a;
      const bp = g * hp + band; band = g * hp + bp;
      const lp = g * bp + low; low = g * bp + lp;
      this.data[i0 + i]! += (kind === 'low' ? lp : kind === 'high' ? hp : bp) * env(t) * gain;
    }
    return this;
  }

  /**
   * Paper: thousands of tiny creases popping. Random clicks, denser with `rate`, each ringing one of
   * a few short, stiff modes. This is what makes folds, steps and tears sound like sheets.
   */
  crackle(at: number, length: number, rate: number | Env, bright: number, env: Env, gain: number): this {
    const i0 = Math.floor(at * RATE), n = Math.min(this.data.length - i0, Math.floor(length * RATE));
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const r = typeof rate === 'number' ? rate : rate(t);
      if (this.rng.next() > r / RATE) continue;
      const f = (900 + this.rng.next() ** 1.6 * 6200) * bright, amp = this.rng.next() ** 2.4 * env(t) * gain, d = 0.0006 + this.rng.next() * 0.0024;
      const m = Math.min(n - i, Math.floor(d * 6 * RATE)), w = (TAU * f) / RATE, p = this.rng.next() * 6;
      for (let k = 0; k < m; k++) this.data[i0 + i + k]! += Math.sin(p + w * k) * amp * Math.exp(-k / (d * RATE));
    }
    return this;
  }

  /** A plucked string; `slack` lets the pitch sag like a rubber band. */
  pluck(at: number, hz: number, slack: number, bright: number, decay: number, gain: number, length = 1): this {
    const i0 = Math.floor(at * RATE), n = Math.min(this.data.length - i0, Math.floor(length * RATE));
    const size = Math.ceil(RATE / (hz * 0.4)) + 2;
    const line = new Float32Array(size);
    const period0 = RATE / hz;
    let last = 0;
    for (let i = 0; i < period0; i++) { last += (this.rng.signed() - last) * bright; line[i] = last; }
    let w = Math.ceil(period0) % size, lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const period = period0 * (1 + slack * (1 - Math.exp(-t / 0.09)));
      let r = w - period; while (r < 0) r += size;
      const j = Math.floor(r), k = r - j;
      const x = line[j % size]! * (1 - k) + line[(j + 1) % size]! * k;
      lp += (x - lp) * (0.35 + bright * 0.6);
      line[w] = lp * Math.exp(-period / (decay * RATE));
      w = (w + 1) % size;
      this.data[i0 + i]! += x * gain;
    }
    return this;
  }

  /** Soft clipping: glue and weight. */
  drive(k: number): this {
    const d = this.data, n = Math.tanh(k);
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i]! * k) / n;
    return this;
  }

  /** Scales to a peak, removes offset and fades the last milliseconds so nothing clicks. */
  finish(peak = 0.9): Float32Array<ArrayBuffer> {
    const d = this.data;
    let x1 = 0, y1 = 0, top = 1e-6;
    for (let i = 0; i < d.length; i++) {
      const x = d[i]!, y = x - x1 + 0.997 * y1;
      x1 = x; y1 = y; d[i] = y;
      top = Math.max(top, Math.abs(y));
    }
    const fade = Math.min(d.length, Math.floor(0.006 * RATE));
    for (let i = 0; i < d.length; i++) d[i] = (d[i]! / top) * peak * Math.min(1, (d.length - 1 - i) / fade);
    return d;
  }

  /** Folds the tail back over the head so the sound can repeat without a seam. */
  loop(overlap: number, peak: number): Float32Array<ArrayBuffer> {
    const d = this.data, m = Math.floor(overlap * RATE), n = d.length - m;
    const out = new Float32Array(n);
    let top = 1e-6;
    for (let i = 0; i < n; i++) {
      const k = i / m;
      out[i] = i < m ? d[i]! * Math.sin((k * Math.PI) / 2) + d[n + i]! * Math.cos((k * Math.PI) / 2) : d[i]!;
      top = Math.max(top, Math.abs(out[i]!));
    }
    for (let i = 0; i < n; i++) out[i] = (out[i]! / top) * peak;
    return out;
  }
}
