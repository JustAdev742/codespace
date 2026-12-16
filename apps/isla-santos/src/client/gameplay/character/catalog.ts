/**
 * Character assets shipped with the game (public/models/characters/<id>.glb).
 *
 * Every model is an original design generated with Meshy (reference picture → image-to-3D →
 * auto-rig on a Mixamo skeleton) and processed by tools/assets/process-character.mjs.
 * Provenance (Meshy task ids, prompts) and licensing: docs/ASSETS.md.
 */
import { assetUrl } from '../../core/assetUrl';
import type { CharacterAppearance } from '../../core/contracts';
import type { SkeletalSpec } from './skeletal';

export type CharacterRole = 'protagonist' | 'police' | 'pedestrian';

export interface CharacterAsset extends SkeletalSpec {
  id: string;
  label: string;
  role: CharacterRole;
  /** Triangle budget the model was generated at (LOD planning). */
  triangles: number;
}

export const CHARACTER_ASSETS: readonly CharacterAsset[] = [
  { id: 'protag-m', label: 'Protagonist — olive henley', role: 'protagonist', height: 1.8, fem: 0, girth: 1.0, triangles: 30_527 },
  { id: 'protag-f', label: 'Protagonist — sage bomber', role: 'protagonist', height: 1.69, fem: 1, girth: 0.95, triangles: 30_572 },
  { id: 'police-m', label: 'Police officer', role: 'police', height: 1.83, fem: 0, girth: 1.08, triangles: 20_717 },
  { id: 'business-m', label: 'Office worker', role: 'pedestrian', height: 1.77, fem: 0, girth: 1.14, triangles: 20_096 },
  { id: 'casual-f', label: 'Beach-goer', role: 'pedestrian', height: 1.66, fem: 1, girth: 0.92, triangles: 20_304 },
  { id: 'street-m', label: 'Street crew', role: 'pedestrian', height: 1.76, fem: 0, girth: 0.98, triangles: 20_904 },
  { id: 'police-f', label: 'Police officer', role: 'police', height: 1.7, fem: 1, girth: 0.97, triangles: 20_841 },
  { id: 'business-f', label: 'Office worker', role: 'pedestrian', height: 1.68, fem: 1, girth: 0.92, triangles: 20_645 },
  { id: 'senior-m', label: 'Retiree', role: 'pedestrian', height: 1.72, fem: 0, girth: 1.1, triangles: 20_289 },
  { id: 'jogger-f', label: 'Runner', role: 'pedestrian', height: 1.69, fem: 1, girth: 0.9, triangles: 20_402 },
  { id: 'worker-m', label: 'Construction worker', role: 'pedestrian', height: 1.81, fem: 0, girth: 1.18, triangles: 21_031 },
  { id: 'street-f', label: 'Street style', role: 'pedestrian', height: 1.63, fem: 1, girth: 0.9, triangles: 20_600 },
  { id: 'tourist-m', label: 'Tourist', role: 'pedestrian', height: 1.74, fem: 0, girth: 1.22, triangles: 20_425 },
];

export function characterAsset(id: string): CharacterAsset {
  const a = CHARACTER_ASSETS.find((c) => c.id === id);
  if (!a) throw new Error(`unknown character asset ${id}`);
  return a;
}

/**
 * Model for a player appearance. Appearances predate the model catalogue, so the body type
 * picks the protagonist until the appearance contract carries a model id.
 */
export function assetForAppearance(a: CharacterAppearance): CharacterAsset {
  return characterAsset(a.bodyType === 'feminine' ? 'protag-f' : 'protag-m');
}

/** URL of an asset's processed GLB. */
export function characterUrl(id: string, base: string = import.meta.env.BASE_URL): string {
  return assetUrl(`models/characters/${id}.glb`, base);
}
