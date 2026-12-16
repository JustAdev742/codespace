/**
 * District street generators: candidate street centrelines (2-D polylines with class, lanes,
 * names) for every district according to its `streets.pattern`. The planar graph builder
 * (graph.ts) later deconflicts them against the trunk network and each other, cuts them where
 * they would cross a freeway at grade, joins dangling ends and makes the junctions.
 *
 *   grid     straight lines on the district's rotated grid (block size from the spec), phase-
 *            aligned to the trunk roads running through the district so arterials become grid
 *            lines; every third line is an avenue in dense districts; downtown has numbered
 *            cross streets and alternating one-way local streets.
 *   organic  a domain-warped grid: long curving residential streets, sparser cross streets,
 *            some dropped (longer blocks), some split into pairs of cul-de-sacs, plus courts.
 *   winding  hillside streets traced along the contours of the (smoothed) terrain, spaced by
 *            the block size, joined by connectors at a walkable grade (switchbacks if needed).
 *   rural    a few lanes from farms and trailheads to the nearest road, routed with the
 *            grade-constrained router.
 *   none     special districts: service road grids inside port yards and the airport landside.
 *
 * Everything is clipped to the district's power-diagram cell and to the land-use mask (no
 * streets in water, near the shore, in parks, on beaches, in restricted zones or the plaza).
 * Deterministic: all randomness comes from Rng/gradNoise seeded by (world seed, district id).
 */
import { clamp, pointInPolygon, polygonArea, polylineLength, type Polygon, type Vec2 } from '../../math/geom2d';
import { hashString, Rng } from '../../math/rng';
import { districtCells } from '../districtCells';
import type { IslandGeo } from '../geo';
import type { DistrictSpec, MapSpec } from '../spec';
import { M_BEACH, M_LAKE, M_LAND, M_NEAR_WATER, M_PARK, M_PLAZA, M_RESTRICTED, type LandMask } from './mask';
import { NameAllocator, themeOf, type NameKind } from './names';
import { gradNoise, subSeed } from './noise';
import { despike, fillet, removeLoops, routeGradeLimited, smoothedTerrain, switchbackClimb, type RouteTerrain } from './router';
import { SegmentGrid } from './spatial';
import type { TerrainModel } from './terrain';
import type { TrunkBuild } from './trunk';

export type StreetKind = 'grid' | 'avenue' | 'organic' | 'court' | 'contour' | 'connector' | 'rural' | 'service';

export interface StreetLine {
  pts: Vec2[];
  cls: 'collector' | 'local' | 'service';
  kind: StreetKind;
  name: string;
  district: string;
  lanes: number;
  oneWay: boolean;
  speedKmh: number;
  /** Deliberate cul-de-sacs (turning circles) at the first / last point. */
  culDeSac: [boolean, boolean];
}

export interface StreetContext {
  spec: MapSpec;
  geo: IslandGeo;
  terrain: TerrainModel;
  mask: LandMask;
  seed: number;
  trunk: TrunkBuild;
}

/** Mask bits a public street may not enter. */
export const STREET_BLOCKED = M_NEAR_WATER | M_PARK | M_BEACH | M_RESTRICTED | M_PLAZA | M_LAKE;

const CITY_ARCHETYPES = new Set(['cbd', 'premium_commercial', 'uptown', 'urban_mixed', 'urban_dense', 'civic_medical', 'industrial', 'park_neighbourhood']);

export interface StreetStats {
  perDistrict: Record<string, { lines: number; length: number; ms: number }>;
  ms: number;
}

/** Generate candidate streets for every district. */
export function generateStreets(ctx: StreetContext): { lines: StreetLine[]; stats: StreetStats } {
  const t0 = nowMs();
  const cells = districtCells(ctx.spec);
  const used = new Set<string>();
  for (const r of ctx.spec.roads) used.add(r.name);
  for (const l of ctx.trunk.lines) used.add(l.name);
  const lines: StreetLine[] = [];
  const stats: StreetStats = { perDistrict: {}, ms: 0 };
  // Rural lanes route to the nearest road: index trunk + streets generated so far.
  ctx.spec.districts.forEach((d, i) => {
    const poly = cells[i]!.polygon as Vec2[];
    if (poly.length < 3) return;
    const t1 = nowMs();
    const names = new NameAllocator(ctx.seed, d.id, themeOf(d.archetype), used);
    let out: StreetLine[];
    switch (d.streets.pattern) {
      case 'grid':
        out = gridStreets(ctx, d, poly, names);
        break;
      case 'organic':
        out = organicStreets(ctx, d, poly, names);
        break;
      case 'winding':
        out = windingStreets(ctx, d, poly, names);
        break;
      case 'rural':
        out = ruralStreets(ctx, d, poly, names, lines);
        break;
      default:
        out = specialStreets(ctx, d, poly, names);
    }
    lines.push(...out);
    stats.perDistrict[d.id] = { lines: out.length, length: out.reduce((a, l) => a + polylineLength(l.pts), 0), ms: nowMs() - t1 };
  });
  stats.ms = nowMs() - t0;
  return { lines, stats };
}

// ------------------------------------------------------------------------------------------------
// Grid
// ------------------------------------------------------------------------------------------------

interface Frame {
  ux: number;
  uz: number;
  wx: number;
  wz: number;
}

function frameOf(orientationDeg: number): Frame {
  // Clockwise from north on the map (x east, z south): the grid's x' axis is east rotated by θ.
  const th = (orientationDeg * Math.PI) / 180;
  return { ux: Math.cos(th), uz: Math.sin(th), wx: -Math.sin(th), wz: Math.cos(th) };
}

function extents(poly: readonly Vec2[], f: Frame): { u0: number; u1: number; w0: number; w1: number } {
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const p of poly) {
    const u = p[0] * f.ux + p[1] * f.uz, w = p[0] * f.wx + p[1] * f.wz;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    w0 = Math.min(w0, w);
    w1 = Math.max(w1, w);
  }
  return { u0, u1, w0, w1 };
}

/**
 * Phase (0..spacing) of grid lines along one axis so that they coincide with the trunk roads
 * running parallel to them inside the district (weighted mode of the trunk roads' offsets).
 * `ax, az` is the axis the offset is measured along; lines run perpendicular to it.
 */
function trunkPhase(ctx: StreetContext, poly: readonly Vec2[], ax: number, az: number, spacing: number, fallback: number): number {
  const bins = new Float64Array(Math.max(1, Math.round(spacing / 2)));
  let total = 0;
  for (const L of ctx.trunk.lines) {
    if (L.cls === 'freeway' || L.cls === 'ramp') continue;
    for (let i = 0; i + 1 < L.x.length; i += 2) {
      const x = L.x[i]!, z = L.z[i]!;
      if (!pointInPolygon(x, z, poly as Vec2[])) continue;
      const j = Math.min(L.x.length - 1, i + 2);
      const dx = L.x[j]! - x, dz = L.z[j]! - z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      // Parallel to the lines = perpendicular to the measuring axis.
      const along = Math.abs((dx * ax + dz * az) / len);
      if (along > 0.12) continue;
      const off = x * ax + z * az;
      const ph = ((off % spacing) + spacing) % spacing;
      bins[Math.min(bins.length - 1, Math.floor((ph / spacing) * bins.length))]! += len;
      total += len;
    }
  }
  if (total < 150) return fallback;
  let best = 0;
  for (let i = 0; i < bins.length; i++) {
    const w = bins[i]! + 0.5 * (bins[(i + 1) % bins.length]! + bins[(i + bins.length - 1) % bins.length]!);
    const bw = bins[best]! + 0.5 * (bins[(best + 1) % bins.length]! + bins[(best + bins.length - 1) % bins.length]!);
    if (w > bw) best = i;
  }
  return ((best + 0.5) / bins.length) * spacing;
}

function gridStreets(ctx: StreetContext, d: DistrictSpec, poly: Vec2[], names: NameAllocator): StreetLine[] {
  const f = frameOf(d.streets.orientationDeg);
  const [bu, bw] = d.streets.block;
  const e = extents(poly, f);
  const seedU = d.seed[0] * f.ux + d.seed[1] * f.uz, seedW = d.seed[0] * f.wx + d.seed[1] * f.wz;
  const pu = trunkPhase(ctx, poly, f.ux, f.uz, bu, (((seedU + bu / 2) % bu) + bu) % bu);
  const pw = trunkPhase(ctx, poly, f.wx, f.wz, bw, (((seedW + bw / 2) % bw) + bw) % bw);
  const city = CITY_ARCHETYPES.has(d.archetype);
  const avenues = city && d.density >= 0.5;
  const cbd = d.archetype === 'cbd';
  const service = d.archetype === 'airport';
  const allowed = streetAllowed(ctx.mask, service ? M_NEAR_WATER | M_RESTRICTED | M_LAKE : STREET_BLOCKED);
  const out: StreetLine[] = [];
  // Lines of constant u run along w ("north-south" in the grid frame), and vice versa.
  const kU0 = Math.ceil((e.u0 - pu) / bu), kU1 = Math.floor((e.u1 - pu) / bu);
  const kW0 = Math.ceil((e.w0 - pw) / bw), kW1 = Math.floor((e.w1 - pw) / bw);
  const make = (u: number | null, w: number | null, k: number, numberIndex: number) => {
    const a: Vec2 = u !== null ? at(f, u, e.w0 - 10) : at(f, e.u0 - 10, w!);
    const b: Vec2 = u !== null ? at(f, u, e.w1 + 10) : at(f, e.u1 + 10, w!);
    const seg = clipSegmentConvex(a, b, poly);
    if (!seg) return;
    const isAvenue = avenues && ((k % 3) + 3) % 3 === 0;
    const kind: StreetKind = isAvenue ? 'avenue' : 'grid';
    const cls = service ? 'service' : isAvenue ? 'collector' : 'local';
    let name: string;
    if (service) name = names.next('service');
    else if (cbd && w !== null && !isAvenue) name = names.numbered(numberIndex);
    else name = names.next(isAvenue ? 'avenue' : 'street');
    const lanes = isAvenue && d.density >= 0.75 ? 2 : 1;
    const oneWay = cbd && !isAvenue;
    for (const run of clipByGrade(clipByMask(densify([seg[0], seg[1]], 20), allowed, 4, 40), ctx.terrain, STREET_MAX_TERRAIN_GRADE, 40)) {
      // Alternate one-way directions street by street.
      const pts = oneWay && k % 2 !== 0 ? run.reverse() : run;
      out.push({ pts, cls, kind, name, district: d.id, lanes, oneWay, speedKmh: service ? 30 : isAvenue ? 50 : 40, culDeSac: [false, false] });
    }
  };
  for (let k = kU0; k <= kU1; k++) make(pu + k * bu, null, k, 0);
  for (let k = kW0; k <= kW1; k++) make(null, pw + k * bw, k, k - kW0 + 1);
  return out;
}

function at(f: Frame, u: number, w: number): Vec2 {
  return [u * f.ux + w * f.wx, u * f.uz + w * f.wz];
}

// ------------------------------------------------------------------------------------------------
// Organic suburbs
// ------------------------------------------------------------------------------------------------

function organicStreets(ctx: StreetContext, d: DistrictSpec, poly: Vec2[], names: NameAllocator): StreetLine[] {
  const f = frameOf(d.streets.orientationDeg + 17);
  const [bu, bw] = d.streets.block;
  const e = extents(poly, f);
  const rng = new Rng((ctx.seed ^ hashString(`organic:${d.id}`)) >>> 0);
  const s1 = subSeed(ctx.seed ^ hashString(d.id), 1), s2 = subSeed(ctx.seed ^ hashString(d.id), 2);
  const A = 0.3 * Math.min(bu, bw), L = 420;
  const warp = (u: number, w: number): Vec2 => {
    const du = A * gradNoise(u / L, w / L, s1) + 0.35 * A * gradNoise(u / (L * 0.4), w / (L * 0.4), s2);
    const dw = A * gradNoise(u / L + 31.7, w / L - 12.3, s2) + 0.35 * A * gradNoise(u / (L * 0.4) - 7.1, w / (L * 0.4) + 3.3, s1);
    return at(f, u + du, w + dw);
  };
  const allowed = streetAllowed(ctx.mask, STREET_BLOCKED);
  const out: StreetLine[] = [];
  const add = (pts: Vec2[], kind: StreetKind, nameKind: NameKind, cul: [boolean, boolean], minLen = 40) => {
    const inside = clipPolylineConvex(pts, poly);
    for (const run0 of inside) {
      const runs = clipByGrade(clipByMask(run0, allowed, 4, minLen), ctx.terrain, STREET_MAX_TERRAIN_GRADE, minLen);
      const name = names.next(nameKind);
      for (const run of runs) {
        // A cul-de-sac flag survives only if the run still ends where the stub ended.
        const c0 = cul[0] && dist2(run[0]!, pts[0]!) < 25, c1 = cul[1] && dist2(run[run.length - 1]!, pts[pts.length - 1]!) < 25;
        out.push({ pts: run, cls: 'local', kind, name, district: d.id, lanes: 1, oneWay: false, speedKmh: 40, culDeSac: [c0, c1] });
      }
    }
  };
  const pu = rng.range(0, bu), pw = rng.range(0, bw);
  const kW0 = Math.floor((e.w0 - pw) / bw) - 1, kW1 = Math.ceil((e.w1 - pw) / bw) + 1;
  const crossStep = bu * 1.6;
  const kU0 = Math.floor((e.u0 - pu) / crossStep) - 1, kU1 = Math.ceil((e.u1 - pu) / crossStep) + 1;
  // Long streets along u.
  for (let k = kW0; k <= kW1; k++) {
    const w = pw + k * bw;
    const pts: Vec2[] = [];
    for (let u = e.u0 - 40; u <= e.u1 + 40; u += 15) pts.push(warp(u, w));
    add(pts, 'organic', 'street', [false, false]);
  }
  // Cross streets: per block-row segment keep / drop / split into two cul-de-sacs.
  for (let j = kU0; j <= kU1; j++) {
    const u = pu + j * crossStep + rng.range(-0.2, 0.2) * crossStep;
    for (let k = kW0; k < kW1; k++) {
      const wa = pw + k * bw, wb = wa + bw;
      const r = rng.next();
      const seg = (from: number, to: number): Vec2[] => {
        const pts: Vec2[] = [];
        const n = Math.max(2, Math.ceil(Math.abs(to - from) / 15));
        for (let i = 0; i <= n; i++) pts.push(warp(u, from + ((to - from) * i) / n));
        return pts;
      };
      if (r < 0.55) add(seg(wa, wb), 'organic', 'lane', [false, false]);
      else if (r < 0.78) {
        add(seg(wa, wa + bw * 0.38), 'court', 'court', [false, true], 30);
        add(seg(wb, wb - bw * 0.38), 'court', 'court', [false, true], 30);
      }
    }
  }
  // Courts: short cul-de-sacs off the long streets, mid-block.
  for (let k = kW0; k <= kW1; k++) {
    for (let j = kU0; j <= kU1; j++) {
      if (rng.next() > 0.35) continue;
      const u = pu + (j + 0.5) * crossStep;
      const w = pw + k * bw;
      const dir = rng.chance(0.5) ? 1 : -1;
      const pts: Vec2[] = [];
      for (let i = 0; i <= 4; i++) pts.push(warp(u, w + dir * bw * 0.36 * (i / 4)));
      add(pts, 'court', 'court', [false, true], 30);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Winding hillside streets
// ------------------------------------------------------------------------------------------------

function windingStreets(ctx: StreetContext, d: DistrictSpec, poly: Vec2[], names: NameAllocator): StreetLine[] {
  const block = d.streets.block[0];
  const sep = block * 0.5;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  const field = smoothedTerrain({ height: (x, z) => ctx.terrain.macroHeight(x, z) }, minX - 100, minZ - 100, maxX + 100, maxZ + 100, 10, 30);
  const allowed = streetAllowed(ctx.mask, STREET_BLOCKED);
  const ok = (x: number, z: number) => pointInPolygon(x, z, poly) && allowed(x, z);
  const rng = new Rng((ctx.seed ^ hashString(`winding:${d.id}`)) >>> 0);
  const grid = new SegmentGrid(32);
  const contours: Vec2[][] = [];
  const near = (x: number, z: number, r: number, self: number) =>
    grid.nearest(x, z, r, (s) => grid.owner(s) !== self) !== null;
  // Seeds on a jittered lattice, visited in a shuffled but deterministic order.
  const seeds: Vec2[] = [];
  for (let z = minZ + sep / 2; z < maxZ; z += sep) for (let x = minX + sep / 2; x < maxX; x += sep) seeds.push([x + rng.range(-0.3, 0.3) * sep, z + rng.range(-0.3, 0.3) * sep]);
  rng.shuffle(seeds);
  const eps = 15, step = 8;
  for (const s of seeds) {
    if (!ok(s[0], s[1]) || near(s[0], s[1], sep * 0.9, -1)) continue;
    const id = contours.length;
    const trace = (sign: number): Vec2[] => {
      const out: Vec2[] = [];
      let x = s[0], z = s[1], pdx = 0, pdz = 0;
      for (let i = 0; i < 220; i++) {
        const gx = (field.height(x + eps, z) - field.height(x - eps, z)) / (2 * eps);
        const gz = (field.height(x, z + eps) - field.height(x, z - eps)) / (2 * eps);
        const g = Math.hypot(gx, gz);
        let dx: number, dz: number;
        if (g < 0.01) {
          if (i === 0) break;
          dx = pdx;
          dz = pdz;
        } else {
          dx = (-gz / g) * sign;
          dz = (gx / g) * sign;
          if (i > 0 && dx * pdx + dz * pdz < 0) {
            dx = -dx;
            dz = -dz;
          }
          if (i > 0 && dx * pdx + dz * pdz < 0.7) break; // too sharp: the contour folds back
        }
        x += dx * step;
        z += dz * step;
        if (!ok(x, z) || near(x, z, sep * 0.55, id)) break;
        out.push([x, z]);
        pdx = dx;
        pdz = dz;
      }
      return out;
    };
    const fwd = trace(1), back = trace(-1);
    const line: Vec2[] = [...back.reverse(), [s[0], s[1]], ...fwd];
    if (polylineLength(line) < 140) continue;
    contours.push(line);
    grid.addPolyline(id, line);
  }
  const out: StreetLine[] = [];
  for (const c of contours) out.push({ pts: c, cls: 'local', kind: 'contour', name: names.next('drive'), district: d.id, lanes: 1, oneWay: false, speedKmh: 40, culDeSac: [false, false] });
  // Connectors between neighbouring contour streets.
  const used: Vec2[] = [];
  contours.forEach((c, id) => {
    const len = polylineLength(c);
    for (let sAt = block * 0.5; sAt < len; sAt += block * 1.4) {
      const p = pointAt(c, sAt);
      if (used.some((q) => dist2(p, q) < (block * 0.7) ** 2)) continue;
      const hit = grid.nearest(p[0], p[1], block * 1.6, (sg) => grid.owner(sg) !== id);
      if (!hit) continue;
      const qx = grid.ax(hit.seg) + (grid.bx(hit.seg) - grid.ax(hit.seg)) * hit.t;
      const qz = grid.az(hit.seg) + (grid.bz(hit.seg) - grid.az(hit.seg)) * hit.t;
      const q: Vec2 = [qx, qz];
      const dd = Math.sqrt(hit.d2);
      if (dd < 25) continue;
      const dh = Math.abs(field.height(qx, qz) - field.height(p[0], p[1]));
      let path: Vec2[] | null = null;
      if (dh / dd <= 0.13 && straightOk(p, q, ok)) path = [p, q];
      else {
        const lo = field.height(p[0], p[1]) <= field.height(qx, qz) ? p : q, hi = lo === p ? q : p;
        const r = switchbackClimb([lo, hi], field, { grade: 0.1, halfWidth: Math.max(60, dd * 0.6), hairpinRadius: 9, hairpinSearch: 60, blocked: (x, z) => !ok(x, z) });
        if (r.reached && polylineLength(r.points) < dd * 6) {
          // Round the hand-over corner and any spike so the climb reads as a driven lane.
          const pts = fillet(despike(removeLoops([...r.points, hi]), 100, 12), 30, 6, 4);
          path = lo === p ? pts : pts.reverse();
        }
      }
      if (!path) continue;
      used.push(p, q);
      out.push({ pts: densify(path, 15), cls: 'local', kind: 'connector', name: names.next('lane'), district: d.id, lanes: 1, oneWay: false, speedKmh: 30, culDeSac: [false, false] });
    }
  });
  return out;
}

// ------------------------------------------------------------------------------------------------
// Rural lanes
// ------------------------------------------------------------------------------------------------

function ruralStreets(ctx: StreetContext, d: DistrictSpec, poly: Vec2[], names: NameAllocator, earlier: readonly StreetLine[]): StreetLine[] {
  const block = d.streets.block[0];
  const rng = new Rng((ctx.seed ^ hashString(`rural:${d.id}`)) >>> 0);
  const area = Math.abs(polygonArea(poly));
  const want = clamp(Math.round(area / (block * block * 5)), 1, 7);
  const grid = new SegmentGrid(64);
  let owner = 0;
  for (const L of ctx.trunk.lines) {
    if (L.cls === 'freeway' || L.cls === 'ramp') continue;
    for (let i = 0; i + 1 < L.x.length; i++) {
      if (L.structure[i] !== 0) continue;
      grid.add(owner, i, L.x[i]!, L.z[i]!, L.x[i + 1]!, L.z[i + 1]!);
    }
    owner++;
  }
  for (const s of earlier) grid.addPolyline(owner++, s.pts);
  const macro = { height: (x: number, z: number) => ctx.terrain.macroHeight(x, z) };
  const okMask = streetAllowed(ctx.mask, M_NEAR_WATER | M_PARK | M_LAKE | M_BEACH);
  const blocked = (x: number, z: number) => !okMask(x, z);
  const targets: Vec2[] = [];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  for (let attempt = 0; attempt < 400 && targets.length < want; attempt++) {
    const x = rng.range(minX, maxX), z = rng.range(minZ, maxZ);
    if (!pointInPolygon(x, z, poly) || !okMask(x, z)) continue;
    if (ctx.terrain.slopeDeg(x, z) > 18) continue;
    if (targets.some((t) => dist2(t, [x, z]) < (block * 1.2) ** 2)) continue;
    targets.push([x, z]);
  }
  const out: StreetLine[] = [];
  for (const t of targets) {
    const hit = grid.nearest(t[0], t[1], 2200);
    if (!hit) continue;
    const dd = Math.sqrt(hit.d2);
    if (dd < 60) continue;
    const qx = grid.ax(hit.seg) + (grid.bx(hit.seg) - grid.ax(hit.seg)) * hit.t;
    const qz = grid.az(hit.seg) + (grid.bz(hit.seg) - grid.az(hit.seg)) * hit.t;
    const res = routeGradeLimited(t[0], t[1], qx, qz, macro, { cell: 20, maxGrade: 0.11, margin: 250, blocked, maxExpansions: 400_000 });
    if (!res) continue;
    const pts = smoothCorners(res.points);
    out.push({ pts, cls: 'local', kind: 'rural', name: names.next('road'), district: d.id, lanes: 1, oneWay: false, speedKmh: 50, culDeSac: [false, false] });
    grid.addPolyline(owner++, pts);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Special districts (port yards, airport landside)
// ------------------------------------------------------------------------------------------------

function specialStreets(ctx: StreetContext, d: DistrictSpec, poly: Vec2[], names: NameAllocator): StreetLine[] {
  if (d.archetype === 'airport') {
    // Landside service grid (outside the airfield, which the mask marks restricted).
    return gridStreets(ctx, { ...d, streets: { ...d.streets, block: [260, 170] } }, poly, names);
  }
  const out: StreetLine[] = [];
  const allowed = streetAllowed(ctx.mask, M_NEAR_WATER | M_LAKE);
  for (const zn of ctx.spec.zones) {
    if (zn.kind !== 'port') continue;
    const zp = zn.polygon as Vec2[];
    const c = centroid(zp);
    if (zn.districtId ? zn.districtId !== d.id : !pointInPolygon(c[0], c[1], poly)) continue;
    // Align the yard grid with the zone's longest edge.
    let best = 0, ang = 0;
    for (let i = 0; i < zp.length; i++) {
      const a = zp[i]!, b = zp[(i + 1) % zp.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > best) {
        best = l;
        ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      }
    }
    const f: Frame = { ux: Math.cos(ang), uz: Math.sin(ang), wx: -Math.sin(ang), wz: Math.cos(ang) };
    const e = extents(zp, f);
    const inZone = (x: number, z: number) => pointInPolygon(x, z, zp) && pointInPolygon(x, z, poly) && allowed(x, z);
    const lines = (spacing: number, alongU: boolean) => {
      const lo = alongU ? e.w0 : e.u0, hi = alongU ? e.w1 : e.u1;
      for (let v = lo + spacing * 0.5; v < hi; v += spacing) {
        const a = alongU ? at(f, e.u0 - 5, v) : at(f, v, e.w0 - 5);
        const b = alongU ? at(f, e.u1 + 5, v) : at(f, v, e.w1 + 5);
        for (const run of clipByMask(densify([a, b], 20), inZone, 4, 60)) {
          out.push({ pts: run, cls: 'service', kind: 'service', name: names.next('service'), district: d.id, lanes: 1, oneWay: false, speedKmh: 30, culDeSac: [false, false] });
        }
      }
    };
    lines(110, true);
    lines(240, false);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------------

export function streetAllowed(mask: LandMask, blockedBits: number): (x: number, z: number) => boolean {
  return (x, z) => {
    const m = mask.at(x, z);
    return (m & M_LAND) !== 0 && (m & blockedBits) === 0;
  };
}

/** Cyrus–Beck clip of segment AB to a convex polygon (any winding). */
export function clipSegmentConvex(a: Vec2, b: Vec2, poly: readonly Vec2[]): [Vec2, Vec2] | null {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const n = poly.length;
  // Orientation sign so that "inside" is consistent.
  let area = 0;
  for (let i = 0; i < n; i++) {
    const p = poly[i]!, q = poly[(i + 1) % n]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  const sgn = area >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const p = poly[i]!, q = poly[(i + 1) % n]!;
    // Inward normal of edge pq.
    const ex = q[0] - p[0], ez = q[1] - p[1];
    const nx = -ez * sgn, nz = ex * sgn;
    const num = (a[0] - p[0]) * nx + (a[1] - p[1]) * nz; // > 0 inside
    const den = dx * nx + dz * nz;
    if (Math.abs(den) < 1e-12) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [
    [a[0] + dx * t0, a[1] + dz * t0],
    [a[0] + dx * t1, a[1] + dz * t1],
  ];
}

/** Clip a polyline to a convex polygon; returns the inside runs. */
export function clipPolylineConvex(pts: readonly Vec2[], poly: readonly Vec2[]): Vec2[][] {
  const runs: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const seg = clipSegmentConvex(pts[i]!, pts[i + 1]!, poly);
    if (!seg) {
      if (cur) runs.push(cur);
      cur = null;
      continue;
    }
    const enters = dist2(seg[0], pts[i]!) > 1e-6;
    if (!cur || enters) {
      if (cur) runs.push(cur);
      cur = [seg[0]];
    }
    cur.push(seg[1]);
    if (dist2(seg[1], pts[i + 1]!) > 1e-6) {
      runs.push(cur);
      cur = null;
    }
  }
  if (cur) runs.push(cur);
  return runs.filter((r) => r.length >= 2);
}

/**
 * Grid and organic streets are laid on the terrain as they come: where the ground along a street
 * is steeper than this (over 30 m), the street is cut — city grids stop at hillsides instead of
 * running straight up them (the winding pattern handles hills).
 */
export const STREET_MAX_TERRAIN_GRADE = 0.16;

/** Split runs where the terrain grade along them (over ±15 m) exceeds maxGrade; drop short pieces. */
export function clipByGrade(runs: readonly Vec2[][], terrain: { height(x: number, z: number): number }, maxGrade: number, minLen: number): Vec2[][] {
  const out: Vec2[][] = [];
  for (const run of runs) {
    const pts = densify(run, 10);
    const n = pts.length;
    const h = pts.map((q) => terrain.height(q[0], q[1]));
    const cum: number[] = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
    const bad = new Uint8Array(n);
    let j0 = 0, j1 = 0;
    for (let i = 0; i < n; i++) {
      while (cum[i]! - cum[j0]! > 15) j0++;
      while (j1 + 1 < n && cum[j1 + 1]! - cum[i]! <= 15) j1++;
      const span = cum[j1]! - cum[j0]!;
      if (span > 5 && Math.abs(h[j1]! - h[j0]!) / span > maxGrade) bad[i] = 1;
    }
    let cur: Vec2[] = [];
    const flush = () => {
      if (cur.length >= 2 && polylineLength(cur) >= minLen) out.push(cur);
      cur = [];
    };
    for (let i = 0; i < n; i++) {
      if (bad[i]) flush();
      else cur.push(pts[i]!);
    }
    flush();
  }
  return out;
}

/** Split a polyline into the runs where `ok` holds (sampled every `step` m); drop short runs. */
export function clipByMask(pts: readonly Vec2[], ok: (x: number, z: number) => boolean, step: number, minLen: number): Vec2[][] {
  const runs: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  const flush = () => {
    if (cur && cur.length >= 2 && polylineLength(cur) >= minLen) runs.push(cur);
    cur = null;
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const t = k / n;
      const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      if (ok(x, z)) {
        if (!cur) cur = [[x, z]];
        else if (k === n || k === 0) cur.push([x, z]);
      } else if (cur) {
        // Close the run at the last good sample.
        const tp = (k - 1) / n;
        const px = a[0] + (b[0] - a[0]) * tp, pz = a[1] + (b[1] - a[1]) * tp;
        const last = (cur as Vec2[])[(cur as Vec2[]).length - 1]!;
        if (dist2(last, [px, pz]) > 1e-6) (cur as Vec2[]).push([px, pz]);
        flush();
      }
    }
  }
  flush();
  return runs;
}

/** Insert points so that no segment is longer than `step`. */
export function densify(pts: readonly Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [pts[0]!];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

function smoothCorners(pts: readonly Vec2[]): Vec2[] {
  // Chaikin corner cutting (two rounds), ends fixed.
  let cur = pts.slice() as Vec2[];
  for (let r = 0; r < 2; r++) {
    if (cur.length < 3) break;
    const next: Vec2[] = [cur[0]!];
    for (let i = 0; i + 1 < cur.length; i++) {
      const a = cur[i]!, b = cur[i + 1]!;
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(cur[cur.length - 1]!);
    cur = next;
  }
  return cur;
}

function straightOk(a: Vec2, b: Vec2, ok: (x: number, z: number) => boolean): boolean {
  const n = Math.max(2, Math.ceil(Math.sqrt(dist2(a, b)) / 6));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (!ok(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false;
  }
  return true;
}

function pointAt(pts: readonly Vec2[], s: number): Vec2 {
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + l >= s) {
      const t = l > 0 ? (s - acc) / l : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    acc += l;
  }
  return pts[pts.length - 1]!;
}

function centroid(poly: readonly Vec2[]): Vec2 {
  let x = 0, z = 0;
  for (const p of poly) {
    x += p[0];
    z += p[1];
  }
  return [x / poly.length, z / poly.length];
}

function dist2(a: Vec2, b: Vec2): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export type { Polygon, RouteTerrain };
