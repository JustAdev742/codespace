// The shot. When somebody is about to say it, one picture has to hold three things at once: whoever is
// looking, her, and what is behind her. This tries every place it could be taken from and keeps the best.

import { blocked } from '../sim/glimpse.ts';
import { eyeOf } from '../sim/knots.ts';
import { over } from '../sim/solids.ts';
import type { CryId, Hero, Person, Prop, World } from '../sim/types.ts';
import { forward, lerp, rightOf, smooth, yawTo, type Vec3 } from '../sim/vec.ts';
import { looms } from './loom.ts';

export interface Take {
  /** Whose eyes it is about, and who has been asked to step out of the picture. */
  witness: number;
  out: ReadonlySet<number>;
  /** Which way it looks. */
  yaw: number;
  pos: Vec3;
  look: Vec3;
  fov: number;
  /** How far off she is, and how near the nearest thing worth seeing. */
  focus: number;
  soft: number;
  score: number;
  /** How tall she is in it, as a share of the picture. */
  tall: number;
  /** Where each of them comes in the picture: −1 to 1 across and up. */
  who: readonly [number, number];
  she: readonly [number, number];
  why: readonly [number, number];
}

/** How far out from the middle of her each thing reaches, and how high, once it is sewn on. */
const GROWN: Record<CryId, readonly [number, number]> = {
  fire: [0.95, 2.5],
  wings: [1.9, 2.75],
  horns: [1.0, 3.0],
  giant: [0.7, 1.9],
  arms: [1.4, 2.6],
  crows: [1.3, 3.0],
};
/** How high the giant is when it is first said. */
const LOOMING = 7.4;

interface Must {
  x: number;
  y: number;
  z: number;
  /** Half its width, however it is turned. */
  half: number;
}

const TURNS = Array.from({ length: 31 }, (_, i) => (i - 15) * 0.115);
const TILTS = [-0.16, -0.08, 0, 0.08, 0.17, 0.28] as const;
/** The long ones bring somebody far away and somebody near closer together. */
const LENSES = [24, 29, 35, 42, 49, 56] as const;

/** The part of the thing behind her that has to be in the picture for the picture to explain itself. */
function cause(p: Prop, h: Hero, view: number): Must[] {
  if (p.shape === 'sky') return [];
  if (p.shape === 'shade') {
    const at = looms(h.pos, p, view, LOOMING / 1.76);
    return [
      { x: p.x, y: p.y + 0.3, z: p.z, half: 0.2 },
      { ...at, y: h.pos.y + LOOMING, half: 1 },
      { ...at, y: h.pos.y + 0.4, half: 1.3 },
    ];
  }
  const half = p.half * 0.75;
  return [
    { x: p.x, y: p.y + p.y0 + (p.y1 - p.y0) * 0.12, z: p.z, half },
    { x: p.x, y: p.y + p.y1 - (p.y1 - p.y0) * 0.08, z: p.z, half },
  ];
}

/** Whether the bonfire is in the way: it is no wall, but nobody can see through it. */
function burning(a: Vec3, b: Vec3): boolean {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = Math.max(0, Math.min(1, -(a.x * dx + a.z * dz) / (dx * dx + dz * dz)));
  return Math.hypot(a.x + dx * t, a.z + dz * t) < 1.35 && lerp(a.y, b.y, t) < 3.4;
}

/** Somewhere a camera could stand. */
function room(world: World, p: Vec3): boolean {
  const d = Math.hypot(p.x, p.z);
  // Over the wall, if it stands up straight, but not inside it.
  if (d > world.radius - 0.7 && (d > world.radius + 2 || p.y < world.ground(p.x, p.z) + 1.95)) return false;
  if (d < 2.1 && p.y < 3.6) return false;
  for (const s of world.solids) if (!s.low && p.y < s.y1 + 0.35 && p.y > s.y0 - 0.35 && over(s, p.x, p.z, 0.45)) return false;
  return true;
}

/**
 * The best place to see `w` seeing her as `cry`, or null if there isn't one worth cutting to. `from` is where
 * the camera is now: it would rather stay on that side of the two of them, so that left is still left.
 */
export function compose(world: World, h: Hero, w: Person, cry: CryId, prop: Prop, aspect: number, from: { x: number; z: number }): Take | null {
  const line = yawTo(w.pos, h.pos);
  const eye = eyeOf(w);
  const [wide, high] = GROWN[cry];
  const she: Must[] = [
    { x: h.pos.x, y: h.pos.y + 0.12, z: h.pos.z, half: 0.45 },
    { x: h.pos.x, y: h.pos.y + high, z: h.pos.z, half: wide },
  ];
  // His head and shoulders, and room over them for what he is about to say.
  const he: Must[] = [
    { x: eye.x, y: eye.y - 0.42, z: eye.z, half: 0.42 },
    { x: eye.x, y: eye.y + 0.66, z: eye.z, half: 0.42 },
  ];
  const side = Math.sign(Math.sin(yawTo(w.pos, from) - line)) || 1;
  const others = world.people.filter((q) => q.id !== w.id && q.state !== 'gone');
  let best: Take | null = null;

  for (const turn of TURNS) {
    const yaw = line + turn;
    const behind = cause(prop, h, yaw);
    const all = [...she, ...he, ...behind];
    const middle: Vec3 = prop.shape === 'standing' ? { x: prop.x, y: prop.y + (prop.y0 + prop.y1) / 2, z: prop.z } : prop.shape === 'shade' ? { x: behind[1]?.x ?? 0, y: h.pos.y + LOOMING * 0.6, z: behind[1]?.z ?? 0 } : h.pos;
    for (const tilt of TILTS) {
      const f2 = forward(yaw);
      const r = rightOf(yaw);
      const [ct, st] = [Math.cos(tilt), Math.sin(tilt)];
      const f = { x: f2.x * ct, y: -st, z: f2.z * ct };
      const u = { x: f2.x * st, y: ct, z: f2.z * st };
      const across = (p: Vec3): number => p.x * r.x + p.z * r.z;
      const upward = (p: Vec3): number => p.x * u.x + p.y * u.y + p.z * u.z;
      const along = (p: Vec3): number => p.x * f.x + p.y * f.y + p.z * f.z;
      for (const fov of LENSES) {
        const ty = Math.tan((fov * Math.PI) / 360);
        const tx = ty * aspect;
        const moon: [number, number] = [0, 0];
        if (prop.shape === 'sky') {
          // It is where it is. Either we are facing it or we aren't.
          const m = forward(prop.az);
          const s = { x: m.x * Math.cos(prop.el), y: Math.sin(prop.el), z: m.z * Math.cos(prop.el) };
          const deep = along(s);
          if (deep < 0.2) continue;
          moon[0] = across(s) / (deep * tx);
          moon[1] = upward(s) / (deep * ty);
          if (Math.abs(moon[0]) > 0.84 || Math.abs(moon[1]) > 0.84) continue;
        }
        // As close as it can get with all of them still inside the edges.
        let [l, rr, lo, hi] = [-Infinity, Infinity, -Infinity, Infinity];
        const [ix, iy] = [tx * 0.9, ty * 0.88];
        for (const p of all) {
          const [a, b, c] = [across(p), upward(p), along(p)];
          l = Math.max(l, a + p.half - ix * c);
          rr = Math.min(rr, a - p.half + ix * c);
          lo = Math.max(lo, b - iy * c);
          hi = Math.min(hi, b + iy * c);
        }
        const hers = along({ x: h.pos.x, y: h.pos.y + 1.1, z: h.pos.z });
        const his = along(eye);
        let near = Math.min((rr - l) / (2 * ix), (hi - lo) / (2 * iy), hers - 2.6, his - 1.25);
        const cr = (l + rr) / 2;
        let cu = (lo + hi) / 2;
        const put = (): Vec3 => ({ x: r.x * cr + u.x * cu + f.x * near, y: u.y * cu + f.y * near, z: r.z * cr + u.z * cu + f.z * near });
        let pos = put();
        // Not underground. Up a little, and back until everything fits again.
        for (let i = 0; i < 3; i++) {
          const need = world.ground(pos.x, pos.z) + 0.5 - pos.y;
          if (need <= 0) break;
          cu += need / ct;
          near = Math.min(near, (hi - cu) / iy, (cu - lo) / iy);
          pos = put();
        }
        const off = hers - near;
        if (off > 27 || !room(world, pos)) continue;
        const at = (p: Vec3): [number, number] => {
          const d = Math.max(0.1, along(p) - near);
          return [(across(p) - cr) / (d * tx), (upward(p) - cu) / (d * ty)];
        };
        const [wx, wy] = at(eye);
        const chest = { x: h.pos.x, y: h.pos.y + 1.2, z: h.pos.z };
        const [hx, hy] = at(chest);
        const [px, py] = prop.shape === 'sky' ? moon : at(middle);
        const tall = 1.75 / (2 * ty * off);
        const front = Math.cos(turn);
        const { solids } = world;
        if (blocked(solids, pos.x, pos.y, pos.z, chest.x, chest.y, chest.z, null) || blocked(solids, pos.x, pos.y, pos.z, eye.x, eye.y, eye.z, null)) continue;
        if (prop.shape !== 'sky' && blocked(solids, pos.x, pos.y, pos.z, middle.x, middle.y, middle.z, prop.solid)) continue;
        if (burning(pos, chest) || burning(pos, eye) || (prop.cry !== 'fire' && prop.shape === 'standing' && burning(pos, middle))) continue;
        let score = 2.1 * Math.min(tall, 0.46) + 0.4 * front + 0.34 * Math.sin(turn) ** 2 - 1.1 * Math.max(0, tilt - 0.02) - (Math.sign(Math.sin(yawTo(w.pos, pos) - line)) === side ? 0 : 0.16);
        // It is no use anybody saying look at the size of it if it is the size of a thumb.
        if (prop.shape === 'shade') score += 0.9 * Math.min(0.85, LOOMING / (2 * ty * Math.max(1, along(middle) - near))) - 0.5;
        // Her face, not her back.
        if (front < 0.1) score -= 0.9 * (0.1 - front);
        // One of them hiding the other is no use to anybody, nor a great shoulder across half of it.
        const apart = Math.abs(wx - hx);
        score -= 0.55 * Math.max(0, 1.75 / (2 * ty * (his - near)) - 0.95);
        if (prop.cry !== 'fire') {
          // A great fire in the picture is what anybody looks at first, so it had better be what it is about.
          const deep = along({ x: 0, y: 1.5, z: 0 }) - near;
          const wide = 1.3 / (Math.max(0.5, deep) * tx);
          if (deep > 0.5 && Math.abs((across({ x: 0, y: 1.5, z: 0 }) - cr) / (deep * tx)) - wide < 1) score -= 0.12 + 0.7 * Math.min(0.6, wide);
        }
        score -= 1.6 * Math.max(0, 0.34 - apart) + 0.5 * Math.max(0, 2.2 - (his - near));
        // Behind her, but not so far behind that it can't be seen. The moon can't be behind too much of her.
        if (prop.shape === 'sky') score -= 0.55 * Math.abs(px - hx);
        else score -= 0.5 * Math.max(0, 0.16 - Math.abs(px - hx));
        // Anybody standing in front of either of them is asked to step out of it; but the more who can stay, the better.
        const out = new Set<number>();
        const first = Math.min(his, hers) - near;
        let crowd = 0;
        for (const q of others) {
          const d = (q.pos.x - pos.x) * f2.x + (q.pos.z - pos.z) * f2.z;
          if (d < -0.5) continue;
          const x = (q.pos.x - pos.x) * r.x + (q.pos.z - pos.z) * r.z;
          if (Math.abs(x) - 0.8 > d * tx) continue;
          const over = [chest, eye].some((to) => {
            const dd = (to.x - pos.x) * f2.x + (to.z - pos.z) * f2.z;
            const xx = (to.x - pos.x) * r.x + (to.z - pos.z) * r.z;
            return d < dd + 0.35 && Math.abs(x / d - xx / dd) < 0.42 / d + 0.5 / dd;
          });
          if (over || d < first * 0.88) out.add(q.id);
          else crowd++;
        }
        score += 0.035 * Math.min(4, crowd) - 0.05 * out.size;
        if (best && score <= best.score) continue;
        best = {
          witness: w.id,
          out,
          yaw,
          pos,
          look: { x: pos.x + f.x * off, y: pos.y + f.y * off, z: pos.z + f.z * off },
          fov,
          focus: off,
          soft: Math.min(off * 0.36, Math.max(0.5, (his - near) * 0.8)),
          score,
          tall,
          who: [wx, wy],
          she: [hx, hy],
          why: [px, py],
        };
      }
    }
  }
  return best;
}

/** How long the picture is held once it has been said, and how soon after that a player in a hurry can have her back. */
const HELD = 1.05;
const HURRY = 0.42;

/** One of those, as it is lived through: it creeps in while she holds still, and jumps when somebody shouts. */
export class Cut {
  readonly take: Take;
  private t = 0;
  /** Seconds since it was said. */
  private said = -1;

  constructor(take: Take) {
    this.take = take;
  }

  get told(): boolean {
    return this.said >= 0;
  }

  shout(): void {
    this.said = 0;
  }

  /** False when it is time to give the player their own eyes back. `keen`: they are already trying to move. */
  update(dt: number, keen: boolean): boolean {
    this.t += dt;
    if (this.said < 0) return this.t < 2;
    this.said += dt;
    return this.said < HELD && !(keen && this.said > HURRY);
  }

  shot(): { pos: Vec3; look: Vec3; fov: number; focus: number; soft: number } {
    const { pos, look, fov, focus, soft } = this.take;
    const k = 0.05 * smooth(this.t / 1.7);
    const jump = this.said < 0 ? 0 : 0.075 * Math.exp(-this.said * 7) * Math.cos(this.said * 26);
    const at = { x: lerp(pos.x, look.x, k), y: lerp(pos.y, look.y, k), z: lerp(pos.z, look.z, k) };
    return { pos: at, look, fov: fov * (1 - jump), focus: focus * (1 - k), soft: soft * (1 - k) };
  }
}
