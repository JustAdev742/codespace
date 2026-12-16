/**
 * window.__ISLA__ — the automation surface used by Playwright tests, the screenshot
 * harness and the perf harness. Systems register named commands/queries here; tests must
 * never reach into internals any other way. Keep every command synchronous-safe and
 * JSON-serialisable in its return value.
 */
type DebugFn = (...args: never[]) => unknown;

export interface IslaDebugApi {
  /** True once the first frame after loading has been rendered. */
  ready: boolean;
  /** Last fatal error message, if boot failed. */
  error: string | null;
  /** Invoke a registered command. */
  call(name: string, ...args: unknown[]): unknown;
  /** Names of registered commands. */
  commands(): string[];
  [name: string]: unknown;
}

const registry = new Map<string, DebugFn>();

export const debugApi: IslaDebugApi = {
  ready: false,
  error: null,
  call(name: string, ...args: unknown[]) {
    const fn = registry.get(name);
    if (!fn) throw new Error(`Unknown debug command: ${name}`);
    return (fn as (...a: unknown[]) => unknown)(...args);
  },
  commands() {
    return [...registry.keys()].sort();
  },
};

/** Register a debug command; it is also exposed directly as window.__ISLA__[name]. */
export function registerDebug(name: string, fn: DebugFn): void {
  if (name === 'ready' || name === 'error' || name === 'call' || name === 'commands') {
    throw new Error(`Reserved debug name: ${name}`);
  }
  // Two systems claiming one name is a bug that hides: the later one silently wins.
  if (registry.has(name) && registry.get(name) !== fn) console.warn(`[debug] command "${name}" registered twice; the later one wins`);
  registry.set(name, fn);
  debugApi[name] = fn;
}

declare global {
  interface Window {
    __ISLA__: IslaDebugApi;
  }
}

if (typeof window !== 'undefined') window.__ISLA__ = debugApi;
