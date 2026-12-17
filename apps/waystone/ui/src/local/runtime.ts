// The one model held in memory on this device: loading it, unloading it when idle, noticing
// when the browser was closed while loading one (on a phone that means it was too big).

import type { LoadedInfo } from '../api/types';
import type { EventBus } from './events';
import type { Engine, LoadedModel, LoadOptions } from './engine';
import { memoryMb, PAGER_SETTINGS } from './engine';
import { filesOf } from './catalog';
import { storageId, type ModelFiles } from './files';
import type { InstalledModel, LocalStore } from './store';

/** Survives a crash of the tab: set before a load starts, cleared when it ends or the page closes normally. */
export interface LoadMarks {
  begin(modelId: string): void;
  end(): void;
  /** A load that was under way when the page last went away without closing normally. */
  stale(): string | null;
}

export class MemoryMarks implements LoadMarks {
  private current: string | null = null;
  begin(modelId: string): void {
    this.current = modelId;
  }
  end(): void {
    this.current = null;
  }
  stale(): string | null {
    return this.current;
  }
}

const MARK_KEY = 'waystone.loading';

export class LocalStorageMarks implements LoadMarks {
  constructor() {
    // A reload or navigation is not a crash: the page closes normally and says so.
    addEventListener('pagehide', () => this.end());
  }
  begin(modelId: string): void {
    try {
      localStorage.setItem(MARK_KEY, modelId);
    } catch {
      // Without storage the crash simply goes unnoticed.
    }
  }
  end(): void {
    try {
      localStorage.removeItem(MARK_KEY);
    } catch {
      // ignore
    }
  }
  stale(): string | null {
    try {
      return localStorage.getItem(MARK_KEY);
    } catch {
      return null;
    }
  }
}

/** Runs one task at a time, in order. */
export class Queue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

export interface RuntimeDeps {
  engine: () => Promise<Engine>;
  files: ModelFiles;
  store: LocalStore;
  bus: EventBus;
  marks: LoadMarks;
  now: () => number;
}

export class Runtime {
  private engine: Engine | null = null;
  private current: { model: InstalledModel; loaded: LoadedModel; options: LoadOptions } | null = null;
  private busy = 0;
  private lastUsed = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: RuntimeDeps) {}

  loadedId(): string | null {
    return this.current?.model.id ?? null;
  }

  isLoaded(modelId: string, options: LoadOptions): boolean {
    const c = this.current;
    return !!c && c.model.id === modelId && c.options.ctx === options.ctx && c.options.threads === options.threads && c.options.useGpu === options.useGpu;
  }

  info(): LoadedInfo[] {
    const c = this.current;
    if (!c) return [];
    const need = memoryMb(c.model.entry, c.loaded.ctx);
    return [
      {
        model_id: c.model.id,
        ctx: c.loaded.ctx,
        rss_mb: null,
        held_mb: need,
        estimate_mb: need,
        idle_s: this.busy > 0 ? 0 : Math.max(0, Math.round((this.deps.now() - this.lastUsed) / 1000)),
        busy: this.busy > 0,
        load_ms: c.loaded.loadMs,
        embedding: false,
      },
    ];
  }

  details(): LoadedModel | null {
    return this.current?.loaded ?? null;
  }

  /** Load `model` unless it is already in memory with these options. Another model is unloaded first. */
  async ensure(model: InstalledModel, options: LoadOptions): Promise<{ loaded: LoadedModel; loadedNow: boolean }> {
    this.clearIdle();
    if (this.current && this.isLoaded(model.id, options)) {
      this.lastUsed = this.deps.now();
      return { loaded: this.current.loaded, loadedNow: false };
    }
    if (this.current) await this.unload();
    const engine = await this.engineInstance();
    this.deps.bus.emit({ type: 'model', event: 'loading', model_id: model.id });
    this.deps.marks.begin(model.id);
    try {
      const file = await this.deps.files.open(model.id);
      let loadWith = options;
      if (model.entry.engine === 'pager') {
        // Every part, read where it is stored: the engine reads the weights from these files as it runs.
        const files = [file];
        for (let i = 1; i < filesOf(model.entry).length; i++) files.push(await this.deps.files.open(storageId(model.id, i)));
        loadWith = { ...options, pager: { files, ...PAGER_SETTINGS } };
      }
      const loaded = await engine.load(model.id, file, loadWith);
      this.current = { model, loaded, options };
      this.lastUsed = this.deps.now();
      this.deps.bus.emit({ type: 'model', event: 'loaded', model_id: model.id, load_ms: loaded.loadMs });
      return { loaded, loadedNow: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.bus.emit({ type: 'model', event: 'failed', model_id: model.id, message });
      throw error;
    } finally {
      this.deps.marks.end();
    }
  }

  async unload(reason = 'requested'): Promise<boolean> {
    this.clearIdle();
    const current = this.current;
    if (!current) return false;
    this.current = null;
    await this.engine?.unload();
    this.deps.bus.emit({ type: 'model', event: 'unloaded', model_id: current.model.id, reason });
    return true;
  }

  /** Mark the model busy for the length of `task`. */
  async use<T>(task: () => Promise<T>): Promise<T> {
    this.busy++;
    this.clearIdle();
    try {
      return await task();
    } finally {
      this.busy--;
      this.lastUsed = this.deps.now();
    }
  }

  /** Unload after `minutes` without use (0: keep it loaded). */
  scheduleIdle(minutes: number): void {
    this.clearIdle();
    if (minutes <= 0 || !this.current) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.busy === 0) void this.unload('idle');
    }, minutes * 60_000);
  }

  async engineInstance(): Promise<Engine> {
    if (!this.engine) this.engine = await this.deps.engine();
    return this.engine;
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
