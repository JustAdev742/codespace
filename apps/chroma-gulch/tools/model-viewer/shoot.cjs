// Contact sheets and the smoke test, through the pre-installed Playwright (software GL).
//   node tools/model-viewer/shoot.cjs [--out DIR] [--smoke] sheetName...   (names from sheets.cjs; "all" = every sheet)
// Expects the viewer to be built (build.mjs) and served (serve.mjs) on :8097.
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const SHEETS = require('./sheets.cjs');

const args = process.argv.slice(2);
let out = '/tmp/claude-0/s/907240678720/scratchpad/art';
const oi = args.indexOf('--out'); if (oi >= 0) { out = args[oi + 1]; args.splice(oi, 2); }
const smoke = args.includes('--smoke');
let names = args.filter((a) => !a.startsWith('--'));
if (names.includes('all')) names = Object.keys(SHEETS);
const url = process.env.VIEWER_URL || 'http://127.0.0.1:8097/?sheet';

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__viewerReady === true, null, { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  for (const name of names) {
    const sheet = typeof SHEETS[name] === 'function' ? SHEETS[name]() : SHEETS[name];
    if (!sheet) { console.log(`no sheet ${name}`); continue; }
    const t0 = Date.now();
    const world = !!sheet.views; // world integration views (world.js) instead of model cells
    const res = await page.evaluate(([s, w]) => (w ? window.renderWorld(s) : window.renderSheet(s)), [sheet, world]);
    const stats = world ? res.stats : res;
    if (world) console.log(`world built in ${res.buildMs} ms with ${res.actors} live models`);
    const cols = sheet.cols || 4, cw = sheet.cw || 360, ch = sheet.ch || 360, rows = Math.ceil((sheet.cells || sheet.views).length / cols);
    await page.setViewportSize({ width: cols * cw, height: rows * ch });
    const file = path.join(out, `${name}.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: cols * cw, height: rows * ch } });
    const errs = stats.filter((s) => s.error);
    console.log(`${file}  (${Date.now() - t0} ms)${errs.length ? `  ERRORS: ${errs.map((e) => e.error.split('\n')[0]).join(' | ')}` : ''}`);
    if (process.env.STATS) console.log(JSON.stringify(stats.map((s) => ({ m: s.m || s.label, tris: s.tris, draws: s.draws, calls: s.calls, ms: s.ms }))));
  }
  if (smoke) {
    const rep = await page.evaluate(() => window.runSmoke());
    fs.writeFileSync(path.join(out, 'smoke.json'), JSON.stringify(rep, null, 1));
    console.log(`smoke: ok=${rep.ok} errors=${rep.errorCount} in ${rep.seconds}s (three r${rep.three}) -> ${path.join(out, 'smoke.json')}`);
    for (const e of rep.errors.slice(0, 20)) console.log('  ', e.split('\n')[0]);
  }
  if (logs.length) console.log(`console:\n  ${[...new Set(logs)].slice(0, 30).join('\n  ')}`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
