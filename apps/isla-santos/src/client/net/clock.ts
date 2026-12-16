/**
 * Network timing for the online client (pure, unit-tested in clock.test.ts).
 *
 * ClockSync: Ping { t: client ms } -> Pong { t, s: server ms }. Each pair gives a round-trip
 * time and an estimate of the server clock offset (assuming symmetric paths). The offset is
 * taken from the lowest-RTT sample of the recent window (least queuing, least asymmetry);
 * RTT and jitter are exponential moving averages, jitter being the mean deviation of RTT.
 *
 * SnapshotTimeline: maps snapshot server ticks to local time for interpolation. A snapshot
 * built at tick n has server time n * tickMs; arrival time minus that is the "lateness"
 * (latency plus a constant clock difference). The timeline follows the EARLIEST arrivals
 * (lowest lateness) quickly and drifts toward later ones slowly, so network jitter becomes
 * buffering instead of visible stutter. renderTime() = now - lateness - delay gives the
 * server time to draw remote entities at: about `delayMs` behind the newest snapshot.
 */

const RTT_WINDOW = 8;

export class ClockSync {
  /** Server time minus local time (ms). */
  offsetMs = 0;
  rttMs = 0;
  minRttMs = Infinity;
  jitterMs = 0;
  samples = 0;
  readonly #window: Array<{ rtt: number; offset: number }> = [];

  /** Record a Pong received at local time `now` (ms, same clock as `sentAt`). */
  pong(sentAt: number, serverTime: number, now: number): void {
    const rtt = Math.max(0, now - sentAt);
    const offset = serverTime + rtt / 2 - now;
    this.#window.push({ rtt, offset });
    if (this.#window.length > RTT_WINDOW) this.#window.shift();
    let best = this.#window[0]!;
    for (const s of this.#window) if (s.rtt < best.rtt) best = s;
    this.offsetMs = best.offset;
    if (this.samples === 0) {
      this.rttMs = rtt;
      this.jitterMs = 0;
    } else {
      this.jitterMs += (Math.abs(rtt - this.rttMs) - this.jitterMs) * 0.25;
      this.rttMs += (rtt - this.rttMs) * 0.2;
    }
    this.minRttMs = Math.min(this.minRttMs, rtt);
    this.samples++;
  }

  /** Estimated server time (ms since epoch) at local time `now`. */
  serverNow(now: number): number {
    return now + this.offsetMs;
  }

  reset(): void {
    this.offsetMs = 0;
    this.rttMs = 0;
    this.minRttMs = Infinity;
    this.jitterMs = 0;
    this.samples = 0;
    this.#window.length = 0;
  }
}

export class SnapshotTimeline {
  /** Local arrival time minus server time of the earliest-arriving recent snapshots (ms). */
  #lateness = 0;
  #ready = false;
  /** Smoothed spread of arrival lateness: how much jitter the delay must absorb (ms). */
  spreadMs = 0;

  constructor(
    public tickMs: number,
    /** How far behind the newest snapshot remote entities are drawn (ms). */
    public delayMs = 100,
    /** Lateness drifts toward later arrivals at this fraction per snapshot. */
    private readonly drift = 0.02,
  ) {}

  get ready(): boolean {
    return this.#ready;
  }

  /** Server time (ms on the tick timeline) of a snapshot built at `tick`. */
  tickTime(tick: number): number {
    return tick * this.tickMs;
  }

  /** Record a snapshot of `tick` arriving at local time `now`. */
  observe(tick: number, now: number): void {
    const lateness = now - tick * this.tickMs;
    if (!this.#ready) {
      this.#lateness = lateness;
      this.#ready = true;
      return;
    }
    const d = lateness - this.#lateness;
    this.spreadMs += (Math.abs(d) - this.spreadMs) * 0.1;
    // a big jump (server restart, long stall, tick skip) resynchronises at once
    if (Math.abs(d) > 1_000) this.#lateness = lateness;
    else if (d < 0) this.#lateness = lateness;
    else this.#lateness += d * this.drift;
  }

  /** Server tick-time at which to sample remote entities at local time `now`. */
  renderTime(now: number): number {
    return now - this.#lateness - this.delayMs;
  }

  reset(): void {
    this.#ready = false;
    this.#lateness = 0;
    this.spreadMs = 0;
  }
}
