// Paint and camouflage: sampled from the ground, judged in the light, exposed by the wrong
// ground, by motion, and always by an egg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puppetGame, toRaid, P, step, until, events, input, place } from '../helpers.mjs';
import * as Players from '../../src/sim/players.js';
import * as Eggs from '../../src/sim/eggs.js';
import * as Birds from '../../src/sim/birds.js';
import { BTN, EGG } from '../../src/shared/constants.js';
import { deltaE, shiftHue, coatShows, CAMO_FAIL, CAMO_PERFECT, CAMO_HIDDEN } from '../../src/shared/colors.js';
import { BASE_RULES, POLLS, applyModifiers } from '../../src/shared/rules.js';
import { LAKE } from '../../src/shared/world.js';

const ground = (g, x, z) => g.world.groundColorAt(x, z, [0, 0, 0]);
/** A colour about `target` dE away from `c0`: a coat that is a near miss on that ground. */
function offBy(c0, target = 10) {
  let best = c0, bd = 1e9;
  for (const sign of [-1, 1]) for (let l = 0.005; l < 0.4; l += 0.005) {
    const c = shiftHue(c0, 0, 1, sign * l), d = Math.abs(deltaE(c, c0) - target);
    if (d < bd) { bd = d; best = c; }
  }
  assert.ok(bd < 0.6, `could not build a colour ${target} dE off`);
  return best;
}
/** Two dry, open spots inside the nest whose ground colours are plainly different. */
function twoGrounds(g) {
  const n = g.nest, pts = [];
  for (let r = 4; r < n.r; r += 4) for (let a = 0; a < 6.28; a += 0.4) {
    const x = n.x + Math.sin(a) * r, z = n.z + Math.cos(a) * r;
    if (g.world.waterDepthAt(x, z) > 0) continue;
    const pos = g.world.resolveCircle({ x, z }, 0.5);
    if (Math.hypot(pos.x - x, pos.z - z) > 0.01) continue;
    pts.push({ x, z, c: ground(g, x, z) });
  }
  for (const a of pts) for (const b of pts) if (deltaE(a.c, b.c) > CAMO_FAIL * 1.6) return [a, b];
  throw new Error('this nest has only one ground colour: camouflage would have nothing to do');
}
/** Hold the paint button until a fresh coat is on. */
function paintHere(g, p) {
  const old = p.paint;
  input(p, {}); step(g, 0.05);
  input(p, { b: BTN.PAINT });
  const ok = until(g, () => p.paint !== null && p.paint !== old, g.rules.paintTime + 0.5);
  input(p, {});
  step(g, 0.1);
  return ok;
}

test('every nest floor offers more than one colour to hide against', () => {
  for (const nest of puppetGame(5).world.nests) {
    const g = puppetGame(5);
    g.nest = nest;
    twoGrounds(g);
  }
});

test('holding paint coats you in the colour of the ground under your feet', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), [a] = twoGrounds(g);
  place(g, p, a.x, a.z);
  input(p, { b: BTN.PAINT });
  step(g, g.rules.paintTime * 0.5);
  assert.equal(p.paint, null, 'half a hold is not a coat');
  assert.ok(p.painting > 0);
  until(g, () => p.paint !== null, 2);
  assert.ok(p.paint, 'a full hold is');
  assert.ok(deltaE(p.paint.c, a.c) < 2, 'the coat is the ground colour, within a hair');
  assert.equal(events(g, 'painted').length, 1);
  step(g, 0.2);
  assert.ok(Players.camoFor(g, p) > 0.95, `standing on that ground the match is perfect (${Players.camoFor(g, p)})`);
  // holding on does not keep re-coating: release first
  const coat = p.paint;
  step(g, g.rules.paintTime * 2);
  assert.equal(p.paint, coat);
  assert.equal(events(g, 'painted').length, 1);
});

test('the same coat on different ground gives you away', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), [a, b] = twoGrounds(g);
  place(g, p, a.x, a.z);
  assert.ok(paintHere(g, p));
  assert.ok(Players.camoFor(g, p) > 0.95);
  place(g, p, b.x, b.z);
  assert.ok(Players.camoFor(g, p) < 0.05, `on the other ground the coat is useless (${Players.camoFor(g, p)})`);
  // repaint and it works again
  assert.ok(paintHere(g, p));
  assert.ok(Players.camoFor(g, p) > 0.95);
});

test('no paint, no camouflage; and a turncoat cannot paint at all', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1);
  assert.equal(Players.camoFor(g, p), 0);
  const bird = P(g, 2);
  bird.team = 'bird';
  input(bird, { b: BTN.PAINT });
  step(g, g.rules.paintTime + 0.5);
  assert.equal(bird.paint, null);
});

test('a coat wears off, and the long-lasting-paint poll doubles its life', () => {
  const life = (rules) => {
    const g = toRaid(puppetGame(5, { noCuckoo: true }));
    g.rules = { ...g.rules, ...rules };
    const p = P(g, 1), [a] = twoGrounds(g);
    place(g, p, a.x, a.z);
    paintHere(g, p);
    const t0 = g.time;
    until(g, () => p.paint === null, 60);
    assert.equal(events(g, 'paintOff')[0]._to, p.id, 'only the wearer is told their paint is gone');
    assert.equal(p.paintInt, -1);
    return g.time - t0;
  };
  const short = life({ paintDuration: 6 });
  const long = life({ paintDuration: 12 });
  assert.ok(Math.abs(short - 6) < 0.5, `six seconds of paint lasted ${short.toFixed(1)}`);
  assert.ok(Math.abs(long - 12) < 0.5);
  const poll = POLLS.find((q) => q.id === 'paint-or-tongue');
  assert.equal(applyModifiers(BASE_RULES, [poll.a]).paintDuration, BASE_RULES.paintDuration * 2);
});

test('the coat thins before it goes: cover fades over its last moments', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  g.rules = { ...g.rules, paintDuration: 10 };
  const p = P(g, 1), [a] = twoGrounds(g);
  place(g, p, a.x, a.z);
  paintHere(g, p);
  assert.equal(p.paintCover, 1);
  until(g, () => p.paint && p.paint.t < 0.6, 12);
  assert.ok(p.paintCover < 0.6 && p.paintCover > 0, `cover should be thinning (${p.paintCover})`);
});

test('water washes paint off', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), [a] = twoGrounds(g);
  place(g, p, a.x, a.z);
  paintHere(g, p);
  assert.ok(g.world.waterDepthAt(LAKE.x, LAKE.z) > 1, 'the middle of the lake should be deep');
  p.body.x = LAKE.x; p.body.z = LAKE.z; p.body.y = 0;
  until(g, () => p.paint === null, 8);
  assert.equal(p.paint, null);
});

test('light changes the judgement: noon is strict, night forgives', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), [a] = twoGrounds(g);
  place(g, p, a.x, a.z);
  const c = offBy(a.c, 10), d = deltaE(c, a.c);
  assert.ok(d > CAMO_PERFECT && d < CAMO_FAIL);
  p.paint = { c, t: 50, dur: 50 }; p.paintCover = 1;
  const shade = g.world.shadeAt(a.x, a.z);
  const at = (rules) => { g.rules = { ...BASE_RULES, ...rules }; return Players.camoAt(g, p, a.x, a.z); };
  const noon = applyModifiers(BASE_RULES, [POLLS.find((q) => q.id === 'noon-or-night').a]);
  const night = applyModifiers(BASE_RULES, [POLLS.find((q) => q.id === 'noon-or-night').b]);
  const cNoon = at(noon), cDusk = at({}), cNight = at(night);
  assert.ok(cNoon < cDusk && cDusk < cNight, `a rough match should read worse at noon and better at night (${cNoon}, ${cDusk}, ${cNight}; shade ${shade})`);
});

test('shade forgives a rough match that open ground would not', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const w = g.world, p = P(g, 1);
  // find the same sort of ground in sun and in shade
  let sun = null, dark = null;
  for (let x = -600; x <= 600 && !(sun && dark); x += 6) for (let z = -600; z <= 600; z += 6) {
    const s = w.shadeAt(x, z);
    if (w.waterDepthAt(x, z) > 0) continue;
    if (s < 0.02 && !sun) sun = { x, z }; else if (s > 0.5 && !dark) dark = { x, z };
  }
  assert.ok(sun && dark, 'the valley should have both open sun and deep shade');
  const rough = (pt) => { p.paint = { c: offBy(ground(g, pt.x, pt.z), 10), t: 50, dur: 50 }; p.paintCover = 1; return Players.camoAt(g, p, pt.x, pt.z); };
  const inSun = rough(sun), inShade = rough(dark);
  assert.ok(inShade > inSun + 0.1, `the same miss should hide better in shade (${inSun.toFixed(2)} in sun, ${inShade.toFixed(2)} in shade)`);
  // and the nests themselves have shade worth using: the lee of the cover
  for (const nest of w.nests) {
    const tall = nest.cover.filter((c) => c.sight && !c.ghost);
    assert.ok(tall.some((c) => w.shadeAt(c.x + 2.5, c.z) > 0.3 || w.shadeAt(c.x - 2.5, c.z) > 0.3 || w.shadeAt(c.x, c.z + 2.5) > 0.3), `${nest.id}: no shade beside any cover`);
  }
});

test('an egg cannot be painted: whoever carries one is in plain sight', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), [a] = twoGrounds(g);
  Birds.clear(g);
  place(g, p, a.x, a.z);
  paintHere(g, p);
  step(g, 0.3);
  assert.ok(p.vis < 0.05, `painted and still: all but invisible (${p.vis})`);
  const e = [...g.eggs.values()].find((x) => x.state === EGG.NEST);
  assert.ok(Eggs.pickUp(g, p, e));
  step(g, 0.1);
  assert.equal(p.vis, 1, 'with an egg in hand the paint counts for nothing');
  Eggs.setDown(g, p); step(g, 0.1);
  assert.ok(p.vis < 0.05);
});

test('how much of a still chameleon shows: nothing from the Hidden line up, more the worse the match, all of it with none', () => {
  assert.equal(coatShows(1), 0);
  assert.equal(coatShows(CAMO_HIDDEN), 0, 'the line itself is hidden');
  const just = coatShows(CAMO_HIDDEN - 0.01);
  assert.ok(just > 0 && just < 0.03, `a hair under the line shows a hair: ${just}`);
  assert.equal(coatShows(0), 1);
  let last = 0;
  for (let m = 1; m >= 0; m -= 0.02) { const s = coatShows(m); assert.ok(s >= last, `more shows at ${m.toFixed(2)} than at a worse match`); last = s; }
});

test('motion shows through paint: sneaking barely, walking a little, running a lot', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), [a] = twoGrounds(g);
  Birds.clear(g);
  place(g, p, a.x, a.z);
  paintHere(g, p);
  p.hidden = 0;
  // keep the coat matched to whatever is underfoot, so that only the motion is being judged
  const vis = (b) => {
    place(g, p, a.x, a.z); input(p, { b, mz: 1 });
    for (let i = 0; i < 50; i++) { Players.applyPaint(g, p, ground(g, p.body.x, p.body.z)); step(g); }
    const v = p.vis; input(p, {}); step(g, 0.5); return v;
  };
  const still = (step(g, 0.2), p.vis);
  const sneak = vis(BTN.SNEAK), walk = vis(0), run = vis(BTN.SPRINT);
  assert.ok(still < 0.03, `still ${still}`);
  assert.ok(sneak >= 0.04 && sneak <= 0.1, `sneaking: ${sneak}`);
  assert.ok(walk >= 0.15 && walk <= 0.3, `walking: ${walk}`);
  assert.ok(run >= 0.45, `running: ${run}`);
});

test('the wearer is told how well the coat is working, privately', () => {
  const g = toRaid(puppetGame(5, { noCuckoo: true }));
  const p = P(g, 1), other = P(g, 2), [a, b] = twoGrounds(g);
  place(g, p, a.x, a.z);
  paintHere(g, p);
  step(g, 0.2);
  let me = g.snapshot(p.id).me;
  assert.ok(me.cm > 0.95 && me.pt > 0, 'camo and paint time left are on the private channel');
  // and how much of the wearer there is to see this instant: nothing held still, something on the move
  assert.equal(me.vs, 0, 'matched and still: nothing shows');
  input(p, { mz: 1 }); step(g, 0.6);
  assert.ok(g.snapshot(p.id).me.vs >= 0.15, 'walking shows, and the wearer is told so');
  input(p, {}); step(g, 0.5);
  place(g, p, b.x, b.z); step(g, 0.2);
  me = g.snapshot(p.id).me;
  assert.ok(me.cm < 0.05);
  const theirs = g.snapshot(other.id);
  assert.ok(!('cm' in theirs.me && theirs.me.cm > 0.5), "another player's readout is their own");
  assert.equal(JSON.stringify(theirs.p.find((x) => x[0] === p.id)).includes('cm'), false);
});

test("the Cuckoo's coat is a shade off on every nest floor - and hides it just as well", () => {
  for (const nest of puppetGame(5).world.nests) {
    const g = toRaid(puppetGame(5, { forceCuckoo: 'p1' }), nest.final ? undefined : nest.id);
    if (g.nest.id !== nest.id) continue; // the Roost is reached on day three, covered elsewhere
    const ck = P(g, 1), loyal = P(g, 3);
    assert.equal(ck.cuckoo, true);
    for (const spot of twoGrounds(g)) {
      place(g, ck, spot.x, spot.z); place(g, loyal, spot.x, spot.z);
      paintHere(g, ck); paintHere(g, loyal);
      const dCk = deltaE(ck.paint.c, spot.c), dLoyal = deltaE(loyal.paint.c, spot.c);
      assert.ok(dLoyal < 1.2, `${nest.id}: an honest coat is the ground colour (dE ${dLoyal.toFixed(2)})`);
      assert.ok(dCk > 1.5 && dCk < 9, `${nest.id}: the Cuckoo's tell should be small but real (dE ${dCk.toFixed(2)})`);
      assert.ok(dCk > dLoyal * 2, `${nest.id}: the tell must stand clear of honest jitter`);
      assert.ok(Players.camoFor(g, ck) > 0.95, `${nest.id}: the tell is cosmetic; the birds are fooled all the same`);
    }
  }
});
