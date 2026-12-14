// Client performance, measured the same way every time: load, then a fixed list of views and
// phases, each sampled for a few seconds with the game's own frame profiler.
//
//   node tools/perf.mjs [--quality medium] [--secs 5] [--out perf.json] [--url http://host:port] [--only name,name] [--strict]
//
// --strict fails the run if any shader program is compiled after the title screen is up: the
// boot rehearsal (src/client/src/render/rehearsal.js) is meant to have compiled them all.
//
// It starts its own server unless given --url. The browser is headless Chromium; in a
// container that means a software rasteriser (SwiftShader), so the whole-frame times it prints
// say nothing about a real GPU. What carries over to any machine: draw calls, triangles,
// shader programs, the script time of each section of the frame, memory, and load.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const quality = arg('quality', 'medium'), secs = Number(arg('secs', 5)), outFile = arg('out', ''), only = arg('only', '') ? arg('only', '').split(',') : null;
const strict = process.argv.includes('--strict');
const say = (s) => process.stdout.write(s + '\n');

const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function boot() {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CG_DEBUG: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the server did not start')), 15000);
    child.stdout.on('data', (d) => { if (/listening|http:\/\//i.test(String(d))) { clearTimeout(t); resolve(); } });
    child.once('exit', (code) => { clearTimeout(t); reject(new Error(`the server exited with ${code}`)); });
  });
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

// Fixed views of the valley: [name, time of day, camera, target]. The first is the widest in the game.
const VIEWS = [
  ['valley from the south rim', 'noon', [-200, 95, 470], [20, 0, -40]],
  ['town street', 'morning', [-60, 16, 452], [-62, 6, 395]],
  ['lake shore', 'afternoon', [-150, 14, 60], [40, 0, -60]],
  ['Glint Hollow, above the nest', 'noon', [-400, 38, 165], [-400, 4, 128]],
  ['the Roost at sunset', 'sunset', [300, 40, -200], [100, 60, -380]],
  ['forest floor', 'morning', [-300, 8, -250], [-330, 6, -300]],
];

const act = (page, a, data = {}) => page.evaluate(([a, data]) => window.__cg.net.act(a, data), [a, data]);
const dbg = (page, cmd, data = {}) => act(page, 'dbg', { cmd, ...data });
const phase = (page, ph, sub) => page.waitForFunction(([ph, sub]) => { const g = window.__cg.state.g; return g.ph === ph && (!sub || g.sub === sub); }, [ph, sub], { timeout: 60000 });
const quiet = (page) => page.evaluate(() => { const u = window.__cg.ui; u.closeOverlay(true); u.map.close(); u.tipQueue.length = 0; u.tipEl.hidden = true; });

/** Let the scene settle, then sample `secs` seconds of frames. */
async function sample(page, name, settle = 1500) {
  await page.waitForTimeout(settle);
  await page.evaluate(() => { const p = window.__cg.engine.prof; p.reset(); p.on = true; window.__perf = { calls: 0, tris: 0, n: 0 }; window.__perfT = setInterval(() => { const f = window.__cg.engine.frame, a = window.__perf; a.calls += f.calls; a.tris += f.tris; a.n++; }, 100); });
  await page.waitForTimeout(secs * 1000);
  const r = await page.evaluate(() => {
    clearInterval(window.__perfT);
    const c = window.__cg, p = c.engine.prof, rep = p.report(), a = window.__perf, info = c.engine.renderer.info;
    p.on = false;
    return { ...rep, calls: Math.round(a.calls / Math.max(1, a.n)), tris: Math.round(a.tris / Math.max(1, a.n)), programs: info.programs.length, geometries: info.memory.geometries, textures: info.memory.textures,
      heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0, dom: document.getElementsByTagName('*').length };
  });
  const script = Object.entries(r.ms).filter(([k]) => k !== 'render').reduce((s, [, v]) => s + v, 0);
  const row = { name, ...r, script };
  say(`${name.padEnd(34)} ${String(r.calls).padStart(5)} calls ${String(Math.round(r.tris / 1000)).padStart(5)}k tris  script ${script.toFixed(2)} ms (${Object.entries(r.ms).filter(([k]) => k !== 'render').map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')})  render ${r.ms.render.toFixed(1)} ms  frame p50 ${r.frame.p50.toFixed(0)} p99 ${r.frame.p99.toFixed(0)} max ${r.frame.max.toFixed(0)} ms  ${r.programs} programs  heap ${r.heapMB.toFixed(0)} MB`);
  return row;
}
/** The longest frames in the moments after something new comes on screen, and what had to be compiled for it. */
async function hitch(page, name, go, ms = 2500) {
  const before = await page.evaluate(() => { const p = window.__cg.engine.prof; p.reset(); p.on = true; return window.__cg.engine.renderer.info.programs.length; });
  await go();
  await page.waitForTimeout(ms);
  const r = await page.evaluate(() => { const p = window.__cg.engine.prof, rep = p.report(); p.on = false; return { frame: rep.frame, programs: window.__cg.engine.renderer.info.programs.length, worst: p.dts.slice().sort((a, b) => b - a).slice(0, 3) }; });
  const row = { name, newPrograms: r.programs - before, worst: r.worst, p50: r.frame.p50 };
  say(`  entering ${name}: ${row.newPrograms} new shader programs; longest frames ${r.worst.map((v) => v.toFixed(0)).join(', ')} ms against a usual ${r.frame.p50.toFixed(0)} ms`);
  return row;
}

const server = arg('url', '') ? { url: arg('url', ''), stop() {} } : await boot();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const result = { when: new Date().toISOString(), quality, secs, viewport: [1280, 720], load: {}, scenes: [], hitches: [] };
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const want = (name) => !only || only.some((o) => name.includes(o));

  // --- load -----------------------------------------------------------------------
  await page.goto(`${server.url}/?q=${quality}&mute=1&name=Perf&debug=1`);
  await page.waitForFunction(() => window.__cg && window.__cg.ui.screen === 'menu', null, { timeout: 120000 });
  result.load = await page.evaluate(() => {
    const res = performance.getEntriesByType('resource'), nav = performance.getEntriesByType('navigation')[0];
    const size = (re) => res.filter((r) => re.test(r.name)).reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0);
    const gl = window.__cg.engine.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { menuAtMs: Math.round(performance.now()), domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd), scriptKB: Math.round(size(/\.js(\?|$)/) / 1024), cssKB: Math.round(size(/\.css(\?|$)/) / 1024), fontKB: Math.round(size(/\.woff2?(\?|$)/) / 1024),
      requests: res.length + 1, gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown', programs: window.__cg.engine.renderer.info.programs.length,
      geometries: window.__cg.engine.renderer.info.memory.geometries, textures: window.__cg.engine.renderer.info.memory.textures, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0,
      rehearsal: window.__cg.engine.rehearsal || null };
  });
  const L = result.load;
  say(`quality ${quality}, 1280x720, ${L.gpu}`);
  say(`load: menu up ${L.menuAtMs} ms after navigation; ${L.scriptKB} KB script, ${L.cssKB} KB css, ${L.fontKB} KB fonts over the wire in ${L.requests} requests; ${L.programs} shader programs, ${L.geometries} geometries, ${L.textures} textures, heap ${L.heapMB} MB`);
  if (L.rehearsal) say(`boot rehearsal: ${L.rehearsal.programs} shader programs compiled in ${Math.round(L.rehearsal.ms)} ms behind the boot card${L.rehearsal.timedOut ? ' (TIMED OUT)' : ''}`);
  await page.evaluate(() => { const c = window.__cg; c.settings.dynamicRes = false; c.engine.scale = 1; c.engine.resize(); });
  if (want('menu')) result.scenes.push(await sample(page, 'menu'));

  // --- into a session: solo, four bots -----------------------------------------------
  await page.evaluate(() => window.__cg.actions.solo('Perf'));
  await page.waitForFunction(() => window.__cg.ui.screen === 'lobby', null, { timeout: 60000 });
  await page.evaluate(() => window.__cg.actions.bots(4));
  await page.waitForTimeout(300);
  result.hitches.push(await hitch(page, 'the session (intro)', async () => { await page.evaluate(() => window.__cg.actions.start()); await page.waitForFunction(() => window.__cg.ui.screen === 'game' && window.__cg.state.me, null, { timeout: 30000 }); }));
  if (want('intro')) result.scenes.push(await sample(page, 'intro', 500));
  result.hitches.push(await hitch(page, 'the trail', async () => { await act(page, 'skipIntro'); await phase(page, 'trail'); }));
  await act(page, 'dest', { nest: 'magpie' });
  await phase(page, 'trail', 'travel');
  await quiet(page);
  if (want('trail')) result.scenes.push(await sample(page, 'trail: on foot in town'));

  // --- fixed views of the valley -------------------------------------------------------
  for (const [name, time, c, t] of VIEWS) {
    if (!want(name) && !want('views')) continue;
    await page.evaluate(([time, c, t]) => { const d = window.__cg.director; d.debugTime = time; d.debugCam = { x: c[0], y: c[1], z: c[2], tx: t[0], ty: t[1], tz: t[2], fov: 55 }; window.__cg.sky.setTime(time, 0); }, [time, c, t]);
    result.scenes.push(await sample(page, `view: ${name}`));
  }
  await page.evaluate(() => { const d = window.__cg.director; d.debugTime = null; d.debugCam = null; });

  // --- the phases, as played --------------------------------------------------------------
  result.hitches.push(await hitch(page, 'the raid', async () => { await dbg(page, 'skip'); await phase(page, 'raid'); }));
  await quiet(page);
  if (want('raid')) result.scenes.push(await sample(page, 'raid: sneaking at Glint Hollow'));
  result.hitches.push(await hitch(page, 'the showdown', async () => { await dbg(page, 'alarm'); await phase(page, 'showdown', 'fight'); }, 4000));
  await quiet(page);
  if (want('showdown')) result.scenes.push(await sample(page, 'showdown: the fight'));
  result.hitches.push(await hitch(page, 'the campfire', async () => { await dbg(page, 'win'); await phase(page, 'campfire'); }, 4000));
  if (want('campfire')) result.scenes.push(await sample(page, 'campfire'));
  await dbg(page, 'day', { n: 3 });
  await phase(page, 'trail');
  await dbg(page, 'skip');
  result.hitches.push(await hitch(page, 'the Roost', async () => { await phase(page, 'boss'); }));
  await quiet(page);
  if (want('boss')) result.scenes.push(await sample(page, 'boss: creeping up on Don Gallo'));
  result.hitches.push(await hitch(page, 'the boss fight', async () => { await dbg(page, 'ambush'); await phase(page, 'boss', 'fight'); }, 4000));
  await quiet(page);
  if (want('boss')) result.scenes.push(await sample(page, 'boss: the fight'));
  result.hitches.push(await hitch(page, 'the getaway', async () => { await dbg(page, 'skip'); await phase(page, 'getaway'); }, 4000));
  await quiet(page);
  if (want('getaway')) result.scenes.push(await sample(page, 'getaway: on the mesa'));

  result.end = await page.evaluate(() => { const i = window.__cg.engine.renderer.info; return { programs: i.programs.length, geometries: i.memory.geometries, textures: i.memory.textures, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 }; });
  result.end.latePrograms = result.end.programs - L.programs;
  say(`at the end: ${result.end.programs} shader programs (${result.end.latePrograms} compiled after the menu), ${result.end.geometries} geometries, ${result.end.textures} textures, heap ${result.end.heapMB} MB`);
  if (strict && result.end.latePrograms > 0) errors.push(`${result.end.latePrograms} shader programs were compiled after the title screen: something is drawn that the boot rehearsal does not know about`);
} catch (err) {
  errors.push(`perf run failed: ${err.stack || err.message}`);
} finally {
  await browser.close();
  server.stop();
}
result.errors = errors;
if (errors.length) say(`page errors:\n  ${errors.join('\n  ')}`);
if (outFile) { writeFileSync(outFile, JSON.stringify(result, null, 1)); say(`written to ${outFile}`); }
process.exitCode = errors.length ? 1 : 0;
