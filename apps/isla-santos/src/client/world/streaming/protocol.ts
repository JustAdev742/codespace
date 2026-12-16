/**
 * Messages between the main thread and the world cell workers. Every result is plain data
 * whose typed arrays are transferred (not copied) back to the main thread.
 */
import type { FarChunkData } from '../build/farCityBuild';
import type { MeshData } from '../build/meshBuilder';
import type { FarTerrainData, HeightfieldData, TerrainCellData } from '../build/terrainBuild';

export type WorkerRequest =
  | { type: 'init'; seed: number }
  | { type: 'cell'; id: number; cx: number; cz: number; lod: number; physics: boolean }
  | { type: 'far'; id: number }
  | { type: 'farCity'; id: number; kx: number; kz: number }
  | { type: 'overlay'; id: number };

/** Static colliders of one cell. */
export interface CellColliders {
  /** 2 m terrain heightfield (absent where a trimesh replaces it around tunnel portals). */
  field: HeightfieldData | null;
  /** Terrain trimesh with holes at tunnel portals (cell-local x/z), instead of the field. */
  terrainMesh: { vertices: Float32Array; indices: Uint32Array } | null;
  /** Oriented boxes: 10 floats each (cx, cy, cz, hx, hy, hz, qx, qy, qz, qw); building parts. */
  buildings: Float32Array;
  /** Oriented boxes for decks, parapets, barriers and tunnel shells (same layout). */
  structures: Float32Array;
  /** Walkable / drivable extra surfaces (sidewalks, curbs, runways) as a trimesh (cell-local x/z). */
  surfaces: { vertices: Float32Array; indices: Uint32Array } | null;
}

/** Per-part build times (ms), measured in the worker. */
export interface CellTimings {
  total: number;
  plan: number;
  terrain: number;
  roads: number;
  structures: number;
  physics: number;
}

export interface CellResult {
  cx: number;
  cz: number;
  lod: number;
  physics: boolean;
  terrain: TerrainCellData | null;
  /** Meshes by material layer (cell-local x/z): 'road', 'walk', 'struct', 'rail', 'paint'... */
  meshes: Record<string, MeshData>;
  colliders: CellColliders | null;
  timings: CellTimings;
  /** Counts for diagnostics. */
  stats: { roadPieces: number; decks: number; buildings: number };
}

export type WorkerResponse =
  | { type: 'ready'; ms: number; timings: Record<string, number> }
  | { type: 'cell'; id: number; result: CellResult }
  | { type: 'far'; id: number; result: FarTerrainData; ms: number }
  | { type: 'farCity'; id: number; result: FarChunkData }
  | { type: 'overlay'; id: number; result: Uint8Array; ms: number }
  | { type: 'error'; id: number; message: string };
