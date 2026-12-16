import type { Log } from '../log';
import type { ServerMetrics } from '../metrics';

/**
 * The authoritative simulation clock: calls GameHost.tick() at a fixed rate (TICK_HZ) and
 * records how long each tick took (ServerMetrics.tickMs -> p50/p95/p99 in /metrics).
 *
 * Ticks are scheduled against absolute deadlines (start + n * period), so timer jitter does
 * not accumulate into drift. When the process falls more than MAX_CATCH_UP periods behind
 * (a long GC pause, a debugger, an overloaded host) the missed ticks are dropped instead of
 * being replayed in a burst, and counted in metrics.lateTicks.
 *
 * The loop does no allocation per tick.
 */

/** What the game layer exposes to the server shell (health, metrics, shutdown). */
export interface GameHost {
  /** Live sessions hosted by this process. */
  readonly sessionCount: number;
  /** Connected players across those sessions. */
  readonly playerCount: number;
  /** Advance the simulation by `dtS` seconds. Must not throw. */
  tick(dtS: number, tickNo: number): void;
  /** Stop admitting players, persist state and tell clients where to go. */
  drain(reason: string): Promise<void>;
}

/**
 * Stage-1 host: no gameplay sessions yet (they arrive with the real-time layer). It keeps the
 * shell, health and metrics honest: zero sessions, zero players.
 */
export class IdleGameHost implements GameHost {
  readonly sessionCount = 0;
  readonly playerCount = 0;
  tick(): void {}
  async drain(): Promise<void> {}
}

const MAX_CATCH_UP = 3;

export class TickLoop {
  readonly periodMs: number;
  #timer: NodeJS.Timeout | null = null;
  #next = 0;
  #tickNo = 0;
  #running = false;

  constructor(
    readonly hz: number,
    private readonly host: GameHost,
    private readonly metrics: ServerMetrics,
    private readonly log: Log,
  ) {
    this.periodMs = 1000 / hz;
  }

  get running(): boolean {
    return this.#running;
  }

  get tickNo(): number {
    return this.#tickNo;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#next = performance.now() + this.periodMs;
    this.#schedule();
  }

  stop(): void {
    this.#running = false;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #schedule(): void {
    if (!this.#running) return;
    this.#timer = setTimeout(this.#run, Math.max(0, this.#next - performance.now()));
  }

  readonly #run = (): void => {
    const start = performance.now();
    const behind = start - this.#next;
    if (behind > this.periodMs * MAX_CATCH_UP) {
      const dropped = Math.floor(behind / this.periodMs);
      this.metrics.lateTicks += dropped;
      this.#next += dropped * this.periodMs;
      this.log.warn({ droppedTicks: dropped, behindMs: Math.round(behind) }, '[loop] fell behind: skipping ticks');
    } else if (behind > this.periodMs) {
      this.metrics.lateTicks++;
    }
    try {
      this.host.tick(this.periodMs / 1000, this.#tickNo++);
    } catch (err) {
      this.log.error({ err }, '[loop] tick threw');
    }
    this.metrics.ticks++;
    this.metrics.tickMs.push(performance.now() - start);
    this.#next += this.periodMs;
    this.#schedule();
  };
}
