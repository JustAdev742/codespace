/**
 * WorldData — the facade over everything generated from (map spec, seed): terrain, land mask,
 * road and rail network, terrain grading, city blocks / lots / buildings / landmarks.
 *
 * Global work happens in generateWorld (measured in Node on this container's 4-core CPU,
 * seed 1; see docs/WORLD_GENERATION.md for the full table): terrain ≈ 0.9 s, roads ≈ 2.4 s
 * (trunk alignments, streets, graph, lanes, rails, index), city ≈ 0.3 s (blocks, landmarks,
 * roadside farmsteads). Per-cell work is lazy: cell(cx, cz) plans the lots and buildings of
 * the blocks overlapping the 256 m cell and gathers its collision data on first request.
 *
 * Everything is plain data + pure functions: it runs in Node (server movement validation),
 * browsers and Web Workers, and is deterministic for (spec, seed) — generation order (which
 * cell is asked for first) does not change any result.
 *
 * The queries every system shares:
 *   groundHeight(x, z)        graded terrain (terrain + road/rail cut and fill): rendering,
 *                             physics heightfields and gameplay all use this one function
 *   deckHeight(x, z)          top of a bridge / viaduct deck over (x, z), if any
 *   surfaceBelow(x, y, z)     highest walkable surface at or below y (deck, tunnel floor, ground)
 *   surfaceType(x, z)         asphalt on carriageways and runways, concrete on sidewalks, else terrain
 *   streetName(x, z), nearestRoadPoint(x, z), locationName(x, z), waterLevel(x, z)
 */
import { pointInPolygon } from '../../math/geom2d';
import type { IslandGeo } from '../geo';
import type { MapSpec } from '../spec';
import { CityPlan } from './city';
import type { BoxCollider, BuildingPlan, Lot, Pavement } from './cityTypes';
import { RoadGrading } from './grading';
import { LandMask } from './mask';
import { buildRoadNetwork, type RoadNetwork, type RoadPoint } from './roads';
import type { RoadEdge } from './roadTypes';
import { SURFACE, TerrainModel } from './terrain';

/** Streaming cell size (m). */
export const CELL_SIZE = 256;

/** Ground surface classes (a subset of the client's Surface union). */
export type GroundSurface = 'asphalt' | 'concrete' | 'grass' | 'dirt' | 'sand' | 'water';

/** A straight piece of a bridge, viaduct or tunnel carriageway (static collision / meshing). */
export interface DeckPiece {
  edge: number;
  structure: 'bridge' | 'viaduct' | 'tunnel';
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  /** Half-width of the deck (carriageway + sidewalks), m. */
  halfWidth: number;
}

export interface WorldCell {
  cx: number;
  cz: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  lots: Lot[];
  buildings: BuildingPlan[];
  /** One box per building part, tagged with its building id. */
  boxes: Array<BoxCollider & { building: string }>;
  /** Bridge / viaduct / tunnel pieces whose midpoint lies in the cell. */
  decks: DeckPiece[];
  /** Road edges touching the cell. */
  edges: number[];
  /** Time this cell took to plan (ms, measured where it ran). */
  ms: number;
}

export interface GenerateOptions {
  /** Skip the city (roads and terrain only). Default true. */
  city?: boolean;
}

export class WorldData {
  readonly spec: MapSpec;
  readonly geo: IslandGeo;
  readonly seed: number;
  readonly terrain: TerrainModel;
  readonly mask: LandMask;
  readonly roads: RoadNetwork;
  readonly grading: RoadGrading;
  readonly city: CityPlan | null;
  /** Global generation timings (ms), measured where generateWorld ran. */
  readonly timings: Record<string, number>;
  readonly #cells = new Map<number, WorldCell>();
  readonly #maxCorridor: number;

  constructor(spec: MapSpec, geo: IslandGeo, seed: number, terrain: TerrainModel, mask: LandMask, roads: RoadNetwork, grading: RoadGrading, city: CityPlan | null, timings: Record<string, number>) {
    this.spec = spec;
    this.geo = geo;
    this.seed = seed;
    this.terrain = terrain;
    this.mask = mask;
    this.roads = roads;
    this.grading = grading;
    this.city = city;
    this.timings = timings;
    let mc = 0;
    for (const e of roads.edges) mc = Math.max(mc, e.corridorHalf);
    this.#maxCorridor = mc;
  }

  static cellOf(v: number): number {
    return Math.floor(v / CELL_SIZE);
  }

  /** Graded ground height (m): terrain with road and rail cut/fill. Ignores decks and buildings. */
  groundHeight(x: number, z: number): number {
    return this.grading.height(x, z);
  }

  /** Water surface (m) if (x, z) is over water, else null. */
  waterLevel(x: number, z: number): number | null {
    return this.terrain.waterLevelAt(x, z);
  }

  /**
   * Top of the bridge / viaduct deck over (x, z) (within its half-width), or null. With
   * `yHint`, the deck closest to that height wins (stacked structures); else the highest.
   */
  deckHeight(x: number, z: number, yHint?: number): number | null {
    const r = this.#structureAt(x, z, yHint, false);
    return r ? r.y : null;
  }

  /** Highest walkable surface at or below y + 0.5: a deck, a tunnel floor or the ground. */
  surfaceBelow(x: number, y: number, z: number): number | null {
    const g = this.groundHeight(x, z);
    const s = this.#structureAt(x, z, y, true);
    if (s && s.y <= y + 0.5 && (s.y > g || s.tunnel)) return s.y;
    return g;
  }

  /** Surface class at (x, z): water, asphalt (carriageways, runways), concrete (sidewalks, aprons), terrain. */
  surfaceType(x: number, z: number): GroundSurface {
    const p = this.roads.nearestRoadPoint(x, z, this.#maxCorridor + 1);
    if (p) {
      const e = this.roads.edges[p.edge]!;
      if (e.structure !== 'tunnel') {
        if (p.dist <= e.halfWidth) return 'asphalt';
        if (p.dist <= e.corridorHalf) return 'concrete';
      }
    }
    const w = this.terrain.waterLevelAt(x, z);
    if (w !== null && this.groundHeight(x, z) < w) return 'water';
    if (this.city) {
      for (const pv of this.city.pavements) {
        if (pv.kind === 'yard' || !pointInPolygon(x, z, pv.poly)) continue;
        return pv.kind === 'apron' ? 'concrete' : 'asphalt';
      }
    }
    switch (this.terrain.surfaceAt(x, z)) {
      case SURFACE.Sand:
        return 'sand';
      case SURFACE.Dirt:
      case SURFACE.Mud:
      case SURFACE.Rock:
      case SURFACE.Cliff:
        return 'dirt';
      case SURFACE.Urban:
        return 'concrete';
      default:
        return 'grass';
    }
  }

  /** Name of the street under (x, z) (within its corridor), or null. */
  streetName(x: number, z: number): string | null {
    return this.roads.streetName(x, z);
  }

  nearestRoadPoint(x: number, z: number, maxDist = 60, yHint?: number): RoadPoint | null {
    return this.roads.nearestRoadPoint(x, z, maxDist, yHint);
  }

  /** District name, prefixed by the zone (park, beach...) the point lies in. */
  locationName(x: number, z: number): string {
    const d = this.geo.districtAt(x, z).name;
    for (const zn of this.spec.zones) if (pointInPolygon(x, z, zn.polygon)) return `${zn.name}, ${d}`;
    return d;
  }

  /** The cell at integer coordinates (cx, cz) — planned on first request, then cached. */
  cell(cx: number, cz: number): WorldCell {
    const key = (cx + 32768) * 65536 + (cz + 32768);
    let c = this.#cells.get(key);
    if (c) return c;
    const t = now();
    const x0 = cx * CELL_SIZE, z0 = cz * CELL_SIZE, x1 = x0 + CELL_SIZE, z1 = z0 + CELL_SIZE;
    const lots = this.city ? this.city.lotsIn(x0, z0, x1, z1) : [];
    const buildings = this.city ? this.city.buildingsIn(x0, z0, x1, z1) : [];
    const boxes: Array<BoxCollider & { building: string }> = [];
    for (const b of buildings) for (const bx of b.boxes) boxes.push({ ...bx, building: b.id });
    const decks: DeckPiece[] = [];
    const edgeSet = new Set<number>();
    const idx = this.roads.index;
    idx.query(x0, z0, x1, z1, (sg) => {
      const id = idx.owner(sg);
      edgeSet.add(id);
      const e = this.roads.edges[id]!;
      if (e.structure === 'ground') return;
      const i = idx.index(sg);
      const p = e.pts;
      const mx = (p[i * 3]! + p[i * 3 + 3]!) / 2, mz = (p[i * 3 + 2]! + p[i * 3 + 5]!) / 2;
      if (mx < x0 || mx >= x1 || mz < z0 || mz >= z1) return;
      decks.push({
        edge: id, structure: e.structure, ax: p[i * 3]!, ay: p[i * 3 + 1]!, az: p[i * 3 + 2]!, bx: p[i * 3 + 3]!, by: p[i * 3 + 4]!,
        bz: p[i * 3 + 5]!, halfWidth: e.corridorHalf,
      });
    });
    decks.sort((a, b) => a.edge - b.edge || a.ax - b.ax || a.az - b.az);
    c = { cx, cz, x0, z0, x1, z1, lots, buildings, boxes, decks, edges: [...edgeSet].sort((a, b) => a - b), ms: 0 };
    c.ms = now() - t;
    this.#cells.set(key, c);
    return c;
  }

  /**
   * Graded heights on an n × n grid spanning the cell (edges included, spacing 256 / (n − 1)),
   * row-major in z then x — a ready-made heightfield for physics or meshing.
   */
  heightfield(cx: number, cz: number, n = 65): Float32Array {
    const out = new Float32Array(n * n);
    const step = CELL_SIZE / (n - 1);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) out[j * n + i] = this.groundHeight(cx * CELL_SIZE + i * step, cz * CELL_SIZE + j * step);
    }
    return out;
  }

  #structureAt(x: number, z: number, yHint: number | undefined, tunnels: boolean): { y: number; tunnel: boolean } | null {
    let best: { y: number; tunnel: boolean } | null = null;
    let bestScore = Infinity;
    const idx = this.roads.index;
    const R = this.#maxCorridor;
    idx.query(x - R, z - R, x + R, z + R, (sg) => {
      const e: RoadEdge = this.roads.edges[idx.owner(sg)]!;
      if (e.structure === 'ground' || (!tunnels && e.structure === 'tunnel')) return;
      const i = idx.index(sg);
      const p = e.pts;
      const ax = p[i * 3]!, az = p[i * 3 + 2]!, dx = p[i * 3 + 3]! - ax, dz = p[i * 3 + 5]! - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d2 = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d2 > e.corridorHalf * e.corridorHalf) return;
      const y = p[i * 3 + 1]! + (p[i * 3 + 4]! - p[i * 3 + 1]!) * t;
      const score = yHint === undefined ? -y : y <= yHint + 0.5 ? yHint - y : 1e6 + y;
      if (score < bestScore) {
        bestScore = score;
        best = { y, tunnel: e.structure === 'tunnel' };
      }
    });
    return best;
  }
}

/** Generate the world for (spec, seed). Timings land in `world.timings` (ms). */
export function generateWorld(spec: MapSpec, geo: IslandGeo, seed: number, opts: GenerateOptions = {}): WorldData {
  const timings: Record<string, number> = {};
  const t0 = now();
  let t = t0;
  const lap = (k: string) => {
    const n = now();
    timings[k] = n - t;
    t = n;
  };
  const terrain = TerrainModel.build(spec, geo, seed);
  lap('terrain');
  const mask = new LandMask(spec);
  lap('mask');
  const roads = buildRoadNetwork(spec, geo, terrain, mask, seed);
  lap('roads');
  for (const [k, v] of Object.entries(roads.timings)) timings[`roads.${k}`] = v;
  const grading = new RoadGrading(roads, terrain);
  lap('grading');
  const city = opts.city === false ? null : new CityPlan({ spec, geo, mask, net: roads, heightAt: (x, z) => grading.height(x, z), seed });
  lap('city');
  timings.total = now() - t0;
  return new WorldData(spec, geo, seed, terrain, mask, roads, grading, city, timings);
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export type { BuildingPlan, Lot, Pavement };
