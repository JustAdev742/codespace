// The road, close to: everything feet find between the gate of the field and the gate of the town, and up the
// hill on the other side. It is laid over the country like a strip of old cloth, and the country has been let
// down a little underneath it so that nothing pokes through.

import * as THREE from 'three';
import { ROAD } from '../sim/place.ts';
import { WATER, offRiver, riverHalf } from '../sim/lie.ts';
import { BRIDGE, MILES, treadY } from '../sim/valley.ts';
import { clamp, lerp, offWay, smooth, wrap } from '../sim/vec.ts';
import { fbm3, hash, noise3 } from './noise.ts';
import { LANE, paint } from './paint.ts';
import { mixTint, tint, type Tint } from './palette.ts';

const PATCH: readonly (readonly [Tint, number])[] = [
  ['moss', 0.62],
  ['sage', 0.58],
  ['stubble', 0.62],
  ['mossDark', 0.95],
  ['stubbleDark', 0.75],
  ['moss', 0.48],
];

/** What the country is covered in: fields, each its own scrap of cloth, with a dark seam where the hedges are. */
export function countryAt(x: number, z: number, y: number): [number, number, number] {
  const u = x * 0.034 + noise3(x * 0.012, 1, z * 0.012) * 0.9;
  const v = z * 0.041 + noise3(x * 0.012, 8, z * 0.012) * 0.9;
  const cu = Math.floor(u);
  const cv = Math.floor(v);
  const [name, light] = PATCH[Math.floor(hash(cu * 31 + cv * 57 + 7) * PATCH.length)] as (typeof PATCH)[number];
  let c = tint(name, light * (0.85 + 0.3 * hash(cu * 3 + cv * 11)));
  const seam = Math.min(u - cu, 1 - (u - cu), v - cv, 1 - (v - cv));
  const hedge = smooth(1 - seam / 0.055);
  c = [lerp(c[0], 0.022, hedge), lerp(c[1], 0.03, hedge), lerp(c[2], 0.018, hedge)];
  // Water meadows by the river.
  const low = smooth((-6.3 - y) / 2.4);
  const reed = tint('mossDark', 0.85);
  for (let k = 0; k < 3; k++) c[k] = lerp(c[k] as number, reed[k] as number, low * 0.7);
  return c;
}

// ---------------------------------------------------------------- where it goes

interface Station {
  x: number;
  z: number;
  /** Which way it is going there, evened out. */
  yaw: number;
  miles: number;
  /** The nearest thing either side of it could go without folding over: less on the inside of a bend. */
  hill: number;
  river: number;
}

const YAWS = ROAD.map((_, k) => {
  const a = ROAD[Math.max(0, k - 1)] as { x: number; z: number };
  const b = ROAD[Math.min(ROAD.length - 1, k + 1)] as { x: number; z: number };
  return Math.atan2(b.x - a.x, b.z - a.z);
});
/** How far off the middle of whatever bend this is. More than nought, and the middle is up the hill. */
const BENDS = YAWS.map((_, k) => {
  let worst = 999;
  for (let j = Math.max(1, k - 2); j <= Math.min(YAWS.length - 2, k + 2); j++) {
    const r = ((MILES[j + 1] as number) - (MILES[j - 1] as number)) / (wrap((YAWS[j + 1] as number) - (YAWS[j - 1] as number)) || 1e-6);
    if (Math.abs(r) < Math.abs(worst)) worst = r;
  }
  return worst;
});

/** The road at one place on it, by joints. Unlike `beside`, it goes round corners. */
export function stationAt(i: number): Station {
  const a = clamp(Math.floor(i), 0, ROAD.length - 2);
  const t = clamp(i - a, 0, 1);
  const [p, q] = [ROAD[a] as { x: number; z: number }, ROAD[a + 1] as { x: number; z: number }];
  const [ya, yb] = [YAWS[a] as number, YAWS[a + 1] as number];
  const r = lerp(1 / (BENDS[a] as number), 1 / (BENDS[a + 1] as number), t);
  const inside = 0.82 / Math.max(1e-6, Math.abs(r));
  return { x: lerp(p.x, q.x, t), z: lerp(p.z, q.z, t), yaw: ya + wrap(yb - ya) * t, miles: lerp(MILES[a] as number, MILES[a + 1] as number, t), hill: r > 0 ? inside : 99, river: r < 0 ? inside : 99 };
}

/** Where somewhere is on the unrolled road: how far along it, how far to the river's side, and which way the road is going there. Null if it is nowhere near. */
export function unroll(x: number, z: number): { miles: number; off: number; yaw: number } | null {
  const w = offWay(ROAD, x, z);
  if (w.d > LANE.wide * 0.6) return null;
  const s = stationAt(w.i);
  const off = (x - s.x) * -Math.cos(s.yaw) + (z - s.z) * Math.sin(s.yaw);
  return { miles: s.miles, off, yaw: s.yaw };
}

/** The joints between which the road is ours to draw: out of the field, as far as the town, and on up the hill. */
const [OUTSIDE, TOWN_GATE] = [1.0, 61.6];
const [TOP, END] = [69.4, 77.9];

// ---------------------------------------------------------------- what it looks like

const HALF = [0, 0.28, 0.52, 0.72, 0.92, 1.18, 1.5, 1.9, 2.4, 3.0, 3.7, 4.5, 5.4, 6.4, 7.5, 8.7, 10, 11.4];
const ACROSS = [...HALF.slice(1).reverse().map((v) => -v), ...HALF];
/** Where a wheel goes, and has been going for four hundred years. */
export const WHEEL = 0.72;

/** The road and what it runs through, at a place so far off the middle of it. */
function coat(x: number, z: number, y: number, off: number, miles: number): { color: [number, number, number]; bare: number; rough: number; fuzz: number; shade: number } {
  const o = Math.abs(off);
  const m = fbm3(x * 0.8, 3, z * 0.8, 3);
  const slow = fbm3(x * 0.21, 6, z * 0.21, 3);
  const rut = Math.max(0, 1 - Math.abs(o - WHEEL) / 0.3);
  // Grass up the middle, where nothing has trodden, and it comes and goes.
  const mid = Math.max(0, 1 - o / 0.46) * clamp(0.5 + slow * 1.7 + m * 0.7, 0, 1);
  const out = smooth((o - 1.02 - slow * 0.5 - m * 0.35) / 0.75);
  const g = clamp(out + mid, 0, 1);
  const mud = mixTint('earthDark', 'earth', clamp(0.62 + m * 1.2 - rut * 0.55, 0, 1));
  const dry = mixTint('earth', 'stubble', clamp(0.2 + m * 1.1, 0, 1));
  const verge = mixTint('mossDark', 'moss', clamp(0.42 + m * 0.9 + slow * 0.8, 0, 1));
  const far = countryAt(x, z, y);
  const wild = smooth((o - 3.2 - slow * 1.6) / 4.2);
  const wet = smooth((WATER + 0.55 - y + m * 0.3) / 0.5);
  const c: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const road = lerp(mud[k] as number, dry[k] as number, clamp(0.35 + slow * 1.4 - rut, 0, 1)) * (1.12 - rut * 0.4);
    const green = lerp((verge[k] as number) * 0.98, far[k] as number, wild);
    c[k] = lerp(lerp(road, green, g), (mud[k] as number) * 0.5, wet);
  }
  // Out of the river there is mud before there is grass.
  const bare = Math.max(clamp(1 - g - smooth((o - 1.4) / 0.8), 0, 1), wet);
  void miles;
  return { color: c, bare, rough: lerp(0.94, lerp(0.8, 0.42, Math.max(rut * 0.8, wet)), bare), fuzz: lerp(0.8, 0.06, bare), shade: 1 - 0.22 * rut * (1 - g) };
}

export interface Lane {
  group: THREE.Group;
  /** Draws the near parts properly and the rest of it well enough. */
  look(eye: { x: number; z: number }): void;
}

/** Under the bridge there is a river, and the road has nothing to do with that. */
export const underBridge = (x: number, z: number, off: number): number =>
  Math.abs(off) > BRIDGE.half + 0.2 && Math.hypot(x - BRIDGE.x, z - BRIDGE.z) < 19 ? WATER + (offRiver(x, z) - riverHalf(x) - 0.2) * 0.75 : 99;

/** A strip of it from one joint to another, in lengths, each of them made twice. */
function strip(from: number, to: number, mat: THREE.Material, lengths: number, edge: (miles: number) => number): { near: THREE.Mesh; far: THREE.Mesh; mid: { x: number; z: number } }[] {
  const start = stationAt(from).miles;
  const long = stationAt(to).miles - start;
  const n = Math.max(lengths * 6, Math.round(long / 0.42 / (lengths * 2)) * lengths * 2);
  const jointOf = (miles: number): number => {
    let k = 1;
    while (k < MILES.length - 1 && (MILES[k] as number) < miles) k++;
    return k - 1 + clamp((miles - (MILES[k - 1] as number)) / Math.max(1e-6, (MILES[k] as number) - (MILES[k - 1] as number)), 0, 1);
  };
  const cols = ACROSS.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const surf: number[] = [];
  const bake: number[] = [];
  const lane: number[] = [];
  const high = (x: number, z: number, o: number, lim: number): number => {
    const rut = Math.max(0, 1 - Math.abs(o - WHEEL) / 0.28);
    const crown = Math.max(0, 1 - o / 0.5);
    const rough = o > 1.6 ? smooth((o - 1.6) / 2.4) * noise3(x * 0.9, 4, z * 0.9) * 0.05 : 0;
    // The edges of it are tucked in.
    const y = treadY(x, z) + noise3(x * 1.7, 7, z * 1.7) * 0.012 - rut * 0.026 + crown * 0.03 + rough - 0.55 * smooth((o - lim + 1.9) / 1.9);
    return Math.min(y, underBridge(x, z, o));
  };
  for (let j = 0; j <= n; j++) {
    const miles = start + (long * j) / n;
    const s = stationAt(jointOf(miles));
    const [sx, sz] = [-Math.cos(s.yaw), Math.sin(s.yaw)];
    for (const a of ACROSS) {
      const off = clamp(a, -Math.min(s.hill, edge(miles)), Math.min(s.river, edge(miles)));
      const [x, z] = [s.x + sx * off, s.z + sz * off];
      const o = Math.abs(off);
      const y = high(x, z, o, edge(miles));
      pos.push(x, y, z);
      const e = 0.14;
      // How it tips is worked out from the lie of it, not from the ruts: those are drawn.
      const [nx, nz] = [treadY(x - e, z) - treadY(x + e, z), treadY(x, z - e) - treadY(x, z + e)];
      const l = Math.hypot(nx, 2 * e, nz);
      nor.push(nx / l, (2 * e) / l, nz / l);
      const c = coat(x, z, y, off, miles);
      col.push(...c.color);
      surf.push(c.bare, 0.92, c.rough, c.fuzz);
      bake.push(c.shade, 0);
      lane.push(miles / LANE.long, off / LANE.wide + 0.5, Math.sin(s.yaw), Math.cos(s.yaw));
    }
  }
  const shared = {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(nor, 3),
    color: new THREE.Float32BufferAttribute(col, 3),
    aSurf: new THREE.Float32BufferAttribute(surf, 4),
    aBake: new THREE.Float32BufferAttribute(bake, 2),
    aLane: new THREE.Float32BufferAttribute(lane, 4),
  };
  const piece = (j0: number, j1: number, step: number): THREE.Mesh => {
    const idx: number[] = [];
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let j = j0; j < j1; j += step)
      for (let i = 0; i < cols - 1; i += step) {
        const at = (dj: number, di: number): number => Math.min(j1, j + dj) * cols + Math.min(cols - 1, i + di);
        const [a, b, c, d] = [at(0, 0), at(0, step), at(step, 0), at(step, step)];
        // Folded up on the inside of a bend.
        for (const t of [[a, b, c], [b, d, c]] as const) {
          const [p, q, r] = t.map((k) => [pos[k * 3] as number, pos[k * 3 + 2] as number]) as [[number, number], [number, number], [number, number]];
          if ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) < 1e-5) idx.push(...t);
        }
        for (const k of [a, b, c, d]) box.expandByPoint(v.fromArray(pos, k * 3));
      }
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(shared)) g.setAttribute(k, a);
    g.setIndex(idx);
    g.boundingBox = box;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  };
  return Array.from({ length: lengths }, (_, k) => {
    const [a, b] = [(k * n) / lengths, ((k + 1) * n) / lengths];
    const s = stationAt(jointOf(start + (long * (a + b)) / 2 / n));
    return { near: piece(a, b, 1), far: piece(a, b, 2), mid: { x: s.x, z: s.z } };
  });
}

/** The whole of it. */
export function makeLane(): Lane {
  const mat = paint({ ground: 'lane', bump: 1.15, key: 'lane', uniforms: { uMud: { value: new THREE.Vector3(...mixTint('earthDark', 'earth', 0.62)) } } });
  const wall = MILES[61] as number;
  const parts = [
    ...strip(OUTSIDE, TOWN_GATE, mat, 8, (miles) => lerp(HALF.at(-1) as number, 7.5, smooth((miles - wall + 9) / 9))),
    ...strip(TOP, END, mat, 1, () => 3.4),
  ];
  const group = new THREE.Group();
  for (const p of parts) group.add(p.near, p.far);
  return {
    group,
    look(eye) {
      for (const p of parts) {
        const near = Math.hypot(p.mid.x - eye.x, p.mid.z - eye.z) < 34;
        p.near.visible = near;
        p.far.visible = !near;
      }
    },
  };
}
