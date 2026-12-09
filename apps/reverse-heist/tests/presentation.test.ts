// The baked light field the CCTV renderer shades with, and the director that
// picks the title screen's camera.

import { describe, expect, it } from "vitest";
import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR } from "../src/sim/map/build";
import { feedSees } from "../src/sim/detection";
import { illumOn, lightTints } from "../src/client/render/cctv";
import { AttractDemo } from "../src/client/screens/AttractMonitor";

const map = getMap();
const open = (t: number) => t === T_FLOOR || t === T_DOOR || t === T_OUTDOOR || t === T_COUNTER;

describe("the light field", () => {
  it("keeps every tile a person can stand on within a sane range", () => {
    for (const f of [0, 1] as const) {
      const g = illumOn(map, f);
      const fl = map.floors[f];
      for (let i = 0; i < g.length; i++) {
        if (!open(fl.tile[i])) continue;
        expect(g[i]).toBeGreaterThan(0.4);
        expect(g[i]).toBeLessThan(1.2);
      }
    }
  });

  it("falls off between the lamps of a big room, and is the same every time", () => {
    // the largest switchable lighting group on the ground floor
    const L = map.lights.filter((x) => x.floor === 0 && x.fixedLevel === null).sort((a, b) => b.tiles.length - a.tiles.length)[0];
    const g = illumOn(map, 0);
    const levels = L.tiles.map((t) => g[t]);
    expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(0.15);
    expect(Math.max(...levels)).toBeGreaterThan(1);
    expect(illumOn(map, 0)).toBe(g);
  });

  it("dulls a corner against the open floor beside it", () => {
    const g = illumOn(map, 0);
    const fl = map.floors[0];
    const solid = (x: number, y: number) => x < 0 || y < 0 || x >= map.W || y >= map.H || !open(fl.tile[idx(x, y)]);
    let corners = 0;
    let duller = 0;
    for (let y = 1; y < map.H - 1; y++)
      for (let x = 1; x < map.W - 1; x++) {
        const i = idx(x, y);
        if (fl.tile[i] !== T_FLOOR || fl.light[i] < 0) continue;
        // a corner with open floor diagonally out of it, in the same lighting group
        for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
          if (!solid(x - dx, y) || !solid(x, y - dy)) continue;
          const j = idx(x + dx, y + dy);
          if (fl.tile[j] !== T_FLOOR || fl.light[j] !== fl.light[i] || solid(x + 2 * dx, y + dy) || solid(x + dx, y + 2 * dy)) continue;
          corners++;
          if (g[i] < g[j]) duller++;
        }
      }
    expect(corners).toBeGreaterThan(10);
    expect(duller / corners).toBeGreaterThan(0.85);
  });

  it("gives every lighting group a lamp colour: warm, cold or sodium", () => {
    const tints = lightTints(map);
    expect(tints.length).toBe(map.lights.length);
    for (const t of tints) for (const c of t) expect(c).toBeGreaterThan(0.6), expect(c).toBeLessThan(1.25);
    const street = map.lights.findIndex((l) => l.fixedLevel !== null);
    if (street >= 0) expect(tints[street][0]).toBeGreaterThan(tints[street][2]);
  });
});

describe("the title screen's director", () => {
  it.each([3, 11, 42, 77, 1234])("plays a real night, holds each shot, and finds the crew (seed %i)", (seed) => {
    const demo = new AttractDemo(0, seed);
    expect(demo.sim.criminals().length).toBeGreaterThan(1);
    const start = demo.sim.t;
    const cuts0 = demo.cuts;
    let onCrew = 0;
    let ticks = 0;
    for (let i = 0; i < 1500 && !demo.sim.outcome; i++) {
      demo.advance(0.1);
      ticks++;
      expect(map.cameraById.has(demo.cam)).toBe(true);
      if (feedSees(demo.sim, demo.cam).some((id) => demo.sim.actorById.get(id)?.kind === "criminal")) onCrew++;
    }
    const elapsed = demo.sim.t - start;
    expect(elapsed).toBeGreaterThan(20);
    // never cuts faster than its minimum hold
    expect(demo.cuts - cuts0).toBeLessThanOrEqual(Math.floor(elapsed / 3.6) + 1);
    // and it spends most of the night on a camera with the crew in front of it
    // (measured: 69 to 93 % of the time across these seeds)
    expect(onCrew / ticks).toBeGreaterThan(0.4);
    // the people it hands the renderer are the ones that camera sees
    const seen = new Set(feedSees(demo.sim, demo.cam));
    for (const a of demo.actors(performance.now())) expect(seen.has(a.id)).toBe(true);
  });
});
