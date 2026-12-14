import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_RULES, POLLS, HEAT, applyModifiers, pollById } from '../../src/shared/rules.js';

test('modifiers apply set, mul and add', () => {
  const r = applyModifiers(BASE_RULES, [{ effects: [['timeOfDay', 'set', 'noon'], ['sightMul', 'mul', 1.4], ['votesPerCampfire', 'add', 1]] }]);
  assert.equal(r.timeOfDay, 'noon');
  assert.equal(r.sightMul, BASE_RULES.sightMul * 1.4);
  assert.equal(r.votesPerCampfire, BASE_RULES.votesPerCampfire + 1);
});

test('modifiers never touch the base rules, so dropping one restores the rule', () => {
  const before = JSON.stringify(BASE_RULES);
  for (const poll of POLLS) for (const side of ['a', 'b']) applyModifiers(BASE_RULES, [poll[side]]);
  assert.equal(JSON.stringify(BASE_RULES), before);
  assert.deepEqual(applyModifiers(BASE_RULES, []), BASE_RULES);
});

test('modifiers stack in order and unknown keys are ignored', () => {
  const r = applyModifiers(BASE_RULES, [{ effects: [['sightMul', 'mul', 2]] }, { effects: [['sightMul', 'mul', 0.5], ['noSuchRule', 'set', 9]] }]);
  assert.equal(r.sightMul, BASE_RULES.sightMul);
  assert.ok(!('noSuchRule' in r));
});

test('every poll is well formed and both of its sides change a real rule', () => {
  const ids = new Set();
  for (const poll of POLLS) {
    assert.ok(poll.id && !ids.has(poll.id), `duplicate or missing id ${poll.id}`);
    ids.add(poll.id);
    assert.match(poll.question, /\?$/);
    for (const side of ['a', 'b']) {
      const opt = poll[side];
      assert.ok(opt.label && opt.detail, `${poll.id}.${side} needs a label and an explanation`);
      assert.ok(opt.effects.length > 0, `${poll.id}.${side} changes nothing`);
      for (const [key, op, value] of opt.effects) {
        assert.ok(key in BASE_RULES, `${poll.id}.${side} names an unknown rule "${key}"`);
        assert.ok(['set', 'mul', 'add'].includes(op), `${poll.id}.${side} has a bad op "${op}"`);
        if (op !== 'set') assert.equal(typeof value, 'number');
      }
      const r = applyModifiers(BASE_RULES, [opt]);
      assert.notDeepEqual(r, BASE_RULES, `${poll.id}.${side} leaves the rules as they were`);
    }
    assert.notDeepEqual(applyModifiers(BASE_RULES, [poll.a]), applyModifiers(BASE_RULES, [poll.b]), `${poll.id}: both sides are the same`);
  }
  assert.equal(pollById(POLLS[0].id), POLLS[0]);
  assert.equal(pollById('nope'), null);
});

test('the six would-you-rathers from the design are all present', () => {
  assert.deepEqual(POLLS.map((p) => p.id).sort(), ['brakes-or-map', 'fakes-or-vote', 'gull-or-emus', 'many-or-padded', 'noon-or-night', 'paint-or-tongue']);
});

test('heat is a modifier like any other', () => {
  const r = applyModifiers(BASE_RULES, [HEAT]);
  assert.ok(r.sightMul > BASE_RULES.sightMul && r.birdCountMul > BASE_RULES.birdCountMul);
});
