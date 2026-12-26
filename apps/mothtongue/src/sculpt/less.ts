// The same shape with fewer corners in it. Two corners that hardly make a difference to each other become one of them,
// the least first, until the next would move something by more than it is allowed to. Nothing is ever put anywhere there
// wasn't a corner already, so all that comes out is another list of triangles over the same points.

import type { Baked } from './jobs.ts';
import { BONE } from './rig.ts';
import { PRINT } from './sign.ts';

/** For each corner, the first one there is in the same place. Along an edge there is one for each side of it. */
function places(p: Float32Array): Int32Array {
  const n = p.length / 3;
  const size = 1 << (33 - Math.clz32(Math.max(2, n)));
  const table = new Int32Array(size).fill(-1);
  const key = new Int32Array(n * 3);
  const of = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (key[i * 3] = Math.round((p[i * 3] as number) * 4096));
    const y = (key[i * 3 + 1] = Math.round((p[i * 3 + 1] as number) * 4096));
    const z = (key[i * 3 + 2] = Math.round((p[i * 3 + 2] as number) * 4096));
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
    for (;;) {
      const j = table[h] as number;
      if (j < 0) {
        table[h] = i;
        of[i] = i;
        break;
      }
      if (key[j * 3] === x && key[j * 3 + 1] === y && key[j * 3 + 2] === z) {
        of[i] = j;
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  return of;
}

/** Whatever costs least, first. */
class Queue {
  private cost = new Float32Array(1 << 14);
  private who = new Int32Array(1 << 16);
  n = 0;
  readonly top = { cost: 0, a: 0, b: 0, at: 0, second: 0 };

  push(cost: number, a: number, b: number, at: number, second: number): void {
    if (this.n === this.cost.length) {
      const [c, w] = [new Float32Array(this.n * 2), new Int32Array(this.n * 8)];
      c.set(this.cost);
      w.set(this.who);
      this.cost = c;
      this.who = w;
    }
    const { cost: c, who: w } = this;
    let i = this.n++;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if ((c[up] as number) <= cost) break;
      c[i] = c[up] as number;
      for (let k = 0; k < 4; k++) w[i * 4 + k] = w[up * 4 + k] as number;
      i = up;
    }
    c[i] = cost;
    w[i * 4] = a;
    w[i * 4 + 1] = b;
    w[i * 4 + 2] = at;
    w[i * 4 + 3] = second;
  }

  get least(): number {
    return this.n > 0 ? (this.cost[0] as number) : Infinity;
  }

  pop(): void {
    const { cost: c, who: w, top } = this;
    top.cost = c[0] as number;
    top.a = w[0] as number;
    top.b = w[1] as number;
    top.at = w[2] as number;
    top.second = w[3] as number;
    const last = --this.n;
    if (last === 0) return;
    const cost = c[last] as number;
    let i = 0;
    for (;;) {
      let k = i * 2 + 1;
      if (k >= last) break;
      if (k + 1 < last && (c[k + 1] as number) < (c[k] as number)) k++;
      if ((c[k] as number) >= cost) break;
      c[i] = c[k] as number;
      for (let q = 0; q < 4; q++) w[i * 4 + q] = w[k * 4 + q] as number;
      i = k;
    }
    c[i] = cost;
    for (let q = 0; q < 4; q++) w[i * 4 + q] = w[last * 4 + q] as number;
  }
}

/** One list of triangles for each of `steps`: how far, in metres, anything is allowed to be from where it ought to be. */
export function less(b: Baked, steps: readonly number[]): Uint32Array[] {
  const { position: p, normal: m, color, surf, bake, skinIndex, skinWeight, index: was } = b;
  const n = p.length / 3;
  const place = places(p);
  // Everybody in the same place, one after another.
  const also = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const j = place[i] as number;
    if (j === i) continue;
    also[i] = also[j] as number;
    also[j] = i;
  }
  const faces = (was.length / 3) | 0;
  /** How tall the letters are, if that is what it is. */
  const letter = (f: number): number => {
    const g = bake.length > 0 ? (bake[(was[f * 3] as number) * 2 + 1] as number) / PRINT : 0;
    return g < 9 ? g : 0;
  };
  const at = new Int32Array(faces * 3);
  const live = new Uint8Array(faces);
  // Which triangles meet at each place.
  const head = new Int32Array(n).fill(-1);
  const next = new Int32Array(faces * 3).fill(-1);
  const Q = new Float64Array(n * 10);
  const W = new Float64Array(n);
  const plane = (i: number, nx: number, ny: number, nz: number, w: number): void => {
    const d = -(nx * (p[i * 3] as number) + ny * (p[i * 3 + 1] as number) + nz * (p[i * 3 + 2] as number));
    const o = i * 10;
    Q[o] = (Q[o] as number) + w * nx * nx;
    Q[o + 1] = (Q[o + 1] as number) + w * nx * ny;
    Q[o + 2] = (Q[o + 2] as number) + w * nx * nz;
    Q[o + 3] = (Q[o + 3] as number) + w * nx * d;
    Q[o + 4] = (Q[o + 4] as number) + w * ny * ny;
    Q[o + 5] = (Q[o + 5] as number) + w * ny * nz;
    Q[o + 6] = (Q[o + 6] as number) + w * ny * d;
    Q[o + 7] = (Q[o + 7] as number) + w * nz * nz;
    Q[o + 8] = (Q[o + 8] as number) + w * nz * d;
    Q[o + 9] = (Q[o + 9] as number) + w * d * d;
    W[i] = (W[i] as number) + w;
  };
  const N = new Float64Array(3);
  const wayOf = (a: number, c: number, e: number): number => {
    const [ax, ay, az] = [p[a * 3] as number, p[a * 3 + 1] as number, p[a * 3 + 2] as number];
    const [ux, uy, uz] = [(p[c * 3] as number) - ax, (p[c * 3 + 1] as number) - ay, (p[c * 3 + 2] as number) - az];
    const [vx, vy, vz] = [(p[e * 3] as number) - ax, (p[e * 3 + 1] as number) - ay, (p[e * 3 + 2] as number) - az];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    const l = Math.sqrt(x * x + y * y + z * z);
    N[0] = x;
    N[1] = y;
    N[2] = z;
    return l;
  };
  let left = 0;
  for (let f = 0; f < faces; f++) {
    const [a, c, e] = [place[was[f * 3] as number] as number, place[was[f * 3 + 1] as number] as number, place[was[f * 3 + 2] as number] as number];
    if (a === c || c === e || a === e || letter(f) > 0) continue;
    live[f] = 1;
    left++;
    at[f * 3] = a;
    at[f * 3 + 1] = c;
    at[f * 3 + 2] = e;
    for (let k = 0; k < 3; k++) {
      const i = at[f * 3 + k] as number;
      next[f * 3 + k] = head[i] as number;
      head[i] = f * 3 + k;
    }
    const l = wayOf(a, c, e);
    if (l < 1e-12) continue;
    const [x, y, z] = [(N[0] as number) / l, (N[1] as number) / l, (N[2] as number) / l];
    for (const i of [a, c, e]) plane(i, x, y, z, l / 2);
  }
  // Where it comes to an end, the end stays where it is. (What is on the back of a piece of cloth isn't what is next to it.)
  const has = (g: number, i: number): boolean => at[g * 3] === i || at[g * 3 + 1] === i || at[g * 3 + 2] === i;
  /** Whether what is on one side of an edge is something else than what is on the other. */
  const painted = color.length > 0;
  const differs = (i: number, j: number): boolean => {
    if (!painted || i === j) return false;
    if (Math.floor(surf[i * 4] as number) !== Math.floor(surf[j * 4] as number)) return true;
    let d = 0;
    for (let k = 0; k < 3; k++) d += Math.abs((color[i * 3 + k] as number) - (color[j * 3 + k] as number));
    return d > 0.05;
  };
  const cornerOf = (g: number, i: number): number => was[g * 3 + (at[g * 3] === i ? 0 : at[g * 3 + 1] === i ? 1 : 2)] as number;
  for (let f = 0; f < faces; f++) {
    if (!live[f]) continue;
    for (let k = 0; k < 3; k++) {
      const a = at[f * 3 + k] as number;
      const c = at[f * 3 + ((k + 1) % 3)] as number;
      const other = at[f * 3 + ((k + 2) % 3)] as number;
      let shared = false;
      for (let q = head[a] as number; q >= 0 && !shared; q = next[q] as number) {
        const g = (q / 3) | 0;
        if (g === f || !has(g, c) || has(g, other)) continue;
        // And where one cloth stops and another starts, it goes on stopping there.
        if (differs(was[f * 3 + k] as number, cornerOf(g, a)) && differs(was[f * 3 + ((k + 1) % 3)] as number, cornerOf(g, c))) break;
        shared = true;
      }
      if (shared) continue;
      const l = wayOf(a, c, at[f * 3 + ((k + 2) % 3)] as number);
      if (l < 1e-12) continue;
      const [x, y, z] = [(N[0] as number) / l, (N[1] as number) / l, (N[2] as number) / l];
      const [ex, ey, ez] = [(p[c * 3] as number) - (p[a * 3] as number), (p[c * 3 + 1] as number) - (p[a * 3 + 1] as number), (p[c * 3 + 2] as number) - (p[a * 3 + 2] as number)];
      const len = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
      const [bx, by, bz] = [(ey * z - ez * y) / len, (ez * x - ex * z) / len, (ex * y - ey * x) / len];
      for (const i of [a, c]) plane(i, bx, by, bz, len * len * 1.5);
    }
  }
  const boned = skinWeight.length > 0;
  const EYES: readonly number[] = [BONE.eyeL, BONE.eyeR];
  /** How unlike each other two corners are in everything but where they are. */
  const unlike = (a: number, c: number): number => {
    let d = 0;
    // An eye is a very small thing with a great deal in it, and it is what anybody looks at.
    if (boned && EYES.includes(skinIndex[a * 4] as number)) d += 1.5;
    if (painted) {
      for (let k = 0; k < 3; k++) d += ((color[a * 3 + k] as number) - (color[c * 3 + k] as number)) ** 2 * 1.6;
      d += ((bake[a * 2] as number) - (bake[c * 2] as number)) ** 2 * 0.35;
      if (Math.floor(surf[a * 4] as number) !== Math.floor(surf[c * 4] as number)) d += 0.6;
    }
    if (boned) {
      // Two corners that don't go the same way can't be one.
      let w = 0;
      for (let k = 0; k < 4; k++) {
        const bone = skinIndex[a * 4 + k] as number;
        const much = skinWeight[a * 4 + k] as number;
        if (much === 0) continue;
        let his = 0;
        for (let q = 0; q < 4; q++) if (skinIndex[c * 4 + q] === bone) his += skinWeight[c * 4 + q] as number;
        w += Math.max(0, much - his);
      }
      d += w * w * 1.2;
    }
    return d;
  };
  const cost = (a: number, c: number): number => {
    const [x, y, z] = [p[c * 3] as number, p[c * 3 + 1] as number, p[c * 3 + 2] as number];
    let e = 0;
    for (let o = a * 10, i = 0; i < 2; o = c * 10, i++)
      e +=
        (Q[o] as number) * x * x + (Q[o + 4] as number) * y * y + (Q[o + 7] as number) * z * z + (Q[o + 9] as number) +
        2 * ((Q[o + 1] as number) * x * y + (Q[o + 2] as number) * x * z + (Q[o + 5] as number) * y * z + (Q[o + 3] as number) * x + (Q[o + 6] as number) * y + (Q[o + 8] as number) * z);
    const far = (x - (p[a * 3] as number)) ** 2 + (y - (p[a * 3 + 1] as number)) ** 2 + (z - (p[a * 3 + 2] as number)) ** 2;
    return Math.max(0, e) / ((W[a] as number) + (W[c] as number) || 1) + unlike(a, c) * far;
  };
  const turns = new Int32Array(n);
  const gone = new Uint8Array(n);
  const queue = new Queue();
  const offer = (a: number, c: number): void => {
    const [there, back] = [cost(a, c), cost(c, a)];
    if (there <= back) queue.push(there, a, c, (turns[a] as number) + (turns[c] as number), 0);
    else queue.push(back, c, a, (turns[a] as number) + (turns[c] as number), 0);
  };
  const met = new Int32Array(n).fill(-1);
  /** Everybody next to somebody, once each. */
  const round = (a: number, mark: number, each: (i: number) => void): void => {
    for (let q = head[a] as number; q >= 0; q = next[q] as number) {
      const f = (q / 3) | 0;
      if (!live[f]) continue;
      for (let k = 0; k < 3; k++) {
        const i = at[f * 3 + k] as number;
        if (i === a || met[i] === mark) continue;
        met[i] = mark;
        each(i);
      }
    }
  };
  for (let a = 0; a < n; a++) if (head[a] !== -1) round(a, a, (i) => i > a && offer(a, i));
  let mark = n;
  const most = (steps.at(-1) as number) ** 2;
  /** Would any of the triangles that stay be turned over? */
  const spoils = (a: number, c: number): boolean => {
    for (let q = head[a] as number; q >= 0; q = next[q] as number) {
      const f = (q / 3) | 0;
      if (!live[f]) continue;
      const [i, j, k] = [at[f * 3] as number, at[f * 3 + 1] as number, at[f * 3 + 2] as number];
      if (i === c || j === c || k === c) continue;
      const l = wayOf(i, j, k);
      if (l < 1e-11) continue;
      const [x, y, z] = [N[0] as number, N[1] as number, N[2] as number];
      const h = wayOf(i === a ? c : i, j === a ? c : j, k === a ? c : k);
      if (x * (N[0] as number) + y * (N[1] as number) + z * (N[2] as number) < 0.3 * l * h || h < l * 1e-3) return true;
    }
    return false;
  };
  const best = (v: number, t: number): number => {
    if (also[t] === -1 || v === t) return t;
    let got = t;
    let top = -9;
    for (let q = t; q >= 0; q = also[q] as number) {
      let s = (m[v * 3] as number) * (m[q * 3] as number) + (m[v * 3 + 1] as number) * (m[q * 3 + 1] as number) + (m[v * 3 + 2] as number) * (m[q * 3 + 2] as number);
      if (painted) {
        if (Math.floor(surf[v * 4] as number) === Math.floor(surf[q * 4] as number)) s += 0.6;
        s -= Math.abs((color[v * 3] as number) - (color[q * 3] as number)) + Math.abs((color[v * 3 + 2] as number) - (color[q * 3 + 2] as number));
      }
      if (s > top) [top, got] = [s, q];
    }
    return got;
  };
  // Writing is there to be read. As long as it is big enough for that it is left as it is, and after that it isn't there.
  const read = (step: number): number[] => Array.from({ length: faces }, (_, f) => f).filter((f) => letter(f) > step * 4);
  const list = (step: number): Uint32Array => {
    const words = read(step);
    const out = new Uint32Array((left + words.length) * 3);
    let o = 0;
    for (let f = 0; f < faces; f++) if (live[f]) for (let k = 0; k < 3; k++) out[o++] = best(was[f * 3 + k] as number, at[f * 3 + k] as number);
    for (const f of words) for (let k = 0; k < 3; k++) out[o++] = was[f * 3 + k] as number;
    return out;
  };
  const out: Uint32Array[] = [];
  while (out.length < steps.length) {
    const step = steps[out.length] as number;
    if (!(queue.least <= step ** 2)) {
      const last = out.at(-1);
      // Hardly any different from the one before: the one before will do.
      out.push(last && left * 3 > last.length * 0.9 ? last : list(step));
      continue;
    }
    queue.pop();
    const { a, b: c, at: when, second } = queue.top;
    if (gone[a] || gone[c] || when !== (turns[a] as number) + (turns[c] as number)) continue;
    if (spoils(a, c)) {
      if (!second) {
        const back = cost(c, a);
        if (back <= most) queue.push(back, c, a, when, 1);
      }
      continue;
    }
    gone[a] = 1;
    // Everything that met at the one meets at the other.
    let tail = -1;
    for (let q = head[a] as number; q >= 0; ) {
      const on = next[q] as number;
      const f = (q / 3) | 0;
      if (!live[f]) {
        q = on;
        continue;
      }
      if (at[f * 3] === c || at[f * 3 + 1] === c || at[f * 3 + 2] === c) {
        live[f] = 0;
        left--;
      } else {
        at[q] = c;
        next[q] = head[c] as number;
        head[c] = q;
      }
      q = on;
    }
    // And whoever has gone is forgotten by everybody who knew them.
    for (let q = head[c] as number; q >= 0; q = next[q] as number) {
      if (live[(q / 3) | 0]) tail = q;
      else if (tail < 0) head[c] = next[q] as number;
      else next[tail] = next[q] as number;
    }
    for (let k = 0; k < 10; k++) Q[c * 10 + k] = (Q[c * 10 + k] as number) + (Q[a * 10 + k] as number);
    W[c] = (W[c] as number) + (W[a] as number);
    turns[c] = (turns[c] as number) + 1;
    round(c, mark++, (i) => {
      if (!gone[i]) offer(c, i);
    });
  }
  return out;
}
