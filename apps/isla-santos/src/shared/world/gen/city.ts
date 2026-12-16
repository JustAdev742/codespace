/**
 * CityPlan — blocks, lots and building plans for the whole island.
 *
 * Global (built up front, ~0.2 s): blocks from the planar street graph (blocks.ts), landmark
 * and special-site plans (landmarks.ts), roadside farmsteads along rural roads, and the spatial
 * indexes. Lazy (per block, cached): lot subdivision (lots.ts) and building plans by archetype
 * (buildings.ts). A block's contents depend only on (spec, seed, block) — never on which block
 * was generated first — so streaming order cannot change the city.
 *
 * Guarantees, enforced here for every building part (not assumed from the geometry):
 *   - clear of every road corridor (carriageway + sidewalks, bridges and viaducts included)
 *     by at least BUILD_MARGIN, and of rail beds;
 *   - not on or near water (the land mask's shoreline band), not in parks, beaches, plazas or
 *     restricted zones (airport, port, rail yard, wetlands, dam) — exact polygon tests;
 *   - not overlapping landmarks (sites reserved first), nested street components, or other
 *     buildings (lots partition disjoint blocks; parts stay inside their lot).
 */
import { pointInPolygon, type Vec2 } from '../../math/geom2d';
import { hashString, Rng } from '../../math/rng';
import type { IslandGeo } from '../geo';
import type { MapSpec } from '../spec';
import { extractBlocks, type Block, type BlockStats } from './blocks';
import { ARCHETYPE_RULES, planLot, polyInside, type BuildContext } from './buildings';
import type { BuildingPlan, Lot, Pavement } from './cityTypes';
import { planLandmarks, polysOverlap } from './landmarks';
import { bestFrontage, subdivideBlock, type TaggedPoly } from './lots';
import { M_BEACH, M_LAKE, M_NEAR_WATER, M_PARK, M_PLAZA, M_RESTRICTED, type LandMask } from './mask';
import { bboxOf, centroidOf, rectFromFrame, signedArea } from './poly';
import type { RoadNetwork } from './roads';

/** Minimum clearance (m) between a building and a road corridor edge. */
export const BUILD_MARGIN = 0.5;
const INDEX_CELL = 256;
const RURAL = new Set(['wetlands', 'mountain', 'highlands', 'rural_valley']);

export interface CityContext {
  spec: MapSpec;
  geo: IslandGeo;
  mask: LandMask;
  net: RoadNetwork;
  /** Graded ground height. */
  heightAt(x: number, z: number): number;
  seed: number;
}

export interface CityStats {
  blocks: BlockStats;
  landmarks: number;
  landmarkFailed: string[];
  special: number;
  roadsideLots: number;
  ms: { blocks: number; landmarks: number; roadside: number; index: number };
}

export interface BlockContents {
  lots: Lot[];
  buildings: BuildingPlan[];
  ms: number;
}

export class CityPlan {
  readonly blocks: Block[];
  /** Landmarks and special-site plans (cranes, container stacks, hangars). */
  readonly landmarks: BuildingPlan[];
  readonly pavements: Pavement[];
  /** Farmsteads on rural roads outside any block (lots + their buildings). */
  readonly roadside: { lots: Lot[]; buildings: BuildingPlan[] };
  readonly stats: CityStats;
  readonly #ctx: CityContext;
  readonly #blockGrid = new Map<number, number[]>();
  readonly #siteGrid = new Map<number, BuildingPlan[]>();
  readonly #cache = new Map<number, BlockContents>();
  readonly #maxCorridor: number;
  /** Paved turning circles of cul-de-sacs (centre, radius incl. sidewalk), by index cell. */
  readonly #bulbGrid = new Map<number, Array<[number, number, number]>>();
  readonly #zonePolys: Array<{ poly: Vec2[]; box: [number, number, number, number]; bit: number }>;

  constructor(ctx: CityContext) {
    this.#ctx = ctx;
    const t0 = now();
    const { blocks, stats: bstats } = extractBlocks(ctx.net.nodes, ctx.net.edges, ctx.geo);
    this.blocks = blocks;
    let mc = 0;
    for (const e of ctx.net.edges) mc = Math.max(mc, e.corridorHalf);
    this.#maxCorridor = mc;
    for (const n of ctx.net.nodes) {
      if (!n.culDeSac || n.edges.length !== 1) continue;
      const r = n.radius + ctx.net.edges[n.edges[0]!]!.section.sidewalk;
      this.#addToGrid(this.#bulbGrid, [n.x - r, n.z - r, n.x + r, n.z + r], [n.x, n.z, r] as [number, number, number]);
    }
    this.#zonePolys = ctx.spec.zones
      .map((z) => ({ poly: z.polygon as Vec2[], box: bboxOf(z.polygon), bit: zoneBit(z.kind) }))
      .filter((z) => z.bit !== 0);
    for (const b of blocks) this.#addToGrid(this.#blockGrid, b.bbox, b.id);
    const t1 = now();
    const lm = planLandmarks({
      spec: ctx.spec, geo: ctx.geo, blocks, blockAt: (x, z) => this.blockAt(x, z), heightAt: ctx.heightAt,
      roadClear: (p, m) => this.#roadsClear(p, m), rails: ctx.net.rails, seed: ctx.seed,
    });
    this.landmarks = lm.plans;
    this.pavements = lm.pavements;
    for (const p of this.landmarks) this.#addToGrid(this.#siteGrid, bboxOf(p.footprint), p);
    const t2 = now();
    this.roadside = this.#roadsideLots();
    const t3 = now();
    this.stats = {
      blocks: bstats, landmarks: this.landmarks.filter((p) => p.kind === 'landmark').length, landmarkFailed: lm.failed,
      special: this.landmarks.filter((p) => p.kind !== 'landmark').length, roadsideLots: this.roadside.lots.length,
      ms: { blocks: t1 - t0, landmarks: t2 - t1, roadside: t3 - t2, index: 0 },
    };
  }

  /** The block whose buildable polygon (or face) contains (x, z). */
  blockAt(x: number, z: number): Block | null {
    const ids = this.#blockGrid.get(cellKey(Math.floor(x / INDEX_CELL), Math.floor(z / INDEX_CELL)));
    if (!ids) return null;
    let byFace: Block | null = null;
    for (const id of ids) {
      const b = this.blocks[id]!;
      if (x < b.bbox[0] || x > b.bbox[2] || z < b.bbox[1] || z > b.bbox[3]) continue;
      if (b.poly && pointInPolygon(x, z, b.poly)) return b;
      if (!byFace && pointInPolygon(x, z, b.face)) byFace = b;
    }
    return byFace;
  }

  /** Lots and buildings of one block (generated on first request, then cached). */
  blockContents(id: number): BlockContents {
    let c = this.#cache.get(id);
    if (c) {
      if (this.cacheLimit !== Infinity) {
        // Least-recently-used order: move the hit to the end.
        this.#cache.delete(id);
        this.#cache.set(id, c);
      }
      return c;
    }
    c = this.#generateBlock(this.blocks[id]!);
    this.#cache.set(id, c);
    while (this.#cache.size > this.cacheLimit) this.#cache.delete(this.#cache.keys().next().value!);
    return c;
  }

  /**
   * Maximum number of blocks whose lots and buildings stay cached (least recently used are
   * forgotten). Infinity by default; long-running streaming workers bound it. Contents depend
   * only on (spec, seed, block), so a forgotten block regenerates identically.
   */
  cacheLimit = Infinity;

  /** Number of blocks currently cached. */
  get cachedBlocks(): number {
    return this.#cache.size;
  }

  /** Lots whose centroid lies in [x0, x1) × [z0, z1). */
  lotsIn(x0: number, z0: number, x1: number, z1: number): Lot[] {
    const out: Lot[] = [];
    for (const id of this.#blocksIn(x0, z0, x1, z1)) {
      for (const l of this.blockContents(id).lots) if (inBox(centroidOf(l.poly), x0, z0, x1, z1)) out.push(l);
    }
    for (const l of this.roadside.lots) if (inBox(centroidOf(l.poly), x0, z0, x1, z1)) out.push(l);
    return out;
  }

  /** Buildings (landmarks and special sites included) whose footprint centroid lies in the box. */
  buildingsIn(x0: number, z0: number, x1: number, z1: number): BuildingPlan[] {
    const out: BuildingPlan[] = [];
    for (const id of this.#blocksIn(x0, z0, x1, z1)) {
      for (const b of this.blockContents(id).buildings) if (inBox(centroidOf(b.footprint), x0, z0, x1, z1)) out.push(b);
    }
    for (const b of this.roadside.buildings) if (inBox(centroidOf(b.footprint), x0, z0, x1, z1)) out.push(b);
    for (const b of this.landmarks) if (inBox(centroidOf(b.footprint), x0, z0, x1, z1)) out.push(b);
    return out;
  }

  /** Generate every block (tests, tools). Returns totals and the time it took. */
  generateAll(): { lots: number; buildings: number; ms: number } {
    const t = now();
    let lots = 0, buildings = 0;
    for (const b of this.blocks) {
      const c = this.blockContents(b.id);
      lots += c.lots.length;
      buildings += c.buildings.length;
    }
    return { lots: lots + this.roadside.lots.length, buildings: buildings + this.roadside.buildings.length + this.landmarks.length, ms: now() - t };
  }

  /** True when the polygon is clear of roads, rails, water, protected zones, landmarks (see header). */
  siteClear(poly: readonly Vec2[], margin = BUILD_MARGIN, holes: readonly Vec2[][] = []): boolean {
    const [x0, z0, x1, z1] = bboxOf(poly);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, r = Math.max(x1 - x0, z1 - z0) / 2 + 2;
    const bits = this.#ctx.mask.around(cx, cz, r);
    if (bits & (M_NEAR_WATER | M_LAKE)) return false;
    if (bits & (M_PARK | M_BEACH | M_PLAZA | M_RESTRICTED)) {
      for (const z of this.#zonePolys) {
        if (!(bits & z.bit)) continue;
        if (z.box[0] > x1 || z.box[2] < x0 || z.box[1] > z1 || z.box[3] < z0) continue;
        if (polysOverlap(poly, z.poly)) return false;
      }
    }
    if (!this.#roadsClear(poly, margin)) return false;
    // Landmarks and special sites (3 m apart).
    const k0x = Math.floor((x0 - 3) / INDEX_CELL), k1x = Math.floor((x1 + 3) / INDEX_CELL);
    const k0z = Math.floor((z0 - 3) / INDEX_CELL), k1z = Math.floor((z1 + 3) / INDEX_CELL);
    for (let kz = k0z; kz <= k1z; kz++) {
      for (let kx = k0x; kx <= k1x; kx++) {
        const list = this.#siteGrid.get(cellKey(kx, kz));
        if (!list) continue;
        for (const p of list) {
          for (const part of p.parts) {
            if (part.y0 > p.groundY + 1) continue;
            if (polysOverlap(poly, part.footprint) || polyDist(poly, part.footprint) < 3) return false;
          }
        }
      }
    }
    for (const h of holes) if (polysOverlap(poly, h)) return false;
    return true;
  }

  // ----------------------------------------------------------------------------------------------

  #generateBlock(b: Block): BlockContents {
    const t = now();
    const lots: Lot[] = [];
    const buildings: BuildingPlan[] = [];
    const rules = ARCHETYPE_RULES[b.archetype];
    if (!b.poly || rules.gen === 'none') return { lots, buildings, ms: now() - t };
    const rng = new Rng((this.#ctx.seed ^ hashString(`block:${b.id}`)) >>> 0);
    const sub = subdivideBlock({ pts: b.poly.slice(), tags: b.tags.slice() }, rules.lot, rng);
    const ctx = this.#buildContext(b);
    sub.lots.forEach((tp, k) => {
      const lot = this.#makeLot(tp, b, k);
      if (!lot) return;
      lots.push(lot);
      if (lot.use !== 'building') return;
      const plans = planLot(lot, ctx, rng);
      if (!plans.length) return;
      // Validate every part; the main building (k = 0) failing drops the lot's buildings.
      const ok = plans.filter((p) => p.parts.every((part) => part.y0 > p.groundY + 1 || (polyInside(part.footprint, lot.poly) && this.siteClear(part.footprint, BUILD_MARGIN, b.holes))));
      if (!ok.length || ok[0] !== plans[0]) return;
      buildings.push(...ok);
    });
    return { lots, buildings, ms: now() - t };
  }

  #buildContext(b: Block): BuildContext {
    const net = this.#ctx.net;
    const core = this.#ctx.spec.pois.find((p) => p.id === 'meridian_tower')?.position ?? [0, 0];
    return {
      heightAt: this.#ctx.heightAt,
      clear: (poly, margin) => this.siteClear(poly, margin, b.holes),
      edgeClass: (e) => (e >= 0 ? net.edges[e]!.cls : 'local'),
      core: [core[0], core[1]],
    };
  }

  #makeLot(tp: TaggedPoly, b: Block, k: number): Lot | null {
    const area = signedArea(tp.pts);
    if (area <= 1) return null;
    const f = bestFrontage(tp);
    if (f.side < 0) return null;
    const [cx, cz] = centroidOf(tp.pts);
    const blocked = !this.#ctx.geo.isLand(cx, cz) || this.#zonePolys.some((z) => z.bit !== M_RESTRICTED && pointInPolygon(cx, cz, z.poly))
      || this.#zonePolys.some((z) => z.bit === M_RESTRICTED && pointInPolygon(cx, cz, z.poly));
    return {
      id: `${b.id}:${k}`, block: b.id, poly: tp.pts, tags: tp.tags, frontEdge: tp.tags[f.side]!, frontage: f.length,
      ox: f.ox, oz: f.oz, ux: f.ux, uz: f.uz, district: b.district, archetype: b.archetype, wealth: b.wealth,
      density: b.density, area, use: blocked ? 'open' : 'building',
    };
  }

  /** Farmsteads along rural roads that bound no block (deterministic per edge). */
  #roadsideLots(): { lots: Lot[]; buildings: BuildingPlan[] } {
    const lots: Lot[] = [];
    const buildings: BuildingPlan[] = [];
    const inBlock = new Uint8Array(this.#ctx.net.edges.length);
    for (const b of this.blocks) for (const e of b.faceEdges) if (e >= 0) inBlock[e] = 1;
    for (const e of this.#ctx.net.edges) {
      if (inBlock[e.id] || e.structure !== 'ground' || e.length < 120) continue;
      if (e.cls === 'freeway' || e.cls === 'ramp') continue;
      const d = this.#ctx.geo.district(e.district);
      if (!RURAL.has(d.archetype)) continue;
      const rng = new Rng((this.#ctx.seed ^ hashString(`roadside:${e.id}`)) >>> 0);
      let s = rng.range(60, 300);
      let k = 0;
      while (s < e.length - 60) {
        const i = segAt(e.cum, s);
        const ax = e.pts[i * 3]!, az = e.pts[i * 3 + 2]!, bx = e.pts[i * 3 + 3]!, bz = e.pts[i * 3 + 5]!;
        const l = Math.hypot(bx - ax, bz - az) || 1;
        let ux = (bx - ax) / l, uz = (bz - az) / l;
        const t = (s - e.cum[i]!) / Math.max(1e-6, e.cum[i + 1]! - e.cum[i]!);
        let ox = ax + (bx - ax) * t, oz = az + (bz - az) * t;
        const sideSign = rng.chance(0.5) ? 1 : -1;
        if (sideSign < 0) {
          // Lot on the other side: flip the frame so v still points away from the road.
          ux = -ux;
          uz = -uz;
        }
        const off = e.corridorHalf + 3;
        ox += -uz * off - ux * 35;
        oz += ux * off - uz * 35;
        const poly = rectFromFrame(ox, oz, ux, uz, 0, 70, 0, 60);
        if (this.siteClear(poly, 1)) {
          const lot: Lot = {
            id: `r${e.id}:${k}`, block: -1, poly, tags: [e.id, -1, -1, -1], frontEdge: e.id, frontage: 70, ox, oz, ux, uz, district: d.id,
            archetype: d.archetype, wealth: d.wealth, density: d.density, area: 4200, use: 'building',
          };
          const ctx: BuildContext = {
            heightAt: this.#ctx.heightAt, clear: (p, m) => this.siteClear(p, m), edgeClass: () => e.cls, core: [0, 0],
          };
          const plans = planLot(lot, ctx, rng).filter((p) => p.parts.every((part) => this.siteClear(part.footprint, BUILD_MARGIN)));
          if (plans.length && plans[0]!.id.endsWith(':0')) {
            lots.push(lot);
            buildings.push(...plans);
            k++;
          }
        }
        s += rng.range(350, 900);
      }
    }
    return { lots, buildings };
  }

  /** Clear of road corridors (+ margin) of non-tunnel edges and of rail beds. */
  #roadsClear(poly: readonly Vec2[], margin: number): boolean {
    const net = this.#ctx.net;
    const [x0, z0, x1, z1] = bboxOf(poly);
    const R = this.#maxCorridor + margin + 1;
    let ok = true;
    net.index.query(x0 - R, z0 - R, x1 + R, z1 + R, (sg) => {
      if (!ok) return;
      const e = net.edges[net.index.owner(sg)]!;
      if (e.structure === 'tunnel') return;
      const need = e.corridorHalf + margin;
      const ax = net.index.ax(sg), az = net.index.az(sg), bx = net.index.bx(sg), bz = net.index.bz(sg);
      if (Math.min(ax, bx) - need > x1 || Math.max(ax, bx) + need < x0 || Math.min(az, bz) - need > z1 || Math.max(az, bz) + need < z0) return;
      if (segPolyDist2(ax, az, bx, bz, poly) < need * need) ok = false;
    });
    if (!ok) return false;
    // Turning circles reach past the street's corridor at its end.
    for (let kz = Math.floor(z0 / INDEX_CELL); kz <= Math.floor(z1 / INDEX_CELL) && ok; kz++) {
      for (let kx = Math.floor(x0 / INDEX_CELL); kx <= Math.floor(x1 / INDEX_CELL) && ok; kx++) {
        for (const [bx, bz, br] of this.#bulbGrid.get(cellKey(kx, kz)) ?? []) {
          const need = br + margin;
          if (bx + need < x0 || bx - need > x1 || bz + need < z0 || bz - need > z1) continue;
          if (segPolyDist2(bx, bz, bx, bz, poly) < need * need) {
            ok = false;
            break;
          }
        }
      }
    }
    if (!ok) return false;
    const RR = 6 + 2 + margin;
    net.railIndex.query(x0 - RR, z0 - RR, x1 + RR, z1 + RR, (sg) => {
      if (!ok) return;
      const r = net.rails[net.railIndex.owner(sg)]!;
      const i = net.railIndex.index(sg);
      if (r.structure[i] === 3 && r.structure[i + 1] === 3) return;
      const need = r.halfWidth + 2 + margin;
      if (segPolyDist2(net.railIndex.ax(sg), net.railIndex.az(sg), net.railIndex.bx(sg), net.railIndex.bz(sg), poly) < need * need) ok = false;
    });
    return ok;
  }

  #blocksIn(x0: number, z0: number, x1: number, z1: number): number[] {
    const seen = new Set<number>();
    const out: number[] = [];
    for (let kz = Math.floor(z0 / INDEX_CELL); kz <= Math.floor((z1 - 1e-6) / INDEX_CELL); kz++) {
      for (let kx = Math.floor(x0 / INDEX_CELL); kx <= Math.floor((x1 - 1e-6) / INDEX_CELL); kx++) {
        for (const id of this.#blockGrid.get(cellKey(kx, kz)) ?? []) {
          if (seen.has(id)) continue;
          seen.add(id);
          const b = this.blocks[id]!;
          if (b.bbox[0] > x1 || b.bbox[2] < x0 || b.bbox[1] > z1 || b.bbox[3] < z0) continue;
          out.push(id);
        }
      }
    }
    return out.sort((a, b) => a - b);
  }

  #addToGrid<T>(grid: Map<number, T[]>, box: readonly number[], v: T): void {
    for (let kz = Math.floor(box[1]! / INDEX_CELL); kz <= Math.floor(box[3]! / INDEX_CELL); kz++) {
      for (let kx = Math.floor(box[0]! / INDEX_CELL); kx <= Math.floor(box[2]! / INDEX_CELL); kx++) {
        const k = cellKey(kx, kz);
        const list = grid.get(k);
        if (list) list.push(v);
        else grid.set(k, [v]);
      }
    }
  }
}

function zoneBit(kind: string): number {
  if (kind === 'park' || kind === 'golf' || kind === 'campus' || kind === 'cemetery') return M_PARK;
  if (kind === 'beach') return M_BEACH;
  if (kind === 'plaza') return M_PLAZA;
  if (kind === 'airport' || kind === 'port' || kind === 'rail_yard' || kind === 'wetlands' || kind === 'dam') return M_RESTRICTED;
  return 0;
}

function cellKey(kx: number, kz: number): number {
  return (kx + 32768) * 65536 + (kz + 32768);
}

function inBox(p: Vec2, x0: number, z0: number, x1: number, z1: number): boolean {
  return p[0] >= x0 && p[0] < x1 && p[1] >= z0 && p[1] < z1;
}

function segAt(cum: Float64Array, s: number): number {
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m]! <= s) lo = m;
    else hi = m;
  }
  return lo;
}

/** Squared distance between segment ab and polygon p (0 when they touch or a is inside). */
export function segPolyDist2(ax: number, az: number, bx: number, bz: number, p: readonly Vec2[]): number {
  if (pointInPolygon(ax, az, p) || pointInPolygon(bx, bz, p)) return 0;
  let best = Infinity;
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!, d = p[(i + 1) % p.length]!;
    const v = segSegDist2(ax, az, bx, bz, c[0], c[1], d[0], d[1]);
    if (v < best) best = v;
    if (best === 0) return 0;
  }
  return best;
}

function segSegDist2(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) > 1e-12) {
    const qx = cx - ax, qz = cz - az;
    const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(pt2(ax, az, cx, cz, dx, dz), pt2(bx, bz, cx, cz, dx, dz), pt2(cx, cz, ax, az, bx, bz), pt2(dx, dz, ax, az, bx, bz));
}

function pt2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = ax + dx * t - px, ez = az + dz * t - pz;
  return ex * ex + ez * ez;
}

/** Distance between two polygons' boundaries (0 if they overlap). */
function polyDist(a: readonly Vec2[], b: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!, q = a[(i + 1) % a.length]!;
    best = Math.min(best, segPolyDist2(p[0], p[1], q[0], q[1], b));
  }
  return Math.sqrt(best);
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export type { BuildingPlan, Lot, Pavement };
