/**
 * Online jobs, heist preparation and heist finales (online team).
 *
 * The server pays only from these definitions: a client asks to start a mission and later to
 * complete it; the server checks that its OWN validated position history reached every
 * checkpoint in order, that the elapsed time is physically plausible (minDurationS) and within
 * the limit, and computes the payout with missionPayout() (rules.ts). A client never sends an
 * amount. Positions are [x, z] on the ground plane and lie inside the named districts
 * (catalog.test.ts). Names and storylines are invented for Isla Santos.
 */

export type MissionId = `mission:${string}`;
export type MissionKind = 'job' | 'heist_prep' | 'heist';

export interface MissionCheckpoint {
  label: string;
  position: readonly [number, number];
  /** Horizontal radius (m) within which the checkpoint counts as reached. */
  radius: number;
  districtId: string;
}

export interface MissionDef {
  id: MissionId;
  name: string;
  kind: MissionKind;
  summary: string;
  checkpoints: readonly MissionCheckpoint[];
  /** Cash paid on completion at par time ($). */
  basePayout: number;
  /** Reputation XP on completion. */
  xp: number;
  /** Seconds; completing faster than this is rejected as implausible. */
  minDurationS: number;
  /** Seconds; the attempt expires after this. */
  timeLimitS: number;
  /** Completing within parS earns the full speed bonus. */
  parS: number;
  /** Missions that must have been completed first. */
  requires: readonly MissionId[];
  minLevel: number;
  /** Seconds before the same character may be paid for it again. */
  cooldownS: number;
}

/** Fastest plausible average ground speed (m/s) used to derive minimum durations. */
const MAX_PLAUSIBLE_SPEED = 60;

function cp(label: string, districtId: string, x: number, z: number, radius = 30): MissionCheckpoint {
  return { label, districtId, position: [x, z], radius };
}

function minDuration(points: readonly MissionCheckpoint[], perStopS: number): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!.position, b = points[i]!.position;
    d += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return Math.round(d / MAX_PLAUSIBLE_SPEED + perStopS * (points.length - 1));
}

function mission(def: Omit<MissionDef, 'minDurationS'> & { perStopS?: number }): MissionDef {
  const { perStopS = 3, ...rest } = def;
  return { ...rest, minDurationS: minDuration(def.checkpoints, perStopS) };
}

export const MISSIONS: readonly MissionDef[] = [
  mission({
    id: 'mission:paper_trail', name: 'Paper Trail', kind: 'job',
    summary: 'Collect a ledger from a nervous clerk behind Pacific Trust and drop it at a Mission Row laundromat before anyone notices it is gone.',
    // The bank's back apron on 13th St, and the shop facing Mission Avenue whose door is at (1329.9, 1493.8).
    checkpoints: [cp('Pacific Trust loading bay', 'downtown', -180, 313), cp('Suds & Sons laundromat', 'mission_row', 1327.6, 1493.8)],
    basePayout: 3_500, xp: 450, timeLimitS: 600, parS: 200, requires: [], minLevel: 1, cooldownS: 60,
  }),
  mission({
    id: 'mission:harbor_run', name: 'Harbor Run', kind: 'job',
    summary: 'Move a refrigerated container of "fish" from the La Mesa rail yard to the container terminal before customs changes shift.',
    checkpoints: [cp('La Mesa rail yard', 'la_mesa_industrial', 2300, 2700), cp('Santos Container Terminal gate', 'isla_santos_port', 3300, 5400)],
    basePayout: 6_000, xp: 700, timeLimitS: 900, parS: 240, requires: [], minLevel: 2, cooldownS: 120,
  }),
  mission({
    id: 'mission:hillside_survey', name: 'Hillside Survey', kind: 'job',
    summary: 'Photograph three villas in the hills for a client who swears he is in real estate.',
    checkpoints: [
      cp('Canyon switchback', 'vinewood_hills', 400, -2900), cp('Ridge House gates', 'vinewood_hills', 520, -3250),
      cp('Observatory overlook', 'monte_corona_range', -800, -4250, 40),
    ],
    basePayout: 4_800, xp: 600, timeLimitS: 900, parS: 300, requires: [], minLevel: 1, cooldownS: 120,
  }),
  mission({
    id: 'mission:trust_recon', name: 'Pacific Trust: Recon', kind: 'heist_prep',
    summary: 'Case Pacific Trust Bank, time the train at Santos Union Station and check the getaway boat at the marina.',
    checkpoints: [
      cp('Pacific Trust Bank', 'downtown', -180, 260), cp('Santos Union Station', 'eastwood_uptown', 1715, -150, 40),
      cp('Marina Yacht Club slip', 'marina_district', 4870, 3400, 40),
    ],
    basePayout: 2_000, xp: 800, timeLimitS: 1200, parS: 420, requires: [], minLevel: 3, cooldownS: 300,
  }),
  mission({
    id: 'mission:trust_job', name: 'The Pacific Trust Job', kind: 'heist',
    summary: 'Hit the vault, ride the 6:40 freight out of Union Station and reach the boat before the harbor patrol closes the marina.',
    checkpoints: [
      cp('Pacific Trust vault', 'downtown', -180, 260, 25), cp('Santos Union Station platform 2', 'eastwood_uptown', 1715, -150, 40),
      cp('Marina Yacht Club slip', 'marina_district', 4870, 3400, 40),
    ],
    basePayout: 125_000, xp: 4_000, timeLimitS: 1800, parS: 600, requires: ['mission:trust_recon'], minLevel: 5, cooldownS: 3600,
    perStopS: 30,
  }),
];
