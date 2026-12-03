import { describe, expect, it } from "vitest";
import { getMap, idx, T_FLOOR, T_OUTDOOR } from "../src/sim/map/build";
import { Navigator, pathLength } from "../src/sim/nav";
import { losClear } from "../src/sim/geom";
import { Sim } from "../src/sim/sim";
import { applyOp } from "../src/sim/operator";
import { OperatorBot } from "../src/sim/opbot";
import { campaignConfig, endlessConfig, endlessNight, MISSIONS, testConfig } from "../src/sim/missions";
import { computeResult, evaluateObjectives } from "../src/sim/scoring";
import { crewView, operatorView } from "../src/sim/views";
import { describeProfile, emptyProfile, sanitizeProfile } from "../src/sim/crew/memory";
import { availableActions, startAction } from "../src/sim/actions";
import type { FloorId } from "../src/sim/types";
import { frameAt, replayPos } from "../src/sim/replay";
import { crewTension, opTension } from "../src/client/lib/tension";

const map = getMap();
const openCosts = { door: () => 1, portal: () => 0, vent: () => Infinity };

function run(sim: Sim, seconds: number, bot?: OperatorBot) {
  const end = sim.t + seconds;
  while (sim.t < end && !sim.outcome) {
    bot?.tick();
    sim.step();
  }
}

describe("building map", () => {
  it("every room is reachable from the street with doors open", () => {
    const nav = new Navigator(map);
    for (const room of map.rooms) {
      const fl = map.floors[room.floor];
      const tile = room.tiles.find((i) => !fl.solid[i])!;
      const p = nav.find(0, 19.5, 29.5, room.floor, tile % map.W, Math.floor(tile / map.W), openCosts);
      expect(p, `room ${room.id}`).not.toBeNull();
    }
  });

  it("every door connects two different walkable tiles", () => {
    for (const d of map.doors) {
      expect(d.sides.length, d.id).toBe(2);
      const fl = map.floors[d.floor];
      for (const [x, y] of d.def.tiles) expect(fl.door[idx(x, y)], d.id).toBe(d.index);
    }
  });

  it("cameras sit inside the grid and every interact point has a reachable access tile", () => {
    for (const c of map.cameras) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x).toBeLessThanOrEqual(map.W);
      expect(c.y).toBeLessThanOrEqual(map.H);
    }
    const nav = new Navigator(map);
    for (const it of map.interacts) {
      const ok = it.access.some((a) => nav.find(0, 19.5, 29.5, it.floor, a % map.W, Math.floor(a / map.W), openCosts) !== null);
      expect(ok, it.id).toBe(true);
    }
  });

  it("offers several independent entry routes", () => {
    expect(map.entries.length).toBeGreaterThanOrEqual(5);
    const outdoorFloor = map.floors[0].tile.filter((t) => t === T_OUTDOOR).length;
    expect(outdoorFloor).toBeGreaterThan(50);
    expect(map.floors[1].tile.filter((t) => t === T_FLOOR).length).toBeGreaterThan(400);
  });
});

describe("pathfinding", () => {
  const nav = new Navigator(map);
  it("finds a cross-floor route from the street to the vault", () => {
    const p = nav.find(0, 19.5, 29.5, 1, 40, 20, openCosts)!;
    expect(p).not.toBeNull();
    expect(p.some((s) => s.kind === "portal")).toBe(true);
    expect(pathLength(p)).toBeGreaterThan(30);
  });

  it("treats impassable doors as walls", () => {
    // every door blocked: the vault cannot be reached from outside
    const p = nav.find(0, 19.5, 29.5, 1, 40, 20, { door: () => Infinity, portal: () => 0, vent: () => Infinity });
    expect(p).toBeNull();
  });

  it("uses vents only when allowed", () => {
    const v = map.vents[0];
    const withVent = nav.find(v.a.f as FloorId, v.a.x, v.a.y, v.b.f as FloorId, v.b.x, v.b.y, { door: () => Infinity, portal: () => Infinity, vent: () => 1 });
    expect(withVent?.some((s) => s.kind === "vent")).toBe(true);
  });
});

describe("line of sight", () => {
  it("walls block and open doors do not", () => {
    // reception (x 1-8) to hall (x 10+) through the glass door at (9,17)
    const throughDoorOpen = losClear(map, 0, 7.5, 17.5, 11.5, 17.5, () => false);
    const throughDoorShut = losClear(map, 0, 7.5, 17.5, 11.5, 17.5, () => true);
    const throughWall = losClear(map, 0, 7.5, 14.5, 11.5, 14.5, () => false);
    expect(throughDoorOpen).toBe(true);
    expect(throughDoorShut).toBe(false);
    expect(throughWall).toBe(false);
  });
});

describe("building systems", () => {
  it("mag-locks fail safe on power loss, the vault fails secure", () => {
    const sim = new Sim(testConfig({ seed: 3 }));
    const stairs = map.doorById.get("d_stairs_b1_s")!.index;
    const vault = map.doorById.get("v_vault")!.index;
    expect(applyOp(sim, { type: "door", door: "d_stairs_b1_s", mode: "lockdown" }).ok).toBe(true);
    expect(sim.doorLocked(stairs)).toBe(true);
    sim.zones.B1C.grid = false;
    expect(sim.doorLocked(stairs)).toBe(false);
    expect(sim.doorLocked(vault)).toBe(true);
  });

  it("enforces the lockdown capacity", () => {
    const sim = new Sim(testConfig({ seed: 4 }));
    const cap = sim.res.lockCap;
    const doors = map.doors.filter((d) => d.def.kind === "mag" && !d.id.startsWith("d_sec") && d.def.mode !== "lockdown").map((d) => d.id);
    let ok = 0;
    for (const id of doors) if (applyOp(sim, { type: "door", door: id, mode: "lockdown" }).ok) ok++;
    expect(sim.lockdownCount()).toBeLessThanOrEqual(cap);
    expect(ok).toBeLessThan(doors.length);
  });

  it("rejects systems the mission has not enabled", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 1 }));
    const r = applyOp(sim, { type: "generator", on: true });
    expect(r.ok).toBe(false);
  });

  it("a verified police call is faster than an unverified one", () => {
    const a = new Sim(testConfig({ seed: 5 }));
    applyOp(a, { type: "police" });
    const b = new Sim(testConfig({ seed: 5 }));
    b.criminals()[0].tagged = true;
    applyOp(b, { type: "police" });
    expect(b.police.eta).toBeLessThan(a.police.eta);
  });

  it("generator restores critical power after a cut", () => {
    const sim = new Sim(testConfig({ seed: 6 }));
    sim.zones.B1S.grid = false;
    expect(sim.powered("B1S")).toBe(false);
    expect(applyOp(sim, { type: "generator", on: true }).ok).toBe(true);
    run(sim, 8);
    expect(sim.gen.state).toBe("running");
    expect(sim.powered("B1S")).toBe(true);
  });

  it("a looped camera is invisible to the operator until the recorder reboots", () => {
    const sim = new Sim(testConfig({ seed: 7 }));
    const ci = map.cameraById.get("C20")!.index;
    sim.cams[ci].looped = true;
    sim.cams[ci].frozen = [];
    const v = operatorView(sim);
    expect(JSON.stringify(v.cams[ci])).not.toContain("looped");
    applyOp(sim, { type: "nvrReboot" });
    expect(sim.cams[ci].looped).toBe(false);
    expect(sim.stats.loopsFound).toBe(1);
  });
});

describe("detection", () => {
  it("a watched camera identifies an intruder standing in its view", () => {
    const sim = new Sim(testConfig({ seed: 8, crewDelay: 9999 }));
    const a = sim.criminals()[0];
    a.status = "active";
    // stand in the lit lift lobby in front of C17
    a.f = 1;
    a.x = 27.5;
    a.y = 11.5;
    applyOp(sim, { type: "view", cams: ["C17"], focus: "C17" });
    run(sim, 6);
    expect(a.tagged).toBe(true);
    expect(sim.stats.firstDetectionAt).not.toBeNull();
  });

  it("an unwatched camera raises motion but never identifies", () => {
    const sim = new Sim(testConfig({ seed: 9, crewDelay: 9999 }));
    const a = sim.criminals()[0];
    a.status = "active";
    a.f = 1;
    a.x = 27.5;
    a.y = 11.5;
    a.path = [{ f: 1, x: 28, y: 11, kind: "walk", ref: -1 }];
    a.pathI = 0;
    applyOp(sim, { type: "view", cams: ["C01"], focus: "C01" });
    run(sim, 6);
    expect(a.tagged).toBe(false);
  });

  it("shows a glass door shut until someone is in the doorway, though it never blocks sight", () => {
    const sim = new Sim(testConfig({ seed: 12, crewDelay: 9999 }));
    const di = map.doorById.get("d_inner_lobby")!.index;
    expect(operatorView(sim).doors[di].open).toBe(false);
    expect(sim.doorOpaque(di)).toBe(false);
    sim.doors[di].openUntil = sim.t + 1;
    expect(operatorView(sim).doors[di].open).toBe(true);
  });

  it("the operator view only shows people on open feeds", () => {
    const sim = new Sim(testConfig({ seed: 10, crewDelay: 9999 }));
    const a = sim.criminals()[0];
    a.status = "active";
    a.f = 1;
    a.x = 27.5;
    a.y = 11.5;
    applyOp(sim, { type: "view", cams: ["C01"], focus: "C01" });
    sim.step();
    expect(operatorView(sim).actors.find((x) => x.id === a.id)).toBeUndefined();
    applyOp(sim, { type: "view", cams: ["C17"], focus: "C17" });
    sim.step();
    expect(operatorView(sim).actors.find((x) => x.id === a.id)).toBeDefined();
  });
});

describe("crew AI", () => {
  it("runs a complete heist against an absent operator and escapes with loot", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 11 }));
    run(sim, 400);
    expect(sim.outcome?.winner).toBe("crew");
    expect(sim.stats.lootExtracted).toBeGreaterThanOrEqual(2);
  });

  it("is deterministic for a given seed", () => {
    const go = () => {
      const sim = new Sim(campaignConfig("power-failure", { difficulty: "veteran", unlocks: [], memory: null, seed: 12 }));
      const bot = new OperatorBot(sim, 0.6, 3);
      run(sim, 600, bot);
      return { o: sim.outcome, t: sim.t, ev: sim.events.length, x: sim.criminals().map((c) => `${c.x.toFixed(3)},${c.y.toFixed(3)}`) };
    };
    expect(go()).toEqual(go());
  });

  it("only knows the cameras its recon and its own eyes give it", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 13 }));
    const known = sim.crew.k.knownCams.size;
    expect(known).toBeLessThan(map.cameras.length);
    const v = crewView(sim, sim.criminals()[0].id);
    // without a network tap the crew cannot know which feeds are being watched
    expect(v.cams.every((c) => c.watched === null)).toBe(true);
  });

  it("plays out every campaign mission against a competent operator without errors", () => {
    for (const m of MISSIONS) {
      const sim = new Sim(campaignConfig(m.id, { difficulty: "operator", unlocks: [], memory: null, seed: 20 + m.index }));
      const bot = new OperatorBot(sim, 0.7, 5);
      run(sim, m.duration + 5, bot);
      expect(sim.outcome, m.id).not.toBeNull();
      const r = computeResult(sim);
      expect(r.objectives.length).toBe(m.objectives.length);
      expect(["S", "A", "B", "C", "D"]).toContain(r.rating);
    }
  });

  it("learns the operator's habits and carries them between nights", () => {
    const cfg = campaignConfig("adaptive-crew", { difficulty: "operator", unlocks: [], memory: null, seed: 30 });
    cfg.memory = emptyProfile();
    const sim = new Sim(cfg);
    const bot = new OperatorBot(sim, 0.9, 1);
    run(sim, cfg.duration + 5, bot);
    const mem = sanitizeProfile(JSON.parse(JSON.stringify(sim.memory)));
    expect(mem.nights).toBe(1);
    expect(mem.samples).toBeGreaterThan(0);
    expect(Object.keys(mem.camWatch).length).toBeGreaterThan(0);
    const lines = describeProfile(mem, (id) => id);
    expect(lines.length).toBeGreaterThan(0);
    // the next night starts from that memory
    const next = campaignConfig("adaptive-crew", { difficulty: "operator", unlocks: [], memory: mem, seed: 31 });
    const sim2 = new Sim(next);
    expect(sim2.memory.nights).toBe(1);
  });

  it("memory changes the plan: a camera believed watched raises route cost", () => {
    const base = campaignConfig("adaptive-crew", { difficulty: "operator", unlocks: [], memory: emptyProfile(), seed: 40 });
    const scared = emptyProfile();
    for (const c of map.cameras) scared.camWatch[c.id] = 0.95;
    const a = new Sim(base);
    const b = new Sim({ ...base, memory: scared });
    const ra = a.crew.k.risk[1].reduce((s, v) => s + v, 0);
    const rb = b.crew.k.risk[1].reduce((s, v) => s + v, 0);
    expect(rb).toBeGreaterThan(ra);
  });

  it("sanitizes corrupted memory", () => {
    const m = sanitizeProfile({ camWatch: { C01: 7, C02: "x" }, nights: -4, responseLatency: "bad" });
    expect(m.camWatch.C01).toBeLessThanOrEqual(1);
    expect(m.camWatch.C02).toBeUndefined();
    expect(m.nights).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(m.responseLatency)).toBe(true);
  });
});

describe("actions", () => {
  it("validates crew actions against position and role", () => {
    const sim = new Sim(testConfig({ seed: 50, crewDelay: 9999 }));
    const tech = sim.criminals().find((c) => c.role === "technician")!;
    tech.status = "active";
    expect(startAction(sim, tech, { type: "crackVault", ref: "v_vault" }).ok).toBe(false);
    // put the technician at the vault door
    tech.f = 1;
    tech.x = 39.5;
    tech.y = 11.5;
    const acts = availableActions(sim, tech);
    expect(acts.some((x) => x.type === "crackVault")).toBe(true);
    expect(startAction(sim, tech, { type: "crackVault", ref: "v_vault" }).ok).toBe(true);
  });
});

describe("modes and scoring", () => {
  it("endless nights escalate", () => {
    const n1 = endlessNight(1, 99);
    const n6 = endlessNight(6, 99);
    expect(n6.crew.length).toBeGreaterThan(n1.crew.length);
    expect(n6.crew[0]).toBe("leader");
    expect(new Set(n6.crew).size).toBe(n6.crew.length);
    const cfg = endlessConfig(6, 99, { difficulty: "operator", unlocks: [], memory: null });
    expect(cfg.ai.intel).toBeGreaterThan(endlessConfig(1, 99, { difficulty: "operator", unlocks: [], memory: null }).ai.intel);
  });

  it("live objectives update during play", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 60 }));
    const o = evaluateObjectives(sim, false);
    expect(o.find((x) => x.id === "protect")!.state).toBe("pending");
    expect(o.find((x) => x.id === "verifiedCall")!.state).toBe("pending");
    applyOp(sim, { type: "police" });
    expect(evaluateObjectives(sim, false).find((x) => x.id === "verifiedCall")!.state).toBe("failed");
  });
});

describe("night replay", () => {
  const play = () => {
    const sim = new Sim(campaignConfig("power-failure", { difficulty: "operator", unlocks: [], memory: null, seed: 31 }));
    const bot = new OperatorBot(sim, 0.6, 5);
    run(sim, 900, bot);
    return { sim, r: computeResult(sim) };
  };

  it("records one frame a second of everyone, the doors and the night's marks", () => {
    const { sim, r } = play();
    const rp = r.replay!;
    expect(rp).toBeDefined();
    expect(rp.frames.length).toBeGreaterThan(sim.t / rp.step - 3);
    expect(rp.frames.length).toBeLessThan(sim.t / rp.step + 3);
    for (const fr of rp.frames) {
      expect(fr.d.length).toBe(map.doors.length);
      expect(fr.a.length % 4).toBe(0);
      expect(fr.a.length / 4).toBeLessThanOrEqual(rp.actors.length);
    }
    // every crew member that went in is on the record
    for (const c of sim.criminals()) if (c.status !== "staging") expect(rp.actors.some((a) => a.id === c.id && a.kind === "crew")).toBe(true);
    // frames are in time order and the last one is the end of the night
    for (let i = 1; i < rp.frames.length; i++) expect(rp.frames[i].t).toBeGreaterThan(rp.frames[i - 1].t);
    expect(rp.frames[rp.frames.length - 1].t).toBeCloseTo(sim.t, 0);
    // the bot acted and alerts fired, and both show up as marks
    expect(rp.marks.some((m) => m.kind === "op")).toBe(true);
    expect(rp.marks.some((m) => m.kind !== "op")).toBe(true);
    // small enough to send to every player at the end of an online match
    expect(JSON.stringify(rp).length).toBeLessThan(120_000);
  });

  it("puts people where the simulation had them, between frames too", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 8 }));
    run(sim, 120);
    const rp = computeResult(sim).replay!;
    const last = rp.frames[rp.frames.length - 1];
    rp.actors.forEach((a, i) => {
      const actor = sim.actors.find((x) => x.id === a.id)!;
      const p = replayPos(rp, i, last.t);
      if (!p) return;
      expect(p.f).toBe(actor.f);
      expect(Math.abs(p.x - actor.x)).toBeLessThan(0.06);
      expect(Math.abs(p.y - actor.y)).toBeLessThan(0.06);
    });
    // halfway between two frames lands between the two positions
    const k = Math.floor(rp.frames.length / 2);
    const mid = (rp.frames[k].t + rp.frames[k + 1].t) / 2;
    expect(frameAt(rp, mid)).toBe(k);
  });

  it("is the same for the same seed", () => {
    expect(JSON.stringify(play().r.replay)).toBe(JSON.stringify(play().r.replay));
  });
});

describe("tension", () => {
  it("rises from a quiet building to a crew on camera with the loot", () => {
    const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 4 }));
    run(sim, 2);
    const quiet = opTension(operatorView(sim));
    expect(quiet).toBeLessThan(0.3);
    const v = operatorView(sim);
    const hot = opTension({ ...v, alarms: v.alarms.map((a, i) => (i === 0 ? { ...a, active: true } : a)) });
    expect(hot).toBeGreaterThan(0.55);
    const loot = opTension({
      ...v,
      actors: [{ id: "x", kind: "person", look: "crew", f: 0, x: 1, y: 1, facing: 0, moving: true, running: true, flashlight: false, tagged: true, label: "", feeds: [], busy: null, loot: 1, detect: 1, crouch: false }],
    });
    expect(loot).toBeGreaterThan(hot);
    const crew = crewTension(crewView(sim, sim.criminals()[0].id));
    expect(crew).toBeGreaterThan(0);
    expect(crew).toBeLessThan(0.6);
  });
});
