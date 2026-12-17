#!/usr/bin/env node
// Captures the trailer's pictures from the running game, a frame at a time.
//
//   node tools/trailer/capture.mjs [--shots a,b] [--w 1920] [--h 1080] [--q high] [--fps 30]
//                                  [--out dist/trailer] [--file tools/trailer/shots.js]
//                                  [--stills 4] [--url http://host:port]
//
// The page boots on the real clock; once its title screen is up, time is handed to vtime.js and
// moves only a frame at a time, so however slowly the software renderer draws, every frame is
// exactly 1/fps of game time after the last. stage.js does the staging and writes down the game's
// sound calls; each shot in the shots file sets up its own moment of a real session (seeded, so
// a shot comes out the same every run) and says where the camera goes and what is written on
// screen. Out come out/frames/<shot>/NNNNN.jpg and out/shots/<shot>.json (frame count and the
// sound log, and the moments a shot marked for the soundtrack to hit). --stills N draws every frame but keeps only N of them, at out/stills/, for a look
// at a shot before the long render. Starts its own server unless given --url.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const W = Number(arg('w', 1920)), H = Number(arg('h', 1080)), Q = arg('q', 'high'), FPS = Number(arg('fps', 30));
// The page is laid out as a window this wide (CSS pixels) and drawn at W x H device pixels, so the
// HUD and the cards are the same size against the picture in a quick low-resolution check as in
// the full render, and they read in a trailer the way they read in a 1280x720 window.
const CSSW = Number(arg('cssw', 1280)), CSSH = Math.round((CSSW * H) / W), DPR = W / CSSW;
const OUT = path.resolve(root, arg('out', 'dist/trailer'));
const FILE = path.resolve(root, arg('file', 'tools/trailer/shots.js'));
const STILLS = Number(arg('stills', 0));
const ONLY = arg('shots', '') ? arg('shots', '').split(',') : null;
const say = (s) => process.stdout.write(s + '\n');

const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function boot() {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the server did not start')), 15000);
    child.stdout.on('data', (d) => { if (/listening|http:\/\//i.test(String(d))) { clearTimeout(t); resolve(); } });
    child.once('exit', (code) => { clearTimeout(t); reject(new Error(`the server exited with ${code}`)); });
  });
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

const server = arg('url', '') ? { url: arg('url', ''), stop() {} } : await boot();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = false;
try {
  // the game's pages forbid inline scripts; the stage hand and the shots are added as such
  const page = await browser.newPage({ viewport: { width: CSSW, height: CSSH }, deviceScaleFactor: DPR, bypassCSP: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('[trailer]')) errors.push(m.text()); });
  await page.addInitScript({ path: path.join(here, 'vtime.js') });
  // a fresh page each run: no tips already taught, no settings carried over
  await page.goto(`${server.url}/?q=${Q}&mute=1&name=Tex&debug=1`);
  await page.waitForFunction(() => window.__cg && window.__cg.ui.screen === 'menu', null, { timeout: 180000 });
  await page.evaluate((fps) => {
    const c = window.__cg;
    c.settings.dynamicRes = false; c.engine.scale = 1; c.engine.resize();
    c.settings.reduceMotion = false;
    window.__vt.start();
    window.__trFps = fps;
  }, FPS);
  await page.addScriptTag({ path: path.join(here, 'stage.js') });
  await page.addScriptTag({ path: FILE });
  await page.evaluate((fps) => { window.__tr.fps = fps; }, FPS);
  // shots made afterwards from other shots' frames (a rewind) are cut.mjs's to make, not drawn here
  const ids = await page.evaluate(() => window.__trShots.filter((s) => !s.post).map((s) => s.id));
  const run = ONLY ? ids.filter((id) => ONLY.includes(id)) : ids;
  if (ONLY) for (const id of ONLY) if (!ids.includes(id)) throw new Error(`no shot called ${id} (there are: ${ids.join(', ')})`);
  mkdirSync(path.join(OUT, 'shots'), { recursive: true });
  const t0 = Date.now();
  for (const id of run) {
    const ts = Date.now();
    const info = await page.evaluate(async (id) => {
      const shot = window.__trShots.find((s) => s.id === id);
      await window.__tr.begin(shot);
      return { dur: shot.dur, notes: window.__tr.notes.splice(0) };
    }, id);
    for (const n of info.notes) say(`  ${id}: ${n}`);
    const frames = Math.round(info.dur * FPS);
    const dir = path.join(OUT, 'frames', id);
    if (!STILLS) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); }
    else mkdirSync(path.join(OUT, 'stills'), { recursive: true });
    const keep = STILLS ? new Set(Array.from({ length: STILLS }, (_, k) => Math.min(frames - 1, Math.round(((k + 0.5) / STILLS) * frames)))) : null;
    const setupMs = Date.now() - ts;
    let drawn = frames;
    for (let k = 0; k < frames; k++) {
      // a shot may cut itself short, a set time after something it was waiting for happened
      const more = await page.evaluate(() => window.__tr.step());
      if (more === false) { drawn = k; break; }
      if (keep && !keep.has(k)) continue;
      const file = keep ? path.join(OUT, 'stills', `${id}-${String(k).padStart(4, '0')}.jpg`) : path.join(dir, `${String(k).padStart(5, '0')}.jpg`);
      await page.screenshot({ path: file, type: 'jpeg', quality: 93 });
    }
    const { calls, late, marks } = await page.evaluate(() => ({ marks: { ...window.__tr.marks }, calls: window.__tr.end(), late: window.__tr.notes.splice(0) }));
    for (const n of late) say(`  ${id}: ${n}`);
    if (!STILLS) writeFileSync(path.join(OUT, 'shots', `${id}.json`), JSON.stringify({ id, fps: FPS, frames: drawn, w: W, h: H, marks, sounds: calls }));
    const errs = await page.evaluate(() => window.__tr.errors.splice(0));
    say(`${id.padEnd(22)} ${drawn} frames, set up in ${(setupMs / 1000).toFixed(1)} s, drawn in ${((Date.now() - ts - setupMs) / 1000).toFixed(1)} s, ${calls.length} sound calls${errs.length ? `, page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`);
  }
  say(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s${errors.length ? `; ${errors.length} errors, first: ${errors.slice(0, 4).join(' | ')}` : ''}`);
} catch (err) {
  failed = true;
  say(`CAPTURE FAILED: ${err.stack || err}`);
} finally {
  await browser.close();
  server.stop();
}
process.exit(failed ? 1 : 0);
