// What the service worker decides, apart from the worker's globals so it can be tested in Node:
// which requests it answers, from where, the cache it keeps, and the headers it adds.
//
// The worker serves one version of the app at a time from one cache. Every file of that
// version is listed with its SHA-256 by the build (build/web-app.ts) and checked when it is
// stored, so a device never mixes files of two versions. The catalog and the images are the
// exceptions: read from the network first, kept for offline use, not checked. Model files are not here: they live
// in the origin private file system, which the worker never touches, so they survive updates.

/** One file of the build, relative to the app's base path. */
export interface PrecacheEntry {
  path: string;
  sha256: string;
  bytes: number;
}

/** What the build tells the worker. Embedded in sw.js, so any change to the app changes sw.js. */
export interface SwManifest {
  /** Changes whenever a file changes; names the cache. */
  version: string;
  /** For people: the app's version and build label. */
  build: string;
  /** The app shell: every device stores all of these. */
  shell: PrecacheEntry[];
  /** The two llama.cpp builds. A device stores the one it runs and fetches the other only if asked. */
  wasm: { main: PrecacheEntry; compat: PrecacheEntry };
  /** The same two builds with the expert pager, for a model that reads its weights from storage. Stored only once a
   *  page asks for one, and carried over to the next version when unchanged. */
  pager?: { main: PrecacheEntry; compat: PrecacheEntry };
  /** Read from the network first and kept for offline use: the model catalog, and the images,
   *  which a CDN may re-encode. Not checked against a hash. */
  networkFirst: string[];
  /** The page's Content-Security-Policy, sent again as a header so workers get it too. */
  csp: string;
}

export const CACHE_PREFIX = 'waystone-app';
/** Marks a stored response with the SHA-256 it was checked against. */
export const SHA_HEADER = 'x-waystone-sha256';

/** One cache per version and per base path, so two copies of the app on one site keep apart. */
export function cacheName(scopePath: string, version: string): string {
  return `${CACHE_PREFIX}:${scopePath}:${version}`;
}

/** Caches this app made for an earlier version: deleted once the new version is active. */
export function isOwnOldCache(name: string, scopePath: string, current: string): boolean {
  return name.startsWith(`${CACHE_PREFIX}:${scopePath}:`) && name !== current;
}

export type Route =
  /** Not ours: the browser fetches it as if there were no worker. */
  | { kind: 'pass' }
  /** The app's page, for its own address and for every route of the app (/chat, /models, …). */
  | { kind: 'index' }
  /** A file of this version: from the cache, checked against its hash when first stored. */
  | { kind: 'precached'; entry: PrecacheEntry }
  /** The catalog and the images: the network when it answers, the stored copy when not. */
  | { kind: 'network-first'; path: string };

const PASS: Route = { kind: 'pass' };

/** The files a device stores at install: the shell and the one llama.cpp build it will run. */
export function precacheList(manifest: SwManifest, compat: boolean): PrecacheEntry[] {
  return [...manifest.shell, compat ? manifest.wasm.compat : manifest.wasm.main];
}

export function routeTable(manifest: SwManifest): Map<string, PrecacheEntry> {
  const table = new Map<string, PrecacheEntry>();
  for (const entry of manifest.shell) table.set(entry.path, entry);
  table.set(manifest.wasm.main.path, manifest.wasm.main);
  table.set(manifest.wasm.compat.path, manifest.wasm.compat);
  if (manifest.pager) {
    table.set(manifest.pager.main.path, manifest.pager.main);
    table.set(manifest.pager.compat.path, manifest.pager.compat);
  }
  return table;
}

/**
 * How to answer a request. Only GET requests for this app's own files are answered; everything
 * else (Hugging Face downloads, other paths on the same site, test files) goes to the network
 * untouched.
 */
export function route(request: { method: string; url: string; mode: string }, scope: URL, manifest: SwManifest, table: Map<string, PrecacheEntry> = routeTable(manifest)): Route {
  if (request.method !== 'GET') return PASS;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return PASS;
  }
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return PASS;
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname.slice(scope.pathname.length));
  } catch {
    return PASS;
  }
  // Model files are never cached here: they belong in the private file system.
  if (rel.startsWith('test-models/') || rel.endsWith('.gguf')) return PASS;
  if (rel === '' || rel === 'index.html') return { kind: 'index' };
  if (manifest.networkFirst.includes(rel)) return { kind: 'network-first', path: rel };
  const entry = table.get(rel);
  if (entry) return { kind: 'precached', entry };
  // An address inside the app (a conversation, a page): the app's page handles it.
  if (request.mode === 'navigate' && !/\.[a-z0-9]{1,8}$/i.test(rel)) return { kind: 'index' };
  return PASS;
}

/** Types whose responses start a document or a worker, which take their policy from headers. */
export function needsPolicy(contentType: string | null): boolean {
  if (!contentType) return false;
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  return type === 'text/html' || type === 'text/javascript' || type === 'application/javascript';
}

/**
 * The headers that make the page cross-origin isolated, so llama.cpp can run on several threads
 * (static hosts such as GitHub Pages cannot send them). The page loads nothing from other sites
 * except fetches to Hugging Face, which use CORS, so requiring CORP or CORS breaks nothing.
 */
export function isolatedHeaders(source: Headers, csp: string | null): Headers {
  const headers = new Headers(source);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (csp && needsPolicy(headers.get('content-type'))) headers.set('Content-Security-Policy', csp);
  return headers;
}

/** Headers for a body that is stored decoded: drop the transfer details and record the hash. */
export function storedHeaders(source: Headers, sha256: string): Headers {
  const headers = new Headers(source);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.delete('transfer-encoding');
  headers.set(SHA_HEADER, sha256);
  return headers;
}

/** Statuses whose responses may not carry a body. */
export function nullBodyStatus(status: number): boolean {
  return status === 101 || status === 103 || status === 204 || status === 205 || status === 304;
}

export function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Messages between the page and the worker. */
export type ToWorker = { type: 'skip-waiting' } | { type: 'status' };

export interface WorkerStatus {
  version: string;
  build: string;
  /** The llama.cpp build this device stores. */
  wasm: 'main' | 'compat';
  /** Files of this version stored so far, and how many there are. */
  stored: number;
  total: number;
}
