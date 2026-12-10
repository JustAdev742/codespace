// Local persistence: operator profile, settings, campaign progress, unlocks,
// the crew's memory of this operator and Endless Night records. Everything is
// versioned and validated on load so a corrupted save can never break the game.
// Career totals and commendations were added later: a save from before them
// loads with totals rebuilt from what it did record.

import { emptyProfile, sanitizeProfile, decayProfile, type OperatorProfile } from "../../sim/crew/memory";
import { MISSIONS } from "../../sim/missions";
import type { Difficulty, UnlockId } from "../../sim/types";
import type { MatchResult, Rating } from "../../sim/scoring";
import {
  COMMENDATION_IDS,
  RATINGS,
  emptyCareer,
  foldCrewJob,
  foldOperatorNight,
  newlyEarned,
  type Career,
  type PlayMode,
  type Side,
} from "./commendations";

const KEY = "reverse-heist/save/v1";

export interface Settings {
  master: number;
  sfx: number;
  ambience: number;
  /** the adaptive score */
  music: number;
  muted: boolean;
  crt: boolean;
  reducedMotion: boolean;
  feedFps: number;
  difficulty: Difficulty;
  hints: boolean;
  /** CCTV wall share of the workstation width (0.35..0.75) */
  wallSplit: number;
  /** control deck height share (0.2..0.5) */
  deckSplit: number;
  grid: 4 | 6 | 9;
  /** the GPU picture pass over the CCTV feeds (bloom, lens, grain); off falls back to the plain canvas */
  postfx: boolean;
}

export interface MissionRecord {
  completed: boolean;
  bestRating: string | null;
  bestScore: number;
  attempts: number;
  wins: number;
}

export interface SaveData {
  version: 1;
  profile: {
    name: string;
    xp: number;
    created: number;
    matches: number;
    wins: number;
    detained: number;
    lootLost: number;
    fastestDetection: number | null;
  };
  settings: Settings;
  campaign: Record<string, MissionRecord>;
  unlocks: UnlockId[];
  memory: OperatorProfile;
  endless: { best: number; runSeed: number; night: number; active: boolean };
  multiplayer: { name: string; lastRoom: string | null; token: string | null };
  history: { at: number; title: string; won: boolean; rating: string; xp: number }[];
  /** totals across every finished night */
  career: Career;
  /** commendation id → when it was earned (ms) */
  commendations: Record<string, number>;
}

export const DEFAULT_SETTINGS: Settings = {
  master: 0.8,
  sfx: 0.8,
  ambience: 0.5,
  music: 0.5,
  muted: false,
  crt: true,
  postfx: true,
  reducedMotion: false,
  feedFps: 15,
  difficulty: "operator",
  hints: true,
  wallSplit: 0.58,
  deckSplit: 0.32,
  grid: 6,
};

function fresh(): SaveData {
  return {
    version: 1,
    profile: { name: "Night Operator", xp: 0, created: Date.now(), matches: 0, wins: 0, detained: 0, lootLost: 0, fastestDetection: null },
    settings: { ...DEFAULT_SETTINGS },
    campaign: {},
    unlocks: ["nightvision"],
    memory: emptyProfile(),
    endless: { best: 0, runSeed: 0, night: 0, active: false },
    multiplayer: { name: "", lastRoom: null, token: null },
    history: [],
    career: emptyCareer(),
    commendations: {},
  };
}

const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const str = (v: unknown, d: string, max = 40) => (typeof v === "string" ? v.slice(0, max) : d);

const DIFFS: Difficulty[] = ["recruit", "operator", "veteran", "elite"];
const UNLOCK_IDS: UnlockId[] = ["nightvision", "thermal", "robot3", "jammer", "analytics", "lockcap", "liaison", "override"];

export function sanitizeSave(raw: unknown): SaveData {
  const d = fresh();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, any>;
  const p = r.profile ?? {};
  d.profile = {
    name: str(p.name, d.profile.name, 24) || d.profile.name,
    xp: num(p.xp, 0, 0),
    created: num(p.created, Date.now()),
    matches: num(p.matches, 0, 0),
    wins: num(p.wins, 0, 0),
    detained: num(p.detained, 0, 0),
    lootLost: num(p.lootLost, 0, 0),
    fastestDetection: p.fastestDetection === null ? null : num(p.fastestDetection, NaN, 0) || null,
  };
  const s = r.settings ?? {};
  d.settings = {
    master: num(s.master, DEFAULT_SETTINGS.master, 0, 1),
    sfx: num(s.sfx, DEFAULT_SETTINGS.sfx, 0, 1),
    ambience: num(s.ambience, DEFAULT_SETTINGS.ambience, 0, 1),
    music: num(s.music, DEFAULT_SETTINGS.music, 0, 1),
    muted: bool(s.muted, false),
    crt: bool(s.crt, true),
    postfx: bool(s.postfx, true),
    reducedMotion: bool(s.reducedMotion, false),
    feedFps: num(s.feedFps, 15, 5, 30),
    difficulty: DIFFS.includes(s.difficulty) ? s.difficulty : "operator",
    hints: bool(s.hints, true),
    wallSplit: num(s.wallSplit, DEFAULT_SETTINGS.wallSplit, 0.35, 0.75),
    deckSplit: num(s.deckSplit, DEFAULT_SETTINGS.deckSplit, 0.2, 0.5),
    grid: [4, 6, 9].includes(s.grid) ? s.grid : 6,
  };
  const c = r.campaign ?? {};
  for (const m of MISSIONS) {
    const rec = c[m.id];
    if (!rec || typeof rec !== "object") continue;
    d.campaign[m.id] = {
      completed: bool(rec.completed, false),
      bestRating: typeof rec.bestRating === "string" ? rec.bestRating.slice(0, 1) : null,
      bestScore: num(rec.bestScore, 0, 0, 100),
      attempts: num(rec.attempts, 0, 0),
      wins: num(rec.wins, 0, 0),
    };
  }
  if (Array.isArray(r.unlocks)) d.unlocks = [...new Set(["nightvision" as UnlockId, ...r.unlocks.filter((u: unknown) => UNLOCK_IDS.includes(u as UnlockId))])];
  d.memory = sanitizeProfile(r.memory);
  const e = r.endless ?? {};
  d.endless = { best: num(e.best, 0, 0), runSeed: num(e.runSeed, 0, 0), night: num(e.night, 0, 0), active: bool(e.active, false) };
  const mp = r.multiplayer ?? {};
  d.multiplayer = {
    name: str(mp.name, "", 18),
    lastRoom: typeof mp.lastRoom === "string" ? mp.lastRoom.slice(0, 8) : null,
    token: typeof mp.token === "string" ? mp.token.slice(0, 64) : null,
  };
  if (Array.isArray(r.history))
    d.history = r.history
      .slice(-30)
      .filter((h: any) => h && typeof h === "object")
      .map((h: any) => ({ at: num(h.at, 0), title: str(h.title, "", 40), won: bool(h.won, false), rating: str(h.rating, "D", 1), xp: num(h.xp, 0, 0) }));
  d.career = r.career && typeof r.career === "object" ? sanitizeCareer(r.career) : careerFromLegacy(d);
  if (r.commendations && typeof r.commendations === "object")
    for (const [id, at] of Object.entries(r.commendations as Record<string, unknown>))
      if (COMMENDATION_IDS.has(id) && typeof at === "number" && Number.isFinite(at)) d.commendations[id] = at;
  return d;
}

const count = (v: unknown) => Math.floor(num(v, 0, 0, 1e9));

function sanitizeCareer(raw: Record<string, any>): Career {
  const c = emptyCareer();
  for (const m of Object.keys(c.byMode) as PlayMode[]) {
    const played = count(raw.byMode?.[m]?.played);
    c.byMode[m] = { played, won: Math.min(played, count(raw.byMode?.[m]?.won)) };
  }
  const k = raw.crew ?? {};
  const jobs = count(k.jobs);
  const wins = Math.min(jobs, count(k.wins));
  c.crew = { jobs, wins, bagsOut: count(k.bagsOut), ghosts: Math.min(wins, count(k.ghosts)), seconds: count(k.seconds) };
  c.tagged = count(raw.tagged);
  c.escaped = count(raw.escaped);
  c.bagsRecovered = count(raw.bagsRecovered);
  c.seconds = count(raw.seconds);
  c.falseIds = count(raw.falseIds);
  c.alarms = count(raw.alarms);
  c.doorsLocked = count(raw.doorsLocked);
  c.policeCalls = count(raw.policeCalls);
  c.verifiedCalls = Math.min(c.policeCalls, count(raw.verifiedCalls));
  c.streak = count(raw.streak);
  c.bestStreak = Math.max(c.streak, count(raw.bestStreak));
  for (const g of RATINGS) c.ratings[g] = count(raw.ratings?.[g]);
  return c;
}

/**
 * Career totals for a save written before they existed, from what it did
 * keep: campaign attempts and wins, and the last thirty nights' results.
 * Totals it never recorded (time at the desk, alarms, tags) start at zero.
 */
function careerFromLegacy(d: SaveData): Career {
  const c = emptyCareer();
  for (const rec of Object.values(d.campaign)) {
    c.byMode.campaign.played += rec.attempts;
    c.byMode.campaign.won += Math.min(rec.attempts, rec.wins);
  }
  let run = 0;
  for (const h of d.history) {
    if (RATINGS.includes(h.rating as Rating)) c.ratings[h.rating as Rating] += 1;
    run = h.won ? run + 1 : 0;
    c.bestStreak = Math.max(c.bestStreak, run);
  }
  c.streak = run;
  return c;
}

let cache: SaveData | null = null;
const listeners = new Set<() => void>();

export function load(): SaveData {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = sanitizeSave(raw ? JSON.parse(raw) : null);
  } catch {
    cache = fresh();
  }
  // a save from before commendations gets the ones its record already earns
  const due = newlyEarned({ save: cache, now: Date.now() }, cache.commendations);
  if (due.length) {
    for (const id of due) cache.commendations[id] = Date.now();
    try {
      localStorage.setItem(KEY, JSON.stringify(cache));
    } catch {
      /* kept in memory */
    }
  }
  return cache;
}

export function save(next: SaveData) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or unavailable: the game keeps running from memory */
  }
  listeners.forEach((l) => l());
}

export function update(fn: (d: SaveData) => void) {
  const d = structuredClone(load());
  fn(d);
  save(d);
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function resetSave() {
  save(fresh());
}

// ------------------------------------------------------------ progression
export const LEVELS = [0, 300, 800, 1500, 2500, 3800, 5400, 7400, 10000, 13500];
export const RANKS = [
  "Trainee",
  "Night Guard",
  "Desk Operator",
  "Senior Operator",
  "Shift Lead",
  "Control Supervisor",
  "Security Specialist",
  "Site Commander",
  "Vault Warden",
  "Legend of Exchange St.",
];

export function levelOf(xp: number): { level: number; rank: string; into: number; next: number | null } {
  let level = 0;
  for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i]) level = i;
  const next = LEVELS[level + 1] ?? null;
  return { level: level + 1, rank: RANKS[level], into: xp - LEVELS[level], next: next === null ? null : next - LEVELS[level] };
}

export function missionUnlocked(d: SaveData, index: number): boolean {
  if (index === 0) return true;
  const prev = MISSIONS[index - 1];
  return !!d.campaign[prev.id]?.completed;
}

const RATING_ORDER = ["S", "A", "B", "C", "D"];

/** What a recorded night earned, for the debrief to show. */
export interface Award {
  side: Side;
  xpBefore: number;
  xpAfter: number;
  /** commendations earned by this night, in list order */
  commendations: string[];
}

// keyed by the result object itself, so the debrief finds what its night earned without the caller passing it along
const awards = new WeakMap<MatchResult, Award>();

/** What recording this result earned, if it has been recorded in this session. */
export function awardFor(r: MatchResult): Award | undefined {
  return awards.get(r);
}

/** Grant whatever this night and the record now earn (mutates `d`). */
function grant(d: SaveData, r: MatchResult, side: Side, mode: PlayMode): string[] {
  const now = Date.now();
  const earned = newlyEarned({ save: d, night: { side, mode, result: r }, now }, d.commendations);
  for (const id of earned) d.commendations[id] = now;
  return earned;
}

/**
 * Fold a job played as the crew (practice or online) into the save. It earns
 * no XP, which is the operator's score, but counts towards the crew's totals
 * and commendations. Recording the same result twice does nothing.
 */
export function recordCrewResult(r: MatchResult): Award {
  const had = awards.get(r);
  if (had) return had;
  const xp = load().profile.xp;
  let earned: string[] = [];
  update((d) => {
    foldCrewJob(d.career, r);
    earned = grant(d, r, "crew", "multiplayer");
  });
  const award: Award = { side: "crew", xpBefore: xp, xpAfter: xp, commendations: earned };
  awards.set(r, award);
  return award;
}

/** Fold a finished match into the save. Returns newly granted unlocks. */
export function recordResult(
  r: MatchResult,
  ctx: { mode: "campaign" | "endless" | "multiplayer"; missionId?: string; memory?: OperatorProfile; endlessNight?: number },
): UnlockId[] {
  const granted: UnlockId[] = [];
  const xpBefore = load().profile.xp;
  let earned: string[] = [];
  update((d) => {
    d.profile.xp += r.xp;
    d.profile.matches += 1;
    if (r.won) d.profile.wins += 1;
    d.profile.detained += r.apprehended;
    d.profile.lootLost += r.crewOps.lootExtracted;
    if (r.detection.unseenSeconds !== null)
      d.profile.fastestDetection =
        d.profile.fastestDetection === null ? r.detection.unseenSeconds : Math.min(d.profile.fastestDetection, r.detection.unseenSeconds);
    d.history.push({ at: Date.now(), title: r.title, won: r.won, rating: r.rating, xp: r.xp });
    d.history = d.history.slice(-30);
    if (ctx.memory) d.memory = sanitizeProfile(decayProfile(ctx.memory, 0.9));
    if (ctx.mode === "campaign" && ctx.missionId) {
      const m = MISSIONS.find((x) => x.id === ctx.missionId);
      const rec = d.campaign[ctx.missionId] ?? { completed: false, bestRating: null, bestScore: 0, attempts: 0, wins: 0 };
      rec.attempts += 1;
      if (r.won) {
        rec.wins += 1;
        rec.completed = true;
        if (m?.unlock && !d.unlocks.includes(m.unlock)) {
          d.unlocks.push(m.unlock);
          granted.push(m.unlock);
        }
      }
      if (r.score > rec.bestScore) rec.bestScore = r.score;
      if (r.won && (rec.bestRating === null || RATING_ORDER.indexOf(r.rating) < RATING_ORDER.indexOf(rec.bestRating))) rec.bestRating = r.rating;
      d.campaign[ctx.missionId] = rec;
    }
    if (ctx.mode === "endless" && ctx.endlessNight !== undefined) {
      if (r.won) {
        d.endless.night = ctx.endlessNight + 1;
        d.endless.best = Math.max(d.endless.best, ctx.endlessNight);
      } else {
        d.endless.active = false;
        d.endless.best = Math.max(d.endless.best, ctx.endlessNight - 1);
      }
    }
    foldOperatorNight(d.career, r, ctx.mode);
    earned = grant(d, r, "operator", ctx.mode);
  });
  awards.set(r, { side: "operator", xpBefore, xpAfter: xpBefore + r.xp, commendations: earned });
  return granted;
}
