/**
 * Lightweight CPU profiler: per-system time per frame (exponentially smoothed), frame-time
 * percentiles over a rolling window, plus whatever render counters the renderer reports.
 * Everything here is measured, never estimated — tests and the perf report read it.
 */
export interface RenderCounters {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
}

export interface ProfileReport {
  frames: number;
  fps: number;
  frameMs: { avg: number; p50: number; p95: number; p99: number; max: number };
  fixedStepsPerFrame: number;
  systemsMs: Record<string, number>;
  render: RenderCounters;
  heapMB: number | null;
  custom: Record<string, number>;
}

const WINDOW = 600;

export class Profiler {
  enabled = true;
  readonly #open = new Map<string, number>();
  readonly #acc = new Map<string, number>();
  readonly #smoothed = new Map<string, number>();
  readonly #frameTimes = new Float32Array(WINDOW);
  #frameCount = 0;
  #frameStart = 0;
  #lastFrameStart = -1;
  #stepsSmoothed = 1;
  render: RenderCounters = { drawCalls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };
  readonly custom: Record<string, number> = {};

  beginFrame(): void {
    const now = performance.now();
    if (this.#lastFrameStart >= 0) {
      this.#frameTimes[this.#frameCount % WINDOW] = now - this.#lastFrameStart;
      this.#frameCount++;
    }
    this.#lastFrameStart = now;
    this.#frameStart = now;
    this.#acc.clear();
  }

  begin(name: string): void {
    if (!this.enabled) return;
    this.#open.set(name, performance.now());
  }

  end(name: string): void {
    if (!this.enabled) return;
    const t0 = this.#open.get(name);
    if (t0 === undefined) return;
    this.#acc.set(name, (this.#acc.get(name) ?? 0) + performance.now() - t0);
  }

  /** Time an arbitrary block; nests fine with distinct names. */
  measure<T>(name: string, fn: () => T): T {
    this.begin(name);
    try {
      return fn();
    } finally {
      this.end(name);
    }
  }

  endFrame(fixedSteps: number): void {
    const k = 0.05;
    for (const [name, ms] of this.#acc) {
      const prev = this.#smoothed.get(name);
      this.#smoothed.set(name, prev === undefined ? ms : prev + (ms - prev) * k);
    }
    this.#stepsSmoothed += (fixedSteps - this.#stepsSmoothed) * k;
    this.custom['frameCpuMs'] = performance.now() - this.#frameStart;
  }

  setCounter(name: string, value: number): void {
    this.custom[name] = value;
  }

  report(): ProfileReport {
    const n = Math.min(this.#frameCount, WINDOW);
    const arr = Array.from(this.#frameTimes.subarray(0, n)).sort((a, b) => a - b);
    const pct = (p: number) => (n ? arr[Math.min(n - 1, Math.floor(p * n))]! : 0);
    const avg = n ? arr.reduce((a, b) => a + b, 0) / n : 0;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return {
      frames: this.#frameCount,
      fps: avg > 0 ? 1000 / avg : 0,
      frameMs: { avg, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: n ? arr[n - 1]! : 0 },
      fixedStepsPerFrame: this.#stepsSmoothed,
      systemsMs: Object.fromEntries(this.#smoothed),
      render: { ...this.render },
      heapMB: mem ? mem.usedJSHeapSize / 1048576 : null,
      custom: { ...this.custom },
    };
  }

  resetWindow(): void {
    this.#frameCount = 0;
    this.#lastFrameStart = -1;
  }
}
