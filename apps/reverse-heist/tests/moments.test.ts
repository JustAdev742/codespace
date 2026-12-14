// The shift's beats: what is called out between two views of the night, and the desk's mood.
import { describe, expect, it } from "vitest";
import { Sim } from "../src/sim/sim";
import { campaignConfig } from "../src/sim/missions";
import { operatorView, type OpView } from "../src/sim/views";
import { deskMood, momentsBetween } from "../src/client/game/moments";

function view(): OpView {
  const sim = new Sim(campaignConfig("first-night", { difficulty: "operator", unlocks: [], memory: null, seed: 7 }));
  for (let i = 0; i < 20; i++) sim.step();
  return operatorView(sim);
}

/** the same night a moment later, with some of it changed */
function later(v: OpView, change: (n: OpView) => void): OpView {
  const n: OpView = structuredClone(v);
  n.t = v.t + 0.1;
  change(n);
  return n;
}

describe("moments", () => {
  const base = view();

  it("calls nothing for the first view, an unchanged night, or a finished one", () => {
    expect(momentsBetween(null, base)).toEqual([]);
    expect(momentsBetween(base, later(base, () => {}))).toEqual([]);
    const ended = later(base, (n) => {
      n.detainedCount = 1;
      n.outcome = { winner: "security", reason: "held", summary: "" };
    });
    expect(momentsBetween(base, ended)).toEqual([]);
  });

  it("calls nothing across the start of a new shift", () => {
    const fresh = later(base, (n) => {
      n.t = 0;
      n.detainedCount = 1;
    });
    expect(momentsBetween(base, fresh)).toEqual([]);
  });

  it("calls a new tag by the label on the desk, once per intruder", () => {
    const a = later(base, (n) => n.tracks.push({ id: "c1", label: "Intruder 1", f: 0, x: 3, y: 3, at: n.t, live: true }));
    const m = momentsBetween(base, a);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ key: "tag-c1", tone: "good", title: "Intruder 1" });
    // already tracked: no second call
    expect(momentsBetween(a, later(a, () => {}))).toEqual([]);
  });

  it("counts people in custody against the crew", () => {
    const one = momentsBetween(base, later(base, (n) => (n.detainedCount = 1)));
    expect(one[0].title).toBe(`1 of ${base.crewSize} in custody`);
    const all = momentsBetween(base, later(base, (n) => (n.detainedCount = n.crewSize)));
    expect(all[0].title).toBe("Whole crew in custody");
  });

  it("calls the vault, the recorder and a fire alarm as bad news", () => {
    const m = momentsBetween(
      base,
      later(base, (n) => {
        n.doors[0].vaultOpen = true;
        n.nvr.up = false;
        n.fire.active = true;
      }),
    );
    expect(m.map((x) => x.kicker)).toEqual(["Fire alarm", "Recorder down", "Vault"]);
    expect(m.every((x) => x.tone === "bad")).toBe(true);
  });

  it("gives the police their ETA when called and one call when they arrive", () => {
    const called = later(base, (n) => {
      n.police.called = true;
      n.police.arrivesIn = 95;
    });
    expect(momentsBetween(base, called)[0]).toMatchObject({ key: "police-called", title: "ETA 1:35" });
    const here = later(called, (n) => (n.police.arrived = true));
    expect(momentsBetween(called, here).map((x) => x.key)).toEqual(["police-here"]);
  });

  it("calls an alarm zone when it starts sounding, not while it sounds", () => {
    expect(base.alarms.length).toBeGreaterThan(0);
    const on = later(base, (n) => (n.alarms[0].active = true));
    expect(momentsBetween(base, on)[0]).toMatchObject({ tone: "warn", title: base.alarms[0].name });
    expect(momentsBetween(on, later(on, () => {}))).toEqual([]);
  });

  it("calls an objective when it completes, and a required one when it fails", () => {
    const req = base.objectives.find((o) => !o.optional)!;
    const opt = base.objectives.find((o) => o.optional)!;
    expect(req && opt).toBeTruthy();
    const done = momentsBetween(base, later(base, (n) => (n.objectives.find((o) => o.id === opt.id)!.state = "done")));
    expect(done[0]).toMatchObject({ tone: "good", title: `+${opt.xp} XP`, detail: opt.text });
    const failed = momentsBetween(base, later(base, (n) => (n.objectives.find((o) => o.id === req.id)!.state = "failed")));
    expect(failed[0]).toMatchObject({ tone: "bad", kicker: "Objective failed" });
    // an optional objective that slips away is not announced
    expect(momentsBetween(base, later(base, (n) => (n.objectives.find((o) => o.id === opt.id)!.state = "failed")))).toEqual([]);
  });

  it("introduces a condition of the night by its name", () => {
    const m = momentsBetween(base, later(base, (n) => n.conditions.push({ id: "storm", label: "Storm: outdoor cameras flicker", until: null })));
    expect(m[0]).toMatchObject({ kicker: "Tonight", title: "Storm", detail: "outdoor cameras flicker" });
  });

  it("lights the desk by what is happening, the loudest thing first", () => {
    expect(deskMood(base)).toBe("");
    expect(deskMood(later(base, (n) => (n.police.arrived = true)))).toBe("police");
    expect(deskMood(later(base, (n) => ((n.police.arrived = true), (n.doors[0].vaultOpen = true))))).toBe("breach");
    expect(deskMood(later(base, (n) => ((n.doors[0].vaultOpen = true), (n.alarms[0].active = true))))).toBe("alarm");
    expect(deskMood(later(base, (n) => ((n.fire.active = true), (n.outcome = { winner: "crew", reason: "extracted", summary: "" }))))).toBe("");
  });
});
