import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rng } from '../../src/shared/rng.js';
import { angleDiff, wrapAngle, approachAngle, clamp } from '../../src/shared/math.js';
import { camoMatch, deltaE, shiftHue, hexToRgb, rgbToHexNum, CAMO_PERFECT, CAMO_FAIL } from '../../src/shared/colors.js';
import { tally } from '../../src/sim/phases/common.js';

test('the random stream is reproducible from its seed', () => {
  const a = new Rng(42), b = new Rng(42), c = new Rng(43);
  const sa = Array.from({ length: 50 }, () => a.next()), sb = Array.from({ length: 50 }, () => b.next()), sc = Array.from({ length: 50 }, () => c.next());
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, sc);
  assert.ok(sa.every((v) => v >= 0 && v < 1));
  const r = new Rng(5); const arr = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual([...r.shuffle([...arr])].sort((x, y) => x - y), arr);
});

test('angles wrap and approach the short way round', () => {
  assert.ok(Math.abs(wrapAngle(Math.PI * 3) - Math.PI) < 1e-9 || Math.abs(wrapAngle(Math.PI * 3) + Math.PI) < 1e-9);
  assert.ok(Math.abs(angleDiff(3, -3) - (Math.PI * 2 - 6)) < 1e-9);
  assert.ok(Math.abs(approachAngle(3, -3, 0.1) - 3.1) < 1e-9);
  assert.equal(clamp(5, 0, 3), 3);
});

test('camouflage is a perceptual colour match with a tolerance', () => {
  const sand = hexToRgb('#d9b97c'), grass = hexToRgb('#6f9a3c');
  assert.equal(camoMatch(sand, sand), 1);
  assert.equal(camoMatch(sand, grass), 0);
  assert.ok(deltaE(sand, grass) > CAMO_FAIL);
  // a near miss is worth more in forgiving light than in harsh light
  let near = sand, d = 0;
  for (let deg = 5; deg < 120 && !(d > 8 && d < 12); deg += 3) { near = shiftHue(sand, deg, 1.15, 0.04); d = deltaE(near, sand); }
  assert.ok(d > CAMO_PERFECT && d < CAMO_FAIL, `could not build a near-miss colour (dE=${d})`);
  const strict = camoMatch(near, sand, 0.8), normal = camoMatch(near, sand, 1), forgiving = camoMatch(near, sand, 1.35);
  assert.ok(normal > 0 && normal < 1, 'a near miss is partial cover');
  assert.ok(forgiving > normal && normal > strict, `tolerance should order the match: ${strict} < ${normal} < ${forgiving}`);
});

test("the Cuckoo's tell is small but real, and reversible", () => {
  for (const hex of ['#d9b97c', '#6f9a3c', '#8a5a3a', '#b9b2a4']) {
    const c = hexToRgb(hex);
    const off = shiftHue(c, 11, 1.07, 0.022);
    const d = deltaE(c, off);
    assert.ok(d > 1.5, `${hex}: the tell would be invisible (dE ${d.toFixed(2)})`);
    assert.ok(d < CAMO_FAIL, `${hex}: the tell would be glaring (dE ${d.toFixed(2)})`);
    const back = shiftHue(off, -11, 1 / 1.07, -0.022);
    assert.ok(deltaE(c, back) < 1, `${hex}: unskew does not undo the skew`);
  }
  assert.equal(rgbToHexNum(hexToRgb('#abcdef')), 0xabcdef);
});

test('a tally picks the majority and sends ties to the tiebreak', () => {
  const r = tally({ a: 'x', b: 'x', c: 'y' }, ['x', 'y'], () => 'never');
  assert.equal(r.winner, 'x'); assert.equal(r.tied, false); assert.deepEqual(r.counts, { x: 2, y: 1 });
  const t = tally({ a: 'x', b: 'y' }, ['x', 'y'], (top) => top[1]);
  assert.equal(t.winner, 'y'); assert.equal(t.tied, true);
  assert.equal(tally({ a: 'zzz' }, ['x', 'y'], (top) => top[0]).winner, 'x', 'votes for something not on offer do not count');
});
