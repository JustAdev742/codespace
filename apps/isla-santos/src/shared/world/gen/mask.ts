/**
 * Land-use mask: one byte of flags per 8 m cell over the whole map, rasterised once from the
 * spec polygons (coastline, islands, water bodies, zones). Road routing and street clipping ask
 * "may a road go here?" hundreds of thousands of times; a raster lookup answers in a few
 * nanoseconds instead of a point-in-polygon walk over every zone.
 *
 * The raster is approximate (cell-sized); anything that must be exact (lots and buildings
 * against water and parks) re-checks the real polygons. The NEAR_WATER band is dilated so
 * streets clipped on the raster still stop short of the true shoreline.
 */
import { clamp } from '../../math/geom2d';
import type { MapSpec, ZoneSpec } from '../spec';
import { fillPolygon, makeGridSpec, type GridSpec } from './raster';

export const M_LAND = 1 << 0;
/** Within ~2 cells of any water (sea, harbor, lake...), including the water itself. */
export const M_NEAR_WATER = 1 << 1;
export const M_PARK = 1 << 2;
export const M_BEACH = 1 << 3;
/** Airfield, port yards, rail yards, wetland reserve, dam: no ordinary streets. */
export const M_RESTRICTED = 1 << 4;
export const M_PLAZA = 1 << 5;
/** Inland lake/reservoir water (surface above sea level). */
export const M_LAKE = 1 << 6;

const RESTRICTED_KINDS: ReadonlySet<ZoneSpec['kind']> = new Set(['airport', 'port', 'rail_yard', 'wetlands', 'dam']);
const PARK_KINDS: ReadonlySet<ZoneSpec['kind']> = new Set(['park', 'golf', 'campus', 'cemetery']);

export class LandMask {
  readonly grid: GridSpec;
  readonly bits: Uint8Array;

  constructor(spec: MapSpec, cell = 8, waterBand = 2) {
    const b = spec.bounds;
    const g = makeGridSpec(b.minX, b.minZ, b.maxX, b.maxZ, cell);
    this.grid = g;
    const land = new Uint8Array(g.nx * g.nz);
    fillPolygon(g, land, spec.coastline, 1);
    const lake = new Uint8Array(g.nx * g.nz);
    for (const w of spec.waterBodies) {
      fillPolygon(g, land, w.polygon, 0);
      if (w.surface > 1) fillPolygon(g, lake, w.polygon, 1);
    }
    for (const isl of spec.islands) fillPolygon(g, land, isl.polygon, 1);
    const bits = new Uint8Array(g.nx * g.nz);
    for (let i = 0; i < bits.length; i++) bits[i] = land[i] ? M_LAND : 0;
    // Water band: dilate "not land" by `waterBand` cells (Chebyshev).
    const water = new Uint8Array(g.nx * g.nz);
    for (let i = 0; i < water.length; i++) water[i] = land[i] ? 0 : 1;
    const dil = dilate(water, g.nx, g.nz, waterBand);
    for (let i = 0; i < bits.length; i++) {
      if (dil[i]) bits[i] |= M_NEAR_WATER;
      if (lake[i]) bits[i] |= M_LAKE;
    }
    const tmp = new Uint8Array(g.nx * g.nz);
    for (const zn of spec.zones) {
      let flag = 0;
      if (PARK_KINDS.has(zn.kind)) flag = M_PARK;
      else if (zn.kind === 'beach') flag = M_BEACH;
      else if (zn.kind === 'plaza') flag = M_PLAZA;
      else if (RESTRICTED_KINDS.has(zn.kind)) flag = M_RESTRICTED;
      if (!flag) continue;
      tmp.fill(0);
      fillPolygon(g, tmp, zn.polygon, 1);
      for (let i = 0; i < tmp.length; i++) if (tmp[i]) bits[i] |= flag;
    }
    this.bits = bits;
  }

  /** Flags of the cell containing (x, z) (nearest sample). Outside the map: 0 (sea). */
  at(x: number, z: number): number {
    const g = this.grid;
    const ix = Math.round((x - g.x0) / g.cell), iz = Math.round((z - g.z0) / g.cell);
    if (ix < 0 || iz < 0 || ix >= g.nx || iz >= g.nz) return M_NEAR_WATER;
    return this.bits[iz * g.nx + ix]!;
  }

  /** Dry land, not within the water band. */
  isDry(x: number, z: number): boolean {
    const m = this.at(x, z);
    return (m & M_LAND) !== 0 && (m & M_NEAR_WATER) === 0;
  }

  /** Union of flags over the cells within `r` metres of (x, z) (square neighbourhood). */
  around(x: number, z: number, r: number): number {
    const g = this.grid;
    const ix0 = clamp(Math.floor((x - r - g.x0) / g.cell), 0, g.nx - 1), ix1 = clamp(Math.ceil((x + r - g.x0) / g.cell), 0, g.nx - 1);
    const iz0 = clamp(Math.floor((z - r - g.z0) / g.cell), 0, g.nz - 1), iz1 = clamp(Math.ceil((z + r - g.z0) / g.cell), 0, g.nz - 1);
    let m = 0;
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) m |= this.bits[iz * g.nx + ix]!;
    return m;
  }
}

function dilate(src: Uint8Array, nx: number, nz: number, r: number): Uint8Array {
  if (r <= 0) return src.slice();
  const tmp = new Uint8Array(src.length);
  for (let iz = 0; iz < nz; iz++) {
    let last = -Infinity;
    for (let ix = 0; ix < nx; ix++) {
      if (src[iz * nx + ix]) last = ix;
      if (ix - last <= r) tmp[iz * nx + ix] = 1;
    }
    last = Infinity;
    for (let ix = nx - 1; ix >= 0; ix--) {
      if (src[iz * nx + ix]) last = ix;
      if (last - ix <= r) tmp[iz * nx + ix] = 1;
    }
  }
  const out = new Uint8Array(src.length);
  for (let ix = 0; ix < nx; ix++) {
    let last = -Infinity;
    for (let iz = 0; iz < nz; iz++) {
      if (tmp[iz * nx + ix]) last = iz;
      if (iz - last <= r) out[iz * nx + ix] = 1;
    }
    last = Infinity;
    for (let iz = nz - 1; iz >= 0; iz--) {
      if (tmp[iz * nx + ix]) last = iz;
      if (last - iz <= r) out[iz * nx + ix] = 1;
    }
  }
  return out;
}
