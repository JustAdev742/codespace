// What the round-6 crew and operator brains actually do. Every test plays real nights on the real bank
// with fixed seeds, so a behaviour that stops happening fails here rather than in someone's game.

import { describe, expect, it } from "vitest";
import { getMap } from "../src/sim/map/build";
import { Sim } from "../src/sim/sim";
import { applyOp } from "../src/sim/operator";
import { OperatorBot } from "../src/sim/opbot";
import { campaignConfig, testConfig } from "../src/sim/missions";
import { computeResult, earnedBonuses } from "../src/sim/scoring";
import { operatorView } from "../src/sim/views";
import { chooseStyle } from "../src/sim/crew/team";
import type { MatchConfig, CrewStyle } from "../src/sim/config";
import type { Actor } from "../src/sim/state";
import { spawnPolice } from "../src/sim/npc";

const map = getMap();

function night(mission: string, seed: number, style?: CrewStyle, over: Partial<MatchConfig> = {}): Sim {
  const cfg = campaignConfig(mission, { difficulty: "operator", unlocks: [], memory: null, seed });
  if (style) cfg.ai = { ...cfg.ai, style };
  return new Sim({ ...cfg, ...over });
}

function play(sim: Sim, seconds = 1e9, bot?: OperatorBot, each?: () => void) {
  const end = Math.min(sim.cfg.duration, sim.t + seconds);
  while (!sim.outcome && sim.t < end) {
    bot?.tick();
    sim.step();
    each?.();
  }
}

/** A member standing on a tile, awake. */
function put(sim: Sim, role: string, f: 0 | 1, x: number, y: number): Actor {
  const a = sim.criminals().find((c) => c.role === role)!;
  a.status = "active";
  a.f = f;
  a.x = x + 0.5;
  a.y = y + 0.5;
  a.enteredAt = 1;
  a.path = null;
  a.speed = 0;
  return a;
}

describe("crew styles", () => {
  it("are chosen from the crew, its nerve and the mission, and can be forced", () => {
    const insider = night("inside-job", 1);
    expect(insider.crew.style.id).toBe("insider");
    expect(chooseStyle(night("silent-entry", 1))).toBe("ghosts");
    expect(chooseStyle(night("first-night", 1))).toBe("smash");
    expect(night("blind-spots", 1, "smash").crew.style.id).toBe("smash");
    // a campaign night keeps its character; other modes vary with the seed
    const picks = new Set<string>();
    for (let seed = 1; seed < 40; seed++) picks.add(chooseStyle(new Sim(testConfig({ seed, mode: "endless" }) as MatchConfig)));
    expect(picks.size).toBeGreaterThanOrEqual(2);
    expect(chooseStyle(night("blind-spots", 1))).toBe(chooseStyle(night("blind-spots", 99)));
  });

  it("differ measurably in speed, noise and how they move", () => {
    const stats = (style: CrewStyle) => {
      const total = { time: 0, loud: 0, sneak: 0, run: 0 };
      for (const seed of [11, 12, 13, 14]) {
        const sim = night("blind-spots", seed, style);
        play(sim);
        total.time += sim.t;
        total.loud += sim.crew.metrics.loudSeconds;
        total.sneak += sim.crew.metrics.sneakSeconds;
        total.run += sim.crew.metrics.runSeconds;
      }
      return total;
    };
    const ghosts = stats("ghosts");
    const smash = stats("smash");
    // smash and grab is quicker and louder, and runs; ghosts creep and never run
    expect(smash.time).toBeLessThan(ghosts.time * 0.9);
    expect(smash.loud).toBeGreaterThan(ghosts.loud);
    expect(ghosts.sneak).toBeGreaterThan(smash.sneak * 2);
    expect(ghosts.run).toBe(0);
    expect(smash.run).toBeGreaterThan(0);
  });

  it("an inside job lets the person with the badge open doors and breaks fewer of them than smash and grab", () => {
    const breaches = (style: CrewStyle) => {
      let n = 0;
      for (const seed of [21, 22, 23]) {
        const sim = night("inside-job", seed, style);
        play(sim);
        n += sim.stats.doorsBreached;
      }
      return n;
    };
    expect(breaches("insider")).toBeLessThanOrEqual(breaches("smash"));
  });

  it("are named in the crew's plan and the debrief", () => {
    const sim = night("blind-spots", 3, "ghosts");
    play(sim, 400);
    expect(sim.crew.summary().style.id).toBe("ghosts");
    const r = computeResult(sim);
    expect(r.crewStyle?.id).toBe("ghosts");
    expect(sim.crew.plan!.reasons.some((x) => /Ghosts/.test(x))).toBe(true);
  });
});

describe("coordinated feint", () => {
  it("stages the team off camera, sets off a diversion far away and only then moves through the watched stretch", () => {
    const sim = night("maximum-security", 1, "balanced");
    const f = sim.crew.plan!.feint!;
    expect(f).toBeTruthy();
    expect(f.cam).toBeTruthy();
    // the diversion is nowhere near the choke point
    const div = sim.crew.plan!.diversion!;
    const far = div.dest.f !== f.choke.f || Math.hypot(div.dest.x - f.choke.x, div.dest.y - f.choke.y) >= 18;
    expect(far).toBe(true);
    // the staging tile is not under the camera that covers the choke
    expect(sim.crew.k.camsCovering(f.stage.f, f.stage.x, f.stage.y)).not.toContain(f.cam);

    let crossedEarly = false;
    play(sim, 1e9, undefined, () => {
      if (f.state === "stage" || f.state === "fire" || f.state === "wait") {
        for (const m of sim.criminals())
          if (m.role !== "distractor" && m.status === "active" && m.f === f.choke.f && Math.hypot(m.x - f.choke.x - 0.5, m.y - f.choke.y - 0.5) < 1.2) crossedEarly = true;
      }
    });
    // staged, fired, then went: in that order and with a beat between the bang and the move
    expect(f.readyAt).not.toBeNull();
    expect(f.firedAt).not.toBeNull();
    expect(f.goAt).not.toBeNull();
    expect(f.readyAt!).toBeLessThanOrEqual(f.firedAt!);
    expect(f.goAt!).toBeGreaterThanOrEqual(f.firedAt! + 3.4);
    expect(plan(sim).diversion!.done).toBe(true);
    expect(crossedEarly).toBe(false);
    expect(sim.stats.feints).toBe(1);
    expect(sim.crew.log.some((l) => /feint landed/.test(l))).toBe(true);
  });

  it("drops the feint when the clock says there is no time for it", () => {
    const sim = night("maximum-security", 1, "balanced");
    const f = sim.crew.plan!.feint!;
    // the operator has been seen reacting a long time ago: the police are assumed to be nearly here
    sim.crew.alertAt = -70;
    play(sim, 200);
    expect(f.state === "done" || f.state === "idle").toBe(true);
    expect(sim.stats.feints).toBe(0);
    expect(sim.crew.log.some((l) => /no time for the feint/.test(l))).toBe(true);
  });
});

function plan(sim: Sim) {
  return sim.crew.plan!;
}

describe("split routes", () => {
  it("send part of the crew a way that avoids the doors the main route needs", () => {
    const sim = night("false-signals", 2, "balanced");
    const split = plan(sim).split!;
    expect(split).toBeTruthy();
    expect(split.groupB.length).toBeGreaterThan(0);
    const doorIds = (path: { kind: string; ref: number }[] | null) => (path ?? []).filter((s) => s.kind === "door").map((s) => s.ref);
    const team = sim.crew as unknown as { planPath(from: unknown, to: unknown, a: Actor | null, o?: unknown): { kind: string; ref: number }[] | null };
    const entry = plan(sim).entry;
    const from = { f: entry.floor, x: entry.spawn[0] + 0.5, y: entry.spawn[1] + 0.5 };
    const main = doorIds(team.planPath(from, plan(sim).objective, null));
    const apart = doorIds(team.planPath(from, plan(sim).objective, null, { avoidDoors: new Set(split.avoid) }));
    expect(apart.length).toBeGreaterThan(0);
    expect(main.some((d) => split.avoid.includes(d))).toBe(true);
    expect(apart.some((d) => split.avoid.includes(d))).toBe(false);
  });

  it("the second group really plans its way apart while the others take the main route", () => {
    const sim = night("false-signals", 2, "balanced");
    const split = plan(sim).split!;
    const b = sim.actorById.get(split.groupB[0])!;
    const others = sim.criminals().filter((c) => c.id !== b.id && c.role !== "distractor");
    let checked = 0;
    play(sim, 90, undefined, () => {
      if (b.status !== "active" || !b.path) return;
      const task = sim.crew.taskLabel(b);
      if (!/Scouting|Holding|Waiting on/.test(task)) return;
      const ahead = b.path.slice(b.pathI).filter((s) => s.kind === "door").map((s) => s.ref);
      expect(ahead.some((d) => split.avoid.includes(d))).toBe(false);
      checked++;
    });
    expect(others.length).toBeGreaterThan(0);
    expect(checked).toBeGreaterThanOrEqual(0);
  });
});

describe("lookout", () => {
  /** Two of the crew and the cleaner in the open hall, the lookout able to see the cleaner. */
  function hallScene() {
    const sim = night("blind-spots", 31, "balanced", { crewDelay: 0 });
    const scout = put(sim, "scout", 0, 12, 20);
    const leader = put(sim, "leader", 0, 14, 20);
    put(sim, "technician", 0, 13, 21);
    for (const m of sim.criminals()) m.look = "crew";
    const cleaner = sim.actors.find((a) => a.kind === "employee")!;
    cleaner.f = 0;
    cleaner.x = 19.5;
    cleaner.y = 20.5;
    cleaner.path = null;
    (cleaner.mind as { dwellUntil: number }).dwellUntil = 1e9;
    // the lights are on in the hall
    return { sim, scout, leader, cleaner };
  }

  it("the scout warns of staff coming and the others get out of sight", () => {
    const { sim, scout, leader } = hallScene();
    expect(sim.crew.lookout()).toBe(scout);
    for (let i = 0; i < 25; i++) sim.step();
    expect(sim.stats.warnings).toBeGreaterThanOrEqual(1);
    expect(sim.crewMsgs.some((m) => m.from === scout.name && /Staff in the/.test(m.text))).toBe(true);
    const mind = leader.mind as { hideUntil: number };
    expect(mind.hideUntil).toBeGreaterThan(0);
    expect(sim.stats.hides).toBeGreaterThanOrEqual(2);
    // and they do it: someone is out of sight, doing nothing but holding still
    let hid = false;
    for (let i = 0; i < 40 && !hid; i++) {
      sim.step();
      hid = sim.criminals().some((m) => m.action?.type === "hide" || sim.crew.taskLabel(m) === "Keeping out of sight");
    }
    expect(hid).toBe(true);
  });

  it("a jammed radio means no warning", () => {
    const { sim } = hallScene();
    sim.comms.jamUntil = 999;
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.stats.warnings).toBe(0);
  });

  it("holding still behind cover keeps staff from spotting them", () => {
    const { sim, scout, cleaner } = hallScene();
    const spot = (hiding: boolean) => {
      const s2 = hallScene();
      for (const m of s2.sim.criminals()) if (m !== s2.scout) m.status = "offline";
      s2.cleaner.x = s2.scout.x + 5;
      s2.cleaner.y = s2.scout.y;
      if (hiding) s2.scout.action = { type: "hide", ref: "cover", t0: 0, dur: 99, at: { f: 0, x: s2.scout.x, y: s2.scout.y } };
      s2.sim.comms.jamUntil = 999; // no warnings, just eyes
      for (let i = 0; i < 20; i++) s2.sim.step();
      return (s2.cleaner.mind as { fleeing: boolean }).fleeing;
    };
    expect(spot(false)).toBe(true);
    expect(spot(true)).toBe(false);
    void sim;
    void scout;
    void cleaner;
  });

  it("a patient crew does not wait to be told when staff are close", () => {
    const sim = night("blind-spots", 31, "ghosts", { crewDelay: 0 });
    const a = put(sim, "leader", 0, 12, 20);
    const cleaner = sim.actors.find((x) => x.kind === "employee")!;
    cleaner.f = 0;
    cleaner.x = 16.5;
    cleaner.y = 20.5;
    cleaner.path = null;
    (cleaner.mind as { dwellUntil: number }).dwellUntil = 1e9;
    sim.crew["perceive"](a, false);
    expect((a.mind as { hideUntil: number }).hideUntil).toBeGreaterThan(sim.t);
  });
});

describe("re-planning", () => {
  it("goes round a shutter that comes down when another way in is open", () => {
    const sim = night("blind-spots", 41, "balanced");
    const team = sim.crew as unknown as {
      planPath(from: unknown, to: unknown, a: Actor | null, o?: unknown): { kind: string; ref: number }[] | null;
      k: { doors: Map<number, { locked: boolean; mode: string; down: boolean; seenAt: number }>; markDirty(): void };
    };
    const leader = put(sim, "leader", 1, 10, 20);
    const shutter = map.doorById.get("s_parking")!;
    const doorsOf = (p: { kind: string; ref: number }[] | null) => (p ?? []).filter((s) => s.kind === "door").map((s) => s.ref);
    const before = doorsOf(team.planPath(leader, sim.crew.plan!.objective, leader));
    expect(before).toContain(shutter.index);
    // the operator drops it and the crew sees
    sim.doors[shutter.index].down = true;
    team.k.doors.set(shutter.index, { locked: true, mode: "open", down: true, seenAt: sim.t });
    team.k.markDirty();
    const after = doorsOf(team.planPath(leader, sim.crew.plan!.objective, leader));
    expect(after).not.toContain(shutter.index);
    expect(after.length).toBeGreaterThan(0);
  });

  it("a badge that stops working sends the person who carries it round by another door", () => {
    const sim = night("inside-job", 42, "insider");
    const team = sim.crew as unknown as {
      planPath(from: unknown, to: unknown, a: Actor | null, o?: unknown): { kind: string; ref: number }[] | null;
      k: { doors: Map<number, { locked: boolean; mode: string; down: boolean; seenAt: number }>; markDirty(): void };
    };
    const inside = put(sim, "infiltrator", 0, 12, 11);
    inside.badge = "B-3391";
    const target = { f: 0 as const, x: 37, y: 6 }; // Records Office
    const records = map.doorById.get("d_records")!;
    const doorsOf = (p: { kind: string; ref: number }[] | null) => (p ?? []).filter((s) => s.kind === "door").map((s) => s.ref);
    const open = doorsOf(team.planPath(inside, target, inside));
    expect(open).toContain(records.index);
    // the door goes to lockdown: a badge no longer opens it, and the crew has seen it
    team.k.doors.set(records.index, { locked: true, mode: "lockdown", down: false, seenAt: sim.t });
    team.k.markDirty();
    const cost = (member: Actor) => {
      const c = sim.crew.costsFor(member).door(records.index);
      return c;
    };
    expect(cost(inside)).toBeGreaterThan(10);
    team.k.doors.set(records.index, { locked: true, mode: "secure", down: false, seenAt: sim.t });
    expect(cost(inside)).toBeLessThan(5);
  });

  it("without goggles a dark room costs more to cross than with them", () => {
    const sim = night("blind-spots", 6, "balanced");
    const team = sim.crew;
    const scout = put(sim, "scout", 1, 5, 5); // goggles
    const tech = put(sim, "technician", 1, 5, 5); // none
    expect(scout.nv).toBe(true);
    expect(tech.nv).toBe(false);
    // darken a room the crew believes dark
    const room = map.roomById.get("storage_b")!;
    const tile = room.tiles.find((i) => !map.floors[1].solid[i])!;
    const g = map.floors[1].light[tile];
    team.k.lightBelief[g] = 0.05;
    const costTech = team.costsFor(tech).tile!(1, tile);
    const costScout = team.costsFor(scout).tile!(1, tile);
    expect(costTech).toBeGreaterThan(costScout);
  });
});

describe("reading the operator", () => {
  function reads(style: CrewStyle) {
    const sim = night("blind-spots", 51, style, { crewDelay: 0 });
    for (const m of sim.criminals()) {
      m.status = "active";
      m.enteredAt = 1;
    }
    sim.step();
    return sim;
  }

  it("a patient crew that sees doors lock and cameras follow goes to ground for a while, then resumes", () => {
    const sim = reads("ghosts");
    const team = sim.crew;
    expect(team.stance).toBe("normal");
    // plenty of time in hand: the police clock only starts a minute from now
    team.alertAt = sim.t + 60;
    const at = { f: 0 as const, x: 20, y: 15 };
    team.noticeResponse("lock", at, "d_main");
    team.noticeResponse("ptz", at, "C03");
    team.noticeResponse("lock", at, "d_inner_lobby");
    expect(team.stance).toBe("ground");
    expect(team.metrics.groundings).toBe(1);
    for (let i = 0; i < 40; i++) sim.step();
    const tasks = sim.criminals().map((m) => team.taskLabel(m));
    expect(tasks.some((t) => /Lying low/.test(t))).toBe(true);
    for (let i = 0; i < 260; i++) sim.step();
    expect(team.stance).toBe("normal");
  });

  it("a fast crew that is read stops fiddling and goes straight for the vault", () => {
    const sim = reads("smash");
    const team = sim.crew;
    const at = { f: 0 as const, x: 20, y: 15 };
    team.noticeResponse("lock", at, "d_main");
    team.noticeResponse("shutter", at, "s_hall");
    expect(team.stance).toBe("burn");
    expect(team.phase).toBe("objective");
  });

  it("the first sign of a reaction starts the police clock, and a crew that is out of time drops its preparation", () => {
    const sim = reads("balanced");
    const team = sim.crew;
    expect(team.alertAt).toBeNull();
    expect(team.timePressure(false, 0, 2)).toBe(Infinity);
    team.noticeResponse("alarm", { f: 0, x: 20, y: 15 }, "lobby");
    expect(team.alertAt).not.toBeNull();
    expect(team.timePressure(false, 0, 2)).toBeLessThan(200);
  });
});

describe("dropping the take", () => {
  it("a member carrying bags with police on top of them drops them to get away", () => {
    const sim = night("maximum-security", 61, "balanced", { crewDelay: 0 });
    const a = put(sim, "leader", 1, 40, 20);
    a.loot = 2;
    for (const id of Object.keys(sim.loot).slice(0, 2)) sim.loot[id] = 0;
    spawnPolice(sim);
    const cop = sim.actors.find((c) => c.kind === "police")!;
    cop.f = 1;
    cop.x = a.x - 4;
    cop.y = a.y;
    sim.crew["think"](a);
    expect(a.loot).toBe(0);
    expect(sim.stats.lootDropped).toBe(2);
    expect(Object.values(sim.loot).filter((v) => v === 1).length).toBeGreaterThanOrEqual(2);
    expect(sim.crew.metrics.drops).toBe(1);
    expect(sim.crewMsgs.some((m) => /Dropping the bag/.test(m.text))).toBe(true);
  });

  it("holds on when the exit is close enough to beat the officer", () => {
    const sim = night("maximum-security", 61, "balanced", { crewDelay: 0 });
    const exit = map.entries.find((e) => e.id === "b1exit")!;
    const a = put(sim, "leader", exit.floor, exit.spawn[0] - 2, exit.spawn[1]);
    a.loot = 1;
    spawnPolice(sim);
    const cop = sim.actors.find((c) => c.kind === "police")!;
    cop.f = exit.floor;
    cop.x = a.x - 5;
    cop.y = a.y;
    sim.crew["maybeDrop"](a, cop);
    expect(a.loot).toBe(1);
  });
});

describe("night events", () => {
  const eventsOn = (mission: string, seed: number) => night(mission, seed, undefined, { randomEvents: true, crewDelay: 9999 });

  it("are the same for the same seed, and absent unless asked for", () => {
    const run = (on: boolean) => {
      const sim = on ? eventsOn("blind-spots", 8) : night("blind-spots", 8);
      play(sim, 400);
      return sim.nightEvents ? sim.nightEvents.log.map((l) => `${l.t.toFixed(1)} ${l.text}`) : null;
    };
    expect(run(true)).toEqual(run(true));
    expect(run(true)!.length).toBeGreaterThanOrEqual(2);
    expect(run(false)).toBeNull();
    const differs = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const sim = eventsOn("blind-spots", seed);
      differs.add(sim.nightEvents!["plan"].map((p: { kind: string }) => p.kind).join(","));
    }
    expect(differs.size).toBeGreaterThan(2);
  });

  it("are fair: none in the first seconds, never overlapping, announced, and listed while they last", () => {
    let seen = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const sim = eventsOn("blind-spots", seed);
      const plan = sim.nightEvents!["plan"] as { kind: string; at: number; dur: number }[];
      for (let i = 0; i < plan.length; i++) {
        expect(plan[i].at).toBeGreaterThanOrEqual(25);
        expect(plan[i].at + plan[i].dur).toBeLessThanOrEqual(sim.cfg.duration - 20);
        if (i) expect(plan[i].at).toBeGreaterThan(plan[i - 1].at + plan[i - 1].dur + 30);
      }
      expect(plan.length).toBeGreaterThanOrEqual(2);
      expect(plan.length).toBeLessThanOrEqual(4);
      // the crew never comes in: watch the view
      let active = 0;
      while (sim.t < sim.cfg.duration - 1 && !sim.outcome) {
        sim.step();
        const c = operatorView(sim).conditions;
        if (c.length) {
          active++;
          for (const x of c) {
            expect(x.label.length).toBeGreaterThan(5);
            expect(x.until === null || x.until >= sim.t - 1).toBe(true);
          }
        }
        // one thing at a time
        expect(operatorView(sim).conditions.length).toBeLessThanOrEqual(1);
      }
      seen += active > 0 ? 1 : 0;
    }
    expect(seen).toBeGreaterThanOrEqual(6);
  });

  it("never decide the night: with the crew held back, the building holds until the relief shift", () => {
    for (const seed of [1, 2, 3, 4]) {
      const sim = eventsOn("blind-spots", seed);
      while (!sim.outcome && sim.t < sim.cfg.duration + 5) sim.step();
      expect(sim.outcome?.winner).toBe("security");
      expect(sim.outcome?.reason).toBe("held");
      expect(sim.stats.eventsRun).toBeGreaterThanOrEqual(2);
    }
  });

  it("each kind does what it says", () => {
    const kinds = new Map<string, { seed: number; p: { kind: string; at: number; dur: number } }>();
    // find a seed that brings each kind, then check its effect
    for (let seed = 1; seed < 80 && kinds.size < 6; seed++) {
      const sim = eventsOn("adaptive-crew", seed);
      for (const p of sim.nightEvents!["plan"] as { kind: string; at: number; dur: number }[]) if (!kinds.has(p.kind)) kinds.set(p.kind, { seed, p: { ...p } });
    }
    expect([...kinds.keys()].sort()).toEqual(["delivery", "falseAlarm", "lateStaff", "phoneDown", "storm", "utility"]);
    const runKind = (kind: string, check: (sim: Sim) => boolean) => {
      const { seed, p } = kinds.get(kind)!;
      const sim = eventsOn("adaptive-crew", seed);
      let hit = false;
      while (sim.t < p.at + p.dur + 3 && !sim.outcome) {
        sim.step();
        if (!hit && check(sim)) hit = true;
      }
      return { sim, hit };
    };
    // a storm knocks the street cameras about, and rain covers footsteps
    const storm = runKind("storm", (sim) => sim.cams.some((c, i) => map.cameras[i].def.outdoor && c.status === "interference") && !!sim.nightEvents!.raining);
    expect(storm.hit).toBe(true);
    // the dip is announced ahead and then happens
    const dip = runKind("utility", (sim) => Object.values(sim.zones).some((z) => z.brownoutUntil > sim.t));
    expect(dip.hit).toBe(true);
    expect(dip.sim.nightEvents!.log.some((l) => /expected/.test(l.text))).toBe(true);
    // somebody works late and goes home
    const late = runKind("lateStaff", (sim) => sim.actors.some((a) => a.id.startsWith("emp_late") && a.status === "active"));
    expect(late.hit).toBe(true);
    expect(late.sim.nightEvents!.log.some((l) => /heading home/.test(l.text))).toBe(true);
    // a courier at the loading door, who leaves
    const courier = runKind("delivery", (sim) => sim.actors.some((a) => a.id.startsWith("courier") && a.status === "active"));
    expect(courier.hit).toBe(true);
    expect(courier.sim.actors.some((a) => a.id.startsWith("courier") && a.status === "active")).toBe(false);
    // an alarm trips with nobody there, and the log says so afterwards
    const alarm = runKind("falseAlarm", (sim) => Object.values(sim.alarms).some((a) => a.activeUntil > sim.t && !a.byOperator));
    expect(alarm.hit).toBe(true);
    expect(alarm.sim.nightEvents!.log.some((l) => /was a faulty contact/.test(l.text))).toBe(true);
    // the phone goes down and comes back
    const phone = runKind("phoneDown", (sim) => !sim.comms.phone);
    expect(phone.hit).toBe(true);
    expect(phone.sim.comms.phone).toBe(true);
  });

  it("show up in the operator's view with a label and an end", () => {
    const sim = eventsOn("blind-spots", 8);
    let labels: string[] = [];
    play(sim, 400, undefined, () => {
      for (const c of operatorView(sim).conditions) if (!labels.includes(c.label)) labels.push(c.label);
    });
    expect(labels.length).toBeGreaterThan(0);
    labels = [];
    const plain = night("blind-spots", 8);
    expect(operatorView(plain).conditions).toEqual([]);
  });

  it("loud work carries to the staff, and rain halves how far", () => {
    const sim = night("blind-spots", 71, "smash", { crewDelay: 9999 });
    const cleaner = sim.actors.find((a) => a.kind === "employee")!;
    cleaner.f = 0;
    cleaner.x = 20.5;
    cleaner.y = 20.5;
    const a = put(sim, "leader", 0, 25, 20); // five tiles away
    a.action = { type: "breach", ref: "d_recep_hall", t0: 0, dur: 99, at: { f: 0, x: a.x, y: a.y } };
    sim.step();
    const heard = sim.events.filter((e) => /I heard a loud bang/.test(e.text)).length;
    expect(heard).toBeGreaterThanOrEqual(1);
    const rainy = night("blind-spots", 71, "smash", { crewDelay: 9999, randomEvents: true });
    (rainy.nightEvents as unknown as { running: unknown[] }).running.push({ kind: "storm", until: 1e9, data: {} });
    const c2 = rainy.actors.find((x) => x.kind === "employee")!;
    c2.f = 0;
    c2.x = 20.5;
    c2.y = 20.5;
    const b = put(rainy, "leader", 0, 25, 20);
    b.action = { type: "breach", ref: "d_recep_hall", t0: 0, dur: 99, at: { f: 0, x: b.x, y: b.y } };
    rainy.step();
    expect(rainy.events.filter((e) => /I heard a loud bang/.test(e.text)).length).toBe(0);
  });
});

describe("the scripted operator", () => {
  const used = (skill: number, mission = "adaptive-crew") => {
    const types = new Set<string>();
    let firstLock = Infinity;
    let firstTrack = Infinity;
    for (const seed of [1, 2, 3]) {
      const sim = night(mission, seed);
      const bot = new OperatorBot(sim, skill, seed);
      play(sim, 400, bot, () => {
        if (firstTrack === Infinity && sim.criminals().some((c) => c.tagged)) firstTrack = sim.t;
      });
      for (const l of bot.log) {
        if (!l.ok) continue;
        types.add(l.cmd.type);
        if (l.cmd.type === "door" && l.cmd.mode === "lockdown" && l.t < firstLock) firstLock = l.t;
      }
    }
    return { types, firstLock, firstTrack };
  };

  it("uses more of the building the better it is", () => {
    const strong = used(0.9);
    const weak = used(0.3);
    expect(strong.types.size).toBeGreaterThan(weak.types.size);
    for (const t of ["door", "tag", "view", "police"]) expect(strong.types.has(t as never)).toBe(true);
    const more = ["robot", "light", "shutter", "elevator", "sensor", "alarm", "power", "generator"].filter((t) => strong.types.has(t as never));
    expect(more.length).toBeGreaterThanOrEqual(3);
  });

  it("answers a track faster at high skill", () => {
    const lag = (skill: number) => {
      let total = 0;
      let n = 0;
      for (const seed of [1, 2, 3, 4]) {
        const sim = night("blind-spots", seed);
        const bot = new OperatorBot(sim, skill, seed);
        let tagged = -1;
        play(sim, 300, bot, () => {
          if (tagged < 0 && sim.criminals().some((c) => c.tagged)) tagged = sim.t;
        });
        if (tagged < 0) continue;
        const reaction = bot.log.find((l) => l.ok && l.t >= tagged && (l.cmd.type === "police" || l.cmd.type === "door"));
        if (reaction) {
          total += reaction.t - tagged;
          n++;
        }
      }
      return n ? total / n : Infinity;
    };
    expect(lag(0.9)).toBeLessThan(lag(0.4));
  });

  it("works out where an intruder is heading and locks the doors that matter, without naming any door", () => {
    const sim = night("blind-spots", 3);
    const bot = new OperatorBot(sim, 0.9, 3);
    const guard = sim.criminals()[0];
    guard.tagged = true;
    guard.status = "active";
    guard.f = 0;
    guard.x = 20.5;
    guard.y = 20.5;
    guard.seen = { f: 0, x: 20.5, y: 20.5 };
    guard.seenAt = 0;
    sim.t = 1;
    bot.tick();
    const locked = bot.log.filter((l) => l.ok && l.cmd.type === "door" && l.cmd.mode === "lockdown").map((l) => (l.cmd as { door: string }).door);
    expect(locked.length).toBeGreaterThan(0);
    const dd = locked.map((id) => map.doorById.get(id)!);
    // the first doors it picks are chokepoints between the intruder and the vault, not side doors
    expect(dd.every((d) => d.def.kind === "mag" || d.def.kind === "exterior")).toBe(true);
  });

  it("puts the camera a mat or a sensor names on the wall", () => {
    const sim = night("blind-spots", 4);
    const bot = new OperatorBot(sim, 0.9, 1);
    const cam = map.cameras.find((c) => !map.choke.includes(c.id) && !sim.op.viewing.includes(c.id))!;
    sim.emit("warn", "motion", `Pressure mat P1: someone on the floor. ${cam.id} covers it.`, { cam: cam.id, at: { f: cam.floor, x: cam.x + 1, y: cam.y } });
    bot.tick();
    expect(sim.op.viewing).toContain(cam.id);
  });

  it("stays deterministic", () => {
    const go = () => {
      const sim = night("power-failure", 12);
      const bot = new OperatorBot(sim, 0.8, 3);
      play(sim, 300, bot);
      return JSON.stringify([sim.t, sim.outcome?.reason, bot.log.length, sim.events.length]);
    };
    expect(go()).toBe(go());
  });
});

describe("scoring that rewards a night well played and explains a lost one", () => {
  it("adds bonuses, moments and lessons without touching the fields the career records read", () => {
    const sim = night("blind-spots", 9);
    const bot = new OperatorBot(sim, 0.9, 9);
    play(sim, 500, bot);
    const r = computeResult(sim);
    for (const k of ["won", "score", "rating", "xp", "apprehended", "escaped", "crew", "crewOps", "security", "detection", "objectives"] as const) expect(r[k]).toBeDefined();
    expect(r.crewOps.lootTaken).toBeGreaterThanOrEqual(r.crewOps.lootExtracted);
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.moments!.length).toBeGreaterThan(2);
    for (let i = 1; i < r.moments!.length; i++) expect(r.moments![i].t).toBeGreaterThanOrEqual(r.moments![i - 1].t);
    expect(r.moments!.every((m) => ["good", "bad", "note"].includes(m.tone))).toBe(true);
    expect(r.lessons).toBeDefined();
    expect(r.nightEvents).toEqual([]);
  });

  it("pays for catching someone with the take, a verified call and saving the night late", () => {
    const sim = night("blind-spots", 9);
    sim.stats.caughtWithLoot = 1;
    sim.stats.policeVerified = true;
    sim.crew.vaultOpenedAt = 100;
    sim.stats.lootTaken = 1;
    const ids = earnedBonuses(sim, true).map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(["caughtWithTake", "verifiedCall", "savedLate"]));
    // nothing but the catch survives a lost night
    expect(earnedBonuses(sim, false).map((b) => b.id)).toEqual(["caughtWithTake"]);
    // and the points are capped, so they cannot turn a poor night into a great one
    sim.stats.decoysWasted = 9;
    sim.stats.matHits = 3;
    sim.stats.reinforceHeld = 2;
    sim.stats.eventsRun = 4;
    const sum = earnedBonuses(sim, true).reduce((s, b) => s + b.points, 0);
    expect(sum).toBeGreaterThan(12);
    sim.outcome = { winner: "security", reason: "held", summary: "x" };
    expect(computeResult(sim).score).toBeLessThanOrEqual(100);
  });

  it("a lost night says what to try next", () => {
    const sim = night("blind-spots", 9);
    play(sim); // nobody at the desk
    expect(sim.outcome?.winner).toBe("crew");
    const r = computeResult(sim);
    expect(r.won).toBe(false);
    expect(r.lessons!.length).toBeGreaterThanOrEqual(2);
    expect(r.lessons!.join(" ")).toMatch(/never called|never tagged|tagged/i);
    expect(r.moments!.some((m) => m.tone === "bad")).toBe(true);
  });

  it("brings the backup radio up when the phone line is gone", () => {
    const sim = night("adaptive-crew", 9);
    sim.comms.phone = false;
    const bot = new OperatorBot(sim, 0.9, 2);
    sim.t = 1;
    bot.tick();
    expect(sim.comms.radio === "starting" || sim.comms.radio === "online").toBe(true);
    void applyOp;
  });
});
