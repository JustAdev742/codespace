import { describe, expect, it } from 'vitest';
import type { AppState } from '../state/app';
import { reloadWouldLose, switchTo, SWITCH_TIMEOUT_MS } from './pwa';

const idle = {
  downloads: {},
  loadingModels: [],
  status: { busy: [], loaded: [] },
} as unknown as AppState;

describe('pwa: when a reload would lose something', () => {
  it('reloads only when nothing is in progress', () => {
    expect(reloadWouldLose(idle, false, null, false)).toBeNull();
    expect(reloadWouldLose({ ...idle, downloads: { m: { model_id: 'm', state: 'downloading', received: 1, total: 2, bytes_per_sec: 0, message: null } } } as AppState, false, null, false)).toBe('a model is downloading');
    expect(reloadWouldLose({ ...idle, loadingModels: ['m'] }, false, null, false)).toBe('a model is loading');
    expect(reloadWouldLose({ ...idle, status: { busy: ['c'], loaded: [] } } as unknown as AppState, false, null, false)).toBe('an answer is being written');
    expect(reloadWouldLose({ ...idle, status: { busy: [], loaded: [{ model_id: 'm' }] } } as unknown as AppState, false, null, false)).toBe('a model is in memory');
    expect(reloadWouldLose(idle, true, null, false)).toBe('a message is not sent yet');
    expect(reloadWouldLose(idle, false, null, true)).toBe('a dialog is open');
  });

  it('does not count a finished or failed download', () => {
    const done = { ...idle, downloads: { m: { model_id: 'm', state: 'done', received: 2, total: 2, bytes_per_sec: 0, message: null } } } as AppState;
    expect(reloadWouldLose(done, false, null, false)).toBeNull();
  });
});

/** A waiting service worker whose state the test moves along. */
class FakeWorker extends EventTarget {
  state = 'installed';
  readonly messages: unknown[] = [];
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
  become(state: string): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

function startSwitch() {
  const worker = new FakeWorker();
  const calls: string[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  switchTo(worker, {
    reload: () => calls.push('reload'),
    stalled: () => calls.push('stalled'),
    superseded: () => calls.push('superseded'),
    setTimeout: (fn, ms) => void timers.push({ fn, ms }),
  });
  return { worker, calls, timers, deadline: () => timers.forEach((timer) => timer.fn()) };
}

describe('pwa: switching to a new version', () => {
  it('asks the waiting worker to take over and reloads only once it is active', () => {
    const { worker, calls, timers, deadline } = startSwitch();
    expect(worker.messages).toEqual([{ type: 'skip-waiting' }]);
    expect(timers.map((timer) => timer.ms)).toEqual([SWITCH_TIMEOUT_MS]);
    worker.become('activating');
    expect(calls).toEqual([]);
    worker.become('activated');
    expect(calls).toEqual(['reload']);
    deadline();
    expect(calls).toEqual(['reload']);
  });

  it('never reloads into the old version when the worker is slow: it says so instead', () => {
    const { worker, calls, deadline } = startSwitch();
    deadline();
    expect(calls).toEqual(['stalled']);
    // It may still take over later; the page then offers the update again (controllerchange).
    worker.become('activating');
    worker.become('activated');
    expect(calls).toEqual(['stalled']);
  });

  it('keeps waiting for a worker that is already taking over at the deadline', () => {
    const { worker, calls, deadline } = startSwitch();
    worker.become('activating');
    deadline();
    expect(calls).toEqual([]);
    worker.become('activated');
    expect(calls).toEqual(['reload']);
  });

  it('stops when a newer version replaces the waiting one', () => {
    const { worker, calls, deadline } = startSwitch();
    worker.become('redundant');
    deadline();
    expect(calls).toEqual(['superseded']);
  });
});
