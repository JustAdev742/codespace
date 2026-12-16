/**
 * Signed-distance-field sculpting and Surface Nets meshing for procedural characters.
 *
 * Characters are described as a few dozen primitives (tapered capsules and ellipsoids) owned
 * by skeleton bones and combined with smooth unions, so shoulders, hips and necks blend the
 * way flesh does instead of intersecting like separate tubes. The field is sampled on a grid
 * and polygonised with Surface Nets (one vertex per surface cell, projected onto the surface
 * along the gradient), which gives an even, smooth mesh with consistent winding.
 *
 * Pure math: no DOM or WebGL, so it runs in tests, workers and Node.
 */

export type Sdf = (x: number, y: number, z: number) => number;

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

export interface GridBounds {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  /** Cell size in metres. */
  cell: number;
}

/** Polynomial smooth minimum (Quilez); k is the blend width in metres. */
export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Smooth subtraction: carve b out of a. */
export function ssub(a: number, b: number, k: number): number {
  return -smin(-a, b, k);
}

/**
 * Tapered capsule from a (radius ra) to b (radius rb). Exact when ra === rb; for the mild
 * tapers of limbs the error is a fraction of a millimetre.
 */
export function capsule(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, ra: number, rb: number): number {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const len2 = bax * bax + bay * bay + baz * baz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / len2)) : 0;
  const dx = pax - bax * t, dy = pay - bay * t, dz = paz - baz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t);
}

/** Parameter of the closest point on segment ab (0..1). */
export function segmentParam(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const len2 = bax * bax + bay * bay + baz * baz;
  if (len2 <= 0) return 0;
  return Math.min(1, Math.max(0, ((px - ax) * bax + (py - ay) * bay + (pz - az) * baz) / len2));
}

/**
 * Axis-aligned ellipsoid (approximate distance, Quilez), optionally rotated about the x axis
 * by `pitch` radians (positive tips the +z end down) and about y by `yaw`.
 */
export function ellipsoid(px: number, py: number, pz: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, pitch = 0, yaw = 0): number {
  let x = px - cx, y = py - cy, z = pz - cz;
  if (yaw !== 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const nx = c * x - s * z;
    z = s * x + c * z;
    x = nx;
  }
  if (pitch !== 0) {
    const c = Math.cos(pitch), s = Math.sin(pitch);
    const ny = c * y - s * z;
    z = s * y + c * z;
    y = ny;
  }
  const k0 = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2);
  const k1 = Math.sqrt((x / (rx * rx)) ** 2 + (y / (ry * ry)) ** 2 + (z / (rz * rz)) ** 2);
  return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
}

/** Rounded box centred at c with half extents h and corner radius r. */
export function roundBox(px: number, py: number, pz: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r: number): number {
  const qx = Math.abs(px - cx) - hx + r, qy = Math.abs(py - cy) - hy + r, qz = Math.abs(pz - cz) - hz + r;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/** Central-difference gradient of an SDF. */
export function gradient(f: Sdf, x: number, y: number, z: number, e: number, out: [number, number, number]): [number, number, number] {
  out[0] = f(x + e, y, z) - f(x - e, y, z);
  out[1] = f(x, y + e, z) - f(x, y - e, z);
  out[2] = f(x, y, z + e) - f(x, y, z - e);
  return out;
}

/**
 * Sample the field on the fine grid. With narrowBand = c > 1 the field is first sampled on a
 * grid c times coarser; fine samples are evaluated exactly only inside coarse cells near the
 * surface and interpolated elsewhere (the sign, which is all meshing needs there, is exact
 * because no surface can lie inside a coarse cell whose corners are all farther than its
 * diagonal from it). This typically skips 80-90% of the evaluations.
 */
export function sampleField(f: Sdf, min: readonly [number, number, number], cell: number, nx: number, ny: number, nz: number, narrowBand: number): Float32Array {
  const field = new Float32Array(nx * ny * nz);
  const idx = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const c = Math.max(1, Math.floor(narrowBand));
  if (c === 1) {
    for (let k = 0; k < nz; k++) {
      const z = min[2] + k * cell;
      for (let j = 0; j < ny; j++) {
        const y = min[1] + j * cell;
        for (let i = 0; i < nx; i++) field[idx(i, j, k)] = f(min[0] + i * cell, y, z);
      }
    }
    return field;
  }
  const cx = Math.ceil((nx - 1) / c) + 1, cy = Math.ceil((ny - 1) / c) + 1, cz = Math.ceil((nz - 1) / c) + 1;
  const coarse = new Float32Array(cx * cy * cz);
  const cidx = (i: number, j: number, k: number) => i + cx * (j + cy * k);
  const cc = cell * c;
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) coarse[cidx(i, j, k)] = f(min[0] + i * cc, min[1] + j * cc, min[2] + k * cc);
  // Active coarse cells: a sign change or any corner within a diagonal of the surface (the
  // fields used here are distance lower bounds, so this is conservative).
  const thr = cc * Math.sqrt(3) * 1.05;
  const active = new Uint8Array((cx - 1) * (cy - 1) * (cz - 1));
  const aidx = (i: number, j: number, k: number) => i + (cx - 1) * (j + (cy - 1) * k);
  for (let k = 0; k < cz - 1; k++) {
    for (let j = 0; j < cy - 1; j++) {
      for (let i = 0; i < cx - 1; i++) {
        let neg = 0, near = false;
        for (let q = 0; q < 8; q++) {
          const v = coarse[cidx(i + (q & 1), j + ((q >> 1) & 1), k + ((q >> 2) & 1))]!;
          if (v < 0) neg++;
          if (Math.abs(v) < thr) near = true;
        }
        if (near || (neg > 0 && neg < 8)) active[aidx(i, j, k)] = 1;
      }
    }
  }
  for (let k = 0; k < nz; k++) {
    const ck = Math.min(cz - 2, Math.floor(k / c)), fk = k / c - ck;
    const z = min[2] + k * cell;
    for (let j = 0; j < ny; j++) {
      const cj = Math.min(cy - 2, Math.floor(j / c)), fj = j / c - cj;
      const y = min[1] + j * cell;
      for (let i = 0; i < nx; i++) {
        const ci = Math.min(cx - 2, Math.floor(i / c)), fi = i / c - ci;
        if (active[aidx(ci, cj, ck)]) {
          field[idx(i, j, k)] = f(min[0] + i * cell, y, z);
          continue;
        }
        const c000 = coarse[cidx(ci, cj, ck)]!, c100 = coarse[cidx(ci + 1, cj, ck)]!;
        const c010 = coarse[cidx(ci, cj + 1, ck)]!, c110 = coarse[cidx(ci + 1, cj + 1, ck)]!;
        const c001 = coarse[cidx(ci, cj, ck + 1)]!, c101 = coarse[cidx(ci + 1, cj, ck + 1)]!;
        const c011 = coarse[cidx(ci, cj + 1, ck + 1)]!, c111 = coarse[cidx(ci + 1, cj + 1, ck + 1)]!;
        const x00 = c000 + (c100 - c000) * fi, x10 = c010 + (c110 - c010) * fi;
        const x01 = c001 + (c101 - c001) * fi, x11 = c011 + (c111 - c011) * fi;
        const y0 = x00 + (x10 - x00) * fj, y1 = x01 + (x11 - x01) * fj;
        field[idx(i, j, k)] = y0 + (y1 - y0) * fk;
      }
    }
  }
  return field;
}

/**
 * Polygonise the zero level set of `f` inside `bounds` with Surface Nets. Triangles wind
 * counter-clockwise seen from outside (positive field), so normals point outward.
 * `projectIterations` Newton steps move each vertex onto the surface for a smoother result.
 */
export function surfaceNets(f: Sdf, bounds: GridBounds, projectIterations = 2, narrowBand = 4): MeshData {
  const { min, max, cell } = bounds;
  const nx = Math.max(2, Math.ceil((max[0] - min[0]) / cell) + 1);
  const ny = Math.max(2, Math.ceil((max[1] - min[1]) / cell) + 1);
  const nz = Math.max(2, Math.ceil((max[2] - min[2]) / cell) + 1);
  const field = sampleField(f, min, cell, nx, ny, nz, narrowBand);
  const idx = (i: number, j: number, k: number) => i + nx * (j + ny * k);

  // One vertex per cell that the surface crosses.
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const cidx = (i: number, j: number, k: number) => i + cx * (j + cy * k);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  // Cube edges as corner index pairs (corner bits: x=1, y=2, z=4).
  const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  for (let k = 0; k < cz; k++) {
    for (let j = 0; j < cy; j++) {
      for (let i = 0; i < cx; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = field[idx(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]!;
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let e = 0; e < 24; e += 2) {
          const a = EDGES[e]!, b = EDGES[e + 1]!;
          const va = corner[a]!, vb = corner[b]!;
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += (a & 1) + (((b & 1) - (a & 1)) * t);
          sy += ((a >> 1) & 1) + ((((b >> 1) & 1) - ((a >> 1) & 1)) * t);
          sz += ((a >> 2) & 1) + ((((b >> 2) & 1) - ((a >> 2) & 1)) * t);
          n++;
        }
        cellVert[cidx(i, j, k)] = pos.length / 3;
        pos.push(min[0] + (i + sx / n) * cell, min[1] + (j + sy / n) * cell, min[2] + (k + sz / n) * cell);
      }
    }
  }

  // Quads around every grid edge with a sign change.
  const tri: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) tri.push(a, d, c, a, c, b);
    else tri.push(a, b, c, a, c, d);
  };
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const v0 = field[idx(i, j, k)]!;
        const inside = v0 < 0;
        // x edge: cells (i, j-1..j, k-1..k)
        if (i < cx && j > 0 && k > 0 && j < cy && k < cz) {
          const v1 = field[idx(i + 1, j, k)]!;
          if (inside !== v1 < 0) quad(cellVert[cidx(i, j - 1, k - 1)]!, cellVert[cidx(i, j, k - 1)]!, cellVert[cidx(i, j, k)]!, cellVert[cidx(i, j - 1, k)]!, !inside);
        }
        // y edge: cells (i-1..i, j, k-1..k)
        if (j < cy && i > 0 && k > 0 && i < cx && k < cz) {
          const v1 = field[idx(i, j + 1, k)]!;
          if (inside !== v1 < 0) quad(cellVert[cidx(i - 1, j, k - 1)]!, cellVert[cidx(i - 1, j, k)]!, cellVert[cidx(i, j, k)]!, cellVert[cidx(i, j, k - 1)]!, !inside);
        }
        // z edge: cells (i-1..i, j-1..j, k)
        if (k < cz && i > 0 && j > 0 && i < cx && j < cy) {
          const v1 = field[idx(i, j, k + 1)]!;
          if (inside !== v1 < 0) quad(cellVert[cidx(i - 1, j - 1, k)]!, cellVert[cidx(i, j - 1, k)]!, cellVert[cidx(i, j, k)]!, cellVert[cidx(i - 1, j, k)]!, !inside);
        }
      }
    }
  }

  const positions = new Float32Array(pos);
  const normals = new Float32Array(positions.length);
  const g: [number, number, number] = [0, 0, 0];
  const e = cell * 0.25;
  for (let v = 0; v < positions.length; v += 3) {
    let x = positions[v]!, y = positions[v + 1]!, z = positions[v + 2]!;
    for (let it = 0; it < projectIterations; it++) {
      const d = f(x, y, z);
      gradient(f, x, y, z, e, g);
      const gl2 = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      if (gl2 < 1e-12) break;
      // gradient was computed with step 2e: scale to a unit-length estimate.
      const s = (d * 2 * e) / gl2;
      const mx = g[0] * s, my = g[1] * s, mz = g[2] * s;
      // Never move a vertex out of its neighbourhood (keeps thin features stable).
      const m = Math.sqrt(mx * mx + my * my + mz * mz);
      const lim = m > cell * 0.75 ? (cell * 0.75) / m : 1;
      x -= mx * lim;
      y -= my * lim;
      z -= mz * lim;
    }
    positions[v] = x;
    positions[v + 1] = y;
    positions[v + 2] = z;
    gradient(f, x, y, z, e, g);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    normals[v] = g[0] / l;
    normals[v + 1] = g[1] / l;
    normals[v + 2] = g[2] / l;
  }
  return { positions, normals, indices: new Uint32Array(tri) };
}
