// The shot. When somebody is about to say it, one picture has to hold three things at once: whoever is
// looking, her, and what is behind her. This tries every place it could be taken from and keeps the best.

import { blocked } from '../sim/glimpse.ts';
import { eyeOf } from '../sim/knots.ts';
import { over } from '../sim/solids.ts';
import type { CryId, Eyes, Hero, Prop, Solid, World } from '../sim/types.ts';
import { forward, lerp, rightOf, smooth, yawTo, type Vec3 } from '../sim/vec.ts';
import { looms } from './loom.ts';

export interface Take {
  /** Whose eyes it is about, and who has been asked to step out of the picture. */
  witness: number;
  /** What it is they are about to say, if it is one of those. */
  cry?: CryId;
  /** Which of them it is a picture of, if it isn't the first. */
  hero?: number;
  out: ReadonlySet<number>;
  /** Things that have been carried out of it too. */
  gone: readonly string[];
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
  /** Where the lamp for her stands, if it isn't beside the camera. */
  lamp?: Vec3;
  /** How much of the usual mist there is, and of the usual light. */
  haze?: number;
  /** How gently it goes soft, beyond whatever is sharp. */
  deep?: number;
  light?: number;
  /** It is as much of a picture of everybody else, and nobody is to step out of it. */
  crowd?: boolean;
  /** And nobody at all is to be stood nearer than this. */
  clear?: number;
  /** Whatever anybody says while it is up goes to the edge of the page, with their face beside it: there is too much going on. */
  aside?: boolean;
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
  iron: [0.8, 2.2],
  ghost: [1.0, 2.0],
  water: [1.3, 2.0],
  twin: [0.9, 2.1],
};
/** The middle of the bonfire. */
export const BLAZE: Vec3 = { x: 0, y: 1.5, z: 0 };
/** How high the giant is when it is first said. */
const LOOMING = 7.4;

export interface Must {
  x: number;
  y: number;
  z: number;
  /** Half its width, however it is turned. */
  half: number;
}

/** A camera that knows which way it is going to look, and not yet from where. Everything it says is measured from the middle of the field. */
export class Lens {
  readonly yaw: number;
  readonly fov: number;
  readonly tilt: number;
  /** Half of what it can see at one metre, across and up. */
  readonly tx: number;
  readonly ty: number;
  readonly f: Vec3;
  private readonly r: { x: number; z: number };
  private readonly u: Vec3;
  /** Where it has been put: across, up, and along. */
  private cr = 0;
  private cu = 0;
  near = 0;

  constructor(yaw: number, tilt: number, fov: number, aspect: number) {
    this.yaw = yaw;
    this.tilt = tilt;
    this.fov = fov;
    this.ty = Math.tan((fov * Math.PI) / 360);
    this.tx = this.ty * aspect;
    const f = forward(yaw);
    const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
    this.r = rightOf(yaw);
    this.f = { x: f.x * c, y: -s, z: f.z * c };
    this.u = { x: f.x * s, y: c, z: f.z * s };
  }

  across(p: { x: number; z: number }): number {
    return p.x * this.r.x + p.z * this.r.z;
  }

  upward(p: Vec3): number {
    return p.x * this.u.x + p.y * this.u.y + p.z * this.u.z;
  }

  along(p: Vec3): number {
    return p.x * this.f.x + p.y * this.f.y + p.z * this.f.z;
  }

  /** Where it is. */
  get pos(): Vec3 {
    const { r, u, f, cr, cu, near } = this;
    return { x: r.x * cr + u.x * cu + f.x * near, y: u.y * cu + f.y * near, z: r.z * cr + u.z * cu + f.z * near };
  }

  /** As close as it can get with all of them still inside the edges, but no closer than `most`, and not underground. */
  fit(all: readonly Must[], ground: (x: number, z: number) => number, most: number, wide = 0.9, high = 0.88, low = 0.5): void {
    let [l, rr, lo, hi] = [-Infinity, Infinity, -Infinity, Infinity];
    const [ix, iy] = [this.tx * wide, this.ty * high];
    for (const p of all) {
      const [a, b, c] = [this.across(p), this.upward(p), this.along(p)];
      l = Math.max(l, a + p.half - ix * c);
      rr = Math.min(rr, a - p.half + ix * c);
      lo = Math.max(lo, b - iy * c);
      hi = Math.min(hi, b + iy * c);
    }
    this.near = Math.min((rr - l) / (2 * ix), (hi - lo) / (2 * iy), most);
    this.cr = (l + rr) / 2;
    this.cu = (lo + hi) / 2;
    // Up a little, and back until everything fits again.
    for (let i = 0; i < 3; i++) {
      const { x, y, z } = this.pos;
      const need = ground(x, z) + low - y;
      if (need <= 0) break;
      this.cu += need / this.u.y;
      this.near = Math.min(this.near, (hi - this.cu) / iy, (this.cu - lo) / iy);
    }
  }

  /** Stands it here. */
  put(p: Vec3): void {
    this.cr = this.across(p);
    this.cu = this.upward(p);
    this.near = this.along(p);
  }

  /** Where something comes in the picture: −1 to 1 across and up. */
  at(p: Vec3): [number, number] {
    const d = Math.max(0.1, this.along(p) - this.near);
    return [(this.across(p) - this.cr) / (d * this.tx), (this.upward(p) - this.cu) / (d * this.ty)];
  }

  /** How far in front of it something is. */
  off(p: Vec3): number {
    return this.along(p) - this.near;
  }

  /** What is straight ahead of it, this far away. */
  ahead(d: number): Vec3 {
    const { x, y, z } = this.pos;
    return { x: x + this.f.x * d, y: y + this.f.y * d, z: z + this.f.z * d };
  }

  /** What is there in the picture, this far away: −1 to 1 across and up. */
  point(across: number, up: number, d: number): Vec3 {
    const { x, y, z } = this.ahead(d);
    const [r, u] = [across * d * this.tx, up * d * this.ty];
    return { x: x + this.r.x * r + this.u.x * u, y: y + this.u.y * u, z: z + this.r.z * r + this.u.z * u };
  }
}

/** How much of a picture is only the front of something that can't be moved, standing nearer than `deep`: 0 to 1. */
export function walled(fast: readonly Solid[], lens: Lens, deep: number): number {
  const { pos } = lens;
  let n = 0;
  for (let i = -4; i <= 4; i++)
    for (const y of [-0.45, 0.2]) {
      const p = lens.point(i / 4.2, y, deep);
      if (blocked(fast as Solid[], pos.x, pos.y, pos.z, p.x, p.y, p.z, null)) n++;
    }
  return n / 18;
}

/** Mostly over somebody's shoulder, because from anywhere else what is behind her isn't. */
const TURNS = [0, 0.03, 0.06, 0.09, 0.12, 0.155, 0.19, 0.23, 0.28, 0.34, 0.42, 0.52, 0.65, 0.82, 1.02, 1.25, 1.5].flatMap((a) => (a === 0 ? [a] : [a, -a]));
const TILTS = [-0.16, -0.08, 0, 0.08, 0.17, 0.28] as const;
/** The long ones bring somebody far away and somebody near closer together. */
const LENSES = [15, 19, 24, 29, 35, 42, 49, 56] as const;

/** The part of the thing behind her that has to be in the picture for the picture to explain itself. */
function cause(world: World, p: Prop, h: Hero, view: number): Must[] {
  if (p.shape === 'sky') return [];
  if (p.shape === 'shade') {
    const at = looms(world.solids, h.pos, p, view, LOOMING / 1.76);
    return [
      { x: p.x, y: p.y + 0.3, z: p.z, half: 0.2 },
      { ...at, y: h.pos.y + LOOMING + 0.6, half: 1.7 },
      { ...at, y: h.pos.y + 0.4, half: 1.3 },
    ];
  }
  if (p.shape === 'pool') return [{ x: h.pos.x, y: h.pos.y, z: h.pos.z, half: 0.8 }];
  const half = p.half * 0.75;
  return [
    { x: p.x, y: p.y + p.y0 + (p.y1 - p.y0) * 0.12, z: p.z, half },
    { x: p.x, y: p.y + p.y1 - (p.y1 - p.y0) * 0.08, z: p.z, half },
  ];
}

/** What could be moved for a minute without anybody missing it. */
export const light = (s: Solid): boolean => /^(stook|edge|scarecrow|scythes|bale)/.test(s.id);
/** The same thing as somebody arranging a picture sees it: a little bigger than it is, and in the way. */
export const bulky = (s: Solid): Solid => ({ ...s, blocks: true, y1: s.y1 + 0.12, r: s.r > 0 ? s.r + (s.id === 'scarecrow' ? 0.5 : 0.18) : 0, hx: s.hx + 0.18, hz: s.hz + 0.18 });
/** Which of these, bulky already, stand between the camera and any of those. */
export const between = (all: readonly Solid[], from: Vec3, to: readonly Vec3[]): Solid[] =>
  all.filter((s) => over(s, from.x, from.z, 0.3) || to.some((p) => blocked([s], from.x, from.y, from.z, p.x, p.y, p.z, null)));

/** And which are at the front of it, blurred, and in the way of nothing in particular. */
export const front = (all: readonly Solid[], lens: Lens, off: number): Solid[] =>
  all.filter((s) => {
    const at = { x: s.x, y: s.y1 - 0.4, z: s.z };
    const d = lens.off(at);
    return d > -0.5 && d < off - 0.3 && Math.abs(lens.at(at)[0]) < 1 + (s.r + s.hx + 0.3) / (Math.max(0.5, d) * lens.tx);
  });

/** Whether the bonfire is in the way: it is no wall, but nobody can see through it. */
export function burning(a: Vec3, b: Vec3): boolean {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = Math.max(0, Math.min(1, -(a.x * dx + a.z * dz) / (dx * dx + dz * dz)));
  return Math.hypot(a.x + dx * t, a.z + dz * t) < 1.35 && lerp(a.y, b.y, t) < 3.4;
}

/** Somewhere a camera could stand. */
export function room(world: World, p: Vec3): boolean {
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
export function compose(world: World, h: Hero, w: Eyes, cry: CryId, prop: Prop, aspect: number, from: { x: number; z: number }): Take | null {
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
  const fast = world.solids.filter((s) => !light(s) && s.id !== 'bonfire').map(bulky);
  let best: Take | null = null;
  /** What that one was taken with, and how far off the nearer of them was. */
  let eyes: { lens: Lens; first: number } | null = null;

  for (const turn of TURNS) {
    const yaw = line + turn;
    const behind = cause(world, prop, h, yaw);
    const all = [...she, ...he, ...behind];
    const middle: Vec3 = prop.shape === 'standing' ? { x: prop.x, y: prop.y + (prop.y0 + prop.y1) / 2, z: prop.z } : prop.shape === 'shade' ? { x: behind[1]?.x ?? 0, y: h.pos.y + LOOMING * 0.6, z: behind[1]?.z ?? 0 } : h.pos;
    for (const tilt of TILTS) {
      const f2 = forward(yaw);
      const r = rightOf(yaw);
      for (const fov of LENSES) {
        const lens = new Lens(yaw, tilt, fov, aspect);
        const { tx, ty } = lens;
        const moon: [number, number] = [0, 0];
        if (prop.shape === 'sky') {
          // It is where it is. Either we are facing it or we aren't.
          const m = forward(prop.az);
          const s = { x: m.x * Math.cos(prop.el), y: Math.sin(prop.el), z: m.z * Math.cos(prop.el) };
          const deep = lens.along(s);
          if (deep < 0.2) continue;
          moon[0] = lens.across(s) / (deep * tx);
          moon[1] = lens.upward(s) / (deep * ty);
          if (Math.abs(moon[0]) > 0.84 || Math.abs(moon[1]) > 0.84) continue;
        }
        const hers = lens.along({ x: h.pos.x, y: h.pos.y + 1.1, z: h.pos.z });
        const his = lens.along(eye);
        lens.fit(all, world.ground, Math.min(hers - 2.6, his - 1.25));
        const { pos, near } = lens;
        const off = hers - near;
        if (off > 27 || !room(world, pos)) continue;
        const at = (p: Vec3): [number, number] => lens.at(p);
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
        let score = 2.1 * Math.min(tall, 0.46) + 0.4 * front + 0.12 * Math.sin(turn) ** 2 - 1.1 * Math.max(0, tilt - 0.02) - (Math.sign(Math.sin(yawTo(w.pos, pos) - line)) === side ? 0 : 0.16);
        // It is no use anybody saying look at the size of it if it is the size of a thumb.
        if (prop.shape === 'shade') score += 0.9 * Math.min(0.85, LOOMING / (2 * ty * Math.max(1, lens.off(middle)))) - 0.5;
        // Her face, not her back.
        if (front < 0.1) score -= 0.9 * (0.1 - front);
        // One of them hiding the other is no use to anybody, nor a great shoulder across half of it.
        const apart = Math.abs(wx - hx);
        const close = his - near;
        score -= 0.5 * Math.max(0, 1.75 / (2 * ty * close) - 1.3);
        // He stands to one side of it, like anybody with somebody to look at, and she isn't pushed off the other.
        score -= 0.7 * Math.max(0, 0.42 - Math.abs(wx)) + 0.5 * Math.max(0, Math.abs(hx) - 0.6);
        if (prop.cry !== 'fire') {
          // A great fire in the picture is what anybody looks at first, so it had better be what it is about.
          const deep = lens.off(BLAZE);
          const wide = 1.3 / (Math.max(0.5, deep) * tx);
          if (deep > 0.5 && Math.abs(at(BLAZE)[0]) - wide < 1) score -= 0.12 + 0.7 * Math.min(0.6, wide);
        }
        score -= 1.6 * Math.max(0, Math.max(0.3, (0.36 / close + 0.4 / off) / tx) - apart) + 0.4 * Math.max(0, 1.7 - close);
        // It has to be behind her for us as well as for him, or nobody could say what he was thinking of.
        // Only something small mustn't be so far behind her that it can't be seen.
        if (prop.shape !== 'shade' && prop.shape !== 'pool') {
          const lap = prop.shape === 'sky' ? (Math.abs(px - hx) * tx * off) / 0.9 : (Math.abs(px - hx) * tx) / (prop.half / lens.off(middle) + 0.32 / off);
          const ideal = prop.shape === 'standing' && prop.half < 0.8 ? 0.55 : 0;
          score -= 1.1 * Math.min(1.4, Math.max(0, Math.abs(lap - ideal) - 0.3));
        }
        // Anybody standing in front of either of them is asked to step out of it; but the more who can stay, the better.
        const out = new Set<number>();
        const first = Math.min(his, hers) - near;
        // Nor may anybody's back hide what it is about, or the thread that says who is looking at whom.
        const thread = [0.35, 0.55, 0.75].map((k) => ({ x: lerp(eye.x, chest.x, k), y: lerp(eye.y, chest.y, k) - 0.1, z: lerp(eye.z, chest.z, k) }));
        if (prop.shape !== 'sky') thread.push(middle);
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
          const crown = at({ x: q.pos.x, y: q.pos.y + 1.95, z: q.pos.z })[1];
          const hides = thread.some((to) => {
            const [tox, toy] = at(to);
            return d < lens.off(to) - 0.2 && crown > toy && Math.abs(x / d / tx - tox) < 0.42 / (d * tx);
          });
          // Nor may anybody make himself more of it than she is by standing in the middle.
          const across = x / d / tx;
          const looms = 1.9 / (2 * ty * d) > Math.min(0.56, 1.35 * tall) && (across - wx) * (across - hx) < 0;
          if (over || hides || looms || d < first * 0.88) out.add(q.id);
          else crowd++;
        }
        score += 0.035 * Math.min(4, crowd) - 0.05 * out.size;
        if (best && score <= best.score) continue;
        // And what can't be asked, or carried, had better not be most of it.
        score -= 0.9 * walled(fast, lens, first - 0.4);
        if (best && score <= best.score) continue;
        eyes = { lens, first };
        best = {
          cry,
          witness: w.id,
          out,
          gone: [],
          yaw,
          pos,
          look: lens.ahead(off),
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
  if (best && eyes) {
    // And anything on the end of a pole or tied with string that has got between them.
    const to = [0.3, 1.2, 1.7].map((y) => ({ x: h.pos.x, y: h.pos.y + y, z: h.pos.z }));
    const things = world.solids.filter((s) => light(s) && s.id !== (prop.shape === 'standing' ? prop.solid : null)).map(bulky);
    const gone = [...between(things, best.pos, [...to, eye, { ...eye, y: eye.y - 0.5 }]), ...front(things, eyes.lens, eyes.first)];
    best.gone = [...new Set(gone.map((s) => s.id))].slice(0, 6);
  }
  return best;
}

/** How long the picture is held once it has been said, and how soon after that a player in a hurry can have her back. */
const HELD = 1.05;
const HURRY = 0.42;
/** How long whoever swung it gets to see it land, and the ring of it going out, before we are somebody else. */
const LANDS = 0.19;

/** One of those, as it is lived through: it creeps in while she holds still, and jumps when somebody shouts. */
export class Cut {
  readonly take: Take;
  private t = 0;
  /** Seconds since it was said. */
  private said = -1;
  /** Called once, when it has been said and nobody can see through the old eyes. */
  private readonly away: () => void;

  constructor(take: Take, away: () => void = () => {}) {
    this.take = take;
    this.away = away;
  }

  /** Whether we are looking through it yet. */
  get on(): boolean {
    return this.t >= LANDS || this.told;
  }

  get told(): boolean {
    return this.said >= 0;
  }

  shout(): void {
    if (!this.told) this.away();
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
    const k = 0.05 * smooth((this.t - LANDS) / 1.7);
    const jump = this.said < 0 ? 0 : 0.075 * Math.exp(-this.said * 7) * Math.cos(this.said * 26);
    const at = { x: lerp(pos.x, look.x, k), y: lerp(pos.y, look.y, k), z: lerp(pos.z, look.z, k) };
    return { pos: at, look, fov: fov * (1 - jump), focus: focus * (1 - k), soft: soft * (1 - k) };
  }
}
