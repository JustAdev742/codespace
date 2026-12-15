/**
 * TerrainModel — the natural ground of Isla Santos, generated from the map spec.
 *
 * Built once (about a quarter of a second, measured in `buildMs`) and then queried millions of
 * times:
 *
 *   macro grid (20 m, precomputed)                       per-query (cheap)
 *   ─────────────────────────────────────────────        ───────────────────────────────────
 *   Gaussian-weighted base elevation (spec controls)     cubic B-spline of the macro grid
 *   ridges + Mt. Corona peak (absolute crests,           + 3 octaves of detail noise scaled by
 *     smooth falloff over halfWidth, warped)                the district archetype (flat CBD,
 *   eroded fBm + ridged noise on mountain flanks           rolling suburbs, rugged mountains,
 *   rolling noise by archetype (blurred)                   flat wetlands), suppressed at shores
 *   shore ramps: beach / default / cliff coasts              and in flattened zones
 *   seabed falling away offshore
 *   basins under harbor, marina, lagoon, lakes,
 *     reservoir; banks/carved valleys around lakes
 *   flatten zones (airport, port, yards, observatory)
 *
 * Road grading (cut/fill to the road profiles) is applied on top of this by WorldData, which
 * owns both the terrain and the road network.
 *
 * Pure and deterministic: runs in Node, browser and workers; same spec + seed → identical
 * heights. A built model can be shipped to workers with snapshot()/fromSnapshot() so they
 * skip the build.
 */
import { clamp, distanceToPolyline, lerp, pointInPolygon, segmentDistSq as segDist, signedDistanceToPolygon, smoothstep, type Polygon, type Vec2 } from '../../math/geom2d';
import type { IslandGeo } from '../geo';
import type { Archetype, MapSpec } from '../spec';
import { erodedFbm, fbm, gradNoise, ridged, subSeed } from './noise';
import { boxBlur, distanceTransform, fillPolygon, makeGridSpec, sampleBilinear, sampleBspline, toBytes, type GridSpec } from './raster';

/** Ground surface classes (also the splat-layer order used by the terrain material). */
export const SURFACE = { Grass: 0, DryGrass: 1, Dirt: 2, Rock: 3, Cliff: 4, Sand: 5, Mud: 6, Urban: 7 } as const;
export type SurfaceId = (typeof SURFACE)[keyof typeof SURFACE];
export const SURFACE_NAMES = ['grass', 'dryGrass', 'dirt', 'rock', 'cliff', 'sand', 'mud', 'urban'] as const;
export const SURFACE_LAYERS = 8;

/** Terrain character per district archetype (blurred across district borders). */
interface ArchetypeTerrain {
  /** Amplitude (m) of the rolling 300–1500 m noise baked into the macro grid. */
  roll: number;
  /** Amplitude (m) of the fine 15–100 m detail noise added per query. */
  detail: number;
  /** 0..1 how much bare ground reads as urban (compacted soil, gravel, paving). */
  urban: number;
  /** 0..1 irrigated/lush vegetation versus dry Californian grass. */
  lush: number;
}

const ARCHETYPE_TERRAIN: Record<Archetype, ArchetypeTerrain> = {
  cbd: { roll: 1.2, detail: 0.12, urban: 1, lush: 0.3 },
  premium_commercial: { roll: 4, detail: 0.35, urban: 0.55, lush: 0.9 },
  uptown: { roll: 2.5, detail: 0.25, urban: 0.9, lush: 0.4 },
  urban_mixed: { roll: 2.5, detail: 0.3, urban: 0.85, lush: 0.35 },
  urban_dense: { roll: 3.5, detail: 0.4, urban: 0.85, lush: 0.25 },
  civic_medical: { roll: 2, detail: 0.25, urban: 0.9, lush: 0.5 },
  suburban: { roll: 8, detail: 0.9, urban: 0.2, lush: 0.75 },
  hillside_estates: { roll: 16, detail: 2.2, urban: 0.08, lush: 0.45 },
  luxury_estates: { roll: 12, detail: 1.5, urban: 0.04, lush: 0.95 },
  upscale_residential: { roll: 5, detail: 0.7, urban: 0.2, lush: 0.85 },
  beachfront: { roll: 2, detail: 0.45, urban: 0.4, lush: 0.3 },
  industrial: { roll: 1.2, detail: 0.2, urban: 1, lush: 0.1 },
  port: { roll: 0.4, detail: 0.08, urban: 1, lush: 0 },
  airport: { roll: 0.8, detail: 0.1, urban: 0.35, lush: 0.35 },
  marina: { roll: 2.5, detail: 0.35, urban: 0.6, lush: 0.5 },
  wetlands: { roll: 0.3, detail: 0.12, urban: 0, lush: 0.85 },
  mountain: { roll: 18, detail: 4, urban: 0, lush: 0.15 },
  highlands: { roll: 20, detail: 2.8, urban: 0, lush: 0.3 },
  rural_valley: { roll: 9, detail: 1.3, urban: 0, lush: 0.7 },
  park_neighbourhood: { roll: 2.5, detail: 0.5, urban: 0.45, lush: 0.75 },
};

/** Tunables. Exposed so docs/tests can reference the same numbers. */
export const TERRAIN_PARAMS = {
  fineCell: 20,
  coarseCell: 80,
  /** Exact shoreline distances are computed within this band; EDT beyond. */
  exactCoastBand: 420,
  /** Minimum land elevation before the shore ramp (keeps low land above the sea). */
  landFloor: 1.6,
  ridgeWarp: 240,
  flattenBlend: 170,
  lakeBankSlope: 0.07,
  lakeCarveSlope: 0.5,
} as const;

/** Everything needed to recreate a built TerrainModel elsewhere (all transferable). */
export interface TerrainSnapshot {
  seed: number;
  fine: GridSpec;
  coarse: GridSpec;
  h: Float32Array;
  coast: Float32Array;
  quiet: Uint8Array;
  rug: Uint8Array;
  water: Uint8Array;
  amp: Float32Array;
  urban: Float32Array;
  lush: Float32Array;
  beach: Float32Array;
  wet: Float32Array;
  buildMs: number;
  /** Per-phase build milliseconds (empty when restored from a snapshot). */
  buildPhases: Record<string, number>;
}

interface RidgeSeg {
  ax: number; az: number; bx: number; bz: number;
  ca: number; cb: number; wa: number; wb: number;
  /** Along-ridge distance at the segment start, and the segment length. */
  a0: number; len: number;
}

interface RidgeInfo {
  first: number; last: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
}

const WATER_LAND = 0;
const WATER_SEA = 1;

function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * Ridge cross-section: 1 at the crest, 0 from u = 1.7 halfWidths. A blend of a Gaussian
 * (rounded shoulders) and an exponential (sharp crest, concave lower slopes like real eroded
 * ranges).
 */
function ridgeFalloff(u: number): number {
  if (u >= 1.7) return 0;
  // Round the very tip (over ~0.06 halfWidths) so the 20 m grid can represent the crest.
  const r = Math.sqrt(u * u + 0.0036) - 0.06;
  return (0.35 * Math.exp(-2.2 * r * r) + 0.65 * Math.exp(-2.4 * r)) * (1 - smoothstep(1.2, 1.7, u));
}

/**
 * Drainage incision (fraction of relief) at cross-ridge distance u and along-ridge position a:
 * V-shaped gullies every ~430 m separated by broad spurs, plus a finer set of side gullies.
 * Zero at the crest, deepest mid-flank, fading onto the plain.
 */
function gullyIncision(u: number, a: number, side: number, ridge: number, seed: number): number {
  const reach = smoothstep(0.03, 0.32, u) * (1 - smoothstep(0.8, 1.6, u));
  if (reach <= 0) return 0;
  const lam = 430 * (0.8 + 0.4 * (0.5 + 0.5 * gradNoise(a / 1900, ridge * 5.7, seed + 5)));
  const aw = a + side * lam * 0.5 + 230 * gradNoise(a / 760 + ridge * 3.1, u * 2.6, seed);
  const p = aw / lam - Math.floor(aw / lam);
  const tri = Math.abs(2 * p - 1);
  const lam2 = 165;
  const aw2 = a * 1.07 + side * 40 + 60 * gradNoise(a / 300, u * 4.1 + ridge, seed + 17);
  const p2 = aw2 / lam2 - Math.floor(aw2 / lam2);
  const tri2 = Math.abs(2 * p2 - 1);
  return reach * (0.24 * Math.pow(1 - tri, 2.2) + 0.07 * Math.pow(1 - tri2, 2) * smoothstep(0.15, 0.5, u));
}

export class TerrainModel {
  readonly spec: MapSpec;
  readonly geo: IslandGeo;
  readonly seed: number;
  readonly fine: GridSpec;
  readonly coarse: GridSpec;
  /** Macro elevation (m) on the fine grid. */
  readonly h: Float32Array;
  /** Signed distance to the sea shoreline (m), positive on land. */
  readonly coast: Float32Array;
  /** 0..255: how strongly fine detail is suppressed (flattened zones, shorelines). */
  readonly quiet: Uint8Array;
  /** 0..255 mountain mask (ridge/peak influence). */
  readonly rug: Uint8Array;
  /** 0 land, 1 open sea, 2+k water body k of spec.waterBodies (nearest-sample classification). */
  readonly water: Uint8Array;
  readonly amp: Float32Array;
  readonly urban: Float32Array;
  readonly lush: Float32Array;
  readonly beach: Float32Array;
  readonly wet: Float32Array;
  /** Wall-clock milliseconds the macro grid took to build (as measured where it was built). */
  readonly buildMs: number;
  readonly buildPhases: Record<string, number>;

  readonly #sDetail1: number;
  readonly #sDetail2: number;
  readonly #sDetail3: number;
  readonly #sSurf: number;
  readonly #sSurf2: number;

  private constructor(spec: MapSpec, geo: IslandGeo, s: TerrainSnapshot) {
    this.spec = spec;
    this.geo = geo;
    this.seed = s.seed;
    this.fine = s.fine;
    this.coarse = s.coarse;
    this.h = s.h;
    this.coast = s.coast;
    this.quiet = s.quiet;
    this.rug = s.rug;
    this.water = s.water;
    this.amp = s.amp;
    this.urban = s.urban;
    this.lush = s.lush;
    this.beach = s.beach;
    this.wet = s.wet;
    this.buildMs = s.buildMs;
    this.buildPhases = s.buildPhases;
    this.#sDetail1 = subSeed(s.seed, 101);
    this.#sDetail2 = subSeed(s.seed, 102);
    this.#sDetail3 = subSeed(s.seed, 103);
    this.#sSurf = subSeed(s.seed, 201);
    this.#sSurf2 = subSeed(s.seed, 202);
  }

  /** Rebuild from a snapshot made by snapshot() (e.g. in a Web Worker). */
  static fromSnapshot(spec: MapSpec, geo: IslandGeo, s: TerrainSnapshot): TerrainModel {
    return new TerrainModel(spec, geo, s);
  }

  /** The typed arrays + grid specs (share with workers; buffers can be transferred or copied). */
  snapshot(): TerrainSnapshot {
    return {
      seed: this.seed, fine: this.fine, coarse: this.coarse, h: this.h, coast: this.coast, quiet: this.quiet,
      rug: this.rug, water: this.water, amp: this.amp, urban: this.urban, lush: this.lush, beach: this.beach,
      wet: this.wet, buildMs: this.buildMs, buildPhases: this.buildPhases,
    };
  }

  /** Generate the macro grid from the spec. Deterministic for (spec, seed). */
  static build(spec: MapSpec, geo: IslandGeo, seed: number): TerrainModel {
    const t0 = now();
    const phases: Record<string, number> = {};
    let tp = t0;
    const phase = (name: string) => {
      const t = now();
      phases[name] = t - tp;
      tp = t;
    };
    const P = TERRAIN_PARAMS;
    const b = spec.bounds;
    const fine = makeGridSpec(b.minX, b.minZ, b.maxX, b.maxZ, P.fineCell);
    const coarse = makeGridSpec(b.minX, b.minZ, b.maxX, b.maxZ, P.coarseCell);
    const N = fine.nx * fine.nz;

    // ---- 1. Land / water classification (scanline fills mirror IslandGeo.isLand) -------------
    const water = new Uint8Array(N).fill(WATER_SEA);
    fillPolygon(fine, water, spec.coastline, WATER_LAND);
    spec.waterBodies.forEach((w, k) => fillPolygon(fine, water, w.polygon, 2 + k));
    for (const isl of spec.islands) fillPolygon(fine, water, isl.polygon, WATER_LAND);
    const seaLevelBody = spec.waterBodies.map((w) => w.surface <= 1);
    const isSea = (i: number) => {
      const w = water[i]!;
      return w === WATER_SEA || (w >= 2 && seaLevelBody[w - 2]!);
    };
    const isLandSample = (i: number) => water[i] === WATER_LAND;
    phase('masks');

    // ---- 2. Signed shoreline distance: EDT everywhere, exact near the shore -------------------
    const distToSea = distanceTransform(fine, isSea);
    const distToLand = distanceTransform(fine, isLandSample);
    const coast = new Float32Array(N);
    const half = fine.cell * 0.5;
    for (let i = 0; i < N; i++) {
      // Inland lakes count as land for the sea shoreline (they get their own banks below).
      coast[i] = isSea(i) ? -Math.max(0, distToLand[i]! - half) : Math.max(0, distToSea[i]! - half);
    }
    const shore = buildShoreline(spec, geo);
    const band = P.exactCoastBand;
    for (let iz = 0; iz < fine.nz; iz++) {
      const z = fine.z0 + iz * fine.cell;
      for (let ix = 0; ix < fine.nx; ix++) {
        const i = iz * fine.nx + ix;
        const c = coast[i]!;
        if (c > band + fine.cell || c < -band - fine.cell) continue;
        const x = fine.x0 + ix * fine.cell;
        const d = shore.distance(x, z, band + fine.cell * 2);
        if (d < Infinity) coast[i] = c >= 0 ? d : -d;
      }
    }
    phase('coastDistance');

    // ---- 3. Coarse channels: base elevation (controls), archetype character -------------------
    const CN = coarse.nx * coarse.nz;
    const cBase = new Float32Array(CN), cRoll = new Float32Array(CN), amp = new Float32Array(CN);
    const urban = new Float32Array(CN), lush = new Float32Array(CN), beach = new Float32Array(CN), wet = new Float32Array(CN);
    // Zones rasterised largest-first so the most specific (smallest) zone wins, like zonesAt().
    const zoneIdx = new Int16Array(CN).fill(-1);
    spec.zones
      .map((zn, k) => ({ k, area: Math.abs(polyArea(zn.polygon)) }))
      .sort((a, b) => b.area - a.area)
      .forEach(({ k }) => fillPolygon(coarse, zoneIdx, spec.zones[k]!.polygon, k));
    const controls = spec.elevation.controls;
    for (let iz = 0; iz < coarse.nz; iz++) {
      const z = coarse.z0 + iz * coarse.cell;
      for (let ix = 0; ix < coarse.nx; ix++) {
        const x = coarse.x0 + ix * coarse.cell;
        const i = iz * coarse.nx + ix;
        let ws = 0.004, es = 0.004 * 12;
        for (const [cx, cz, e, r] of controls) {
          const dx = x - cx, dz = z - cz;
          const w = Math.exp(-(dx * dx + dz * dz) / (2 * r * r));
          ws += w;
          es += w * e;
        }
        cBase[i] = es / ws;
        const district = geo.districtAt(x, z);
        const arch = ARCHETYPE_TERRAIN[district.archetype];
        let roll = arch.roll, det = arch.detail, urb = arch.urban, lu = arch.lush, be = 0;
        let we = district.archetype === 'wetlands' ? 0.7 : 0;
        const zk = zoneIdx[i]!;
        if (zk >= 0) {
          switch (spec.zones[zk]!.kind) {
            case 'park': case 'golf': case 'campus': case 'cemetery':
              lu = 1; urb = 0; roll = Math.min(roll, 3); det = Math.min(det, 0.6); break;
            case 'beach': be = 1; urb = 0; roll = Math.min(roll, 1.5); break;
            // Airfields are mostly grass between the paved surfaces (drawn separately).
            case 'airport': urb = 0.3; lu = 0.45; roll = 0.2; det = 0.05; break;
            case 'port': case 'rail_yard': case 'plaza': urb = 1; roll = 0.2; det = 0.05; break;
            case 'wetlands': we = 1; lu = 0.9; urb = 0; roll = 0.3; det = 0.1; break;
            case 'dam': urb = 1; break;
          }
        }
        cRoll[i] = roll; amp[i] = det; urban[i] = urb; lush[i] = lu; beach[i] = be; wet[i] = we;
      }
    }
    for (const ch of [cRoll, amp, urban, lush, wet]) boxBlur(ch, coarse.nx, coarse.nz, 2, 3);
    boxBlur(beach, coarse.nx, coarse.nz, 1, 2);
    phase('coarseChannels');

    // ---- 4. Feature setup: ridges, peaks, cliffs, lakes, dam gorges, flatten zones ------------
    const segs: RidgeSeg[] = [];
    const ridgeOf: number[] = [];
    const ridges: RidgeInfo[] = [];
    spec.elevation.ridges.forEach((ridge, ri) => {
      let a = 0;
      const first = segs.length;
      let maxW = 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let k = 0; k + 1 < ridge.points.length; k++) {
        const [ax, az, ca, wa] = ridge.points[k]!;
        const [bx, bz, cb, wb] = ridge.points[k + 1]!;
        const len = Math.hypot(bx - ax, bz - az);
        segs.push({ ax, az, bx, bz, ca, cb, wa, wb, a0: a, len });
        ridgeOf.push(ri);
        a += len;
        maxW = Math.max(maxW, wa, wb);
        minX = Math.min(minX, ax, bx); maxX = Math.max(maxX, ax, bx);
        minZ = Math.min(minZ, az, bz); maxZ = Math.max(maxZ, az, bz);
      }
      const reach = maxW * 1.7 + P.ridgeWarp + 70;
      ridges.push({ first, last: segs.length, minX: minX - reach, maxX: maxX + reach, minZ: minZ - reach, maxZ: maxZ + reach });
    });
    const nRidges = spec.elevation.ridges.length;
    const bestU = new Float64Array(nRidges), bestC = new Float64Array(nRidges), bestD2 = new Float64Array(nRidges);
    const bestA = new Float64Array(nRidges), bestSide = new Float64Array(nRidges);
    const peaks = spec.elevation.peaks;
    const cliffs = spec.elevation.cliffCoasts.map((c) => c.polyline as readonly Vec2[]);

    const sRoll = subSeed(seed, 1), sWarp = subSeed(seed, 2), sEro = subSeed(seed, 3), sRidged = subSeed(seed, 4), sLake = subSeed(seed, 5);
    const sCrest = subSeed(seed, 6), sGully = subSeed(seed, 7);
    const LAKE_REACH = 1000;
    const lakes = spec.waterBodies
      .filter((w) => w.surface > 1)
      .map((w) => ({ w, box: boxOf(w.polygon), bank: Math.min(6, 0.8 + w.depth * 0.15), cx: centroidOf(w.polygon)[0], cz: centroidOf(w.polygon)[1] }));
    // A dam sits in a gorge: the valley below the dam keeps its natural (lower) floor.
    const gorges = spec.zones
      .filter((zn) => zn.kind === 'dam')
      .map((zn) => {
        const [dx0, dz0] = centroidOf(zn.polygon);
        const lake = lakes.reduce((a, b) => (Math.hypot(a.cx - dx0, a.cz - dz0) < Math.hypot(b.cx - dx0, b.cz - dz0) ? a : b));
        const len = Math.hypot(dx0 - lake.cx, dz0 - lake.cz) || 1;
        const ux = (dx0 - lake.cx) / len, uz = (dz0 - lake.cz) / len;
        return { ax: dx0 - ux * 40, az: dz0 - uz * 40, bx: dx0 + ux * 600, bz: dz0 + uz * 600, halfW: 90 };
      });
    const flatZones = spec.zones.filter((zn) => zn.flattenTo !== undefined).map((zn) => ({ zn, box: boxOf(zn.polygon) }));
    // Wetland reserves are marsh: softly flattened to just above sea level, with hummocks.
    const marshZones = spec.zones.filter((zn) => zn.kind === 'wetlands').map((zn) => ({ zn, box: boxOf(zn.polygon) }));
    const sMarsh = subSeed(seed, 8);

    const h = new Float32Array(N);
    const quietF = new Float32Array(N);
    const rugF = new Float32Array(N);

    // ---- 5. Fine grid elevation -----------------------------------------------------------------
    for (let iz = 0; iz < fine.nz; iz++) {
      const z = fine.z0 + iz * fine.cell;
      for (let ix = 0; ix < fine.nx; ix++) {
        const x = fine.x0 + ix * fine.cell;
        const i = iz * fine.nx + ix;
        const s = coast[i]!;
        const wcode = water[i]!;
        const seaSample = wcode === WATER_SEA || (wcode >= 2 && seaLevelBody[wcode - 2]!);
        const cliff = Math.abs(s) < 700 ? 1 - smoothstep(180, 520, minDistToPolylines(x, z, cliffs)) : 0;
        const bch = Math.abs(s) < 700 ? sampleBilinear(coarse, beach, x, z) : 0;
        let quiet = 1 - smoothstep(0, 140, Math.abs(s)) * 0.88;
        let e: number;

        if (seaSample) {
          // ---- Seabed: falls away offshore; cliffs drop fast, beaches shelve gently ----------
          const d = -s;
          const A = lerp(lerp(46, 40, bch), 72, cliff), L = lerp(lerp(950, 1500, bch), 320, cliff);
          e = -(A * (1 - Math.exp(-d / L)) + 0.003 * d);
          if (wcode >= 2) {
            const wb = spec.waterBodies[wcode - 2]!;
            const W = clamp(wb.depth * 4, 15, 120);
            e = Math.min(e, wb.surface - wb.depth * smoothstep(0, W, d));
          }
          rugF[i] = 0;
        } else {
          const base = sampleBilinear(coarse, cBase, x, z);
          const rollAmp = sampleBilinear(coarse, cRoll, x, z);
          let hl = base + rollAmp * fbm(x / 900, z / 900, sRoll, 4);

          // ---- Ridges (absolute crests) on gently warped coordinates ---------------------------
          const wx = x + P.ridgeWarp * gradNoise(x / 1900 + 3.1, z / 1900 - 7.4, sWarp) + 70 * gradNoise(x / 520, z / 520, sWarp + 7);
          const wz = z + P.ridgeWarp * gradNoise(x / 1900 - 5.6, z / 1900 + 2.2, sWarp + 31) + 70 * gradNoise(x / 520 + 9.3, z / 520, sWarp + 8);
          let any = false;
          bestD2.fill(Infinity);
          for (let ri = 0; ri < nRidges; ri++) {
            const R = ridges[ri]!;
            if (wx < R.minX || wx > R.maxX || wz < R.minZ || wz > R.maxZ) continue;
            any = true;
            for (let s2 = R.first; s2 < R.last; s2++) {
              const g = segs[s2]!;
              const dx = g.bx - g.ax, dz = g.bz - g.az;
              const len2 = dx * dx + dz * dz;
              let t = len2 > 0 ? ((wx - g.ax) * dx + (wz - g.az) * dz) / len2 : 0;
              t = t < 0 ? 0 : t > 1 ? 1 : t;
              const px = g.ax + dx * t - wx, pz = g.az + dz * t - wz;
              const d2 = px * px + pz * pz;
              if (d2 < bestD2[ri]!) {
                bestD2[ri] = d2;
                bestU[ri] = Math.sqrt(d2) / (g.wa + (g.wb - g.wa) * t);
                bestC[ri] = g.ca + (g.cb - g.ca) * t;
                bestA[ri] = g.a0 + t * g.len;
                bestSide[ri] = dx * (wz - g.az) - dz * (wx - g.ax) >= 0 ? 1 : -1;
              }
            }
          }
          let mount = 0, relief = 0, flankU = 2;
          if (any) {
            let ridgeH = -Infinity;
            for (let r = 0; r < nRidges; r++) {
              if (bestD2[r] === Infinity) continue;
              const u = bestU[r]!;
              const f = ridgeFalloff(u);
              if (f <= 0) continue;
              // Saddles and sub-peaks along the crest (never above the spec crest).
              const crest = bestC[r]! * (1 - 0.085 * (0.5 + 0.5 * gradNoise(bestA[r]! / 950, r * 7.3, sCrest)));
              const rel = Math.max(0, crest - base);
              const inc = gullyIncision(u, bestA[r]!, bestSide[r]!, r, sGully);
              const ev = base + rel * Math.max(0, f - inc);
              ridgeH = ridgeH === -Infinity ? ev : smax(ridgeH, ev, 45);
              if (f > mount) {
                mount = f;
                flankU = u;
              }
              relief = Math.max(relief, rel * f);
            }
            if (ridgeH > -Infinity) {
              const lo = Math.max(hl, base);
              hl = lo + (ridgeH - lo) * smoothstep(0, 1, mount * 1.6);
            }
          }
          // ---- Peaks: exact summit elevation (plain max keeps the summit at its spec height) ---
          let peakDamp = 1;
          for (const pk of peaks) {
            const dx = x - pk.position[0], dz = z - pk.position[1];
            const d = Math.sqrt(dx * dx + dz * dz);
            const f = ridgeFalloff(d / pk.radius);
            if (f > 0) {
              const ev = base + Math.max(0, pk.elevation - base) * f;
              if (ev > hl) hl = ev;
              mount = Math.max(mount, f);
            }
            peakDamp = Math.min(peakDamp, smoothstep(40, 420, d));
          }
          if (relief > 0) {
            // Eroded texture on the flanks (the big spurs and gullies come from gullyIncision).
            const flank = smoothstep(0.04, 0.35, flankU) * (1 - smoothstep(0.95, 1.6, flankU));
            const ero = erodedFbm(x / 620, z / 620, sEro, 6) - 0.12;
            const rid = ridged(x / 240, z / 240, sRidged, 3) - 0.45;
            hl += peakDamp * (relief * 0.28 * flank * ero + Math.min(relief, 600) * 0.09 * (0.3 + 0.7 * flank) * rid);
          }
          rugF[i] = clamp(mount * 1.3, 0, 1);

          // ---- Shore ramp (land side) ---------------------------------------------------------
          hl = Math.max(hl, P.landFloor);
          if (s < 800) {
            const R = spec.elevation.shoreRamp;
            const ramp = lerp(R.default, R.beach, bch);
            const bermH = lerp(1.3, 2.4, bch), bermW = lerp(28, 85, bch);
            const berm = bermH * smoothstep(0, bermW, s);
            const soft = berm + (hl - berm) * smoothstep(bermW * 0.45, ramp, s);
            // Cliffs rise within the spec's cliff ramp, widened for very tall cliffs (~70° max).
            const tc = Math.min(1, s / Math.max(R.cliff, hl * 0.32));
            const hard = hl * (1 - (1 - tc) * (1 - tc) * (1 - tc));
            e = lerp(soft, hard, cliff);
          } else {
            e = hl;
          }
        }

        // ---- Inland water: basins, banks (a broad cone), carved valleys -----------------------
        for (const L of lakes) {
          if (x < L.box.minX - LAKE_REACH || x > L.box.maxX + LAKE_REACH || z < L.box.minZ - LAKE_REACH || z > L.box.maxZ + LAKE_REACH) continue;
          const sd = signedDistanceToPolygon(x, z, L.w.polygon);
          const surf = L.w.surface;
          if (sd <= 0) {
            const W = clamp(L.w.depth * 7, 25, 220);
            e = surf - L.w.depth * smoothstep(0, W, -sd) * (0.85 + 0.15 * gradNoise(x / 140, z / 140, sLake));
            quiet = Math.max(quiet, 1 - smoothstep(0, 60, -sd) * 0.6);
            continue;
          }
          // Carve: nothing within reach may tower straight out of the water; the limit grows
          // quadratically after 420 m so the carve fades out smoothly.
          const carve = surf + sd * P.lakeCarveSlope * (0.8 + 0.4 * gradNoise(x / 300, z / 300, sLake + 9)) + Math.max(0, sd - 380) * Math.max(0, sd - 380) * 0.012;
          if (e > carve - 40) e = smin(e, carve, 90);
          // Banks: a broad cone keeps the water held in, except down a dam's gorge.
          let gorge = 0;
          for (const G of gorges) {
            const { d2 } = segDist(x, z, G.ax, G.az, G.bx, G.bz);
            gorge = Math.max(gorge, 1 - smoothstep(G.halfW, G.halfW + 170, Math.sqrt(d2)));
          }
          const cone = surf + L.bank - Math.max(0, sd - 20) * 0.24;
          if (cone > e) e = lerp(smax(e, cone, 8), e, gorge);
          quiet = Math.max(quiet, 1 - smoothstep(0, 70, sd));
        }

        // ---- Flattened zones (land only) -----------------------------------------------------
        if (wcode === WATER_LAND) {
          for (const M of marshZones) {
            const reach = 300;
            if (x < M.box.minX - reach || x > M.box.maxX + reach || z < M.box.minZ - reach || z > M.box.maxZ + reach) continue;
            const sd = signedDistanceToPolygon(x, z, M.zn.polygon);
            const w = sd <= 0 ? 1 : 1 - smoothstep(0, reach, sd);
            if (w <= 0) continue;
            const marsh = 1.5 + 0.7 * fbm(x / 160, z / 160, sMarsh, 3) + Math.min(2.5, Math.max(0, s) * 0.01);
            e = lerp(e, Math.min(e, marsh), w);
          }
          for (const F of flatZones) {
            const reach = P.flattenBlend;
            if (x < F.box.minX - reach || x > F.box.maxX + reach || z < F.box.minZ - reach || z > F.box.maxZ + reach) continue;
            const sd = signedDistanceToPolygon(x, z, F.zn.polygon);
            const w = sd <= 0 ? 1 : 1 - smoothstep(0, reach, sd);
            if (w <= 0) continue;
            e = lerp(e, F.zn.flattenTo!, w);
            quiet = Math.max(quiet, w);
          }
        }
        h[i] = e;
        quietF[i] = quiet;
      }
    }
    phase('elevation');
    const snap: TerrainSnapshot = {
      seed, fine, coarse, h, coast, quiet: toBytes(quietF), rug: toBytes(rugF), water, amp, urban, lush, beach, wet,
      buildMs: now() - t0, buildPhases: phases,
    };
    return new TerrainModel(spec, geo, snap);
  }

  // ---------------------------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------------------------

  /** Macro elevation only (smooth B-spline of the 20 m grid, no fine detail). */
  macroHeight(x: number, z: number): number {
    return sampleBspline(this.fine, this.h, x, z);
  }

  /** Fine-detail amplitude (m) at (x, z) after shoreline/flatten suppression. */
  detailAmplitude(x: number, z: number): number {
    const a = sampleBilinear(this.coarse, this.amp, x, z);
    const q = sampleBilinear(this.fine, this.quiet, x, z, 1 / 255);
    return a * (1 - q);
  }

  /** Natural terrain height (m) at (x, z): macro grid + archetype-scaled detail. */
  height(x: number, z: number): number {
    const base = sampleBspline(this.fine, this.h, x, z);
    const a = this.detailAmplitude(x, z);
    if (a < 0.01) return base;
    const n =
      0.62 * gradNoise(x / 97, z / 97, this.#sDetail1) +
      0.28 * gradNoise(x / 41, z / 41, this.#sDetail2) +
      0.1 * gradNoise(x / 17, z / 17, this.#sDetail3);
    return base + a * n;
  }

  /** Unit surface normal of the natural terrain (finite differences, 1 m step). */
  normal(x: number, z: number, out: { x: number; y: number; z: number } = { x: 0, y: 1, z: 0 }): { x: number; y: number; z: number } {
    const e = 1;
    const dx = this.height(x - e, z) - this.height(x + e, z);
    const dz = this.height(x, z - e) - this.height(x, z + e);
    const inv = 1 / Math.sqrt(dx * dx + 4 * e * e + dz * dz);
    out.x = dx * inv;
    out.y = 2 * e * inv;
    out.z = dz * inv;
    return out;
  }

  /** Slope angle in degrees. */
  slopeDeg(x: number, z: number): number {
    const n = this.normal(x, z);
    return (Math.acos(clamp(n.y, -1, 1)) * 180) / Math.PI;
  }

  /** Signed distance to the sea shoreline (m), positive on land. */
  coastDistance(x: number, z: number): number {
    return sampleBilinear(this.fine, this.coast, x, z);
  }

  /** 0..1 mountain mask. */
  ruggedness(x: number, z: number): number {
    return sampleBilinear(this.fine, this.rug, x, z, 1 / 255);
  }

  /**
   * Water surface elevation at (x, z) if it is under water, else null. Inland bodies use their
   * polygons (their banks are carved to match); the sea covers anything below sea level.
   */
  waterLevelAt(x: number, z: number): number | null {
    const wb = this.geo.waterBodyAt(x, z);
    if (wb) return wb.surface;
    if (!this.geo.isLand(x, z)) return 0;
    if (this.coastDistance(x, z) < 80 && this.height(x, z) < 0) return 0;
    return null;
  }

  /**
   * Soft splat weights for the 8 SURFACE layers at a point (sum = 1). `h` and `ny` (normal.y)
   * are passed in because mesh builders already have them.
   */
  surfaceWeights(x: number, z: number, h: number, ny: number, out: Float32Array): Float32Array {
    const slope = (Math.acos(clamp(ny, -1, 1)) * 180) / Math.PI;
    const s = this.coastDistance(x, z);
    const urb = sampleBilinear(this.coarse, this.urban, x, z);
    const lu = sampleBilinear(this.coarse, this.lush, x, z);
    const bch = sampleBilinear(this.coarse, this.beach, x, z);
    const we = sampleBilinear(this.coarse, this.wet, x, z);
    const rug = this.ruggedness(x, z);
    const n1 = gradNoise(x / 43, z / 43, this.#sSurf);
    const n2 = gradNoise(x / 260, z / 260, this.#sSurf2);

    out.fill(0);
    const cliff = smoothstep(41, 54, slope);
    const rockSlope = smoothstep(26, 37, slope + n1 * 3) * (1 - cliff);
    const alpine = rug * smoothstep(820, 1150, h + n2 * 90);
    const rock = Math.min(1, rockSlope + alpine * 0.55 * (1 - cliff));
    let rest = 1 - cliff - rock;
    if (rest < 0) rest = 0;

    // Sand: beaches, the narrow strip at other coasts, and the near-shore seabed.
    let sand: number;
    if (s >= 0) {
      const band = bch * (40 + 30 * n2) + (1 - bch) * (5 + 4 * n1);
      const strip = (1 - smoothstep(band * 0.65, band, s)) * (1 - we);
      // Inside the spec's beach zones the whole zone is sand (up to the dune line).
      const zone = smoothstep(0.35, 0.7, bch + n1 * 0.08);
      sand = Math.max(strip, zone) * (1 - smoothstep(4.5, 8, h)) * (1 - smoothstep(18, 30, slope));
    } else {
      sand = 1 - smoothstep(180, 420, -s);
    }
    sand *= rest;
    rest -= sand;

    const wcode = this.water[this.#nearestIndex(x, z)]!;
    const underLake = wcode >= 2 && h < this.spec.waterBodies[wcode - 2]!.surface - 0.2;
    const mudBase = Math.max(we * (1 - smoothstep(2.5, 6, h)) * (0.55 + 0.45 * n1), underLake ? 0.8 : 0, s < 0 ? 0.6 : 0);
    const mud = Math.min(1, mudBase) * rest;
    rest -= mud;

    const urbanW = clamp(urb * 1.1 - 0.05 + n1 * 0.08, 0, 1) * rest;
    rest -= urbanW;

    const green = clamp(lu + n2 * 0.35 - rug * 0.45 - smoothstep(250, 900, h) * 0.25, 0, 1);
    const dirt = clamp(smoothstep(0.25, 0.75, n1 * 0.6 + n2 * 0.5) * (0.25 + 0.45 * rug) * (1 - lu * 0.7), 0, 0.85);
    const dirtW = dirt * rest;
    rest -= dirtW;
    out[SURFACE.Grass] = green * rest;
    out[SURFACE.DryGrass] = (1 - green) * rest;
    out[SURFACE.Dirt] = dirtW;
    out[SURFACE.Rock] = rock;
    out[SURFACE.Cliff] = cliff;
    out[SURFACE.Sand] = sand;
    out[SURFACE.Mud] = mud;
    out[SURFACE.Urban] = urbanW;
    return out;
  }

  /** Dominant surface class at (x, z). */
  surfaceAt(x: number, z: number): SurfaceId {
    const n = this.normal(x, z);
    const w = this.surfaceWeights(x, z, this.height(x, z), n.y, SCRATCH_W);
    let best = 0;
    for (let i = 1; i < SURFACE_LAYERS; i++) if (w[i]! > w[best]!) best = i;
    return best as SurfaceId;
  }

  #nearestIndex(x: number, z: number): number {
    const g = this.fine;
    const ix = clamp(Math.round((x - g.x0) / g.cell), 0, g.nx - 1);
    const iz = clamp(Math.round((z - g.z0) / g.cell), 0, g.nz - 1);
    return iz * g.nx + ix;
  }
}

const SCRATCH_W = new Float32Array(SURFACE_LAYERS);

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function boxOf(poly: Polygon): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  return { minX, maxX, minZ, maxZ };
}

function polyArea(poly: Polygon): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j]![0] * poly[i]![1] - poly[i]![0] * poly[j]![1];
  return a / 2;
}

function centroidOf(poly: Polygon): [number, number] {
  let x = 0, z = 0;
  for (const p of poly) {
    x += p[0];
    z += p[1];
  }
  return [x / poly.length, z / poly.length];
}

function minDistToPolylines(x: number, z: number, lines: ReadonlyArray<readonly Vec2[]>): number {
  let best = Infinity;
  for (const l of lines) best = Math.min(best, distanceToPolyline(x, z, l));
  return best;
}

/**
 * The true sea shoreline as short segments: polygon edges of the coastline, sea-level water
 * bodies and islands, kept only where one side is land and the other is sea. (Water polygons
 * extend past the coast into open sea; those parts are not shores.)
 */
function buildShoreline(spec: MapSpec, geo: IslandGeo): { distance(x: number, z: number, maxD: number): number } {
  const pieces: number[] = [];
  const isSeaPt = (x: number, z: number) => {
    if (geo.isLand(x, z)) return false;
    const wb = geo.waterBodyAt(x, z);
    return !wb || wb.surface <= 1;
  };
  const addPoly = (poly: Polygon) => {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, az] = poly[j]!, [bx, bz] = poly[i]!;
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(len / 25));
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let k = 0; k < n; k++) {
        const x0 = ax + ((bx - ax) * k) / n, z0 = az + ((bz - az) * k) / n;
        const x1 = ax + ((bx - ax) * (k + 1)) / n, z1 = az + ((bz - az) * (k + 1)) / n;
        const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        const l1 = geo.isLand(mx + nx * 2, mz + nz * 2), l2 = geo.isLand(mx - nx * 2, mz - nz * 2);
        if (l1 === l2) continue;
        const seaSide = l1 ? isSeaPt(mx - nx * 2, mz - nz * 2) : isSeaPt(mx + nx * 2, mz + nz * 2);
        if (!seaSide) continue;
        pieces.push(x0, z0, x1, z1);
      }
    }
  };
  addPoly(spec.coastline);
  for (const w of spec.waterBodies) if (w.surface <= 1) addPoly(w.polygon);
  for (const isl of spec.islands) addPoly(isl.polygon);

  // Bucket grid: each piece goes into every bucket within reach.
  const B = 250, reach = TERRAIN_PARAMS.exactCoastBand + 60;
  const b = spec.bounds;
  const bx0 = b.minX - reach, bz0 = b.minZ - reach;
  const bnx = Math.ceil((b.maxX - b.minX + 2 * reach) / B) + 1;
  const bnz = Math.ceil((b.maxZ - b.minZ + 2 * reach) / B) + 1;
  const buckets: number[][] = Array.from({ length: bnx * bnz }, () => []);
  for (let p = 0; p < pieces.length; p += 4) {
    const minX = Math.min(pieces[p]!, pieces[p + 2]!) - reach, maxX = Math.max(pieces[p]!, pieces[p + 2]!) + reach;
    const minZ = Math.min(pieces[p + 1]!, pieces[p + 3]!) - reach, maxZ = Math.max(pieces[p + 1]!, pieces[p + 3]!) + reach;
    const i0 = clamp(Math.floor((minX - bx0) / B), 0, bnx - 1), i1 = clamp(Math.floor((maxX - bx0) / B), 0, bnx - 1);
    const k0 = clamp(Math.floor((minZ - bz0) / B), 0, bnz - 1), k1 = clamp(Math.floor((maxZ - bz0) / B), 0, bnz - 1);
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) buckets[k * bnx + i]!.push(p);
  }
  return {
    distance(x: number, z: number, maxD: number): number {
      const i = Math.floor((x - bx0) / B), k = Math.floor((z - bz0) / B);
      if (i < 0 || k < 0 || i >= bnx || k >= bnz) return Infinity;
      let best = maxD * maxD;
      let found = false;
      for (const p of buckets[k * bnx + i]!) {
        const ax = pieces[p]!, az = pieces[p + 1]!, bx = pieces[p + 2]!, bz = pieces[p + 3]!;
        const dx = bx - ax, dz = bz - az;
        const len2 = dx * dx + dz * dz;
        let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = ax + dx * t - x, cz = az + dz * t - z;
        const d2 = cx * cx + cz * cz;
        if (d2 < best) {
          best = d2;
          found = true;
        }
      }
      return found ? Math.sqrt(best) : Infinity;
    },
  };
}

/** True if (x, z) lies inside any polygon of the list (helper for callers). */
export function insideAny(x: number, z: number, polys: readonly Polygon[]): boolean {
  for (const p of polys) if (pointInPolygon(x, z, p)) return true;
  return false;
}
