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
