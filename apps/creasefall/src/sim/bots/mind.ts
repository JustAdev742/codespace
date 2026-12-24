import { SKILLS, TEMPERS } from '../../config/balance.ts';
import type { Difficulty, Temper } from '../../config/balance.ts';
import { lerp } from '../../core/math.ts';
import { Rng } from '../../core/rng.ts';
import type { Point } from './nav.ts';

/** Somebody a bot knows about, and only as well as it has seen or heard them. */
export interface Contact {
  id: number;
  /** Where they were last, by sight or by ear, and how fast they went. */
  x: number; y: number; z: number;
  vx: number; vz: number;
  /** Seen this moment, and since which tick without a break. */
  visible: boolean;
  since: number;
  /** Tick of the last glimpse and of the last sound. */
  seen: number;
  heard: number;
  /** 0-1. Somebody at the edge of the view takes a moment to be noticed. */
  notice: number;
  /** Whether it means to take this one on, and until when it stands by that. */
  engage: boolean;
  settled: number;
}

/** What somebody does who has lost their head. */
export type Panic = 'rush' | 'spray' | 'box' | 'run' | 'freeze';

export type Goal =
  | { kind: 'none' }
  | { kind: 'loot'; item: number; envelope: number; x: number; y: number; z: number }
  | { kind: 'go'; why: 'roam' | 'dry' | 'noise' | 'spoils' | 'away' | 'heat'; x: number; z: number; y?: number }
  /** Somewhere high or safe to look round from. `fort` folds walls around it first. */
  | { kind: 'watch'; x: number; z: number; fort: boolean; since: number }
  | { kind: 'fight' }
  | { kind: 'mend' };

export interface Skill { reaction: number; error: number; turn: number; judgement: number }

export interface Mind {
  temper: Temper;
  skill: Skill;
  rng: Rng;
  contacts: Contact[];
  /** Strangers half noticed: how sure it is, from 0 to 1, that somebody is there. */
  glimpses: Map<number, number>;
  target: number;
  goal: Goal;
  /** Tick from which the goal may be dropped for a better one. */
  until: number;
  path: Point[];
  local: Point[];
  pathTick: number;
  /** Height of the floor the way leads to, or -99 for the ground. */
  pathY: number;
  /** Tick until which it works on a folded piece in its way, and when it last cut one. */
  breach: number;
  wall: number;
  /** Which side of that wall it started from. */
  wallSide: number;
  cutTick: number;
  localTick: number;
  /** Where it means to land, and when it leaves the lamp. */
  drop: Point;
  leaveAt: number;
  /** Aim error now and where it is drifting to, in radians. */
  err: { yaw: number; pitch: number; toYaw: number; toPitch: number; next: number };
  /** Seconds the same target has been tracked. */
  track: number;
  burst: number;
  pause: number;
  side: number;
  /** A number of its own, so that two bots at one corner do not do the same thing. */
  id2: number;
  sideNext: number;
  hop: number;
  /** For noticing that it is getting nowhere. */
  last: { x: number; z: number; tick: number };
  stuck: number;
  /** Loot it gave up on, until a tick. */
  skip: Map<number, number>;
  noiseTick: number;
  /** Will not break off, mend or fold again before these ticks. */
  fleeUntil: number;
  /** When it last set off to get away. */
  fled: number;
  /** Which corner it means to come round, when flanking. */
  flank: { x: number; z: number; until: number } | null;
  cover: Point | null;
  coverTick: number;
  thought: number;
  /** Where to look when there is nothing to look at. */
  gaze: number;
  gazeNext: number;
  foldAt: number;
  /** 1 calm to 0 broken, the strength it was last measured at, and the tick from which it can break again. */
  nerve: number;
  strength: number;
  steadyUntil: number;
  panic: { kind: Panic; until: number; yaw: number } | null;
  /** Ticks until which it folds its way up, folds walls all round, or burns somebody out. */
  rampUntil: number;
  rampNext: number;
  spinUntil: number;
  shieldUntil: number;
  burnUntil: number;
  /** Where the ribbon is to go. */
  hook: { yaw: number; pitch: number; until: number } | null;
  hookNext: number;
  /** The last gunfire it heard. */
  loud: { x: number; z: number; tick: number } | null;
  /** Places it has been to, by number, so that it does not search the same room twice. */
  been: Set<number>;
  /** Where it would stay dry through the coming phase. */
  refuge: { x: number; z: number; phase: number; tick: number } | null;
  /** Tick it came down. */
  landed: number;
  spot: number;
}

export function makeMind(seed: number, temper: Temper, difficulty: Difficulty, drop: Point, leaveAt: number): Mind {
  const rng = new Rng(seed), s = SKILLS[difficulty], luck = rng.next();
  return {
    temper, rng, drop, leaveAt,
    skill: { reaction: lerp(s.reaction[0], s.reaction[1], luck), error: lerp(s.errorDeg[0], s.errorDeg[1], (luck + rng.next()) / 2), turn: s.turn * rng.range(0.85, 1.15), judgement: Math.min(1, s.judgement * rng.range(0.8, 1.2)) },
    contacts: [], glimpses: new Map(), target: -1, goal: { kind: 'none' }, until: 0, path: [], local: [], pathTick: -999, pathY: -99, breach: -999, wall: -1, wallSide: 0, cutTick: -999, localTick: -999,
    err: { yaw: 0, pitch: 0, toYaw: 0, toPitch: 0, next: 0 }, track: 0, burst: 0, pause: 0, side: rng.next() < 0.5 ? 1 : -1, id2: rng.signed(), sideNext: 0, hop: 0,
    last: { x: 0, z: 0, tick: 0 }, stuck: 0, skip: new Map(), noiseTick: 0, fleeUntil: 0, fled: -999, flank: null, cover: null, coverTick: -999, thought: 0, gaze: 0, gazeNext: 0, foldAt: 0,
    nerve: 1, strength: 100, steadyUntil: 0, panic: null, rampUntil: 0, rampNext: 0, spinUntil: 0, shieldUntil: 0, burnUntil: 0, hook: null, hookNext: 0, loud: null, been: new Set(), refuge: null, spot: -1, landed: -1,
  };
}

/** Temperaments for a field of bots, in their proper shares and shuffled. */
export function castTempers(rng: Rng, n: number): Temper[] {
  const kinds = Object.keys(TEMPERS) as Temper[], out: Temper[] = [];
  for (const k of kinds) for (let i = 0; i < Math.round(TEMPERS[k].share * n); i++) out.push(k);
  while (out.length < n) out.push(kinds[rng.int(kinds.length)]!);
  out.length = n;
  for (let i = n - 1; i > 0; i--) { const j = rng.int(i + 1); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}
