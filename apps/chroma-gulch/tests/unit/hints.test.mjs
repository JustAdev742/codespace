// One-time hints (client/hints.js): what is on screen, when, and what counts as taught.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hints } from '../../src/client/src/hints.js';

const DT = 1 / 60;
/** Run the clock for `secs`; returns the words on screen at the end. */
function run(h, secs, phase, covered = false) {
  let text = '';
  for (let i = 0; i < Math.max(1, Math.round(secs / DT)); i++) text = h.step(DT, phase, covered);
  return text;
}

test('a hint is shown once, for its time, and then never again', () => {
  const saved = [];
  const h = new Hints([], (taught) => saved.push([...taught]));
  h.ask('buggy', 'Take the reins.', 3, 'trail');
  h.ask('buggy', 'Take the reins.', 3, 'trail'); // asked for on every frame while the moment lasts
  assert.equal(run(h, 1, 'trail'), 'Take the reins.');
  assert.deepEqual(saved, [['buggy']], 'taught, and saved, the moment it went up');
  assert.equal(run(h, 2.5, 'trail'), '', 'down after its three seconds');
  h.ask('buggy', 'Take the reins.', 3, 'trail');
  assert.equal(run(h, 1, 'trail'), '', 'and not offered a second time');
  const next = new Hints(saved.at(-1));
  next.ask('buggy', 'Take the reins.', 3, 'trail');
  assert.equal(run(next, 1, 'trail'), '', 'nor on the next visit');
});

test('hints wait their turn, one at a time', () => {
  const h = new Hints();
  h.ask('a', 'First.', 2, 'raid'); h.ask('b', 'Second.', 2, 'raid');
  assert.equal(run(h, 1, 'raid'), 'First.');
  assert.equal(run(h, 1.5, 'raid'), 'Second.');
  assert.equal(run(h, 2.5, 'raid'), '');
});

test('a hint whose phase is over is not shown late, and can be asked for again', () => {
  const h = new Hints();
  h.ask('buggy', 'Take the reins.', 9, 'trail');
  h.ask('photo', 'Raise your camera.', 9, 'trail'); // waiting behind the first
  assert.equal(run(h, 1, 'trail'), 'Take the reins.');
  h.ask('paint', 'Paint yourself.', 9, 'raid');
  assert.equal(h.step(DT, 'raid', false), '', 'the trail hint comes down the moment the raid starts');
  assert.equal(run(h, 0.1, 'raid'), 'Paint yourself.', 'and the raid\'s own hint is next, not the trail\'s leftover');
  assert.deepEqual([...h.taught].sort(), ['buggy', 'paint'], 'only what was on screen counts as taught');
  run(h, 10, 'raid');
  h.ask('photo', 'Raise your camera.', 9, 'trail'); // tomorrow, on the trail again
  assert.equal(run(h, 0.1, 'trail'), 'Raise your camera.', 'the one that never got its turn is offered again');
});

test('nothing goes up under a card, and a hint that is up keeps its time until the card is gone', () => {
  const h = new Hints();
  h.ask('paint', 'Paint yourself.', 4, 'raid');
  assert.equal(run(h, 5, 'raid', true), '', 'not started behind the role card');
  assert.deepEqual([...h.taught], [], 'and not counted as taught there');
  assert.equal(run(h, 1, 'raid'), 'Paint yourself.');
  assert.equal(run(h, 30, 'raid', true), 'Paint yourself.', 'paused under the pause card, however long it is up');
  assert.equal(run(h, 2, 'raid'), 'Paint yourself.', 'three of its four seconds were still to come');
  assert.equal(run(h, 1.5, 'raid'), '');
});

test('clearing takes the hint down and drops what was waiting, without calling it taught', () => {
  const h = new Hints();
  h.ask('a', 'First.', 5, 'raid'); h.ask('b', 'Second.', 5, 'raid');
  run(h, 1, 'raid');
  h.clear();
  assert.equal(run(h, 1, 'raid'), '');
  assert.deepEqual([...h.taught], ['a']);
  h.ask('b', 'Second.', 5, 'raid');
  assert.equal(run(h, 0.1, 'raid'), 'Second.');
});
