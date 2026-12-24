// Checks of the npm package that need no browser: node js/test/node.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadShunt, VehicleFileError } from 'shunt-physics';
import { crashes, files, ruts, tracks } from './scene.mjs';
const vehicles = files.map(f => readFileSync(new URL(`../vehicles/${f}.json`, import.meta.url), 'utf8')), test = async (name, f) => { const t = performance.now(); await f(); console.log(`ok   ${name} (${((performance.now() - t) / 1000).toFixed(1)} s)`); };
const one = await loadShunt(); let hashes;

await test('six cars hit a wall and are all bent', async () => { const r = await crashes(one.createWorld(), vehicles); hashes = r.hashes; assert.equal(new Set(hashes).size, 4); for (const c of r.cars) assert.ok(c.shape > 0 && c.damage().energy > 1000, c.info.name); });
await test('four threads give the same hashes as one', async () => { const four = await loadShunt({ threads: 4 }); assert.equal(four.threads, 4); assert.deepEqual((await crashes(four.createWorld(), vehicles)).hashes, hashes); });
await test('a snapshot brings everything back', async () => {
  const w = one.createWorld(), { cars } = await crashes(w, vehicles.slice(0, 2), 2), state = w.save(), was = w.hash(), at = cars[0].position.x; w.stepFixed(400); const later = w.hash(); w.restore(state); assert.equal(w.hash(), was); assert.equal(cars[0].position.x, at); w.stepFixed(400); assert.equal(w.hash(), later); w.dispose();
});
await test('a bad vehicle file names the field', () => { assert.throws(() => one.createWorld().addVehicle({ ...JSON.parse(vehicles[0]), mass: -5 }), e => e instanceof VehicleFileError && /mass/.test(e.problems[0])); });
await test('your own model bends with the car', async () => {
  const w = one.createWorld(), box = [], ix = []; for (let i = 0; i <= 40; ++i) for (let j = 0; j <= 10; ++j) box.push(0.9 - i * 0.11, 0.8, -0.8 + j * 0.16); for (let i = 0; i < 40; ++i) for (let j = 0; j < 10; ++j) { const a = i * 11 + j; ix.push(a, a + 11, a + 1, a + 1, a + 11, a + 12); }
  const car = w.addVehicle(vehicles[0]), mesh = car.deform({ positions: box, indices: ix }); mesh.update(); const off = (i) => Math.abs(mesh.positions[i] - box[i]); assert.ok(Math.max(...box.map((_, i) => off(i))) < 0.02, 'as built it stays where it is');
  w.addGround(); w.addMesh({ origin: { x: 6, y: 0, z: 0 }, positions: [0, 0, -5, 0, 0, 5, 0, 3, 5, 0, 3, -5], indices: [0, 1, 2, 0, 2, 3], surface: 'concrete' }); car.place({ x: 0, y: 0, z: 0 }, undefined, { x: 15, y: 0, z: 0 }); w.stepFixed(200);
  assert.notEqual(mesh.update(), 'same'); assert.ok(off(0) > 0.15, `the nose moved by ${off(0).toFixed(2)} m`); w.dispose();
});
await test('ruts in soft ground arrive in the map', async () => {
  const w = one.createWorld({ rutArea: 256 }), start = w.save(), r = await ruts(w, vehicles[0]), { map, car } = r; assert.equal(r.surface, 'clay'); assert.equal(r.id, 12); assert.ok(r.updates > 50); assert.ok(r.deepest > 0.02 && r.deepest < 0.2, `deepest ${r.deepest}`); assert.ok(r.highest < -0.005, `highest ${r.highest}`);
  // Cell (i, j) lies at x = -10 + (i + .5) / 16, z = 8 - (j + .5) / 16.
  let seen = 0; for (let j = 0; j < map.height; j += 3) for (let i = 0; i < map.width; i += 3) { const d = map.depth[j * map.width + i], at = w.rutDepth({ x: -10 + (i + 0.5) / 16, y: 0, z: 8 - (j + 0.5) / 16 }); assert.ok(Math.abs(d - at) < 1e-6); seen += d !== 0; } assert.ok(seen > 100);
  const state = w.save(); assert.ok(state.length > start.length + 40 * 2048); w.clearRuts(); assert.ok(map.update() && map.rebuilt); assert.ok(map.depth.every(d => d === 0)); assert.equal(map.update(), false);
  w.restore(state); assert.ok(map.update()); assert.ok(Math.abs(map.depth.reduce((a, d) => a + d, 0) - r.sum) < 1e-3 * r.sum + 1e-3); assert.equal(w.hash(), r.hash); assert.throws(() => w.restore(state.slice(0, -8)), /restore/); assert.throws(() => w.addGround('lava'), /there is no surface "lava"/);
  assert.equal(w.surface('clay').cohesion, 12000); assert.equal(w.surface('mud').n, w.surface('clay').n); car.remove(); w.dispose();
});
await test('a tracked vehicle brings the shoes of its belts', async () => {
  const w = one.createWorld(), file = readFileSync(new URL('../vehicles/crawler.json', import.meta.url), 'utf8'), r = await tracks(w, file); assert.ok(r.shoe > 30); assert.deepEqual(r.both, [68, 68]); assert.deepEqual(r.one, [0, 68]); assert.ok(r.moved > 3, `moved ${r.moved} m`);
  assert.ok(Math.abs(r.low) < 0.06 && r.high > 0.6 && r.high < 1.1, `between ${r.low} and ${r.high} m`); assert.ok(r.flat > 15 && r.flat < 24, `${r.flat} on the ground`); assert.ok(Math.abs(r.side - 1.08) < 0.05); r.car.remove();
  // Both ready-made views draw them: as instances of one mesh.
  const car = w.addVehicle(file), { CarView } = await import('shunt-physics/three'), view = new CarView(car), found = []; w.stepFixed(8); view.update(); view.traverse(o => { if (o.isInstancedMesh) found.push(o.count); }); assert.deepEqual(found, [68, 68]); car.cutTire(4); w.stepFixed(8); view.update(); found.length = 0; view.traverse(o => { if (o.isInstancedMesh) found.push(o.count); }); assert.deepEqual(found, [0, 68]); view.dispose(); car.remove();
  const { NullEngine, Scene } = await import('@babylonjs/core'), B = await import('shunt-physics/babylon'), engine = new NullEngine(), scene = new Scene(engine), other = w.addVehicle(file), bv = new B.CarView(other, scene), belts = () => scene.meshes.filter(m => m.name === 'belt').map(m => m.isEnabled() ? m.thinInstanceCount : 0); w.stepFixed(8); bv.update(); assert.deepEqual(belts(), [68, 68]); other.cutTire(5); w.stepFixed(8); bv.update(); assert.deepEqual(belts(), [68, 0]); bv.dispose(); scene.dispose(); engine.dispose(); w.dispose();
  const car2 = one.createWorld().addVehicle(vehicles[0]); assert.equal(car2.shoeMesh(), null); assert.deepEqual(car2.belts(), []);
});
console.log('NODE CHECKS PASSED'); process.exit(0);
