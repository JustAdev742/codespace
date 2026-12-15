// The last day's rig, shared by the Roost and getaway tests: the real simulation, set at a moment
// worth testing from. Nothing here stubs a game system.
import assert from 'node:assert/strict';
import { puppetGame, toTrail, step, until, input, dbg, place, PHASE, EGG, DT } from './helpers.mjs';
import { FLIGHT_PLAN } from '../src/sim/bots.js';
import { BTN } from '../src/shared/constants.js';
import { PLANE } from '../src/shared/physics/plane.js';
import { angleDiff } from '../src/shared/math.js';

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const golden = (g) => { for (const e of g.eggs.values()) if (e.kind === 1) return e; return null; };
export const guards = (g) => g.birds.filter((b) => b.kind !== 'boss');
export const strip = (g) => g.world.airstrips.find((a) => a.id === 'roost');
/** One press of a button, aimed along `yaw`: a tick down, a tick up. */
export function press(g, p, b, yaw) { input(p, { b, yaw }); step(g); input(p, { yaw }); step(g); }
/** Hold E until whatever is on offer is done. */
export function hold(g, p, secs) { input(p, { b: BTN.INTERACT }); step(g, secs); input(p, {}); step(g, 2 * DT); }

/** The top of the mesa on the last evening: the posse at the hitching post, Don Gallo asleep. */
export function roost(n = 5, opts = {}) {
  const g = toTrail(puppetGame(n, { noCuckoo: true, ...opts }));
  dbg(g, 'day', { n: 3 });
  dbg(g, 'skip');
  assert.deepEqual([g.phase, g.sub], [PHASE.BOSS, 'sneak']);
  return g;
}
/** Seeing stars: out of the fight, so the old rooster has nobody to go after but whoever the test puts up. */
export function bench(...ps) { for (const p of ps) { p.dazed = 999; input(p, {}); } }
/** On their feet, whole, and standing at this spot. */
export function field(g, p, at, yaw) { p.dazed = 0; p.hp = p.maxHp; p.invuln = 0; p.shield = 0; input(p, {}); place(g, p, at.x, at.z, yaw); }
/** The old rooster is down and the mesa is the posse's to cross: the getaway, a tick in. */
export function getaway(n = 5, opts = {}) {
  const g = roost(n, opts);
  dbg(g, 'skip'); // woken
  dbg(g, 'skip'); // floored
  assert.equal(g.sub, 'down');
  assert.ok(until(g, () => g.phase === PHASE.GETAWAY, 7));
  return g;
}
/** Walk up to the Golden Egg where it lies and lift it. */
export function lift(g, p) {
  const e = golden(g);
  field(g, p, { x: e.x + 1, z: e.z });
  step(g, 0.1);
  assert.equal(p.prompt && p.prompt[0], 'golden');
  hold(g, p, 0.4);
  assert.deepEqual(p.carry, [e.id]);
  return e;
}
/** ...carry it to the plane and strap it in. */
export function load(g, p) {
  const s = g.plane.s;
  place(g, p, s.p[0] + 2.5, s.p[2] + 2.5);
  step(g, 0.1);
  assert.equal(p.prompt && p.prompt[0], 'load');
  hold(g, p, 0.9);
  assert.equal(golden(g).state, EGG.CARGO);
}
/** A steady pair of hands on the stick: down the strip, up, and out through Sundown Pass. Returns seconds flown. */
export function flyOut(g, pilot, { maxSecs = 150, until: stop = () => g.phase !== PHASE.GETAWAY } = {}) {
  const s = g.plane.s, w = g.world, st = strip(g);
  let leg = 0;
  const n = Math.round(maxSecs / DT);
  for (let i = 0; i < n; i++) {
    if (stop()) return i * DT;
    let mx = 0, mz = 0;
    if (!s.air) {
      mx = -clamp(angleDiff(s.yaw, st.heading) * 2, -1, 1);
      if (s.speed > PLANE.V_ROTATE + 2) mz = -1;
    } else {
      let t = FLIGHT_PLAN[leg];
      if (Math.hypot(s.p[0] - t[0], s.p[2] - t[1]) < 70 && leg < FLIGHT_PLAN.length - 1) t = FLIGHT_PLAN[++leg];
      mx = -clamp(angleDiff(s.yaw, Math.atan2(t[0] - s.p[0], t[1] - s.p[2])) * 1.4, -1, 1);
      const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
      const ahead = Math.max(w.heightAt(s.p[0], s.p[2]), w.heightAt(s.p[0] + sx * 80, s.p[2] + sz * 80), w.heightAt(s.p[0] + sx * 160, s.p[2] + sz * 160));
      const wantPitch = clamp((Math.max(115, ahead + 55) - s.p[1]) * 0.012, -0.2, 0.32);
      mz = -clamp((wantPitch - s.pitch) * 4, -1, 1);
    }
    input(pilot, { b: BTN.SPRINT, mx, mz });
    g.step();
  }
  return maxSecs;
}
