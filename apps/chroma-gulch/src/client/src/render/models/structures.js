// buildStructure(p, world) -> { object, update?(dt, t) }: one-off scenery pieces. Origin at the
// ground, local +z is the piece's front (a building's door), scenery.js applies p.r as yaw.
import { buildNestPiece } from './nestkit.js';
import { buildBuilding, buildWaterTower } from './town.js';
import { buildLandmark } from './landmarks.js';
import { buildStructure as legacyStructure } from './props.js';

export function buildStructure(p, world) {
  p = p || {};
  const nest = buildNestPiece(p);
  if (nest) return nest;
  if (p.t === 'building') return buildBuilding(p);
  if (p.t === 'watertower') return buildWaterTower(p);
  if (p.t === 'landmark') { const l = buildLandmark(p); if (l) return l; }
  return legacyStructure(p, world);
}
