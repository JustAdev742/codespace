import { Context, token } from './context';
import { EventBus } from './events';
import { Profiler } from './profiler';

/** Simulation runs at a fixed 60 Hz; rendering runs at display rate with interpolation. */
export const FIXED_DT = 1 / 60;
/** Never simulate more than this many fixed steps per frame (spiral-of-death guard). */
export const MAX_FIXED_STEPS = 5;

/**
 * Update order. Systems run in ascending phase; equal phases keep registration order.
 * Gaps leave room for systems that must sit between two others.
 */
export const Phase = {
  Input: 0,
  Network: 100,
  PreSimulation: 200,
  Physics: 300,
  PostPhysics: 400,
  AI: 500,
  Gameplay: 600,
  Animation: 700,
  Camera: 800,
  Audio: 900,
  World: 1000,
  Render: 1100,
  UI: 1200,
} as const;
export type PhaseValue = (typeof Phase)[keyof typeof Phase] | number;

export interface System {
  readonly name: string;
  readonly phase: PhaseValue;
  /** Systems may be toggled at runtime (pause menus, cutscenes, debug). Default true. */
  enabled?: boolean;
  /** Called once, in phase order, after every system has been registered. */
  init?(ctx: Context): void | Promise<void>;
  /** Fixed-rate simulation step (FIXED_DT, scaled by engine.timeScale). */
  fixedUpdate?(dt: number): void;
  /** Once per rendered frame, after all fixed steps of that frame. */
  update?(dt: number): void;
  /** After update; alpha in [0,1) is the interpolation factor between the last two fixed steps. */
  lateUpdate?(dt: number, alpha: number): void;
  /** After every system's lateUpdate: per-frame state is reset here (input edges, counters). */
  endFrame?(): void;
  dispose?(): void;
}

export const EngineToken = token<Engine>('engine');
export const EventsToken = token<EventBus>('events');
export const ProfilerToken = token<Profiler>('profiler');

export class Engine {
  readonly ctx = new Context();
  readonly events = new EventBus();
  readonly profiler = new Profiler();

  /** 1 = real time. 0 freezes simulation but keeps rendering (photo mode, menus). */
  timeScale = 1;
  paused = false;
  /** Seconds of simulated (scaled) time since start. */
  simTime = 0;
  /** Fixed steps simulated since start. */
  tick = 0;
  frame = 0;
  /** Interpolation factor of the last frame. */
  alpha = 0;

  readonly #systems: System[] = [];
  #accumulator = 0;
  #lastTime = -1;
  #running = false;
  #rafId = 0;
  #initialized = false;

  constructor() {
    this.ctx.provide(EngineToken, this);
    this.ctx.provide(EventsToken, this.events);
    this.ctx.provide(ProfilerToken, this.profiler);
  }

  add<S extends System>(system: S): S {
    if (this.#systems.some((s) => s.name === system.name)) {
      throw new Error(`System name already registered: ${system.name}`);
    }
    // Stable insertion by phase.
    let i = this.#systems.length;
    while (i > 0 && this.#systems[i - 1]!.phase > system.phase) i--;
    this.#systems.splice(i, 0, system);
    if (this.#initialized && system.init) {
      void Promise.resolve(system.init(this.ctx)).catch((e) => console.error(`[engine] late init of ${system.name} failed`, e));
    }
    return system;
  }

  remove(system: System): void {
    const i = this.#systems.indexOf(system);
    if (i >= 0) {
      this.#systems.splice(i, 1);
      system.dispose?.();
    }
  }

  get systems(): readonly System[] {
    return this.#systems;
  }

  find<S extends System>(name: string): S | undefined {
    return this.#systems.find((s) => s.name === name) as S | undefined;
  }

  async init(onProgress?: (fraction: number, label: string) => void): Promise<void> {
    const list = [...this.#systems];
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      onProgress?.(i / list.length, s.name);
      if (s.init) {
        const t0 = performance.now();
        await s.init(this.ctx);
        const ms = performance.now() - t0;
        if (ms > 50) console.info(`[engine] init ${s.name}: ${ms.toFixed(0)} ms`);
      }
    }
    onProgress?.(1, 'ready');
    this.#initialized = true;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#lastTime = -1;
    const loop = (t: number) => {
      if (!this.#running) return;
      this.#rafId = requestAnimationFrame(loop);
      const dt = this.#lastTime < 0 ? FIXED_DT : (t - this.#lastTime) / 1000;
      this.#lastTime = t;
      this.step(dt);
    };
    this.#rafId = requestAnimationFrame(loop);
    this.events.emit('engine:started');
  }

  stop(): void {
    this.#running = false;
    cancelAnimationFrame(this.#rafId);
  }

  get running(): boolean {
    return this.#running;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.events.emit('engine:paused', { paused });
  }

  /**
   * Advance one rendered frame by `realDt` seconds. Public so tests and the
   * headless harness can drive the engine deterministically without rAF.
   */
  step(realDt: number): void {
    const prof = this.profiler;
    prof.beginFrame();
    const dtFrame = Math.min(Math.max(realDt, 0), 0.25);
    const scale = this.paused ? 0 : this.timeScale;
    this.#accumulator += dtFrame * scale;

    let steps = 0;
    while (this.#accumulator >= FIXED_DT && steps < MAX_FIXED_STEPS) {
      for (const s of this.#systems) {
        if (s.enabled === false || !s.fixedUpdate) continue;
        prof.begin(s.name);
        s.fixedUpdate(FIXED_DT);
        prof.end(s.name);
      }
      this.#accumulator -= FIXED_DT;
      this.simTime += FIXED_DT;
      this.tick++;
      steps++;
    }
    if (steps === MAX_FIXED_STEPS && this.#accumulator > FIXED_DT) {
      // Drop the backlog instead of spiralling; the game slows down rather than freezing.
      this.#accumulator = 0;
    }
    this.alpha = this.#accumulator / FIXED_DT;

    const dt = dtFrame * scale;
    for (const s of this.#systems) {
      if (s.enabled === false || !s.update) continue;
      prof.begin(s.name);
      s.update(dt);
      prof.end(s.name);
    }
    for (const s of this.#systems) {
      if (s.enabled === false || !s.lateUpdate) continue;
      prof.begin(s.name);
      s.lateUpdate(dt, this.alpha);
      prof.end(s.name);
    }
    for (const s of this.#systems) {
      if (s.enabled === false || !s.endFrame) continue;
      s.endFrame();
    }
    this.frame++;
    prof.endFrame(steps);
  }

  dispose(): void {
    this.stop();
    for (const s of [...this.#systems].reverse()) s.dispose?.();
    this.#systems.length = 0;
    this.events.clear();
  }
}
