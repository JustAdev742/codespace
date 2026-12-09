// Commendations (achievements) and career totals. Everything here is pure:
// a commendation is decided from the debrief of one night (MatchResult), the
// mode it was played in and the saved record, nothing else, so each one can
// really be earned and each rule can be tested.

import { DIFFICULTY_TABLE } from "../../sim/config";
import { MISSIONS } from "../../sim/missions";
import type { MatchResult, Rating } from "../../sim/scoring";

export type PlayMode = "campaign" | "endless" | "multiplayer";
export type Side = "operator" | "crew";

/** Running totals across every finished night. */
export interface Career {
  byMode: Record<PlayMode, { played: number; won: number }>;
  /** jobs played from the crew's side (practice or online) */
  crew: { jobs: number; wins: number; bagsOut: number; ghosts: number; seconds: number };
  /** intruders identified on camera */
  tagged: number;
  /** intruders who got out of the building */
  escaped: number;
  /** bags the crew picked up but never got out with */
  bagsRecovered: number;
  /** seconds at the desk */
  seconds: number;
  falseIds: number;
  alarms: number;
  doorsLocked: number;
  policeCalls: number;
  verifiedCalls: number;
  /** nights won in a row at the desk, now and at best */
  streak: number;
  bestStreak: number;
  ratings: Record<Rating, number>;
}

export const RATINGS: Rating[] = ["S", "A", "B", "C", "D"];

export function emptyCareer(): Career {
  return {
    byMode: { campaign: { played: 0, won: 0 }, endless: { played: 0, won: 0 }, multiplayer: { played: 0, won: 0 } },
    crew: { jobs: 0, wins: 0, bagsOut: 0, ghosts: 0, seconds: 0 },
    tagged: 0,
    escaped: 0,
    bagsRecovered: 0,
    seconds: 0,
    falseIds: 0,
    alarms: 0,
    doorsLocked: 0,
    policeCalls: 0,
    verifiedCalls: 0,
    streak: 0,
    bestStreak: 0,
    ratings: { S: 0, A: 0, B: 0, C: 0, D: 0 },
  };
}

/** Fold a night at the desk into the career totals (mutates `c`). */
export function foldOperatorNight(c: Career, r: MatchResult, mode: PlayMode) {
  c.byMode[mode].played += 1;
  if (r.won) c.byMode[mode].won += 1;
  c.tagged += r.crew.filter((m) => m.tagged).length;
  c.escaped += r.escaped;
  c.bagsRecovered += Math.max(0, r.crewOps.lootTaken - r.crewOps.lootExtracted);
  c.seconds += Math.max(0, r.duration);
  c.falseIds += r.detection.falseIds;
  c.alarms += r.security.alarms;
  c.doorsLocked += r.security.doorsLocked;
  if (r.security.policeCalledAt !== null) {
    c.policeCalls += 1;
    if (r.security.policeVerified) c.verifiedCalls += 1;
  }
  c.streak = r.won ? c.streak + 1 : 0;
  c.bestStreak = Math.max(c.bestStreak, c.streak);
  if (RATINGS.includes(r.rating)) c.ratings[r.rating] += 1;
}

/** Fold a job played as the crew into the career totals (mutates `c`). */
export function foldCrewJob(c: Career, r: MatchResult) {
  c.crew.jobs += 1;
  c.crew.seconds += Math.max(0, r.duration);
  c.crew.bagsOut += r.crewOps.lootExtracted;
  if (!r.won) {
    c.crew.wins += 1;
    if (r.crew.every((m) => !m.tagged)) c.crew.ghosts += 1;
  }
}

/** The parts of the save a commendation may look at. */
export interface RecordView {
  profile: { matches: number; wins: number; detained: number };
  campaign: Record<string, { completed: boolean; bestRating: string | null }>;
  endless: { best: number };
  career: Career;
}

export interface EvalContext {
  /** the save with this night already folded in */
  save: RecordView;
  /** the night just finished; absent when only the career is being checked (an old save being brought up to date) */
  night?: { side: Side; mode: PlayMode; result: MatchResult };
  /** wall-clock time the night ended, ms */
  now: number;
}

export type CommendationGroup = "desk" | "career" | "crew" | "online";

export interface Commendation {
  id: string;
  name: string;
  /** what it takes, in one line */
  text: string;
  group: CommendationGroup;
  /** shown as "Classified" until earned */
  hidden?: boolean;
  earned(c: EvalContext): boolean;
  /** for commendations that build up over a career */
  progress?(s: RecordView): { have: number; need: number };
}

/** The different building systems the operator used, from the replay's operator marks. */
export function systemsUsed(r: MatchResult): number {
  if (!r.replay) return 0;
  return new Set(r.replay.marks.filter((m) => m.kind === "op").map((m) => m.text)).size;
}

const RATING_RANK: Record<string, number> = { S: 0, A: 1, B: 2, C: 3, D: 4 };

function nightsRated(s: RecordView, atLeast: Rating): number {
  return MISSIONS.filter((m) => {
    const best = s.campaign[m.id]?.bestRating;
    return best !== null && best !== undefined && best in RATING_RANK && RATING_RANK[best] <= RATING_RANK[atLeast];
  }).length;
}

const nightsDone = (s: RecordView) => MISSIONS.filter((m) => s.campaign[m.id]?.completed).length;

/** A rule about a night at the desk. */
const desk = (fn: (r: MatchResult, mode: PlayMode, c: EvalContext) => boolean) => (c: EvalContext) =>
  !!c.night && c.night.side === "operator" && fn(c.night.result, c.night.mode, c);
/** A rule about a job played as the crew. A crew job is won when security did not win. */
const job = (fn: (r: MatchResult, c: EvalContext) => boolean) => (c: EvalContext) => !!c.night && c.night.side === "crew" && fn(c.night.result, c);
/** A rule about the record as a whole. */
const total = (have: (s: RecordView) => number, need: number) => ({
  earned: (c: EvalContext) => have(c.save) >= need,
  progress: (s: RecordView) => ({ have: Math.min(need, have(s)), need }),
});

export const COMMENDATIONS: Commendation[] = [
  // ---------------------------------------------------------------- one night at the desk
  { id: "first-shift", group: "desk", name: "First Shift", text: "Finish a night at the desk.", earned: desk(() => true) },
  {
    id: "nothing-touched",
    group: "desk",
    name: "Nothing Touched",
    text: "Win a night where the crew never lays a hand on the target.",
    earned: desk((r) => r.won && r.crewOps.lootTaken === 0),
  },
  {
    id: "eyes-everywhere",
    group: "desk",
    name: "Eyes Everywhere",
    text: "Tag every member of a crew of three or more.",
    earned: desk((r) => r.crew.length >= 3 && r.crew.every((m) => m.tagged)),
  },
  {
    id: "quick-draw",
    group: "desk",
    name: "Quick Draw",
    text: "Spot an intruder within 10 seconds of them getting inside.",
    earned: desk((r) => r.detection.unseenSeconds !== null && r.detection.unseenSeconds <= 10),
  },
  {
    id: "by-the-book",
    group: "desk",
    name: "By the Book",
    text: "Win with a verified police call, no false tags and nothing carried out.",
    earned: desk((r) => r.won && r.security.policeCalledAt !== null && r.security.policeVerified && r.detection.falseIds === 0 && r.crewOps.lootExtracted === 0),
  },
  {
    id: "full-house",
    group: "desk",
    name: "Full House",
    text: "Get an entire crew detained.",
    earned: desk((r) => r.crew.length >= 2 && r.apprehended >= r.crew.length),
  },
  {
    id: "open-door",
    group: "desk",
    name: "Open Door Policy",
    text: "Win a night without locking or securing a single door.",
    earned: desk((r) => r.won && r.security.doorsLocked === 0),
  },
  {
    id: "quiet-hands",
    group: "desk",
    name: "Quiet Hands",
    text: "Win a night without sounding an alarm.",
    earned: desk((r) => r.won && r.security.alarms === 0),
  },
  {
    id: "whole-toolbox",
    group: "desk",
    name: "Whole Toolbox",
    text: "Use six different building systems in a night you win.",
    earned: desk((r) => r.won && systemsUsed(r) >= 6),
  },
  { id: "flawless", group: "desk", name: "Flawless", text: "Earn an S rating.", earned: desk((r) => r.won && r.rating === "S") },
  {
    id: "no-safety-net",
    group: "desk",
    name: "No Safety Net",
    text: "Win a campaign night on Elite.",
    earned: desk((r, mode) => r.won && mode === "campaign" && r.difficulty === DIFFICULTY_TABLE.elite.label),
  },
  {
    id: "by-a-thread",
    group: "desk",
    hidden: true,
    name: "By a Thread",
    text: "Win a night after the crew had the target in their hands.",
    earned: desk((r) => r.won && r.crewOps.lootTaken > 0 && r.crewOps.lootExtracted === 0),
  },
  {
    id: "hard-lesson",
    group: "desk",
    hidden: true,
    name: "Hard Lesson",
    text: "Lose a night with a D rating. Everyone has one.",
    earned: desk((r) => !r.won && r.rating === "D"),
  },
  {
    id: "graveyard-shift",
    group: "desk",
    hidden: true,
    name: "Graveyard Shift",
    text: "Finish a shift between two and four in the morning, your time.",
    earned: (c) => {
      if (!c.night) return false;
      const h = new Date(c.now).getHours();
      return h >= 2 && h < 4;
    },
  },
  // ---------------------------------------------------------------- the record as a whole
  {
    id: "eight-nights",
    group: "career",
    name: "Eight Nights",
    text: "Complete every night of the campaign.",
    ...total(nightsDone, MISSIONS.length),
  },
  {
    id: "model-operator",
    group: "career",
    name: "Model Operator",
    text: "Hold an A rating or better on every campaign night.",
    ...total((s) => nightsRated(s, "A"), MISSIONS.length),
  },
  {
    id: "spotless-record",
    group: "career",
    name: "Spotless Record",
    text: "Hold an S rating on every campaign night.",
    ...total((s) => nightsRated(s, "S"), MISSIONS.length),
  },
  { id: "insomniac", group: "career", name: "Insomniac", text: "Hold the building for five nights of one Endless run.", ...total((s) => s.endless.best, 5) },
  { id: "sleepless", group: "career", name: "Sleepless", text: "Hold the building for ten nights of one Endless run.", ...total((s) => s.endless.best, 10) },
  { id: "collar-count", group: "career", name: "Collar Count", text: "Get 10 intruders detained.", ...total((s) => s.profile.detained, 10) },
  { id: "warden", group: "career", name: "Warden", text: "Get 50 intruders detained.", ...total((s) => s.profile.detained, 50) },
  { id: "on-a-roll", group: "career", name: "On a Roll", text: "Win five nights in a row.", ...total((s) => s.career.bestStreak, 5) },
  { id: "regular", group: "career", name: "Regular", text: "Work 25 nights at the desk.", ...total((s) => s.profile.matches, 25) },
  // ---------------------------------------------------------------- the other side
  { id: "other-side", group: "crew", name: "Other Side of the Glass", text: "Finish a job as the crew.", earned: job(() => true) },
  { id: "clean-getaway", group: "crew", name: "Clean Getaway", text: "Get away with the target as the crew.", earned: job((r) => !r.won) },
  {
    id: "ghost",
    group: "crew",
    name: "Ghost",
    text: "Get away without a single member of the crew being tagged.",
    earned: job((r) => !r.won && r.crew.every((m) => !m.tagged)),
  },
  {
    id: "no-one-left",
    group: "crew",
    name: "No One Left Behind",
    text: "Get away with nobody detained.",
    earned: job((r) => !r.won && r.apprehended === 0),
  },
  {
    id: "heavy-bags",
    group: "crew",
    name: "Heavy Bags",
    text: "Carry three or more bags out in one job.",
    earned: job((r) => r.crewOps.lootExtracted >= 3),
  },
  // ---------------------------------------------------------------- online
  {
    id: "outplayed",
    group: "online",
    name: "Outplayed",
    text: "Win at the desk against a crew with a human player in it.",
    earned: desk((r, mode) => r.won && mode === "multiplayer" && r.crew.some((m) => m.controller === "human")),
  },
];

export const COMMENDATION_IDS = new Set(COMMENDATIONS.map((c) => c.id));

export function commendationById(id: string): Commendation | undefined {
  return COMMENDATIONS.find((c) => c.id === id);
}

/** Commendations this context earns that are not already held, in list order. */
export function newlyEarned(c: EvalContext, held: Record<string, number>): string[] {
  return COMMENDATIONS.filter((k) => !(k.id in held) && k.earned(c)).map((k) => k.id);
}

export const GROUP_TITLE: Record<CommendationGroup, string> = {
  desk: "At the desk",
  career: "Service",
  crew: "The other side",
  online: "Online",
};
