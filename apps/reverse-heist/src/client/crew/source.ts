// What the crew screen plays against. A multiplayer seat streams it from the
// server; crew practice runs the same simulation in the browser with the
// scripted operator at the desk, so the crew role is playable solo too.

import { Sim } from "../../sim/sim";
import { OperatorBot } from "../../sim/opbot";
import { applyCrew, type CrewCommand, type CrewResult } from "../../sim/crewcmd";
import { crewView, type CrewView } from "../../sim/views";
import { computeResult, type MatchResult } from "../../sim/scoring";
import { multiplayerConfig, crewRolesFor, type RoomSettings } from "../../sim/missions";
import type { CrewMsg } from "../../sim/state";
import type { CrewRole } from "../../sim/types";
import { TICK_HZ } from "../../sim/types";

export interface CrewSource {
  readonly local: boolean;
  view(): CrewView | null;
  previous(): CrewView | null;
  /** performance.now() when the current view arrived */
  at(): number;
  /** radio history received so far (newest last) */
  messages(): CrewMsg[];
  subscribe(fn: () => void): () => void;
  send(cmd: CrewCommand): Promise<CrewResult>;
  result(): MatchResult | null;
  dispose(): void;
}

const BOT_SKILL = { recruit: 0.3, operator: 0.5, veteran: 0.68, elite: 0.85 } as const;
const ME = "local-player";

export class LocalCrewMatch implements CrewSource {
  readonly local = true;
  readonly sim: Sim;
  readonly me: string;
  private bot: OperatorBot;
  private cur: CrewView | null = null;
  private prev: CrewView | null = null;
  private curAt = 0;
  private msgs: CrewMsg[] = [];
  private cursor = 0;
  private listeners = new Set<() => void>();
  private timer: number | null = null;
  private last = 0;
  private acc = 0;
  private res: MatchResult | null = null;

  constructor(settings: RoomSettings, role: CrewRole, seed: number) {
    const roles = crewRolesFor(settings.crewSize);
    const seats = roles.map((r) => ({ role: r, player: r === role ? ME : null }));
    this.sim = new Sim(multiplayerConfig(settings, seats, seed));
    this.bot = new OperatorBot(this.sim, BOT_SKILL[settings.difficulty], seed + 1);
    this.me = this.sim.criminals().find((a) => a.seat === ME)!.id;
    this.publish();
    this.last = performance.now();
    this.timer = window.setInterval(() => this.pump(), 1000 / 30);
    if (new URLSearchParams(window.location.search).has("debug")) (window as unknown as { __heist: unknown }).__heist = { sim: this.sim, match: this };
  }

  private pump() {
    const now = performance.now();
    const dt = Math.min(0.5, (now - this.last) / 1000);
    this.last = now;
    if (this.res) return;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= 1 / TICK_HZ && steps < 8) {
      this.bot.tick();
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
    const v = crewView(this.sim, this.me, this.cursor);
    if (v.msgs.length) {
      this.cursor = v.msgs[v.msgs.length - 1].id;
      this.msgs.push(...v.msgs);
      if (this.msgs.length > 300) this.msgs.splice(0, this.msgs.length - 300);
    }
    this.prev = this.cur;
    this.cur = v;
    this.curAt = performance.now();
    this.emit();
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }

  view() {
    return this.cur;
  }
  previous() {
    return this.prev;
  }
  at() {
    return this.curAt;
  }
  messages() {
    return this.msgs;
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  async send(cmd: CrewCommand): Promise<CrewResult> {
    const r = applyCrew(this.sim, this.me, cmd);
    this.publish();
    return r;
  }
  result() {
    return this.res;
  }
  dispose() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}
