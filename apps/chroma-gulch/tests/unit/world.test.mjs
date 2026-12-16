// The server lays the valley out a slice at a time after its port opens (buildWorldSoon), where
// everything else builds it at once (getWorld, new World). Riders' pages build their own copy, at
// once, and steer by it: the two must be the same valley to the last bit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, WORLD_SEED, getWorld, buildWorldSoon, worldReady } from '../../src/shared/world.js';

/** Every field of the valley: arrays byte for byte, the rest written out (functions left aside). */
function sameValley(a, b) {
  const keys = Object.keys(a);
  assert.deepEqual(Object.keys(b), keys);
  for (const k of keys) {
    const x = a[k], y = b[k];
    if (typeof x === 'function') continue;
    if (ArrayBuffer.isView(x)) assert.ok(Buffer.from(x.buffer, x.byteOffset, x.byteLength).equals(Buffer.from(y.buffer, y.byteOffset, y.byteLength)), `${k} differs`);
    else assert.equal(written(x), written(y), `${k} differs`);
  }
}
function written(v) {
  const seen = new WeakSet();
  return JSON.stringify(v, (_, x) => {
    if (typeof x === 'function') return undefined;
    if (x && typeof x === 'object') { if (seen.has(x)) return '[again]'; seen.add(x); }
    return x;
  });
}

test('a valley laid out a step at a time, with pauses, is the valley laid out at once', async () => {
  const once = new World(WORLD_SEED);
  const later = new World(WORLD_SEED, { later: true });
  const steps = later._generateSteps();
  let n = 0;
  for (let r = steps.next(); !r.done; r = steps.next()) {
    if (++n % 64 === 0) await new Promise((resolve) => setImmediate(resolve)); // other work in between
  }
  assert.ok(n > 1000, `only ${n} steps`); // a road at a time, then a row of the grid at a time, twice
  sameValley(once, later);
});

test('the server\'s way: other work runs between the slices, and a posse started early finishes the valley', async () => {
  let ticks = 0, thrice;
  const third = new Promise((resolve) => { thrice = resolve; });
  const tick = setInterval(() => { if (++ticks === 3) thrice(); }, 1);
  try {
    const soon = buildWorldSoon(2);
    // a timer gets its turns between the slices: wait for its third or for the valley, whichever comes
    // first. Not for a clock: on a busy machine 30 ms once held two turns, and the failure left this
    // timer running and the whole run hung
    await Promise.race([third, soon]);
    assert.ok(ticks >= 3, `a timer ran only ${ticks} times while the valley was being laid out`);
    assert.ok(!worldReady(), 'the valley was finished before a posse could be started early');
    const early = getWorld(); // a posse started before the slices are done: the rest is done now
    assert.equal(await soon, early);
    assert.equal(await buildWorldSoon(), early);
    assert.equal(getWorld(), early);
    sameValley(early, new World(WORLD_SEED));
  } finally {
    clearInterval(tick);
  }
});
