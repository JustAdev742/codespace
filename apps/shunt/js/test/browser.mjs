// Runs both examples and the builds with a worker and with threads in Chromium: node js/test/browser.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/serve.mjs';
let playwright; try { playwright = createRequire(import.meta.url)('playwright'); } catch { playwright = createRequire(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim() + '/x.js')('playwright'); }
const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, ''), pictures = process.argv[2], browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const plain = await serve(root), isolated = await serve(root, 0, true), url = (s, path) => `http://127.0.0.1:${s.address().port}${path}`;
async function test(name, where, f) {
  const t = performance.now(), page = await browser.newPage({ viewport: { width: 960, height: 540 } }), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(where); await f(page); assert.deepEqual(errors.filter(e => !/favicon/.test(e)), []); await page.close(); console.log(`ok   ${name} (${((performance.now() - t) / 1000).toFixed(1)} s)`);
}
const picture = (page, name) => (pictures ? page.screenshot({ path: `${pictures}/${name}.png` }) : null);
/** Drives an example into its wall with the keys a player would use. */
const drive = async (page, name) => {
  await page.waitForFunction(() => globalThis.example, null, { timeout: 30000 }); await page.evaluate(() => example.stop()); await page.keyboard.down('KeyW');
  const go = n => page.evaluate(async n => { let top = 0; for (let i = 0; i < n; ++i) { example.frame(1 / 60); await new Promise(r => setTimeout(r)); top = Math.max(top, example.car.speed); } return top; }, n);
  await go(80); await picture(page, name + '-driving'); const top = await go(220); await page.keyboard.up('KeyW'); await go(40); await picture(page, name + '-wall');
  const r = await page.evaluate(async () => ({ x: example.car.position.x, shape: example.car.shape, energy: (await example.car.damage()).energy })); assert.ok(top > 14, `${name}: reached ${(top * 3.6).toFixed(0)} km/h`); assert.ok(r.x > 60 && r.x < 70, `${name}: stopped at the wall, not at ${r.x.toFixed(1)}`); assert.ok(r.shape > 0 && r.energy > 20000, `${name}: absorbed ${r.energy.toFixed(0)} J`);
  await page.keyboard.press('KeyR'); await go(30); assert.ok(await page.evaluate(() => Math.abs(example.car.position.x) < 1 && example.car.shape === 0), `${name}: R repairs the car`);
};
const hashes = (page, code) => page.evaluate(async ({ code }) => {
  const { crashes, files } = await import('/js/test/scene.mjs'), vehicles = await Promise.all(files.map(f => fetch(`/vehicles/${f}.json`).then(r => r.text()))), { world, threads } = await new Function('return (async () => {' + code + '})()')(); return { threads, hashes: (await crashes(world, vehicles, 3)).hashes };
}, { code });
const onPage = n => `const s = await (await import('/js/dist/index.js')).loadShunt({ threads: ${n} }); return { world: s.createWorld(), threads: s.threads };`, inWorker = n => `const w = await (await import('/js/dist/worker.js')).createWorkerWorld({ threads: ${n} }); return { world: w, threads: w.threads };`;
let want;
await test('three.js example', url(plain, '/examples/three/'), p => drive(p, 'three'));
await test('Babylon.js example, physics in a worker', url(plain, '/examples/babylon/'), p => drive(p, 'babylon'));
await test('an ordinary page gets the build without threads', url(plain, '/js/package.json'), async p => { const r = await hashes(p, onPage(4)); assert.equal(r.threads, 1); want = r.hashes; assert.equal(new Set(want).size, 3); });
await test('a worker gives the same hashes', url(plain, '/js/package.json'), async p => assert.deepEqual(await hashes(p, inWorker(1)), { threads: 1, hashes: want }));
const mud = (page, code) => page.evaluate(async code => { const { ruts } = await import('/js/test/scene.mjs'), { world } = await new Function('return (async () => {' + code + '})()')(), r = await ruts(world, await fetch('/vehicles/sedan.json').then(r => r.text())); return { surface: r.surface, deepest: r.deepest, highest: r.highest, sum: r.sum, hash: r.hash }; }, code);
await test('ruts are the same on the page and from a worker', url(plain, '/js/package.json'), async p => { const a = await mud(p, onPage(1)); assert.ok(a.deepest > 0.02 && a.highest < 0 && a.surface === 'clay'); assert.deepEqual(await mud(p, inWorker(1)), a); });
const crawl = (page, code) => page.evaluate(async code => { const { tracks } = await import('/js/test/scene.mjs'), { world } = await new Function('return (async () => {' + code + '})()')(), { car, belts, ...r } = await tracks(world, await fetch('/vehicles/crawler.json').then(r => r.text())); return r; }, code);
await test('belts are the same on the page and from a worker', url(plain, '/js/package.json'), async p => { const a = await crawl(p, onPage(1)); assert.deepEqual([a.both, a.one], [[68, 68], [0, 68]]); assert.deepEqual(await crawl(p, inWorker(1)), a); });
await test('an isolated page gets four threads and the same hashes', url(isolated, '/js/package.json'), async p => assert.deepEqual(await hashes(p, onPage(4)), { threads: 4, hashes: want }));
await test('a worker with threads of its own, too', url(isolated, '/js/package.json'), async p => assert.deepEqual(await hashes(p, inWorker(3)), { threads: 3, hashes: want }));
await browser.close(); plain.close(); isolated.close(); console.log('BROWSER CHECKS PASSED');
