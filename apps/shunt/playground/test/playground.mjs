// Drives the built playground in Chromium: node playground/test/playground.mjs [folder for pictures]; needs playground/dist (npm run build -w playground).
// Every place and every vehicle runs without an error, a replay ends in exactly the state the drive ended in, and the
// side-by-side view crashes both cars.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/serve.mjs';
let playwright; try { playwright = createRequire(import.meta.url)('playwright'); } catch { playwright = createRequire(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim() + '/x.js')('playwright'); }
const dist = fileURLToPath(new URL('../dist', import.meta.url)).replace(/\/$/, ''), pictures = process.argv[2], server = await serve(dist, 0, true), browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function test(name, query, f) {
  const t = performance.now(), page = await browser.newPage({ viewport: { width: 960, height: 540 } }), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/?manualclock&drive&quality=low&${query}`); await page.waitForFunction(() => globalThis.ready, null, { timeout: 60000 }); await f(page);
  assert.deepEqual(errors, []); if (pictures) await page.screenshot({ path: `${pictures}/playground-${name.replace(/\W+/g, '-')}.png` }); await page.close(); console.log(`ok   ${name} (${((performance.now() - t) / 1000).toFixed(1)} s)`);
}
/** Drives for a while, then replays all of it and compares where the two ended. */
const replayed = (page, seconds, controls) => page.evaluate(async ([seconds, controls]) => {
  const g = globalThis.game, s = g.session, beams = () => (s.versus ? Array.from(s.versus.m.HEAPF32.subarray(s.versus.m._nbw_nodes(s.versus.s) >> 2, (s.versus.m._nbw_nodes(s.versus.s) >> 2) + 4 * s.versus.nodes)).join() : '');
  for (let i = 0; i < 600 && g.versusWanted?.() && !s.versus; ++i) await new Promise(r => setTimeout(r, 20));
  g.sim(seconds, controls); const live = { hash: s.world.hash(), beams: beams(), x: g.player.vehicle.position.x, energy: g.player.vehicle.damage().energy, nodeBeam: s.versus?.kmh }, ticks = s.log.length;
  g.setReplay(true); s.seek(0); const from = s.tick; while (s.tick < s.endTick) s.replayTick(); const again = { hash: s.world.hash(), beams: beams() };
  s.seek(seconds / 2); const middle = g.player.vehicle.position.x; g.run(0.1, null); g.setReplay(false); const back = s.world.hash();
  return { live, same: again.hash === live.hash, sameBeams: again.beams === live.beams, back: back === live.hash, middle, ticks, replayed: s.endTick - from };
}, [seconds, controls]);

const all = await (async () => { const page = await browser.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}/?manualclock&drive&quality=low`); await page.waitForFunction(() => globalThis.ready, null, { timeout: 60000 }); const r = await page.evaluate(() => globalThis.game.lists); await page.close(); return r; })();
await test('every place', 'car=sedan', async page => {
  for (const place of all.places) {
    const r = await page.evaluate(place => { const g = globalThis.game; g.go(place); const v = g.player.vehicle, x = v.position.x, z = v.position.z; g.sim(3, { throttle: 0.6 }); g.run(0.1, { throttle: 0.6 }); return { moved: Math.hypot(v.position.x - x, v.position.z - z), up: v.position.y, speed: v.speed }; }, place);
    assert.ok(r.moved > 4 && Number.isFinite(r.up) && Math.abs(r.up) < 30, `${place}: ${JSON.stringify(r)}`);
  }
});
await test('every vehicle, with sound', 'place=strip', async page => {
  await page.mouse.click(480, 300); await page.waitForTimeout(500);             // sound may start with the first click
  for (const car of all.cars) {
    const r = await page.evaluate(car => { const g = globalThis.game; g.setCar(car); g.go('strip'); g.sim(4, { throttle: 0.7 }); g.run(0.1, { throttle: 0.7 }); return { kmh: g.player.vehicle.speed * 3.6, broken: g.player.vehicle.damage().energy, heard: g.sound.heard }; }, car);
    assert.ok(r.kmh > 15 && r.broken < 1 && r.heard === 1, `${car}: ${JSON.stringify(r)}`);
  }
});
const cases = [['a crash into the wall', 'car=coupe&place=wall', 5, null, r => r.live.energy > 5e4], ['a crash with another car', 'car=hatch&place=duel', 4, null, r => r.live.energy > 1e4], ['ruts in the mud', 'car=pickup&place=mud', 6, { throttle: 0.8, steer: 0.1 }, r => r.middle < r.live.x - 1],
  ['a truck with its trailer', 'car=truck&place=tow', 5, { throttle: 1, steer: 0.2 }, () => true], ['side by side with nodes and beams', 'car=sedan&place=versus', 4, null, r => r.live.energy > 5e4 && Math.abs(r.live.nodeBeam) < 15 && r.live.beams.length > 1000]];
for (const [name, query, seconds, controls, more] of cases) await test(`a replay repeats ${name}`, query, async page => {
  const r = await replayed(page, seconds, controls); assert.ok(r.same, `${name}: the replay ended elsewhere`); assert.ok(r.sameBeams, `${name}: the node-beam car ended elsewhere`); assert.ok(r.back, `${name}: driving on from another state`);
  assert.equal(r.replayed, r.ticks); assert.ok(more(r), `${name}: ${JSON.stringify({ ...r, live: { ...r.live, beams: r.live.beams.length } })}`);
});
await browser.close(); server.close(); console.log('PLAYGROUND CHECKS PASSED');
