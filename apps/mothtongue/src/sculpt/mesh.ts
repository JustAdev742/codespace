// Turns blended volumes into one seamless skin, and bakes soft shade, colour and bones into it.
//
// The method is naive surface nets: walk a grid, find where the distance changes sign, put one vertex
// in each such cell and join neighbours. Then every vertex is nudged on to the true surface.

import * as THREE from 'three';
import { LAYER, laid, wayOf } from '../render/textures.ts';
import type { Field, Lump, P3, Skin } from './shape.ts';

export interface Skinned {
  position: number[];
  normal: number[];
  color: number[];
  surf: number[];
  bake: number[];
  skinIndex: number[];
  skinWeight: number[];
  index: number[];
}

export const empty = (): Skinned => ({ position: [], normal: [], color: [], surf: [], bake: [], skinIndex: [], skinWeight: [], index: [] });

export interface SculptOptions {
  /** Size of one cell of clay, in metres. */
  cell: number;
  min: P3;
  max: P3;
  /** Everything that can shade this, when that is more than the thing itself. */
  shade?: readonly Block[];
  /** Bone influence spreads this far, in metres. */
  melt?: number;
  /** Skip colour and shade, for shapes that only cast shadows. */
  plain?: boolean;
  /** Changes a finished vertex colour: position, normal, colour in place. */
  tone?: (p: P3, n: P3, c: [number, number, number]) => void;
}

const BLOCK = 6;

/** A sculpture measured on a grid, before it has a skin. */
export interface Block {
  lumps: readonly Lump[];
  h: number;
  o: readonly [number, number, number];
  n: readonly [number, number, number];
  field: Float32Array;
  near: (Lump[] | null)[];
  blocks: readonly [number, number];
}

/** Distance read back off the grid. Right near the surface, and at least the right sign elsewhere. */
function read(b: Block, x: number, y: number, z: number): number {
  const fx = (x - b.o[0]) / b.h;
  const fy = (y - b.o[1]) / b.h;
  const fz = (z - b.o[2]) / b.h;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const k = Math.floor(fz);
  const [nx, ny, nz] = b.n;
  if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return 1;
  const u = fx - i;
  const v = fy - j;
  const w = fz - k;
  const q = (k * ny + j) * nx + i;
  const f = b.field;
  const up = nx;
  const deep = nx * ny;
  const a = (f[q] as number) * (1 - u) + (f[q + 1] as number) * u;
  const c = (f[q + up] as number) * (1 - u) + (f[q + up + 1] as number) * u;
  const d = (f[q + deep] as number) * (1 - u) + (f[q + deep + 1] as number) * u;
  const e = (f[q + deep + up] as number) * (1 - u) + (f[q + deep + up + 1] as number) * u;
  return (a * (1 - v) + c * v) * (1 - w) + (d * (1 - v) + e * v) * w;
}

function combine(list: readonly Lump[], x: number, y: number, z: number): number {
  let d = 1e3;
  for (const l of list) {
    if (l.dab) continue;
    const e = l.d(x, y, z);
    const k = l.k;
    if (l.cut) {
      const n = -e;
      const h = k > 0 ? Math.max(k - Math.abs(d - n), 0) / k : 0;
      d = Math.max(d, n) + h * h * k * 0.25;
    } else {
      const h = k > 0 ? Math.max(k - Math.abs(d - e), 0) / k : 0;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
  }
  return d;
}

/** The whole sculpture as one distance. */
export const fieldOf = (list: readonly Lump[]): Field => (x, y, z) => combine(list, x, y, z);

export function measure(lumps: readonly Lump[], o: Pick<SculptOptions, 'cell' | 'min' | 'max'>): Block | null {
  const h = o.cell;
  // Tighten the box around whatever is really in it.
  const rough = Math.max(h * 3, 0.07);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let z = o.min[2]; z <= o.max[2] + rough; z += rough)
    for (let y = o.min[1]; y <= o.max[1] + rough; y += rough)
      for (let x = o.min[0]; x <= o.max[0] + rough; x += rough) {
        if (Math.abs(combine(lumps, x, y, z)) > rough * 1.6) continue;
        const p = [x, y, z];
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a] as number, p[a] as number);
          hi[a] = Math.max(hi[a] as number, p[a] as number);
        }
      }
  if (lo[0] === Infinity) return null;
  const pad = rough + h * 2;
  const ox = Math.max((lo[0] as number) - pad, o.min[0] - h);
  const oy = Math.max((lo[1] as number) - pad, o.min[1] - h);
  const oz = Math.max((lo[2] as number) - pad, o.min[2] - h);
  const nx = Math.ceil((Math.min((hi[0] as number) + pad, o.max[0] + h) - ox) / h) + 1;
  const ny = Math.ceil((Math.min((hi[1] as number) + pad, o.max[1] + h) - oy) / h) + 1;
  const nz = Math.ceil((Math.min((hi[2] as number) + pad, o.max[2] + h) - oz) / h) + 1;
  const at = (i: number, j: number, k: number): number => (k * ny + j) * nx + i;
  const field = new Float32Array(nx * ny * nz).fill(1);

  const near: (Lump[] | null)[] = [];
  const bx = Math.ceil(nx / BLOCK);
  const by = Math.ceil(ny / BLOCK);
  const bz = Math.ceil(nz / BLOCK);
  const reach = BLOCK * h * 0.87;
  for (let c = 0; c < bz; c++)
    for (let b = 0; b < by; b++)
      for (let a = 0; a < bx; a++) {
        const cx = ox + (a + 0.5) * BLOCK * h;
        const cy = oy + (b + 0.5) * BLOCK * h;
        const cz = oz + (c + 0.5) * BLOCK * h;
        const some = lumps.filter((l) => l.d(cx, cy, cz) < reach * 1.45 + l.k + h * 2);
        const i1 = Math.min(nx, (a + 1) * BLOCK);
        const j1 = Math.min(ny, (b + 1) * BLOCK);
        const k1 = Math.min(nz, (c + 1) * BLOCK);
        const mid = some.some((l) => !l.cut && !l.dab) ? combine(some, cx, cy, cz) : 1;
        const far = Math.abs(mid) > reach * 1.75;
        near.push(far ? null : some);
        for (let k = c * BLOCK; k < k1; k++)
          for (let j = b * BLOCK; j < j1; j++)
            for (let i = a * BLOCK; i < i1; i++) field[at(i, j, k)] = far ? Math.sign(mid) : combine(some, ox + i * h, oy + j * h, oz + k * h);
      }

  return { lumps, h, o: [ox, oy, oz], n: [nx, ny, nz], field, near, blocks: [bx, by] };
}

export function sculpt(lumps: readonly Lump[], o: SculptOptions, out: Skinned = empty()): Skinned {
  const b = measure(lumps, o);
  return b ? cover(b, o, out) : out;
}

/** Whether where one of these stops and the other starts is an edge, and not just somebody's cheek going pink. */
function apart(a: Skin, b: Skin): boolean {
  if (a === b) return false;
  if (a.layer !== b.layer) return true;
  if (a.layer === 'clay') return false;
  let [off, all] = [0, 0.02];
  for (let i = 0 as 0 | 1 | 2; i < 3; i++) {
    off += Math.abs(a.color[i] - b.color[i]);
    all += a.color[i] + b.color[i];
  }
  return off > all * 0.16;
}
/** How much of the light doesn't get into the fold where one thing goes under another. */
const FOLD = 0.74;

/** Puts the skin on. */
export function cover(block: Block, o: SculptOptions, out: Skinned = empty()): Skinned {
  const { lumps, h, field, near } = block;
  const [ox, oy, oz] = block.o;
  const [nx, ny, nz] = block.n;
  const [bx, by] = block.blocks;
  const at = (i: number, j: number, k: number): number => (k * ny + j) * nx + i;

  // One vertex for each cell the surface passes through.
  const cellAt = new Int32Array(nx * ny * nz).fill(-1);
  const base = out.position.length / 3;
  const from = out.index.length;
  let count = 0;
  const px: number[] = [];
  const homes: Lump[][] = [];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) if ((field[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] as number) < 0) inside++;
        if (inside === 0 || inside === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (let e = 0; e < 12; e++) {
          const axis = e >> 2;
          const u = e & 1;
          const v = (e >> 1) & 1;
          const c0 = axis === 0 ? [0, u, v] : axis === 1 ? [u, 0, v] : [u, v, 0];
          const c1 = axis === 0 ? [1, u, v] : axis === 1 ? [u, 1, v] : [u, v, 1];
          const f0 = field[at(i + (c0[0] as number), j + (c0[1] as number), k + (c0[2] as number))] as number;
          const f1 = field[at(i + (c1[0] as number), j + (c1[1] as number), k + (c1[2] as number))] as number;
          if (f0 < 0 === f1 < 0) continue;
          const t = f0 / (f0 - f1);
          sx += (c0[0] as number) + ((c1[0] as number) - (c0[0] as number)) * t;
          sy += (c0[1] as number) + ((c1[1] as number) - (c0[1] as number)) * t;
          sz += (c0[2] as number) + ((c1[2] as number) - (c0[2] as number)) * t;
          n++;
        }
        px.push(ox + (i + sx / n) * h, oy + (j + sy / n) * h, oz + (k + sz / n) * h);
        const home = near[(Math.floor(k / BLOCK) * by + Math.floor(j / BLOCK)) * bx + Math.floor(i / BLOCK)];
        homes.push(home ?? (lumps as Lump[]));
        cellAt[at(i, j, k)] = base + count++;
      }

  // Join them up.
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const f = field[at(i, j, k)] as number;
        for (let axis = 0; axis < 3; axis++) {
          const g = field[at(i + (axis === 0 ? 1 : 0), j + (axis === 1 ? 1 : 0), k + (axis === 2 ? 1 : 0))] as number;
          if (f < 0 === g < 0) continue;
          const u = axis === 0 ? [0, 1, 0] : axis === 1 ? [0, 0, 1] : [1, 0, 0];
          const v = axis === 0 ? [0, 0, 1] : axis === 1 ? [1, 0, 0] : [0, 1, 0];
          const c = (a: number, b: number): number =>
            cellAt[at(i - a * (u[0] as number) - b * (v[0] as number), j - a * (u[1] as number) - b * (v[1] as number), k - a * (u[2] as number) - b * (v[2] as number))] as number;
          const p0 = c(1, 1);
          const p1 = c(0, 1);
          const p2 = c(0, 0);
          const p3 = c(1, 0);
          if (p0 < 0 || p1 < 0 || p2 < 0 || p3 < 0) continue;
          // Split along the shorter diagonal, which follows folds better.
          const dist = (a: number, b: number): number => {
            const s = (a - base) * 3;
            const t = (b - base) * 3;
            return ((px[s] as number) - (px[t] as number)) ** 2 + ((px[s + 1] as number) - (px[t + 1] as number)) ** 2 + ((px[s + 2] as number) - (px[t + 2] as number)) ** 2;
          };
          const cut = dist(p0, p2) <= dist(p1, p3);
          const tris = cut ? [p0, p1, p2, p0, p2, p3] : [p1, p2, p3, p1, p3, p0];
          if (f < 0) out.index.push(...tris);
          else out.index.push(tris[0] as number, tris[2] as number, tris[1] as number, tris[3] as number, tris[5] as number, tris[4] as number);
        }
      }

  const e = h * 0.35;
  const shade = o.shade ?? [block];
  const melt = o.melt ?? 0.035;
  /** One corner of it, moved on to the surface; and what it turned out to be made of, unless that was known. */
  const corner = (list: readonly Lump[], x: number, y: number, z: number, known: Skin | null): Skin => {
    let gx = 0;
    let gy = 0;
    let gz = 0;
    for (let pass = 0; pass < 2; pass++) {
      gx = combine(list, x + e, y, z) - combine(list, x - e, y, z);
      gy = combine(list, x, y + e, z) - combine(list, x, y - e, z);
      gz = combine(list, x, y, z + e) - combine(list, x, y, z - e);
      const len = Math.hypot(gx, gy, gz) || 1;
      const slope = len / (2 * e);
      gx /= len;
      gy /= len;
      gz /= len;
      if (pass === 1) break;
      const d = combine(list, x, y, z) / Math.max(slope, 0.4);
      const move = Math.max(-h * 0.6, Math.min(h * 0.6, d));
      x -= gx * move;
      y -= gy * move;
      z -= gz * move;
    }
    out.position.push(x, y, z);
    out.normal.push(gx, gy, gz);

    // Whose clay is this?
    let least = Infinity;
    let owner: Lump | null = null;
    const ds: number[] = [];
    for (const l of list) {
      const d = l.cut || l.dab ? Infinity : l.d(x, y, z);
      ds.push(d);
      if (d < least) {
        least = d;
        owner = l;
      }
    }
    const skin = known ?? (owner as unknown as Lump).skin;
    const bones = new Map<number, number>();
    let r = 0;
    let g = 0;
    let b = 0;
    let sum = 0;
    list.forEach((l, i) => {
      const d = ds[i] as number;
      if (d === Infinity) return;
      const w = Math.exp(-(d - least) / melt);
      if (w > 0.02) {
        const give = (bone: number, share: number): void => {
          if (share * w > 0.004) bones.set(bone, Math.max(bones.get(bone) ?? 0, share * w));
        };
        if (l.bones) l.bones(x, y, z, give);
        else give(l.bone, 1);
      }
      const c = apart(skin, l.skin) ? 0 : Math.exp(-(d - least) / 0.0022) + (known === l.skin ? 1e-9 : 0);
      r += l.skin.color[0] * c;
      g += l.skin.color[1] * c;
      b += l.skin.color[2] * c;
      sum += c;
    });
    const top = [...bones].sort((a, c) => c[1] - a[1]).slice(0, 4);
    const total = top.reduce((a, c) => a + c[1], 0) || 1;
    for (let i = 0; i < 4; i++) {
      out.skinIndex.push(top[i]?.[0] ?? 0);
      out.skinWeight.push((top[i]?.[1] ?? 0) / total);
    }
    if (o.plain) return skin;
    const col: [number, number, number] = [r / sum, g / sum, b / sum];
    if (known) for (let i = 0; i < 3; i++) col[i] = (col[i] as number) * FOLD;
    let surf = skin;
    for (const l of list) {
      if (!l.dab) continue;
      const t = Math.max(0, Math.min(1, 0.5 - l.d(x, y, z) / (h * 0.7)));
      if (t <= 0) continue;
      for (let i = 0; i < 3; i++) col[i] = (col[i] as number) + ((l.skin.color[i as 0 | 1 | 2] as number) - (col[i] as number)) * t;
      if (t > 0.5) surf = l.skin;
    }
    // Soft shade: how much of the way out from here is blocked by the thing itself.
    let dark = 0;
    let weight = 0.52;
    for (const far of [0.018, 0.045, 0.1, 0.2, 0.36]) {
      let d = far;
      for (const s of shade) d = Math.min(d, read(s, x + gx * far, y + gy * far, z + gz * far));
      dark += (Math.max(0, far - Math.max(d, 0)) / far) * weight;
      weight *= 0.72;
    }
    const ao = Math.max(0.04, 1 - dark * 0.62) ** 1.35;
    // Edges are rubbed pale, creases hold dirt.
    const deep = combine(list, x - gx * 0.03, y - gy * 0.03, z - gz * 0.03);
    const worn = Math.max(-0.45, Math.min(0.55, (deep + 0.03) / 0.03));
    for (let i = 0; i < 3; i++) col[i] = (col[i] as number) * (1 + worn * 0.55) * (0.62 + 0.38 * ao);
    o.tone?.([x, y, z], [gx, gy, gz], col);
    out.color.push(...col);
    out.surf.push(laid(LAYER[surf.layer], surf.way), surf.scale, surf.rough, surf.fuzz);
    out.bake.push(ao, surf.glow ?? 0);
    return skin;
  };
  const made: Skin[] = [];
  for (let v = 0; v < count; v++) made.push(corner(homes[v] as Lump[], px[v * 3] as number, px[v * 3 + 1] as number, px[v * 3 + 2] as number, null));
  if (!o.plain) hem(out, from, base, made, homes, corner);
  return out;
}

/**
 * Cuts every triangle that has two things in it along the line where the one stops and the other starts, so that where a
 * scarf ends there is an end of a scarf.
 */
function hem(out: Skinned, from: number, base: number, made: readonly Skin[], homes: readonly Lump[][], corner: (list: readonly Lump[], x: number, y: number, z: number, known: Skin | null) => Skin): void {
  const n = made.length;
  /** How far off the nearest of whatever this is made of is. */
  const off = (list: readonly Lump[], s: Skin, p: P3): number => {
    let d = 0.2;
    for (const l of list) if (!l.cut && !l.dab && !apart(l.skin, s)) d = Math.min(d, l.d(p[0], p[1], p[2]));
    return d;
  };
  const at = (v: number): P3 => [out.position[(base + v) * 3] as number, out.position[(base + v) * 3 + 1] as number, out.position[(base + v) * 3 + 2] as number];
  const cuts = new Map<number, readonly [number, number]>();
  /** The two corners there are on the line between these two: this one's, and then the other one's. */
  const cut = (a: number, b: number): readonly [number, number] => {
    if (a > b) {
      const [q, p] = cut(b, a);
      return [p, q];
    }
    const key = a * n + b;
    const had = cuts.get(key);
    if (had) return had;
    const [sa, sb] = [made[a] as Skin, made[b] as Skin];
    const list = homes[a] === homes[b] ? (homes[a] as Lump[]) : [...new Set([...(homes[a] as Lump[]), ...(homes[b] as Lump[])])];
    const [p, q] = [at(a), at(b)];
    const mid = (t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    const more = (t: number): number => off(list, sb, mid(t)) - off(list, sa, mid(t));
    let [lo, hi, low, high] = [0, 1, more(0), more(1)];
    let t = 0.5;
    if (low > 0 && high < 0)
      for (let i = 0; i < 3; i++) {
        t = lo + ((hi - lo) * low) / (low - high);
        const m = more(t);
        if (m > 0) [lo, low] = [t, m];
        else [hi, high] = [t, m];
      }
    t = Math.max(0.04, Math.min(0.96, t));
    const m = mid(t);
    const first = out.position.length / 3;
    corner(list, m[0], m[1], m[2], sa);
    corner(list, m[0], m[1], m[2], sb);
    const pair = [first, first + 1] as const;
    cuts.set(key, pair);
    return pair;
  };
  const was = out.index.splice(from);
  for (let i = 0; i < was.length; i += 3) {
    const v = [(was[i] as number) - base, (was[i + 1] as number) - base, (was[i + 2] as number) - base] as const;
    const s = v.map((k) => made[k] as Skin) as [Skin, Skin, Skin];
    const [ab, bc, ca] = [apart(s[0], s[1]), apart(s[1], s[2]), apart(s[2], s[0])];
    if (!ab && !bc && !ca) {
      out.index.push(base + v[0], base + v[1], base + v[2]);
      continue;
    }
    // Whichever one of them is on its own goes first.
    const lone = ab && ca && !bc ? 0 : ab && bc && !ca ? 1 : bc && ca && !ab ? 2 : -1;
    if (lone !== -1) {
      const [a, b, c] = [v[lone] as number, v[(lone + 1) % 3] as number, v[(lone + 2) % 3] as number];
      const [pa, pb] = cut(a, b);
      const [qa, qc] = cut(a, c);
      out.index.push(base + a, pa, qa, pb, base + b, base + c, pb, base + c, qc);
      continue;
    }
    // Three things meet, or two that aren't very different from what is between them.
    if (!(ab && bc && ca)) {
      out.index.push(base + v[0], base + v[1], base + v[2]);
      continue;
    }
    const m = [0, 1, 2].map((k) => (at(v[0])[k] as number) / 3 + (at(v[1])[k] as number) / 3 + (at(v[2])[k] as number) / 3) as unknown as P3;
    const list = [...new Set(v.flatMap((k) => homes[k] as Lump[]))];
    const first = out.position.length / 3;
    for (const k of s) corner(list, m[0], m[1], m[2], k);
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [v[k] as number, v[(k + 1) % 3] as number, v[(k + 2) % 3] as number];
      out.index.push(base + a, cut(a, b)[0], first + k, base + a, first + k, cut(a, c)[0]);
    }
  }
}

/** Ready for the graphics card. */
export function toGeometry(s: Skinned, skinned = true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const f = (name: string, list: number[], n: number): void => {
    if (list.length > 0) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(list), n));
  };
  f('position', s.position, 3);
  f('normal', s.normal, 3);
  f('color', s.color, 3);
  f('aSurf', s.surf, 4);
  f('aBake', s.bake, 2);
  if (skinned) {
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(s.skinIndex), 4));
    f('skinWeight', s.skinWeight, 4);
  }
  g.setIndex(s.position.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(s.index), 1) : new THREE.BufferAttribute(new Uint16Array(s.index), 1));
  return g;
}

/** Moves, turns and scales something already sculpted, and adds it to something else. */
export function place(from: Skinned, into: Skinned, at: P3, yaw = 0, size: number | P3 = 1, lighter = 1, bone?: number): void {
  const [sx, sy, sz] = typeof size === 'number' ? [size, size, size] : size;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const base = into.position.length / 3;
  const n = from.position.length / 3;
  for (let i = 0; i < n; i++) {
    const x = (from.position[i * 3] as number) * sx;
    const y = (from.position[i * 3 + 1] as number) * sy;
    const z = (from.position[i * 3 + 2] as number) * sz;
    into.position.push(at[0] + x * c + z * s, at[1] + y, at[2] - x * s + z * c);
    const nx = (from.normal[i * 3] as number) / sx;
    const ny = (from.normal[i * 3 + 1] as number) / sy;
    const nz = (from.normal[i * 3 + 2] as number) / sz;
    const l = Math.hypot(nx, ny, nz) || 1;
    into.normal.push((nx * c + nz * s) / l, ny / l, (-nx * s + nz * c) / l);
    for (let k = 0; k < 3; k++) into.color.push((from.color[i * 3 + k] as number) * lighter);
    const w = wayOf(from.surf[i * 4] as number);
    into.surf.push(w ? laid(Math.floor(from.surf[i * 4] as number), [w[0] * c + w[2] * s, w[1], w[2] * c - w[0] * s]) : (from.surf[i * 4] as number));
    for (let k = 1; k < 4; k++) into.surf.push(from.surf[i * 4 + k] as number);
    into.bake.push(from.bake[i * 2] as number, from.bake[i * 2 + 1] as number);
    for (let k = 0; k < 4; k++) {
      into.skinIndex.push(bone === undefined ? (from.skinIndex[i * 4 + k] as number) : k === 0 ? bone : 0);
      into.skinWeight.push(bone === undefined ? (from.skinWeight[i * 4 + k] as number) : k === 0 ? 1 : 0);
    }
  }
  for (const i of from.index) into.index.push(base + i);
}
