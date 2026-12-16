/**
 * Process metrics for /metrics and the load test: tick duration percentiles over a sliding
 * window, bytes and messages in/out per second, process CPU % and memory. Counters are plain
 * numbers bumped from hot paths (no allocation); percentiles are computed on request.
 *
 * Byte counts are WebSocket payload bytes as handed to/received from the ws library. They
 * exclude WebSocket framing (2-14 bytes per message) and TCP/IP headers.
 */

/** Fixed-size ring of samples with on-demand percentiles. */
export class SampleWindow {
  readonly #buf: Float64Array;
  #n = 0;
  #i = 0;
  #max = 0;

  constructor(capacity: number) {
    this.#buf = new Float64Array(capacity);
  }

  push(v: number): void {
    this.#buf[this.#i] = v;
    this.#i = (this.#i + 1) % this.#buf.length;
    if (this.#n < this.#buf.length) this.#n++;
    if (v > this.#max) this.#max = v;
  }

  get count(): number {
    return this.#n;
  }

  percentiles(ps: readonly number[]): number[] {
    if (this.#n === 0) return ps.map(() => 0);
    const sorted = this.#buf.slice(0, this.#n).sort();
    return ps.map((p) => sorted[Math.min(this.#n - 1, Math.max(0, Math.ceil((p / 100) * this.#n) - 1))]!);
  }

  mean(): number {
    let s = 0;
    for (let k = 0; k < this.#n; k++) s += this.#buf[k]!;
    return this.#n ? s / this.#n : 0;
  }

  /** Largest sample since the last reset (not just in the window). */
  get maxEver(): number {
    return this.#max;
  }

  reset(): void {
    this.#n = 0;
    this.#i = 0;
    this.#max = 0;
  }
}

/** Per-second counters over a sliding window of whole seconds. */
export class RateCounter {
  readonly #buckets: Float64Array;
  readonly #stamps: Float64Array;
  total = 0;

  constructor(readonly windowS = 5) {
    this.#buckets = new Float64Array(windowS + 1);
    this.#stamps = new Float64Array(windowS + 1).fill(-1);
  }

  add(v: number, nowMs = Date.now()): void {
    const sec = Math.floor(nowMs / 1000);
    const i = sec % this.#buckets.length;
    if (this.#stamps[i] !== sec) {
      this.#stamps[i] = sec;
      this.#buckets[i] = 0;
    }
    this.#buckets[i]! += v;
    this.total += v;
  }

  /** Average per second over the last `windowS` complete seconds. */
  perSecond(nowMs = Date.now()): number {
    const sec = Math.floor(nowMs / 1000);
    let sum = 0;
    for (let k = 1; k <= this.windowS; k++) {
      const s = sec - k;
      const i = ((s % this.#buckets.length) + this.#buckets.length) % this.#buckets.length;
      if (this.#stamps[i] === s) sum += this.#buckets[i]!;
    }
    return sum / this.windowS;
  }
}

export class ServerMetrics {
  /** Tick durations (ms) over the last 60 s at 30 Hz. */
  readonly tickMs: SampleWindow;
  /** Snapshot build+send portion of ticks that sent snapshots (ms). */
  readonly snapshotMs: SampleWindow;
  readonly bytesIn = new RateCounter();
  readonly bytesOut = new RateCounter();
  readonly msgsIn = new RateCounter();
  readonly msgsOut = new RateCounter();
  ticks = 0;
  /** Ticks that started more than one period late. */
  lateTicks = 0;
  movesRejected = 0;
  movesAccepted = 0;
  protocolErrors = 0;
  snapshotsSent = 0;
  /** Snapshots not sent because the client's socket was backed up. */
  snapshotsSkipped = 0;
  shotsAccepted = 0;
  shotsRejected = 0;
  rpcCalls = 0;
  rpcErrors = 0;
  chatMessages = 0;
  /** WebSocket upgrades refused for too many connections from one IP or the connect rate. */
  upgradesRefused = 0;
  /** Connections cut because they stopped reading (send buffer above MAX_BUFFERED_BYTES). */
  slowConsumersCut = 0;
  readonly startedAt = Date.now();
  #cpuLast = process.cpuUsage();
  #cpuLastAt = performance.now();
  #cpuPercent = 0;

  constructor(tickHz: number) {
    this.tickMs = new SampleWindow(Math.max(60, tickHz * 60));
    this.snapshotMs = new SampleWindow(Math.max(60, tickHz * 60));
  }

  /** Sample process CPU usage since the previous call (call about once per second). */
  sampleCpu(): number {
    const now = performance.now();
    const usage = process.cpuUsage(this.#cpuLast);
    const wallUs = (now - this.#cpuLastAt) * 1000;
    if (wallUs > 0) this.#cpuPercent = ((usage.user + usage.system) / wallUs) * 100;
    this.#cpuLast = process.cpuUsage();
    this.#cpuLastAt = now;
    return this.#cpuPercent;
  }

  get cpuPercent(): number {
    return this.#cpuPercent;
  }

  snapshot(): MetricsTick {
    const [p50, p95, p99, wmax] = this.tickMs.percentiles([50, 95, 99, 100]);
    const [s50, s95, s99] = this.snapshotMs.percentiles([50, 95, 99]);
    const mem = process.memoryUsage();
    return {
      ticks: this.ticks,
      lateTicks: this.lateTicks,
      tickMs: {
        p50: round(p50!), p95: round(p95!), p99: round(p99!), mean: round(this.tickMs.mean()), windowMax: round(wmax!),
        max: round(this.tickMs.maxEver), samples: this.tickMs.count,
      },
      snapshotMs: { p50: round(s50!), p95: round(s95!), p99: round(s99!) },
      bytesInPerSec: Math.round(this.bytesIn.perSecond()),
      bytesOutPerSec: Math.round(this.bytesOut.perSecond()),
      msgsInPerSec: Math.round(this.msgsIn.perSecond()),
      msgsOutPerSec: Math.round(this.msgsOut.perSecond()),
      bytesInTotal: this.bytesIn.total,
      bytesOutTotal: this.bytesOut.total,
      movesAccepted: this.movesAccepted,
      movesRejected: this.movesRejected,
      protocolErrors: this.protocolErrors,
      snapshotsSent: this.snapshotsSent,
      snapshotsSkipped: this.snapshotsSkipped,
      shotsAccepted: this.shotsAccepted,
      shotsRejected: this.shotsRejected,
      rpcCalls: this.rpcCalls,
      rpcErrors: this.rpcErrors,
      chatMessages: this.chatMessages,
      upgradesRefused: this.upgradesRefused,
      slowConsumersCut: this.slowConsumersCut,
      cpuPercent: Math.round(this.#cpuPercent * 10) / 10,
      memory: { rssMb: Math.round(mem.rss / 1048576), heapUsedMb: Math.round(mem.heapUsed / 1048576) },
      uptimeS: Math.round((Date.now() - this.startedAt) / 1000),
    };
  }
}

export interface MetricsTick {
  ticks: number;
  lateTicks: number;
  /** Percentiles, mean and windowMax over the sliding window (60 s); max since start. */
  tickMs: { p50: number; p95: number; p99: number; mean: number; windowMax: number; max: number; samples: number };
  snapshotMs: { p50: number; p95: number; p99: number };
  bytesInPerSec: number;
  bytesOutPerSec: number;
  msgsInPerSec: number;
  msgsOutPerSec: number;
  bytesInTotal: number;
  bytesOutTotal: number;
  movesAccepted: number;
  movesRejected: number;
  protocolErrors: number;
  snapshotsSent: number;
  snapshotsSkipped: number;
  shotsAccepted: number;
  shotsRejected: number;
  rpcCalls: number;
  rpcErrors: number;
  chatMessages: number;
  upgradesRefused: number;
  slowConsumersCut: number;
  cpuPercent: number;
  memory: { rssMb: number; heapUsedMb: number };
  uptimeS: number;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
