#!/usr/bin/env node
// Measures the five scorecard ratios and writes scorecard.json:   ./dev.sh bench [--quick] [--no-browser]
//
// Both solvers are built with the same flags into the same program (bench/whole.cpp). Accuracy runs do not depend on
// timing and go in parallel. Timing runs go one at a time, the two solvers taking turns, and the middle one of all rounds
// counts, see middle().
import { spawn, spawnSync, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, createReadStream, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { cpus, totalmem, platform, arch } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bin = join(root, 'build/native/shunt_bench');
const quick = process.argv.includes('--quick'), browser = !process.argv.includes('--no-browser');
const rounds = quick ? 3 : 9, threads = cpus().length, few = quick ? 3 : 5;
const RATE = { engine: 400, baseline: 2000, light: 2000 };          // the rate each solver is meant to run at
const FINER = 8, KMH = 56, PART_TOLERANCE = 0.03;
// How a car folds up hangs on small things, so that one crash says little about accuracy: the errors of a crash are means over these speeds.
const SPEEDS = [44, 48, 52, 56, 60, 64, 68];

const parse = (s) => { try { return JSON.parse(s.trim().split('\n').pop()); } catch { return null; } };
const alone = (...a) => parse(spawnSync(bin, a.map(String), { encoding: 'utf8' }).stdout);
const later = (a) => new Promise((done) => { let s = ''; const p = spawn(bin, a.map(String)); p.stdout.on('data', (d) => (s += d)); p.on('close', () => done(parse(s))); });
async function parallel(jobs) { const out = Array(jobs.length); let next = 0; await Promise.all(Array.from({ length: threads }, async () => { for (let i; (i = next++) < jobs.length; ) out[i] = await later(jobs[i]); })); return out; }
const say = (s) => console.error(s);
// The clock of a shared machine jumps between levels a quarter apart, and stays on one for as long as a run takes. The fastest of a few runs may
// catch one solver on the fast level and the other on the slow one, so the solvers take turns, and what counts is the run in the middle.
const middle = (a, by = (x) => x) => [...a].sort((x, y) => by(x) - by(y))[a.length >> 1];
const round = (x, n = 3) => Number(x.toPrecision(n));
const errors = (runs, fine) => Object.fromEntries(Object.keys(runs[0].results).map((k) => [k, round(runs.reduce((s, r, i) => s + Math.abs(r.results[k] / fine[i].results[k] - 1), 0) / runs.length, 2)]));

// ---- parts: the cheapest setting of each solver that gets the exact answer within the tolerance -------------------------
async function parts() {
  const out = {};
  for (const part of ['tube', 'rail', 'ladder']) {
    const jobs = [];
    for (const hz of [100, 200, 400, 800]) for (const n of part === 'ladder' ? [2, 4, 6] : [3, 4, 6, 8]) jobs.push(['part', 'engine', hz, part, n, 0, 1]);
    for (const hz of [1000, 2000, 4000, 8000, 16000]) for (const n of part === 'ladder' ? [2, 3, 4] : [3, 4, 6, 8]) for (const r of [0.05, 0.08, 0.12, 0.18, 0.25]) jobs.push(['part', 'baseline', hz, part, n, r, 1]);
    const res = await parallel(jobs), good = (r) => r && r.stable && Math.abs(r.freqErr) < PART_TOLERANCE && Math.abs(r.ampErr) < PART_TOLERANCE && Math.abs(r.dampingPct) < 0.1;
    out[part] = {};
    for (const solver of ['engine', 'baseline']) {
      const mine = jobs.map((j, i) => ({ j, r: res[i] })).filter((x) => x.j[1] === solver);
      const pass = mine.filter((x) => good(x.r)).sort((a, b) => a.r.msPerSecond - b.r.msPerSecond).slice(0, 4); let best = null;
      for (const { j } of pass) { const r = middle(Array.from({ length: quick ? 1 : 5 }, () => alone(...j.slice(0, 6), 4, 2)), (x) => x.msPerSecond); if (good(r) && (!best || r.msPerSecond < best.msPerSecond)) best = r; }
      const steady = mine.filter((x) => x.r && x.r.stable).map((x) => x.j[2]);
      out[part][solver] = best ? { hz: best.hz, pieces: best.pieces, radius: best.radius, msPerSecond: round(best.msPerSecond), frequencyError: round(best.freqErr, 2), amplitudeError: round(best.ampErr, 2), dampingPercent: round(best.dampingPct, 2) } : { missed: `no setting up to ${solver === 'engine' ? 800 : 16000} Hz is within ${PART_TOLERANCE * 100} %` };
      out[part][solver].lowestStableHz = steady.length ? Math.min(...steady) : null;
      if (best) out[part][solver].lowestAccurateHz = Math.min(...mine.filter((x) => good(x.r)).map((x) => x.j[2]));
    }
    if (out[part].engine.msPerSecond && out[part].baseline.msPerSecond) out[part].ratio = round(out[part].baseline.msPerSecond / out[part].engine.msPerSecond);
    say(`  ${part}: ${JSON.stringify(out[part])}`);
  }
  return out;
}

// ---- whole car ----------------------------------------------------------------------------------------------------------
async function whole(run) {
  const args = run === 'crash' ? [KMH] : [], key = run === 'crash' ? 'msFirstSecond' : 'msPerSecond', solvers = ['engine', 'baseline', 'light'];
  const rates = { engine: run === 'crash' ? [200, 400, 800] : [100, 200, 400], baseline: [2000], light: [2000] }, jobs = [];
  for (const s of solvers) for (const hz of rates[s]) for (const k of [1, FINER]) for (const v of run === 'crash' ? SPEEDS : [null]) jobs.push([run, s, hz * k, ...(v ? [v] : []), 1]);
  const res = await parallel(jobs), at = (s, hz) => res.filter((_, i) => jobs[i][1] === s && jobs[i][2] === hz), out = {};
  const took = {}; for (let i = 0; i < rounds; ++i) for (const s of solvers) for (const hz of rates[s]) (took[s + hz] ??= []).push(alone(run, s, hz, ...args, 2));
  for (const s of solvers) for (const hz of rates[s]) {
    const r = middle(took[s + hz], (x) => x[key]), e = { [key]: round(r[key], 4), ...(run === 'crash' ? { msWorstFrame: round(middle(took[s + hz].map((x) => x.msWorstFrame))) } : {}), results: r.results, errorAgainst8xFiner: errors(at(s, hz), at(s, hz * FINER)) };
    out[`${s} at ${hz} Hz`] = e; say(`  ${run} ${s} ${hz} Hz: ${JSON.stringify(e)}`);
  }
  return out;
}

// ---- cars in a frame ----------------------------------------------------------------------------------------------------
function carsNative(equal) {                                         // equal: the rate at which the engine is as close to its own fine result as the baseline
  const out = {};
  for (const t of [1, threads]) {
    const fit = {}, kinds = [['engine', 'engine', RATE.engine], ['baseline', 'baseline', RATE.baseline], ['light', 'light', RATE.light], ...(equal ? [['engineAtEqualError', 'engine', equal]] : [])];
    for (let i = 0; i < few; ++i) for (const [name, s, hz] of kinds) (fit[name] ??= []).push(alone('cars', s, hz, t).cars);
    const best = Object.fromEntries(Object.entries(fit).map(([k, v]) => [k, middle(v)]));
    out[`${t} thread${t > 1 ? 's' : ''}`] = { ...best, ratio: round(best.engine / best.baseline), ...(equal ? { ratioAtEqualError: round(best.engineAtEqualError / best.baseline) } : {}), ratioToLight: round(best.engine / best.light) }; say(`  cars, ${t} threads: ${JSON.stringify(best)}`); }
  return out;
}
async function inBrowser(equal) {
  if (!existsSync(join(root, 'build/web/shunt_bench.mjs'))) return { missing: 'build/web/shunt_bench.mjs, run ./dev.sh web first' };
  let chromium; try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return { missing: 'playwright' }; }
  const type = { '.html': 'text/html', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
  const server = createServer((q, r) => { const f = join(root, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))); if (!f.startsWith(root) || !existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': type[extname(f)] || 'application/octet-stream' }); createReadStream(f).pipe(r); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); const b = await chromium.launch();
  try {
    const page = await b.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}/bench/browser/index.html`); await page.waitForFunction(() => window.ready);
    const run = async (...a) => parse(await page.evaluate((x) => window.bench(...x), a.map(String))), cars = {}, drive = {}, crash = {};
    const kinds = [['engine', 'engine', RATE.engine], ['baseline', 'baseline', RATE.baseline], ...(equal ? [['engineAtEqualError', 'engine', equal]] : [])];
    for (let i = 0; i < few; ++i) for (const [name, s, hz] of kinds) {
      (cars[name] ??= []).push((await run('cars', s, hz, 1)).cars); (drive[name] ??= []).push((await run('drive', s, hz, 1)).msPerSecond); if (name === s) (crash[name] ??= []).push((await run('crash', s, hz, KMH, 2)).msFirstSecond);
    }
    for (const all of [cars, drive, crash]) for (const k in all) all[k] = middle(all[k]);
    const out = { browser: `Chromium ${b.version()}, WebAssembly SIMD, one thread`, cars: { ...cars, ratio: round(cars.engine / cars.baseline), ...(equal ? { ratioAtEqualError: round(cars.engineAtEqualError / cars.baseline) } : {}) }, driving: { ...drive, ratio: round(drive.baseline / drive.engine), ...(equal ? { ratioAtEqualError: round(drive.baseline / drive.engineAtEqualError) } : {}) }, crash: { ...crash, ratio: round(crash.baseline / crash.engine) } }; say(`  browser: ${JSON.stringify(out)}`); return out;
  } finally { await b.close(); server.close(); }
}

// ---- all of it ----------------------------------------------------------------------------------------------------------
const captures = existsSync(join(root, 'baselines/beamng')) ? readdirSync(join(root, 'baselines/beamng')).filter((f) => !f.startsWith('.') && f.endsWith('.json')) : [];
say('parts'); const P = await parts();
say('driving'); const D = await whole('drive');
say('crash'); const C = await whole('crash');
say('step size'); const [se, sb] = await parallel([['stable', 'engine'], ['stable', 'baseline']]);
const E = `engine at ${RATE.engine} Hz`, B = `baseline at ${RATE.baseline} Hz`, L = `light at ${RATE.light} Hz`;
const worst = (e) => Math.max(...Object.values(e.errorAgainst8xFiner));
// Equal error: the lowest rate at which every result of the engine is at least as close to its own result at an 8 times finer step as
// that of the baseline is to its own.
const asGood = (e, b) => Object.keys(e.errorAgainst8xFiner).every((k) => e.errorAgainst8xFiner[k] <= b.errorAgainst8xFiner[k]);
const equalRate = (runs, key) => { const hz = Object.keys(runs).filter((k) => k.startsWith('engine') && asGood(runs[k], runs[B])).map((k) => parseInt(k.split(' ')[2])).sort((a, b) => a - b)[0]; return hz ? { engineHz: hz, ratio: round(runs[B][key] / runs[`engine at ${hz} Hz`][key]) } : 'the engine does not reach the errors of the baseline at any rate that was tried'; };
const crashEqual = equalRate(C, 'msFirstSecond'), percent = (e) => Object.entries(e.errorAgainst8xFiner).map(([k, v]) => `${k} ${round(100 * v, 2)} %`).join(', ');
const crashNote = typeof crashEqual === 'string' ? `At the default rates, not at equal error: against its own result at an 8 times finer step the engine is off by ${percent(C[E])}, the baseline by ${percent(C[B])} (means over ${SPEEDS.length} speeds).` : `At equal error (engine at ${crashEqual.engineHz} Hz) it is ${crashEqual.ratio}x.`;
const equal = equalRate(D, 'msPerSecond').engineHz; say('cars'); const N = carsNative(equal); const W = browser ? await inBrowser(equal) : { missing: 'left out with --no-browser' };
const A = alone('author');
// What baselines/beamng/README.md describes, next to our own number for the same scenario.
const beamng = captures.map((file) => {
  const c = JSON.parse(readFileSync(join(root, 'baselines/beamng', file), 'utf8'));
  const own = { drive: { cpu_ms_per_second: D[E].msPerSecond }, crash_56: { cpu_ms_per_second: C[E].msFirstSecond, worst_frame_ms: C[E].msWorstFrame }, cars: { cars_at_60_fps: N['1 thread'].engine } }[c.scenario] || {};
  const shunt = Object.fromEntries(Object.entries(own).filter(([k]) => c[k] > 0).map(([k, v]) => [k, { shunt: v, beamng: c[k], ratio: round(k === 'cars_at_60_fps' ? v / c[k] : c[k] / v) }]));
  return { file, ...c, compared: shunt, note: 'Another vehicle, and perhaps another machine: see the fields above.' };
});
const target = (value, goal, more) => ({ target: goal, measured: value, met: value >= goal, ...more });
const steps = { drivingCarLowestStableHz: { engine: se.lowestHz, baseline: sb.lowestHz }, partsLowestStableHz: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, { engine: v.engine.lowestStableHz, baseline: v.baseline.lowestStableHz }])), substepsInACrashHz: 2000 };
const card = {
  about: 'Shunt against an explicit node-beam solver written in this repository (baseline/). BeamNG.drive itself was not measured.' + (captures.length ? ` Captures in baselines/beamng: ${captures.join(', ')}.` : ' There are no captures in baselines/beamng/.'),
  command: './dev.sh bench', date: new Date().toISOString().slice(0, 10),
  commit: (() => { try { const git = (a) => execSync(`git ${a}`, { cwd: root, encoding: 'utf8' }).trim(); return git('describe --always') + (git('status --porcelain -- core baseline bench js CMakeLists.txt') ? '-dirty' : ''); } catch { return 'unknown'; } })(),
  hardware: { cpu: cpus()[0].model.trim(), logicalCpus: threads, memoryGB: Math.round(totalmem() / 2 ** 30), system: `${platform()} ${arch()}`, compiler: (() => { const m = readFileSync(join(root, 'build/native/CMakeCache.txt'), 'utf8').match(/CMAKE_CXX_COMPILER:\w+=(.*)/); return spawnSync(m[1], ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0]; })() },
  ratios: {
    drivingCost: target(equalRate(D, 'msPerSecond').ratio ?? round(D[B].msPerSecond / D[E].msPerSecond), 5, { note: 'The scenario starts at the edge of grip, and which way the front tires tip moves the results by 2 %: DECISIONS.md, section 63.', atEqualError: equalRate(D, 'msPerSecond'), atDefaultRates: round(D[B].msPerSecond / D[E].msPerSecond), againstLightBaseline: round(D[L].msPerSecond / D[E].msPerSecond), largestError: { engine: worst(D[E]), baseline: worst(D[B]) } }),
    crashCost: target(round(C[B].msFirstSecond / C[E].msFirstSecond), 5, { note: crashNote, atEqualError: crashEqual, againstLightBaseline: round(C[L].msFirstSecond / C[E].msFirstSecond), at200Hz: round(C[B].msFirstSecond / C['engine at 200 Hz'].msFirstSecond), worstFrameMs: { engine: C[E].msWorstFrame, baseline: C[B].msWorstFrame }, largestError: { engine: worst(C[E]), baseline: worst(C[B]) }, limit: 'Folding members are stepped in explicit substeps of 0.5 ms, with 12 degrees of freedom, hardening and fracture each. Contacts, tires, driveline and the energy books go on beside them and cost as much as the members do.' }),
    stepSize: { target: 'stable at 400 Hz or lower, counting every substep, where the baseline needs 2000 Hz', measured: steps, met: se.lowestHz <= 400 && Object.values(P).every((v) => v.engine.lowestStableHz <= 400) ? 'for driving and for structures that only bend; not while members fold in a crash, which takes 2000 Hz substeps' : false },
    carCount: target(N['1 thread'].ratio, 5, { note: `At the default ${RATE.engine} Hz.${equal ? ` At ${equal} Hz, where the errors of driving are no larger than the baseline's, it is ${N['1 thread'].ratioAtEqualError}x native${W.cars ? ` and ${W.cars.ratioAtEqualError}x in the browser` : ''}.` : ''}`, native: N, browser: W.cars || W }),
    authoring: target(round(A.baseline / A.engine), 5, { valuesToWrite: { engine: A.engine, baseline: A.baseline } }),
  },
  ...(beamng.length ? { beamng } : {}), parts: P, driving: D, crash: C, browser: W, baselineCar: { nodes: A.baselineNodes, beams: A.baselineBeams, light: { nodes: A.lightNodes, beams: A.lightBeams } },
};
writeFileSync(join(root, 'scorecard.json'), JSON.stringify(card, null, 2) + '\n');
{ // The table in README.md.
  const q = card.ratios, x = (v) => (v > 0 ? `${round(v, 2)}x` : 'not measured'), file = join(root, 'README.md'), one = N['1 thread'], eq = q.drivingCost.atEqualError.engineHz, rows = [
    ['CPU time to drive, at equal error', '5x', eq ? `**${x(q.drivingCost.measured)}** at ${eq} Hz` : 'not reached', `${x(q.drivingCost.atDefaultRates)} at the default ${RATE.engine} Hz`],
    ['CPU time of the first second of a crash', '5x', `**${x(q.crashCost.measured)}**`, `**Missed**: folding metal takes 2000 substeps a second here as well. ${crashNote} Worst frame ${C[E].msWorstFrame} ms against ${C[B].msWorstFrame} ms; ${x(q.crashCost.at200Hz)} at 200 Hz`],
    ['Step rate that stays stable', '400 Hz', `**${se.lowestHz} Hz** driving`, `the baseline needs ${sb.lowestHz} Hz. Not met while members fold, see above`],
    ['Cars in a 60 fps frame, full detail', '5x', `**${x(one.ratio)}**`, `${one.engine} against ${one.baseline} on one thread, ${W.cars ? `${x(W.cars.ratio)} in the browser` : 'browser not measured'}, at ${RATE.engine} Hz${eq ? `; ${x(one.ratioAtEqualError)}${W.cars ? ` and ${x(W.cars.ratioAtEqualError)}` : ''} at ${eq} Hz` : ''}`],
    ['Values to write for a car', '5x fewer', `**${x(q.authoring.measured)}**`, `${A.engine} against ${A.baseline}`]];
  const text = `${rows.reduce((s, r) => `${s}| ${r.join(' | ')} |\n`, '| | Target | Measured | |\n|---|---|---|---|\n')}\nMeasured ${card.date} on ${card.hardware.cpu}, ${threads} logical CPUs, one thread unless it says otherwise.\n\nA single steel part that is bent and shaken as a whole, with nothing at rest, costs ${Object.entries(card.parts).map(([k, p]) => `${round(p.ratio, 2)}x less for the ${k}`).join(', ')}, both within 3 % of beam theory.\nMore than half of the baseline's nodes are in its wheels. Against a variant with half of the wheel nodes the ratios are ${round(q.drivingCost.againstLightBaseline, 2)}x for driving and ${round(q.crashCost.againstLightBaseline, 2)}x for a crash (both at ${RATE.engine} Hz) and ${round(one.ratioToLight, 2)}x for the number of cars.\n`;
  if (!quick && existsSync(file)) writeFileSync(file, readFileSync(file, 'utf8').replace(/(<!-- scorecard -->\n)[^]*?(<!-- end -->)/, (_, a, b) => a + text + b));
}
const r = card.ratios; console.log(`\n${card.hardware.cpu}, ${threads} logical CPUs; ${card.commit}\n1 driving cost   ${r.drivingCost.measured}x   (target 5x) at equal error, engine at ${r.drivingCost.atEqualError.engineHz ?? '?'} Hz; ${r.drivingCost.atDefaultRates}x at ${RATE.engine} Hz\n2 crash cost     ${r.crashCost.measured}x   (target 5x), worst frame ${r.crashCost.worstFrameMs.engine} ms against ${r.crashCost.worstFrameMs.baseline} ms\n3 step size      driving stable from ${se.lowestHz} Hz, baseline from ${sb.lowestHz} Hz; crash substeps at 2000 Hz\n4 car count      ${r.carCount.measured}x on one thread, ${N[`${threads} threads`].ratio}x on ${threads}, ${W.cars ? W.cars.ratio + 'x in the browser' : 'browser not measured'}\n5 authoring      ${r.authoring.measured}x   (${A.engine} values against ${A.baseline})\nBeamNG.drive itself was not measured.\nwritten to scorecard.json`);
