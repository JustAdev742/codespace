// Following a tagged intruder: the main monitor goes to a feed on the wall
// that has them, and hands off to cameras off the wall when none does.

import { describe, expect, it } from "vitest";
import { getMap } from "../src/sim/map/build";
import { Sim } from "../src/sim/sim";
import { applyOp } from "../src/sim/operator";
import { testConfig } from "../src/sim/missions";
import { operatorView } from "../src/sim/views";
import { camsCovering, followMemory, followStep } from "../src/client/game/follow";

const map = getMap();

/** A tagged intruder standing still in the banking hall. */
function setup() {
  const sim = new Sim(testConfig({ seed: 21, crewDelay: 9999 }));
  const a = sim.criminals()[0];
  a.status = "active";
  a.f = 0;
  a.x = 20.5;
  a.y = 17.5;
  a.path = [];
  a.tagged = true;
  const cover = camsCovering(operatorView(sim), 0, a.x, a.y);
  const away = map.cameras.find((c) => c.floor === 0 && !cover.includes(c.id))!.id;
  return { sim, a, cover, away };
}

describe("following a tagged intruder", () => {
  it("finds the cameras that cover a spot, nearest first, behind no wall", () => {
    const { cover } = setup();
    expect(cover.length).toBeGreaterThan(1);
    const d = cover.map((id) => {
      const c = map.cameraById.get(id)!;
      return Math.hypot(c.x - 20.5, c.y - 17.5);
    });
    expect([...d].sort((x, y) => x - y)).toEqual(d);
    // nothing on the other floor, nothing in a closed office
    expect(cover.every((id) => map.cameraById.get(id)!.floor === 0)).toBe(true);
    expect(cover).not.toContain("C12");
  });

  it("cuts to the feed on the wall that has them, and stays while the main monitor has them", () => {
    const { sim, a, cover, away } = setup();
    applyOp(sim, { type: "view", cams: [away, cover[0]], focus: away });
    sim.step();
    const v = operatorView(sim);
    expect(v.actors.find((x) => x.id === a.id)?.feeds).toContain(cover[0]);
    expect(followStep(v, a.id, away, [away, cover[0]], followMemory())).toBe(cover[0]);
    expect(followStep(v, a.id, cover[0], [away, cover[0]], followMemory())).toBeNull();
  });

  it("hands off to a camera off the wall that covers the live track, one at a time", () => {
    const { sim, a, away } = setup();
    applyOp(sim, { type: "view", cams: [away], focus: away });
    sim.step();
    const v = operatorView(sim);
    expect(v.tracks.find((t) => t.id === a.id)?.live).toBe(true);
    const mem = followMemory();
    const first = followStep(v, a.id, away, [away], mem);
    expect(first).not.toBeNull();
    expect(camsCovering(v, 0, a.x, a.y)).toContain(first);
    // no second cut straight after the first
    mem.cutAt = v.t;
    expect(followStep(v, a.id, away, [away], mem)).toBeNull();
    for (let i = 0; i < 10; i++) sim.step();
    const second = followStep(operatorView(sim), a.id, away, [away], mem);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it("lets go of an intruder nobody is tracking", () => {
    const { sim, a, away } = setup();
    a.tagged = false;
    applyOp(sim, { type: "view", cams: [away], focus: away });
    sim.step();
    expect(followStep(operatorView(sim), a.id, away, [away], followMemory())).toBeNull();
  });
});
