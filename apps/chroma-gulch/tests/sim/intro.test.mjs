// The intro: the posse reads its cards by the fire in Dusty Fork. It ends once every connected
// human has closed theirs (never in the first three seconds), or at the rules' cap, so a rider who
// wandered off from the keyboard cannot keep everybody at the fire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, step, act, PHASE } from '../helpers.mjs';

/** Four riders at the fire, the first `humans` of them people and the rest bots. */
function atTheFire(humans) {
  const g = puppetGame(4);
  for (const p of g.list().slice(0, humans)) p.bot = false;
  g.start();
  assert.equal(g.phase, PHASE.INTRO);
  return g;
}

test('the intro waits until every human has read their card', () => {
  const g = atTheFire(2);
  act(g, 'p1', 'skipIntro');
  step(g, 10);
  assert.equal(g.phase, PHASE.INTRO, 'one of the two has read: the fire waits');
  act(g, 'p2', 'skipIntro');
  step(g, 0.1);
  assert.equal(g.phase, PHASE.TRAIL, 'both have read: the trail begins');
});

test('reading at once still leaves three seconds at the fire', () => {
  const g = atTheFire(1);
  act(g, 'p1', 'skipIntro');
  step(g, 2.5);
  assert.equal(g.phase, PHASE.INTRO);
  step(g, 1);
  assert.equal(g.phase, PHASE.TRAIL);
});

test('a human who dropped out does not hold the fire, and nobody reading ends it at the cap', () => {
  const g = atTheFire(2);
  g.setConnected('p2', false);
  act(g, 'p1', 'skipIntro');
  step(g, 4);
  assert.equal(g.phase, PHASE.TRAIL, 'p2 is gone, so p1 alone decides');

  const h = atTheFire(2);
  assert.ok(h.rules.introTime >= 30, `long enough to read a Cuckoo card (${h.rules.introTime} s)`);
  step(h, h.rules.introTime - 1);
  assert.equal(h.phase, PHASE.INTRO, 'nobody has read yet');
  step(h, 1.5);
  assert.equal(h.phase, PHASE.TRAIL, 'the cap ends it');
});

test('having read last time counts for nothing in the next session', () => {
  const g = atTheFire(2);
  act(g, 'p1', 'skipIntro'); act(g, 'p2', 'skipIntro');
  step(g, 3.5);
  assert.equal(g.phase, PHASE.TRAIL);
  g.backToLobby();
  assert.ok(g.start());
  step(g, 5);
  assert.equal(g.phase, PHASE.INTRO, 'a fresh card to read');
});
