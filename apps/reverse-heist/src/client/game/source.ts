// A match the operator workstation can drive. The single-player runner below
// and the multiplayer network client implement the same interface, so the
// workstation never knows (or cares) where the simulation is running.

import { Sim } from "../../sim/sim";
import { applyOp, type OpCommand, type OpResult } from "../../sim/operator";
import { operatorView, type OpView } from "../../sim/views";
import { computeResult, type MatchResult } from "../../sim/scoring";
import type { MatchConfig } from "../../sim/config";
import type { OperatorProfile } from "../../sim/crew/memory";
import type { SimEvent } from "../../sim/state";
import { TICK_HZ } from "../../sim/types";

export interface Snapshot {
  view: OpView;
  at: number;
}

export interface OpSource {
  readonly local: boolean;
  current(): Snapshot | null;
  previous(): Snapshot | null;
  /** full event history received so far (newest last) */
  log(): SimEvent[];
  subscribe(fn: () => void): () => void;
  send(cmd: OpCommand): Promise<OpResult>;
  setPaused(p: boolean): void;
  paused(): boolean;
  setSpeed(s: number): void;
  speed(): number;
  result(): MatchResult | null;
  memory(): OperatorProfile | null;
  dispose(): void;
}

export class LocalMatch implements OpSource {
  readonly local = true;
  readonly sim: Sim;
  private cur: Snapshot | null = null;
  private prev: Snapshot | null = null;
  private events: SimEvent[] = [];
  private cursor = 0;
  private listeners = new Set<() => void>();
  private timer: number | null = null;
  private last = 0;
  private acc = 0;
  private isPaused = false;
  private spd = 1;
  private res: MatchResult | null = null;

  constructor(cfg: MatchConfig) {
    this.sim = new Sim(cfg);
    this.publish();
    this.last = performance.now();
    this.timer = window.setInterval(() => this.pump(), 1000 / 30);
    // automated tests read the simulation through this handle (?debug in the URL)
    if (new URLSearchParams(window.location.search).has("debug")) (window as unknown as { __heist: unknown }).__heist = { sim: this.sim, match: this };
  }

  private pump() {
    const now = performance.now();
    const dt = Math.min(0.5, (now - this.last) / 1000);
    this.last = now;
    if (this.isPaused || this.res) return;
    this.acc += dt * this.spd;
    let steps = 0;
    while (this.acc >= 1 / TICK_HZ && steps < 8) {
      this.sim.step();
      this.acc -= 1 / TICK_HZ;
      steps++;
      if (this.sim.outcome) break;
    }
    if (steps > 0) this.publish();
    if (this.sim.outcome && !this.res) {
      this.res = computeResult(this.sim);
      this.emit();
    }
  }

  private publish() {
    const view = operatorView(this.sim, this.cursor);
    if (view.events.length) {
      this.cursor = view.events[view.events.length - 1].id;
      this.events.push(...view.events);
      if (this.events.length > 300) this.events.splice(0, this.events.length - 300);
    }
    this.prev = this.cur;
    this.cur = { view, at: performance.now() };
    this.emit();
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }

  current() {
    return this.cur;
  }
  previous() {
    return this.prev;
  }
  log() {
    return this.events;
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  async send(cmd: OpCommand): Promise<OpResult> {
    const r = applyOp(this.sim, cmd);
    // reflect the change immediately, without waiting for the next tick
    this.publish();
    return r;
  }
  setPaused(p: boolean) {
    this.isPaused = p;
    this.sim.paused = p;
    this.last = performance.now();
    this.emit();
  }
  paused() {
    return this.isPaused;
  }
  setSpeed(s: number) {
    this.spd = Math.max(1, Math.min(3, s));
    this.emit();
  }
  speed() {
    return this.spd;
  }
  result() {
    return this.res;
  }
  memory() {
    return this.sim.memory;
  }
  dispose() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}
