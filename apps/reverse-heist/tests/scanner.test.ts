// The crew's voice at the desk: what the scanner lets through, how the crew's reading of the
// desk is shown, the callouts when it changes its plan, and the bonus for never tipping it off.
import { describe, expect, it } from "vitest";
import { Sim } from "../src/sim/sim";
import { campaignConfig } from "../src/sim/missions";
import { OperatorBot } from "../src/sim/opbot";
import { operatorView, type OpView } from "../src/sim/views";
import { earnedBonuses } from "../src/sim/scoring";
import { crewRead, heldRead } from "../src/client/game/Intercept";
import { momentsBetween } from "../src/client/game/moments";

const night = (seed = 3, mission = "first-night") => new Sim(campaignConfig(mission, { difficulty: "operator", unlocks: [], memory: null, seed }));

/** a night run until the crew has said something over the air */
function talking(): Sim {
  const sim = night();
  for (let i = 0; i < 3000 && !sim.crewMsgs.some((m) => m.kind === "radio" && sim.criminals().some((c) => c.name === m.from)); i++) sim.step();
  return sim;
}

describe("the scanner", () => {
  it("gives noise for someone untagged and the words once they are tagged", () => {
    const sim = talking();
    const said = sim.crewMsgs.find((m) => m.kind === "radio")!;
    const who = sim.criminals().find((c) => c.name === said.from)!;
    for (let i = 0; i < 12; i++) sim.step();
    who.tagged = false;
    const heard = operatorView(sim).radio.find((m) => m.id === said.id)!;
    expect(heard.clear).toBe(false);
    expect(heard.from).toBe("Unknown");
    // the same shape, none of the letters
    expect(heard.text).toHaveLength(Math.min(60, said.text.length));
    expect(heard.text).toMatch(/^[▒\s]+$/);
    expect(JSON.stringify(operatorView(sim).radio)).not.toContain(said.text.split(" ")[0]);

    who.tagged = true;
    const clear = operatorView(sim).radio.find((m) => m.id === said.id)!;
    expect(clear).toMatchObject({ clear: true, text: said.text });
    expect(clear.from).not.toBe("Unknown");
  });

  it("takes a moment to pick a line up, and drops it after a while", () => {
    const sim = talking();
    const said = sim.crewMsgs.find((m) => m.kind === "radio")!;
    // just said: not on the scanner yet
    expect(operatorView(sim).radio.some((m) => m.id === said.id)).toBe(false);
    for (let i = 0; i < 10; i++) sim.step();
    expect(operatorView(sim).radio.some((m) => m.id === said.id)).toBe(true);
    for (let i = 0; i < 200; i++) sim.step();
    expect(operatorView(sim).radio.some((m) => m.id === said.id)).toBe(false);
  });

  it("carries only what the crew says over the air, a few lines at most, oldest first", () => {
    const sim = talking();
    const name = sim.criminals()[0].name;
    sim.criminals().forEach((c) => (c.tagged = true));
    sim.radio(name, "typed by a player", "chat");
    sim.radio(name, "a pin on the map", "ping");
    sim.radio("Crew", "someone is down", "system");
    for (let k = 0; k < 6; k++) sim.radio(name, `line ${k}`);
    for (let i = 0; i < 10; i++) sim.step();
    const radio = operatorView(sim).radio;
    expect(radio.length).toBeLessThanOrEqual(4);
    expect(radio.map((m) => m.text).slice(-3)).toEqual(["line 3", "line 4", "line 5"]);
    expect(radio.every((m, i) => i === 0 || m.id > radio[i - 1].id)).toBe(true);
    const all = JSON.stringify(radio);
    expect(all).not.toContain("typed by a player");
    expect(all).not.toContain("a pin on the map");
    expect(all).not.toContain("someone is down");
  });
});

describe("the crew's reading of the desk", () => {
  it("is in the view in steps, with what the crew has done about it", () => {
    const sim = night();
    for (let i = 0; i < 50; i++) sim.step();
    expect(operatorView(sim).crew).toEqual({ alert: 0, stance: "normal" });
    sim.crew.readLevel = 0.4337;
    expect(operatorView(sim).crew!.alert).toBe(0.45);
    sim.crew.readLevel = 3;
    sim.crew.stance = "burn";
    expect(operatorView(sim).crew).toEqual({ alert: 1, stance: "burn" });
    // a crew played entirely by people has no such reading
    sim.criminals().forEach((c) => (c.controller = "human"));
    expect(operatorView(sim).crew).toBeNull();
  });

  it("reads as a word and a level", () => {
    expect(crewRead({ alert: 0, stance: "normal" })).toMatchObject({ label: "Unaware", level: 1, tone: "calm" });
    expect(crewRead({ alert: 0.25, stance: "normal" }).label).toBe("Unaware");
    expect(crewRead({ alert: 0.3, stance: "normal" })).toMatchObject({ label: "Wary", level: 2 });
    expect(crewRead({ alert: 0.6, stance: "normal" })).toMatchObject({ label: "Onto you", level: 3, tone: "hot" });
    expect(crewRead({ alert: 0.1, stance: "ground" }).label).toBe("Lying low");
    expect(crewRead({ alert: 0.1, stance: "burn" }).label).toBe("Going loud");
  });

  it("rises at once and falls only after it has stood a while", () => {
    const calm = crewRead({ alert: 0, stance: "normal" });
    const wary = crewRead({ alert: 0.4, stance: "normal" });
    const hot = crewRead({ alert: 0.7, stance: "normal" });
    let h = heldRead(null, calm, 10);
    h = heldRead(h, wary, 11);
    expect(h.read.label).toBe("Wary");
    // their suspicion has faded, the word has not
    h = heldRead(h, calm, 14);
    expect(h.read.label).toBe("Wary");
    h = heldRead(h, hot, 15);
    expect(h.read.label).toBe("Onto you");
    h = heldRead(h, calm, 22.9);
    expect(h.read.label).toBe("Onto you");
    h = heldRead(h, calm, 23.1);
    expect(h.read.label).toBe("Unaware");
    // a new night starts from what it is told
    expect(heldRead(heldRead(null, hot, 300), calm, 2).read.label).toBe("Unaware");
  });

  it("is called out when the crew goes loud or to ground, once", () => {
    const sim = night();
    for (let i = 0; i < 50; i++) sim.step();
    const a = operatorView(sim);
    const b: OpView = { ...structuredClone(a), t: a.t + 0.1, crew: { alert: 0.8, stance: "burn" } };
    expect(momentsBetween(a, b).map((m) => m.title)).toEqual(["Going loud"]);
    expect(momentsBetween(b, { ...structuredClone(b), t: b.t + 0.1 })).toEqual([]);
    const c: OpView = { ...structuredClone(a), t: a.t + 0.1, crew: { alert: 0.6, stance: "ground" } };
    expect(momentsBetween(a, c)[0]).toMatchObject({ tone: "warn", title: "Lying low" });
    // a view from a server that does not send the reading is no reason to call anything
    const old = { ...structuredClone(a), t: a.t + 0.1 } as Partial<OpView>;
    delete old.crew;
    expect(momentsBetween(a, old as OpView)).toEqual([]);
  });
});

describe("what the crew says", () => {
  it("words a repeated line differently, without changing the night", () => {
    const run = () => {
      const sim = night(3);
      const bot = new OperatorBot(sim, 0.6);
      while (!sim.outcome && sim.t < sim.cfg.duration) {
        bot.tick();
        sim.step();
      }
      return sim;
    };
    const sim = run();
    const lines = sim.crewMsgs.filter((m) => m.kind === "radio").map((m) => m.text);
    const readers = lines.filter((l) => /reader/.test(l));
    expect(readers.length).toBeGreaterThan(1);
    // the first time it is the plain line; after that it is not said the same way twice running
    expect(readers[0]).toMatch(/^Working the reader on .+\.$/);
    expect(readers[1]).not.toMatch(/^Working the reader on/);
    for (const l of lines) expect(l).not.toMatch(/\$\d|undefined/);
    // the wording comes from a count, not the dice: the same night again is the same night
    const again = run();
    expect(again.crewMsgs.map((m) => m.text)).toEqual(sim.crewMsgs.map((m) => m.text));
    expect(again.stats).toEqual(sim.stats);
  });
});

describe("winning unseen", () => {
  const won = () => {
    const sim = night();
    for (let i = 0; i < 50; i++) sim.step();
    sim.stats.apprehended = 1;
    return sim;
  };
  const has = (sim: Sim, winning = true) => earnedBonuses(sim, winning).some((b) => b.id === "unseenHand");

  it("is a bonus when someone is in custody and the crew never changed its plan", () => {
    expect(has(won())).toBe(true);
    const sim = won();
    sim.crew.readPeak = 0.55;
    expect(has(sim)).toBe(true);
  });

  it("is not earned once the crew has worked it out, by a loss, or with nobody held", () => {
    let sim = won();
    sim.crew.readPeak = 0.6;
    expect(has(sim)).toBe(false);
    sim = won();
    sim.crew.stance = "burn";
    expect(has(sim)).toBe(false);
    sim = won();
    sim.crew.metrics.groundings = 1;
    expect(has(sim)).toBe(false);
    expect(has(won(), false)).toBe(false);
    sim = won();
    sim.stats.apprehended = 0;
    expect(has(sim)).toBe(false);
    sim = won();
    sim.criminals().forEach((c) => (c.controller = "human"));
    expect(has(sim)).toBe(false);
  });

  it("records the highest the crew's suspicion reached over a real night", () => {
    const sim = night(3);
    const bot = new OperatorBot(sim, 0.6);
    let seen = 0;
    let fell = false;
    while (!sim.outcome && sim.t < sim.cfg.duration) {
      bot.tick();
      sim.step();
      seen = Math.max(seen, sim.crew.readLevel);
      if (sim.crew.readLevel < seen - 0.1) fell = true;
      // the peak never comes back down with the level
      expect(sim.crew.readPeak).toBeGreaterThanOrEqual(sim.crew.readLevel - 1e-9);
    }
    // on this night the desk locks doors in the crew's way and they work it out
    expect(seen).toBeGreaterThanOrEqual(0.6);
    expect(fell).toBe(true);
    expect(sim.crew.readPeak).toBeGreaterThanOrEqual(0.6);
    expect(earnedBonuses(sim, true).some((b) => b.id === "unseenHand")).toBe(false);
  });
});
