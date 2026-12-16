/**
 * Hand-authored parametric landmarks and the special sites (container port, airport).
 *
 * A landmark definition is a small stack of parts in a local frame (u along the street front,
 * v inwards, origin at the footprint centre): rectangles and n-gons with heights above ground.
 * Downtown landmarks are fitted into the city block that contains their POI — oriented to the
 * block's longest street front, scaled down horizontally if the block is smaller than the
 * design (heights are kept), and moved towards the block centre until they fit. Other
 * landmarks are placed at their POI, searching outwards in a deterministic spiral for a spot
 * clear of roads, rails and water. The railway station is placed beside the track nearest its
 * POI (platform canopy along the track, hall behind it), sliding along the line until it is clear.
 * Display names come from the POI spec, so the map, the HUD and the plans agree.
 *
 * Special sites: gantry cranes along the quay of every port yard, stacked container blocks
 * behind them, and the airport's runways, taxiway, apron and hangars as pavements and plans.
 */
import { pointInPolygon, type Vec2 } from '../../math/geom2d';
import { hashString, Rng } from '../../math/rng';
import type { IslandGeo } from '../geo';
import type { MapSpec, PoiSpec, ZoneSpec } from '../spec';
import type { Block } from './blocks';
import type { RailLine } from './roadTypes';
import { groundRange, partBox, polyInside } from './buildings';
import type { BuildingPart, BuildingPlan, GroundFloorUse, Pavement, RoofType } from './cityTypes';
import { centroidOf, frameExtents, rectFromFrame, signedArea } from './poly';

/** `rail: true` parts (platforms, canopies) are measured from the top of rail instead of the ground. */
type PartDef =
  | { shape: 'rect'; w: number; d: number; du?: number; dv?: number; h0: number; h1: number; roof: RoofType; rail?: boolean }
  | { shape: 'ngon'; r: number; sides: number; du?: number; dv?: number; h0: number; h1: number; roof: RoofType; rail?: boolean };

interface LandmarkDef {
  poi: string;
  id: string;
  /**
   * 'block': fit into the city block containing the POI; 'free': place at the POI;
   * 'rail': beside the railway nearest the POI (local −v side faces the track).
   */
  fit: 'block' | 'free' | 'rail';
  style: string;
  ground: GroundFloorUse;
  parts: PartDef[];
  /** Zone kinds the landmark may stand in (it is the reason the zone exists). */
  zones?: ReadonlyArray<ZoneSpec['kind']>;
  /** Orientation: 'block' (street front), 'zone' (first side of the zone it stands in), a fixed angle (rad). */
  orient?: 'zone' | number;
}

/** The landmark catalogue. Heights in metres above the ground floor. */
/** Gantry cranes per container quay. */
export const PORT_CRANES = 10;

export const LANDMARKS: readonly LandmarkDef[] = [
  {
    poi: 'meridian_tower', id: 'meridian_tower', fit: 'block', style: 'meridian_glass', ground: 'office_lobby',
    parts: [
      { shape: 'rect', w: 64, d: 64, h0: 0, h1: 28, roof: 'flat' },
      { shape: 'rect', w: 40, d: 40, h0: 28, h1: 252, roof: 'flat' },
      { shape: 'rect', w: 32, d: 32, h0: 252, h1: 300, roof: 'flat' },
      { shape: 'rect', w: 20, d: 20, h0: 300, h1: 312, roof: 'flat' },
      { shape: 'rect', w: 3, d: 3, h0: 312, h1: 330, roof: 'spire' },
    ],
  },
  {
    poi: 'city_hall', id: 'city_hall', fit: 'block', style: 'civic_beaux_arts', ground: 'civic',
    parts: [
      { shape: 'rect', w: 86, d: 44, h0: 0, h1: 24, roof: 'flat' },
      { shape: 'rect', w: 24, d: 24, h0: 24, h1: 52, roof: 'flat' },
      { shape: 'ngon', r: 9, sides: 16, h0: 52, h1: 64, roof: 'dome' },
    ],
  },
  {
    poi: 'pacific_trust_bank', id: 'pacific_trust_bank', fit: 'block', style: 'neoclassical_bank', ground: 'bank',
    parts: [
      { shape: 'rect', w: 52, d: 40, h0: 0, h1: 34, roof: 'flat' },
      { shape: 'rect', w: 52, d: 6, dv: -22, h0: 0, h1: 16, roof: 'gable' },
    ],
  },
  {
    poi: 'union_station_poi', id: 'santos_union_station', fit: 'rail', style: 'station_mission', ground: 'transport',
    parts: [
      { shape: 'rect', w: 120, d: 44, h0: 0, h1: 20, roof: 'curved' },
      { shape: 'rect', w: 11, d: 11, du: -52, dv: 14, h0: 0, h1: 48, roof: 'pyramid' },
      // Island platform beside the track (1 m above the rail head) and its canopy — at track
      // level, so on an elevated stretch the platform is elevated with the line.
      { shape: 'rect', w: 150, d: 9, dv: -26.5, h0: 0, h1: 1, roof: 'flat', rail: true },
      { shape: 'rect', w: 150, d: 9, dv: -26.5, h0: 5.2, h1: 6, roof: 'flat', rail: true },
    ],
  },
  {
    poi: 'pillbox_medical', id: 'pillbox_medical_center', fit: 'block', style: 'medical_white', ground: 'civic',
    parts: [
      { shape: 'rect', w: 80, d: 56, h0: 0, h1: 16, roof: 'flat' },
      { shape: 'rect', w: 52, d: 24, h0: 16, h1: 52, roof: 'helipad' },
    ],
  },
  {
    poi: 'ispd_central', id: 'ispd_central', fit: 'block', style: 'civic_concrete', ground: 'civic',
    parts: [{ shape: 'rect', w: 64, d: 40, h0: 0, h1: 26, roof: 'flat' }],
  },
  {
    poi: 'corona_observatory', id: 'corona_observatory', fit: 'free', style: 'observatory_deco', ground: 'civic',
    zones: ['park'], orient: 'zone',
    parts: [
      { shape: 'rect', w: 44, d: 18, h0: 0, h1: 11, roof: 'flat' },
      { shape: 'ngon', r: 10, sides: 20, du: -16, h0: 11, h1: 24, roof: 'dome' },
      { shape: 'ngon', r: 10, sides: 20, du: 16, h0: 11, h1: 20, roof: 'dome' },
    ],
  },
  {
    poi: 'oceanview_lighthouse', id: 'oceanview_lighthouse', fit: 'free', style: 'lighthouse_white', ground: 'none',
    zones: ['beach'], orient: 0,
    parts: [
      { shape: 'ngon', r: 4.5, sides: 16, h0: 0, h1: 30, roof: 'flat' },
      { shape: 'ngon', r: 3, sides: 12, h0: 30, h1: 36, roof: 'dome' },
      { shape: 'rect', w: 12, d: 8, du: 11, h0: 0, h1: 6, roof: 'gable' },
    ],
  },
  {
    poi: 'isi_terminal', id: 'isi_terminal', fit: 'free', style: 'terminal_glass', ground: 'transport',
    zones: ['airport'], orient: 0,
    parts: [
      { shape: 'rect', w: 300, d: 80, h0: 0, h1: 22, roof: 'curved' },
      { shape: 'rect', w: 120, d: 30, dv: 52, h0: 0, h1: 12, roof: 'flat' },
    ],
  },
  {
    poi: 'isi_tower', id: 'isi_control_tower', fit: 'free', style: 'tower_concrete', ground: 'transport',
    zones: ['airport'], orient: 0,
    parts: [
      { shape: 'rect', w: 24, d: 18, h0: 0, h1: 8, roof: 'flat' },
      { shape: 'rect', w: 9, d: 9, h0: 8, h1: 62, roof: 'flat' },
      { shape: 'ngon', r: 9, sides: 8, h0: 62, h1: 72, roof: 'flat' },
    ],
  },
  {
    poi: 'marina_yacht_club', id: 'marina_yacht_club', fit: 'free', style: 'club_white', ground: 'restaurant',
    parts: [{ shape: 'rect', w: 42, d: 24, h0: 0, h1: 9, roof: 'flat' }],
  },
  {
    poi: 'wetlands_cannery', id: 'wetlands_cannery', fit: 'free', style: 'shed_brick', ground: 'industrial',
    zones: ['wetlands'],
    parts: [
      { shape: 'rect', w: 70, d: 34, h0: 0, h1: 13, roof: 'sawtooth' },
      { shape: 'ngon', r: 2, sides: 10, du: 30, dv: 20, h0: 0, h1: 32, roof: 'flat' },
    ],
  },
  {
    poi: 'richman_country_club', id: 'richman_country_club', fit: 'free', style: 'estate_colonial', ground: 'restaurant',
    parts: [{ shape: 'rect', w: 56, d: 30, h0: 0, h1: 11, roof: 'hip' }],
  },
  {
    poi: 'davios_stadium', id: 'davios_stadium', fit: 'free', style: 'stadium_concrete', ground: 'none',
    zones: ['park'], orient: 0,
    parts: [{ shape: 'ngon', r: 92, sides: 24, h0: 0, h1: 30, roof: 'none' }],
  },
];

export interface LandmarkContext {
  spec: MapSpec;
  geo: IslandGeo;
  blocks: readonly Block[];
  blockAt(x: number, z: number): Block | null;
  heightAt(x: number, z: number): number;
  /** Clear of road corridors (+ margin) and rail beds. */
  roadClear(poly: readonly Vec2[], margin: number): boolean;
  rails: readonly RailLine[];
  seed: number;
}

export interface LandmarkResult {
  plans: BuildingPlan[];
  pavements: Pavement[];
  /** Landmark ids that could not be placed (should be empty). */
  failed: string[];
}

export function planLandmarks(ctx: LandmarkContext): LandmarkResult {
  const plans: BuildingPlan[] = [];
  const failed: string[] = [];
  const pois = new Map(ctx.spec.pois.map((p) => [p.id, p] as const));
  for (const def of LANDMARKS) {
    const poi = pois.get(def.poi);
    if (!poi) continue;
    const p =
      def.fit === 'block' ? placeInBlock(def, poi, ctx) ?? placeFree(def, poi, ctx)
      : def.fit === 'rail' ? placeByRail(def, poi, ctx)
      : placeFree(def, poi, ctx);
    if (p) plans.push(p);
    else failed.push(def.id);
  }
  const dam = planDam(ctx, pois.get('corona_dam_poi')?.name ?? null);
  if (dam) plans.push(dam);
  const port = planPort(ctx, plans);
  plans.push(...port.plans);
  const air = planAirport(ctx, plans);
  plans.push(...air.plans);
  return { plans, pavements: [...port.pavements, ...air.pavements], failed };
}

// ------------------------------------------------------------------------------------------------
// Placement
// ------------------------------------------------------------------------------------------------

function extentOf(def: LandmarkDef): { w: number; d: number } {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of def.parts) {
    const hw = p.shape === 'rect' ? p.w / 2 : p.r, hd = p.shape === 'rect' ? p.d / 2 : p.r;
    u0 = Math.min(u0, (p.du ?? 0) - hw);
    u1 = Math.max(u1, (p.du ?? 0) + hw);
    v0 = Math.min(v0, (p.dv ?? 0) - hd);
    v1 = Math.max(v1, (p.dv ?? 0) + hd);
  }
  return { w: Math.max(-u0, u1) * 2, d: Math.max(-v0, v1) * 2 };
}

/** Build the plan's parts at centre (cx, cz), axis u, horizontal scale s (rail parts from `railY`). */
function buildParts(def: LandmarkDef, cx: number, cz: number, ux: number, uz: number, s: number, groundY: number, railY = groundY): BuildingPart[] {
  const vx = -uz, vz = ux;
  return def.parts.map((p) => {
    const ox = cx + (ux * (p.du ?? 0) + vx * (p.dv ?? 0)) * s, oz = cz + (uz * (p.du ?? 0) + vz * (p.dv ?? 0)) * s;
    let footprint: Vec2[];
    if (p.shape === 'rect') footprint = rectFromFrame(ox, oz, ux, uz, (-p.w / 2) * s, (p.w / 2) * s, (-p.d / 2) * s, (p.d / 2) * s);
    else {
      footprint = [];
      const a0 = Math.atan2(uz, ux);
      for (let k = 0; k < p.sides; k++) {
        const a = a0 + (k / p.sides) * Math.PI * 2;
        footprint.push([ox + Math.cos(a) * p.r * s, oz + Math.sin(a) * p.r * s]);
      }
    }
    const base = p.rail ? railY : groundY;
    return { footprint, y0: base + p.h0, y1: base + p.h1, roof: p.roof };
  });
}

function makePlan(def: LandmarkDef, poi: PoiSpec, parts: BuildingPart[], base: number, groundY: number, district: string): BuildingPlan {
  // Parts that start at ground level reach down to the lowest ground point.
  for (const p of parts) if (Math.abs(p.y0 - groundY) < 1e-6) p.y0 = base;
  let top = -Infinity;
  for (const p of parts) top = Math.max(top, p.y1);
  const f = parts[0]!.footprint;
  const c = centroidOf(f);
  return {
    id: def.id, lot: null, block: -1, district, kind: 'landmark', footprint: f, baseY: base, groundY, height: top - groundY,
    floors: Math.max(1, Math.round((top - groundY) / 4)), groundFloorH: (top - groundY) / Math.max(1, Math.round((top - groundY) / 4)),
    floorH: (top - groundY) / Math.max(1, Math.round((top - groundY) / 4)), styleId: def.style, roof: def.parts[def.parts.length - 1]!.roof,
    landmarkId: def.id, name: poi.name, groundFloor: def.ground, parts, boxes: parts.map(partBox), driveway: null, entrance: c,
  };
}

function placeInBlock(def: LandmarkDef, poi: PoiSpec, ctx: LandmarkContext): BuildingPlan | null {
  const b = ctx.blockAt(poi.position[0], poi.position[1]);
  if (!b || !b.poly) return null;
  // Orientation: the block's longest accessible side.
  let ux = 1, uz = 0, best = -1;
  for (let i = 0; i < b.poly.length; i++) {
    if (b.tags[i]! < 0) continue;
    const a = b.poly[i]!, c = b.poly[(i + 1) % b.poly.length]!;
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l > best) {
      best = l;
      ux = (c[0] - a[0]) / l;
      uz = (c[1] - a[1]) / l;
    }
  }
  const ext = extentOf(def);
  const [u0, u1, v0, v1] = frameExtents(b.poly, 0, 0, ux, uz);
  const s0 = Math.min(1, (u1 - u0 - 4) / ext.w, (v1 - v0 - 4) / ext.d);
  const [bcx, bcz] = centroidOf(b.poly);
  for (let s = s0; s >= 0.55; s -= 0.05) {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const cx = poi.position[0] + (bcx - poi.position[0]) * t, cz = poi.position[1] + (bcz - poi.position[1]) * t;
      const parts = buildParts(def, cx, cz, ux, uz, s, 0);
      const all = parts.flatMap((p) => p.footprint);
      if (!parts.every((p) => polyInside(p.footprint, b.poly!))) continue;
      if (!parts.every((p) => ctx.roadClear(p.footprint, 1))) continue;
      const g = groundRange(ctx.heightAt, all);
      const placed = buildParts(def, cx, cz, ux, uz, s, g.top);
      return makePlan(def, poi, placed, g.base, g.top, b.district);
    }
  }
  return null;
}

function placeFree(def: LandmarkDef, poi: PoiSpec, ctx: LandmarkContext): BuildingPlan | null {
  let ux = 1, uz = 0;
  const zone = ctx.spec.zones.find((z) => pointInPolygon(poi.position[0], poi.position[1], z.polygon));
  if (def.orient === 'zone' && zone) {
    const a = zone.polygon[0]!, c = zone.polygon[1]!;
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    ux = (c[0] - a[0]) / l;
    uz = (c[1] - a[1]) / l;
  } else if (typeof def.orient === 'number') {
    ux = Math.cos(def.orient);
    uz = Math.sin(def.orient);
  }
  const allowed = new Set(def.zones ?? []);
  // Deterministic spiral: rings of 12 m.
  for (let ring = 0; ring <= 16; ring++) {
    const n = ring === 0 ? 1 : ring * 8;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const cx = poi.position[0] + Math.cos(a) * ring * 12, cz = poi.position[1] + Math.sin(a) * ring * 12;
      const parts = buildParts(def, cx, cz, ux, uz, 1, 0);
      if (!parts.every((p) => ctx.roadClear(p.footprint, 2))) continue;
      if (!parts.every((p) => p.footprint.every((q) => ctx.geo.isLand(q[0], q[1])))) continue;
      if (!zonesOk(ctx.spec, parts, allowed)) continue;
      const all = parts.flatMap((p) => p.footprint);
      const g = groundRange(ctx.heightAt, all);
      return makePlan(def, poi, buildParts(def, cx, cz, ux, uz, 1, g.top), g.base, g.top, poi.districtId);
    }
  }
  return null;
}

/**
 * Beside the railway: the frame's u axis follows the track nearest the POI and the parts'
 * −v side faces it, the nearest part edge kept just outside the rail bed. Tries offsets along
 * the line (0, ±10 m, … ±150 m), both sides, then smaller horizontal scales down to 0.6.
 */
function placeByRail(def: LandmarkDef, poi: PoiSpec, ctx: LandmarkContext): BuildingPlan | null {
  const [px, pz] = poi.position;
  let R: RailLine | null = null, k = 0, best = Infinity;
  for (const r of ctx.rails) {
    for (let i = 0; i < r.pts.length / 3; i++) {
      const d = Math.hypot(r.pts[i * 3]! - px, r.pts[i * 3 + 2]! - pz);
      if (d < best) {
        best = d;
        R = r;
        k = i;
      }
    }
  }
  if (!R || best > 200) return null;
  const n = R.pts.length / 3;
  let vNear = Infinity;
  for (const p of def.parts) vNear = Math.min(vNear, (p.dv ?? 0) - (p.shape === 'rect' ? p.d / 2 : p.r));
  const allowed = new Set(def.zones ?? []);
  /** Point, unit direction and rail-head height at arc length s. */
  const at = (s: number): [number, number, number, number, number] | null => {
    if (s < 0 || s > R.length) return null;
    let i = k;
    while (i > 0 && R.cum[i]! > s) i--;
    while (i < n - 2 && R.cum[i + 1]! < s) i++;
    const ax = R.pts[i * 3]!, az = R.pts[i * 3 + 2]!, bx = R.pts[i * 3 + 3]!, bz = R.pts[i * 3 + 5]!;
    const l = Math.hypot(bx - ax, bz - az) || 1;
    const t = Math.max(0, Math.min(1, (s - R.cum[i]!) / l));
    const y = R.pts[i * 3 + 1]! + (R.pts[i * 3 + 4]! - R.pts[i * 3 + 1]!) * t;
    return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / l, (bz - az) / l, y];
  };
  for (let sc = 1; sc >= 0.6 - 1e-9; sc -= 0.05) {
    for (let j = 0; j <= 30; j++) {
      const off = (j & 1 ? 1 : -1) * Math.ceil(j / 2) * 10;
      const f = at(R.cum[k]! + off);
      if (!f) continue;
      for (const side of [1, -1]) {
        // v = (−uz, ux) must point away from the track: flip u for the other side.
        const ux = f[2] * side, uz = f[3] * side;
        const gap = R.halfWidth + 2 + 1.5 - vNear * sc;
        const cx = f[0] + -uz * gap, cz = f[1] + ux * gap;
        const parts = buildParts(def, cx, cz, ux, uz, sc, 0);
        if (!parts.every((p) => ctx.roadClear(p.footprint, 1))) continue;
        if (!parts.every((p) => p.footprint.every((q) => ctx.geo.isLand(q[0], q[1])))) continue;
        if (!zonesOk(ctx.spec, parts, allowed)) continue;
        const g = groundRange(ctx.heightAt, parts.flatMap((p) => p.footprint));
        const b = ctx.blockAt(cx, cz);
        return makePlan(def, poi, buildParts(def, cx, cz, ux, uz, sc, g.top, Math.max(g.top - 1, f[4])), g.base, g.top, b?.district ?? poi.districtId);
      }
    }
  }
  return null;
}

/** No part overlaps a park/beach/plaza/restricted zone unless its kind is allowed. */
function zonesOk(spec: MapSpec, parts: readonly BuildingPart[], allowed: ReadonlySet<string>): boolean {
  for (const z of spec.zones) {
    if (allowed.has(z.kind)) continue;
    for (const p of parts) if (polysOverlap(p.footprint, z.polygon)) return false;
  }
  return true;
}

export function polysOverlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  for (const q of a) if (pointInPolygon(q[0], q[1], b)) return true;
  for (const q of b) if (pointInPolygon(q[0], q[1], a)) return true;
  for (let i = 0; i < a.length; i++) {
    const p0 = a[i]!, p1 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j++) {
      const q0 = b[j]!, q1 = b[(j + 1) % b.length]!;
      const d1 = cr(q0, q1, p0), d2 = cr(q0, q1, p1), d3 = cr(p0, p1, q0), d4 = cr(p0, p1, q1);
      if (d1 * d2 < 0 && d3 * d4 < 0) return true;
    }
  }
  return false;
}

function cr(o: Vec2, a: Vec2, b: Vec2): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

// ------------------------------------------------------------------------------------------------
// Corona Dam
// ------------------------------------------------------------------------------------------------

/**
 * The dam wall across the gorge below the reservoir: perpendicular to the lake → dam direction
 * (the same axis terrain.ts carves the gorge along), as long as the dam zone is wide, crest
 * 4 m above the reservoir surface. The reservoir road crosses on its crest, so the dam is the
 * one plan allowed to overlap a road corridor.
 */
function planDam(ctx: LandmarkContext, name: string | null): BuildingPlan | null {
  const zone = ctx.spec.zones.find((z) => z.kind === 'dam');
  const lake = ctx.spec.waterBodies.filter((w) => w.surface > 1);
  if (!zone || !lake.length) return null;
  const [dx, dz] = centroidOf(zone.polygon);
  let L = lake[0]!, bestD = Infinity;
  for (const w of lake) {
    const c = centroidOf(w.polygon);
    const d = Math.hypot(c[0] - dx, c[1] - dz);
    if (d < bestD) {
      bestD = d;
      L = w;
    }
  }
  const lc = centroidOf(L.polygon);
  const len = Math.hypot(dx - lc[0], dz - lc[1]) || 1;
  const gx = (dx - lc[0]) / len, gz = (dz - lc[1]) / len; // down the gorge
  const ux = -gz, uz = gx; // along the crest
  const [u0, u1] = frameExtents(zone.polygon, dx, dz, ux, uz);
  const crest = L.surface + 4;
  const fp = rectFromFrame(dx, dz, ux, uz, u0, u1, -14, 14);
  const g = groundRange(ctx.heightAt, fp);
  const parts: BuildingPart[] = [{ footprint: fp, y0: Math.min(g.base, crest - 60), y1: crest, roof: 'flat' }];
  return {
    id: 'corona_dam', lot: null, block: -1, district: zone.districtId ?? 'monte_corona_range', kind: 'landmark', footprint: fp,
    baseY: parts[0]!.y0, groundY: g.top, height: crest - g.top, floors: 1, groundFloorH: Math.max(1, crest - g.top), floorH: Math.max(1, crest - g.top),
    styleId: 'dam_concrete', roof: 'flat', landmarkId: 'corona_dam', name,
    groundFloor: 'none', parts, boxes: parts.map(partBox), driveway: null, entrance: [dx, dz],
  };
}

// ------------------------------------------------------------------------------------------------
// Container port
// ------------------------------------------------------------------------------------------------

function planPort(ctx: LandmarkContext, existing: readonly BuildingPlan[]): { plans: BuildingPlan[]; pavements: Pavement[] } {
  const plans: BuildingPlan[] = [];
  const pavements: Pavement[] = [];
  const rng = new Rng((ctx.seed ^ hashString('port')) >>> 0);
  let crane = 0;
  for (const zone of ctx.spec.zones) {
    if (zone.kind !== 'port') continue;
    const poly = zone.polygon as Vec2[];
    const ccw = signedArea(poly) > 0 ? poly : poly.slice().reverse();
    // Quay: the longest side whose outside is water.
    let qi = -1, ql = 0;
    for (let i = 0; i < ccw.length; i++) {
      const a = ccw[i]!, b = ccw[(i + 1) % ccw.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      // Outward normal of a CCW ring is (dz, −dx)/l.
      const ox = mx + ((b[1] - a[1]) / l) * 40, oz = mz - ((b[0] - a[0]) / l) * 40;
      if (!ctx.geo.isLand(ox, oz) && l > ql) {
        ql = l;
        qi = i;
      }
    }
    if (qi < 0) continue;
    const a = ccw[qi]!, b = ccw[(qi + 1) % ccw.length]!;
    const ux = (b[0] - a[0]) / ql, uz = (b[1] - a[1]) / ql; // along the quay; v = (−uz, ux) points inland
    const [, , , vmax] = frameExtents(ccw, a[0], a[1], ux, uz);
    // Gantry cranes, legs 6 m and 30 m inland from the quay edge, every 80 m (at most
    // PORT_CRANES per quay).
    for (let s = 70, onQuay = 0; s + 40 < ql && onQuay < PORT_CRANES; s += 80) {
      const legs: Vec2[] = rectFromFrame(a[0], a[1], ux, uz, s - 15, s + 15, 6, 30);
      if (!legs.every((q) => ctx.geo.isLand(q[0], q[1]))) continue;
      if (!ctx.roadClear(legs, 1)) continue;
      const g = groundRange(ctx.heightAt, legs);
      const y = g.top;
      const leg = (u: number, v: number): BuildingPart => ({
        footprint: rectFromFrame(a[0], a[1], ux, uz, s + u - 1.5, s + u + 1.5, v - 1.5, v + 1.5), y0: g.base, y1: y + 46, roof: 'flat',
      });
      const parts: BuildingPart[] = [
        leg(-13.5, 7.5), leg(13.5, 7.5), leg(-13.5, 28.5), leg(13.5, 28.5),
        { footprint: rectFromFrame(a[0], a[1], ux, uz, s - 15, s + 15, 6, 30), y0: y + 46, y1: y + 51, roof: 'flat' },
        { footprint: rectFromFrame(a[0], a[1], ux, uz, s - 3, s + 3, -58, 48), y0: y + 51, y1: y + 55, roof: 'flat' },
        { footprint: rectFromFrame(a[0], a[1], ux, uz, s - 6, s + 6, 18, 32), y0: y + 55, y1: y + 63, roof: 'flat' },
      ];
      const id = `container_crane_${crane++}`;
      onQuay++;
      plans.push({
        id, lot: null, block: -1, district: zone.districtId ?? '', kind: 'crane', footprint: legs, baseY: g.base, groundY: y, height: 63,
        floors: 1, groundFloorH: 63, floorH: 63, styleId: rng.pick(['crane_red', 'crane_blue'] as const), roof: 'flat', landmarkId: id, name: null,
        groundFloor: 'none', parts,
        boxes: parts.map(partBox), driveway: null, entrance: centroidOf(legs),
      });
    }
    pavements.push({ id: `${zone.id}:yard`, kind: 'yard', poly: ccw.slice(), y: ctx.heightAt(...centroidOf(ccw)) });
    // Container blocks: 5 × 40 ft long, 6 wide, behind the crane lanes.
    let k = 0;
    for (let v = 70; v + 15 < vmax - 30; v += 27) {
      for (let s = 30; s + 61 < ql - 30; s += 66) {
        const fp = rectFromFrame(a[0], a[1], ux, uz, s, s + 61, v, v + 14.6);
        if (!fp.every((q) => pointInPolygon(q[0], q[1], ccw) && ctx.geo.isLand(q[0], q[1]))) continue;
        if (!insideBy(fp, ccw, 12)) continue;
        if (!ctx.roadClear(fp, 2)) continue;
        if (existing.some((e) => polysOverlap(e.footprint, fp))) continue;
        const g = groundRange(ctx.heightAt, fp);
        const tiers = rng.int(2, 5);
        const parts: BuildingPart[] = [{ footprint: fp, y0: g.base, y1: g.top + tiers * 2.6, roof: 'flat' }];
        plans.push({
          id: `${zone.id}:stack:${k++}`, lot: null, block: -1, district: zone.districtId ?? '', kind: 'container_stack', footprint: fp,
          baseY: g.base, groundY: g.top, height: tiers * 2.6, floors: tiers, groundFloorH: 2.6, floorH: 2.6, styleId: 'containers', roof: 'flat',
          landmarkId: null, name: null,
          groundFloor: 'none', parts, boxes: parts.map(partBox), driveway: null, entrance: centroidOf(fp),
        });
      }
    }
  }
  return { plans, pavements };
}

/** Every vertex of `p` at least `d` metres inside polygon `outer`. */
function insideBy(p: readonly Vec2[], outer: readonly Vec2[], d: number): boolean {
  for (const q of p) {
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i]!, b = outer[(i + 1) % outer.length]!;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      if ((q[0] - a[0] - dx * t) ** 2 + (q[1] - a[1] - dz * t) ** 2 < d * d) return false;
    }
  }
  return true;
}

// ------------------------------------------------------------------------------------------------
// Airport
// ------------------------------------------------------------------------------------------------

/**
 * Runways, the parallel taxiway, the apron in front of the terminal with two link taxiways, and
 * a row of hangars — laid out in the airfield zone's frame (its first side gives the runway
 * heading), relative to the terminal POI.
 */
function planAirport(ctx: LandmarkContext, existing: readonly BuildingPlan[]): { plans: BuildingPlan[]; pavements: Pavement[] } {
  const plans: BuildingPlan[] = [];
  const pavements: Pavement[] = [];
  const zone = ctx.spec.zones.find((z) => z.kind === 'airport');
  const term = ctx.spec.pois.find((p) => p.id === 'isi_terminal');
  if (!zone || !term) return { plans, pavements };
  const poly = zone.polygon as Vec2[];
  const a = poly[0]!, b = poly[1]!;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
  const vx = -uz, vz = ux;
  // Frame origin at the terminal; v points away from the terminal into the airfield.
  const [tx, tz] = term.position;
  const [zcx, zcz] = centroidOf(poly);
  const sgn = (zcx - tx) * vx + (zcz - tz) * vz >= 0 ? 1 : -1;
  const [u0, u1, v0, v1] = frameExtents(poly, tx, tz, ux, uz * 1);
  const vin = sgn > 0 ? v1 : -v0;
  const y = ctx.heightAt(zcx, zcz);
  const rect = (id: string, kind: Pavement['kind'], a0: number, a1: number, b0: number, b1: number): void => {
    const pts = rectFromFrame(tx, tz, ux, uz, a0, a1, sgn > 0 ? b0 : -b1, sgn > 0 ? b1 : -b0);
    if (pts.every((q) => pointInPolygon(q[0], q[1], poly))) pavements.push({ id, kind, poly: pts, y });
  };
  const span0 = u0 + 250, span1 = u1 - 250;
  const r1 = Math.min(650, vin * 0.45), r2 = Math.min(1100, vin * 0.75);
  rect('runway_09L', 'runway', span0, span1, r1 - 30, r1 + 30);
  rect('runway_09R', 'runway', span0 + 300, span1 - 300, r2 - 25, r2 + 25);
  rect('taxiway_A', 'taxiway', span0, span1, r1 - 160 - 12, r1 - 160 + 12);
  rect('apron_main', 'apron', -360, 360, 60, 330);
  rect('taxiway_A1', 'taxiway', -300, -276, 330, r1 - 160);
  rect('taxiway_A2', 'taxiway', 276, 300, 330, r1 - 160);
  // Hangars west of the apron.
  for (let k = 0; k < 5; k++) {
    const c0 = -460 - k * 95;
    const fp = rectFromFrame(tx, tz, ux, uz, c0 - 70, c0, sgn > 0 ? 70 : -150, sgn > 0 ? 150 : -70);
    if (!fp.every((q) => pointInPolygon(q[0], q[1], poly) && ctx.geo.isLand(q[0], q[1]))) continue;
    if (!ctx.roadClear(fp, 2) || existing.some((e) => polysOverlap(e.footprint, fp))) continue;
    const g = groundRange(ctx.heightAt, fp);
    const parts: BuildingPart[] = [{ footprint: fp, y0: g.base, y1: g.top + 22, roof: 'curved' }];
    plans.push({
      id: `isi_hangar_${k}`, lot: null, block: -1, district: zone.districtId ?? '', kind: 'hangar', footprint: fp, baseY: g.base, groundY: g.top,
      height: 22, floors: 1, groundFloorH: 22, floorH: 22, styleId: 'hangar_metal', roof: 'curved', landmarkId: null, name: null, groundFloor: 'industrial', parts,
      boxes: parts.map(partBox), driveway: null, entrance: centroidOf(fp),
    });
  }
  return { plans, pavements };
}
