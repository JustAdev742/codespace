import { describe, expect, it } from "vitest";
import { getMap, idx } from "../src/sim/map/build";
import { Sim } from "../src/sim/sim";
import { testConfig } from "../src/sim/missions";
import { operatorView, crewView } from "../src/sim/views";
import { actionCheck, startAction } from "../src/sim/actions";
import {
  checkPrep,
  DEPLOY_CATALOG,
  EMPTY_PREP,
  placementError,
  prepLimits,
  updateDeploys,
  type PrepPlan,
} from "../src/sim/prep";
import type { MatchConfig } from "../src/sim/config";
import type { Actor } from "../src/sim/state";

const map = getMap();

function floorTile(roomId: string, n = 0): { f: 0 | 1; x: number; y: number } {
  const room = map.roomById.get(roomId)!;
  const free = room.tiles.filter((i) => !map.floors[room.floor].solid[i]);
  const i = free[n];
  return { f: room.floor, x: i % map.W, y: Math.floor(i / map.W) };
}

function sim(prep: PrepPlan | undefined, over: Partial<MatchConfig> = {}): Sim {
  return new Sim(testConfig({ seed: 77, crewDelay: 9999, prep, ...over }));
}

/** Put a crew member on a tile, awake, moving at a given speed (the tick that follows will not move them). */
function stand(s: Sim, role: string, at: { f: 0 | 1; x: number; y: number }, speed = 0): Actor {
  const a = s.criminals().find((c) => c.role === role)!;
  a.status = "active";
  a.f = at.f;
  a.x = at.x + 0.5;
  a.y = at.y + 0.5;
  a.speed = speed;
  a.enteredAt = 1;
  return a;
}

describe("pre-shift plan: validation", () => {
  const cfg = testConfig({ seed: 1 });
  const limits = prepLimits(cfg);

  it("accepts an empty plan and a plan inside its budget", () => {
    expect(checkPrep(EMPTY_PREP, limits).ok).toBe(true);
    const plan: PrepPlan = { wall: [], doors: {}, deploy: [{ kind: "sensor", ...floorTile("hall") }, { kind: "mat", ...floorTile("corridor") }] };
    expect(checkPrep(plan, limits).ok).toBe(true);
  });

  it("refuses a plan over budget, over the limit of one item, with an unknown item or too many lockdowns", () => {
    const sensors = Array.from({ length: 5 }, (_, i) => ({ kind: "sensor" as const, ...floorTile("hall", i) }));
    expect(checkPrep({ wall: [], doors: {}, deploy: sensors }, limits).errors.join(" ")).toMatch(/At most 4/);
    const spend = Array.from({ length: 4 }, (_, i) => ({ kind: "reinforce" as const, f: 1 as const, x: 25, y: 3, door: "d_stairs_b1_n" + i }));
    expect(checkPrep({ wall: [], doors: {}, deploy: spend }, limits).ok).toBe(false);
    const unknown = { wall: [], doors: {}, deploy: [{ kind: "claymore" as never, f: 0 as const, x: 1, y: 1 }] };
    expect(checkPrep(unknown, limits).ok).toBe(false);
    const doors = Object.fromEntries(map.doors.filter((d) => d.def.kind === "mag").slice(0, limits.lockdowns + 1).map((d) => [d.id, "lockdown" as const]));
    expect(checkPrep({ wall: [], doors, deploy: [] }, limits).errors.join(" ")).toMatch(/lockdown/);
    expect(checkPrep({ wall: new Array(10).fill("C01"), doors: {}, deploy: [] }, limits).ok).toBe(false);
  });

  it("gives no budget in the tutorial and more on easier nights", () => {
    expect(prepLimits(testConfig({ tutorial: true })).budget).toBe(0);
    expect(prepLimits(testConfig({ difficulty: "recruit" })).budget).toBeGreaterThan(prepLimits(testConfig({ difficulty: "elite" })).budget);
  });

  it("checks where things go", () => {
    const wall = { kind: "mat" as const, f: 0 as const, x: 0, y: 0 };
    expect(placementError(map, wall)).not.toBeNull();
    expect(placementError(map, { kind: "mat", ...floorTile("hall") })).toBeNull();
    expect(placementError(map, { kind: "mat", f: 0, x: -3, y: 4 })).not.toBeNull();
    expect(placementError(map, { kind: "reinforce", f: 0, x: 1, y: 1 })).not.toBeNull();
    expect(placementError(map, { kind: "reinforce", f: 1, x: 40, y: 12, door: "v_vault" })).toBeNull();
    // a decoy goes on a wall beside a room, not in the middle of nowhere
    expect(placementError(map, { kind: "decoy", f: 0, x: 19, y: 27 })).not.toBeNull();
    expect(placementError(map, { kind: "decoy", f: 0, x: 9, y: 16 })).toBeNull();
  });

  it("the simulation ignores a plan that fails the check, says so, and plays the building as it was", () => {
    const bad: PrepPlan = { wall: [], doors: { d_main: "lockdown" }, deploy: Array.from({ length: 4 }, () => ({ kind: "reinforce" as const, f: 0 as const, x: 19, y: 26, door: "d_main" })) };
    const s = sim(bad);
    expect(s.deploys.length).toBe(0);
    expect(s.doors[map.doorById.get("d_main")!.index].mode).not.toBe("lockdown");
    expect(s.events.some((e) => /Pre-shift plan ignored/.test(e.text))).toBe(true);
    // a plan nobody could read does not crash the match
    expect(() => sim({ wall: "no", doors: null, deploy: 5 } as never)).not.toThrow();
  });
});

describe("pre-shift plan: what it does", () => {
  it("sets starting door modes and the wall", () => {
    const s = sim({ wall: ["C20", "C17", "nope", "C01"], doors: { d_vault_entry: "lockdown", d_records: "open", s_hall: "lockdown" }, deploy: [] });
    expect(s.doors[map.doorById.get("d_vault_entry")!.index].mode).toBe("lockdown");
    expect(s.doors[map.doorById.get("d_records")!.index].mode).toBe("open");
    // shutters have their own controls
    expect(s.doors[map.doorById.get("s_hall")!.index].mode).not.toBe("lockdown");
    expect(s.op.viewing).toEqual(["C20", "C17", "C01"]);
    expect(s.events.some((e) => /Pre-shift plan in place/.test(e.text))).toBe(true);
  });

  it("shows every item in the operator's view and nothing of the crew's side in the crew's", () => {
    const s = sim({
      wall: [],
      doors: {},
      deploy: [
        { kind: "sensor", ...floorTile("hall") },
        { kind: "mat", ...floorTile("corridor") },
        { kind: "decoy", f: 0, x: 9, y: 16 },
        { kind: "reinforce", f: 1, x: 40, y: 12, door: "v_vault" },
      ],
    }, { difficulty: "recruit" });
    const v = operatorView(s);
    expect(v.deploys.map((d) => d.kind).sort()).toEqual(["decoy", "mat", "reinforce", "sensor"]);
    for (const d of v.deploys) expect(d.firedAt).toBeNull();
    expect(v.deploys.find((d) => d.kind === "reinforce")!.door).toBe("v_vault");
    // a decoy is not one of the building's cameras on the operator's own list
    expect(v.cams.length).toBe(map.cameras.length);
    const cv = JSON.stringify(crewView(s, s.criminals()[0].id));
    expect(cv).not.toMatch(/mat|reinforce|deploy/i);
  });

  it("a sensor raises motion in its room for anyone moving fast, and stays quiet for someone creeping", () => {
    const at = floorTile("hall");
    const s = sim({ wall: [], doors: {}, deploy: [{ kind: "sensor", ...at }] });
    stand(s, "leader", at, 0.8);
    updateDeploys(s);
    expect(s.events.some((e) => /Motion sensor S1/.test(e.text))).toBe(false);
    stand(s, "leader", at, 1.6);
    updateDeploys(s);
    expect(s.events.some((e) => /Motion sensor S1: Banking Hall/.test(e.text))).toBe(true);
    expect(s.stats.sensorHits).toBe(1);
    expect(operatorView(s).deploys[0].firedAt).not.toBeNull();
    // it dies with the power zone, like the building's own
    const s2 = sim({ wall: [], doors: {}, deploy: [{ kind: "sensor", ...at }] });
    s2.zones.L0W.grid = false;
    stand(s2, "leader", at, 2);
    updateDeploys(s2);
    expect(s2.events.some((e) => /Motion sensor S1/.test(e.text))).toBe(false);
  });

  it("a mat pinpoints whoever steps on it, points at a camera and leaves a contact to act on", () => {
    const at = floorTile("hall", 5);
    const s = sim({ wall: [], doors: {}, deploy: [{ kind: "mat", ...at }] });
    const crew = stand(s, "scout", { f: at.f, x: at.x + 3, y: at.y }, 0.3);
    updateDeploys(s);
    expect(s.contacts.length).toBe(0);
    crew.x = at.x + 0.6;
    crew.y = at.y + 0.5;
    updateDeploys(s);
    const ev = s.events.find((e) => /Pressure mat P1/.test(e.text))!;
    expect(ev).toBeTruthy();
    expect(ev.at).toBeTruthy();
    expect(Math.abs(ev.at!.x - crew.x)).toBeLessThan(0.01);
    expect(s.contacts.some((c) => c.source === "Pressure mat P1")).toBe(true);
    expect(s.stats.matHits).toBe(1);
    // it re-arms after a few seconds, not every tick
    updateDeploys(s);
    expect(s.events.filter((e) => /Pressure mat P1/.test(e.text)).length).toBe(1);
    const v = operatorView(s);
    expect(v.contacts.some((c) => c.source === "Pressure mat P1")).toBe(true);
  });

  it("the crew never learns of a mat, but sees a sensor and a plate when they are in view", () => {
    const hall = floorTile("hall", 3);
    const s = sim({ wall: [], doors: {}, deploy: [{ kind: "mat", ...floorTile("hall", 9) }, { kind: "sensor", ...hall }, { kind: "reinforce", f: 0, x: 19, y: 22, door: "d_inner_lobby" }] }, { ai: { ...testConfig().ai, intel: 0 } });
    // a member standing in the room, awake, looking around
    const a = stand(s, "leader", { f: hall.f, x: hall.x + 1, y: hall.y + 1 });
    const team = s.crew;
    team["perceive"](a, false);
    expect(team.k.sensorRooms.size).toBe(1);
    const mind = JSON.stringify([...team.k.sensorRooms]) + JSON.stringify(team.k.reinforced.size);
    expect(mind).not.toMatch(/mat/i);
    // the plate on the inner lobby doors is in plain sight from the hall side
    const door = map.doorById.get("d_inner_lobby")!;
    const near = stand(s, "technician", { f: 0, x: Math.floor(door.cx), y: door.horizontal ? Math.floor(door.cy) - 2 : Math.floor(door.cy) });
    team["perceive"](near, false);
    expect(team.k.reinforced.has(door.index)).toBe(true);
  });

  it("reinforcing a door makes forcing and hacking it take twice as long, and cracking a vault door half as long again", () => {
    const door = map.doorById.get("d_vault_entry")!;
    const inFront = { f: 1 as const, x: 32, y: 11 };
    const plain = sim({ wall: [], doors: {}, deploy: [] });
    const plated = sim({ wall: [], doors: {}, deploy: [{ kind: "reinforce", f: 1, x: 32, y: 10, door: door.id }] });
    for (const s of [plain, plated]) s.doors[door.index].mode = "lockdown";
    const dur = (s: Sim, role: string, type: "breach" | "hack") => {
      stand(s, role, inFront);
      const c = actionCheck(s, s.criminals().find((x) => x.role === role)!, { type, ref: door.id });
      expect(c.ok).toBe(true);
      return c.ok ? c.dur : 0;
    };
    expect(dur(plated, "leader", "breach")).toBeCloseTo(dur(plain, "leader", "breach") * 2, 5);
    expect(dur(plated, "technician", "hack")).toBeCloseTo(dur(plain, "technician", "hack") * 2, 5);
    // a door that is not plated is untouched
    const other = map.doorById.get("d_vault_service")!;
    expect(plated.deploys.some((d) => d.door === other.id)).toBe(false);
    // the vault door too, by half
    const vault = sim({ wall: [], doors: {}, deploy: [{ kind: "reinforce", f: 1, x: 40, y: 12, door: "v_vault" }] });
    const base = sim({ wall: [], doors: {}, deploy: [] });
    const drill = (s: Sim) => {
      const t = stand(s, "technician", { f: 1, x: 39, y: 11 });
      const c = actionCheck(s, t, { type: "crackVault", ref: "v_vault" });
      return c.ok ? c.dur : 0;
    };
    expect(drill(vault)).toBeCloseTo(drill(base) * 1.5, 5);
    // and the operator hears when it first holds
    const t = stand(plated, "leader", inFront);
    expect(startAction(plated, t, { type: "breach", ref: door.id }).ok).toBe(true);
    expect(plated.events.some((e) => /Reinforced door under attack/.test(e.text))).toBe(true);
    expect(operatorView(plated).deploys.find((d) => d.kind === "reinforce")!.firedAt).not.toBeNull();
  });

  it("crews that see a decoy believe it is a camera, plan around it, and waste kit on it", () => {
    const wall = { f: 0 as const, x: 9, y: 16 };
    const withDecoy = sim({ wall: [], doors: {}, deploy: [{ kind: "decoy", ...wall }] }, { ai: { ...testConfig().ai, intel: 1 } });
    const without = sim(undefined, { ai: { ...testConfig().ai, intel: 1 } });
    const id = withDecoy.decoyCams[0].id;
    // it enters their knowledge as a camera and puts risk on the tiles in front of it
    expect(withDecoy.crew.k.knownCams.has(id)).toBe(true);
    expect(withDecoy.map.cameraById.has(id)).toBe(false);
    const total = (s: Sim) => s.crew.k.risk[0].reduce((a, b) => a + b, 0);
    expect(total(withDecoy)).toBeGreaterThan(total(without));
    // it shows in the crew's own list of cameras like any other
    expect(crewView(withDecoy, withDecoy.criminals()[0].id).cams.some((c) => c.id === id)).toBe(true);
    // the technician loops it: the device is spent and the operator is told someone is there
    const cam = withDecoy.decoyCams[0];
    const tech = stand(withDecoy, "technician", { f: 0, x: Math.floor(cam.x) + 1, y: Math.floor(cam.y) });
    const loops = tech.equipment.loop ?? 0;
    expect(startAction(withDecoy, tech, { type: "loopCam", ref: id }).ok).toBe(true);
    for (let i = 0; i < 90 && tech.action; i++) withDecoy.step();
    expect(tech.equipment.loop).toBe(loops - 1);
    expect(withDecoy.stats.decoysWasted).toBe(1);
    expect(withDecoy.events.some((e) => e.sev === "alert" && /Decoy housing X1/.test(e.text))).toBe(true);
    expect(withDecoy.contacts.some((c) => /Decoy/.test(c.source))).toBe(true);
    // and the crew now knows it is a dummy and stops planning around it
    expect(withDecoy.crew.k.decoys.has(id)).toBe(true);
    expect(withDecoy.crew.k.knownCams.has(id)).toBe(false);
  });

  it("a decoy is not a camera for the operator: nothing to watch, nothing to reboot", () => {
    const s = sim({ wall: [], doors: {}, deploy: [{ kind: "decoy", f: 0, x: 9, y: 16 }] });
    const id = s.decoyCams[0].id;
    expect(operatorView(s).cams.some((c) => c.id === id)).toBe(false);
    expect(s.camById(id)).toBeTruthy();
  });

  it("a tapped recorder lists every real camera, so the technician spots the dummy at once", () => {
    const s = sim({ wall: [], doors: {}, deploy: [{ kind: "decoy", f: 0, x: 9, y: 16 }] }, { ai: { ...testConfig().ai, intel: 1 } });
    const id = s.decoyCams[0].id;
    expect(s.crew.k.knownCams.has(id)).toBe(true);
    s.network.tapped = true;
    for (const m of s.criminals()) m.status = "active";
    for (let i = 0; i < 30; i++) s.step();
    expect(s.crew.k.decoys.has(id)).toBe(true);
  });

  it("every item is deterministic: the same plan plays the same night", () => {
    const plan: PrepPlan = { wall: ["C20"], doors: {}, deploy: [{ kind: "sensor", ...floorTile("hall") }, { kind: "mat", ...floorTile("corridor") }, { kind: "decoy", f: 0, x: 9, y: 16 }] };
    const go = () => {
      const s = new Sim(testConfig({ seed: 5, prep: plan }));
      for (let i = 0; i < 1500 && !s.outcome; i++) s.step();
      return JSON.stringify([s.t, s.events.length, s.stats.matHits, s.stats.sensorHits, s.criminals().map((c) => [c.x.toFixed(2), c.y.toFixed(2)])]);
    };
    expect(go()).toBe(go());
  });
});

describe("pre-shift plan: the catalogue", () => {
  it("keeps its names and shapes", () => {
    expect(DEPLOY_CATALOG.map((c) => c.kind)).toEqual(["sensor", "mat", "decoy", "reinforce"]);
    for (const c of DEPLOY_CATALOG) {
      expect(c.cost).toBeGreaterThan(0);
      expect(c.max).toBeGreaterThan(0);
    }
    // the planner's index into the map
    expect(idx(1, 1)).toBe(52 + 1);
  });
});
