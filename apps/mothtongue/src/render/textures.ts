// The stuff the world is made of: felt, clay with thumbs in it, cloth, wood, stone, straw, knitting, a street.
//
// Every one is drawn here, in code, as a height field that tiles. Red and green hold its slope, blue
// its height and alpha how much of a hollow it is.

import { hash, tile2, tileFbm } from './noise.ts';

export const LAYER = { felt: 0, clay: 1, weave: 2, wood: 3, stone: 4, straw: 5, knit: 6, brush: 7, earth: 8, sett: 9 } as const;
export type Layer = keyof typeof LAYER;

/** How finely a direction is told apart from the next one, along each side of the chart it is looked up on. */
export const WAYS = 31;

/**
 * Which stuff something is made of, and for wood, which way the grain runs in it, in the one number: the stuff is
 * the whole part of it. A pole with its grain going round it is a pole wound with rope.
 */
export function laid(layer: number, way?: readonly [number, number, number]): number {
  if (layer !== LAYER.wood || !way) return layer;
  const [x, y, z] = way[2] < 0 ? [-way[0], -way[1], -way[2]] : way;
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z);
  if (l < 1e-9) return layer;
  const half = (WAYS - 1) / 2;
  const at = (v: number): number => Math.round((v + 1) * half);
  return layer + (at((x + y) / l) + at((x - y) / l) * WAYS + 1) / 2048;
}

/** Which way that was. */
export function wayOf(code: number): [number, number, number] | null {
  const k = Math.round((code - Math.floor(code)) * 2048) - 1;
  if (k < 0) return null;
  const half = (WAYS - 1) / 2;
  const [a, b] = [(k % WAYS) / half - 1, Math.floor(k / WAYS) / half - 1];
  const [x, y] = [(a + b) / 2, (a - b) / 2];
  return [x, y, 1 - Math.abs(x) - Math.abs(y)];
}

const N = 512;
const TAU = Math.PI * 2;
const mod = (a: number): number => ((a % N) + N) % N;

/** Lays one soft hair across a height field, wrapping at the edges. */
function hair(h: Float32Array, x: number, y: number, a: number, bend: number, length: number, width: number, lift: number): void {
  const steps = Math.ceil(length);
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const fat = width * Math.sin(Math.PI * Math.min(1, 0.15 + t));
    const r = Math.ceil(width) + 1;
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.hypot(cx + dx - x, cy + dy - y);
        const v = lift * Math.max(0, 1 - (d / (fat + 0.4)) ** 2);
        if (v <= 0) continue;
        const k = mod(cy + dy) * N + mod(cx + dx);
        if (v > (h[k] as number)) h[k] = v;
      }
    x += Math.cos(a);
    y += Math.sin(a);
    a += bend / steps;
  }
}

function felt(h: Float32Array): void {
  const hairs = new Float32Array(N * N);
  for (let i = 0; i < 5200; i++) {
    const r = (k: number): number => hash(i * 7 + k);
    hair(hairs, r(1) * N, r(2) * N, r(3) * TAU, (r(4) - 0.5) * 3.2, 24 + r(5) * 58, 0.8 + r(6) * 0.9, 0.35 + r(7) * 0.65);
  }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const lump = tileFbm((x / N) * 6, (y / N) * 6, 6, 4, 3);
      h[y * N + x] = 0.5 + lump * 0.42 + (hairs[y * N + x] as number) * 0.26;
    }
}

function clay(h: Float32Array): void {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) h[y * N + x] = 0.5 + tileFbm((x / N) * 4, (y / N) * 4, 4, 5, 11) * 0.3;
  // Thumbs. Each presses a shallow dish and leaves its ridges in it.
  for (let i = 0; i < 12; i++) {
    const r = (k: number): number => hash(i * 13 + k + 900);
    const cx = r(1) * N;
    const cy = r(2) * N;
    const a = r(3) * TAU;
    const w = 34 + r(4) * 20;
    const l = w * 1.35;
    const swirl = 0.5 + r(5) * 1.4;
    const ridges = 0.62 + r(6) * 0.22;
    // Mostly arches. The middle of the whorl is hardly ever what touches, and all the way round it is a target.
    const off = r(7) > 0.85 ? 0.3 : 0.95 + r(8) * 0.7;
    for (let dy = -l; dy <= l; dy++)
      for (let dx = -l; dx <= l; dx++) {
        const u = (dx * Math.cos(a) + dy * Math.sin(a)) / w;
        const v = (-dx * Math.sin(a) + dy * Math.cos(a)) / l;
        const d = Math.hypot(u, v);
        if (d >= 1) continue;
        const fade = 1 - d * d * d;
        const [px, py] = [mod(Math.round(cx + dx)), mod(Math.round(cy + dy))];
        const wander = tile2((px / N) * 7, (py / N) * 7, 7, 61);
        const loop = Math.hypot(u * w, (v + off) * l * 0.62) + swirl * 5 * Math.sin(Math.atan2(v + off, u) * 2 + swirl) + wander * 7;
        // Pressed harder on one side than the other, and rubbed away where it wasn't pressed at all.
        const firm = Math.min(1, Math.max(0, 0.55 + 1.5 * tile2((px / N) * 5, (py / N) * 5, 5, 67)));
        const k = py * N + px;
        h[k] = (h[k] as number) - 0.13 * fade + 0.0125 * Math.sin(loop * ridges * 1.6) * fade * firm;
      }
  }
}

function weave(h: Float32Array): void {
  const n = 40;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const wob = tile2((x / N) * 8, (y / N) * 8, 8, 21) * 0.32;
      const u = (x / N) * n + wob;
      const v = (y / N) * n + tile2((x / N) * 8, (y / N) * 8, 8, 23) * 0.32;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const over = (i + j) % 2 === 0;
      const fu = u - i - 0.5;
      const fv = v - j - 0.5;
      const across = over ? fu : fv;
      const along = over ? fv : fu;
      const fat = 0.8 + 0.3 * hash((over ? ((i % n) + n) % n : (((j % n) + n) % n) + 97) + 400);
      const round = Math.sqrt(Math.max(0, 1 - (across * 2.05 * fat) ** 2));
      const dive = 1 - (along * 1.7) ** 2;
      const ply = 0.05 * Math.sin((along * 9 + across * 7) * 2);
      h[y * N + x] = 0.18 + 0.62 * round * (0.55 + 0.45 * dive) + ply + tileFbm((x / N) * 5, (y / N) * 5, 5, 3, 29) * 0.12;
    }
}

function wood(h: Float32Array): void {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      // It wanders a little, as it grew; it doesn't swim. What there is of it to feel has been planed, once, and sat on since.
      const drift = tile2(u * 2, v * 2, 4, 41) * 0.034 + tile2(u * 5, v * 3, 15, 45) * 0.007;
      const grain = tile2((v + drift) * 46, u * 3, 138, 43);
      const fine = tile2((v + drift) * 120, u * 6, 360, 47);
      const split = Math.max(0, tile2((v + drift) * 14, u * 2, 42, 53) - 0.44) * 2.4;
      h[y * N + x] = 0.56 + grain * 0.115 + fine * 0.1 - split * 0.5 + tileFbm(u * 4, v * 4, 4, 3, 59) * 0.07;
    }
}

function stone(h: Float32Array): void {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      const base = tileFbm(u * 5, v * 5, 5, 6, 61);
      const pits = Math.max(0, tileFbm(u * 22, v * 22, 22, 3, 67) - 0.12);
      const crack = Math.abs(tileFbm(u * 4, v * 4, 4, 4, 71));
      h[y * N + x] = 0.55 + base * 0.6 - pits * 0.9 - Math.max(0, 0.045 - crack) * 5;
    }
}

function straw(h: Float32Array): void {
  const stalks = new Float32Array(N * N);
  for (let i = 0; i < 2600; i++) {
    const r = (k: number): number => hash(i * 11 + k + 5000);
    hair(stalks, r(1) * N, r(2) * N, Math.PI / 2 + (r(3) - 0.5) * 0.7, (r(4) - 0.5) * 0.35, 90 + r(5) * 130, 2.2 + r(6) * 2.1, 0.2 + r(7) * 0.8);
  }
  for (let i = 0; i < N * N; i++) h[i] = 0.15 + (stalks[i] as number) * 0.75;
}

function knit(h: Float32Array): void {
  const n = 26;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = (x / N) * n;
      const v = (y / N) * n * 1.0;
      const fu = u - Math.floor(u) - 0.5;
      // Two leaning loops to a stitch.
      const side = fu < 0 ? -1 : 1;
      const fv = v + Math.abs(fu) * 1.15;
      const w = fv - Math.floor(fv) - 0.5;
      const a = (Math.abs(fu) - 0.25) * 3.6;
      const loop = Math.sqrt(Math.max(0, 1 - a * a)) * Math.sqrt(Math.max(0, 1 - (w * 1.9) ** 2));
      const ply = 0.06 * Math.sin((w * 5 + side * a * 2) * 4);
      h[y * N + x] = 0.12 + loop * (0.72 + ply) + tileFbm((x / N) * 5, (y / N) * 5, 5, 3, 79) * 0.12;
    }
}

function brush(h: Float32Array): void {
  // Broad, dry strokes, for skies and far hills and for making any flat colour look mixed by hand.
  const strokes = new Float32Array(N * N).fill(0.5);
  for (let i = 0; i < 900; i++) {
    const r = (k: number): number => hash(i * 17 + k + 9000);
    const a = (r(3) - 0.5) * 0.9;
    const len = 60 + r(4) * 170;
    const wide = 7 + r(5) * 17;
    const tone = r(6);
    const cx = r(1) * N;
    const cy = r(2) * N;
    for (let t = 0; t < len; t++)
      for (let s = -wide; s <= wide; s++) {
        const dry = hash(Math.round(s * 1.7) + i * 101) * 0.8 + 0.2 * hash(Math.round(t / 6) + i * 77);
        const edge = 1 - Math.abs(s) / wide;
        const ends = Math.min(1, Math.min(t, len - t) / 14);
        const k = 0.5 * Math.min(1, edge * 2.4) * ends * (dry > 0.35 ? 1 : 0.25);
        const x = mod(Math.round(cx + Math.cos(a) * t - Math.sin(a) * s));
        const y = mod(Math.round(cy + Math.sin(a) * t + Math.cos(a) * s + Math.sin(t * 0.02) * 6));
        const q = y * N + x;
        strokes[q] = (strokes[q] as number) * (1 - k) + tone * k;
      }
  }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      h[y * N + x] = (strokes[y * N + x] as number) * 0.75 + 0.125 + tileFbm((x / N) * 3, (y / N) * 3, 3, 4, 83) * 0.3;
}

/** What a field is when nobody has had their thumbs in it: crumbs, and the odd stone. */
function earth(h: Float32Array): void {
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) h[y * N + x] = 0.42 + tileFbm((x / N) * 5, (y / N) * 5, 5, 5, 97) * 0.46;
  const under = h.slice();
  for (let i = 0; i < 3400; i++) {
    const r = (k: number): number => hash(i * 19 + k + 14000);
    const cx = r(1) * N;
    const cy = r(2) * N;
    const wide = 1.5 + 2.6 * r(3) + (i % 40 === 0 ? 5 + 5 * r(6) : 0);
    const flat = 0.65 + 0.35 * r(5);
    const lift = 0.035 + 0.02 * wide + 0.05 * r(4);
    const a = r(7) * TAU;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const n = Math.ceil(wide) + 1;
    for (let dy = -n; dy <= n; dy++)
      for (let dx = -n; dx <= n; dx++) {
        const d = Math.hypot((dx * c + dy * s) / wide, (dy * c - dx * s) / (wide * flat));
        if (d >= 1) continue;
        const k = mod(Math.round(cy + dy)) * N + mod(Math.round(cx + dx));
        h[k] = Math.max(h[k] as number, (under[k] as number) + lift * Math.sqrt(1 - d * d));
      }
  }
}

/** Stones out of the river, set on edge in rows by somebody's grandfather, and walked on ever since. */
function sett(h: Float32Array): void {
  const rows = 10;
  // Each row is its own idea of how wide a stone ought to be, and starts wherever the last one didn't.
  const lines = Array.from({ length: rows }, (_, j) => {
    const n = 7 + Math.floor(hash(j + 21000) * 3);
    const wide = Array.from({ length: n }, (_, i) => 0.7 + 0.75 * hash(j * 40 + i + 21100));
    const all = wide.reduce((a, b) => a + b, 0);
    let at = 0;
    return { from: hash(j + 21050), ends: wide.map((w) => (at += w / all)) };
  });
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const v = (y / N) * rows + tile2((x / N) * 6, (y / N) * 6, 6, 101) * 0.2;
      const j = Math.floor(v);
      const row = lines[((j % rows) + rows) % rows] as (typeof lines)[number];
      let u = x / N + row.from + tile2((x / N) * 9, (y / N) * 9, 9, 103) * 0.011;
      u -= Math.floor(u);
      const i = row.ends.findIndex((e) => u < e);
      const [a, b] = [i > 0 ? (row.ends[i - 1] as number) : 0, row.ends[Math.max(0, i)] as number];
      const k = (((j % rows) + rows) % rows) * 40 + i + 21500;
      const across = ((u - (a + b) / 2) / ((b - a) / 2)) * 1.0;
      const up = (v - j - 0.5) * 2;
      // Rounder at the corners than along the sides, and no two of them the same height or quite level.
      const fat = 0.86 + 0.08 * hash(k + 3);
      const r = Math.max(0, (Math.abs(across) ** 3 + Math.abs(up) ** 3) ** (1 / 3) / fat + tile2((x / N) * 24, (y / N) * 24, 24, 107) * 0.09);
      const dome = r < 1 ? (1 - r ** 3.2) ** 0.6 : 0;
      const lean = across * (hash(k + 5) - 0.5) + up * (hash(k + 7) - 0.5);
      const grit = tileFbm((x / N) * 26, (y / N) * 26, 26, 3, 109);
      const mud = 0.13 + tileFbm((x / N) * 14, (y / N) * 14, 14, 3, 113) * 0.22;
      h[y * N + x] = Math.max(mud, 0.1 + dome * (0.42 + 0.3 * hash(k) + 0.17 * lean + grit * 0.1));
    }
}

/** How steep each material's slopes come out. */
const DEPTH = [2.4, 2.6, 3.1, 2.5, 2.8, 3.4, 3.4, 1.4, 2.3, 2.6];

const DRAW = [felt, clay, weave, wood, stone, straw, knit, brush, earth, sett];
export const LAYERS = DRAW.length;
/** How many texels along one side. */
export const SIDE = N;

/** One material, finished: slope across, slope up, height, and how open to the light it is. */
export function layerOf(layer: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(N * N * 4);
  const h = new Float32Array(N * N);
  (DRAW[layer] as (h: Float32Array) => void)(h);
  // A blurred copy tells hollows from bumps.
  const soft = blur(h, 7);
  const deep = DEPTH[layer] as number;
  const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const at = (dx: number, dy: number): number => h[mod(y + dy) * N + mod(x + dx)] as number;
      const i = y * N + x;
      const o = i * 4;
      data[o] = byte(0.5 + (at(1, 0) - at(-1, 0)) * deep);
      data[o + 1] = byte(0.5 + (at(0, 1) - at(0, -1)) * deep);
      data[o + 2] = byte(h[i] as number);
      data[o + 3] = byte(0.62 + ((h[i] as number) - (soft[i] as number)) * 1.9);
    }
  return data;
}

function blur(src: Float32Array, r: number): Float32Array {
  const mid = new Float32Array(N * N);
  const out = new Float32Array(N * N);
  const n = r * 2 + 1;
  for (let y = 0; y < N; y++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[y * N + mod(k)] as number;
    for (let x = 0; x < N; x++) {
      mid[y * N + x] = sum / n;
      sum += (src[y * N + mod(x + r + 1)] as number) - (src[y * N + mod(x - r)] as number);
    }
  }
  for (let x = 0; x < N; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += mid[mod(k) * N + x] as number;
    for (let y = 0; y < N; y++) {
      out[y * N + x] = sum / n;
      sum += (mid[mod(y + r + 1) * N + x] as number) - (mid[mod(y - r) * N + x] as number);
    }
  }
  return out;
}
