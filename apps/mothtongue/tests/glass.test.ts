import { expect, test } from 'vitest';
import { Palms } from '../src/player/palms.ts';
import { Glass, PATCHES, arrange } from '../src/input/glass.ts';
import { bonfire } from '../src/sim/bonfire.ts';
import { step } from '../src/sim/step.ts';
import { DT, type Hero } from '../src/sim/types.ts';
import { wrap } from '../src/sim/vec.ts';

const notch = { left: 59, right: 59, top: 0, bottom: 21 };
const none = { left: 0, right: 0, top: 0, bottom: 0 };

test('on anything from a small phone to a big tablet every patch is big enough, in reach and clear of the rest', () => {
  for (const [w, h] of [[568, 270], [667, 325], [750, 340], [812, 340], [844, 390], [932, 430], [915, 412], [1024, 768], [1180, 820], [1366, 1024]] as const)
    // Nothing narrower than 812 has a notch to keep clear of.
    for (const safe of w >= 812 ? [none, notch] : [none]) {
      const { patches, stick } = arrange(w, h, safe);
      const all = [...PATCHES.map((p) => patches[p]), stick];
      for (const [i, a] of all.entries()) {
        expect(a.r, `${w}x${h}`).toBeGreaterThanOrEqual(16);
        expect(a.x - a.r).toBeGreaterThanOrEqual(safe.left);
        expect(a.x + a.r).toBeLessThanOrEqual(w - safe.right);
        expect(a.y - a.r).toBeGreaterThanOrEqual(0);
        expect(a.y + a.r).toBeLessThanOrEqual(h);
        for (const b of all.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y), `${w}x${h}`).toBeGreaterThan(a.r + b.r + 3);
      }
      // The middle of the picture, where she is, belongs to nobody.
      for (const a of all) expect(Math.abs(a.x - w / 2) - a.r).toBeGreaterThan(w * 0.09);
    }
});

test('three fingers do three things, and lifting one of them lets go of only that', () => {
  const g = new Glass(arrange(844, 390, none));
  const { strike } = g.sewn.patches;
  g.down(1, 150, 250);
  g.move(1, 150, 200);
  g.down(2, 480, 120);
  g.move(2, 500, 120);
  expect(g.down(3, strike.x + 20, strike.y - 12)).toBe('strike');
  expect(g.stick.my).toBeCloseTo(1, 1);
  expect(g.is('strike')).toBe(true);
  expect(g.looked().x).toBeGreaterThan(0.1);
  g.up(3);
  g.spent();
  expect(g.is('strike')).toBe(false);
  expect(g.stick.my).toBeCloseTo(1, 1);
  g.up(1);
  expect(g.stick.on).toBe(false);
  g.move(2, 520, 120);
  expect(g.looked().x).toBeGreaterThan(0.1);
});

test('a tap that is over before the world has looked still counts, once', () => {
  const g = new Glass(arrange(844, 390, none));
  const { ring } = g.sewn.patches;
  g.down(1, ring.x, ring.y);
  g.up(1);
  expect(g.is('ring')).toBe(true);
  g.spent();
  expect(g.is('ring')).toBe(false);
});

test('a thumb pulled far past the end of the thread can still turn straight round', () => {
  const g = new Glass(arrange(844, 390, none));
  g.down(1, 120, 250);
  for (let x = 120; x <= 330; x += 10) g.move(1, x, 250);
  expect(g.stick.mx).toBeCloseTo(1, 1);
  // Not all the way back to where it started: about the width of the thing it is pulling.
  g.move(1, 330 - g.sewn.stick.r * 2.4, 250);
  expect(g.stick.mx).toBeLessThan(-0.7);
});

test('a finger resting on the eye can look about without letting go of it', () => {
  const g = new Glass(arrange(844, 390, none));
  const { glimpse } = g.sewn.patches;
  g.down(1, glimpse.x, glimpse.y);
  g.move(1, glimpse.x + 5, glimpse.y);
  expect(g.looked().x).toBe(0);
  for (let i = 1; i < 8; i++) g.move(1, glimpse.x + 5 + i * 8, glimpse.y);
  expect(g.looked().x).toBeGreaterThan(0.1);
  expect(g.is('glimpse')).toBe(true);
});

test('somebody with two thumbs gets what the picture promised, in about the time anybody else does', { timeout: 60_000 }, () => {
  let kept = 0;
  let tried = 0;
  const times: number[] = [];
  const cries: number[] = [];
  for (let n = 0; n < 16; n++) {
    const w = bonfire(3000 + n);
    const h = w.heroes[0] as Hero;
    const g = new Glass(arrange(750, 340, none));
    const who = new Palms(g, () => g.sewn, 3000 + n, 'steady', h.view);
    let yaw = h.view;
    let steps = 0;
    let done = 0;
    while (w.phase !== 'over' && steps < 60 * 200) {
      who.play(w, yaw, DT);
      yaw = wrap(yaw - g.looked().x);
      const { mx, my } = g.stick;
      step(w, [{ mx, my, view: yaw, jump: g.is('jump'), dodge: g.is('dodge'), strike: g.is('strike'), ring: g.is('ring'), glimpse: g.is('glimpse') }]);
      g.spent();
      steps++;
      for (const e of w.events) if (e.type === 'beaten') done = steps * DT;
      w.events.length = 0;
    }
    expect(w.ending).toBe('told');
    times.push(done);
    cries.push(w.cries);
    tried += who.mind.attempts.length;
    kept += who.mind.attempts.filter((a) => a.got === a.promised).length;
  }
  expect(tried).toBeGreaterThan(32);
  expect(kept / tried).toBeGreaterThanOrEqual(0.95);
  expect(cries.filter((c) => c >= 2 && c <= 4).length / cries.length).toBeGreaterThanOrEqual(0.7);
  expect(times.filter((t) => t >= 45 && t <= 100).length / times.length).toBeGreaterThan(0.6);
});
