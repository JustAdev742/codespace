import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { appRedirectScript, assemble, builtBase, notFoundPage, sitePath, withAppRedirect } from './pages-site.mjs';

/** Runs the 404 page's script at an address; returns where it sent the browser, if anywhere. */
function redirectFrom(pathname, appBase = '/codespace/app/') {
  let replaced = null;
  const attributes = {};
  runInNewContext(appRedirectScript(appBase), {
    location: { pathname, replace: (to) => (replaced = to) },
    document: { documentElement: { setAttribute: (name, value) => (attributes[name] = value) } },
  });
  return { replaced, opening: 'data-opening' in attributes };
}

const temps = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'pages-site-test-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function fakeApp(base = '/codespace/app/') {
  const root = temp();
  write(root, {
    'index.html': `<!doctype html><html><head><script type="module" crossorigin src="${base}assets/index-abc.js"></script></head><body><div id="root"></div></body></html>`,
    '404.html': 'the app page again',
    'sw.js': '// worker',
    'manifest.webmanifest': JSON.stringify({ start_url: base, scope: base, id: base }),
    'assets/index-abc.js': 'console.log(1)',
    'wllama/wllama.wasm': 'wasm',
    '.vite/manifest.json': '{}',
  });
  return root;
}

function fakeSite(extra = {}) {
  const root = temp();
  write(root, { 'index.html': '<h1>codespace</h1>', 'assets/css/style.css': 'body{}', 'apps/waystone/README.html': 'readme', ...extra });
  return root;
}

describe('sitePath', () => {
  it('normalises site paths', () => {
    expect(sitePath('/codespace')).toBe('/codespace/');
    expect(sitePath('codespace/app/')).toBe('/codespace/app/');
    expect(sitePath('')).toBe('/');
    expect(sitePath('/')).toBe('/');
  });
  it('refuses anything that is not a plain path', () => {
    for (const bad of ['/a b/', '/../x/', '/x/../', 'https://example.com/', '/<script>/', '/x"y/']) expect(() => sitePath(bad)).toThrow(/not a plain site path/);
  });
});

describe('builtBase', () => {
  it('reads the base from the entry script', () => {
    expect(builtBase('<script type="module" crossorigin src="/codespace/app/assets/index-B1.js"></script>')).toBe('/codespace/app/');
    expect(builtBase('<script type="module" src="/assets/index-B1.js"></script>')).toBe('/');
    expect(builtBase('<p>no script</p>')).toBeNull();
  });
});

describe('the redirect on the site 404 page', () => {
  it('sends an address inside the app to the app start page', () => {
    expect(redirectFrom('/codespace/app/chat')).toEqual({ replaced: '/codespace/app/', opening: true });
    expect(redirectFrom('/codespace/app/chat/abc-123')).toEqual({ replaced: '/codespace/app/', opening: true });
  });
  it('leaves every other address alone, and never loops on the app page itself', () => {
    for (const path of ['/codespace/', '/codespace/missing', '/codespace/apps/waystone/x', '/codespace/application', '/other/app/chat', '/codespace/app/', '/codespace/app/index.html']) {
      expect(redirectFrom(path)).toEqual({ replaced: null, opening: false });
    }
  });
});

describe('notFoundPage', () => {
  const html = notFoundPage({ siteBase: '/codespace/', appBase: '/codespace/app/' });
  it('links the site and the app', () => {
    expect(html).toContain('<a href="/codespace/">');
    expect(html).toContain('<a href="/codespace/app/">');
    expect(html).toContain('<h1>Page not found</h1>');
  });
  it('allows exactly its own script and nothing from the network', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
    const hash = createHash('sha256').update(script).digest('base64');
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    expect(policy).toContain(`script-src 'sha256-${hash}'`);
    expect(policy).toMatch(/^default-src 'none';/);
    expect(html).not.toMatch(/<(link|img|iframe)\b/);
    expect(html).not.toMatch(/https?:\/\//);
  });
});

describe('withAppRedirect', () => {
  it('adds the redirect at the top of the head and keeps the page', () => {
    const page = '<!DOCTYPE html><html><head lang="en"><title>Lost</title></head><body>Not here</body></html>';
    const out = withAppRedirect(page, '/codespace/app/');
    expect(out.startsWith('<!DOCTYPE html><html><head lang="en">\n<script>')).toBe(true);
    expect(out).toContain('<title>Lost</title></head><body>Not here</body>');
  });
  it('puts it first when the page has no head', () => {
    expect(withAppRedirect('Not here', '/x/app/').startsWith('<script>')).toBe(true);
  });
});

describe('assemble', () => {
  it('puts the app under the site and writes the 404 page', () => {
    const out = join(temp(), 'pages');
    const summary = assemble({ site: fakeSite(), app: fakeApp(), out, siteBase: '/codespace' });
    expect(summary.appBase).toBe('/codespace/app/');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toBe('<h1>codespace</h1>');
    expect(existsSync(join(out, 'apps/waystone/README.html'))).toBe(true);
    expect(existsSync(join(out, 'app/index.html'))).toBe(true);
    expect(existsSync(join(out, 'app/sw.js'))).toBe(true);
    expect(existsSync(join(out, 'app/wllama/wllama.wasm'))).toBe(true);
    expect(existsSync(join(out, 'app/.vite'))).toBe(false);
    expect(readFileSync(join(out, '404.html'), 'utf8')).toContain('Page not found');
    expect(summary.appFiles).toBe(6);
    expect(summary.page404).toMatch(/new 404/);
  });
  it('keeps the site own 404 page and adds the redirect to it', () => {
    const out = join(temp(), 'pages');
    const summary = assemble({ site: fakeSite({ '404.html': '<html><head><title>Lost</title></head><body>Our own page</body></html>' }), app: fakeApp(), out, siteBase: '/codespace/' });
    const page = readFileSync(join(out, '404.html'), 'utf8');
    expect(page).toContain('Our own page');
    expect(page).toContain('"/codespace/app/"');
    expect(summary.page404).toMatch(/own 404/);
  });
  it('refuses an app built for another path', () => {
    expect(() => assemble({ site: fakeSite(), app: fakeApp('/'), out: join(temp(), 'pages'), siteBase: '/codespace/' })).toThrow(/built for \/ .*VITE_BASE=\/codespace\/app\//);
    expect(() => assemble({ site: fakeSite(), app: fakeApp('/codespace/app/'), out: join(temp(), 'pages'), siteBase: '/' })).toThrow(/VITE_BASE=\/app\//);
  });
  it('never replaces part of the site', () => {
    expect(() => assemble({ site: fakeSite({ 'app/index.html': 'mine' }), app: fakeApp(), out: join(temp(), 'pages'), siteBase: '/codespace/' })).toThrow(/already has app\//);
  });
  it('refuses a folder that is not empty, and a missing site or app', () => {
    const out = temp();
    writeFileSync(join(out, 'keep.txt'), 'x');
    expect(() => assemble({ site: fakeSite(), app: fakeApp(), out, siteBase: '/codespace/' })).toThrow(/not empty/);
    expect(() => assemble({ site: join(temp(), 'nope'), app: fakeApp(), out: join(temp(), 'p'), siteBase: '/codespace/' })).toThrow(/no site/);
    expect(() => assemble({ site: fakeSite(), app: temp(), out: join(temp(), 'p'), siteBase: '/codespace/' })).toThrow(/not a web build/);
  });
});
