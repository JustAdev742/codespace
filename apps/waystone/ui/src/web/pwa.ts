// The page's side of the service worker: register it, notice when a new version is ready, switch
// to it only when the person asks ("Update ready", then "Reload now"), and on the very first
// visit reload once, when nothing would be lost, so the page is served with the headers that
// let llama.cpp use several threads.

import { activeDownloads, appStore, type AppState } from '../state/app';
import { hasUnsentDrafts } from '../state/chat';
import { createStore, useStore } from '../lib/store';
import { normaliseBase } from '../lib/router';
import { ISOLATION_RELOAD_KEY, ISOLATION_UNAVAILABLE_KEY } from './keys';
import type { ToWorker, WorkerStatus } from './sw-core';

export interface PwaState {
  /** The browser can run the service worker here (and this is a production build). */
  supported: boolean;
  registered: boolean;
  registrationError: string | null;
  /** This page is served by the service worker. */
  controlled: boolean;
  /** A new version is installed and waits until the person reloads into it. */
  updateReady: boolean;
  /** "Reload now" was pressed; the switch is under way. */
  applying: boolean;
  /** Why "Reload now" did not switch, when it did not. */
  applyError: string | null;
  checking: boolean;
  lastCheck: number | null;
  checkError: string | null;
  /** What the active worker has stored (offline readiness), when asked. */
  worker: WorkerStatus | null;
}

export const pwaStore = createStore<PwaState>({
  supported: false,
  registered: false,
  registrationError: null,
  controlled: false,
  updateReady: false,
  applying: false,
  applyError: null,
  checking: false,
  lastCheck: null,
  checkError: null,
  worker: null,
});

export function usePwa<S>(selector: (state: PwaState) => S): S {
  return useStore(pwaStore, selector);
}

const BASE = normaliseBase(import.meta.env.BASE_URL);
/** Look for a new version this often while the app is open, and when it comes back into view. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
const CHECK_ON_RETURN_MS = 30 * 60 * 1000;

let registration: ServiceWorkerRegistration | null = null;

function readStorage(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // Storage is optional.
  }
}

const local = () => window.localStorage;
const session = () => window.sessionStorage;

// ---- is it safe to reload? ----

/** Why a reload now would lose something, or null when it would not. */
export function reloadWouldLose(state: AppState, unsentDrafts: boolean, activeElement: Element | null, openDialog: boolean): string | null {
  if (activeDownloads(state).length > 0) return 'a model is downloading';
  if (state.loadingModels.length > 0) return 'a model is loading';
  if ((state.status?.busy.length ?? 0) > 0) return 'an answer is being written';
  if ((state.status?.loaded.length ?? 0) > 0) return 'a model is in memory';
  if (unsentDrafts) return 'a message is not sent yet';
  if (openDialog) return 'a dialog is open';
  if (activeElement && (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement || (activeElement as HTMLElement).isContentEditable)) return 'you are typing';
  return null;
}

function idleNow(): boolean {
  const openDialog = document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]') !== null;
  return reloadWouldLose(appStore.get(), hasUnsentDrafts(), document.activeElement, openDialog) === null;
}

// ---- the first visit: reload once to become cross-origin isolated ----

/** Run after a reload made for isolation: if it did not help, do not try again in this browser. */
function settleIsolationReload(): void {
  if (readStorage(session, ISOLATION_RELOAD_KEY) !== 'pending') return;
  writeStorage(session, ISOLATION_RELOAD_KEY, 'done');
  if (!window.crossOriginIsolated && navigator.serviceWorker?.controller) {
    // Keyed to the browser version: a later version may honour the worker's headers.
    writeStorage(local, ISOLATION_UNAVAILABLE_KEY, navigator.userAgent);
  }
}

function isolationUnavailable(): boolean {
  return readStorage(local, ISOLATION_UNAVAILABLE_KEY) === navigator.userAgent;
}

/** The worker took over a page that loaded without it: reload once, when idle, to be isolated. */
function reloadForIsolation(): void {
  if (window.crossOriginIsolated || isolationUnavailable() || readStorage(session, ISOLATION_RELOAD_KEY) !== null) return;
  const started = Date.now();
  const attempt = () => {
    if (window.crossOriginIsolated) return;
    if (idleNow()) {
      writeStorage(session, ISOLATION_RELOAD_KEY, 'pending');
      window.location.reload();
      return;
    }
    // Busy: try again for a minute; after that the next start is isolated anyway.
    if (Date.now() - started < 60_000) window.setTimeout(attempt, 2_500);
  };
  attempt();
}

// ---- updates ----

function watchInstalling(worker: ServiceWorker | null): void {
  if (!worker) return;
  const onState = () => {
    // A worker that installs while another controls the page is an update; the first one is not.
    if (worker.state === 'installed' && navigator.serviceWorker.controller) pwaStore.patch({ updateReady: true });
    if (worker.state === 'activated') void refreshWorkerStatus();
  };
  worker.addEventListener('statechange', onState);
  onState();
}

function track(reg: ServiceWorkerRegistration): void {
  registration = reg;
  pwaStore.patch({ registered: true, registrationError: null });
  if (reg.waiting && navigator.serviceWorker.controller) pwaStore.patch({ updateReady: true });
  watchInstalling(reg.installing);
  reg.addEventListener('updatefound', () => watchInstalling(reg.installing));
}

/** Whether the app may look for updates now: not in offline mode, and not without a network. */
function mayCheck(): boolean {
  return !(appStore.get().status?.offline ?? false) && navigator.onLine !== false;
}

/** Ask the site whether there is a newer version. The browser downloads and installs it in the
 *  background; the page offers "Reload now" once it is ready. */
export async function checkForUpdate(): Promise<void> {
  if (!registration || pwaStore.get().checking) return;
  if (!mayCheck()) {
    pwaStore.patch({ checkError: (appStore.get().status?.offline ?? false) ? 'Offline mode is on, so Waystone does not check for updates.' : 'This device is offline.' });
    return;
  }
  pwaStore.patch({ checking: true, checkError: null });
  try {
    await registration.update();
    pwaStore.patch({ lastCheck: Date.now() });
  } catch (error) {
    pwaStore.patch({ checkError: `The check did not reach the site (${error instanceof Error ? error.message : String(error)}).` });
  } finally {
    pwaStore.patch({ checking: false });
  }
}

/** How long "Reload now" waits for the new version to start taking over. */
export const SWITCH_TIMEOUT_MS = 30_000;
export const SWITCH_STALLED = 'The new version has not taken over yet. Close Waystone and open it again to switch.';

/** The parts of a waiting service worker that the switch uses. */
export interface SwitchingWorker {
  readonly state: string;
  postMessage(message: ToWorker): void;
  addEventListener(type: 'statechange', listener: () => void): void;
}

export interface SwitchHooks {
  reload(): void;
  /** The new version did not start taking over in time; this page keeps the current one. */
  stalled(): void;
  /** A newer version replaced it before it took over; that one offers itself in turn. */
  superseded(): void;
  setTimeout(fn: () => void, ms: number): void;
}

/** Ask the waiting worker to take over, and reload once it is active. Never before: the reload
 *  would open the old version, and the new one deletes the old version's files as it takes over,
 *  which leaves that page without its scripts. (The page also reloads on "controllerchange",
 *  which comes first, when the new worker claims it.) */
export function switchTo(waiting: SwitchingWorker, hooks: SwitchHooks, timeoutMs = SWITCH_TIMEOUT_MS): void {
  let settled = false;
  const settle = (action: () => void) => {
    if (settled) return;
    settled = true;
    action();
  };
  waiting.addEventListener('statechange', () => {
    if (waiting.state === 'activated') settle(hooks.reload);
    else if (waiting.state === 'redundant') settle(hooks.superseded);
  });
  waiting.postMessage({ type: 'skip-waiting' });
  hooks.setTimeout(() => {
    // 'activating' is fine: the reload follows when it is done.
    if (waiting.state === 'installed') settle(hooks.stalled);
  }, timeoutMs);
}

let reloading = false;

function reloadOnce(): void {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

/** Switch to the version that is ready: the worker takes over and the page reloads into it. */
export function applyUpdate(): void {
  const waiting = registration?.waiting ?? null;
  pwaStore.patch({ applying: true, applyError: null });
  if (!waiting) {
    // Another window switched already: this page only has to load the new version.
    reloadOnce();
    return;
  }
  switchTo(waiting, {
    reload: reloadOnce,
    stalled: () => pwaStore.patch({ applying: false, applyError: SWITCH_STALLED }),
    superseded: () => pwaStore.patch({ applying: false, updateReady: false }),
    setTimeout: (fn, ms) => void window.setTimeout(fn, ms),
  });
}

/** Ask the active worker what it has stored, for Settings ("works offline"). */
export async function refreshWorkerStatus(): Promise<WorkerStatus | null> {
  const active = registration?.active ?? navigator.serviceWorker?.controller ?? null;
  if (!active) return null;
  const reply = await new Promise<WorkerStatus | null>((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), 3_000);
    channel.port1.onmessage = (event: MessageEvent<WorkerStatus>) => {
      window.clearTimeout(timer);
      resolve(event.data);
    };
    active.postMessage({ type: 'status' } satisfies ToWorker, [channel.port2]);
  });
  if (reply) pwaStore.patch({ worker: reply });
  return reply;
}

function scheduleChecks(): void {
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && mayCheck()) void checkForUpdate();
  }, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !mayCheck()) return;
    const last = pwaStore.get().lastCheck ?? 0;
    if (Date.now() - last > CHECK_ON_RETURN_MS) void checkForUpdate();
  });
}

/** The app's status, once the in-browser API has answered (offline mode lives there). */
function statusLoaded(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (appStore.get().status) return resolve();
    const timer = window.setTimeout(done, timeoutMs);
    const unsubscribe = appStore.subscribe(() => {
      if (appStore.get().status) done();
    });
    function done() {
      window.clearTimeout(timer);
      unsubscribe();
      resolve();
    }
  });
}

/** The page has finished loading, so storing the app for offline use does not slow its start. */
function pageLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => window.addEventListener('load', () => resolve(), { once: true }));
}

export async function startServiceWorker(): Promise<void> {
  const sw = navigator.serviceWorker;
  const supported = import.meta.env.PROD && window.isSecureContext && !!sw;
  pwaStore.patch({ supported, controlled: !!sw?.controller });
  if (!supported) return;
  settleIsolationReload();

  const hadController = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    pwaStore.patch({ controlled: !!sw.controller });
    if (pwaStore.get().applying) {
      reloadOnce();
      return;
    }
    if (!hadController) {
      // The first install took over this page.
      void refreshWorkerStatus();
      reloadForIsolation();
      return;
    }
    // Another window switched to a new version (or a switch that stalled here went through
    // later); this page still runs the old one, and a reload now opens the new one.
    pwaStore.patch({ updateReady: true, applyError: null });
  });

  await Promise.all([statusLoaded(10_000), pageLoaded()]);
  // In offline mode, a page the worker already serves does not ask the site for anything.
  if (hadController && !mayCheck()) {
    const existing = await sw.getRegistration(BASE);
    if (existing) {
      track(existing);
      scheduleChecks();
      void refreshWorkerStatus();
      return;
    }
  }
  try {
    const reg = await sw.register(`${BASE}sw.js`, { scope: BASE, updateViaCache: 'none' });
    track(reg);
    pwaStore.patch({ lastCheck: Date.now() });
    scheduleChecks();
    if (sw.controller) void refreshWorkerStatus();
  } catch (error) {
    pwaStore.patch({ registrationError: error instanceof Error ? error.message : String(error) });
  }
}
