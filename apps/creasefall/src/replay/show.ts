import { BALANCE, DT, WEAPONS } from '../config/balance.ts';
import { clamp01, lerp, smoothstep } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import type { DamageCause, SimEvent } from '../sim/types.ts';
import { weaponOf } from './tape.ts';
import type { Hit, Stage, Tape } from './tape.ts';

const R = BALANCE.replay;

/** `theirs` looks over the shoulder of whoever did it. `mine` stands behind the one it happened to. */
export type Side = 'theirs' | 'mine';

export interface Ending {
  /** Who it happened to, and who did it. -1 for nobody. */
  target: number;
  by: number;
  cause: DamageCause;
}

function standing(tape: Tape, sim: Sim, id: number, tick: number): boolean {
  const s = tape.stage(sim);
  s.seek(tick);
  return s.fighter(id)?.here ?? false;
}

/** Plays one ending from the tape: five seconds up to the last blow, which is slowed down, and a moment after. */
export class Show {
  readonly stage: Stage;
  readonly target: Fighter;
  readonly by: Fighter | null;
  readonly cause: DamageCause;
  readonly hits: readonly Hit[];
  /** Ticks where it starts, where the last blow falls, and where it stops. */
  readonly from: number;
  readonly cue: number;
  readonly to: number;
  side: Side;
  done = false;
  /** Seconds it has been running, whatever the speed. */
  age = 0;
  private clock: number;

  constructor(tape: Tape, sim: Sim, e: Ending) {
    const all = tape.hits(e.target), last = all.findLast((h) => h.last) ?? all.at(-1);
    this.cue = last?.tick ?? tape.last;
    this.from = Math.max(tape.first, this.cue - Math.round(R.back / DT));
    this.to = Math.min(tape.last, this.cue + Math.round(R.after / DT));
    this.hits = all.filter((h) => h.tick >= this.from && h.tick <= this.cue);
    this.stage = tape.stage(sim);
    this.stage.seek(this.from);
    this.clock = this.from;
    this.cause = e.cause;
    this.target = this.stage.fighter(e.target)!;
    // Somebody who was gone themselves by then has nothing to show.
    const by = e.by >= 0 && e.by !== e.target ? this.stage.fighter(e.by) : null;
    this.by = by && standing(tape, sim, e.by, this.cue) ? by : null;
    this.side = this.by ? 'theirs' : 'mine';
  }

  /** How fast time runs now: slower around the last blow. */
  get speed(): number {
    const s = (this.clock - this.cue) * DT;
    const k = smoothstep(-R.slowFrom - 0.16, -R.slowFrom, s) * (1 - smoothstep(R.slowTo, R.slowTo + 0.16, s));
    return lerp(1, R.slow, k);
  }

  /** Seconds to the last blow; negative after it. */
  get left(): number { return (this.cue - this.clock) * DT; }
  /** How far between the last tick and this one. */
  get alpha(): number { return clamp01(this.clock - this.stage.tick + 1); }
  get weapon(): string { const w = weaponOf(this.cause); return w ? WEAPONS[w].name : this.cause === 'fire' ? 'Fire' : this.cause === 'ink' ? 'Ink' : 'A fall'; }

  /** Runs on by some real time and hands over whatever happened, tick by tick. */
  advance(dt: number, go: (ev: SimEvent) => void): void {
    if (this.done) return;
    this.age += dt;
    this.clock = Math.min(this.to, this.clock + (dt / DT) * this.speed);
    while (this.stage.tick < this.clock) {
      const events = this.stage.step();
      if (!events) break;
      for (const e of events) go(e);
    }
    if (this.clock >= this.to) this.done = true;
  }
}

/** The blows of one opponent, as somebody would tell it: how many, and in how long. */
export function tally(hits: readonly Hit[], by: number): string | null {
  const theirs = hits.filter((h) => h.by === by);
  if (theirs.length === 0) return null;
  const span = (theirs.at(-1)!.tick - theirs[0]!.tick) * DT;
  // Pellets of one shot land together and count as one.
  const blows = new Set(theirs.map((h) => h.tick)).size;
  return blows === 1 ? 'A single hit' : `${blows} hits in ${span.toFixed(1)} s`;
}
