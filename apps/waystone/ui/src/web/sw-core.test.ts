import { describe, expect, it } from 'vitest';
import { cacheName, isOwnOldCache, isolatedHeaders, needsPolicy, nullBodyStatus, precacheList, route, SHA_HEADER, storedHeaders, toHex, type SwManifest } from './sw-core';

const entry = (path: string, sha = 'a'.repeat(64)) => ({ path, sha256: sha, bytes: 10 });

const MANIFEST: SwManifest = {
  version: '0123456789abcdef',
  build: '0.1.0 (test)',
  shell: [entry('index.html'), entry('assets/index-abc.js'), entry('assets/index-abc.css'), entry('manifest.webmanifest'), entry('icons/icon-192.png'), entry('favicon.svg')],
  wasm: { main: entry('wllama/wllama.wasm', 'b'.repeat(64)), compat: entry('wllama/wllama-compat.wasm', 'c'.repeat(64)) },
  networkFirst: ['catalog.json'],
  csp: "connect-src 'self' https://huggingface.co",
};

const scope = new URL('https://example.github.io/codespace/app/');
const get = (path: string, mode = 'cors') => ({ method: 'GET', url: new URL(path, scope.origin).href, mode });

describe('service worker: what it answers', () => {
  it('serves the app page for the app and every route inside it', () => {
    expect(route(get('/codespace/app/', 'navigate'), scope, MANIFEST)).toEqual({ kind: 'index' });
    expect(route(get('/codespace/app/index.html', 'navigate'), scope, MANIFEST)).toEqual({ kind: 'index' });
    expect(route(get('/codespace/app/chat/c-123', 'navigate'), scope, MANIFEST)).toEqual({ kind: 'index' });
    expect(route(get('/codespace/app/models', 'navigate'), scope, MANIFEST)).toEqual({ kind: 'index' });
    // A file that is not part of the app is the network's business, even when navigated to.
    expect(route(get('/codespace/app/notes.txt', 'navigate'), scope, MANIFEST)).toEqual({ kind: 'pass' });
  });

  it('serves files of this version from the cache, the catalog network-first', () => {
    expect(route(get('/codespace/app/assets/index-abc.js'), scope, MANIFEST)).toEqual({ kind: 'precached', entry: MANIFEST.shell[1] });
    expect(route(get('/codespace/app/wllama/wllama-compat.wasm'), scope, MANIFEST)).toEqual({ kind: 'precached', entry: MANIFEST.wasm.compat });
    expect(route(get('/codespace/app/catalog.json'), scope, MANIFEST)).toEqual({ kind: 'network-first', path: 'catalog.json' });
  });

  it('leaves model files, other sites, other paths and anything but GET alone', () => {
    expect(route(get('/codespace/app/test-models/pebble.gguf'), scope, MANIFEST).kind).toBe('pass');
    expect(route(get('/codespace/app/models/x.gguf'), scope, MANIFEST).kind).toBe('pass');
    expect(route({ method: 'GET', url: 'https://huggingface.co/unsloth/x/resolve/abc/model.gguf', mode: 'cors' }, scope, MANIFEST).kind).toBe('pass');
    expect(route(get('/codespace/other-project/', 'navigate'), scope, MANIFEST).kind).toBe('pass');
    expect(route(get('/codespace/app-old/', 'navigate'), scope, MANIFEST).kind).toBe('pass');
    expect(route({ ...get('/codespace/app/assets/index-abc.js'), method: 'HEAD' }, scope, MANIFEST).kind).toBe('pass');
    expect(route(get('/codespace/app/assets/unknown.js'), scope, MANIFEST).kind).toBe('pass');
    expect(route(get('/codespace/app/.vite/manifest.json'), scope, MANIFEST).kind).toBe('pass');
  });

  it('works at the root of a site too', () => {
    const root = new URL('https://waystone.example/');
    expect(route({ method: 'GET', url: 'https://waystone.example/', mode: 'navigate' }, root, MANIFEST)).toEqual({ kind: 'index' });
    expect(route({ method: 'GET', url: 'https://waystone.example/wllama/wllama.wasm', mode: 'cors' }, root, MANIFEST)).toEqual({ kind: 'precached', entry: MANIFEST.wasm.main });
  });

  it('stores the shell and only the llama.cpp build this device runs', () => {
    const main = precacheList(MANIFEST, false).map((e) => e.path);
    const compat = precacheList(MANIFEST, true).map((e) => e.path);
    expect(main).toContain('wllama/wllama.wasm');
    expect(main).not.toContain('wllama/wllama-compat.wasm');
    expect(compat).toContain('wllama/wllama-compat.wasm');
    expect(compat).not.toContain('wllama/wllama.wasm');
    expect(main).not.toContain('catalog.json');
  });

  it('serves the expert-pager builds checked against their hashes, but stores neither until a page asks', () => {
    const pager = { main: entry('wllama/wllama-pager.wasm', 'd'.repeat(64)), compat: entry('wllama/wllama-pager-compat.wasm', 'e'.repeat(64)) };
    const withPager: SwManifest = { ...MANIFEST, pager };
    expect(route(get('/codespace/app/wllama/wllama-pager.wasm'), scope, withPager)).toEqual({ kind: 'precached', entry: pager.main });
    expect(route(get('/codespace/app/wllama/wllama-pager-compat.wasm'), scope, withPager)).toEqual({ kind: 'precached', entry: pager.compat });
    for (const compat of [false, true]) expect(precacheList(withPager, compat).map((e) => e.path).filter((p) => p.includes('pager'))).toEqual([]);
    // A build without them leaves the requests to the network.
    expect(route(get('/codespace/app/wllama/wllama-pager.wasm'), scope, MANIFEST).kind).toBe('pass');
  });
});

describe('service worker: caches', () => {
  it('names one cache per version and base path, and deletes only its own old ones', () => {
    const current = cacheName('/codespace/app/', 'v2');
    expect(current).toBe('waystone-app:/codespace/app/:v2');
    expect(isOwnOldCache('waystone-app:/codespace/app/:v1', '/codespace/app/', current)).toBe(true);
    expect(isOwnOldCache(current, '/codespace/app/', current)).toBe(false);
    // Another copy of the app on the same site, and caches that are not the app's.
    expect(isOwnOldCache('waystone-app:/codespace/app-beta/:v1', '/codespace/app/', current)).toBe(false);
    expect(isOwnOldCache('other-cache', '/codespace/app/', current)).toBe(false);
  });
});

describe('service worker: headers', () => {
  it('adds cross-origin isolation to every response and the policy to pages and scripts', () => {
    const html = isolatedHeaders(new Headers({ 'content-type': 'text/html; charset=utf-8' }), MANIFEST.csp);
    expect(html.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(html.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(html.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(html.get('content-security-policy')).toBe(MANIFEST.csp);
    const script = isolatedHeaders(new Headers({ 'content-type': 'text/javascript' }), MANIFEST.csp);
    expect(script.get('content-security-policy')).toBe(MANIFEST.csp);
    const wasm = isolatedHeaders(new Headers({ 'content-type': 'application/wasm' }), MANIFEST.csp);
    expect(wasm.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(wasm.get('content-security-policy')).toBeNull();
    expect(wasm.get('content-type')).toBe('application/wasm');
  });

  it('recognises documents and scripts by their type', () => {
    expect(needsPolicy('text/html')).toBe(true);
    expect(needsPolicy('application/javascript; charset=utf-8')).toBe(true);
    expect(needsPolicy('text/css')).toBe(false);
    expect(needsPolicy(null)).toBe(false);
  });

  it('stores a decoded body without its transfer encoding, marked with its hash', () => {
    const stored = storedHeaders(new Headers({ 'content-type': 'text/css', 'content-encoding': 'gzip', 'content-length': '12' }), 'f'.repeat(64));
    expect(stored.get('content-encoding')).toBeNull();
    expect(stored.get('content-length')).toBeNull();
    expect(stored.get(SHA_HEADER)).toBe('f'.repeat(64));
    expect(stored.get('content-type')).toBe('text/css');
  });

  it('knows which statuses carry no body', () => {
    expect(nullBodyStatus(204)).toBe(true);
    expect(nullBodyStatus(304)).toBe(true);
    expect(nullBodyStatus(200)).toBe(false);
  });

  it('writes digests as lower-case hex', () => {
    expect(toHex(new Uint8Array([0, 15, 255]).buffer)).toBe('000fff');
  });
});
