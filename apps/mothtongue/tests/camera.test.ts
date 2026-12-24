import { describe, expect, test } from 'vitest';
import { Eye } from '../src/game/camera.ts';
import { SKILLS, Tester } from '../src/player/tester.ts';
import { PLACE, bonfire } from '../src/sim/bonfire.ts';
import { percept } from '../src/sim/percept.ts';
import { over } from '../src/sim/solids.ts';
import { step } from '../src/sim/step.ts';
import { DT, type World } from '../src/sim/types.ts';
import { forward, rightOf, wrap, yawTo } from '../src/sim/vec.ts';

/** What the camera is in the middle of, if it is in the middle of anything. */
function inside(w: World, eye: Eye): string | null {
  const { x, y, z } = eye.pos;
  if (y < w.ground(x, z) + 0.2) return 'the ground';
  const s = w.solids.find((q) => (q.blocks || q.stand) && !q.low && y < q.y1 && y > q.y0 && over(q, x, z, 0));
  return s ? s.id : null;
}

describe('the camera', () => {
  test('goes where it is pointed, all the way round, with her back to the house and a giant beside her', () => {
    const w = bonfire(3);
    const h = w.heroes[0]!;
    const out = yawTo(PLACE.gable, PLACE.fire);
    const [n, r] = [forward(out), rightOf(out)];
    for (const [off, along] of [
      [1.2, 0],
      [2.4, -1],
      [3.6, 1.5],
    ] as const) {
      h.pos.x = PLACE.gable.x + n.x * off + r.x * along;
      h.pos.z = PLACE.gable.z + n.z * off + r.z * along;
      h.pos.y = w.ground(h.pos.x, h.pos.z);
      h.cry = { id: 'giant', since: w.t, shouter: 0, prop: 'lantern', strength: 8, peak: 8, next: 0, loud: null, lasts: 9 };
      const eye = new Eye(out);
      let [astray, squeezed, frames] = [0, 0, 0];
      const far: number[] = [];
      for (let i = 0; i < 60 * 9; i++) {
        eye.tall = { x: h.pos.x + r.x * 5, y: h.pos.y, z: h.pos.z + r.z * 5, high: 9.6 };
        // Once round in five seconds, after a moment to settle.
        if (i > 120) eye.turn((-2 * Math.PI * DT) / 5, 0);
        eye.update(w, h, h.pos, DT);
        expect(inside(w, eye)).toBeNull();
        if (i < 120) continue;
        frames++;
        astray += Math.abs(wrap(eye.heading - eye.yaw));
        far.push(eye.dist);
        if (far.length > 15 && Math.max(...far.slice(-15)) - eye.dist > 2) {
          squeezed++;
          far.length = 0;
        }
      }
      expect(astray / frames).toBeLessThan(0.12);
      expect(squeezed).toBeLessThanOrEqual(1);
    }
  });

  test('is never in the middle of anything, whatever she gets up to', () => {
    const w = bonfire(11);
    const h = w.heroes[0]!;
    const eye = new Eye(h.view);
    const bot = new Tester(11, SKILLS.clumsy, h.view);
    let bad = 0;
    let n = 0;
    while (w.t < 60 && w.phase !== 'after' && w.phase !== 'over') {
      const i = bot.play(percept(w, h), DT);
      eye.turn(-wrap(i.view - eye.yaw), 0);
      step(w, [i]);
      w.events.length = 0;
      eye.update(w, h, h.pos, DT);
      n++;
      if (inside(w, eye)) bad++;
    }
    expect(n).toBeGreaterThan(1200);
    expect(bad / n).toBeLessThan(0.004);
  });
});
