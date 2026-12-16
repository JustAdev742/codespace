/**
 * Builds everything one streamed cell needs — terrain mesh, road / sidewalk / structure / rail
 * meshes, buildings and static colliders — from WorldData. Runs in the cell workers (and in Node tests);
 * the result is plain typed arrays listed in a transfer list.
 */
import type { WorldData } from '../../../shared/world/gen/world';
import type { CellColliders, CellResult } from '../streaming/protocol';
import { STREAM_CELL } from '../streaming/planner';
import { meshBuffers, type MeshData } from './meshBuilder';
import { buildBuildings, BUILDING_MAX_LOD } from './buildingBuild';
import { buildPavements } from './pavementBuild';
import { buildRoads, ROAD_MAX_LOD } from './roadBuild';
import { buildRail, RAIL_MAX_LOD } from './railBuild';
import { buildTerrainCell, TerrainScratch } from './terrainBuild';

const scratch = new TerrainScratch();

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Build cell (cx, cz) at visual `lod` (−1: none) with or without colliders. */
export function buildCell(world: WorldData, cx: number, cz: number, lod: number, physics: boolean): CellResult {
  const t0 = now();
  const plan = (lod >= 0 && lod <= Math.max(ROAD_MAX_LOD, BUILDING_MAX_LOD)) || physics ? world.cell(cx, cz) : null;
  const t1 = now();
  const { mesh: terrain, field, trimesh } = buildTerrainCell(world, cx, cz, lod, physics, scratch);
  const t2 = now();
  const meshes: Record<string, MeshData> = {};
  let roadPieces = 0;
  let structBoxes: number[] = [];
  let surfaces: { vertices: Float32Array; indices: Uint32Array } | null = null;
  let t3 = t2, t4 = t2;
  if (plan && (physics || lod <= ROAD_MAX_LOD)) {
    const roads = buildRoads(world, plan, lod >= 0 && lod <= ROAD_MAX_LOD ? lod : -1, physics);
    for (const [k, m] of Object.entries(roads.meshes)) meshes[k] = m;
    roadPieces = roads.pieces;
    structBoxes = roads.boxes;
    surfaces = roads.surfaces;
    const pave = buildPavements(world, plan, lod, physics);
    if (pave.mesh) meshes.pave = pave.mesh;
    if (pave.phys) surfaces = mergeTrimesh(surfaces, pave.phys);
    t3 = now();
    const railLod = lod >= 0 && lod <= RAIL_MAX_LOD ? lod : -1;
    if (railLod >= 0 || physics) {
      const rail = buildRail(world, plan, railLod, physics);
      for (const [k, m] of Object.entries(rail.meshes)) if (m) meshes[k] = m;
      for (const b of rail.boxes) structBoxes.push(b);
    }
    t4 = now();
  }
  if (plan && lod >= 0) {
    const facades = buildBuildings(plan, lod);
    if (facades) meshes.building = facades;
  }
  let colliders: CellColliders | null = null;
  const t5 = now();
  if (physics && plan) {
    const buildings = new Float32Array(plan.boxes.length * 10);
    plan.boxes.forEach((b, i) => {
      const o = i * 10;
      buildings[o] = b.cx;
      buildings[o + 1] = b.cy;
      buildings[o + 2] = b.cz;
      buildings[o + 3] = b.hx;
      buildings[o + 4] = b.hy;
      buildings[o + 5] = b.hz;
      // Box local +x along (cos a, sin a) in (x, z): a rotation of −a about +y.
      buildings[o + 6] = 0;
      buildings[o + 7] = Math.sin(-b.angle / 2);
      buildings[o + 8] = 0;
      buildings[o + 9] = Math.cos(-b.angle / 2);
    });
    colliders = { field, terrainMesh: trimesh, buildings, structures: Float32Array.from(structBoxes), surfaces };
  }
  if (plan) world.releaseCell(cx, cz);
  const t6 = now();
  return {
    cx,
    cz,
    lod,
    physics,
    terrain,
    meshes,
    colliders,
    timings: { total: t6 - t0, plan: t1 - t0, terrain: t2 - t1, roads: t3 - t2, structures: t4 - t3, physics: t6 - t5 },
    stats: { roadPieces, decks: plan ? plan.decks.length : 0, buildings: plan ? plan.buildings.length : 0 },
  };
}

function mergeTrimesh(a: { vertices: Float32Array; indices: Uint32Array } | null, b: { vertices: Float32Array; indices: Uint32Array }): { vertices: Float32Array; indices: Uint32Array } {
  if (!a) return b;
  const vertices = new Float32Array(a.vertices.length + b.vertices.length);
  vertices.set(a.vertices);
  vertices.set(b.vertices, a.vertices.length);
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices);
  const off = a.vertices.length / 3;
  for (let i = 0; i < b.indices.length; i++) indices[a.indices.length + i] = b.indices[i]! + off;
  return { vertices, indices };
}

/** Every transferable buffer of a cell result. */
export function cellTransfers(r: CellResult): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  const t = r.terrain;
  if (t) {
    out.push(t.position.buffer as ArrayBuffer, t.normal.buffer as ArrayBuffer, t.splatA.buffer as ArrayBuffer, t.splatB.buffer as ArrayBuffer);
    if (t.index) out.push(t.index.buffer as ArrayBuffer);
  }
  for (const m of Object.values(r.meshes)) meshBuffers(m, out);
  const c = r.colliders;
  if (c) {
    if (c.field) out.push(c.field.heights.buffer as ArrayBuffer);
    if (c.terrainMesh) out.push(c.terrainMesh.vertices.buffer as ArrayBuffer, c.terrainMesh.indices.buffer as ArrayBuffer);
    if (c.surfaces) out.push(c.surfaces.vertices.buffer as ArrayBuffer, c.surfaces.indices.buffer as ArrayBuffer);
    out.push(c.buildings.buffer as ArrayBuffer, c.structures.buffer as ArrayBuffer);
  }
  return [...new Set(out)];
}

export { STREAM_CELL };
