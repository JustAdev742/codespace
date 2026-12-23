import { describe, expect, test } from 'vitest';
import { HAY_TOP, MOON, PLACE, bonfire, ground, solidsOfField } from '../src/sim/bonfire.ts';
import { EYE, glimpse } from '../src/sim/glimpse.ts';
import { DEG, forward, type Vec3 } from '../src/sim/vec.ts';
import type { Prop, Solid } from '../src/sim/types.ts';

const fire: Prop = {
  id: 'fire', cry: 'fire', part: 'back', on: true, topples: false, back: 0, draw: 0, solid: null,
  shape: 'standing', x: 0, y: 0, z: 0, half: 0.9, y0: 0.2, y1: 2.8, gap: [1.5, 5],
};
const eye = (x: number, z: number): Vec3 => ({ x, y: EYE, z });
const feet = (x: number, z: number): Vec3 => ({ x, y: 0, z });
const wall = (z: number): Solid => ({ id: 'w', x: 0, z, yaw: 0, hx: 4, hz: 0.2, r: 0, y0: 0, y1: 3, stand: false, blocks: true, breaks: false, low: false });

describe('what someone thinks they saw', () => {
  test('a fire behind her back is her back on fire', () => {
    const [s] = glimpse(eye(0, 10), feet(0, 3), { props: [fire], solids: [] });
    expect(s).toMatchObject({ prop: 'fire', cry: 'fire', part: 'back' });
    expect(s?.miss).toBeCloseTo(0);
  });

  test('about five degrees are forgiven, and no more', () => {
    const from = (degrees: number): number => {
      const e = eye(0, 10);
      // Step sideways until the fire is this many degrees off, as the witness sees it.
      return glimpse(e, feet(Math.tan(degrees * DEG) * 7, 3), { props: [fire], solids: [] }).length;
    };
    expect(from(4.5)).toBe(1);
    expect(from(9)).toBe(0);
  });

  test('it has to be behind her, near her, and not hidden from the witness', () => {
    const w = { props: [fire], solids: [] as Solid[] };
    expect(glimpse(eye(0, -10), feet(0, 3), w)).toEqual([]);
    expect(glimpse(eye(0, 20), feet(0, 12), w)).toEqual([]);
    expect(glimpse(eye(0, 10), feet(0, 3), { ...w, solids: [wall(1.5)] })).toEqual([]);
    expect(glimpse(eye(0, 10), feet(0, 3), { ...w, solids: [wall(6)] })).toEqual([]);
    expect(glimpse(eye(0, 4), feet(0, 3), w)).toEqual([]);
    expect(glimpse(eye(0, 10), feet(0, 3), { ...w, props: [{ ...fire, on: false }] })).toEqual([]);
  });

  test('on level ground the moon never sits behind anybody’s shoulders', () => {
    const w = bonfire(1);
    const moon = w.props.filter((p) => p.id === 'moon');
    const f = forward(MOON.az);
    for (let back = 3; back < 22; back += 0.25)
      for (let side = -3; side <= 3; side += 0.5) {
        const e = eye(-f.x * back + f.z * side, -f.z * back - f.x * side);
        expect(glimpse(e, feet(0, 0), { props: moon, solids: [] })).toEqual([]);
      }
  });

  test('from on top of the hay it does', () => {
    const f = forward(MOON.az);
    const top = { x: PLACE.wain.x, y: ground(PLACE.wain.x, PLACE.wain.z) + HAY_TOP, z: PLACE.wain.z };
    const w = bonfire(1);
    const x = top.x - f.x * 10.5;
    const z = top.z - f.z * 10.5;
    const seen = glimpse({ x, y: ground(x, z) + EYE, z }, top, { props: w.props, solids: solidsOfField() });
    expect(seen.map((s) => s.cry)).toContain('wings');
  });

  test('it changes nothing, and the same question always gets the same answer', () => {
    const w = bonfire(3);
    const before = JSON.stringify([w.props, w.solids, w.people, w.heroes]);
    const ask = (): string =>
      JSON.stringify(w.people.map((p) => glimpse({ ...p.pos, y: p.pos.y + EYE }, w.heroes[0]!.pos, w)));
    const first = ask();
    for (let i = 0; i < 5; i++) expect(ask()).toBe(first);
    expect(JSON.stringify([w.props, w.solids, w.people, w.heroes])).toBe(before);
  });
});
