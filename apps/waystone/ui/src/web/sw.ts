// The web app's service worker: built by build/web-app.ts into sw.js (one plain script, not
// minified, so anyone can read what it does). It keeps the app working offline, adds the
// headers that let llama.cpp use several threads on a static host, and installs updates in the
// background; the page asks before it switches to one ("Update ready").
//
// It never touches model files (the origin private file system) or the app's data
// (IndexedDB), so both survive every update.

import { needsCompatBuild } from '../local/device';
import {
  cacheName,
  isOwnOldCache,
  isolatedHeaders,
  nullBodyStatus,
  precacheList,
  route,
  routeTable,
  storedHeaders,
  SHA_HEADER,
  toHex,
  type PrecacheEntry,
  type Route,
  type SwManifest,
  type ToWorker,
  type WorkerStatus,
} from './sw-core';

// The parts of the service worker global scope used here (the project compiles against the DOM
// library, which does not describe workers).
interface WaitEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchRequestEvent extends WaitEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface WorkerMessageEvent extends WaitEvent {
  readonly data: unknown;
  readonly ports: readonly MessagePort[];
}
interface WorkerScope {
  readonly registration: { readonly scope: string };
  readonly clients: { claim(): Promise<void> };
  readonly navigator: Navigator;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: WaitEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchRequestEvent) => void): void;
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
}

declare const __WAYSTONE_SW__: SwManifest;

const worker = self as unknown as WorkerScope;
const manifest = __WAYSTONE_SW__;
const scope = new URL(worker.registration.scope);
const current = cacheName(scope.pathname, manifest.version);
const table = routeTable(manifest);
// The same test the page makes before it loads llama.cpp (Safari runs the compat build).
const compat = needsCompatBuild(worker.navigator.userAgent);

const at = (path: string) => new URL(path, scope).href;

async function sha256(body: ArrayBuffer): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', body));
}

/** Fetch one file of this version, check it, and return it ready to store. */
async function fetchChecked(entry: PrecacheEntry): Promise<Response> {
  const response = await fetch(at(entry.path), { cache: 'no-cache', credentials: 'same-origin' });
  if (!response.ok) throw new Error(`${entry.path} answered ${response.status}`);
  const body = await response.arrayBuffer();
  const actual = await sha256(body);
  if (actual !== entry.sha256) throw new Error(`${entry.path} on the server is not the file of this version (SHA-256 ${actual.slice(0, 12)}…, expected ${entry.sha256.slice(0, 12)}…)`);
  return new Response(body, { status: 200, statusText: 'OK', headers: storedHeaders(response.headers, entry.sha256) });
}

/** A file an earlier version already stored, if it is the same file. */
async function reuse(entry: PrecacheEntry, older: Cache[]): Promise<Response | null> {
  for (const cache of older) {
    const hit = await cache.match(at(entry.path));
    if (hit && hit.headers.get(SHA_HEADER) === entry.sha256) return hit;
  }
  return null;
}

async function olderCaches(): Promise<Cache[]> {
  const names = (await caches.keys()).filter((name) => isOwnOldCache(name, scope.pathname, current));
  return Promise.all(names.map((name) => caches.open(name)));
}

/** Store every file of this version. One that fails or does not match fails the install, and
 *  the browser tries again later; the version in use keeps working meanwhile. */
async function install(): Promise<void> {
  const cache = await caches.open(current);
  const older = await olderCaches();
  const queue = precacheList(manifest, compat);
  const work = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const url = at(entry.path);
      const have = await cache.match(url);
      if (have && have.headers.get(SHA_HEADER) === entry.sha256) continue;
      await cache.put(url, (await reuse(entry, older)) ?? (await fetchChecked(entry)));
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  // The expert-pager build, if an earlier version stored it and it has not changed: a model that needs it keeps working
  // offline after the update. Not fetched here: a device that never loads such a model never downloads it.
  const pager = manifest.pager ? (compat ? manifest.pager.compat : manifest.pager.main) : null;
  if (pager) {
    const kept = await reuse(pager, older);
    if (kept) await cache.put(at(pager.path), kept);
  }
  // The catalog and the images, best effort: the app keeps the catalog it read last in
  // IndexedDB too, and an image missing offline only leaves an icon out.
  for (const path of manifest.networkFirst) {
    try {
      const response = await fetch(at(path), { cache: 'no-cache', credentials: 'same-origin' });
      if (response.ok) await cache.put(at(path), response);
    } catch {
      // Offline during the install: the copy in IndexedDB still serves.
    }
  }
}

async function activate(): Promise<void> {
  for (const name of await caches.keys()) {
    if (isOwnOldCache(name, scope.pathname, current)) await caches.delete(name);
  }
  // Take over pages that opened before this worker, so they are served from the cache too.
  await worker.clients.claim();
}

/** The same response with the isolation headers (and the policy, for documents and scripts). */
function isolate(response: Response): Response {
  if (response.type === 'opaque' || response.type === 'opaqueredirect' || response.status === 0) return response;
  return new Response(nullBodyStatus(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: isolatedHeaders(response.headers, manifest.csp),
  });
}

async function respond(decision: Exclude<Route, { kind: 'pass' }>, request: Request): Promise<Response> {
  const cache = await caches.open(current);
  if (decision.kind === 'index') {
    const page = await cache.match(at('index.html'));
    return isolate(page ?? (await fetch(request)));
  }
  if (decision.kind === 'network-first') {
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(at(decision.path), response.clone());
      return isolate(response);
    } catch (error) {
      const stored = await cache.match(at(decision.path));
      if (stored) return isolate(stored);
      throw error;
    }
  }
  const stored = await cache.match(at(decision.entry.path));
  if (stored) return isolate(stored);
  // Not stored on this device (the other llama.cpp build, or a file the browser evicted).
  let fetched: Response;
  try {
    fetched = await fetchChecked(decision.entry);
  } catch (error) {
    return new Response(`Waystone could not get ${decision.entry.path}: ${error instanceof Error ? error.message : String(error)}. Reload the app.`, {
      status: 503,
      headers: isolatedHeaders(new Headers({ 'content-type': 'text/plain; charset=utf-8' }), null),
    });
  }
  await cache.put(at(decision.entry.path), fetched.clone());
  return isolate(fetched);
}

async function status(): Promise<WorkerStatus> {
  const cache = await caches.open(current);
  const wanted = precacheList(manifest, compat);
  const stored = await Promise.all(wanted.map(async (entry) => (await cache.match(at(entry.path)))?.headers.get(SHA_HEADER) === entry.sha256));
  return { version: manifest.version, build: manifest.build, wasm: compat ? 'compat' : 'main', stored: stored.filter(Boolean).length, total: wanted.length };
}

worker.addEventListener('install', (event) => event.waitUntil(install()));
worker.addEventListener('activate', (event) => event.waitUntil(activate()));

worker.addEventListener('fetch', (event) => {
  const decision = route(event.request, scope, manifest, table);
  if (decision.kind === 'pass') return;
  event.respondWith(respond(decision, event.request));
});

worker.addEventListener('message', (event) => {
  const message = event.data as ToWorker | null;
  if (message?.type === 'skip-waiting') {
    // Only when the person pressed "Reload now": an update never replaces a running page by itself.
    event.waitUntil(worker.skipWaiting());
  } else if (message?.type === 'status' && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(status().then((reply) => port.postMessage(reply)));
  }
});
