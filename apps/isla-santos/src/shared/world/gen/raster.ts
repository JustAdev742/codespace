/**
 * Raster helpers for world generation: a vertex-centred grid description, smooth sampling
 * (bilinear and uniform cubic B-spline), scanline polygon filling, an exact Euclidean
 * distance transform and separable blurs. All pure TypeScript on typed arrays.
 *
 * Grid convention: sample (ix, iz) sits at world (x0 + ix·cell, z0 + iz·cell); the grid
 * covers [x0, x0 + (nx-1)·cell] × [z0, z0 + (nz-1)·cell] inclusive.
 */
import type { Polygon } from '../../math/geom2d';

export interface GridSpec {
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  readonly nx: number;
  readonly nz: number;
}

export function makeGridSpec(minX: number, minZ: number, maxX: number, maxZ: number, cell: number): GridSpec {
  const nx = Math.ceil((maxX - minX) / cell) + 1;
  const nz = Math.ceil((maxZ - minZ) / cell) + 1;
  return { x0: minX, z0: minZ, cell, nx, nz };
}

type NumArray = Float32Array | Float64Array | Uint8Array | Int16Array | Uint16Array;

/** Bilinear sample with clamped edges. `scale` converts stored values (e.g. 1/255 for bytes). */
export function sampleBilinear(g: GridSpec, data: NumArray, x: number, z: number, scale = 1): number {
  let gx = (x - g.x0) / g.cell;
  let gz = (z - g.z0) / g.cell;
  const mx = g.nx - 1, mz = g.nz - 1;
  if (gx < 0) gx = 0; else if (gx > mx) gx = mx;
  if (gz < 0) gz = 0; else if (gz > mz) gz = mz;
  let ix = Math.floor(gx), iz = Math.floor(gz);
  if (ix >= mx) ix = mx - 1;
  if (iz >= mz) iz = mz - 1;
  const fx = gx - ix, fz = gz - iz;
  const i = iz * g.nx + ix;
  const a = data[i]!, b = data[i + 1]!, c = data[i + g.nx]!, d = data[i + g.nx + 1]!;
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * scale;
}

/**
 * Uniform cubic B-spline sample (C2-continuous, never overshoots — important next to cliffs
 * and quay walls where Catmull–Rom would ring). Slightly smooths features under ~2 cells.
 */
export function sampleBspline(g: GridSpec, data: Float32Array, x: number, z: number): number {
  const gx = (x - g.x0) / g.cell;
  const gz = (z - g.z0) / g.cell;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const fx2 = fx * fx, fx3 = fx2 * fx;
  const fz2 = fz * fz, fz3 = fz2 * fz;
  const wx0 = (1 - 3 * fx + 3 * fx2 - fx3) / 6;
  const wx1 = (4 - 6 * fx2 + 3 * fx3) / 6;
  const wx2 = (1 + 3 * fx + 3 * fx2 - 3 * fx3) / 6;
  const wx3 = fx3 / 6;
  const wz0 = (1 - 3 * fz + 3 * fz2 - fz3) / 6;
  const wz1 = (4 - 6 * fz2 + 3 * fz3) / 6;
  const wz2 = (1 + 3 * fz + 3 * fz2 - 3 * fz3) / 6;
  const wz3 = fz3 / 6;
  const nx = g.nx, mx = nx - 1, mz = g.nz - 1;
  const x0 = ix - 1 < 0 ? 0 : ix - 1 > mx ? mx : ix - 1;
  const x1 = ix < 0 ? 0 : ix > mx ? mx : ix;
  const x2 = ix + 1 < 0 ? 0 : ix + 1 > mx ? mx : ix + 1;
  const x3 = ix + 2 < 0 ? 0 : ix + 2 > mx ? mx : ix + 2;
  let sum = 0;
  for (let k = 0; k < 4; k++) {
    let zi = iz - 1 + k;
    zi = zi < 0 ? 0 : zi > mz ? mz : zi;
    const row = zi * nx;
    const wz = k === 0 ? wz0 : k === 1 ? wz1 : k === 2 ? wz2 : wz3;
    sum += wz * (wx0 * data[row + x0]! + wx1 * data[row + x1]! + wx2 * data[row + x2]! + wx3 * data[row + x3]!);
  }
  return sum;
}

/**
 * Scanline-fill a polygon into a grid: every sample whose position lies inside the polygon
 * (even–odd rule, same as geom2d.pointInPolygon) gets `value`. O(rows · edges + filled).
 */
export function fillPolygon(g: GridSpec, out: NumArray, poly: Polygon, value: number): void {
  let minZ = Infinity, maxZ = -Infinity;
  for (const p of poly) {
    if (p[1] < minZ) minZ = p[1];
    if (p[1] > maxZ) maxZ = p[1];
  }
  const iz0 = Math.max(0, Math.ceil((minZ - g.z0) / g.cell));
  const iz1 = Math.min(g.nz - 1, Math.floor((maxZ - g.z0) / g.cell));
  const xs: number[] = [];
  const n = poly.length;
  for (let iz = iz0; iz <= iz1; iz++) {
    const z = g.z0 + iz * g.cell;
    xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const zi = poly[i]![1], zj = poly[j]![1];
      if (zi > z !== zj > z) {
        const xi = poly[i]![0], xj = poly[j]![0];
        xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi);
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      // pointInPolygon uses x < crossing, i.e. inside for crossing-left < x < crossing-right.
      const ixa = Math.max(0, Math.floor((xs[k]! - g.x0) / g.cell) + 1);
      const ixb = Math.min(g.nx - 1, Math.ceil((xs[k + 1]! - g.x0) / g.cell) - 1);
      const row = iz * g.nx;
      for (let ix = ixa; ix <= ixb; ix++) out[row + ix] = value;
    }
  }
}

const EDT_INF = 1e20;

/** 1D squared distance transform (Felzenszwalb & Huttenlocher). f, d: length n; v, zz scratch. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, zz: Float64Array): void {
  let k = 0;
  v[0] = 0;
  zz[0] = -EDT_INF;
  zz[1] = EDT_INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= zz[k]!) {
      k--;
      s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    zz[k] = s;
    zz[k + 1] = EDT_INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (zz[k + 1]! < q) k++;
    const dq = q - v[k]!;
    d[q] = dq * dq + f[v[k]!]!;
  }
}

/**
 * Exact Euclidean distance (in metres) from every sample to the nearest sample where
 * `isFeature(i)` is true. Returns Float32Array (Infinity-free: capped at 1e6 m).
 */
export function distanceTransform(g: GridSpec, isFeature: (i: number) => boolean): Float32Array {
  const { nx, nz } = g;
  const n = Math.max(nx, nz);
  const f = new Float64Array(n), d = new Float64Array(n), zz = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const tmp = new Float64Array(nx * nz);
  // Columns.
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) f[iz] = isFeature(iz * nx + ix) ? 0 : EDT_INF;
    edt1d(f, nz, d, v, zz);
    for (let iz = 0; iz < nz; iz++) tmp[iz * nx + ix] = d[iz]!;
  }
  // Rows.
  const out = new Float32Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) {
    const row = iz * nx;
    for (let ix = 0; ix < nx; ix++) f[ix] = tmp[row + ix]!;
    edt1d(f, nx, d, v, zz);
    for (let ix = 0; ix < nx; ix++) out[row + ix] = Math.min(1e6, Math.sqrt(d[ix]!) * g.cell);
  }
  return out;
}

/** In-place separable box blur, `passes` times (3 passes ≈ Gaussian). Radius in samples. */
export function boxBlur(data: Float32Array, nx: number, nz: number, radius: number, passes = 3): void {
  if (radius < 1) return;
  const tmp = new Float32Array(Math.max(nx, nz));
  const r = Math.floor(radius);
  const inv = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let iz = 0; iz < nz; iz++) {
      const row = iz * nx;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += data[row + Math.min(nx - 1, Math.max(0, k))]!;
      for (let ix = 0; ix < nx; ix++) {
        tmp[ix] = acc * inv;
        const add = Math.min(nx - 1, ix + r + 1), sub = Math.max(0, ix - r);
        acc += data[row + add]! - data[row + sub]!;
      }
      for (let ix = 0; ix < nx; ix++) data[row + ix] = tmp[ix]!;
    }
    for (let ix = 0; ix < nx; ix++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += data[Math.min(nz - 1, Math.max(0, k)) * nx + ix]!;
      for (let iz = 0; iz < nz; iz++) {
        tmp[iz] = acc * inv;
        const add = Math.min(nz - 1, iz + r + 1), sub = Math.max(0, iz - r);
        acc += data[add * nx + ix]! - data[sub * nx + ix]!;
      }
      for (let iz = 0; iz < nz; iz++) data[iz * nx + ix] = tmp[iz]!;
    }
  }
}

/** Quantise a [0, 1] float field into bytes. */
export function toBytes(src: Float32Array, scale = 255): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const v = Math.round(src[i]! * scale);
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}
