// Up the lane, the last time. Most of it is hers, and she can take as long about it as she likes. What somebody has
// arranged is where a thing goes when she lets go of it, who it is that asks her, and what comes up when it is said.

import { STOOL } from '../sculpt/bench.ts';
import * as THREE from 'three';
import { BELL, GATE, HOUSES, TOP, hillY, solidsOfHill } from '../sim/hill.ts';
import { FROM_THE_GRASS, HUMMING, HUNG, IN_THE_GRASS, STONE, about, down, type Risen, type Village } from '../sim/linen.ts';
import type { Reckoning } from '../sim/reckon.ts';
import { idOf } from '../sim/souls.ts';
import type { Hero, World } from '../sim/types.ts';
import { clamp, lerp, smooth, v3, type Vec3 } from '../sim/vec.ts';
import { GOLDEN } from '../render/heardof.ts';
import { lightOf } from '../render/whitehill.ts';
import type { ClayRoom } from './clay.ts';
import { Director, mid, type Angle, type Next } from './director.ts';

/** Somewhere on the hill, and so far up off it. */
const on = (p: { x: number; z: number }, up: number): Vec3 => v3(p.x, hillY(p.x, p.z) + up, p.z);
/** Somewhere by the wheel, with whoever is asking behind it and her in front. */
const by = (x: number, up: number, z: number): Vec3 => {
  const [s, c] = [Math.sin(STONE.yaw), Math.cos(STONE.yaw)];
  return v3(STONE.x + c * x + s * z, hillY(STONE.x, STONE.z) + up, STONE.z - s * x + c * z);
};
/** Whatever there is on that hill that is tall enough to be stood behind; and how much of it there is, with leaves on. */
const TALL = [
  ...solidsOfHill().filter((s) => s.y1 - hillY(s.x, s.z) > 1.05).map((s) => ({ id: s.id, x: s.x, z: s.z, r: s.id.startsWith('apple') ? 1.5 : s.id.startsWith('leg') ? 0.5 : s.r > 0 ? s.r + 0.1 : Math.hypot(s.hx, s.hz) * 0.8 })),
  { id: 'bell', x: BELL.x, z: BELL.z, r: 0.8 }, { id: 'wheel', x: STONE.x, z: STONE.z, r: 1.5 },
];
const toward = (a: { x: number; z: number }, b: { x: number; z: number }): { x: number; z: number } => {
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
};
/** How long it takes to get there, and for anybody over there to have something to say about it. */
const AWAY = 7.4;
/** And how long it is before there is nothing left of it but the ringing. */
const BACK = 12;
/** Round the front of it, over the green, and out by the gate. */
const OUT = new THREE.CatmullRomCurve3([[about(3.3, 0.55), 1.42], [{ x: -13.4, z: 0.75 }, 1.9], [{ x: -16.9, z: 3.95 }, 1.72], [{ x: -20.2, z: 7.1 }, 1.45], [FROM_THE_GRASS, FROM_THE_GRASS.up]]
  .map(([p, up]) => { const q = on(p as { x: number; z: number }, up as number); return new THREE.Vector3(q.x, q.y, q.z); }), false, 'centripetal');
/** Who is small, and has to be looked for lower down. */
const LITTLE: ReadonlySet<number> = new Set(['nettle', 'tib', 'enid', 'clout', 'peg'].map((k) => idOf(k as 'enid')));

export class UpTheLane extends Director {
  /** The wheel, once there is one: when she has her hands on it, it is what she can see that counts. */
  clay: ClayRoom | null = null;
  private gave = 0;
  /** Which of the frames it was, and when. */
  private last: { at: number; t: number } | null = null;

  override again(): void {
    super.again();
    this.gave = -1;
    this.last = null;
  }
  protected on(world: World): boolean {
    return world.cost?.scene === 'linen' && !!world.cost.hands;
  }

  protected choose(world: World, h: Hero): Next {
    const c = world.cost as Reckoning;
    const v = c.hands as Village;
    switch (c.part) {
      case 'lane':
        return this.lane(world, c, h);
      case 'asked':
        return this.asked(world, c, v, h);
      case 'rises':
        return this.rises(world, c, v);
      default:
        return this.bell(world, c, v, h);
    }
  }

  // ---------------------------------------------------------------- with all of it hung up

  private lane(world: World, c: Reckoning, h: Hero): Next {
    const n = c.kept.given.length;
    if (this.gave < 0) this.gave = n;
    if (n > this.gave) {
      this.gave = n;
      const part = c.kept.given[n - 1]?.part;
      this.last = { at: c.kept.pieces.findIndex((p) => p.said.part === part), t: c.t };
    }
    const l = this.last;
    if (l && c.t - l.t < AWAY) {
      const t = c.t - l.t;
      return [`away ${n}`, () => this.away(l.at, n - 1, h), t < AWAY - 2];
    }
    if (c.t < 5) return ['it is all white', () => ({ from: on(down(39.5, -1.7), 1.25), to: on(STONE, 1.6), fov: 38, by: v3(0.05, 0.1, 0), slow: 6, on: h.pos, light: 1.1, crowd: true }), c.t < 3.2];
    void world;
    return null;
  }
  /** From where it was, over the water, to wherever it is that wants it. */
  private away(i: number, n: number, h: Hero): Angle {
    const at = HUNG[i % HUNG.length] as (typeof HUNG)[number];
    const q = lightOf(n, new THREE.Vector3());
    const to = v3(q.x, q.y, q.z);
    const d = toward(at, to);
    const r = { x: -d.z, z: d.x };
    // From uphill of it, and over towards the middle of the lane, so that it goes away from anybody who is looking.
    const m = Math.sign((STONE.x - at.x) * r.x + (STONE.z - at.z) * r.z + (h.pos.x - at.x) * r.x + (h.pos.z - at.z) * r.z) || 1;
    const from = v3(at.x - d.x * 4.7 + r.x * m * 2.35, 0, at.z - d.z * 4.7 + r.z * m * 2.35);
    from.y = Math.max(hillY(from.x, from.z) + 1.55, hillY(at.x, at.z) + 2.15);
    return { from, to: v3(lerp(from.x, to.x, 0.7) + r.x * m * -2.5, to.y + 3.4, lerp(from.z, to.z, 0.7) + r.z * m * -2.5), fov: 47, by: v3(d.x * 0.08, 0.05, d.z * 0.08), slow: 8, on: h.pos, crowd: true, light: 1.1 };
  }

  // ---------------------------------------------------------------- and who it is that asks

  private asked(world: World, c: Reckoning, v: Village, h: Hero): Next {
    const { clay } = this;
    if (c.gone && clay) {
      const { seen } = clay;
      return ['the clay', () => ({ from: () => clay.seen.from, to: () => clay.seen.to, on: () => clay.seen.to, fov: () => clay.seen.fov, crowd: true, light: 1.05 }), seen !== null];
    }
    const who = idOf(v.best[v.asking] ?? 'pell');
    const low = LITTLE.has(who) ? 0.13 : 0;
    const face = by(STOOL.x, 1.13 - low, STOOL.z);
    if (c.t < 2.25) return ['a wheel', () => ({ from: by(-2.7, 1.42, 2.5), to: by(0.25, 1.02, -0.1), fov: 41, by: v3(0, 0.02, 0), slow: 6, on: by(0, 0.9, 0), crowd: true, light: 1.1 }), true];
    if (c.t < 4.35) return ['where are you from', () => ({ from: by(-0.42, 1.36 - low, 0.98), to: face, fov: 37, by: v3(0, -0.02, 0), slow: 5, on: face, crowd: true, light: 1.1 }), true];
    if (c.t < 7.1) return ['she has a go', () => ({ from: by(-0.5, 1.28, -0.42), to: by(0, 1.5, 1.35), fov: 36, by: v3(0, 0.02, 0), slow: 5, on: v3(h.pos.x, h.pos.y + 1.5, h.pos.z), crowd: true, light: 1.15 }), true];
    void world;
    return ['put it', () => ({ from: by(-0.98, 1.46, 1.02), to: by(0.62, 1.09, -0.86), fov: 44, by: v3(0.02, 0, 0), slow: 6, on: face, crowd: true, light: 1.1 }), true];
  }

  // ---------------------------------------------------------------- somewhere

  private rises(world: World, c: Reckoning, v: Village): Next {
    const now = v.houses.filter((q) => q.at !== null && c.t >= q.at - 0.35).at(-1);
    const over = c.used.over ?? 1e9;
    if (c.t > over + 0.2) return ['all of it', () => ({ from: on(down(13.5, 2.6), 2.7), to: v3(-6, TOP + 1.7, 1.4), fov: 48, by: v3(0.1, 0.05, 0), slow: 9, on: on(GATE, 2), crowd: true }), true];
    if (now) return [`up ${now.id}`, () => this.house(now, [...world.heroes, ...(c.it && world.rival ? [world.rival] : [])].map((h) => ({ id: 'her', x: h.pos.x, z: h.pos.z, r: 0.45 }))), false];
    return ['how you say it', () => ({ from: by(0.16, 1.06, 0.92), to: by(0.02, 0.86, 0), fov: 39, by: v3(0, 0.01, 0), slow: 6, on: by(0, 0.84, 0.2), crowd: true, light: 1.05 }), true];
  }
  /** Its front, from somewhere this side of it, with room enough round it for whatever they have said. */
  private house({ id, how }: Risen, there: typeof TALL): Angle {
    const p = HOUSES[id];
    const told = how === 'told';
    const [round, tall] = told ? GOLDEN[id] : [Math.max(p.hx, p.hz) + 1, p.high + 1.2];
    const s = toward(p, STONE);
    const d = { x: Math.sin(p.yaw) * 0.85 + s.x * 0.5, z: Math.cos(p.yaw) * 0.85 + s.z * 0.5 };
    const fov = told ? 50 : 44;
    const far = Math.max(tall * 0.62, round * 0.8) / Math.tan((fov * Math.PI) / 360) + round * 0.75;
    // From in front of it if there is nothing in the way there; or else from as little to one side as there has to be.
    const front = Math.atan2(d.x, d.z);
    let best = { cost: 1e9, a: front };
    for (let i = 0; i < 23; i++) {
      const by = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.11;
      const [s, c] = [Math.sin(front + by), Math.cos(front + by)];
      const at = { x: p.x + s * far, z: p.z + c * far };
      let cost = Math.abs(by);
      for (const t of TALL) {
        if (t.id === id) continue;
        const deep = far - ((t.x - p.x) * s + (t.z - p.z) * c);
        const side = Math.abs((t.x - p.x) * c - (t.z - p.z) * s);
        // It would only be sky behind the house, but it would be all there was of it from inside a tree.
        if (Math.hypot(t.x - at.x, t.z - at.z) < t.r + 0.7) cost += 9;
        else if (deep > 0 && deep < far - 1 && side - t.r < deep * 0.62) cost += (1.5 + t.r) * (1.2 - Math.max(0, side - t.r) / (deep * 0.62)) * (0.5 + 2 / deep);
      }
      // And she isn't to have her back to it, right up against the lens. Anybody else can be asked to step out of it.
      for (const t of there) {
        const off = Math.hypot(t.x - at.x, t.z - at.z);
        const deep = far - ((t.x - p.x) * s + (t.z - p.z) * c);
        const side = Math.abs((t.x - p.x) * c - (t.z - p.z) * s);
        if (off < 1.5) cost += 7;
        else if (deep > 0 && deep < 6 && side < 0.45 + deep * 0.6) cost += 5 / deep;
      }
      if (cost < best.cost) best = { cost, a: front + by };
    }
    const [s1, c1] = [Math.sin(best.a), Math.cos(best.a)];
    const from = v3(p.x + s1 * far, 0, p.z + c1 * far);
    from.y = hillY(from.x, from.z) + 1.7;
    return { from, to: on(p, tall * 0.44), fov, by: v3(-s1 * 0.16, 0.06, -c1 * 0.16), slow: 7, on: on(p, 1.6), haze: 0.7, clear: 3.4 };
  }

  // ---------------------------------------------------------------- and the last of it

  private bell(world: World, c: Reckoning, v: Village, h: Hero): Next {
    if (v.rang !== null) return ['a long way back', () => this.back(world, v.rang ?? 0), true];
    if (v.comes) return ['where it goes', () => ({ from: on(about(2.3, -2.05), 1.3), to: on(about(0.55, 0.42), 1.72), fov: 50, by: v3(0, 0.02, 0), slow: 9, on: on(BELL, 1.7), crowd: true, clear: 1.3 }), true];
    const since = c.t - (c.used.stops ?? 1e9);
    if (since > 0.45 && since < (v.marl === 'told' ? 6.4 : 5.2)) {
      const s = world.first?.souls.find((q) => q.key === 'marl');
      if (s && v.marl === 'told') {
        // Over her shoulder; and it is a lovely face.
        const d = toward(s.pos, h.pos);
        return ['oh, my darling', () => ({ from: on({ x: s.pos.x + d.x * 2.15 - d.z * 0.85, z: s.pos.z + d.z * 2.15 + d.x * 0.85 }, 1.5), to: on(s.pos, 1.42), fov: 40, by: v3(-d.x * 0.05, 0, -d.z * 0.05), slow: 7, on: on(s.pos, 1.45), crowd: true, clear: 0.9 }), since < 2.4];
      }
      // Nobody that is stood where she is can see it, but there is a face to that one as well.
      if (s) return ['straight to the green', () => ({ from: on(about(0.62, 0.62), 1.42), to: on(mid(on(s.pos, 0), on(h.pos, 0), 0.12), 1.5), fov: 37, by: v3(0.02, 0, 0.03), slow: 7, on: on(s.pos, 1.5), crowd: true, clear: 0.9 }), since < 2.4];
    }
    if (c.t < 4.4) return ['somebody humming', () => ({ from: on({ x: HUMMING.x + 1.22, z: HUMMING.z + 2.1 }, 1.5), to: on(mid(on(HUMMING, 0), on(BELL, 0), 0.42), 1.5), fov: 42, by: v3(-0.03, 0, -0.06), slow: 7, on: on(HUMMING, 1.4), crowd: true, clear: 1.7 }), c.t < 2.6];
    return null;
  }
  /** Out through the gate, the way she came in, and as far as whatever is lying about in the grass. */
  private back(world: World, rang: number): Angle {
    const g = IN_THE_GRASS;
    const [la, lz] = [on(BELL, 1.7), v3(-14.6, TOP + 1.25, 3.5)];
    // It is slow to start, because she has only just let go of it; and then it is in no hurry to stop.
    const k = (): number => smooth(clamp((world.t - rang - 1.3) / BACK, 0, 1) ** 0.92);
    const at_ = new THREE.Vector3();
    const from = (): Vec3 => {
      OUT.getPointAt(k(), at_);
      return v3(at_.x, at_.y, at_.z);
    };
    return { from, to: () => mid(la, lz, smooth((k() - 0.3) / 0.7)), fov: 45, on: () => mid(la, on(g, 0.4), smooth((k() - 0.62) / 0.36)), crowd: true };
  }
}
