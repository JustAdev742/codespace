// Checks of the npm package that need no browser: node js/test/node.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadShunt, VehicleFileError } from 'shunt-physics';
import { crashes, files } from './scene.mjs';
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
console.log('NODE CHECKS PASSED'); process.exit(0);
