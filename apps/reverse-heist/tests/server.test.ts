import { describe, expect, it } from "vitest";
import { Room, type Client } from "../src/server/room";
import { parseClientMsg, sanitizeCrew, sanitizeOp, cleanSettings, type ServerMsg } from "../src/net/protocol";
import { DEFAULT_ROOM } from "../src/sim/missions";

class FakeClient implements Client {
  msgs: ServerMsg[] = [];
  closed = false;
  send(m: ServerMsg) {
    // round-trip through JSON exactly like the socket would
    this.msgs.push(JSON.parse(JSON.stringify(m)));
  }
  close() {
    this.closed = true;
  }
  last<T extends ServerMsg["t"]>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i].t === t) return this.msgs[i] as Extract<ServerMsg, { t: T }>;
    return undefined;
  }
  all<T extends ServerMsg["t"]>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.msgs.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[];
  }
}

function setup(crewSize = 2) {
  let now = 1_000_000;
  const results: unknown[] = [];
  const room = new Room("TEST1", { now: () => now, countdownMs: 3000, onResult: (_r, res) => results.push(res) });
  room.settings = { ...DEFAULT_ROOM, crewSize, duration: 300 };
  const opC = new FakeClient();
  const crewC = new FakeClient();
  const op = room.addPlayer("Desk", opC);
  const crew = room.addPlayer("Runner", crewC);
  const advance = (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      now += 100;
      room.tick();
    }
  };
  return { room, op, crew, opC, crewC, advance, results, setNow: (v: number) => (now = v) };
}

function start(s: ReturnType<typeof setup>) {
  s.room.handle(s.crew, { t: "ready", ready: true });
  s.room.handle(s.op, { t: "start" });
  expect(s.room.phase).toBe("countdown");
  s.advance(3100);
  expect(s.room.phase).toBe("playing");
}

describe("rooms", () => {
  it("seats players automatically and reports the room", () => {
    const s = setup();
    expect(s.op.seat).toBe("operator");
    expect(s.crew.seat).toBe("leader");
    const info = s.crewC.last("room")!.room!;
    expect(info.players).toHaveLength(2);
    expect(info.players.find((p) => p.id === s.op.id)!.host).toBe(true);
    expect(info.aiSeats).toEqual(["technician"]);
    expect(s.opC.last("welcome")!.token).toHaveLength(48);
  });

  it("refuses to start until everyone is ready, and only for the host", () => {
    const s = setup();
    s.room.handle(s.crew, { t: "start" });
    expect(s.crewC.last("error")!.message).toMatch(/host/);
    s.room.handle(s.op, { t: "start" });
    expect(s.room.phase).toBe("lobby");
    expect(s.opC.last("error")!.message).toMatch(/Runner/);
    start(s);
  });

  it("validates seats and settings", () => {
    const s = setup();
    s.room.handle(s.crew, { t: "seat", seat: "operator" });
    expect(s.crewC.last("error")!.message).toMatch(/taken/);
    s.room.handle(s.crew, { t: "seat", seat: "distractor" });
    expect(s.crewC.last("error")!.message).toMatch(/not in this crew/);
    s.room.handle(s.op, { t: "settings", settings: { crewSize: 4 } });
    s.room.handle(s.crew, { t: "seat", seat: "distractor" });
    expect(s.crew.seat).toBe("distractor");
    // shrinking the crew unseats roles that no longer exist
    s.room.handle(s.op, { t: "settings", settings: { crewSize: 2 } });
    expect(s.crew.seat).toBeNull();
    s.room.handle(s.crew, { t: "settings", settings: { crewSize: 5 } });
    expect(s.crewC.last("error")!.message).toMatch(/host/);
  });

  it("starts a match, sends role views, and sends only changed keys afterwards", () => {
    const s = setup();
    start(s);
    const st = s.crewC.last("start")!;
    expect(st.role).toBe("crew");
    expect(st.me).toBeTruthy();
    expect(s.opC.last("start")!.role).toBe("operator");
    s.advance(1000);
    const snaps = s.opC.all("snap");
    expect(snaps[0].full).toBe(true);
    expect(snaps[0].view.role).toBe("operator");
    const later = snaps[snaps.length - 1];
    expect(later.full).toBe(false);
    expect(Object.keys(later.view).length).toBeLessThan(Object.keys(snaps[0].view).length);
    // the operator view never contains crew-only fields and vice versa
    expect(snaps[0].view).not.toHaveProperty("team");
    const crewSnap = s.crewC.all("snap")[0];
    expect(crewSnap.view.role).toBe("crew");
    expect(crewSnap.view).not.toHaveProperty("cams.0.frozen");
    expect(crewSnap.view).not.toHaveProperty("doors.0.forced");
  });

  it("applies commands from the right seat only and acks them", () => {
    const s = setup();
    start(s);
    s.room.handle(s.op, { t: "op", id: 1, cmd: { type: "door", door: "d_stairs_l0_n", mode: "lockdown" } });
    expect(s.opC.last("ack")).toEqual({ t: "ack", id: 1, result: { ok: true } });
    expect(s.room.sim!.doors[s.room.sim!.map.doorById.get("d_stairs_l0_n")!.index].mode).toBe("lockdown");
    s.room.handle(s.crew, { t: "op", id: 2, cmd: { type: "police" } });
    expect(s.crewC.last("ack")!.result.ok).toBe(false);
    s.room.handle(s.op, { t: "op", id: 3, cmd: null });
    expect(s.opC.last("ack")).toEqual({ t: "ack", id: 3, result: { ok: false, error: "Malformed command." } });
    s.advance(25_000); // the crew waits out its planning window first
    s.room.handle(s.crew, { t: "crew", id: 4, cmd: { type: "chat", text: "  moving   in " } });
    expect(s.crewC.last("ack")!.result.ok).toBe(true);
    s.advance(300);
    const msgs = s.crewC
      .all("snap")
      .flatMap((m) => (m.view.msgs as { text: string }[] | undefined) ?? [])
      .map((m) => m.text);
    expect(msgs).toContain("moving in");
  });

  it("hands a dropped crew member to the AI and back on reconnect", () => {
    const s = setup();
    start(s);
    const actor = s.room.actorFor(s.crew)!;
    expect(actor.controller).toBe("human");
    s.room.disconnect(s.crew);
    expect(actor.controller).toBe("ai");
    s.advance(500);
    const again = new FakeClient();
    s.room.reattach(s.crew, again);
    expect(actor.controller).toBe("human");
    expect(again.last("start")!.me).toBe(actor.id);
    s.advance(200);
    expect(again.all("snap")[0].full).toBe(true);
  });

  it("covers an absent operator with the bot and finishes the match with a result", () => {
    const s = setup();
    start(s);
    s.room.disconnect(s.op);
    s.advance(320_000);
    expect(s.room.phase).toBe("ended");
    expect(s.results).toHaveLength(1);
    const r = s.crewC.last("result")!;
    expect(r.role).toBe("crew");
    expect(["security", "crew"]).toContain(r.result.outcome.winner);
    // the host returns everyone to the lobby for a rematch
    s.room.handle(s.op, { t: "lobby" });
    expect(s.room.phase).toBe("lobby");
    expect(s.room.sim).toBeNull();
  });
});

describe("robustness", () => {
  it("survives random and hostile messages from every seat during a match", () => {
    const s = setup(3);
    start(s);
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const sim = s.room.sim!;
    const ids = [
      ...sim.map.doors.map((d) => d.id),
      ...sim.map.cameras.map((c) => c.id),
      ...sim.map.lights.map((l) => l.id),
      ...sim.actors.map((a) => a.id),
      "v_vault", "nvr", "panel", "L0E", "B1S", "", "__proto__", "constructor",
    ];
    const values = () => pick<unknown>([rnd() * 60 - 5, Math.floor(rnd() * 3), -1, 1e9, NaN, null, true, "x", pick(ids), [], {}, "lockdown", "open", "run", "sneak"]);
    const types = [
      ...["view", "camMode", "pan", "reboot", "tag", "untag", "door", "shutter", "light", "flicker", "emergencyLights", "alarm", "robot", "power"],
      ...["generator", "sensor", "vent", "elevator", "radio", "jam", "police", "policeTarget", "nvrReboot", "fireOverride", "badge", "vaultLock"],
      ...["move", "act", "chat", "ping", "flashlight", "nv", "stop", "cancel", "leave", "mode", "bogus"],
    ];
    const keys = ["door", "mode", "light", "on", "zone", "cam", "yaw", "robot", "order", "f", "x", "y", "act", "ref", "arg", "text", "label", "cams", "focus", "feed", "actor", "down", "sensor", "armed", "vent", "open", "badge", "revoked", "halted", "locked"];
    // plausible values for the field each key usually carries, mixed with junk
    const plausible: Record<string, () => unknown> = {
      door: () => pick(sim.map.doors).id,
      cam: () => pick(sim.map.cameras).id,
      feed: () => pick(sim.map.cameras).id,
      light: () => pick(sim.map.lights).id,
      robot: () => pick(sim.actors.filter((a) => a.kind === "robot")).id,
      actor: () => pick(sim.actors).id,
      mode: () => pick(["open", "badge", "lockdown", "normal", "nv", "thermal", "sneak", "walk", "run"]),
      zone: () => pick(["L0W", "L0E", "B1N", "B1S", "lobby", "vault", "server", "offices"]),
      order: () => pick(["goto", "block", "dock", "patrol", "horn"]),
      act: () => pick(["hack", "breach", "badge", "crackVault", "grabLoot", "cutPower", "tap", "loopCam", "sprayCam", "noise", "hide", "pullFire"]),
      ref: () => pick(ids),
      f: () => pick([0, 1]),
      x: () => rnd() * 52,
      y: () => rnd() * 31,
      yaw: () => rnd() * 360 - 180,
      cams: () => [pick(sim.map.cameras).id, pick(sim.map.cameras).id],
      focus: () => pick(sim.map.cameras).id,
    };
    for (let i = 0; i < 3000; i++) {
      const cmd: Record<string, unknown> = { type: pick(types) };
      for (const k of keys) if (rnd() < 0.35) cmd[k] = plausible[k] && rnd() < 0.8 ? plausible[k]() : rnd() < 0.5 ? values() : pick([true, false]);
      const who = pick([s.op, s.crew]);
      const t = rnd() < 0.85 ? (who === s.op ? "op" : "crew") : pick(["op", "crew", "seat", "settings", "ready", "start", "lobby", "bogus"]);
      const raw = JSON.stringify({ t, id: i, cmd, seat: values(), settings: { crewSize: values(), duration: values() }, ready: values() });
      const m = parseClientMsg(raw);
      if (m && m.t !== "hello" && m.t !== "create" && m.t !== "join" && m.t !== "leave" && m.t !== "ping") s.room.handle(who, m);
      if (i % 10 === 0) s.advance(100);
    }
    expect(s.room.phase === "playing" || s.room.phase === "ended").toBe(true);
    // some of the noise was valid enough to reach the simulation, the rest was refused
    const acks = [...s.opC.all("ack"), ...s.crewC.all("ack")];
    expect(acks.filter((a) => a.result.ok).length).toBeGreaterThan(50);
    expect(acks.filter((a) => !a.result.ok).length).toBeGreaterThan(100);
    // the room still answers normally afterwards
    s.room.handle(s.op, { t: "op", id: 99999, cmd: { type: "police" } });
    expect(s.opC.last("ack")!.id).toBe(99999);
  });
});

describe("protocol", () => {
  it("rejects malformed and hostile commands", () => {
    expect(sanitizeOp({ type: "pan", cam: "C03", yaw: NaN })).toBeNull();
    expect(sanitizeOp({ type: "door", door: "d_main", mode: "explode" })).toBeNull();
    expect(sanitizeOp({ type: "robot", robot: "r1", order: "goto" })).toBeNull();
    expect(sanitizeOp({ type: "view", cams: new Array(20).fill("C01"), focus: null })).toBeNull();
    expect(sanitizeOp({ type: "door", door: "d_main", mode: "open", extra: 1 })).toEqual({ type: "door", door: "d_main", mode: "open" });
    expect(sanitizeCrew({ type: "move", f: 2, x: 1, y: 1 })).toBeNull();
    expect(sanitizeCrew({ type: "act", act: "teleport", ref: "x" })).toBeNull();
    expect(sanitizeCrew({ type: "move", f: 0, x: 3, y: 4, mode: "run" })).toEqual({ type: "move", f: 0, x: 3, y: 4, mode: "run" });
    expect(parseClientMsg("{not json")).toBeNull();
    expect(parseClientMsg("x".repeat(20000))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "join", code: "ab", name: "x" }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "join", code: "abcde", name: "<b>Eve</b>" }))).toEqual({ t: "join", code: "ABCDE", name: "bEveb" });
  });

  it("clamps room settings", () => {
    expect(cleanSettings({ crewSize: 99, duration: 5, difficulty: "godlike" }, DEFAULT_ROOM)).toEqual({
      ...DEFAULT_ROOM,
      crewSize: 5,
      duration: 300,
    });
  });
});
