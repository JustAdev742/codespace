// The nest floor is drawn per pixel from a baked copy of the simulation's warp (see
// shared/nestfield.js). These tests hold that copy, and the arithmetic the shader does with it,
// to the simulation's own answer, so the floor a player sees is the floor they are judged on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getWorld } from '../../src/shared/world.js';
import { Rng } from '../../src/shared/rng.js';
import { bakeNestField, fieldSeedIndex, fieldPatch, fieldRim, fieldContains, fieldWarp, toHalf, fromHalf, FIELD_PAD, BORDER_REACH, CAND_K, MAX_SEEDS } from '../../src/shared/nestfield.js';

const world = getWorld();

test('half-float packing round-trips and stays within half-float precision', () => {
  for (let h = 0; h < 0x7c00; h++) {
    assert.equal(toHalf(fromHalf(h)), h);
    assert.equal(toHalf(fromHalf(h | 0x8000)), (h | 0x8000) === 0x8000 ? 0x8000 : h | 0x8000);
  }
  const rng = new Rng(7);
  for (let i = 0; i < 20000; i++) {
    const v = rng.range(-6, 6);
    assert.ok(Math.abs(fromHalf(toHalf(v)) - v) <= Math.max(Math.abs(v) * 2 ** -11, 2 ** -24));
  }
});

test('the baked warp reproduces the simulation warp to millimetres between samples', () => {
  const tmp = [0, 0], out = [0, 0];
  for (const nest of world.nests) {
    const field = bakeNestField(nest);
    assert.equal(field.half, nest.r + FIELD_PAD);
    const rng = new Rng(11);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const rx = rng.range(-nest.r - 4, nest.r + 4), rz = rng.range(-nest.r - 4, nest.r + 4);
      nest.zone.warp(nest.x + rx, nest.z + rz, tmp);
      fieldWarp(field, rx, rz, out);
      worst = Math.max(worst, Math.hypot(out[0] - tmp[0], out[1] - tmp[1]));
    }
    assert.ok(worst < 0.015, `${nest.id}: warp off by ${worst.toFixed(4)} m`);
  }
});

test('the shader picks the patch the simulation picks, except within 2 cm of a border', () => {
  const tmp = [0, 0];
  for (const nest of world.nests) {
    const field = bakeNestField(nest), seeds = nest.seeds, zone = nest.zone;
    const rng = new Rng(23);
    let differ = 0, n = 0, worst = 0;
    for (let i = 0; i < 60000; i++) {
      const a = rng.range(0, Math.PI * 2), rad = Math.sqrt(rng.next()) * (nest.r + 4);
      const x = nest.x + Math.cos(a) * rad, z = nest.z + Math.sin(a) * rad;
      const sim = seeds.indexOf(zone.seedAt(x, z)), gpu = fieldSeedIndex(field, seeds, x, z);
      n++;
      if (sim === gpu) continue;
      differ++;
      // how far inside its own patch the simulation thinks this point is: distance to the
      // line midway between the two candidate seeds, in the simulation's warped space
      zone.warp(x, z, tmp);
      const wx = x + tmp[0], wz = z + tmp[1];
      const d = (s) => (s.x - wx) ** 2 + (s.z - wz) ** 2;
      const margin = Math.abs(d(seeds[gpu]) - d(seeds[sim])) / (2 * Math.hypot(seeds[gpu].x - seeds[sim].x, seeds[gpu].z - seeds[sim].z));
      worst = Math.max(worst, margin);
    }
    assert.ok(worst < 0.02, `${nest.id}: a point ${worst.toFixed(4)} m inside a patch was drawn as its neighbour`);
    assert.ok(differ / n < 0.004, `${nest.id}: ${differ} of ${n} samples differ`);
  }
});

test('testing only each cell\'s listed seeds gives exactly what testing all 26 gives', () => {
  for (const nest of world.nests) {
    const field = bakeNestField(nest), seeds = nest.seeds;
    assert.equal(field.candOverflow, 0, `${nest.id}: ${field.candOverflow} reachable cells need more than ${CAND_K} seeds`);
    assert.ok(field.candMax <= CAND_K);
    // every cell lists at least one seed, packed from slot 0 in rising order
    for (let c = 0; c < field.candN * field.candN; c++) {
      const list = Array.from(field.cand.subarray(c * CAND_K, (c + 1) * CAND_K));
      const used = list.filter((v) => v !== MAX_SEEDS);
      assert.ok(used.length >= 1);
      assert.deepEqual(list.slice(0, used.length), used);
      assert.deepEqual(used, [...used].sort((a, b) => a - b));
      assert.ok(used.every((v) => v < seeds.length));
    }
    const rng = new Rng(77);
    let borders = 0, nearBorder = 0;
    for (let i = 0; i < 80000; i++) {
      const a = rng.range(0, Math.PI * 2), rad = Math.sqrt(rng.next()) * (nest.r + 3.5);
      const x = nest.x + Math.cos(a) * rad, z = nest.z + Math.sin(a) * rad;
      const fast = fieldPatch(field, seeds, x, z), full = fieldPatch(field, seeds, x, z, undefined, true);
      assert.equal(fast.seed, full.seed, `${nest.id}: patch differs at (${x.toFixed(2)}, ${z.toFixed(2)})`);
      if (full.border < BORDER_REACH) {
        // a border close enough to shade the pixel is found, to the same distance, with the same neighbour
        assert.equal(fast.other, full.other, `${nest.id}: neighbour differs at (${x.toFixed(2)}, ${z.toFixed(2)})`);
        assert.equal(fast.border, full.border);
        nearBorder++;
      } else {
        assert.ok(fast.border >= BORDER_REACH, `${nest.id}: a border appeared at (${x.toFixed(2)}, ${z.toFixed(2)})`);
      }
      if (full.other >= 0) borders++;
    }
    assert.ok(nearBorder > 2000, `${nest.id}: only ${nearBorder} samples near a border`);
    assert.ok(borders > 70000);
  }
});

test('the baked outline follows the simulation outline, and wraps without a seam', () => {
  for (const nest of world.nests) {
    const field = bakeNestField(nest), zone = nest.zone;
    const rng = new Rng(5);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const a = rng.range(-Math.PI, Math.PI), dx = Math.cos(a), dz = Math.sin(a);
      worst = Math.max(worst, Math.abs(fieldRim(field, dx, dz) - zone.rimAt(dx, dz)));
    }
    assert.ok(worst < 0.006, `${nest.id}: outline off by ${worst.toFixed(4)} m`);
    // either side of the +-pi direction: one continuous outline (the old atan2-based one jumped here)
    const e = 1e-6;
    assert.ok(Math.abs(zone.rimAt(-1, e) - zone.rimAt(-1, -e)) < 1e-4);
    assert.ok(Math.abs(fieldRim(field, -1, e) - fieldRim(field, -1, -e)) < 1e-3);
    assert.ok(Math.abs(zone.rimAt(1, 0) - nest.r) <= 3.5 + 1e-9);
  }
});

test('what the shader paints is what the zone contains, away from borders and the outline', () => {
  const tmp = [0, 0];
  for (const nest of world.nests) {
    const field = bakeNestField(nest), seeds = nest.seeds, zone = nest.zone;
    const rng = new Rng(41);
    let painted = 0, bare = 0;
    for (let i = 0; i < 40000; i++) {
      const a = rng.range(0, Math.PI * 2), rad = Math.sqrt(rng.next()) * (nest.r + 5);
      const x = nest.x + Math.cos(a) * rad, z = nest.z + Math.sin(a) * rad;
      const sim = zone.contains(x, z), gpu = fieldContains(field, seeds, x, z);
      if (sim) painted++; else bare++;
      if (sim === gpu) continue;
      // a disagreement is only allowed on a border or on the outline itself
      const dx = x - nest.x, dz = z - nest.z;
      const onRim = Math.abs(Math.hypot(dx, dz) - zone.rimAt(dx, dz)) < 0.01;
      zone.warp(x, z, tmp);
      const wx = x + tmp[0], wz = z + tmp[1];
      const ds = seeds.map((s) => Math.hypot(s.x - wx, s.z - wz)).sort((p, q) => p - q);
      assert.ok(onRim || ds[1] - ds[0] < 0.04, `${nest.id}: (${x.toFixed(2)}, ${z.toFixed(2)}) sim ${sim} drawn ${gpu}`);
    }
    assert.ok(painted > 8000 && bare > 4000, `${nest.id}: ${painted} painted, ${bare} bare samples`);
  }
});

test('every nest fits the shader: at most 26 seeds, every paint named in its gang palette', async () => {
  const { GANGS } = await import('../../src/shared/nests.js');
  for (const nest of world.nests) {
    assert.ok(nest.seeds.length <= MAX_SEEDS, `${nest.id} has ${nest.seeds.length} seeds`);
    const names = GANGS[nest.gang].palette.map((p) => p.name);
    assert.equal(new Set(names).size, names.length);
    for (const s of nest.seeds) if (s.c) assert.ok(names.includes(s.name), `${nest.id}: ${s.name}`);
    // each paint is used, so every motif has a patch
    for (const name of names) assert.ok(nest.seeds.some((s) => s.name === name), `${nest.id} lacks ${name}`);
  }
});
