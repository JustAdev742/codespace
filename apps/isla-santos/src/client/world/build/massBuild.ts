/**
 * Building massing for streamed cells — a placeholder until real building meshes exist: every
 * part of every BuildingPlan in the cell is extruded from its footprint (y0 → y1) with a flat
 * roof. It makes the building colliders visible (no invisible walls) and gives the city its
 * skyline. The facade (window grid, materials by building kind) is procedural in
 * massMaterial.ts, driven by one `facade` attribute per vertex:
 *
 *   facade = (u along the wall (m), h above the part's base (m), floor height (m), kind + hash)
 *
 * where kind is an integer code (MASS_KIND) and hash ∈ [0, 0.99) a per-building random value
 * (stable: derived from the building id). Roof vertices carry kind 0 (+ 0.5 for pitched roofs,
 * drawn flat in tile colours).
 *
 * LODs 0–2 get every building; LOD 3 only parts rising 25 m or more above the ground, so towers
 * stay on the skyline. Like the other builders: plain typed arrays, no Three.js.
 */
import type { BuildingKind, BuildingPlan } from '../../../shared/world/gen/cityTypes';
import type { WorldCell } from '../../../shared/world/gen/world';
import { MeshBuilder, type MeshData } from './meshBuilder';
import { earClip } from './pavementBuild';

export const MASS_MAX_LOD = 3;
/** At the coarsest LOD only parts this tall (m above their ground) are kept. */
const SKYLINE_MIN = 25;

/** Facade family per building kind (see massMaterial.ts). */
export const MASS_KIND: Record<BuildingKind, number> = {
  tower: 1,
  office: 2,
  midrise: 2,
  lowrise: 3,
  landmark: 3,
  house: 4,
  estate: 4,
  farmhouse: 4,
  shed: 5,
  garage: 5,
  barn: 5,
  hangar: 5,
  container_stack: 6,
  crane: 7,
};

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 9973) / 10074; // [0, 0.99)
}

export function buildMassing(cell: WorldCell, lod: number): MeshData | null {
  if (lod < 0 || lod > MASS_MAX_LOD || !cell.buildings.length) return null;
  const B = new MeshBuilder({ normal: 3, facade: 4 }, 1024);
  const sN = B.slot('normal'), sF = B.slot('facade');
  const ox = cell.x0, oz = cell.z0;
  for (const b of cell.buildings) emitBuilding(B, sN, sF, b, ox, oz, lod);
  return B.finish();
}

function emitBuilding(B: MeshBuilder, sN: number, sF: number, b: BuildingPlan, ox: number, oz: number, lod: number): void {
  const kind = MASS_KIND[b.kind] ?? 3;
  const hash = hash01(b.id);
  const code = kind + hash;
  const floorH = b.floors > 0 ? Math.max(2.6, Math.min(5, b.height / b.floors)) : 3.4;
  for (const part of b.parts) {
    const fp = part.footprint;
    const n = fp.length;
    if (n < 3 || part.y1 - part.y0 < 0.5) continue;
    if (lod >= 3 && part.y1 - b.groundY < SKYLINE_MIN) continue;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const p = fp[i]!, q = fp[(i + 1) % n]!;
      area += p[0] * q[1] - q[0] * p[1];
    }
    const ccw = area >= 0;
    // Walls: one quad per footprint edge, outward normal.
    for (let i = 0; i < n; i++) {
      const p = fp[i]!, q = fp[(i + 1) % n]!;
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      // Outward = right of the edge for a counter-clockwise (x, z) ring.
      const nx = (ccw ? dz : -dz) / len, nz = (ccw ? -dx : dx) / len;
      const h = part.y1 - part.y0;
      const a0 = B.v(p[0] - ox, part.y0, p[1] - oz);
      const a1 = B.v(q[0] - ox, part.y0, q[1] - oz);
      const a2 = B.v(q[0] - ox, part.y1, q[1] - oz);
      const a3 = B.v(p[0] - ox, part.y1, p[1] - oz);
      const base = part.y0 - b.groundY;
      for (const [v, u, y] of [[a0, 0, base], [a1, len, base], [a2, len, base + h], [a3, 0, base + h]] as const) {
        B.set(sN, v, nx, 0, nz);
        B.set(sF, v, u, y, floorH, code);
      }
      // (a0, a1, a2) faces left of p→q; keep it when left is outward (clockwise rings).
      if (ccw) B.quad(a0, a3, a2, a1);
      else B.quad(a0, a1, a2, a3);
    }
    // Roof: flat cap (pitched roofs get tile colours).
    const tris = earClip(fp as Array<[number, number]>);
    if (!tris.length) continue;
    const pitched = part.roof === 'gable' || part.roof === 'hip' || part.roof === 'pyramid';
    const first = B.vertexCount;
    for (const p of fp) {
      const v = B.v(p[0] - ox, part.y1, p[1] - oz);
      B.set(sN, v, 0, 1, 0);
      B.set(sF, v, p[0], p[1], floorH, (pitched ? 0.5 : 0) + hash * 0.49);
    }
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t]!, bb = tris[t + 1]!, c = tris[t + 2]!;
      const pa = fp[a]!, pb = fp[bb]!, pc = fp[c]!;
      const ny = (pb[1] - pa[1]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[1] - pa[1]);
      if (ny >= 0) B.tri(first + a, first + bb, first + c);
      else B.tri(first + a, first + c, first + bb);
    }
  }
}
