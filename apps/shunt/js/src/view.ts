// What the three.js and the Babylon.js views have in common.
import type { MeshData, MeshPart, materials } from './types';

export type MaterialName = (typeof materials)[number];
/** Plain colours for the generated body, for a start: linear base colour, metalness, roughness, opacity. */
export const looks: Record<MaterialName, { colour: string; metal: number; rough: number; opacity?: number; glow?: string }> = {
  paint: { colour: '#b3202a', metal: 0.4, rough: 0.35 }, trim: { colour: '#17181b', metal: 0.05, rough: 0.65 }, glass: { colour: '#0b1115', metal: 0, rough: 0.05, opacity: 0.6 }, chrome: { colour: '#c9ced4', metal: 1, rough: 0.2 },
  headlight: { colour: '#dfe8f2', metal: 0.3, rough: 0.15, glow: '#55595e' }, taillight: { colour: '#8d0f12', metal: 0.1, rough: 0.25, glow: '#400404' }, grille: { colour: '#08090a', metal: 0.3, rough: 0.6 }, interior: { colour: '#1c1d21', metal: 0, rough: 0.9 },
  underbody: { colour: '#0d0e0f', metal: 0, rough: 0.95 }, plate: { colour: '#e9e6da', metal: 0, rough: 0.5 }, indicator: { colour: '#c96a10', metal: 0.1, rough: 0.3 }, frame: { colour: '#9aa0a6', metal: 0.85, rough: 0.35 },
  structure: { colour: '#34373c', metal: 0.4, rough: 0.6 }, engine: { colour: '#6d7074', metal: 0.7, rough: 0.5 }, cargo: { colour: '#e5e7e9', metal: 0.1, rough: 0.45 }, suit: { colour: '#23272e', metal: 0, rough: 0.7 },
};

/** One stretch of indices, copied from the generated mesh to where its material is drawn. */
export interface Run { from: number; to: number; count: number }
/** Sorts the parts of a mesh by material, so that each takes one draw call. */
export function byMaterial(m: MeshData, keep: (p: MeshPart) => boolean = () => true): { index: Uint32Array; runs: Run[]; groups: { material: MaterialName; start: number; count: number }[] } {
  const index = new Uint32Array(m.indices.length), runs: Run[] = [], groups: { material: MaterialName; start: number; count: number }[] = []; let n = 0;
  for (const material of new Set(m.parts.filter(keep).map(p => p.material))) {
    const start = n; for (const p of m.parts) if (p.material === material && keep(p)) { runs.push({ from: p.firstIndex, to: n, count: p.indexCount }); index.set(m.indices.subarray(p.firstIndex, p.firstIndex + p.indexCount), n); n += p.indexCount; }
    groups.push({ material, start, count: n - start });
  }
  return { index: index.slice(0, n), runs, groups };
}
/** Copies the indices again after some triangles have been torn out. */
export function sortAgain(to: Uint32Array, from: Uint32Array, runs: Run[]): void { for (const r of runs) to.set(from.subarray(r.from, r.from + r.count), r.to); }
/** Parts of a motorcycle's wheel mesh that carry the wheel and do not spin with it. */
export const carriesWheel = (p: MeshPart): boolean => p.name === 'fork' || p.name === 'arm';
