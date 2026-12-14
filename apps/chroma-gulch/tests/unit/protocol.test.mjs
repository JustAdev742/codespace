import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packEgg, unpackEgg, packBody, unpackBody, packVehicle, unpackVehicle, packBird, unpackBird, packPlayer, unpackPlayer, PF, BIRD_KINDS } from '../../src/shared/protocol.js';
import { EGG } from '../../src/shared/constants.js';

const egg = (o) => ({ id: 9, state: EGG.LOOSE, hp: 2, kind: 0, gang: 1, fake: false, x: 1.234, y: 2.345, z: 3.456, vx: 0.1, vy: 0.2, vz: 0.3, spot: 4, slot: 6, holder: 'p2', holderBird: false, ...o });

test('eggs survive the wire in every state', () => {
  for (const state of Object.values(EGG)) {
    const e = egg({ state });
    const o = unpackEgg(packEgg(e));
    assert.equal(o.id, 9); assert.equal(o.state, state); assert.equal(o.hp, 2); assert.equal(o.gang, 1);
    if (state === EGG.NEST) assert.equal(o.spot, 4);
    if (state === EGG.CARRIED) { assert.equal(o.holder, 'p2'); assert.equal(o.holderBird, false); }
    if (state === EGG.CRATE || state === EGG.HOARD || state === EGG.CARGO) assert.equal(o.slot, 6);
    if (state === EGG.LOOSE) { assert.equal(o.x, 1.23); assert.equal(o.vy, 0.2); }
  }
});

test('a fake egg is byte-for-byte the egg it replaced', () => {
  for (const state of Object.values(EGG)) {
    assert.deepEqual(packEgg(egg({ state, fake: true })), packEgg(egg({ state, fake: false })));
  }
});

test('bodies, vehicles, birds and players round-trip', () => {
  const b = unpackBody(packBody({ x: 1.5, y: 2.5, z: -3.5, vx: 1, vy: -2, vz: 3, yaw: 0.75, ground: true, coy: 0.1, jbuf: 0.05, jheld: false }), {});
  assert.deepEqual(b, { x: 1.5, y: 2.5, z: -3.5, vx: 1, vy: -2, vz: 3, yaw: 0.75, ground: true, coy: 0.1, jbuf: 0.05, jheld: false });

  const v = unpackVehicle(packVehicle({ id: 1, kind: 1, s: { p: [1, 2, 3], q: [0, 0, 0, 1], v: [4, 5, 6] }, flags: 5, seats: ['p1', 0, 0, 'p2'], packA: () => 0.5, packB: () => 7 }));
  assert.deepEqual(v.p, [1, 2, 3]); assert.deepEqual(v.seats, ['p1', 0, 0, 'p2']); assert.equal(v.a, 0.5); assert.equal(v.b, 7); assert.equal(v.flags, 5);

  const bird = unpackBird(packBird({ id: 3, kindIdx: BIRD_KINDS.indexOf('sentry'), x: 1, y: 2, z: 3, yaw: 0.5, head: 0.6, state: 2, alert: 0.4, hp: 30, maxHp: 60, flags: 9, carry: 0, sight: 22 }));
  assert.equal(bird.kind, 'sentry'); assert.equal(bird.alert, 0.4); assert.equal(bird.hp, 50); assert.equal(bird.sight, 22);

  const pl = unpackPlayer(packPlayer({ id: 'p1', body: { x: 1, y: 2, z: 3, yaw: 1.5, vx: 0.5, vz: -0.5 }, flags: PF.GROUND | PF.SNEAK, shownHp: 50, maxHp: 100, paintInt: 0xabcdef, paintCover: 0.5, mount: { kind: 2, id: 11, seat: 0 }, aimYaw: 0.25 }));
  assert.equal(pl.id, 'p1'); assert.equal(pl.hp, 50); assert.equal(pl.paint, 0xabcdef); assert.equal(pl.cover, 0.5); assert.equal(pl.mountKind, 2); assert.equal(pl.mountId, 11); assert.equal(pl.aim, 0.25);
});

test('player flags are distinct bits', () => {
  const bits = Object.values(PF);
  assert.equal(new Set(bits).size, bits.length);
  for (const b of bits) assert.equal(b & (b - 1), 0, `${b} is not a single bit`);
});
