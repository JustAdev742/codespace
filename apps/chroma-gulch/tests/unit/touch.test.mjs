// The touch controls' arithmetic: the stick, the creep, the aim, the mode, and where the
// buttons sit. The DOM half is driven in a browser by tests/e2e/touch.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHASE, MOUNT } from '../../src/shared/constants.js';
import { CHAR } from '../../src/shared/physics/character.js';

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
const { stickVector, creepShape, pickTarget, touchMode, clusterSlots, useLabel, OUTER } = await import('../../src/client/src/touch.js');

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('the stick: a dead zone, forward is up the screen, and the push grows from nothing', () => {
  assert.deepEqual(stickVector(3, -2, 56), { x: 0, z: 0, m: 0, run: false }, 'a resting thumb wobbles: it must not walk');
  const up = stickVector(0, -56, 56);
  assert.ok(near(up.x, 0) && near(up.z, 1) && near(up.m, 1), 'pushed to the rim, straight up: full speed forward');
  const right = stickVector(28, 0, 56);
  assert.ok(right.x > 0 && near(right.z, 0) && right.m > 0 && right.m < 1, 'half way to the right: a half push to the right');
  const back = stickVector(0, 56, 56);
  assert.ok(near(back.z, -1), 'down the screen is backwards');
  const edge = stickVector(0, -56 * 0.1201, 56);
  assert.ok(edge.m < 0.01, 'just past the dead zone the push starts near nothing, so speed never jumps');
  const far = stickVector(0, -300, 56);
  assert.ok(near(far.m, 1) && near(far.z, 1), 'beyond the rim it is still a full push, not more');
});

test('running: past the outer ring, and it holds a little inside it once running', () => {
  assert.equal(stickVector(0, -56 * 1.25, 56).run, false, 'between the rim and the run ring is a walk');
  assert.equal(stickVector(0, -56 * 1.4, 56).run, true, 'out past the ring runs');
  assert.equal(stickVector(0, -56 * 1.25, 56, true).run, true, 'a runner who eases back a little keeps running');
  assert.equal(stickVector(0, -56 * 1.1, 56, true).run, false, 'and stops once the thumb comes inside the rim');
});

test('creeping: a gentle push sneaks, and the pace is continuous across the change', () => {
  for (const pace of [CHAR.WALK, CHAR.CARRY, CHAR.CARRY_HEAVY]) {
    // the speed the character physics would give: the sneak flag sets the pace to SNEAK, else `pace`
    const speed = (m) => { const c = creepShape(m, pace); return c.m * (c.creep ? CHAR.SNEAK : pace); };
    assert.equal(creepShape(0.3, pace).creep, true, 'a light push holds the sneak button');
    assert.equal(creepShape(0.8, pace).creep, false, 'a firm push walks');
    assert.ok(Math.abs(speed(0.5499) - speed(0.5501)) < 0.01, `no jump in speed where the creep becomes a walk (pace ${pace})`);
    assert.ok(near(speed(1), pace), 'a full push is the full pace');
    let last = -1;
    for (let m = 0.01; m <= 1.0001; m += 0.01) { const v = speed(Math.min(1, m)); assert.ok(v >= last - 1e-9, `speed never drops as the push grows (pace ${pace}, push ${m.toFixed(2)})`); last = v; }
  }
  assert.deepEqual(creepShape(0), { m: 0, creep: false }, 'no push, no creep');
});

test('aiming: the near target ahead wins, and nothing out of reach is taken', () => {
  const ahead = { x: 0, z: 8, id: 'a' }, behind = { x: 0, z: -6, id: 'b' }, side = { x: 7, z: 0, id: 'c' };
  assert.equal(pickTarget([ahead, behind], 0, 0, 0, 20).id, 'a', 'one a little further but in front beats one behind');
  assert.equal(pickTarget([side, behind], 0, 0, Math.PI / 2, 20).id, 'c', 'facing it decides');
  assert.equal(pickTarget([{ x: 0, z: 30, id: 'far' }], 0, 0, 0, 20), null, 'out of range is no target');
  assert.equal(pickTarget([{ x: 0, z: 0.1, id: 'self' }], 0, 0, 0, 20), null, 'nothing on top of the aimer');
  assert.equal(pickTarget([], 0, 0, 0, 20), null);
  assert.equal(pickTarget([{ x: 0, z: 5, id: 'n' }, { x: 0, z: 9, id: 'f' }], 0, 0, 0, 20).id, 'n', 'the nearer of two in line');
});

test('the mode follows what the chameleon is doing', () => {
  const base = { playing: true, blocked: false, ph: PHASE.TRAIL, sub: '', steering: 0, mounted: false, photo: false, top: false };
  const mode = (o) => touchMode({ ...base, ...o });
  assert.equal(mode({ playing: false }), 'off');
  assert.equal(mode({ blocked: true }), 'off', 'a menu or the map up');
  for (const ph of [PHASE.LOBBY, PHASE.INTRO, PHASE.CAMPFIRE, PHASE.ENDING]) assert.equal(mode({ ph }), 'off', ph);
  assert.equal(mode({}), 'walk', 'on the trail, on foot');
  assert.equal(mode({ steering: MOUNT.BUGGY, mounted: true }), 'drive');
  assert.equal(mode({ steering: MOUNT.HORSE, mounted: true }), 'ride');
  assert.equal(mode({ steering: MOUNT.PLANE, mounted: true }), 'fly');
  assert.equal(mode({ mounted: true }), 'aboard', 'a passenger steers nothing');
  assert.equal(mode({ photo: true }), 'photo');
  assert.equal(mode({ ph: PHASE.RAID, sub: 'sneak' }), 'sneak');
  assert.equal(mode({ ph: PHASE.BOSS, sub: 'sneak' }), 'sneak');
  assert.equal(mode({ ph: PHASE.SHOWDOWN, top: true }), 'fight', 'a showdown seen from above');
  assert.equal(mode({ ph: PHASE.GETAWAY, top: false }), 'brawl', 'a fight over the shoulder');
  assert.equal(mode({ ph: PHASE.BOSS, sub: 'fight', top: true }), 'fight');
  assert.equal(mode({ ph: PHASE.RAID, sub: 'sneak', steering: MOUNT.BUGGY, mounted: true }), 'drive', 'a seat outranks the phase');
});

test('the buttons never overlap, at any size, and all sit up and left of the corner one', () => {
  for (const u of [0.92 * 0.86, 0.92, 1, 1.16, 1.35, 1.35 * 1.16]) {
    const s = clusterSlots(u);
    const all = [{ ...s.A, n: 'A' }, ...s.B.map((b, i) => ({ ...b, n: `B${i + 1}` })), ...s.C.map((c, i) => ({ ...c, n: `C${i + 1}` }))];
    assert.equal(s.B.length, 3);
    assert.equal(s.C.length, OUTER);
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      assert.ok(a.x <= 1e-6 + 0.075 * 152 * u && a.y <= 0.075 * 152 * u, `${a.n} stays up and left of the corner (u ${u})`);
      if (u >= 0.92) assert.ok(a.d >= 44, `${a.n} is ${a.d.toFixed(1)} px across (u ${u}): too small for a thumb`);
      for (let j = i + 1; j < all.length; j++) {
        const b = all[j];
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - (a.d + b.d) / 2;
        assert.ok(gap >= 6 * u, `${a.n} and ${b.n} are ${gap.toFixed(1)} px apart (u ${u}): a thumb on one must not land on the other`);
      }
    }
  }
});

test('the Use button names what holding it would do', () => {
  assert.equal(useLabel(null), 'Use');
  assert.equal(useLabel(['pickup', 3, 40]), 'Pick up');
  assert.equal(useLabel(['mount', 2, 0, 'drive'], MOUNT.PLANE), 'Fly');
  assert.equal(useLabel(['mount', 2, 0, 'drive'], MOUNT.HORSE), 'Ride');
  assert.equal(useLabel(['mount', 1, 0, 'drive'], MOUNT.BUGGY), 'Drive');
  assert.equal(useLabel(['mount', 1, 0, 'ride'], MOUNT.BUGGY), 'Climb in', 'a passenger seat');
  assert.equal(useLabel(['something new']), 'Use', 'a prompt it does not know yet still has a word');
});
