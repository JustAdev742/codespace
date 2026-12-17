import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONNECT_POLICY, precacheManifest, sitePath, tokenColours, webManifest } from './web-app';

const tokens = readFileSync(fileURLToPath(new URL('../src/styles/tokens.css', import.meta.url)), 'utf8');
const file = (path: string, sha = path.length.toString(16).padStart(64, '0')) => ({ path, sha256: sha, bytes: 100 });

describe('web build: base path', () => {
  it('normalises the base the app is served under', () => {
    expect(sitePath(undefined)).toBe('/');
    expect(sitePath('/')).toBe('/');
    expect(sitePath('codespace/app')).toBe('/codespace/app/');
    expect(sitePath('/codespace/app/')).toBe('/codespace/app/');
    expect(sitePath('./codespace/app//')).toBe('/codespace/app/');
  });
});

describe('web build: manifest and colours', () => {
  it('takes both themes from the design tokens', () => {
    expect(tokenColours(tokens)).toEqual({ light: { bg: '#efe9dd', surface: '#f8f4ec' }, dark: { bg: '#151716', surface: '#1b1e1c' } });
  });

  it('describes an installable app scoped to the base path', () => {
    const manifest = webManifest('/codespace/app/', tokenColours(tokens));
    expect(manifest).toMatchObject({ id: '/codespace/app/', name: 'Waystone', short_name: 'Waystone', start_url: '/codespace/app/', scope: '/codespace/app/', display: 'standalone', background_color: '#efe9dd', theme_color: '#f8f4ec' });
    const icons = manifest.icons as { src: string; sizes: string; purpose: string }[];
    expect(icons.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual(['192x192 any', '512x512 any', '192x192 maskable', '512x512 maskable']);
    for (const icon of icons) expect(icon.src.startsWith('/codespace/app/icons/')).toBe(true);
  });
});

describe('web build: what the service worker stores', () => {
  const files = [
    file('index.html'),
    file('assets/index-abc.js'),
    file('assets/local-def.js'),
    file('catalog.json'),
    file('manifest.webmanifest'),
    file('icons/apple-touch-icon.png'),
    file('favicon.svg'),
    file('icons/icon-512.png'),
    file('wllama/wllama.wasm'),
    file('wllama/wllama-compat.wasm'),
    file('.vite/manifest.json'),
    file('sw.js'),
    file('404.html'),
    file('assets/index-abc.js.map'),
  ];

  it('stores the whole app but not the build manifest, itself, the 404 copy or source maps; the catalog and images network-first', () => {
    const manifest = precacheManifest(files, '0.1.0 (test)', CONNECT_POLICY);
    expect(manifest.shell.map((entry) => entry.path)).toEqual(['index.html', 'assets/index-abc.js', 'assets/local-def.js', 'manifest.webmanifest', 'favicon.svg']);
    expect(manifest.wasm.main.path).toBe('wllama/wllama.wasm');
    expect(manifest.wasm.compat.path).toBe('wllama/wllama-compat.wasm');
    // A CDN may re-encode images (Render's recompresses PNG files), so none is checked against a hash.
    expect(manifest.networkFirst).toEqual(['catalog.json', 'icons/apple-touch-icon.png', 'icons/icon-512.png']);
    expect(manifest.csp).toBe(CONNECT_POLICY);
    expect(manifest.version).toMatch(/^[0-9a-f]{16}$/);
  });

  it('gets a new version when any stored file changes, and only then', () => {
    const before = precacheManifest(files, 'b', CONNECT_POLICY).version;
    expect(precacheManifest(files, 'b', CONNECT_POLICY).version).toBe(before);
    const changed = files.map((f) => (f.path === 'assets/local-def.js' ? { ...f, sha256: 'e'.repeat(64) } : f));
    expect(precacheManifest(changed, 'b', CONNECT_POLICY).version).not.toBe(before);
    const mapOnly = files.map((f) => (f.path.endsWith('.map') ? { ...f, sha256: 'e'.repeat(64) } : f));
    expect(precacheManifest(mapOnly, 'b', CONNECT_POLICY).version).toBe(before);
    // A new icon is a new version too, though the worker does not check images.
    const icon = files.map((f) => (f.path === 'icons/icon-512.png' ? { ...f, sha256: 'e'.repeat(64) } : f));
    expect(precacheManifest(icon, 'b', CONNECT_POLICY).version).not.toBe(before);
  });

  it('lists the expert-pager builds apart from the shell, to be fetched only when a model needs them', () => {
    const withPager = [...files, file('wllama/wllama-pager.wasm'), file('wllama/wllama-pager-compat.wasm')];
    const manifest = precacheManifest(withPager, '0.1.0 (test)', CONNECT_POLICY);
    expect(manifest.pager).toEqual({ main: expect.objectContaining({ path: 'wllama/wllama-pager.wasm' }), compat: expect.objectContaining({ path: 'wllama/wllama-pager-compat.wasm' }) });
    expect(manifest.shell.map((entry) => entry.path)).toEqual(precacheManifest(files, '0.1.0 (test)', CONNECT_POLICY).shell.map((entry) => entry.path));
    expect(precacheManifest(files, '0.1.0 (test)', CONNECT_POLICY).pager).toBeUndefined();
  });

  it('refuses a build without the app page or the llama.cpp builds', () => {
    expect(() => precacheManifest(files.filter((f) => f.path !== 'index.html'), 'b', CONNECT_POLICY)).toThrow(/index.html/);
    expect(() => precacheManifest(files.filter((f) => !f.path.endsWith('compat.wasm')), 'b', CONNECT_POLICY)).toThrow(/WebAssembly/);
  });
});
