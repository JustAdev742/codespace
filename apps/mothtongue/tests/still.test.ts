// For anybody whom it makes ill when everything moves: the picture keeps still, and nothing that anybody does goes any slower.

import { afterEach, describe, expect, test } from 'vitest';
import { Eye } from '../src/game/camera.ts';
import { Director, at, type Next } from '../src/game/director.ts';
import { Evening } from '../src/game/evening.ts';
import { creep, keepStill } from '../src/game/still.ts';
import { SKILLS, Tester } from '../src/player/tester.ts';
import { bonfire } from '../src/sim/bonfire.ts';
import { beginAtHome } from '../src/sim/first.ts';
import { percept } from '../src/sim/percept.ts';
import { step } from '../src/sim/step.ts';
import { DT, type World } from '../src/sim/types.ts';
import { v3, type Vec3 } from '../src/sim/vec.ts';

afterEach(() => keepStill(false));

class One extends Director {
  protected on(): boolean {
    return true;
  }
  protected choose(): Next {
    return ['one', () => ({ from: at(0, 5, 1.5), to: at(0, 0, 1.2), fov: 40, by: v3(0.3, 0.05, 0.1), slow: 8 }), false];
  }
}

/** Everywhere it has been, over so many seconds. */
function seen(d: Director, w: World, secs: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < secs * 60; i++) {
    d.update(w, w.heroes[0]!, DT, false, 16 / 9);
    if (d.take) out.push({ ...d.take.pos });
  }
  return out;
}
const strays = (l: readonly Vec3[]): number => Math.max(...l.map((p) => Math.hypot(p.x - l[0]!.x, p.y - l[0]!.y, p.z - l[0]!.z)));

describe('keeping still', () => {
  test('a picture that would have crept up on somebody stays where it is', () => {
    const w = bonfire(3);
    expect(strays(seen(new One(), w, 6))).toBeGreaterThan(0.5);
    keepStill(true);
    expect(strays(seen(new One(), w, 6))).toBe(0);
    expect(creep(9)).toBe(creep(0));
  });

  test('so does one from the game', () => {
    const w = beginAtHome(bonfire(3), 'somewhere');
    const d = new Evening();
    expect(strays(seen(d, w, 1.5))).toBeGreaterThan(0.01);
    keepStill(true);
    d.again();
    expect(strays(seen(d, w, 1.5))).toBe(0);
  });

  test('nothing that hits anybody shakes it, and nothing they shout pushes it in or out', () => {
    // The same fight, with the same hands, and somebody knocking into the camera three times a second or not.
    const watched = (knocks: boolean): { pos: Vec3[]; fov: number[]; cries: number } => {
      const w = bonfire(5);
      const eye = new Eye(w.heroes[0]!.yaw);
      const h = w.heroes[0]!;
      const who = new Tester(5, SKILLS.steady, h.yaw);
      const [pos, fov]: [Vec3[], number[]] = [[], []];
      let cries = 0;
      for (let i = 0; i < 60 * 50; i++) {
        step(w, [who.play(percept(w, h), DT)]);
        if (w.events.some((e) => e.type === 'cry')) cries++;
        w.events.length = 0;
        if (knocks && i % 20 === 0) eye.jolt(0.8);
        eye.update(w, h, h.pos, DT);
        pos.push({ ...eye.pos });
        fov.push(eye.fov);
      }
      return { pos, fov, cries };
    };
    keepStill(true);
    const [a, b] = [watched(false), watched(true)];
    expect(a.cries).toBeGreaterThan(0);
    expect(b.pos).toEqual(a.pos);
    expect(Math.max(...a.fov) - Math.min(...a.fov)).toBeLessThan(0.01);
    keepStill(false);
    expect(watched(true).pos).not.toEqual(watched(false).pos);
  });
});
