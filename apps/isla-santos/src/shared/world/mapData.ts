import raw from '../../../data/world/isla-santos.map.json';
import { IslandGeo } from './geo';
import { parseMapSpec, type MapSpec } from './spec';

let cachedSpec: MapSpec | null = null;
let cachedGeo: IslandGeo | null = null;

/** The canonical, validated Isla Santos map spec (parsed once). */
export function islaSantosSpec(): MapSpec {
  if (!cachedSpec) cachedSpec = parseMapSpec(raw);
  return cachedSpec;
}

/** Shared geographic query object for the canonical map. */
export function islaSantosGeo(): IslandGeo {
  if (!cachedGeo) cachedGeo = new IslandGeo(islaSantosSpec());
  return cachedGeo;
}
