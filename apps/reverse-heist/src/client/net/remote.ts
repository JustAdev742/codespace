// Snapshot streams from the server. Each snap carries only the keys that
// changed; events (operator) and radio messages (crew) arrive incrementally.

import type { OpCommand, OpResult } from "../../sim/operator";
import type { CrewCommand, CrewResult } from "../../sim/crewcmd";
import type { CrewView, OpView } from "../../sim/views";
import type { MatchResult } from "../../sim/scoring";
import type { CrewMsg, SimEvent } from "../../sim/state";
import type { ServerMsg } from "../../net/protocol";
import type { OpSource, Snapshot } from "../game/source";
import type { Connection } from "./conn";
import type { CrewSource } from "../crew/source";

class Stream<V extends Record<string, unknown>, Item extends { id: number }> {
  cur: { view: V; at: number } | null = null;
  prev: { view: V; at: number } | null = null;
  items: Item[] = [];
  res: MatchResult | null = null;
  private listeners = new Set<() => void>();
  private off: () => void;

  constructor(
    protected conn: Connection,
    private incremental: string,
  ) {
    this.off = conn.on((m) => this.onMsg(m));
  }

  private onMsg(m: ServerMsg) {
    if (m.t === "snap") {
      const delta = m.view as Partial<V>;
      const fresh = (delta[this.incremental as keyof V] as unknown as Item[] | undefined) ?? [];
      if (m.full) this.items = [];
      for (const it of fresh) if (!this.items.length || it.id > this.items[this.items.length - 1].id) this.items.push(it);
      if (this.items.length > 300) this.items.splice(0, this.items.length - 300);
      const base = m.full || !this.cur ? ({} as V) : this.cur.view;
      const view = { ...base, ...delta, [this.incremental]: fresh } as V;
      this.prev = m.full ? null : this.cur;
      this.cur = { view, at: performance.now() };
      this.emit();
    } else if (m.t === "result") {
      this.res = m.result;
      this.emit();
    }
  }

  protected emit() {
    this.listeners.forEach((l) => l());
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  dispose() {
    this.off();
    this.listeners.clear();
  }
}

export class RemoteOpSource extends Stream<OpView & Record<string, unknown>, SimEvent> implements OpSource {
  readonly local = false;
  constructor(conn: Connection) {
    super(conn, "events");
  }
  current(): Snapshot | null {
    return this.cur;
  }
  previous(): Snapshot | null {
    return this.prev;
  }
  log() {
    return this.items;
  }
  send(cmd: OpCommand): Promise<OpResult> {
    return this.conn.command("op", cmd);
  }
  setPaused() {
    /* a shared match cannot be paused */
  }
  paused() {
    return false;
  }
  setSpeed() {
    /* real time only */
  }
  speed() {
    return 1;
  }
  result() {
    return this.res;
  }
  memory() {
    return null;
  }
}

export class RemoteCrewSource extends Stream<CrewView & Record<string, unknown>, CrewMsg> implements CrewSource {
  readonly local = false;
  constructor(conn: Connection) {
    super(conn, "msgs");
  }
  view(): CrewView | null {
    return this.cur?.view ?? null;
  }
  previous(): CrewView | null {
    return this.prev?.view ?? null;
  }
  at(): number {
    return this.cur?.at ?? 0;
  }
  messages() {
    return this.items;
  }
  send(cmd: CrewCommand): Promise<CrewResult> {
    return this.conn.command("crew", cmd);
  }
  result() {
    return this.res;
  }
}
