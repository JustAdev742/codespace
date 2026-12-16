/**
 * Building rules per district archetype: how blocks split into lots and what stands on a lot.
 *
 *   cbd                  towers on podiums; height falls off with distance from the core
 *   uptown, civic        mid-rise office / mixed use (5–16 floors)
 *   premium_commercial   low mid-rise boutiques (2–5 floors), shops on the ground floor
 *   urban_mixed          mid-rise mixed use (3–7), shops/restaurants on arterials
 *   urban_dense, park_n. low-rise walk-ups and row buildings (2–4)
 *   suburban, upscale,   detached houses with front and back yards, garages
 *   beachfront, marina   (plus small condo blocks on the main roads)
 *   hillside_estates     large houses on big lots
 *   luxury_estates       mansions set far back with long driveways
 *   industrial, port,    sheds with truck yards and a front office
 *   airport
 *   rural archetypes     farmhouse and barn
 *
 * Footprints are rectangles in the lot's frontage frame (u along the street, v inwards), so
 * collision boxes are exact. Every part is validated by the caller-supplied `clear` test
 * (roads, rails, water, parks, landmarks) — a part that fails is dropped, never moved onto a
 * road. Deterministic: all choices come from the lot's seeded Rng.
 */
import { pointInPolygon, type Vec2 } from '../../math/geom2d';
import type { Rng } from '../../math/rng';
import type { Archetype } from '../spec';
import type { BoxCollider, BuildingKind, BuildingPart, BuildingPlan, GroundFloorUse, Lot, RoofType } from './cityTypes';
import type { LotRules } from './lots';
import { frameExtents, rectFromFrame } from './poly';
import type { NetClass } from './roadTypes';

export type Generator = 'tower' | 'midrise' | 'lowrise' | 'house' | 'estate' | 'industrial' | 'rural' | 'none';

export interface ArchetypeRules {
  lot: LotRules;
  gen: Generator;
  /** Floors range for mid/low-rise generators. */
  floors: [number, number];
}

const L = (maxFront: number, maxArea: number, minArea: number, minDepth: number, minFrontage: number): LotRules => ({
  maxFront, maxArea, minArea, minDepth, minFrontage, jitter: 0.14,
});

export const ARCHETYPE_RULES: Record<Archetype, ArchetypeRules> = {
  cbd: { lot: L(58, 3400, 450, 32, 12), gen: 'tower', floors: [10, 60] },
  uptown: { lot: L(46, 2300, 350, 26, 10), gen: 'midrise', floors: [5, 16] },
  civic_medical: { lot: L(48, 2600, 350, 26, 10), gen: 'midrise', floors: [4, 11] },
  premium_commercial: { lot: L(36, 1500, 250, 20, 9), gen: 'midrise', floors: [2, 5] },
  urban_mixed: { lot: L(30, 1000, 170, 16, 8), gen: 'midrise', floors: [3, 7] },
  urban_dense: { lot: L(22, 650, 120, 14, 7), gen: 'lowrise', floors: [2, 4] },
  park_neighbourhood: { lot: L(24, 720, 140, 15, 8), gen: 'lowrise', floors: [2, 3] },
  suburban: { lot: L(24, 950, 280, 18, 10), gen: 'house', floors: [1, 2] },
  upscale_residential: { lot: L(30, 1400, 380, 20, 12), gen: 'house', floors: [1, 2] },
  beachfront: { lot: L(22, 800, 220, 16, 9), gen: 'house', floors: [1, 2] },
  marina: { lot: L(28, 1100, 260, 18, 10), gen: 'house', floors: [1, 3] },
  hillside_estates: { lot: L(48, 3600, 700, 26, 14), gen: 'estate', floors: [2, 3] },
  luxury_estates: { lot: L(95, 11000, 2000, 45, 20), gen: 'estate', floors: [2, 3] },
  industrial: { lot: L(85, 8000, 900, 40, 16), gen: 'industrial', floors: [1, 2] },
  port: { lot: L(95, 9000, 900, 40, 16), gen: 'industrial', floors: [1, 1] },
  airport: { lot: L(85, 8000, 900, 40, 16), gen: 'industrial', floors: [1, 2] },
  wetlands: { lot: L(140, 26000, 2500, 60, 25), gen: 'rural', floors: [1, 2] },
  mountain: { lot: L(140, 26000, 2500, 60, 25), gen: 'rural', floors: [1, 2] },
  highlands: { lot: L(140, 26000, 2500, 60, 25), gen: 'rural', floors: [1, 2] },
  rural_valley: { lot: L(140, 26000, 2500, 60, 25), gen: 'rural', floors: [1, 2] },
};

export interface BuildContext {
  /** Graded ground height (terrain + road grading). */
  heightAt(x: number, z: number): number;
  /** Footprint clear of roads (+ margin), rails, water, parks, plazas, landmarks and holes. */
  clear(poly: readonly Vec2[], margin: number): boolean;
  edgeClass(edge: number): NetClass;
  /** Downtown core for the CBD height falloff. */
  core: Vec2;
}

const FLOOR = { office: 3.9, residential: 3.1, retail: 4.6 } as const;

/** Plan the buildings of one lot. Returns [] for an unbuildable lot. */
export function planLot(lot: Lot, ctx: BuildContext, rng: Rng): BuildingPlan[] {
  const R = ARCHETYPE_RULES[lot.archetype];
  switch (R.gen) {
    case 'tower':
      return tower(lot, ctx, rng);
    case 'midrise':
      return midrise(lot, ctx, rng, R.floors);
    case 'lowrise':
      return lowrise(lot, ctx, rng, R.floors);
    case 'house':
      return house(lot, ctx, rng);
    case 'estate':
      return estate(lot, ctx, rng);
    case 'industrial':
      return industrial(lot, ctx, rng);
    case 'rural':
      return rural(lot, ctx, rng);
    default:
      return [];
  }
}

// ------------------------------------------------------------------------------------------------
// Generators
// ------------------------------------------------------------------------------------------------

function tower(lot: Lot, ctx: BuildContext, rng: Rng): BuildingPlan[] {
  const podium = fitRect(lot, 1.5, 0.5, 1, 80, 80, 14, 14, 0);
  if (!podium) return midrise(lot, ctx, rng, [6, 14]);
  const g = ground(ctx, podium.poly);
  const dCore = Math.hypot(centre(podium.poly)[0] - ctx.core[0], centre(podium.poly)[1] - ctx.core[1]);
  const fall = Math.max(0, 1 - dCore / 950);
  const podFloors = rng.int(2, 5);
  const podTop = g.top + FLOOR.retail + (podFloors - 1) * FLOOR.office;
  const parts: BuildingPart[] = [{ footprint: podium.poly, y0: g.base, y1: podTop, roof: 'flat' }];
  let floors = podFloors;
  let roof: RoofType = 'flat';
  const minSide = Math.min(podium.w, podium.d);
  if (minSide >= 24) {
    const inset = Math.min(10, Math.max(4, minSide * 0.16 + rng.range(-1.5, 1.5)));
    const tw = podium.w - 2 * inset, td = podium.d - 2 * inset;
    const towerFloors = Math.round(Math.max(8, (12 + 48 * fall ** 1.4) * rng.range(0.6, 1.2)));
    floors = podFloors + towerFloors;
    const top = podTop + towerFloors * FLOOR.office;
    roof = top - g.top > 150 && rng.chance(0.45) ? 'helipad' : rng.chance(0.12) ? 'spire' : 'flat';
    const tp = rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, podium.u0 + inset, podium.u0 + inset + tw, podium.v0 + inset, podium.v0 + inset + td);
    parts.push({ footprint: tp, y0: podTop, y1: top, roof });
    if (towerFloors > 30 && rng.chance(0.5)) {
      // Setback crown: the top quarter steps in.
      const k = 0.2 * Math.min(tw, td);
      const cut = top - towerFloors * FLOOR.office * 0.22;
      parts[1]!.y1 = cut;
      parts[1]!.roof = 'flat';
      parts.push({
        footprint: rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, podium.u0 + inset + k, podium.u0 + inset + tw - k, podium.v0 + inset + k, podium.v0 + inset + td - k),
        y0: cut, y1: top, roof,
      });
    }
  } else {
    floors = podFloors + rng.int(4, 10);
    parts[0]!.y1 = g.top + FLOOR.retail + (floors - 1) * FLOOR.office;
  }
  const use: GroundFloorUse = rng.pick(['office_lobby', 'office_lobby', 'office_lobby', 'shop', 'restaurant', 'bank', 'hotel_lobby'] as const);
  const style = rng.pick(['glass_blue', 'glass_green', 'glass_black', 'stone_deco', 'concrete_grid', 'glass_silver'] as const);
  return [plan(lot, 0, 'tower', parts, g, floors, style, roof, use, null, FLOOR.retail, FLOOR.office)];
}

function midrise(lot: Lot, ctx: BuildContext, rng: Rng, fr: [number, number]): BuildingPlan[] {
  const r = fitRect(lot, 1, rng.chance(0.5) ? 0 : 1.5, 2, 70, 45, 8, 8, 0);
  if (!r) return [];
  const g = ground(ctx, r.poly);
  const busy = isBusy(ctx.edgeClass(lot.frontEdge));
  const floors = rng.int(fr[0], fr[1]);
  const office = lot.archetype === 'uptown' || lot.archetype === 'civic_medical';
  const top = g.top + FLOOR.retail + (floors - 1) * (office ? FLOOR.office : FLOOR.residential);
  const use: GroundFloorUse = busy
    ? rng.pick(['shop', 'shop', 'restaurant', 'office_lobby', office ? 'office_lobby' : 'residential'] as const)
    : rng.pick(office ? (['office_lobby', 'office_lobby', 'shop'] as const) : (['residential', 'residential', 'shop', 'restaurant'] as const));
  const style = lot.archetype === 'premium_commercial'
    ? rng.pick(['boutique_stone', 'boutique_white', 'glass_silver'] as const)
    : office
      ? rng.pick(['office_concrete', 'glass_blue', 'office_brick', 'medical_white'] as const)
      : rng.pick(['mid_brick', 'mid_stucco', 'mid_tile', 'mid_concrete'] as const);
  const parts: BuildingPart[] = [{ footprint: r.poly, y0: g.base, y1: top, roof: 'flat' }];
  return [plan(lot, 0, 'midrise', parts, g, floors, style, 'flat', use, null, FLOOR.retail, office ? FLOOR.office : FLOOR.residential)];
}

function lowrise(lot: Lot, ctx: BuildContext, rng: Rng, fr: [number, number]): BuildingPlan[] {
  const r = fitRect(lot, rng.range(0, 2.5), 0.4, 3, 40, rng.range(14, 22), 6, 8, 0);
  if (!r) return [];
  const g = ground(ctx, r.poly);
  const busy = isBusy(ctx.edgeClass(lot.frontEdge));
  const floors = rng.int(fr[0], fr[1]);
  const top = g.top + (busy ? FLOOR.retail : FLOOR.residential) + (floors - 1) * FLOOR.residential;
  const roof: RoofType = rng.chance(0.7) ? 'flat' : 'gable';
  const use: GroundFloorUse = busy && rng.chance(0.6) ? rng.pick(['shop', 'restaurant', 'shop'] as const) : 'residential';
  const style = rng.pick(['low_brick', 'low_stucco', 'low_painted', 'low_tile'] as const);
  return [plan(lot, 0, 'lowrise', [{ footprint: r.poly, y0: g.base, y1: top, roof }], g, floors, style, roof, use, null, busy ? FLOOR.retail : FLOOR.residential, FLOOR.residential)];
}

function house(lot: Lot, ctx: BuildContext, rng: Rng): BuildingPlan[] {
  const busy = isBusy(ctx.edgeClass(lot.frontEdge));
  if ((lot.archetype === 'beachfront' || lot.archetype === 'marina') && busy && rng.chance(0.35)) {
    return midrise(lot, ctx, rng, [3, 6]);
  }
  const big = lot.wealth > 0.7;
  const W = rng.range(10, 14) * (big ? 1.3 : 1), D = rng.range(9, 13) * (big ? 1.2 : 1);
  const r = fitRect(lot, rng.range(6, 9), 2.5, 6, W, D, 7, 7, rng.pick([-1, 0, 0, 1] as const));
  if (!r) return [];
  const g = ground(ctx, r.poly);
  const floors = lot.wealth > 0.55 && rng.chance(0.6) ? 2 : 1;
  const roof: RoofType = rng.pick(lot.archetype === 'beachfront' ? (['flat', 'gable', 'hip'] as const) : (['gable', 'hip', 'hip', 'flat'] as const));
  const top = g.top + floors * FLOOR.residential;
  const style = lot.archetype === 'beachfront' || lot.archetype === 'marina'
    ? rng.pick(['beach_cottage', 'house_modern', 'house_spanish'] as const)
    : rng.pick(['house_ranch', 'house_spanish', 'house_craftsman', 'house_modern'] as const);
  const out = [plan(lot, 0, 'house', [{ footprint: r.poly, y0: g.base, y1: top, roof }], g, floors, style, roof, 'residential', null, FLOOR.residential, FLOOR.residential)];
  // Garage beside the house when the lot is wide enough.
  const [u0, u1] = frameExtents(lot.poly, lot.ox, lot.oz, lot.ux, lot.uz);
  const side = r.u0 - u0 > u1 - r.u1 ? -1 : 1;
  const gu0 = side < 0 ? r.u0 - 7 : r.u1 + 0.5, gu1 = gu0 + 6.5;
  const gp = rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, gu0, gu1, r.v0 + 1, r.v0 + 7);
  if (rng.chance(0.65) && polyInside(gp, lot.poly) && ctx.clear(gp, 0.3)) {
    const gg = ground(ctx, gp);
    out.push(plan(lot, 1, 'garage', [{ footprint: gp, y0: gg.base, y1: gg.top + 3, roof: 'flat' }], gg, 1, style, 'flat', 'garage', null, 3, 3));
  }
  return out;
}

function estate(lot: Lot, ctx: BuildContext, rng: Rng): BuildingPlan[] {
  const [, , v0, v1] = frameExtents(lot.poly, lot.ox, lot.oz, lot.ux, lot.uz);
  const depth = v1 - Math.max(0, v0);
  const lux = lot.archetype === 'luxury_estates';
  const W = rng.range(lux ? 26 : 18, lux ? 42 : 28), D = rng.range(lux ? 18 : 13, lux ? 28 : 18);
  const front = Math.max(8, Math.min(depth * (lux ? 0.42 : 0.3), depth - D - 6));
  const r = fitRect(lot, front, 5, 5, W, D, 12, 10, 0) ?? fitRect(lot, 8, 4, 4, W * 0.8, D * 0.8, 10, 9, 0);
  if (!r) return [];
  const g = ground(ctx, r.poly);
  const floors = rng.int(2, lux ? 3 : 2);
  const roof: RoofType = rng.pick(['hip', 'flat', 'hip', 'gable'] as const);
  const top = g.top + floors * 3.6;
  const style = rng.pick(lux ? (['estate_mediterranean', 'estate_modern', 'estate_tudor', 'estate_colonial'] as const) : (['estate_modern', 'estate_mediterranean', 'house_modern'] as const));
  const parts: BuildingPart[] = [{ footprint: r.poly, y0: g.base, y1: top, roof }];
  // A lower garage wing attached to one side (a part of the same building).
  const wingW = r.w * 0.45, wingD = r.d * 0.55;
  const wing = rng.chance(0.5)
    ? rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, r.u1, r.u1 + wingW, r.v0 + r.d - wingD, r.v0 + r.d)
    : rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, r.u0 - wingW, r.u0, r.v0 + r.d - wingD, r.v0 + r.d);
  const out: BuildingPlan[] = [];
  const mid = (r.u0 + r.u1) / 2;
  const driveway: Vec2[] = [
    [lot.ox + lot.ux * mid, lot.oz + lot.uz * mid],
    [lot.ox + lot.ux * mid - lot.uz * (r.v0 * 0.5), lot.oz + lot.uz * mid + lot.ux * (r.v0 * 0.5)],
    [lot.ox + lot.ux * mid - lot.uz * r.v0, lot.oz + lot.uz * mid + lot.ux * r.v0],
  ];
  if (polyInside(wing, lot.poly) && ctx.clear(wing, 0.5)) {
    const wg = ground(ctx, wing);
    parts.push({ footprint: wing, y0: Math.min(wg.base, g.base), y1: g.top + 3.6, roof: 'flat' });
  }
  out.push(plan(lot, 0, 'estate', parts, g, floors, style, roof, 'residential', driveway, 3.6, 3.6));
  return out;
}

function industrial(lot: Lot, ctx: BuildContext, rng: Rng): BuildingPlan[] {
  const r = fitRect(lot, rng.range(10, 20), 5, 5, 120, 90, 14, 14, rng.pick([-1, 0, 1] as const));
  if (!r) return [];
  const g = ground(ctx, r.poly);
  const h = rng.range(8, 14);
  const roof: RoofType = rng.pick(['flat', 'sawtooth', 'flat', 'gable'] as const);
  const style = lot.archetype === 'port' ? rng.pick(['warehouse_port', 'shed_metal'] as const) : rng.pick(['shed_metal', 'warehouse_concrete', 'shed_brick'] as const);
  const kind: BuildingKind = lot.archetype === 'airport' && rng.chance(0.4) ? 'hangar' : 'shed';
  const out = [plan(lot, 0, kind, [{ footprint: r.poly, y0: g.base, y1: g.top + h, roof: kind === 'hangar' ? 'curved' : roof }], g, 1, style, roof, 'industrial', null, h, h)];
  // Front office in the yard.
  const ow = Math.min(14, r.w * 0.4);
  const op = rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, r.u0, r.u0 + ow, r.v0 - 9, r.v0 - 1);
  if (r.v0 > 11 && polyInside(op, lot.poly) && ctx.clear(op, 0.5)) {
    const og = ground(ctx, op);
    out.push(plan(lot, 1, 'office', [{ footprint: op, y0: og.base, y1: og.top + 7, roof: 'flat' }], og, 2, 'office_concrete', 'flat', 'office_lobby', null, 3.5, 3.5));
  }
  return out;
}

function rural(lot: Lot, ctx: BuildContext, rng: Rng): BuildingPlan[] {
  const r = fitRect(lot, rng.range(12, 30), 6, 6, 14, 11, 8, 8, rng.pick([-1, 1] as const));
  if (!r) return [];
  const g = ground(ctx, r.poly);
  const floors = rng.int(1, 2);
  const out = [plan(lot, 0, 'farmhouse', [{ footprint: r.poly, y0: g.base, y1: g.top + floors * 3.2, roof: 'gable' }], g, floors, rng.pick(['farm_white', 'farm_timber'] as const), 'gable', 'residential', null, 3.2, 3.2)];
  const bu0 = r.u1 + 8;
  const bp = rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, bu0, bu0 + 18, r.v0 + 4, r.v0 + 16);
  if (polyInside(bp, lot.poly) && ctx.clear(bp, 1)) {
    const bg = ground(ctx, bp);
    out.push(plan(lot, 1, 'barn', [{ footprint: bp, y0: bg.base, y1: bg.top + 8, roof: 'gable' }], bg, 1, 'barn_red', 'gable', 'industrial', null, 8, 8));
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------------------------------------

function isBusy(c: NetClass): boolean {
  return c === 'arterial' || c === 'collector' || c === 'highway';
}

interface Fit {
  poly: Vec2[];
  u0: number;
  u1: number;
  v0: number;
  w: number;
  d: number;
}

/**
 * Largest rectangle (up to maxW × maxD) in the lot's frontage frame with the given setbacks,
 * shrunk until it lies inside the lot polygon. align: −1 start, 0 centre, +1 end of frontage.
 */
export function fitRect(lot: Lot, front: number, side: number, rear: number, maxW: number, maxD: number, minW: number, minD: number, align: -1 | 0 | 1): Fit | null {
  const [u0, u1, v0e, v1] = frameExtents(lot.poly, lot.ox, lot.oz, lot.ux, lot.uz);
  const v0 = Math.max(0, v0e);
  let W = Math.min(maxW, u1 - u0 - 2 * side), D = Math.min(maxD, v1 - v0 - front - rear);
  for (let k = 0; k < 10; k++) {
    if (W < minW || D < minD) return null;
    const uc = align === 0 ? (u0 + u1) / 2 : align < 0 ? u0 + side + W / 2 : u1 - side - W / 2;
    const a = uc - W / 2, b = uc + W / 2;
    const poly = rectFromFrame(lot.ox, lot.oz, lot.ux, lot.uz, a, b, v0 + front, v0 + front + D);
    if (polyInside(poly, lot.poly)) return { poly, u0: a, u1: b, v0: v0 + front, w: W, d: D };
    W *= 0.88;
    D *= 0.92;
  }
  return null;
}

/** `inner` lies inside `outer` (vertices inside, no side crossings). */
export function polyInside(inner: readonly Vec2[], outer: readonly Vec2[]): boolean {
  for (const q of inner) if (!pointInPolygon(q[0], q[1], outer)) return false;
  for (let i = 0; i < inner.length; i++) {
    const a = inner[i]!, b = inner[(i + 1) % inner.length]!;
    for (let j = 0; j < outer.length; j++) {
      const c = outer[j]!, d = outer[(j + 1) % outer.length]!;
      if (segmentsCross(a, b, c, d)) return false;
    }
  }
  return true;
}

export function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function centre(p: readonly Vec2[]): Vec2 {
  let x = 0, z = 0;
  for (const q of p) {
    x += q[0];
    z += q[1];
  }
  return [x / p.length, z / p.length];
}

/** Graded ground range under a footprint (corners + centre). */
export function groundRange(heightAt: (x: number, z: number) => number, poly: readonly Vec2[]): { base: number; top: number } {
  let base = Infinity, top = -Infinity;
  const c = centre(poly);
  for (const q of [...poly, c]) {
    const h = heightAt(q[0], q[1]);
    if (h < base) base = h;
    if (h > top) top = h;
  }
  return { base, top };
}

function ground(ctx: BuildContext, poly: readonly Vec2[]): { base: number; top: number } {
  return groundRange(ctx.heightAt, poly);
}

/** Oriented box of a rectangular (or any convex) part: its first side defines the axis. */
export function partBox(p: BuildingPart): BoxCollider {
  const f = p.footprint;
  const a = f[0]!, b = f[1]!;
  let ux = b[0] - a[0], uz = b[1] - a[1];
  const l = Math.hypot(ux, uz) || 1;
  ux /= l;
  uz /= l;
  const [u0, u1, v0, v1] = frameExtents(f, 0, 0, ux, uz);
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  // v axis = (−uz, ux)
  return {
    cx: ux * um - uz * vm, cz: uz * um + ux * vm, cy: (p.y0 + p.y1) / 2,
    hx: (u1 - u0) / 2, hz: (v1 - v0) / 2, hy: (p.y1 - p.y0) / 2, angle: Math.atan2(uz, ux),
  };
}

function plan(
  lot: Lot, k: number, kind: BuildingKind, parts: BuildingPart[], g: { base: number; top: number }, floors: number, styleId: string,
  roof: RoofType, groundFloor: GroundFloorUse, driveway: Vec2[] | null, groundFloorH: number, floorH: number,
): BuildingPlan {
  let top = -Infinity;
  for (const p of parts) top = Math.max(top, p.y1);
  const f = parts[0]!.footprint;
  // Entrance: the middle of the footprint side facing the street, projected to the frontage.
  const [u0, u1] = frameExtents(f, lot.ox, lot.oz, lot.ux, lot.uz);
  const um = (u0 + u1) / 2;
  return {
    id: `${lot.id}:${k}`, lot: lot.id, block: lot.block, district: lot.district, kind, footprint: f, baseY: g.base, groundY: g.top,
    height: top - g.top, floors, groundFloorH, floorH, styleId, roof, landmarkId: null, name: null, groundFloor, parts, boxes: parts.map(partBox), driveway,
    entrance: [lot.ox + lot.ux * um, lot.oz + lot.uz * um],
  };
}
