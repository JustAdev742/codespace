// The top of the hill, as whoever was standing nearest would have it: a lamb in the middle of a hand, a word going over
// the top, and a man getting smaller each time somebody says what happened.

import { HIM, PASS, SEAT, hisEyes, palmAt, type Upland } from '../sim/gap.ts';
import { eyesBy } from '../sim/eyes.ts';
import type { Hero, World } from '../sim/types.ts';
import { gap, gapYaw, uplandY } from '../sim/upland.ts';
import { flat, forward, lerp, v3, type Vec3 } from '../sim/vec.ts';
import { soulBy } from '../sim/country.ts';
import { idOf } from '../sim/souls.ts';
import { Director, type Angle, type Next } from './director.ts';

/** So far along, so far to the right of it, and so high up off whatever is there. */
const at = (s: number, q: number, up: number): Vec3 => {
  const p = gap(s, q);
  return v3(p.x, uplandY(p.x, p.z) + up, p.z);
};
/** The same, but so high above the top of the pass, whatever is there. */
const over = (s: number, q: number, up: number): Vec3 => ({ ...gap(s, q), y: PASS + up });
const by = (s: number, q: number, up = 0): Vec3 => {
  const [a, o] = [gap(s, q), gap(0, 0)];
  return v3(a.x - o.x, up, a.z - o.z);
};
const mid = (a: Vec3, b: Vec3, k = 0.5): Vec3 => v3(lerp(a.x, b.x, k), lerp(a.y, b.y, k), lerp(a.z, b.z, k));

/** The first in the queue, and the first with an opinion. */
const [PERKIN, HOB] = [1, 6];

/** How far off somebody can be, and still be heard to say it. */
export function heard(world: World, who: number, loud: boolean): boolean {
  const up = world.upland;
  if (!up || who < 0) return true;
  if (up.scene) return true;
  const from = eyesBy(world, who)?.pos;
  if (!from) return true;
  const near = Math.min(...world.heroes.map((h) => flat(h.pos, from)));
  if (who === HIM) return near < (loud ? 52 : 16) + 40 * up.grutch.k;
  return near < (loud ? 34 : 15);
}

export class Pass extends Director {
  /** She has started walking. */
  private gone = false;

  override again(): void {
    super.again();
    this.gone = false;
  }

  protected on(world: World): boolean {
    return world.upland !== null && world.phase === 'pass';
  }

  protected choose(world: World, h: Hero): Next {
    const up = world.upland as Upland;
    const sc = up.scene;
    if (sc) {
      const { t } = sc;
      if (sc.how === 'kinder') return this.kinder(world, up, t);
      if (sc.how === 'brother') return this.brother(world, up, t);
      if (sc.how === 'insulted') return this.insulted(world, up, t);
      if (sc.how === 'fought') return this.fought(world, up, t);
      return null;
    }
    // It takes a leg like that a while to get anywhere.
    if (up.settled !== null && world.t - up.settled < 3.2 && (up.answer === 'kinder' || up.answer === 'brother')) return ['knee', UNDER, false];
    // And her a while to sit down.
    if (up.settled !== null && world.t - up.settled < 4.6 && up.answer === 'insulted') return ['thursdays', THURSDAYS, false];
    // Long enough to see how big a hat it is.
    if (this.busy || up.t > 6.2) this.gone = true;
    if (!this.gone && up.answer === null && flat(h.pos, gap(-58, 3.6)) < 6) return ['first', () => FIRST, false];
    return null;
  }

  // ---------------------------------------------------------------- something kinder

  private kinder(world: World, up: Upland, t: number): Next {
    if (t < 0.2) return ['up there', () => this.asSeen(world, up), false];
    if (t < 2.6) return ['what', () => this.his(up, 34, 1), false];
    if (t < 4.4) return ['mister', QUEUE, false];
    if (t < 9.0) return ['a lamb', () => ({ from: over(-7.7, 7.7, 4.15), to: () => mid({ ...up.grutch.palm, y: up.grutch.palm.y + 0.5 }, hisEyes(1), 0.36), fov: 43, by: by(0.03, -0.05, 0.01), slow: 9, on: palmAt(1), haze: 0.4 }), false];
    if (t < 13.3) return ['down', () => ({ from: at(-9.5, 5.9, 2.7), to: () => mid({ ...up.grutch.palm, y: up.grutch.palm.y + 0.2 }, over(-5.6, 4.9, 0.4), 0.5), fov: 43, by: by(0.05, 0.0, 0.0), slow: 12, on: at(-7, 5.2, 1), haze: 0.4, light: 1.1 }), false];
    if (t < 16.4) return ['thank you', () => ({ from: at(-3.5, 6.15, 1.35), to: over(-6.6, 5.45, 0.6), fov: 38, by: by(0.05, 0.0, 0.03), slow: 12, on: at(-6.8, 5.2, 1), haze: 0.7, light: 1.15, witness: idOf('nettle') }), false];
    if (t < 18.8) return ['nice hands', () => this.his(up, 27, 1), false];
    if (t < 20.6) return ['anybody', QUEUE, false];
    return ['knee', UNDER, false];
  }

  /** From down here. It is whoever has it lined up best that gets to say so, so it is their eyes. */
  private asSeen(world: World, up: Upland): Angle {
    const lamb = up.loads.find((l) => l.id === 'lamb')?.pos ?? up.grutch.palm;
    const { palm } = up.grutch;
    let best = 9;
    let eye = at(-14, 0.9, 1.5);
    for (const p of world.people) {
      if (p.state === 'gone') continue;
      const e = v3(p.pos.x, p.pos.y + 1.5, p.pos.z);
      const [a, b] = [v3(lamb.x - e.x, lamb.y - e.y, lamb.z - e.z), v3(palm.x - e.x, palm.y - e.y, palm.z - e.z)];
      const off = Math.acos((a.x * b.x + a.y * b.y + a.z * b.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z)));
      // Near enough to see it by, if there is anybody.
      const score = off + 0.012 * Math.hypot(a.x, a.z);
      if (score < best) [best, eye] = [score, e];
    }
    return { from: eye, to: mid(lamb, hisEyes(1), 0.3), fov: 39, by: v3(0, 0.01, 0), slow: 6, on: lamb };
  }

  // ---------------------------------------------------------------- family

  private brother(world: World, up: Upland, t: number): Next {
    if (t < 2.2) return ['who', () => ({ from: at(-25.5, 2.4, 2.1), to: over(-8, -3.4, 3.6), fov: 54, by: by(0.12, 0, 0.02), slow: 5, on: over(-9, -4, 3) }), false];
    if (t < 7.0) return ['two', () => ({ from: at(-15.4, 3.1, 1.7), to: () => mid(hisEyes(1), up.moth ? { ...up.moth.from, y: up.moth.from.y + 1.5 } : hisEyes(1), up.scene && up.scene.t < 3.4 ? 0.72 : 0.1), fov: 47, by: by(0.08, 0, 0.03), slow: 8, on: hisEyes(1), haze: 0.5 }), false];
    if (t < 13.7) return ['spoons', () => this.his(up, 30, 1), false];
    if (t < 20.2) return ['aired', () => ({ from: at(2.4, -5.5, 1.5), to: () => this.near(world, 'tup', 1.55), fov: 40, by: by(0.05, 0.02), slow: 8, on: over(5.6, -3.4, 0), haze: 0.6 }), false];
    if (t < 25.4) return ['nose', () => this.his(up, 34), false];
    return ['knee', UNDER, false];
  }

  // ---------------------------------------------------------------- a face like a dropped pie

  private insulted(world: World, up: Upland, t: number): Next {
    const she = soulBy(world, idOf('ounce'));
    if (!she) return null;
    const p = { x: she.pos.x, y: she.pos.y, z: she.pos.z };
    const [f, r] = [by(1, 0), by(0, 1)];
    const from = (a: number, b: number, u: number): Vec3 => v3(p.x + f.x * a + r.x * b, p.y + u, p.z + f.z * a + r.z * b);
    const { grutch: g } = up;
    if (t < 4.2) return ['hello', () => ({ from: from(3.5, -1.15, 1.15), to: () => this.near(world, 'ounce', 1.35), fov: 35, by: by(-0.05, 0.03), slow: 6, on: from(0, 0, 1.3), witness: idOf('ounce') }), false];
    if (t < 9.0) return ['pie woman', () => ({ from: from(-1.7, 1.5, 1.75), to: () => mid(hisEyes(g.k), from(0.6, 0, 1.4), 0.32), fov: 52, by: by(0.05, 0, 0.02), slow: 7, on: from(0, 0, 1.4) }), false];
    // One picture. It is only him that changes.
    if (t < 16.6) return ['row', () => ({ from: at(-4.9, -5.7, 1.45), to: over(-2.6, 1.6, 2.7), fov: 62, by: by(0, 0.05, -0.05), slow: 14, on: over(-3.6, 0, 1.4), haze: 0.5 }), false];
    if (t < 18.0) return ['was there', () => this.hers(world, 24), false];
    if (t < 21.4) return ['my face', () => this.small(up, 0.34, 30), false];
    if (t < 23.2) return ['told me', () => this.hers(world, 21), false];
    if (t < 25.8) return ['looking', () => this.small(up, 0.14, 30), false];
    if (t < 27.8) return ['little', () => this.of(world, PERKIN, 3.3, 26), false];
    return ['thursdays', THURSDAYS, false];
  }

  // ---------------------------------------------------------------- four knocks

  private fought(world: World, up: Upland, t: number): Next {
    if (t < 7.2) return ['hit me', () => this.small(up, 0.13, 27), false];
    if (t < 9.0) return ['was that it', () => this.of(world, HOB, 3.4, 30), false];
    // The sun is where he is going. It always is.
    return ['go', () => ({ from: over(3.4, -0.9, 1.5), to: over(-12, 1.6, 0.4), fov: 38, by: by(0.05, 0, 0.05), slow: 12, on: over(-6, 1, 1), haze: 1.3, cuts: true, then: gapYaw() }), false];
  }

  // ---------------------------------------------------------------- faces

  private near(world: World, key: Parameters<typeof idOf>[0], up: number): Vec3 {
    const s = soulBy(world, idOf(key));
    return s ? v3(s.pos.x, s.pos.y + up, s.pos.z) : over(-6, 0, 1.4);
  }

  /** His, from about as far up it as a hat would be. */
  private his(up: Upland, fov: number, side = -1): Angle {
    const e = hisEyes(1);
    const f = by(-1, 0.42 * side);
    return { from: v3(e.x + f.x * 11.5, e.y - 1.5, e.z + f.z * 11.5), to: () => { const now = hisEyes(up.grutch.k); return v3(now.x, now.y - 0.55, now.z); }, fov, by: v3(-f.x * 0.16, 0.02, -f.z * 0.16), slow: 6, on: e, haze: 0.4 };
  }
  /** And when there isn't so much of it. `k` is how big he is by now. */
  private small(up: Upland, k: number, fov: number): Angle {
    const [f, high] = [by(-1, -0.4), PASS + 1.05 + 5.5 * (k - 0.12)];
    const far = 2.5 + 11 * (k - 0.12);
    const c = gap(SEAT.s - 0.3, SEAT.q);
    return { from: v3(c.x + f.x * far, high, c.z + f.z * far), to: () => { const now = hisEyes(up.grutch.k); return v3(now.x, now.y - 0.08 - 0.5 * up.grutch.k, now.z); }, fov, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 6, on: over(SEAT.s, SEAT.q, 1) };
  }
  private hers(world: World, fov: number): Angle {
    return this.of(world, idOf('ounce'), 3.1, fov, 1.42);
  }
  /** Whoever it is, from whichever side of them there is nobody else on. */
  private of(world: World, id: number, far: number, fov: number, up = 1.46): Angle {
    const who = (): Vec3 => (soulBy(world, id) ?? world.people.find((p) => p.id === id) ?? (world.heroes[0] as Hero)).pos;
    const p = { ...who() };
    const others = [...world.heroes, ...world.people.filter((q) => q.id !== id && q.state !== 'gone'), ...(world.country?.souls ?? []).filter((s) => s.id !== id && s.act !== 'gone')];
    let best = -1;
    const facing = (soulBy(world, id) ?? world.people.find((p) => p.id === id))?.yaw ?? 0;
    let f = forward(facing);
    for (const off of [0.36, -0.36, 0.66, -0.66, 0.96, -0.96]) {
      const d = forward(facing + off);
      // Whoever is nearest to getting their elbow in the picture.
      const clear = Math.min(1.1, ...others.map((o) => {
        const [x, z] = [o.pos.x - p.x, o.pos.z - p.z];
        const along = x * d.x + z * d.z;
        return along < -0.3 || along > far + 0.6 ? 9 : Math.abs(x * d.z - z * d.x);
      }));
      const score = clear + 0.12 * Math.cos(off);
      if (score > best) [best, f] = [score, d];
    }
    return { from: v3(p.x + f.x * far, p.y + up + 0.02, p.z + f.z * far), to: () => { const n = who(); return v3(n.x, n.y + up - 0.04, n.z); }, fov, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 5, on: v3(p.x, p.y + up, p.z), witness: id };
  }
}

/** Two people on a wall, one of them with a pie. */
const THURSDAYS = (): Angle => ({ from: over(-4.0, -1.5, 1.12), to: over(SEAT.s, SEAT.q + 0.3, 0.92), fov: 37, by: by(-0.03, 0.03), slow: 14, on: over(SEAT.s, SEAT.q, 1) });
const FIRST: Angle = { from: at(-63.5, -4.6, 3.1), to: over(-4, 1.2, 1.9), fov: 27, by: by(0.5, 0.06, 0.05), slow: 9, on: over(0, 0, 4), haze: 0.6, then: gapYaw() };
/** What there is to see from where he is sitting. */
const QUEUE = (): Angle => ({ from: over(-3.4, -1.6, 4.6), to: over(-13.4, 0.1, 0.2), fov: 41, by: by(-0.1, 0.02, -0.03), slow: 5, on: over(-11.5, 0, 1.2) });
/** Under his leg: sheep, smoke, five windows. It was there the whole time. */
const UNDER = (): Angle => ({ from: at(-13.5, -2.9, 1.25), to: over(4, -3.7, 2.3), fov: 50, by: by(0.22, -0.02, 0.02), slow: 9, on: over(-2, -3.8, 2), haze: 0.7, cuts: true, then: gapYaw() });
