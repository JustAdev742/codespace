// Tap instead of hold (client/latch.js): what the server is sent when a player taps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HoldLatch, GRACE, LIMIT } from '../../src/client/src/latch.js';
import { BTN, DT } from '../../src/shared/constants.js';

/** Run the latch for `secs` with the same inputs; returns the buttons sent on the last tick. */
function run(l, secs, raw, progress = 0, painting = false) {
  let out = 0;
  for (let i = 0; i < Math.max(1, Math.round(secs / DT)); i++) out = l.apply(raw, progress, painting, DT);
  return out;
}
const tap = (l, bit, progress = 0, painting = false) => { run(l, DT, bit, progress, painting); return run(l, DT, 0, progress, painting); };

test('one tap paints a whole coat: the button stays down until the coat is on, then comes up by itself', () => {
  const l = new HoldLatch();
  assert.equal(tap(l, BTN.PAINT) & BTN.PAINT, BTN.PAINT, 'down from the tap, with the finger gone');
  assert.equal(run(l, 0.1, 0, 0, false) & BTN.PAINT, BTN.PAINT, 'and held while the server has not started the coat yet');
  assert.equal(run(l, 0.9, 0, 0, true) & BTN.PAINT, BTN.PAINT, 'held while the coat goes on');
  assert.equal(run(l, DT, 0, 0, false) & BTN.PAINT, 0, 'the coat is on: let go, so the next tap can start another');
  assert.equal(tap(l, BTN.PAINT) & BTN.PAINT, BTN.PAINT, 'and it does');
});

test('a tap that starts nothing lets go after a moment; a second tap lets go at once', () => {
  const l = new HoldLatch();
  tap(l, BTN.PAINT);
  assert.equal(run(l, GRACE - 0.1, 0) & BTN.PAINT, BTN.PAINT);
  assert.equal(run(l, 0.2, 0) & BTN.PAINT, 0, 'in mid-air there is nothing to paint: the button is not left down');
  tap(l, BTN.INTERACT, 10);
  assert.equal(run(l, 0.2, 0, 30) & BTN.INTERACT, BTN.INTERACT);
  assert.equal(tap(l, BTN.INTERACT, 40) & BTN.INTERACT, 0, 'tapped again half way: stop');
});

test('stowing an egg or lifting the lid: held while the ring fills, released when it empties', () => {
  for (const bit of [BTN.INTERACT, BTN.SWAP]) {
    const l = new HoldLatch();
    tap(l, bit);
    for (let p = 5; p <= 100; p += 5) assert.equal(run(l, 0.04, 0, p) & bit, bit, `held at ${p}%`);
    assert.equal(run(l, DT, 0, 0) & bit, 0, 'done: the prompt has gone, and so has the button');
  }
});

test('nothing is ever held for good, a key kept down counts once, and other buttons pass straight through', () => {
  const l = new HoldLatch();
  tap(l, BTN.INTERACT, 50);
  assert.equal(run(l, LIMIT + 0.5, 0, 50) & BTN.INTERACT, 0, 'a ring that never finishes is let go of');
  // an old habit: the key held down the whole time is one tap, and is released when the job is done
  const k = new HoldLatch();
  assert.equal(run(k, 0.5, BTN.PAINT, 0, true) & BTN.PAINT, BTN.PAINT);
  assert.equal(run(k, 0.5, BTN.PAINT, 0, false) & BTN.PAINT, 0, 'the coat is on, the key is still down, the server is told it is up');
  assert.equal(run(k, 0.5, BTN.PAINT | BTN.JUMP | BTN.ATTACK, 0, false), BTN.JUMP | BTN.ATTACK);
  k.reset();
  assert.equal(run(k, DT, 0), 0);
});
