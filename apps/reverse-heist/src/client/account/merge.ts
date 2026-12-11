// Merging two saves of the same operator, and the small comparisons the sync
// engine needs. Everything here is pure (no storage, no network, no DOM).
//
// The merge never loses progress and never counts a night twice:
//  - counts, XP, bests, career totals, commendations, unlocks: the larger of
//    the two, or the union. Two devices that each played some nights since
//    they last met cannot be added together (there is no common ancestor
//    to subtract), so totals take the higher figure rather than a sum.
//  - settings and the online seat stay as this device has them.
// Both inputs go through the game's own sanitiser first, so only known fields
// survive: the result is built field by field and never by copying keys, which
// keeps `__proto__` and friends out.

import type { OperatorProfile } from "../../sim/crew/memory";
import { MISSIONS } from "../../sim/missions";
import type { UnlockId } from "../../sim/types";
import { COMMENDATION_IDS, RATINGS, emptyCareer, type Career, type PlayMode } from "../lib/commendations";
import { DEFAULT_SETTINGS, sanitizeSave, type MissionRecord, type SaveData, type Settings } from "../lib/store";

const max = Math.max;

/** Smaller of two numbers that may be null (null = no value). */
function minOf(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

/** Index in S..D order: lower is better; unknown sorts last. */
const ratingIndex = (r: string | null) => (r === null ? 99 : RATINGS.indexOf(r as (typeof RATINGS)[number]) === -1 ? 99 : RATINGS.indexOf(r as (typeof RATINGS)[number]));

/** When this save last recorded a night (ms), 0 if it never has. */
export function lastPlayed(s: SaveData): number {
  return s.history.reduce((m, h) => max(m, h.at), 0);
}

function mergeCareer(a: Career, b: Career, newer: Career): Career {
  const out = emptyCareer();
  for (const m of Object.keys(out.byMode) as PlayMode[]) out.byMode[m] = { played: max(a.byMode[m].played, b.byMode[m].played), won: max(a.byMode[m].won, b.byMode[m].won) };
  out.crew = {
    jobs: max(a.crew.jobs, b.crew.jobs),
    wins: max(a.crew.wins, b.crew.wins),
    bagsOut: max(a.crew.bagsOut, b.crew.bagsOut),
    ghosts: max(a.crew.ghosts, b.crew.ghosts),
    seconds: max(a.crew.seconds, b.crew.seconds),
  };
  out.tagged = max(a.tagged, b.tagged);
  out.escaped = max(a.escaped, b.escaped);
  out.bagsRecovered = max(a.bagsRecovered, b.bagsRecovered);
  out.seconds = max(a.seconds, b.seconds);
  out.falseIds = max(a.falseIds, b.falseIds);
  out.alarms = max(a.alarms, b.alarms);
  out.doorsLocked = max(a.doorsLocked, b.doorsLocked);
  out.policeCalls = max(a.policeCalls, b.policeCalls);
  out.verifiedCalls = max(a.verifiedCalls, b.verifiedCalls);
  // the winning streak is a "now" figure: it belongs to whichever side played last
  out.streak = newer.streak;
  out.bestStreak = max(a.bestStreak, b.bestStreak, out.streak);
  for (const g of RATINGS) out.ratings[g] = max(a.ratings[g], b.ratings[g]);
  return out;
}

function mergeMission(a: MissionRecord | undefined, b: MissionRecord | undefined): MissionRecord | undefined {
  if (!a || !b) return a ?? b;
  return {
    completed: a.completed || b.completed,
    bestRating: ratingIndex(a.bestRating) <= ratingIndex(b.bestRating) ? a.bestRating : b.bestRating,
    bestScore: max(a.bestScore, b.bestScore),
    attempts: max(a.attempts, b.attempts),
    wins: max(a.wins, b.wins),
  };
}

/** The settings this device keeps: its own, unless it never changed them (then the other's, so a fresh device picks up the player's setup). */
export function keepSettings(mine: Settings, theirs: Settings): Settings {
  return JSON.stringify(mine) === JSON.stringify(DEFAULT_SETTINGS) ? { ...theirs } : { ...mine };
}

function newerMemory(a: SaveData, b: SaveData): OperatorProfile {
  // the crew's notes on the operator are one running profile, not a total: keep the more trained one
  if (a.memory.nights !== b.memory.nights) return a.memory.nights > b.memory.nights ? a.memory : b.memory;
  return a.memory.samples >= b.memory.samples ? a.memory : b.memory;
}

/**
 * `local` is this device's save, `cloud` the one from the account. Returns a
 * new save (neither input is changed) that has the best of each.
 */
export function mergeSaves(localRaw: unknown, cloudRaw: unknown): SaveData {
  const local = sanitizeSave(localRaw);
  const cloud = sanitizeSave(cloudRaw);
  const out = sanitizeSave(null);
  const localNewer = lastPlayed(local) >= lastPlayed(cloud);
  const [newer, older] = localNewer ? [local, cloud] : [cloud, local];

  const defaultName = out.profile.name;
  out.profile = {
    name: local.profile.name !== defaultName ? local.profile.name : cloud.profile.name,
    xp: max(local.profile.xp, cloud.profile.xp),
    created: Math.min(local.profile.created, cloud.profile.created),
    matches: max(local.profile.matches, cloud.profile.matches),
    wins: max(local.profile.wins, cloud.profile.wins),
    detained: max(local.profile.detained, cloud.profile.detained),
    lootLost: max(local.profile.lootLost, cloud.profile.lootLost),
    fastestDetection: minOf(local.profile.fastestDetection, cloud.profile.fastestDetection),
  };
  out.settings = keepSettings(local.settings, cloud.settings);
  out.multiplayer = { ...local.multiplayer };

  // missions are looked up by the game's own list, never by iterating foreign keys
  for (const m of MISSIONS) {
    const rec = mergeMission(local.campaign[m.id], cloud.campaign[m.id]);
    if (rec) out.campaign[m.id] = rec;
  }

  const unlocks = new Set<UnlockId>([...local.unlocks, ...cloud.unlocks]);
  for (const m of MISSIONS) if (m.unlock && out.campaign[m.id]?.completed) unlocks.add(m.unlock);
  out.unlocks = [...unlocks];

  out.memory = newerMemory(local, cloud);

  // Endless: the best is a record; a run in progress belongs to whichever side has one (the further along if both do)
  const runs = [local.endless, cloud.endless].filter((e) => e.active);
  const run = runs.length ? runs.reduce((p, c) => (c.night > p.night ? c : p)) : newer.endless;
  out.endless = { best: max(local.endless.best, cloud.endless.best), runSeed: run.runSeed, night: run.night, active: run.active };

  // history: both sides' nights, once each, oldest first, last thirty
  const seen = new Set<string>();
  out.history = [...local.history, ...cloud.history]
    .sort((x, y) => x.at - y.at)
    .filter((h) => {
      const key = `${h.at}|${h.title}|${h.rating}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(-30);

  out.career = mergeCareer(local.career, cloud.career, newer.career);

  // commendations: everything either side earned, with the earlier date
  for (const src of [older.commendations, newer.commendations])
    for (const id of Object.keys(src)) {
      if (!COMMENDATION_IDS.has(id)) continue;
      const at = src[id];
      out.commendations[id] = id in out.commendations ? Math.min(out.commendations[id], at) : at;
    }

  return sanitizeSave(out);
}

// ------------------------------------------------------------------ comparisons

/** What goes to the cloud: the whole save except this device's online seat (a rejoin token). */
export function cloudPayload(s: SaveData): SaveData {
  return { ...s, multiplayer: { name: s.multiplayer.name, lastRoom: null, token: null } };
}

/** A stable string for "is this the same progress?": ignores settings, the online seat and when the save file was created. */
export function progressKey(raw: unknown): string {
  const s = sanitizeSave(raw);
  return JSON.stringify({
    p: { ...s.profile, created: 0 },
    c: MISSIONS.map((m) => s.campaign[m.id] ?? null),
    u: [...s.unlocks].sort(),
    m: s.memory.nights,
    e: s.endless,
    h: s.history,
    r: s.career,
    k: Object.keys(s.commendations).sort(),
  });
}

/** What the "did anything change since the last sync" check compares: exactly what would be uploaded. */
export function syncKey(s: SaveData): string {
  return JSON.stringify(cloudPayload(s));
}

/** A cheap 53-bit string hash (cyrb53), for comparing payloads without keeping them. */
export function hashString(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ":" + str.length.toString(36);
}

/** True if the save records anything beyond a brand-new profile (a name alone does not count). */
export function hasProgress(raw: unknown): boolean {
  const s = sanitizeSave(raw);
  return s.profile.xp > 0 || s.profile.matches > 0 || Object.keys(s.campaign).length > 0 || s.endless.best > 0 || Object.keys(s.commendations).length > 0 || s.career.byMode.campaign.played > 0;
}

export interface SaveSummary {
  xp: number;
  nightsCleared: number;
  nightsTotal: number;
  endlessBest: number;
  commendations: number;
  matches: number;
  lastPlayed: number;
}

export function summarize(raw: unknown): SaveSummary {
  const s = sanitizeSave(raw);
  return {
    xp: s.profile.xp,
    nightsCleared: MISSIONS.filter((m) => s.campaign[m.id]?.completed).length,
    nightsTotal: MISSIONS.length,
    endlessBest: s.endless.best,
    commendations: Object.keys(s.commendations).length,
    matches: s.profile.matches,
    lastPlayed: lastPlayed(s),
  };
}

// ------------------------------------------------------------------ leaderboard bests

export interface BoardEntry {
  board: string;
  value: number;
}

/** The scores this save would put on the boards: cleared nights' best scores, the Endless record, career XP. */
export function boardEntries(raw: unknown): BoardEntry[] {
  const s = sanitizeSave(raw);
  const out: BoardEntry[] = [];
  for (const m of MISSIONS) {
    const rec = s.campaign[m.id];
    if (rec?.completed && rec.bestScore > 0) out.push({ board: `mission.${m.id}`, value: Math.round(rec.bestScore) });
  }
  if (s.endless.best > 0) out.push({ board: "endless", value: Math.floor(s.endless.best) });
  if (s.profile.xp > 0) out.push({ board: "xp", value: Math.floor(s.profile.xp) });
  return out;
}
