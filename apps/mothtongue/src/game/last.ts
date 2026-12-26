// How a night ends. The two of them, side on; her face, when she says the only thing she ever says; him,
// when he has heard it; and then from low behind her, the way he goes.

import { MOON, PLACE } from '../sim/bonfire.ts';
import { blocked } from '../sim/glimpse.ts';
import { standing } from '../sim/harm.ts';
import type { Hero, Person, Solid, World } from '../sim/types.ts';
import { clamp, flat, forward, lerp, rightOf, smooth, yawTo, type Vec3 } from '../sim/vec.ts';
import type { Shot } from './show.ts';
import { BLAZE, Lens, between, bulky, burning, front, light, room, walled, type Must, type Take } from './take.ts';

const NOBODY: ReadonlySet<number> = new Set<number>();

/** At the end nothing at all may stand in front of either of them: what can't be moved, and what can. */
function clutter(world: World): { fast: Solid[]; loose: Solid[]; bare: World } {
  const all = world.solids.filter((s) => s.id !== 'bonfire').map(bulky);
  return { fast: all.filter((s) => !light(s)), loose: all.filter(light), bare: { ...world, solids: world.solids.filter((s) => !light(s)) } };
}
const seen = (all: Solid[], a: Vec3, b: Vec3): boolean => !blocked(all, a.x, a.y, a.z, b.x, b.y, b.z, null) && !burning(a, b);
const up = (p: Vec3, y: number): Vec3 => ({ x: p.x, y: p.y + y, z: p.z });

/** Somebody has brought a lamp: beside the camera, on the side the fire is, so that it might as well be the fire. */
function lamp(lens: Lens, p: Vec3, high: number, near: number, wide: number): Vec3 {
  const r = rightOf(lens.yaw);
  const s = lens.across(BLAZE) > lens.across(p) ? 1 : -1;
  return { x: p.x - Math.sin(lens.yaw) * near + r.x * wide * s, y: p.y + high, z: p.z - Math.cos(lens.yaw) * near + r.z * wide * s };
}

/** Where the bonfire comes in a picture of somebody at `deep`: good behind them, bad in front, and worst exactly behind a head. */
function firelight(lens: Lens, deep: number, heads: readonly number[]): number {
  const off = lens.off(BLAZE);
  if (off < 0.5) return 0;
  const [x] = lens.at(BLAZE);
  const wide = 1.3 / (off * lens.tx);
  if (Math.abs(x) - wide > 1) return 0;
  if (off < deep + 1.6) return -0.5;
  return 0.3 - heads.reduce((n, h) => n + 0.4 * Math.max(0, 1 - Math.abs(x - h) / Math.max(0.12, wide)), 0);
}

/** Whereabouts the moon is, for anybody who is looking at it. */
const RISEN = (([f, c, s]) => ({ x: f.x * c * 900, y: s * 900, z: f.z * c * 900 }))([forward(MOON.az), Math.cos(MOON.el), Math.sin(MOON.el)] as const);

/** Him on the ground, and her standing over him; or the two of them on their feet, and nobody else. */
export function pair(world: World, h: Hero, p: Person, aspect: number, from: { x: number; z: number }, both_ = false): Take | null {
  const top = both_ ? 1.98 : 1.5;
  const { fast, loose, bare } = clutter(world);
  const line = yawTo(h.pos, p.pos);
  // He is on his way backwards. Better to look at where he is going than at where he was.
  const back = both_ ? flat(h.pos, p.pos) : Math.max(flat(h.pos, p.pos), 2.6);
  const f = forward(line);
  const him = { x: h.pos.x + f.x * back, y: p.pos.y, z: h.pos.z + f.z * back };
  const must: Must[] = [
    { ...up(h.pos, 0.02), half: 0.45 },
    { ...up(h.pos, 1.98), half: 0.42 },
    { ...up(him, 0.02), half: 0.7 },
    { ...up(him, top), half: 0.5 },
  ];
  const was = Math.sign(Math.sin(yawTo(h.pos, from) - line)) || 1;
  let best: Take | null = null;
  for (const s of [1, -1])
    for (let i = -6; i <= 6; i++)
      for (const tilt of [-0.05, 0, 0.05, 0.11])
        for (const fov of [24, 29, 35, 42]) {
          const turn = i * 0.13;
          const lens = new Lens(line + (s * Math.PI) / 2 + turn, tilt, fov, aspect);
          const hers = lens.along(up(h.pos, 1));
          const his = lens.along(up(him, 0.5));
          lens.fit(must, world.ground, Math.min(hers - 2.7, his - 2.3), 0.84, 0.86, 0.6);
          const { pos } = lens;
          const both = [up(h.pos, 1.5), up(h.pos, 0.35), up(him, both_ ? 1.5 : 0.8), up(him, 0.25)];
          if (!room(bare, pos) || !both.every((q) => seen(fast, pos, q))) continue;
          const off = hers - lens.near;
          const gone = new Set([...between(loose, pos, both), ...front(loose, lens, Math.min(hers, his) - lens.near)].map((q) => q.id));
          if (gone.size > 6) continue;
          const she = lens.at(up(h.pos, 1.2));
          const who = lens.at(up(him, 0.8));
          const tall = 1.75 / (2 * lens.ty * off);
          // Side on, so that both their faces are in it; if anything a little round to hers, which is in a hood.
          const hood = s * Math.sin(turn);
          let score = 1.7 * Math.min(tall, 0.58) + 0.05 * hood - 2.9 * Math.max(0, Math.abs(turn) - 0.1) - 0.8 * Math.max(0, tilt) + firelight(lens, Math.max(hers, his) - lens.near, [she[0], who[0]]);
          // Whichever side they were being looked at from; unless the moon is on the other, and between them.
          score -= Math.sign(Math.sin(yawTo(h.pos, pos) - line)) === was || both_ ? 0 : 0.14;
          if (both_ && lens.off(RISEN) > 0) {
            const [mx, my] = lens.at(RISEN);
            const [l, r] = [Math.min(she[0], who[0]) + 0.16, Math.max(she[0], who[0]) - 0.16];
            if (my < 0.93 && my > 0) score += mx > l && mx < r ? 0.6 : Math.abs(mx) < 1 && Math.min(Math.abs(mx - she[0]), Math.abs(mx - who[0])) > 0.2 ? 0.2 : 0;
          }
          score -= hatted(world, lens, [up(h.pos, 1.65), up(him, both_ ? 1.65 : 1.05)]);
          // The less there is to move the better, and nothing should be growing out of anybody's head.
          score -= 0.05 * gone.size;
          for (const q of [...fast, ...loose]) {
            const at = { x: q.x, y: q.y1 - 0.4, z: q.z };
            const d = lens.off(at);
            if (gone.has(q.id) || d < 0.6 || Math.abs(lens.at(at)[0]) > 1.1) continue;
            if (d < off - 0.6) score -= 0.22;
            else if (d < off + 7 && Math.min(Math.abs(lens.at(at)[0] - she[0]), Math.abs(lens.at(at)[0] - who[0])) < 0.13) score -= 0.12;
          }
          if (best && score <= best.score) continue;
          score -= 1.3 * walled(fast, lens, Math.min(hers, his) - lens.near - 0.4);
          if (best && score <= best.score) continue;
          best = { witness: p.id, out: NOBODY, gone: [...gone], yaw: lens.yaw, pos, look: lens.ahead(off), fov, focus: off, soft: off * 0.3, score, tall, lamp: lamp(lens, h.pos, 1.9, 1.5, 0.9), who, she, why: who };
        }
  return best;
}

/** A little fire a long way off, but straight behind somebody's head, is a hat. */
function hatted(world: World, lens: Lens, heads: readonly Vec3[]): number {
  const { x: bx, z: bz } = PLACE.brazier;
  const at = { x: bx, y: world.ground(bx, bz) + 1.7, z: bz };
  const deep = lens.off(at);
  const [x, y] = lens.at(at);
  let most = 0;
  for (const q of heads) {
    const near = lens.off(q);
    if (deep < near) continue;
    const [hx, hy] = lens.at(q);
    const wide = 0.75 / (deep * lens.tx) + 0.34 / (near * lens.tx);
    const high = 1.1 / (deep * lens.ty) + 0.45 / (near * lens.ty);
    if (Math.abs(y - hy) < high) most = Math.max(most, 1 - Math.abs(x - hx) / wide);
  }
  return 0.55 * most;
}

/** Her, from down where he is. */
export function her(world: World, h: Hero, p: Person, aspect: number): Take | null {
  const { fast, loose, bare } = clutter(world);
  const line = yawTo(p.pos, h.pos);
  const must: Must[] = [
    { ...up(h.pos, 0.72), half: 0.42 },
    { ...up(h.pos, 2.02), half: 0.46 },
  ];
  let best: Take | null = null;
  for (let i = -7; i <= 7; i++)
    for (const tilt of [-0.24, -0.17, -0.1, -0.03])
      for (const fov of [22, 26, 31]) {
        const turn = i * 0.12;
        const lens = new Lens(line + turn, tilt, fov, aspect);
        const hers = lens.along(up(h.pos, 1.4));
        lens.fit(must, world.ground, hers - 2.2, 0.86, 0.9, 0.62);
        const { pos } = lens;
        const face = [up(h.pos, 1.6), up(h.pos, 1.0)];
        if (!room(bare, pos) || !face.every((q) => seen(fast, pos, q))) continue;
        const off = hers - lens.near;
        const she = lens.at(up(h.pos, 1.5));
        const tall = 1.75 / (2 * lens.ty * off);
        // He is down there too, and had better not be in the way.
        const d = clamp(((p.pos.x - pos.x) * (h.pos.x - pos.x) + (p.pos.z - pos.z) * (h.pos.z - pos.z)) / flat(pos, h.pos) ** 2, 0, 1);
        const by = Math.hypot(p.pos.x - lerp(pos.x, h.pos.x, d), p.pos.z - lerp(pos.z, h.pos.z, d));
        let score = 0.5 * Math.min(tall, 1.35) - 0.5 * Math.abs(Math.abs(turn) - 0.36) - 0.9 * Math.max(0, 0.75 - by) - 0.25 * Math.max(0, off - 3.6) + 1.1 * firelight(lens, off, [she[0]]);
        // Nothing growing out of the back of her head while she says it.
        const gone = new Set([...between(loose, pos, face), ...front(loose, lens, off)].map((q) => q.id));
        for (const q of [...fast, ...loose]) {
          const at = { x: q.x, y: q.y1 - 0.2, z: q.z };
          const deep = lens.off(at);
          if (gone.has(q.id) || deep < off || deep > off + 12) continue;
          const on = Math.max(0, 1 - Math.abs(lens.at(at)[0] - she[0]) / (0.3 + (q.r + q.hx) / (deep * lens.tx)));
          if (on > 0.2 && light(q)) gone.add(q.id);
          else score -= 0.5 * on;
        }
        if (gone.size > 6) continue;
        score -= 0.05 * gone.size;
        if (best && score <= best.score) continue;
        score -= 1.3 * walled(fast, lens, off - 0.4);
        if (best && score <= best.score) continue;
        best = { witness: -1, out: NOBODY, gone: [...gone], yaw: lens.yaw, pos, look: lens.ahead(off), fov, focus: off, soft: off * 0.3, score, tall, lamp: lamp(lens, h.pos, 1.75, 1.35, 0.95), who: she, she, why: she };
      }
  return best;
}

/** Where people look when they look at the town. */
const TOWN = { x: -80, z: -103 };
/** How long a lens, and how far back to stand with it. The long ones bring the town nearer without bringing her any nearer. */
const BACK = [[30, 6.8], [30, 6], [34, 6], [34, 5.3], [38, 5.2], [42, 4.6], [46, 4]] as const;

/** There is room for a camera on the other side of the wall as well, if it stands up. */
const outside = (world: World, p: Vec3): boolean => {
  const d = Math.hypot(p.x, p.z);
  return d >= world.radius + 2 && d < world.radius + 6.5 && p.y > world.ground(p.x, p.z) + 1.95;
};

/** Real seconds the last picture takes to rise. */
const RISE = 5.2;
/** How far he gets in so long: he has to get up, and get going. */
const ran = (t: number): number => {
  const s = Math.max(0, t - 0.2);
  return s < 0.8 ? 3 * s + 2.4 * s * s : 3.9 + 6.8 * (s - 0.8);
};
/** Where he will have got to by when, if nothing goes wrong. */
function going(world: World, p: Person): [number, Vec3][] {
  const way = [p.pos, ...world.road];
  const out: [number, Vec3][] = [];
  let i = 0;
  let gone = 0;
  for (const t of [0.4, 1, 1.7, 2.4, 3.2, 4, 4.8, 5.6]) {
    let far = ran(t) - gone;
    for (; i < way.length - 2; i++) {
      const d = flat(way[i] as Vec3, way[i + 1] as Vec3);
      if (d > far) break;
      far -= d;
      gone += d;
    }
    const [a, b] = [way[i] as { x: number; z: number }, way[i + 1] as { x: number; z: number }];
    const k = Math.min(1, far / Math.max(0.1, Math.hypot(b.x - a.x, b.z - a.z)));
    const at = { x: lerp(a.x, b.x, k), z: lerp(a.z, b.z, k) };
    out.push([t, { ...at, y: world.ground(at.x, at.z) + 1.2 }]);
  }
  return out;
}

export interface Leaving {
  take: Take;
  /** And where it has got to by the time he has gone. */
  pos: Vec3;
  look: Vec3;
}

/** Behind her and low, with her to one side of it and the town to the other. */
export function away(world: World, h: Hero, p: Person | null, aspect: number): Leaving | null {
  const { fast, loose, bare } = clutter(world);
  const g = world.ground;
  let best: Leaving | null = null;
  for (const side of [1, -1])
    for (const third of [0.36, 0.46])
      for (let i = 0; i <= 22; i++)
        for (const [fov, far] of BACK) {
          // Every way round her there is, and where the town comes in the picture from there.
          const town = yawTo(h.pos, TOWN);
          const a = town + (i - 11) * 0.1;
          const half = (fov * Math.PI) / 360;
          const yaw = a + side * Math.atan(third * Math.tan(half) * aspect);
          const f = forward(a);
          const end = { x: h.pos.x - f.x * far, y: 0, z: h.pos.z - f.z * far };
          // Low enough that she stands up against the sky, and the town with her.
          end.y = Math.max(h.pos.y + 1.12, g(end.x, end.z) + 0.8);
          const beyond = Math.hypot(end.x, end.z) > world.radius - 0.7;
          if (beyond) end.y = Math.max(end.y, g(end.x, end.z) + 1.98);
          if (!room(bare, end) && !outside(world, end)) continue;
          // As much of that as there is room for to begin with, and low down; but not so near that she doesn't fit.
          let start: Vec3 | null = null;
          for (const k of [0, 0.35]) {
            const near = lerp(1.2 / Math.tan(half), far, k);
            const q = { x: h.pos.x - f.x * near, y: 0, z: h.pos.z - f.z * near };
            q.y = Math.max(h.pos.y + 0.72, g(q.x, q.z) + 0.55);
            if (Math.hypot(q.x, q.z) > world.radius - 0.7) q.y = Math.max(q.y, g(q.x, q.z) + 1.96);
            if ((room(bare, q) || outside(world, q)) && seen(fast, q, up(h.pos, 1.2)) && seen(fast, q, up(h.pos, 0.3))) {
              start = q;
              break;
            }
          }
          const whole = [up(h.pos, 1.4), up(h.pos, 0.35)];
          if (!whole.every((q) => seen(fast, end, q))) continue;
          const low = start ?? end;
          const lift = (from: Vec3): number => {
            // Her feet are just inside the bottom of it.
            const d = flat(from, h.pos);
            return Math.atan2(from.y - h.pos.y + 0.06, d) - half * 0.88;
          };
          const lens = new Lens(yaw, lift(end), fov, aspect);
          lens.put(end);
          const [tx, ty] = lens.at({ x: TOWN.x, y: 9, z: TOWN.z });
          const she = lens.at(up(h.pos, 1.2));
          let score = -1.1 * Math.abs(tx + side * 0.3) - 0.012 * (fov - 30) - (start ? 0 : 0.3) - (beyond ? 0.35 : 0) - 1.6 * Math.max(0, ty - 0.55);
          if (Math.abs(tx) > 0.8) score -= 1;
          // The fire is behind the camera, or well off to one side: not between her and where he is going.
          const off = lens.off(BLAZE);
          if (off > 0.5) {
            const [x] = lens.at(BLAZE);
            const wide = 1.3 / (off * lens.tx);
            if (Math.abs(x) - wide < 1) score -= 0.25 + 1.8 * Math.max(0, 1 - Math.abs(x - tx) / (wide + 0.45)) + 0.5 * Math.max(0, 1 - Math.abs(x - she[0]) / (wide + 0.2)) + (off < 5 ? 0.6 : 0);
          }
          // He is not going to run through the lens.
          if (p) {
            const [dx, dz] = [world.gate.x - p.pos.x, world.gate.z - p.pos.z];
            const t = clamp(((low.x - p.pos.x) * dx + (low.z - p.pos.z) * dz) / (dx * dx + dz * dz), 0, 1);
            score -= 0.8 * Math.max(0, 1.3 - Math.hypot(p.pos.x + dx * t - low.x, p.pos.z + dz * t - low.z));
          }
          const first = new Lens(yaw, lift(low), fov, aspect);
          first.put(low);
          const near = flat(low, h.pos);
          if (p) {
            // Nor to stand up in front of her.
            const at = up(p.pos, 1.2);
            const d = first.off(at);
            if (d > 0.3 && d < near + 0.5) {
              const [x] = first.at(at);
              const wide = 0.5 / (d * first.tx);
              score -= 0.9 * clamp((1.05 + wide - Math.abs(x)) / 0.8, 0, 1);
            }
          }
          const gone = new Set([...between(loose, end, whole), ...between(loose, low, whole), ...front(loose, lens, far + 0.4), ...front(loose, first, near + 0.4)].map((q) => q.id));
          // A scarecrow at her shoulder is the first thing anybody would look at.
          for (const q of loose) if (gone.size < 6 && q.y1 - q.y0 > 1.6 && flat(q, h.pos) < 4) gone.add(q.id);
          if (gone.size > 6) continue;
          score -= 0.05 * gone.size;
          for (const q of [...fast, ...loose]) {
            const at = { x: q.x, y: q.y1 - 0.3, z: q.z };
            const d = lens.off(at);
            if (gone.has(q.id) || d < 0.4 || d > 30) continue;
            const x = lens.at(at)[0];
            // Near ones are a nuisance anywhere. Far ones only if they stand in front of the town.
            if (Math.abs(x) < 1.1) score -= d < far + 2.5 ? 0.24 : 0.7 * Math.max(0, 1 - Math.abs(x - tx) / (0.22 + (q.r + q.hx) / (d * lens.tx)));
          }
          if (best && score <= best.take.score) continue;
          score -= 0.8 * walled(fast, first, near - 0.4) + 0.8 * walled(fast, lens, far - 0.4);
          // And there he goes: it is no use looking the way he went if there is a house in front of it.
          if (p) {
            const still = [...fast, ...loose.filter((s) => !gone.has(s.id))];
            for (const [t, at] of going(world, p)) {
              if (best && score <= best.take.score) break;
              const k = smooth(t / RISE);
              const from = { x: lerp(low.x, end.x, k), y: lerp(low.y, end.y, k), z: lerp(low.z, end.z, k) };
              const then = new Lens(yaw, lerp(first.tilt, lens.tilt, k), fov, aspect);
              then.put(from);
              // Nor if she is.
              const hers = up(h.pos, 1.2);
              const [x] = then.at(at);
              const hid = then.off(at) > then.off(hers) && Math.abs(x - then.at(hers)[0]) < 0.45 / (then.off(hers) * then.tx);
              if (Math.abs(x) > 0.94 || !seen(still, from, at)) score -= 0.17;
              else if (hid) score -= 0.25;
            }
          }
          if (best && score <= best.take.score) continue;
          best = {
            take: { witness: -1, out: NOBODY, gone: [...gone], yaw, pos: low, look: first.ahead(near), fov, focus: near, soft: near * 0.5, score, tall: 1.75 / (2 * first.ty * near), lamp: lamp(first, h.pos, 2.2, -0.5, 1.5), who: [tx, 0], she, why: [tx, 0] },
            pos: end,
            look: lens.ahead(far),
          };
        }
  return best;
}

/** Whether they are both still in it. */
function holds(t: Take, h: Hero, p: Person, aspect: number): boolean {
  const lens = new Lens(t.yaw, Math.atan2(t.pos.y - t.look.y, flat(t.pos, t.look)), t.fov, aspect);
  lens.put(t.pos);
  return [up(h.pos, 1.2), up(p.pos, 0.8)].every((q) => Math.abs(lens.at(q)[0]) < 0.8);
}

type Part = 'none' | 'alone' | 'fallen' | 'pair' | 'her' | 'him' | 'away' | 'theirs';

/** Real seconds from the last blow to the first picture: he has to have landed. */
const LANDS = 0.95;
/** How long the two of them stand and look at one another. */
const LOOKS = 2.3;
/** How long he has to answer her in. */
const ANSWER = 0.72;

/** Which of them is up, and for how long. The player can have the camera back at any time by reaching for it. */
export class Last {
  take: Take | null = null;
  private part: Part = 'none';
  private t = 0;
  private two: Take | null = null;
  private out: Leaving | null = null;
  private still = 0;
  private reached = 0;
  /** How far apart they were when it was arranged. */
  private apart = 0;
  /** There has been a picture of the two of them, and it is over. */
  private looked = false;

  /** Whose words are the only ones worth reading, while there are only two of them in it. */
  get alone(): number | null {
    return this.part === 'alone' ? (this.take?.witness ?? null) : null;
  }

  /** Which way she ought to be looking when whoever is playing gets the camera back. */
  facing: number | null = null;

  again(): void {
    this.part = 'none';
    this.take = this.two = this.out = null;
    this.t = this.still = this.reached = 0;
    this.looked = false;
    this.facing = null;
  }

  private to(part: Part, take: Take | null): void {
    this.part = part;
    this.take = take;
    this.t = this.reached = 0;
  }

  /** `keen`: whoever is playing is moving, or looking about them. `aspect` is of the picture. */
  update(world: World, h: Hero, dt: number, keen: boolean, aspect: number, from: Vec3): void {
    this.t += dt;
    this.still = keen ? 0 : this.still + dt;
    this.reached = keen ? this.reached + dt : 0;
    this.facing = this.take?.yaw ?? null;
    if (world.phase === 'last') {
      // Everybody else has gone home, and they have both only just noticed.
      const him = standing(world)[0];
      if (this.part === 'alone') {
        if (him) this.facing = yawTo(h.pos, him.pos);
        if (!him || him.state !== 'watch' || this.t > LOOKS || (this.t > 0.8 && this.reached > 0.12)) this.to('none', null);
      } else if (him && !this.looked && world.faced >= 0) {
        this.looked = true;
        const d = flat(h.pos, him.pos);
        const free = h.state === 'move' || h.state === 'strike';
        if (world.heroes.length === 1 && d > 1.9 && d < 14 && free && h.grounded && Math.abs(h.pos.y - him.pos.y) < 1.3) {
          const two = pair(world, h, him, aspect, from, true);
          // The rest of them are still climbing over the wall. Nobody is looking at them.
          if (two) this.to('alone', { ...two, out: new Set(world.people.filter((q) => q !== him).map((q) => q.id)) });
        }
      }
      return;
    }
    if (this.part === 'alone') this.to('none', null);
    const p = world.people.find((q) => q.state === 'beaten' || q.state === 'cold' || q.state === 'released') ?? null;
    if (world.phase === 'word' && p) {
      if (this.part === 'none') this.to('fallen', null);
      else if (this.part === 'fallen' && this.t > LANDS) {
        this.two = pair(world, h, p, aspect, from);
        this.to(this.two ? 'pair' : 'theirs', this.two);
      } else if (this.part === 'pair' && this.t > 0.7 && this.reached > 0.12) this.to('theirs', null);
      else if (this.part === 'pair' && this.t > 0.25 && Math.abs(flat(h.pos, p.pos) - this.apart) > 0.9) {
        // He has been knocked half out of it. That is as good a time to cut as any.
        this.two = pair(world, h, p, aspect, from) ?? this.two;
        this.to('pair', this.two);
      }
      if (this.part === 'pair' && this.t === 0) this.apart = Math.max(flat(h.pos, p.pos), 2.6);
      if (h.state === 'speak' && this.part !== 'her') {
        const t = her(world, h, p, aspect);
        if (t) this.to('her', t);
      }
      return;
    }
    if (world.country?.open) {
      // Out at the gate. From here it is her own two feet, and whoever is playing sees where she puts them.
      if (this.take) this.to('theirs', null);
      return;
    }
    if ((world.phase !== 'after' && world.phase !== 'over') || world.ending === 'dead') return;
    if (this.part === 'her') {
      // She can't have moved since, but he may have slid a good way. If it isn't the same picture any more, there is another.
      if (p && !(this.two && holds(this.two, h, p, aspect))) this.two = pair(world, h, p, aspect, from);
      if (this.two) this.to('him', this.two);
      else this.leave(world, h, p, aspect);
    } else if (this.part === 'him') {
      if (this.t > ANSWER) this.leave(world, h, p, aspect);
    } else if (this.part === 'pair' || this.part === 'fallen') {
      // Nobody is going to tell anybody anything. It takes a moment to notice.
      if (world.phaseT > 1.7) this.leave(world, h, p, aspect);
    } else if (this.part === 'theirs') {
      if (!this.out && this.still > 0.8 && world.phase === 'after' && world.phaseT < 5) this.leave(world, h, p, aspect);
    } else if (this.part === 'away' && world.phase === 'after' && this.t > 1 && this.reached > 0.12) this.to('theirs', null);
  }

  private leave(world: World, h: Hero, p: Person | null, aspect: number): void {
    this.out = away(world, h, p, aspect);
    this.to(this.out ? 'away' : 'theirs', this.out?.take ?? null);
    if (!this.out) this.out = null;
  }

  shot(): Shot | null {
    const { take, out, part, t } = this;
    if (!take) return null;
    if (part === 'away' && out) {
      const k = smooth(t / RISE);
      const mix = (a: Vec3, b: Vec3): Vec3 => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k) });
      const pos = mix(take.pos, out.pos);
      const she = flat(pos, out.look) * 0.9;
      return { pos, look: mix(take.look, out.look), fov: take.fov, focus: lerp(take.focus, 22, smooth((t - 0.4) / 2.2)), deep: 1 + 4.4 * smooth((t - 0.2) / 2), soft: she * 0.8 };
    }
    const k = 0.07 * smooth(t / 5);
    const { pos, look } = take;
    return { pos: { x: lerp(pos.x, look.x, k), y: lerp(pos.y, look.y, k), z: lerp(pos.z, look.z, k) }, look, fov: take.fov, focus: take.focus * (1 - k), soft: take.soft * (1 - k) };
  }
}
