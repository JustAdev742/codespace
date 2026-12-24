// The mouth of the forge, drawn once, in the dark: a stone arch with a heap of charcoal in the bottom of it. It comes
// in two halves, what can be seen of it when it has nearly gone out, and what the fire adds; so that it can breathe
// without anybody having to draw it again.

import { noise3, tile2 } from '../sim/noise.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';

/** How wide a picture of it is, for its height. From -1 at the bottom of it to 1 at the top. */
export const SPREAD = 1.5;
/** The arch: how wide, how high it is before it starts to come round, and where the hearth is. */
const WIDE = 0.6;
const SPRING = 0.04;
export const SILL = -0.44;
const DEEP = 0.072;
/** How far off there is any light to see by. */
const FAR = 1.42;

const hash = (a: number, b: number): number => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A square of noise to look things up in, because there is a great deal of wall. */
const SIDE = 256;
function speckle(): (x: number, y: number) => number {
  const t = new Float32Array(SIDE * SIDE);
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) t[j * SIDE + i] = tile2(i / 8, j / 8, SIDE / 8, 5);
  const at = (i: number, j: number): number => t[(j & (SIDE - 1)) * SIDE + (i & (SIDE - 1))] as number;
  return (x, y) => {
    const [u, v] = [x * 8 + 1024, y * 8 + 1024];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [p, q] = [u - i, v - j];
    return (at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q;
  };
}

/** How proud of the wall something is, that far across it and that far up it, both from -1 to 1. River stone: there isn't a corner on it. */
const pillow = (a: number, b: number): number => {
  const q = a * a * Math.abs(a) + b * b * Math.abs(b);
  return q >= 1 ? 0 : (1 - q) ** 0.42;
};
/** Whichever stone that is, in rows of them, no two the same. */
function course(x: number, y: number, tall: number, long: number, from: number): [proud: number, id: number] {
  const v = y / tall + from;
  const row = Math.floor(v);
  const w = long * (0.75 + 0.55 * hash(row, 3));
  const u = x / w + hash(row, 7) * 5;
  const at = Math.floor(u);
  const cut = (n: number): number => n + 0.42 * hash(n, row) - 0.21;
  const n = u < cut(at) ? at - 1 : u > cut(at + 1) ? at + 1 : at;
  const [a, b] = [cut(n), cut(n + 1)];
  // A finger's width of nothing between it and the next one.
  const gap = 0.07 * tall;
  const across = (2 * u - a - b) / (b - a - gap / w);
  return [pillow(across, (2 * (v - row) - 1) / 0.93), n * 31 + row * 7];
}

/** What something that hot looks like, however it is lit. */
function ember(h: number): [number, number, number] {
  const k = clamp(h, 0, 1);
  return [1.12 * smooth(k / 0.62), 0.6 * smooth((k - 0.22) / 0.78) + 0.03 * k, 0.24 * smooth((k - 0.55) / 0.5)];
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d') as CanvasRenderingContext2D];
}

/** Both halves of it, `H` high. */
export function forge(H: number): { cold: HTMLCanvasElement; hot: HTMLCanvasElement } {
  const W = Math.round(H * SPREAD);
  const half = H / 2;
  const n = W * H;
  const high = new Float32Array(n);
  /** 0 the wall, 1 the thickness of it, 2 the back of the hearth, 3 charcoal, 4 the stone it is all sitting on. */
  const kind = new Uint8Array(n);
  const own = new Float32Array(n);
  const grain = speckle();

  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const at = j * W + i;
      const [x, y] = [(i + 0.5 - W / 2) / half, -(j + 0.5 - half) / half];
      // It doesn't light as far as that.
      if (x * x + ((y - SILL) * 0.92) ** 2 > FAR * FAR) {
        kind[at] = 9;
        continue;
      }
      const wob = 0.016 * grain(x * 4, y * 4);
      const r = (y > SPRING ? Math.sqrt(x * x + (y - SPRING) * (y - SPRING)) : Math.abs(x)) + wob;
      const [wx, wy] = [x + 0.03 * grain(x * 2.1, y * 2.1), y + 0.028 * grain(x * 1.7 + 9, y * 2.3)];
      let e = 0;
      let id = 0;
      if (y < SILL && y > SILL - 0.1) {
        kind[at] = 4;
        [e, id] = course(x + 0.13, y - SILL + 0.1, 0.1, 0.8, 40);
      } else if (y > SILL && r < WIDE - DEEP) {
        kind[at] = 2;
        [e, id] = course(wx, wy, 0.115, 0.21, 80);
      } else {
        const ring = y > SILL && r < WIDE + 0.2;
        kind[at] = ring && r < WIDE ? 1 : 0;
        if (ring) {
          // Eleven of them round the top, and then one on another down both sides.
          const v = (y > SPRING ? (Math.atan2(y - SPRING, Math.abs(x)) / (Math.PI / 2)) * 5.5 : (y - SPRING) / 0.16) + 0.1 * grain(x * 3, y * 3 + 5);
          const k = Math.floor(v);
          id = k * 13 + (x > 0 ? 200 : 0);
          const long = 0.2 + 0.05 * hash(id, 4) - 0.02;
          e = pillow((2 * (v - k) - 1) / 0.93, kind[at] === 1 ? 0.3 : (2 * (r - WIDE + 0.004)) / long - 1);
        } else [e, id] = course(wx, wy, 0.175, 0.31, 10);
      }
      own[at] = hash(id, 11);
      const rough = 0.6 * grain(x * 10, y * 10) + 0.4 * grain(x * 24, y * 24);
      high[at] = (0.066 + 0.016 * (own[at] as number)) * e + 0.0085 * rough * smooth(e * 3);
    }

  // The heap. The ones at the back are the highest up, and the ones at the front have rolled there.
  const zed = new Float32Array(n).fill(-9);
  const [fx, fy] = [new Float32Array(n), new Float32Array(n)];
  const COUNT = 124;
  const top = (x: number): number => 0.36 * Math.max(0, 1 - (x / 0.54) ** 2) ** 0.8;
  for (let c = 0; c < COUNT; c++) {
    const t = c / (COUNT - 1);
    const cx = (hash(c, 1) * 2 - 1) * lerp(0.4, 0.52, t);
    const r = lerp(0.04, 0.084, hash(c, 2) ** 1.4) * lerp(0.92, 1.1, t);
    const cy = SILL + r * 0.55 + Math.max(0, top(cx) - r) * (1 - t) * lerp(0.72, 1, hash(c, 3));
    const cz = -0.4 + 0.42 * t;
    const face = Array.from({ length: 13 }, (_, k) => {
      const a = hash(c, k + 20) * Math.PI * 2;
      const b = 0.12 + 0.88 * hash(c, k + 50) ** 0.6;
      const s = Math.sqrt(1 - b * b);
      return [Math.cos(a) * s, Math.sin(a) * s, b, r * lerp(0.76, 1, hash(c, k + 80))] as const;
    });
    const [i0, i1] = [Math.max(0, Math.floor((cx - r * 1.25) * half + W / 2)), Math.min(W - 1, Math.ceil((cx + r * 1.25) * half + W / 2))];
    const [j0, j1] = [Math.max(0, Math.floor(half - (cy + r * 1.25) * half)), Math.min(H - 1, Math.ceil(half - (cy - r * 1.25) * half))];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const [dx, dy] = [(i + 0.5 - W / 2) / half - cx, -(j + 0.5 - half) / half - cy];
        if (cy + dy < SILL - 0.012) continue;
        let z = 9;
        let f = face[0]!;
        for (const q of face) {
          const d = (q[3] - q[0] * dx - q[1] * dy) / q[2];
          if (d < z) [z, f] = [d, q];
        }
        const at = j * W + i;
        if (z < -0.35 * r || cz + z <= (zed[at] as number)) continue;
        zed[at] = cz + z;
        fx[at] = f[0];
        fy[at] = f[1];
        kind[at] = 3;
        own[at] = hash(c, 5);
      }
  }
  // How far down between the others each bit of it is.
  const soft = new Float32Array(n);
  const reach = Math.max(2, Math.round(0.03 * half));
  const pass = (from: Float32Array, to: Float32Array, step: number, span: number, lines: number, next: number): void => {
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      let many = 0;
      const value = (k: number): number => Math.max(-0.55, from[l * next + k * step] as number);
      for (let k = -reach; k < span; k++) {
        if (k + reach < span) {
          sum += value(k + reach);
          many++;
        }
        if (k - reach - 1 >= 0) {
          sum -= value(k - reach - 1);
          many--;
        }
        if (k >= 0) to[l * next + k * step] = sum / many;
      }
    }
  };
  const half1 = new Float32Array(n);
  pass(zed, half1, 1, W, H, W);
  pass(half1, soft, W, H, W, 1);

  const [cold, c1] = canvas(W, H);
  const [hot, c2] = canvas(W, H);
  const [a1, a2] = [c1.createImageData(W, H), c2.createImageData(W, H)];
  // Everything here is in light, and a page isn't. There is more to tell apart at the dark end of it.
  const print = Uint8ClampedArray.from({ length: 1025 }, (_, i) => 255 * (1 - Math.exp(-3 * (i / 1024) ** 2 * 1.5)) ** 0.46);
  const shade = (v: number): number => print[Math.min(1024, (Math.sqrt(Math.max(0, v) / 3) * 1024) | 0)] as number;
  const put = (to: Uint8ClampedArray, at: number, r: number, g: number, b: number): void => {
    to[at * 4] = shade(r);
    to[at * 4 + 1] = shade(g);
    to[at * 4 + 2] = shade(b);
    to[at * 4 + 3] = 255;
  };
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const at = j * W + i;
      const [x, y] = [(i + 0.5 - W / 2) / half, -(j + 0.5 - half) / half];
      const k = kind[at] as number;
      if (k === 9) {
        a1.data[at * 4 + 3] = a2.data[at * 4 + 3] = 255;
        continue;
      }
      const o = own[at] as number;
      // Nobody is going to see where the picture stops, or where the light does.
      const from = Math.sqrt(x * x + ((y - SILL) * 0.92) ** 2);
      const edge = smooth((SPREAD - Math.abs(x)) / 0.35) * smooth((1 - Math.abs(y)) / 0.2) * smooth((FAR - from) / 0.62) ** 1.5;
      if (k === 3) {
        const low = clamp(((soft[at] as number) - (zed[at] as number)) / 0.075, 0, 1);
        const mid = clamp(1 - (x / 0.56) ** 2, 0, 1);
        const grit = grain(x * 30, y * 30);
        const crust = grain(x * 13, y * 13 + 4);
        const heat = clamp((0.05 + 1.05 * low + 0.4 * smooth((o - 0.66) / 0.3) * smooth(0.6 - crust) + 0.12 * grit) * lerp(0.36, 1.1, mid), 0, 1);
        const [r, g, b] = ember(heat);
        // Ash, on whatever is lying flat.
        const ash = smooth(((fy[at] as number) - 0.18) / 0.4) * smooth((crust + 0.35) / 0.5) * (1 - low);
        const shine = 0.05 + 0.16 * Math.max(0, 0.3 - (fy[at] as number)) + 0.05 * Math.abs(fx[at] as number);
        const skin = lerp(0.2, 1.0, ash) * shine;
        put(a2.data, at, r + skin * 0.95, g + skin * 0.36, b + skin * 0.13);
        const dim = lerp(0.006, 0.03, ash) * (0.7 + 0.5 * (fy[at] as number));
        // It is never quite out.
        const [r1, g1] = ember(heat * 0.5);
        put(a1.data, at, dim * 1.05 + 0.2 * r1 * (0.35 + 0.65 * low), dim * 0.95 + 0.12 * g1, dim);
        continue;
      }
      const hx = (((high[at + 1] ?? 0) as number) - ((high[at - 1] ?? 0) as number)) * half * 0.5;
      const hy = (((high[at - W] ?? 0) as number) - ((high[at + W] ?? 0) as number)) * half * 0.5;
      const tone = lerp(0.55, 1.1, o) * (0.85 + 0.3 * grain(x * 6, y * 6 + 2));
      let lit: number;
      if (k === 1) {
        // This is what is nearest to it.
        const r = y > SPRING ? Math.max(0.01, Math.sqrt(x * x + (y - SPRING) ** 2)) : Math.abs(x);
        const [px, py] = y > SPRING ? [-x / r, -(y - SPRING) / r] : [-Math.sign(x), 0];
        const [lx, ly] = [-x * 0.8, SILL + 0.14 - y];
        const d = Math.sqrt(lx * lx + ly * ly);
        lit = (Math.max(0, (px * lx + py * ly) / d + 0.62 * grain(x * 12, y * 12)) * 0.26 * Math.exp(-2.1 * d)) / (d * d + 0.05) + 0.006;
        // Whatever is at the front of it has been leant on, and burnt.
        lit *= lerp(0.4, 1, smooth((WIDE - r) / DEEP)) * (0.6 + 0.8 * smooth(0.5 + 1.2 * grain(x * 5, y * 5 + 7)));
        lit *= 0.12 + 0.88 * smooth(((high[at] as number) - 0.02) / 0.04);
      } else {
        const back = k === 2;
        const [lx, ly, lz] = [-x * (back ? 0.72 : 0.9), SILL + 0.2 - y, back ? 0.26 : 0.17];
        const d = Math.sqrt(lx * lx + ly * ly + lz * lz);
        const m = 1 / Math.sqrt(hx * hx + hy * hy + 1);
        const face = Math.max(0, (-hx * lx - hy * ly + lz) * m) / d;
        lit = (face * (back ? 0.11 : 0.062)) / (d * d + (back ? 0.05 : 0.07));
        // The smoke has been going up the back of it since before anybody can remember.
        if (back) lit *= lerp(1, 0.16, smooth((y - SILL - 0.05) / 0.72)) * (0.72 + 0.45 * grain(x * 4, y * 2.2));
        // Under the lip of it there is nothing to see by.
        else if (y < SILL - 0.1) lit *= 0.26;
        else if (k === 4) lit = lit * 0.55 + 0.32 * smooth((y - SILL + 0.022) / 0.02) * Math.exp(-((x / 0.62) ** 4)) * 0.4;
        lit *= 0.1 + 0.9 * smooth(((high[at] as number) - 0.012) / 0.04);
      }
      const v = lit * tone * edge;
      put(a2.data, at, v * 1.06, v * 0.37, v * 0.125);
      const f = 0.0011 * tone * edge * (1 + 1.4 * clamp(hy, -0.5, 1));
      put(a1.data, at, f + 0.03 * v, f * 0.86 + 0.006 * v, f * 1.06);
    }
  c1.putImageData(a1, 0, 0);
  c2.putImageData(a2, 0, 0);
  for (const c of [c1, c2]) leaning(c, W, half, c === c2);
  return { cold, hot };
}

/** What she does it with: a pair of tongs and a ladle, stood where they are always stood. */
function leaning(c: CanvasRenderingContext2D, W: number, half: number, lit: boolean): void {
  const to = (x: number, y: number): [number, number] => [W / 2 + x * half, half - y * half];
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const rod = (pts: readonly (readonly [number, number])[], thick: number, bright: number): void => {
    const path = (by: number): void => {
      c.beginPath();
      pts.forEach(([x, y], i) => (i ? c.lineTo(...to(x + by, y)) : c.moveTo(...to(x + by, y))));
      c.stroke();
    };
    c.strokeStyle = '#040304';
    c.lineWidth = thick * half;
    path(0);
    if (!lit) return;
    // Only down the side that is nearest.
    c.lineWidth = thick * half * 0.3;
    const g = c.createLinearGradient(...to(0.7, SILL - 0.1), ...to(0.92, 0.42));
    g.addColorStop(0, `rgba(255,150,70,${0.16 * bright})`);
    g.addColorStop(0.3, `rgba(255,136,60,${0.62 * bright})`);
    g.addColorStop(1, `rgba(190,70,30,${0.05 * bright})`);
    c.strokeStyle = g;
    path((pts[0]![0] > 0 ? -1 : 1) * thick * 0.3);
  };
  // Tongs: two of them, that cross over once.
  rod([[0.815, SILL - 0.5], [0.9, -0.42], [0.945, -0.27], [0.985, 0.33]], 0.026, 1);
  rod([[0.93, SILL - 0.5], [0.965, -0.42], [0.935, -0.27], [1.05, 0.31]], 0.026, 0.8);
  // And the ladle, which has a hook to it.
  rod([[-0.86, SILL - 0.36], [-0.985, 0.36], [-0.96, 0.415], [-0.92, 0.4]], 0.024, 1);
  const [x, y] = to(-0.85, SILL - 0.4);
  c.fillStyle = '#040304';
  c.beginPath();
  c.ellipse(x, y, 0.085 * half, 0.07 * half, 0, 0, Math.PI * 2);
  c.fill();
  if (!lit) return;
  c.strokeStyle = 'rgba(255,140,64,.5)';
  c.lineWidth = 0.009 * half;
  c.beginPath();
  c.ellipse(x, y, 0.08 * half, 0.066 * half, 0, -1.5, 0.35);
  c.stroke();
}

/** One tongue of it, `h` high. It is only cellophane. */
export function lick(h: number, seed: number): HTMLCanvasElement {
  const w = Math.round(h * 0.52);
  const [c, g] = canvas(w, h);
  const to = g.createImageData(w, h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const v = 1 - (j + 0.5) / h;
      const lean = 0.3 * v * Math.sin(v * 5.2 + seed * 2.1) + 0.12 * noise3(v * 4, seed * 3.7, 1);
      const u = ((i + 0.5) / w) * 2 - 1 - lean;
      const wide = 1.24 * Math.sqrt(v * 0.8 + 0.12) * (1 - v) ** 0.95 + 0.004;
      const d = Math.abs(u) / wide;
      const body = smooth((1 - d) / 0.16);
      const core = smooth((0.72 - d) / 0.5) * smooth((0.72 - v) / 0.6);
      // Wherever it is folded over there is twice as much of it.
      const fold = 0.24 * smooth(1 - Math.abs(d - 0.8) / 0.16) + 0.1 * noise3(u * 3 + seed, v * 5, 4);
      const at = (j * w + i) * 4;
      to.data[at] = 255;
      to.data[at + 1] = 255 * clamp(0.3 + 0.46 * core + 0.3 * fold - 0.08 * v, 0, 1);
      to.data[at + 2] = 255 * clamp(0.05 + 0.34 * core * core + 0.12 * fold, 0, 1);
      to.data[at + 3] = 255 * clamp(body * (0.5 + 0.42 * core + fold) * smooth(v / 0.34), 0, 1);
    }
  g.putImageData(to, 0, 0);
  return c;
}
