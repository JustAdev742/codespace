/**
 * Ambient traffic content: which cars drive where, in which colours, how busy each kind of road
 * is at each hour, and how full the kerbs are. Pure data and small pure functions, shared by the
 * client's traffic system and (later) a server-run population.
 *
 * Everything that places or picks something takes a number in [0, 1) from a seeded hash, never
 * from Math.random: the same street has the same cars every time the player comes back.
 */
import type { NetClass } from '../world/gen/roadTypes';
import type { Archetype } from '../world/spec';

/** Models that drive around as ambient traffic and stand at the kerb (no police cars). */
export const TRAFFIC_MODELS = ['halden_civica', 'brisa_sereno', 'vantor_ridgeback', 'marlow_stallion_gt', 'solano_vela', 'atlas_courier'] as const;
export type TrafficModelId = (typeof TRAFFIC_MODELS)[number];

type Group = 'commercial' | 'residential' | 'rich' | 'industrial' | 'rural';

const GROUP: Record<Archetype, Group> = {
  cbd: 'commercial', premium_commercial: 'commercial', uptown: 'commercial', urban_mixed: 'commercial', urban_dense: 'residential', civic_medical: 'commercial',
  suburban: 'residential', hillside_estates: 'rich', luxury_estates: 'rich', upscale_residential: 'rich', beachfront: 'rich',
  industrial: 'industrial', port: 'industrial', airport: 'industrial', marina: 'rich', wetlands: 'rural', mountain: 'rural', highlands: 'rural',
  rural_valley: 'rural', park_neighbourhood: 'residential',
};

/** How strongly each model belongs in each kind of district (multiplies the wealth curve below). */
const USE: Record<Group, Record<TrafficModelId, number>> = {
  commercial: { halden_civica: 1, brisa_sereno: 1.4, vantor_ridgeback: 0.9, marlow_stallion_gt: 1, solano_vela: 1, atlas_courier: 1.3 },
  residential: { halden_civica: 1.3, brisa_sereno: 1.1, vantor_ridgeback: 1.1, marlow_stallion_gt: 0.8, solano_vela: 0.7, atlas_courier: 0.7 },
  rich: { halden_civica: 0.5, brisa_sereno: 1.1, vantor_ridgeback: 1.5, marlow_stallion_gt: 1.9, solano_vela: 2, atlas_courier: 0.35 },
  industrial: { halden_civica: 1, brisa_sereno: 0.7, vantor_ridgeback: 0.9, marlow_stallion_gt: 0.3, solano_vela: 0.2, atlas_courier: 4.5 },
  rural: { halden_civica: 0.9, brisa_sereno: 0.8, vantor_ridgeback: 2.4, marlow_stallion_gt: 0.5, solano_vela: 0.4, atlas_courier: 1.2 },
};

/**
 * Relative likelihood of each model in a district of the given archetype and wealth (0 poorest
 * .. 1 richest): small cars and vans where money is short, the GT and the sports car where it
 * is not. Written into `out` (indexed like TRAFFIC_MODELS); returns the sum.
 */
export function modelWeights(archetype: Archetype, wealth: number, out: number[]): number {
  const use = USE[GROUP[archetype]];
  const w = Math.max(0, Math.min(1, wealth));
  const base: Record<TrafficModelId, number> = {
    halden_civica: 3.2 * (1.25 - w),
    brisa_sereno: 2.4,
    vantor_ridgeback: 1 + 1.6 * w,
    marlow_stallion_gt: 0.12 + 1.5 * w * w,
    solano_vela: 0.08 + 1.7 * w * w,
    atlas_courier: 0.9 * (1.1 - 0.6 * w),
  };
  let sum = 0;
  for (let i = 0; i < TRAFFIC_MODELS.length; i++) {
    const id = TRAFFIC_MODELS[i]!;
    sum += out[i] = base[id] * use[id];
  }
  return sum;
}

/** Pick an index from weights with u in [0, 1). */
export function pickWeighted(weights: readonly number[], sum: number, u: number): number {
  let r = u * sum;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r < 0) return i;
  }
  return weights.length - 1;
}

// --- paint -------------------------------------------------------------------------------------

export interface Paint {
  /** CSS hex; null keeps the colour the model was textured in. */
  color: string | null;
  weight: number;
}

const WHITE = '#e9eaec', SILVER = '#aeb3b9', GRAPHITE = '#4a4f57', BLACK = '#15171a', NAVY = '#1c2f52', BLUE = '#2a62b4', RED = '#a01822',
  BURGUNDY = '#5a1420', GREEN = '#2c4a38', SAND = '#b9a888', BRONZE = '#6b4a2e', YELLOW = '#e2b21c', ORANGE = '#e0620f', TEAL = '#1f6f78', SKY = '#6fa9cf';

/** Everyday cars: the greys, whites and blacks real streets are full of, with some colour. */
const EVERYDAY: Paint[] = [
  { color: null, weight: 2 }, { color: WHITE, weight: 4 }, { color: SILVER, weight: 3.2 }, { color: GRAPHITE, weight: 3 }, { color: BLACK, weight: 3 },
  { color: NAVY, weight: 1.5 }, { color: BLUE, weight: 1.3 }, { color: RED, weight: 1.4 }, { color: BURGUNDY, weight: 0.8 }, { color: GREEN, weight: 0.7 },
  { color: SAND, weight: 0.9 }, { color: BRONZE, weight: 0.5 }, { color: TEAL, weight: 0.5 }, { color: SKY, weight: 0.5 },
];

/** Cars bought to be looked at. */
const SHOWY: Paint[] = [
  { color: null, weight: 3 }, { color: BLACK, weight: 2.4 }, { color: WHITE, weight: 2 }, { color: YELLOW, weight: 1.6 }, { color: RED, weight: 2 },
  { color: BLUE, weight: 1.6 }, { color: GRAPHITE, weight: 1.4 }, { color: ORANGE, weight: 1 }, { color: SILVER, weight: 1.2 }, { color: TEAL, weight: 0.6 },
];

/** Working vans: mostly white, some fleet colours. */
const VAN: Paint[] = [
  { color: null, weight: 6 }, { color: SILVER, weight: 1.5 }, { color: YELLOW, weight: 1 }, { color: NAVY, weight: 0.9 }, { color: GRAPHITE, weight: 0.8 },
  { color: RED, weight: 0.6 }, { color: GREEN, weight: 0.5 },
];

export const PAINTS: Record<TrafficModelId, readonly Paint[]> = {
  halden_civica: EVERYDAY, brisa_sereno: EVERYDAY, vantor_ridgeback: EVERYDAY, marlow_stallion_gt: SHOWY, solano_vela: SHOWY, atlas_courier: VAN,
};

/** Paint for a car of a model, from u in [0, 1). */
export function pickPaint(model: TrafficModelId, u: number): string | null {
  const list = PAINTS[model];
  let sum = 0;
  for (const p of list) sum += p.weight;
  let r = u * sum;
  for (const p of list) {
    r -= p.weight;
    if (r < 0) return p.color;
  }
  return list[list.length - 1]!.color;
}

// --- how busy ------------------------------------------------------------------------------------

/** Share of the traffic budget on the road at each hour: rush hours, a busy working day, a quiet night. */
const HOURLY = [0.14, 0.09, 0.07, 0.06, 0.09, 0.2, 0.45, 0.85, 1, 0.92, 0.8, 0.78, 0.85, 0.82, 0.8, 0.86, 0.94, 1, 0.95, 0.75, 0.55, 0.45, 0.32, 0.2];

/** Traffic level (0..1) at a time of day (hours 0..24), interpolated between the hours. */
export function trafficLevel(hours: number): number {
  const h = ((hours % 24) + 24) % 24;
  const i = Math.floor(h), f = h - i;
  return HOURLY[i]! + (HOURLY[(i + 1) % 24]! - HOURLY[i]!) * f;
}

/** Cars per lane-kilometre, relative: where ambient traffic is put. */
export const CLASS_DENSITY: Record<NetClass, number> = {
  freeway: 1.5, ramp: 0.5, highway: 1.1, arterial: 1.35, mountain: 0.3, collector: 0.85, local: 0.36, service: 0,
};

/** Traffic in a district of the given density (map spec, 0 empty .. 1 densest), relative. */
export function districtTraffic(density: number): number {
  return 0.3 + 0.7 * Math.max(0, Math.min(1, density));
}

/** 0 at night .. 1 by day, with dawn and dusk in between. */
export function daylightHours(hours: number): number {
  const h = ((hours % 24) + 24) % 24;
  const up = Math.max(0, Math.min(1, (h - 6) / 2.5)), down = Math.max(0, Math.min(1, (20.5 - h) / 2.5));
  const s = Math.min(up, down);
  return s * s * (3 - 2 * s);
}

/**
 * Share of kerb parking spaces taken, by district and hour: people park where they work by day
 * and where they live by night; arterials are kept clearer than side streets.
 */
export function parkingOccupancy(archetype: Archetype, density: number, hours: number, cls: NetClass): number {
  const day = daylightHours(hours);
  const group = GROUP[archetype];
  const [byDay, byNight] = group === 'commercial' ? [0.82, 0.3] : group === 'residential' ? [0.5, 0.86] : group === 'rich' ? [0.32, 0.5] : group === 'industrial' ? [0.6, 0.14] : [0.16, 0.22];
  const level = byNight + (byDay - byNight) * day;
  const street = cls === 'arterial' ? 0.55 : cls === 'collector' ? 0.85 : 1;
  return Math.max(0, Math.min(0.92, level * (0.55 + 0.6 * Math.max(0, Math.min(1, density))) * street));
}
