// The planner's rules (client/screens/prepLogic.ts): what a camera wall covers,
// where equipment may go, the auto-plan, and the remembered plan.

import { beforeEach, describe, expect, it } from "vitest";
import { campaignConfig, endlessConfig, MISSIONS } from "../src/sim/missions";
import { getMap } from "../src/sim/map/build";
import { MAP_LIST } from "../src/sim/maps";
import { DEPLOY_CATALOG, checkPrep, placementError, prepLimits } from "../src/sim/prep";
import { Sim } from "../src/sim/sim";
import { chaptersOf } from "../src/client/screens/chapters";
import {
  autoPlan,
  camTiles,
  controllableDoors,
  coverage,
  defaultFeeds,
  emptyDraft,
  loadPlan,
  nearestSite,
  savePlan,
  siteInRoom,
  siteOk,
  toPlan,
  type Draft,
} from "../src/client/screens/prepLogic";

const progress = { difficulty: "operator" as const, unlocks: [], memory: null, seed: 7 };
// night 1 of an endless run is always in the original bank; later nights move between buildings
const night = () => endlessConfig(1, 12345, progress);
// a config without a building plays whichever was drawn last, so each is named outright here as the app does
const mapOf = (cfg: { mapId?: string }) => getMap(cfg.mapId ?? "meridian");
const named = <T extends { mapId?: string }>(cfg: T): T => ({ ...cfg, mapId: cfg.mapId ?? "meridian" });

// a minimal localStorage for the remembered plan
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  };
});

describe("camera coverage", () => {
  const map = getMap("meridian");
  const cfg = night();

  it("sees tiles inside each camera's range, on its own floor", () => {
    for (const c of map.cameras) {
      const tiles = camTiles(map, c.id);
      expect(tiles.length).toBeGreaterThan(0);
      for (const i of tiles.slice(0, 40)) expect(Math.hypot((i % map.W) + 0.5 - c.x, Math.floor(i / map.W) + 0.5 - c.y)).toBeLessThanOrEqual(c.def.range + 1.5);
    }
  });

  it("never falls when a camera is added, and stays between 0 and 1", () => {
    let last = 0;
    const wall: string[] = [];
    for (const c of map.cameras.slice(0, 9)) {
      wall.push(c.id);
      const cov = coverage(map, cfg, wall);
      expect(cov.pct).toBeGreaterThanOrEqual(last);
      expect(cov.pct).toBeLessThanOrEqual(1);
      last = cov.pct;
    }
    expect(coverage(map, cfg, []).pct).toBe(0);
  });

  it("knows which likely ways in the wall watches", () => {
    const cov = coverage(map, cfg, defaultFeeds(map).slice(0, 6));
    expect(cov.entries.length).toBe(map.entries.length);
    expect(cov.entries.filter((e) => e.likely).map((e) => e.id).sort()).toEqual([...cfg.entries].sort());
  });
});

describe("where equipment can go", () => {
  const map = getMap();

  it("agrees with the simulation about every place the planner offers", () => {
    for (const item of DEPLOY_CATALOG) {
      for (const r of map.rooms) {
        const s = siteInRoom(map, [], item.kind, r);
        if (!s) continue;
        expect(placementError(map, { kind: item.kind, f: s.f, x: s.x, y: s.y, door: s.door })).toBeNull();
      }
    }
  });

  it("snaps to the nearest valid tile and refuses solid ground", () => {
    const hall = map.rooms.find((r) => r.id === "hall")!;
    const s = nearestSite(map, [], "sensor", hall.floor, hall.cx, hall.cy);
    expect(s).not.toBeNull();
    expect(siteOk(map, [], "sensor", s!)).toBe(true);
    // a wall tile is no place for a sensor, and a floor tile is no place for a decoy housing
    expect(siteOk(map, [], "sensor", { f: 0, x: 0, y: 0 })).toBe(false);
    expect(siteOk(map, [], "decoy", { f: s!.f, x: s!.x, y: s!.y })).toBe(false);
  });

  it("does not put two things on one tile", () => {
    const hall = map.rooms.find((r) => r.id === "hall")!;
    const s = siteInRoom(map, [], "sensor", hall)!;
    expect(siteOk(map, [{ kind: "mat", f: s.f, x: s.x, y: s.y }], "sensor", s)).toBe(false);
  });
});

describe("auto-plan", () => {
  const map = getMap();
  const configs = [night(), endlessConfig(3, 99, progress), endlessConfig(5, 99, progress), campaignConfig(MISSIONS[3].id, progress), campaignConfig(MISSIONS[7].id, { ...progress, difficulty: "elite" }), ...MISSIONS.slice(8).map((m) => campaignConfig(m.id, progress))];

  it("builds a valid plan within the limits for every kind of night", () => {
    for (const cfg of configs) {
      const map = mapOf(cfg);
      const limits = prepLimits(cfg);
      const d = autoPlan(map, cfg, limits);
      const plan = toPlan(d, map);
      expect(checkPrep(plan, limits).errors).toEqual([]);
      expect(new Set(plan.wall).size).toBe(plan.wall.length);
      for (const id of plan.wall) expect(map.cameraById.has(id)).toBe(true);
      for (const x of plan.deploy) expect(placementError(map, x)).toBeNull();
      const ok = new Set(controllableDoors(map).map((x) => x.id));
      for (const id of Object.keys(plan.doors)) expect(ok.has(id)).toBe(true);
    }
  });

  it("spends its budget on something and watches the target", () => {
    const cfg = night();
    const limits = prepLimits(cfg);
    const d = autoPlan(map, cfg, limits);
    expect(d.deploy.length).toBeGreaterThan(1);
    expect(coverage(map, cfg, d.wall).targetSeen).toBe(true);
  });

  it("buys nothing on a training night", () => {
    const cfg = campaignConfig(MISSIONS[0].id, progress);
    expect(prepLimits(cfg).budget).toBe(0);
    expect(autoPlan(map, cfg, prepLimits(cfg)).deploy).toEqual([]);
  });

  it("makes a plan the simulation accepts", () => {
    for (const cfg of configs) {
      const map = mapOf(cfg);
      const plan = toPlan(autoPlan(map, cfg, prepLimits(cfg)), map);
      const sim = new Sim({ ...named(cfg), prep: plan });
      expect(sim.deploys.length).toBe(plan.deploy.length);
      expect(sim.op.viewing).toEqual(plan.wall);
      expect(sim.events.some((e) => /Pre-shift plan ignored/.test(e.text))).toBe(false);
    }
  });

  it("(one night, in detail)", () => {
    const cfg = night();
    const plan = toPlan(autoPlan(map, cfg, prepLimits(cfg)), map);
    const sim = new Sim({ ...named(cfg), prep: plan });
    expect(sim.deploys.length).toBe(plan.deploy.length);
    expect(sim.op.viewing).toEqual(plan.wall);
    expect(sim.events.some((e) => /Pre-shift plan ignored/.test(e.text))).toBe(false);
  });
});

describe("every building", () => {
  for (const info of MAP_LIST) {
    it(`${info.name}: the auto-plan is valid and the simulation accepts it`, () => {
      const map = getMap(info.id);
      const cfg = { ...endlessConfig(4, 777, progress), mapId: info.id };
      const limits = prepLimits(cfg);
      const d = autoPlan(map, cfg, limits);
      const plan = toPlan(d, map);
      expect(checkPrep(plan, limits).errors).toEqual([]);
      for (const x of plan.deploy) expect(placementError(map, x)).toBeNull();
      expect(plan.wall.length).toBe(d.size);
      expect(coverage(map, cfg, plan.wall).pct).toBeGreaterThan(0.1);
      const sim = new Sim({ ...cfg, prep: plan });
      expect(sim.map.id).toBe(info.id);
      expect(sim.deploys.length).toBe(plan.deploy.length);
      expect(sim.events.some((e) => /Pre-shift plan ignored/.test(e.text))).toBe(false);
    });
    it(`${info.name}: the usual desk uses cameras the building has`, () => {
      const map = getMap(info.id);
      const feeds = defaultFeeds(map);
      expect(feeds.length).toBeGreaterThanOrEqual(9);
      for (const id of feeds) expect(map.cameraById.has(id)).toBe(true);
    });
  }
});

describe("the remembered plan", () => {
  const map = getMap();
  const cfg = night();
  const limits = prepLimits(cfg);

  it("comes back as it was saved", () => {
    const d = autoPlan(map, cfg, limits);
    savePlan("endless", d);
    const back = loadPlan("endless", map, cfg, limits)!;
    expect(back.wall).toEqual(d.wall);
    expect(back.doors).toEqual(d.doors);
    expect(back.deploy).toEqual(d.deploy);
    expect(back.size).toBe(d.size);
  });

  it("drops what no longer fits: unknown cameras, bad doors, items over the budget", () => {
    const d: Draft = {
      size: 6,
      wall: ["C01", "NOPE", "C01", "C02"],
      doors: { d_main: "lockdown", nonsense: "open", d_garage: "wide-open" as never },
      deploy: [
        { kind: "sensor", f: 0, x: 0, y: 0 },
        { kind: "mat", f: 0, x: 25, y: 20 },
        ...Array.from({ length: 6 }, (_, i) => ({ kind: "reinforce" as const, f: 0 as const, x: 19 + i, y: 26, door: "d_main" })),
      ],
    };
    savePlan("k", d);
    const back = loadPlan("k", map, cfg, limits)!;
    expect(back.wall).toEqual(["C01", "C02"]);
    expect(Object.keys(back.doors)).toEqual(["d_main"]);
    expect(back.deploy.filter((x) => x.kind === "sensor")).toEqual([]);
    expect(back.deploy.filter((x) => x.kind === "reinforce").length).toBeLessThanOrEqual(1);
    expect(checkPrep(toPlan(back, map), limits).ok).toBe(true);
  });

  it("ignores a corrupted memory", () => {
    store.set("reverse-heist/prep/v1", "{not json");
    expect(loadPlan("endless", map, cfg, limits)).toBeNull();
    store.set("reverse-heist/prep/v1", JSON.stringify({ endless: 5 }));
    expect(loadPlan("endless", map, cfg, limits)).toBeNull();
  });

  it("starts from the usual desk", () => {
    const d = emptyDraft(map, cfg);
    expect(d.deploy).toEqual([]);
    expect(d.wall).toEqual(defaultFeeds(map).slice(0, d.size));
  });
});

describe("campaign chapters", () => {
  it("groups the nights by building, in order", () => {
    const m = (id: string, i: number, mapId?: string) => ({ ...MISSIONS[0], id, index: i, mapId });
    const ch = chaptersOf([m("a", 0), m("b", 1), m("c", 2, "x"), m("d", 3, "x"), m("e", 4, "y"), m("f", 5, "meridian")]);
    expect(ch.map((c) => [c.mapId, c.missions.map((x) => x.id).join("")])).toEqual([
      ["meridian", "ab"],
      ["x", "cd"],
      ["y", "e"],
      ["meridian", "f"],
    ]);
  });

  it("covers every night of the real campaign exactly once", () => {
    const ch = chaptersOf(MISSIONS);
    expect(ch.flatMap((c) => c.missions).map((x) => x.id)).toEqual(MISSIONS.map((x) => x.id));
  });
});
