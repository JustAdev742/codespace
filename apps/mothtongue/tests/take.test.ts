import { describe, expect, test } from 'vitest';
import { Eye } from '../src/game/camera.ts';
import { Cut, compose, type Take } from '../src/game/take.ts';
import { SKILLS, Tester } from '../src/player/tester.ts';
import { preview } from '../src/sim/belief.ts';
import { bonfire } from '../src/sim/bonfire.ts';
import { blocked } from '../src/sim/glimpse.ts';
import { eyeOf } from '../src/sim/knots.ts';
import { percept } from '../src/sim/percept.ts';
import { step } from '../src/sim/step.ts';
import { DT, type Hero, type Prop, type World } from '../src/sim/types.ts';
import type { Vec3 } from '../src/sim/vec.ts';

const WIDE = 16 / 9;

/** Where a point comes in the picture, worked out the way a camera does it, and not the way the shot was chosen. */
function seenAt(t: Take, p: Vec3): { x: number; y: number; far: number } {
  const f = [t.look.x - t.pos.x, t.look.y - t.pos.y, t.look.z - t.pos.z];
  const n = Math.hypot(...f);
  const [fx, fy, fz] = f.map((v) => v / n) as [number, number, number];
  const m = Math.hypot(fx, fz);
  const r = [-fz / m, 0, fx / m] as const;
  const u = [r[1] * fz - r[2] * fy, r[2] * fx - r[0] * fz, r[0] * fy - r[1] * fx] as const;
  const d = [p.x - t.pos.x, p.y - t.pos.y, p.z - t.pos.z] as const;
  const far = d[0] * fx + d[1] * fy + d[2] * fz;
  const ty = Math.tan((t.fov * Math.PI) / 360);
  return { x: (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / (far * ty * WIDE), y: (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (far * ty), far };
}

const inside = (s: { x: number; y: number; far: number }): boolean => s.far > 0.5 && Math.abs(s.x) < 1 && Math.abs(s.y) < 1;

const behindHer = (p: Prop, h: Hero): Vec3 => {
  if (p.shape === 'sky') return { x: h.pos.x + Math.sin(p.az) * Math.cos(p.el) * 4000, y: Math.sin(p.el) * 4000, z: h.pos.z + Math.cos(p.az) * Math.cos(p.el) * 4000 };
  return p.shape === 'standing' ? { x: p.x, y: p.y + (p.y0 + p.y1) / 2, z: p.z } : { x: p.x, y: p.y + 0.3, z: p.z };
};

function takes(seed: number): { world: World; h: Hero; t: Take | null; eye: Vec3; prop: Prop }[] {
  const world = bonfire(seed);
  const h = world.heroes[0] as Hero;
  const cam = new Eye(h.view);
  const bot = new Tester(seed, SKILLS.steady, h.view);
  const out: ReturnType<typeof takes> = [];
  while (world.t < 120 && world.phase !== 'after' && world.phase !== 'over') {
    step(world, [bot.play(percept(world, h), DT)]);
    for (const e of world.events.splice(0)) {
      if (e.type !== 'pose' || !e.cry) continue;
      const s = preview(world, h)!;
      const prop = world.props.find((p) => p.id === s.sight.prop)!;
      const t = compose(world, h, s.who, e.cry, prop, WIDE, cam.pos);
      // As they were at that moment, because everybody goes on moving afterwards.
      out.push({ world, h: { ...h, pos: { ...h.pos } }, t, eye: eyeOf(s.who), prop });
    }
    cam.update(world, h, h.pos, DT);
  }
  return out;
}

describe('the picture of somebody about to say it', () => {
  test('has the one who is looking, her, and what is behind her, with nothing in the way of any of them', () => {
    const all = Array.from({ length: 14 }, (_, i) => takes(300 + i)).flat();
    let whole = 0;
    let tall = 0;
    for (const { world, h, t, eye, prop } of all) {
      if (!t) continue;
      const face = { x: h.pos.x, y: h.pos.y + 1.5, z: h.pos.z };
      const back = behindHer(prop, h);
      const see = (p: Vec3, but: string | null = null): boolean => !blocked(world.solids, t.pos.x, t.pos.y, t.pos.z, p.x, p.y, p.z, but);
      const good = inside(seenAt(t, face)) && inside(seenAt(t, eye)) && inside(seenAt(t, back)) && see(face) && see(eye) && (prop.shape === 'sky' || see(back, prop.solid));
      if (good) whole++;
      tall += t.tall;
      // Never under the ground, nor in the middle of the fire.
      expect(t.pos.y).toBeGreaterThan(world.ground(t.pos.x, t.pos.z) + 0.3);
      expect(Math.hypot(t.pos.x, t.pos.z) > 1.8 || t.pos.y > 3.5).toBe(true);
      expect(t.out.has(t.witness)).toBe(false);
    }
    expect(all.length).toBeGreaterThan(40);
    expect(whole / all.length).toBeGreaterThanOrEqual(0.95);
    // She is what it is a picture of.
    expect(tall / all.length).toBeGreaterThan(0.27);
  });

  test('is held while it is said, and given back at once to somebody in a hurry', () => {
    const t = takes(301)[0]!.t!;
    const lasts = (keen: boolean): number => {
      const c = new Cut(t);
      for (let i = 0; i < 36; i++) expect(c.update(DT, true)).toBe(true);
      c.shout();
      let n = 0;
      while (c.update(DT, keen) && n < 600) n++;
      return n * DT;
    };
    expect(lasts(false)).toBeGreaterThan(0.9);
    expect(lasts(false)).toBeLessThan(1.3);
    expect(lasts(true)).toBeLessThan(0.55);
  });
});
