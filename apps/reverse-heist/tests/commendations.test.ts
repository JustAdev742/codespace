// Commendations and career totals: every rule is decided from a night's
// debrief and the saved record, old saves come up to date, and real nights
// played by the scripted operator earn what they should.

import { describe, expect, it } from "vitest";
import { Sim } from "../src/sim/sim";
import { OperatorBot } from "../src/sim/opbot";
import { campaignConfig, MISSIONS } from "../src/sim/missions";
import { computeResult, type MatchResult } from "../src/sim/scoring";
import {
  COMMENDATIONS,
  commendationById,
  emptyCareer,
  foldCrewJob,
  foldOperatorNight,
  newlyEarned,
  systemsUsed,
  type EvalContext,
  type PlayMode,
  type RecordView,
  type Side,
} from "../src/client/lib/commendations";
import { sanitizeSave } from "../src/client/lib/store";

/** A plain winning night; tests override what they care about. */
function night(over: Partial<MatchResult> = {}): MatchResult {
  return {
    outcome: { winner: "security", reason: "held", summary: "" },
    won: true,
    title: "First Night",
    mode: "campaign",
    difficulty: "Operator",
    duration: 300,
    rating: "B",
    score: 65,
    xp: 300,
    objectives: [],
    detection: { firstExposure: 20, firstDetection: 60, firstResponse: 70, avgResponse: 6, detections: 1, falseIds: 0, unseenSeconds: 40 },
    security: { alarms: 1, doorsLocked: 2, overridesUsed: 0, policeCalledAt: null, policeVerified: false, loopsFound: 0, staffTrappedSeconds: 0, recorderDownSeconds: 0 },
    crewOps: { camerasExploited: [], systemsDisabled: [], camerasLooped: 0, camerasObscured: 0, doorsBreached: 0, doorsHacked: 0, robotsDisabled: 0, lootTaken: 1, lootExtracted: 1 },
    crew: [
      { name: "Halloran", role: "leader", status: "active", tagged: true, loot: 0, controller: "ai" },
      { name: "Pike", role: "technician", status: "active", tagged: false, loot: 0, controller: "ai" },
      { name: "Wren", role: "scout", status: "active", tagged: false, loot: 0, controller: "ai" },
    ],
    apprehended: 0,
    escaped: 0,
    learned: [],
    plan: { entry: "Main Entrance", exit: "Main Entrance", reasons: [] },
    timeline: [],
    topFeeds: [],
    ...over,
  };
}

const lost = (over: Partial<MatchResult> = {}) => night({ won: false, rating: "C", outcome: { winner: "crew", reason: "extracted", summary: "" }, ...over });

function record(over: Partial<RecordView> = {}): RecordView {
  return { profile: { matches: 1, wins: 1, detained: 0 }, campaign: {}, endless: { best: 0 }, career: emptyCareer(), ...over };
}

// a fixed afternoon, so the time-of-day commendation stays out of the way
const NOON = new Date(2026, 5, 1, 14, 0).getTime();

function ctx(result: MatchResult, side: Side = "operator", mode: PlayMode = "campaign", save = record(), now = NOON): EvalContext {
  return { save, night: { side, mode, result }, now };
}

const earns = (id: string, c: EvalContext) => commendationById(id)!.earned(c);

describe("commendations", () => {
  it("are well formed: unique ids, a name and a requirement each, a few kept classified", () => {
    const ids = COMMENDATIONS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(24);
    for (const c of COMMENDATIONS) {
      expect(c.name.length).toBeGreaterThan(2);
      expect(c.text).toMatch(/\.$/);
    }
    const hidden = COMMENDATIONS.filter((c) => c.hidden).length;
    expect(hidden).toBeGreaterThan(0);
    expect(hidden).toBeLessThan(6);
  });

  it("a plain night at the desk earns the first shift and nothing it did not do", () => {
    expect(newlyEarned(ctx(night()), {})).toEqual(["first-shift"]);
    // already held: not granted twice
    expect(newlyEarned(ctx(night()), { "first-shift": 1 })).toEqual([]);
  });

  it("decides each desk commendation from the debrief", () => {
    const loot = (taken: number, out: number) => ({ ...night().crewOps, lootTaken: taken, lootExtracted: out });
    expect(earns("nothing-touched", ctx(night({ crewOps: loot(0, 0) })))).toBe(true);
    expect(earns("nothing-touched", ctx(night({ crewOps: loot(1, 0) })))).toBe(false);
    expect(earns("nothing-touched", ctx(lost({ crewOps: loot(0, 0) })))).toBe(false);
    expect(earns("by-a-thread", ctx(night({ crewOps: loot(2, 0) })))).toBe(true);
    expect(earns("by-a-thread", ctx(night({ crewOps: loot(2, 1) })))).toBe(false);

    const all = night().crew.map((m) => ({ ...m, tagged: true }));
    expect(earns("eyes-everywhere", ctx(night({ crew: all })))).toBe(true);
    expect(earns("eyes-everywhere", ctx(night({ crew: all.slice(0, 2) })))).toBe(false);
    expect(earns("eyes-everywhere", ctx(night()))).toBe(false);

    expect(earns("quick-draw", ctx(night({ detection: { ...night().detection, unseenSeconds: 8 } })))).toBe(true);
    expect(earns("quick-draw", ctx(night({ detection: { ...night().detection, unseenSeconds: null } })))).toBe(false);

    const called = { ...night().security, policeCalledAt: 90, policeVerified: true };
    expect(earns("by-the-book", ctx(night({ security: called, crewOps: loot(1, 0) })))).toBe(true);
    expect(earns("by-the-book", ctx(night({ security: { ...called, policeVerified: false }, crewOps: loot(1, 0) })))).toBe(false);
    expect(earns("by-the-book", ctx(night({ security: called, crewOps: loot(1, 0), detection: { ...night().detection, falseIds: 1 } })))).toBe(false);

    expect(earns("full-house", ctx(night({ apprehended: 3 })))).toBe(true);
    expect(earns("full-house", ctx(night({ apprehended: 2 })))).toBe(false);

    expect(earns("open-door", ctx(night({ security: { ...night().security, doorsLocked: 0 } })))).toBe(true);
    expect(earns("open-door", ctx(night()))).toBe(false);
    expect(earns("quiet-hands", ctx(night({ security: { ...night().security, alarms: 0 } })))).toBe(true);
    expect(earns("quiet-hands", ctx(lost({ security: { ...night().security, alarms: 0 } })))).toBe(false);

    expect(earns("flawless", ctx(night({ rating: "S" })))).toBe(true);
    expect(earns("flawless", ctx(night({ rating: "A" })))).toBe(false);
    expect(earns("no-safety-net", ctx(night({ difficulty: "Elite" })))).toBe(true);
    expect(earns("no-safety-net", ctx(night({ difficulty: "Elite" }), "operator", "endless"))).toBe(false);
    expect(earns("hard-lesson", ctx(lost({ rating: "D" })))).toBe(true);
    expect(earns("hard-lesson", ctx(lost({ rating: "C" })))).toBe(false);
  });

  it("counts the building systems the operator used from the replay", () => {
    const marks = ["Tagged a suspect", "Changed a door lock", "Changed a door lock", "Changed the lights", "Sounded an alarm", "Called the police", "Sent a robot"].map((text, i) => ({
      t: i * 10,
      text,
      kind: "op" as const,
      at: null,
    }));
    const replay = { step: 1, actors: [], frames: [], marks: [...marks, { t: 99, text: "Motion: C01", kind: "alert" as const, at: null }] };
    expect(systemsUsed(night({ replay }))).toBe(6);
    expect(earns("whole-toolbox", ctx(night({ replay })))).toBe(true);
    expect(earns("whole-toolbox", ctx(night({ replay: { ...replay, marks: marks.slice(0, 4) } })))).toBe(false);
    expect(earns("whole-toolbox", ctx(night()))).toBe(false);
  });

  it("keeps the two sides apart: a crew job earns crew commendations only", () => {
    const got = newlyEarned(ctx(lost({ crewOps: { ...night().crewOps, lootExtracted: 3 }, crew: night().crew.map((m) => ({ ...m, tagged: false })) }), "crew", "multiplayer"), {});
    expect(got).toEqual(["other-side", "clean-getaway", "ghost", "no-one-left", "heavy-bags"]);
    // the crew losing is still a job done, and nothing more
    expect(newlyEarned(ctx(night(), "crew", "multiplayer"), {})).toEqual(["other-side"]);
    // one of them tagged: no ghost; one detained: someone was left behind
    expect(earns("ghost", ctx(lost(), "crew", "multiplayer"))).toBe(false);
    expect(earns("no-one-left", ctx(lost({ apprehended: 1 }), "crew", "multiplayer"))).toBe(false);
    // and a crew's getaway is not the operator's win
    expect(earns("clean-getaway", ctx(lost()))).toBe(false);
  });

  it("gives the online commendation only for beating a crew with a person in it", () => {
    const human = night().crew.map((m, i) => ({ ...m, controller: i === 0 ? ("human" as const) : ("ai" as const) }));
    expect(earns("outplayed", ctx(night({ crew: human }), "operator", "multiplayer"))).toBe(true);
    expect(earns("outplayed", ctx(night(), "operator", "multiplayer"))).toBe(false);
    expect(earns("outplayed", ctx(night({ crew: human }), "operator", "campaign"))).toBe(false);
    expect(earns("outplayed", ctx(lost({ crew: human }), "operator", "multiplayer"))).toBe(false);
  });

  it("has one for finishing a shift in the small hours, on either side", () => {
    const three = new Date(2026, 5, 1, 3, 10).getTime();
    expect(earns("graveyard-shift", ctx(night(), "operator", "campaign", record(), three))).toBe(true);
    expect(earns("graveyard-shift", ctx(lost(), "crew", "multiplayer", record(), three))).toBe(true);
    expect(earns("graveyard-shift", ctx(night()))).toBe(false);
    // looking at a record at 3 am is not a shift
    expect(earns("graveyard-shift", { save: record(), now: three })).toBe(false);
  });

  it("decides career commendations from the record, with progress towards them", () => {
    const campaign = Object.fromEntries(MISSIONS.map((m) => [m.id, { completed: true, bestRating: "A" as string | null }]));
    const done = record({ campaign });
    expect(earns("eight-nights", { save: done, now: NOON })).toBe(true);
    expect(earns("model-operator", { save: done, now: NOON })).toBe(true);
    expect(earns("spotless-record", { save: done, now: NOON })).toBe(false);
    campaign[MISSIONS[2].id] = { completed: true, bestRating: "B" };
    expect(earns("model-operator", { save: record({ campaign }), now: NOON })).toBe(false);
    expect(commendationById("model-operator")!.progress!(record({ campaign }))).toEqual({ have: MISSIONS.length - 1, need: MISSIONS.length });
    delete campaign[MISSIONS[5].id];
    expect(earns("eight-nights", { save: record({ campaign }), now: NOON })).toBe(false);

    expect(earns("insomniac", { save: record({ endless: { best: 5 } }), now: NOON })).toBe(true);
    expect(earns("sleepless", { save: record({ endless: { best: 9 } }), now: NOON })).toBe(false);
    expect(earns("collar-count", { save: record({ profile: { matches: 9, wins: 5, detained: 10 } }), now: NOON })).toBe(true);
    expect(commendationById("warden")!.progress!(record({ profile: { matches: 9, wins: 5, detained: 12 } }))).toEqual({ have: 12, need: 50 });
    expect(earns("regular", { save: record({ profile: { matches: 25, wins: 5, detained: 0 } }), now: NOON })).toBe(true);
    const c = emptyCareer();
    c.bestStreak = 5;
    expect(earns("on-a-roll", { save: record({ career: c }), now: NOON })).toBe(true);
  });
});

describe("career totals", () => {
  it("fold nights at the desk: modes, streaks, ratings, calls and what was recovered", () => {
    const c = emptyCareer();
    foldOperatorNight(c, night({ rating: "A", crewOps: { ...night().crewOps, lootTaken: 3, lootExtracted: 1 }, security: { ...night().security, policeCalledAt: 80, policeVerified: true } }), "campaign");
    foldOperatorNight(c, night({ escaped: 1 }), "endless");
    expect(c.byMode.campaign).toEqual({ played: 1, won: 1 });
    expect(c.byMode.endless).toEqual({ played: 1, won: 1 });
    expect(c).toMatchObject({ streak: 2, bestStreak: 2, tagged: 2, bagsRecovered: 2, escaped: 1, seconds: 600, policeCalls: 1, verifiedCalls: 1, alarms: 2, doorsLocked: 4 });
    expect(c.ratings).toMatchObject({ A: 1, B: 1 });
    foldOperatorNight(c, lost(), "multiplayer");
    expect(c).toMatchObject({ streak: 0, bestStreak: 2 });
    expect(c.byMode.multiplayer).toEqual({ played: 1, won: 0 });
  });

  it("fold crew jobs separately from the desk", () => {
    const c = emptyCareer();
    foldCrewJob(c, lost({ crewOps: { ...night().crewOps, lootExtracted: 3 }, crew: night().crew.map((m) => ({ ...m, tagged: false })) }));
    foldCrewJob(c, night());
    expect(c.crew).toEqual({ jobs: 2, wins: 1, bagsOut: 4, ghosts: 1, seconds: 600 });
    expect(c.byMode.multiplayer.played).toBe(0);
    expect(c.streak).toBe(0);
  });
});

describe("saves", () => {
  it("a save from before career totals loads with them rebuilt from what it kept", () => {
    const old = {
      version: 1,
      profile: { name: "Old Hand", xp: 900, created: 1, matches: 6, wins: 4, detained: 3, lootLost: 2, fastestDetection: 12 },
      campaign: { "first-night": { completed: true, bestRating: "A", bestScore: 80, attempts: 3, wins: 2 }, "blind-spots": { completed: true, bestRating: "B", bestScore: 66, attempts: 2, wins: 1 } },
      history: [
        { at: 1, title: "First Night", won: false, rating: "D", xp: 60 },
        { at: 2, title: "First Night", won: true, rating: "A", xp: 400 },
        { at: 3, title: "Blind Spots", won: true, rating: "B", xp: 380 },
      ],
    };
    const d = sanitizeSave(old);
    expect(d.profile).toMatchObject({ name: "Old Hand", xp: 900, matches: 6, wins: 4 });
    expect(d.career.byMode.campaign).toEqual({ played: 5, won: 3 });
    expect(d.career).toMatchObject({ streak: 2, bestStreak: 2, seconds: 0 });
    expect(d.career.ratings).toMatchObject({ A: 1, B: 1, D: 1 });
    expect(d.commendations).toEqual({});
    // and what it wrote back loads the same
    expect(sanitizeSave(JSON.parse(JSON.stringify(d))).career).toEqual(d.career);
  });

  it("rejects nonsense in the new fields without losing the rest", () => {
    const d = sanitizeSave({
      profile: { xp: 500 },
      career: { byMode: { campaign: { played: 2, won: 9 } }, streak: 4, bestStreak: 1, tagged: -5, seconds: "lots", ratings: { S: 2, Z: 9 }, crew: { jobs: 1, wins: 5 } },
      commendations: { flawless: 123, "not-a-commendation": 5, ghost: "yesterday" },
    });
    expect(d.profile.xp).toBe(500);
    expect(d.career.byMode.campaign).toEqual({ played: 2, won: 2 });
    expect(d.career).toMatchObject({ streak: 4, bestStreak: 4, tagged: 0, seconds: 0 });
    expect(d.career.ratings).toEqual({ S: 2, A: 0, B: 0, C: 0, D: 0 });
    expect(d.career.crew).toMatchObject({ jobs: 1, wins: 1 });
    expect(d.commendations).toEqual({ flawless: 123 });
  });
});

describe("real nights", () => {
  it("a night played out by the scripted operator earns what its debrief shows", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 5 }));
    const bot = new OperatorBot(sim, 0.7, 5);
    for (let i = 0; i < 12000 && !sim.outcome; i++) {
      bot.tick();
      sim.step();
    }
    const r = computeResult(sim);
    const got = newlyEarned(ctx(r), {});
    expect(got).toContain("first-shift");
    // every commendation it earned can be read off the debrief
    expect(got.includes("nothing-touched")).toBe(r.won && r.crewOps.lootTaken === 0);
    expect(got.includes("quiet-hands")).toBe(r.won && r.security.alarms === 0);
    expect(got.includes("flawless")).toBe(r.won && r.rating === "S");
    // nothing from the other side or the other modes
    for (const id of got) expect(["desk", "career"]).toContain(commendationById(id)!.group);
    expect(systemsUsed(r)).toBeGreaterThan(0);
  });
});
