/**
 * The mission runner: one attempt at a job, as a small state machine with no rendering in it.
 * The mission system feeds it the player's position each simulation step and turns what it
 * says (MissionEvent) into HUD lines, blips, the waypoint, sounds and the payout.
 *
 * A job is a list of stops (MissionScript). The player heads for the current one; reaching it
 * (inside its radius, slowed down when it is a hand-over) plays the lines said there and moves
 * on to the next. Lines are spoken one after another; an objective appears once the lines
 * before it are done, so the two never fight for the bottom of the screen. The attempt fails
 * when the player dies or the time limit runs out, and passes at the last stop.
 */
import type { PlayerMode } from '../../core/contracts';
import type { CastMember } from './cast';

/** A line of dialogue: who says it, what, and for how long it stays on screen (s). */
export type Line = readonly [speaker: string, text: string, seconds: number];

export interface Stop {
  /** Where (m, ground plane). */
  x: number;
  z: number;
  /** Counts as reached inside this radius on foot (m); a vehicle gets VEHICLE_REACH more. */
  radius: number;
  /** Name on the map and in the objective. */
  label: string;
  /** Objective while heading there (HUD rich text: *highlight*). */
  objective: string;
  /** A hand-over: only counts once the player has slowed down in it. */
  stop?: boolean;
  /** Said on arrival. */
  arrive?: readonly Line[];
  /** Who waits there while it is the target. */
  who?: CastMember;
}

export interface MissionScript {
  /** Catalogue id (src/shared/services/catalogMissions.ts): payout, time limit, cooldown. */
  id: string;
  /** Name on the banner and the map. */
  title: string;
  /** Where the job is picked up. */
  start: { x: number; z: number; label: string };
  /** Who gives it, waiting by the start marker while it is offered and until the first stop. */
  giver?: CastMember;
  /** Said when the job starts. */
  brief: readonly Line[];
  stops: readonly Stop[];
}

export type MissionEvent =
  | { type: 'say'; line: Line }
  | { type: 'objective'; text: string | null }
  | { type: 'target'; stop: Stop | null; index: number }
  | { type: 'reached'; stop: Stop; index: number }
  | { type: 'passed'; elapsedS: number }
  | { type: 'failed'; reason: string };

export interface MissionInput {
  x: number;
  z: number;
  /** Ground speed (m/s). */
  speed: number;
  mode: PlayerMode;
}

/** Extra reach for a player in a vehicle (m): the car's own size. */
export const VEHICLE_REACH = 2.5;
/** A hand-over counts below this speed (m/s): a walk, or a car rolling to a stop. */
export const HANDOVER_SPEED = 4;
/** A spoken line needs at least this long on screen, whatever its script says (s). */
const MIN_LINE_S = 1.5;

export type MissionState = 'running' | 'passed' | 'failed';

export class MissionRunner {
  state: MissionState = 'running';
  /** The stop being headed for. */
  index = 0;
  /** Simulation time since the start (s). */
  elapsed = 0;
  /** True while lines are still waiting to be said. */
  get talking(): boolean {
    return this.#queue.length > 0 || this.#lineLeft > 0;
  }
  readonly #queue: Array<{ kind: 'line'; line: Line } | { kind: 'objective'; text: string }> = [];
  #lineLeft = 0;

  constructor(
    readonly script: MissionScript,
    /** Seconds the attempt may take. */
    readonly timeLimitS: number,
  ) {
    if (!script.stops.length) throw new Error(`mission ${script.id} has no stops`);
  }

  /** The opening: the brief, the first target, its objective once the brief is said. */
  begin(): MissionEvent[] {
    const out: MissionEvent[] = [{ type: 'target', stop: this.script.stops[0]!, index: 0 }];
    for (const line of this.script.brief) this.#queue.push({ kind: 'line', line });
    this.#queue.push({ kind: 'objective', text: this.script.stops[0]!.objective });
    this.#drain(0, out);
    return out;
  }

  /** One simulation step of `dt` seconds. */
  step(dt: number, p: MissionInput): MissionEvent[] {
    const out: MissionEvent[] = [];
    // After the last stop, the lines said there still play out, one after another.
    if (this.state === 'passed') this.#drain(dt, out);
    if (this.state !== 'running') return out;
    this.elapsed += dt;
    if (p.mode === 'dead') return this.#fail('You died.', out);
    if (this.elapsed > this.timeLimitS) return this.#fail('Time ran out.', out);
    const stop = this.script.stops[this.index]!;
    if (this.#reached(stop, p)) {
      out.push({ type: 'reached', stop, index: this.index });
      for (const line of stop.arrive ?? []) this.#queue.push({ kind: 'line', line });
      this.index++;
      if (this.index >= this.script.stops.length) {
        this.state = 'passed';
        this.#lineLeft = 0;
        this.#drain(0, out);
        out.push({ type: 'objective', text: null }, { type: 'target', stop: null, index: this.index }, { type: 'passed', elapsedS: this.elapsed });
        return out;
      }
      const next = this.script.stops[this.index]!;
      out.push({ type: 'objective', text: null }, { type: 'target', stop: next, index: this.index });
      this.#queue.push({ kind: 'objective', text: next.objective });
    }
    this.#drain(dt, out);
    return out;
  }

  /** Seconds left of the time limit. */
  get remaining(): number {
    return Math.max(0, this.timeLimitS - this.elapsed);
  }

  /** Abandons the attempt (the player quits the job, or a debug command). */
  abandon(reason: string): MissionEvent[] {
    if (this.state !== 'running') return [];
    return this.#fail(reason, []);
  }

  #reached(stop: Stop, p: MissionInput): boolean {
    const inVehicle = p.mode === 'vehicle';
    const reach = stop.radius + (inVehicle ? VEHICLE_REACH : 0);
    if (Math.hypot(p.x - stop.x, p.z - stop.z) > reach) return false;
    return !stop.stop || p.speed < HANDOVER_SPEED;
  }

  /** Plays queued lines and objectives in order, one line at a time. */
  #drain(dt: number, out: MissionEvent[]): void {
    this.#lineLeft -= dt;
    while (this.#queue.length && this.#lineLeft <= 0) {
      const next = this.#queue.shift()!;
      if (next.kind === 'line') {
        out.push({ type: 'say', line: next.line });
        this.#lineLeft = Math.max(MIN_LINE_S, next.line[2]);
      } else out.push({ type: 'objective', text: next.text });
    }
  }

  #fail(reason: string, out: MissionEvent[]): MissionEvent[] {
    this.state = 'failed';
    this.#queue.length = 0;
    this.#lineLeft = 0;
    out.push({ type: 'objective', text: null }, { type: 'target', stop: null, index: this.index }, { type: 'failed', reason });
    return out;
  }
}
