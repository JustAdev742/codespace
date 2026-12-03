// The night replay: a compact record of the truth, one frame a second, that
// the debrief plays back on a floor plan. It shows both sides at once (where
// the crew really went, what the operator did), so it is only handed out
// once the match is over. Positions are stored as tenths of a tile.

import type { Sim } from "./sim";
import type { SimEvent } from "./state";
import type { CrewRole, FloorId, Pos } from "./types";

export const REPLAY_STEP = 1;

/** Actor flags, bit by bit. */
export const RF = { loot: 1, tagged: 2, caught: 4, gone: 8 } as const;

/** Door state, one character per door in map order. */
export type DoorCode =
  | "o" // open
  | "s" // badge only
  | "l" // lockdown
  | "r" // released (hacked reader or fire release)
  | "x" // forced
  | "d" // shutter down
  | "u" // shutter up
  | "v" // vault open
  | "c"; // vault closed

export interface ReplayActor {
  id: string;
  kind: "crew" | "staff" | "police" | "robot";
  name: string;
  role: CrewRole | null;
}

export interface ReplayFrame {
  t: number;
  /** four numbers per actor, in `actors` order: floor, x*10, y*10, flags. Shorter when later actors had not arrived. */
  a: number[];
  d: string;
}

export interface ReplayMark {
  t: number;
  text: string;
  /** "op" for an operator action, otherwise the event severity */
  kind: "op" | "alert" | "critical";
  at: { f: FloorId; x: number; y: number } | null;
}

export interface Replay {
  step: number;
  actors: ReplayActor[];
  frames: ReplayFrame[];
  marks: ReplayMark[];
}

const KIND: Record<string, ReplayActor["kind"]> = { criminal: "crew", employee: "staff", police: "police", robot: "robot" };

const OP_LABEL: Record<string, string> = {
  tag: "Tagged a suspect",
  lock: "Changed a door lock",
  shutter: "Lowered a shutter",
  lights: "Changed the lights",
  alarm: "Sounded an alarm",
  robot: "Sent a robot",
  power: "Switched power",
  police: "Called the police",
  generator: "Started the generator",
  vent: "Sealed a vent",
  elevator: "Stopped the lift",
  jam: "Jammed the crew's radio",
  network: "Rebooted the recorder",
  fire: "Overrode the fire panel",
  badge: "Revoked a badge",
  vault: "Secured the vault",
};

export class ReplayRecorder {
  private actors: ReplayActor[] = [];
  private index = new Map<string, number>();
  private frames: ReplayFrame[] = [];
  private nextAt = 0;

  /** Called after every simulation step; records one frame per REPLAY_STEP seconds. */
  sample(sim: Sim, force = false) {
    if (!force && sim.t + 1e-6 < this.nextAt) return;
    this.nextAt = sim.t + REPLAY_STEP;
    const a: number[] = [];
    for (const actor of sim.actors) {
      if (actor.status === "staging") continue;
      let i = this.index.get(actor.id);
      if (i === undefined) {
        i = this.actors.length;
        this.index.set(actor.id, i);
        this.actors.push({ id: actor.id, kind: KIND[actor.kind] ?? "staff", name: actor.name, role: actor.role });
      }
      let flags = 0;
      if (actor.loot > 0) flags |= RF.loot;
      if (actor.tagged) flags |= RF.tagged;
      if (actor.status === "apprehended") flags |= RF.caught;
      if (actor.status === "escaped" || actor.status === "offline") flags |= RF.gone;
      while (a.length < i * 4) a.push(-1, 0, 0, RF.gone);
      a[i * 4] = actor.f;
      a[i * 4 + 1] = Math.round(actor.x * 10);
      a[i * 4 + 2] = Math.round(actor.y * 10);
      a[i * 4 + 3] = flags;
    }
    let d = "";
    const t = sim.t;
    sim.map.doors.forEach((door, k) => {
      const s = sim.doors[k];
      const kind = door.def.kind;
      if (kind === "vault") d += s.vaultOpen ? "v" : "c";
      else if (kind === "shutter") d += s.down ? "d" : "u";
      else if (s.forced) d += "x";
      else if (t < s.hackedUntil || (sim.fire.active && kind !== "garage")) d += "r";
      else d += s.mode === "lockdown" ? "l" : s.mode === "secure" ? "s" : "o";
    });
    this.frames.push({ t: Math.round(t * 10) / 10, a, d });
  }

  private marks: ReplayMark[] = [];
  private lastOp: { kind: string; t: number } | null = null;

  /** Alerts and critical events become marks on the replay's timeline. */
  event(e: SimEvent) {
    if (e.sev !== "alert" && e.sev !== "critical") return;
    // a burst of the same alert (three motion hits in a row) is one mark
    const prev = this.marks[this.marks.length - 1];
    if (prev && prev.text === e.text && e.t - prev.t < 10) return;
    this.push({ t: Math.round(e.t), text: e.text, kind: e.sev, at: e.at ? pos(e.at) : null });
  }

  /** Operator actions, with quick repeats of the same kind folded into one mark. */
  op(t: number, kind: string, at: Pos | null) {
    const label = OP_LABEL[kind];
    if (!label) return;
    if (this.lastOp && this.lastOp.kind === kind && t - this.lastOp.t < 4) return;
    this.lastOp = { kind, t };
    this.push({ t: Math.round(t), text: label, kind: "op", at: at ? pos(at) : null });
  }

  private push(m: ReplayMark) {
    this.marks.push(m);
    if (this.marks.length > MAX_MARKS) this.marks.shift();
  }

  build(sim: Sim): Replay {
    if (!this.frames.length || this.frames[this.frames.length - 1].t < Math.round(sim.t * 10) / 10) this.sample(sim, true);
    return { step: REPLAY_STEP, actors: this.actors.slice(), frames: this.frames.slice(), marks: this.marks.slice() };
  }
}

const MAX_MARKS = 240;

function pos(p: Pos) {
  return { f: p.f, x: round1(p.x), y: round1(p.y) };
}

function round1(x: number) {
  return Math.round(x * 10) / 10;
}

/** Position of actor i at time t, interpolated between frames; null when absent. */
export function replayPos(r: Replay, i: number, t: number): { f: FloorId; x: number; y: number; flags: number } | null {
  const k = frameAt(r, t);
  const a = r.frames[k];
  if (!a || a.a.length <= i * 4 || a.a[i * 4] < 0) return null;
  const f = a.a[i * 4] as FloorId;
  let x = a.a[i * 4 + 1] / 10;
  let y = a.a[i * 4 + 2] / 10;
  const b = r.frames[k + 1];
  if (b && b.a.length > i * 4 && b.a[i * 4] === a.a[i * 4]) {
    const bx = b.a[i * 4 + 1] / 10;
    const by = b.a[i * 4 + 2] / 10;
    const u = Math.max(0, Math.min(1, (t - a.t) / Math.max(0.001, b.t - a.t)));
    if (Math.hypot(bx - x, by - y) < 4) {
      x += (bx - x) * u;
      y += (by - y) * u;
    }
  }
  return { f, x, y, flags: a.a[i * 4 + 3] };
}

/** Index of the last frame at or before t. */
export function frameAt(r: Replay, t: number): number {
  let lo = 0;
  let hi = r.frames.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (r.frames[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
