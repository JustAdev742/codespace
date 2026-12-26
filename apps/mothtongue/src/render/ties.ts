// Where to stand. Wherever a lie could be told it is tied in a knot on the ground, with a bow over it that says which
// lie, and there is gold stitching round the real thing. When somebody is standing in one there is a thread to them
// from whoever would see it. All of this is for one pair of eyes. On her own she can see where to stand; when there
// are two of them, each can only see where the other one ought to.

import * as THREE from 'three';
import { THORN_YAW } from '../sculpt/things.ts';
import { preview } from '../sim/belief.ts';
import { PLACE } from '../sim/bonfire.ts';
import { other, seesInFriend } from '../sim/friend.ts';
import { shadowOnWall } from '../sim/glimpse.ts';
import { KNOT_R, knotFor } from '../sim/knots.ts';
import type { CryId, Hero, Knot, World } from '../sim/types.ts';
import { gapYaw } from '../sim/upland.ts';
import { townYaw } from '../sim/valley.ts';
import { clamp, flat, forward, smooth, yawTo } from '../sim/vec.ts';
import { Floss, type Strand } from './floss.ts';
import { tint } from './palette.ts';
import { Rig } from './rig.ts';
import { ONLY } from './set.ts';
import { drawn, emblem, groundKnot } from './signs.ts';
import { Embroidery, type Pattern, type Rgb } from './stitch.ts';

const V = THREE.Vector3;

export const GOLD: Rgb = tint('gold', 1.5);
const PALE: Rgb = tint('goldPale', 0.9);

/** One knot on the ground. Kept and used again. */
interface Tied {
  rig: Rig;
  ring: Embroidery;
  id: number | null;
  prop: string;
  cry: CryId;
  pos: THREE.Vector3;
  /** 0 to 1: how much whoever it is for is standing on it. */
  held: number;
  grown: boolean;
}

/** The bow tied over a knot, and what is hanging from it. */
interface Mark {
  rig: Rig;
  e: Embroidery;
  /** The bow. */
  at: THREE.Vector3;
  on: boolean;
}

/** Gold thread round the real thing. */
interface Sign {
  rig: Rig;
  e: Embroidery;
}

const MOST = 5;
const LIES: readonly CryId[] = ['fire', 'wings', 'horns', 'giant', 'arms', 'crows', 'iron', 'ghost', 'water', 'twin'];
const THINGS = ['bonfire', 'moon', 'thorn', 'lantern', 'scythes', 'crows', 'brazier', 'antlers', 'oldgate', 'mist', 'ford', 'somebody', 'canvasmoon', 'shears', 'stagehorns'] as const;
/** On a stage it is somebody else's idea of all of them. */
const RIGGED: Record<string, string> = { moon: 'canvasmoon', scythes: 'shears', antlers: 'stagehorns' };
const REAL: Record<string, string> = Object.fromEntries(Object.entries(RIGGED).map(([a, b]) => [b, a]));
/** How far off the ground the bow is: over the stubble, and just about over people's heads by the top of the picture. */
const HUNG = 1.22;
/** How close to the middle of each thing the stitching that leads to it goes. */
export const EDGE: Record<string, number> = { bonfire: 1.85, thorn: 0.62, scythes: 0.35, crows: 0.36, lantern: 0.46, brazier: 0.66, antlers: 0.85, oldgate: 0.3, mist: 2.8, ford: 2.4, somebody: 0.5 };
/** The moon's stitches hang this far off: near enough that the night doesn't swallow them. */
const SKY = 26;

/** Where people keep the two ends of a thread. */
export interface Holds {
  eyes(id: number, out: THREE.Vector3): THREE.Vector3;
  heart(hero: number, out: THREE.Vector3): THREE.Vector3;
}

/** Whoever was holding on to it has let go, and it goes back to them. Nothing is ever left hanging in the air. */
export function reel(s: Strand, who: number, sharp: boolean, by: Holds): void {
  let t = 0;
  const from = s.head;
  const long = sharp ? 0.5 : 0.36;
  s.needle = false;
  s.live = (q, dt) => {
    t += dt;
    by.eyes(who, q.a);
    // Snapped, it jumps first. Let go of, it only sinks.
    q.b.y += (sharp ? 2.6 * Math.exp(-t * 7) - 1.4 : -1.1) * dt;
    q.c.y -= (sharp ? 0.6 : 1.6) * dt;
    q.c.lerp(q.a, 1 - Math.exp(-dt * 3));
    q.loose = Math.min(1, q.loose + dt * (sharp ? 6 : 3));
    q.glow *= Math.exp(-dt * 6);
    q.pulse = -9;
    q.head = from * (1 - smooth(clamp(t / long, 0, 1)));
    return q.head > q.tail + 0.01;
  };
}

export class Ties {
  readonly group = new THREE.Group();
  readonly floss = new Floss();
  private readonly tied: Tied[] = [];
  private readonly signs = new Map<string, Sign>();
  private readonly marks = new Map<CryId, Mark>();
  private readonly holds: Holds;
  /** Whose eyes these are for. */
  private readonly whose: number;
  /** Somebody else's, sewn already: the same again will do. */
  private readonly like: Ties | null;
  private look: { a: Strand; b: Strand; who: number } | null = null;
  /** The nearest there is to whoever it would have to be: the only one that is any use to point at. */
  private next: number | null = null;
  /** When there are two of them, the stitching that goes along the ground from the other one's feet to there. */
  private way: { s: Strand; n: number; id: number | null } | null = null;
  private t = 0;
  private readonly spare = new V();
  private readonly turn = new THREE.Euler();
  /** While somebody is looking at her and nobody is looking for anywhere to stand. */
  staged = false;
  /** Where the stitched picture hangs, if it does, so that a thread can run to it. */
  hoop: THREE.Vector3 | null = null;

  constructor(holds: Holds, whose: 0 | 1, like: Ties | null = null) {
    this.holds = holds;
    this.whose = whose;
    this.like = like;
    for (const m of [this.floss.mesh, this.floss.needles]) {
      this.group.add(m);
      m.layers.set(ONLY[whose]);
    }
    const make = (p: () => Pattern, same: Embroidery | undefined, rig: Rig): Embroidery => {
      const e = new Embroidery(same ?? p(), rig.skeleton, ONLY[whose], { shadow: false });
      e.shade.visible = false;
      e.fly.value = 0.14;
      e.thread.layers.set(ONLY[whose]);
      e.cloth.layers.set(ONLY[whose]);
      this.group.add(e.group);
      return e;
    };
    // All of it, so that nothing has to be made in the middle of a fight.
    while (this.tied.length < MOST) {
      const rig = new Rig([[0, 0, 0]]);
      this.tied.push({ rig, ring: make(groundKnot, this.like?.tied[0]?.ring ?? this.tied[0]?.ring, rig), id: null, prop: '', cry: 'fire', pos: new V(), held: 0, grown: false });
    }
    for (const cry of LIES) {
      const rig = new Rig([[0, 0, 0]]);
      this.marks.set(cry, { rig, e: make(() => emblem(cry), this.like?.marks.get(cry)?.e, rig), at: new V(), on: false });
    }
    for (const id of THINGS) {
      const rig = new Rig([[0, 0, 0]]);
      this.signs.set(id, { rig, e: make(() => drawn(id), this.like?.signs.get(id)?.e, rig) });
    }
  }

  /** Everywhere there is, whoever it is for, and which of them they are standing on. */
  private known(world: World, me: Hero): { knots: readonly Knot[]; on: number | undefined } {
    const you = other(world, me);
    if (!you) return { knots: me.knots, on: knotFor(me)?.id };
    const near = me.frames.filter((k) => flat(k.pos, you.pos) <= KNOT_R).sort((a, b) => flat(a.pos, you.pos) - flat(b.pos, you.pos))[0];
    return { knots: me.frames, on: near?.id };
  }

  private knots(world: World, me: Hero, dt: number, cam: THREE.Vector3): void {
    const { knots, on: stood } = this.known(world, me);
    const live = new Map<number, Knot>();
    for (const k of knots) live.set(k.id, k);
    const who = other(world, me) ?? me;
    const far = (k: Knot): number => flat(k.pos, who.pos) - (k.id === this.next ? 1.5 : 0);
    this.next = [...knots].sort((a, b) => far(a) - far(b))[0]?.id ?? null;
    for (const t of this.tied) if (t.id !== null && !live.has(t.id)) t.id = null;
    for (const [id, k] of live) {
      if (this.tied.some((t) => t.id === id)) continue;
      // One that has finished coming undone, or failing that, the most undone there is.
      const slot = [...this.tied].filter((t) => t.id === null).sort((a, b) => a.ring.cover - b.ring.cover)[0];
      if (!slot) continue;
      slot.ring.clear();
      slot.id = id;
      slot.prop = k.prop;
      slot.cry = k.cry;
      slot.pos.set(k.pos.x, k.pos.y, k.pos.z);
      slot.held = 0;
      slot.grown = false;
    }
    const at = new V();
    for (const t of this.tied) {
      const it = t.id !== null ? live.get(t.id) : undefined;
      const on = it !== undefined && stood === t.id;
      t.held += ((on ? 1 : 0) - t.held) * (1 - Math.exp(-dt * 12));
      if (it) t.pos.lerp(at.set(it.pos.x, it.pos.y, it.pos.z), 1 - Math.exp(-dt * 14));
      const beat = 1 + 0.035 * Math.sin(this.t * 3.1 + t.pos.x) * (1 - t.held);
      // It draws tight round their feet.
      const size = 1.12 * beat * (1 - 0.13 * t.held);
      t.rig.at(0).makeRotationY(this.t * 0.16 + t.pos.z).scale(at.set(size, 1, size)).setPosition(t.pos.x, t.pos.y + 0.015, t.pos.z);
      t.ring.glow.value = 0.5 + 0.55 * t.held + 0.15 * Math.sin(this.t * 3.1 + t.pos.x);
      t.ring.update(dt, it ? 1 : 0, 3.2, 2.2);
      // Somebody else's, right under the lens, is only so much rope.
      t.ring.group.visible = t.ring.group.visible && !(this.staged && t.held < 0.4) && Math.hypot(cam.x - t.pos.x, cam.z - t.pos.z) > 3;
      if (it && !t.grown) {
        t.grown = true;
        this.grow(world, me, t);
      }
    }
    for (const [cry, m] of this.marks) {
      const t = this.tied.find((q) => q.id !== null && q.cry === cry);
      const d = t ? Math.hypot(cam.x - t.pos.x, cam.z - t.pos.z) : 0;
      // It comes undone as somebody steps on it: by then there is a better picture to look at.
      const on = t !== undefined && t.held < 0.5 && d > 2.4;
      if (t) {
        const to = at.set(t.pos.x, t.pos.y + HUNG + 0.03 * Math.sin(this.t * 1.3 + t.pos.z), t.pos.z);
        if (m.e.cover < 0.02) m.at.copy(to);
        else m.at.lerp(to, 1 - Math.exp(-dt * 12));
      }
      m.on = on;
      // Small from close to, and not much smaller from a long way off.
      const size = 0.74 * clamp(Math.hypot(cam.x - m.at.x, cam.z - m.at.z) / 9, 1, 2.2);
      m.rig.at(0).makeRotationFromEuler(this.turn.set(0, Math.atan2(cam.x - m.at.x, cam.z - m.at.z), 0.05 * Math.sin(this.t * 1.1 + m.at.x), 'YXZ')).scale(at.set(size, size, size)).setPosition(m.at);
      m.e.glow.value = 1 + 0.18 * Math.sin(this.t * 2.6 + m.at.x);
      m.e.update(dt, on ? 1 : 0, 2.1, 6.5);
      if (this.staged) m.e.group.visible = false;
    }
    const wanted = new Set(knots.map((k) => (world.phase === 'stage' && RIGGED[k.prop]) || k.prop));
    for (const [id, s] of this.signs) {
      this.place(world, id, cam, s.rig.at(0));
      s.e.glow.value = 1 + 0.25 * Math.sin(this.t * 2.3 + s.e.count);
      s.e.update(dt, wanted.has(id) ? 1 : 0, 1.5, 3.6);
      if (this.staged) s.e.group.visible = false;
    }
  }

  private readonly view = new THREE.Frustum();
  private readonly ball = new THREE.Sphere();

  /** The camera has settled. Most of the field is behind it, and so are most of the knots. */
  aim(cam: THREE.Camera): void {
    this.view.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const look = (e: Embroidery, rig: Rig, r: number): void => {
      if (!e.group.visible) return;
      const m = rig.at(0);
      this.ball.center.setFromMatrixPosition(m);
      this.ball.radius = r * m.getMaxScaleOnAxis();
      e.thread.visible = e.cloth.visible = this.view.intersectsSphere(this.ball);
    };
    for (const t of this.tied) {
      look(t.ring, t.rig, 1.7);
      // From further off than that, what there is between the stitches is the ground, and it is dark enough.
      if (Math.hypot(cam.position.x - t.pos.x, cam.position.z - t.pos.z) > 11) t.ring.cloth.visible = false;
    }
    for (const m of this.marks.values()) look(m.e, m.rig, 0.8);
    // A tree has branches a good way up, and a bonfire has a ring right round it.
    for (const s of this.signs.values()) look(s.e, s.rig, 5);
  }

  /** Where one of the things in the field is, and which way round it stands. */
  private place(world: World, id: string, cam: THREE.Vector3, out: THREE.Matrix4): void {
    const p = world.props.find((q) => q.id === (REAL[id] ?? id));
    if (!p) return;
    if (p.shape === 'sky') {
      const f = forward(p.az);
      const [c, u] = [Math.cos(p.el), Math.sin(p.el)];
      const r = SKY * Math.tan(p.size);
      out.makeRotationFromEuler(new THREE.Euler(p.el, p.az + Math.PI, 0, 'YXZ')).scale(this.spare.set(r, r, r));
      out.setPosition(cam.x + f.x * c * SKY, cam.y + u * SKY, cam.z + f.z * c * SKY);
      return;
    }
    const yaw = id in REAL ? townYaw(0) : id === 'thorn' ? THORN_YAW : id === 'scythes' ? yawTo(PLACE.scythes, PLACE.fire) : id === 'crows' ? yawTo(PLACE.scarecrow, PLACE.fire) : id === 'antlers' || id === 'oldgate' ? gapYaw(-Math.PI / 2) : id === 'ford' ? gapYaw() : 0;
    out.makeRotationY(yaw).setPosition(p.x, p.y, p.z);
  }

  /** The end of the cord, going up to the bow; and the stitching that leads from the knot to the thing itself. */
  private grow(world: World, me: Hero, t: Tied): void {
    const own = t.id;
    const born = this.t;
    let up = 0;
    this.floss.add({
      width: 0.03,
      color: GOLD,
      glow: 0.3,
      loose: 0.02,
      head: 0,
      live: (s, dt) => {
        const m = this.marks.get(t.cry);
        const here = t.id === own && m !== undefined;
        const want = here && !this.staged && m.on ? 1 : 0;
        up += (want - up) * (1 - Math.exp(-dt * 9));
        if (m) s.b.copy(m.at);
        s.a.set(t.pos.x, t.pos.y + 0.03, t.pos.z);
        s.c.lerpVectors(s.a, s.b, 0.5);
        s.c.x += 0.16 * Math.sin(this.t * 0.9 + t.pos.x);
        s.c.z += 0.16 * Math.cos(this.t * 0.7 + t.pos.z);
        s.head = up > 0.02 ? up : 0;
        s.pulse = (this.t * 0.6) % 1.9;
        // As thick as a finger, however far off it is.
        s.width = 0.03 * clamp(Math.hypot(this.floss.eye.x - s.a.x, this.floss.eye.z - s.a.z) / 7, 1, 2.6);
        return here || up > 0.03;
      },
    });
    const p = world.props.find((q) => q.id === t.prop);
    // When there are two of them, what matters is where to send somebody, and that has some stitching of its own.
    if (!p || p.shape === 'sky' || other(world, me)) return;
    const { ground } = world;
    const lead = (from: number, to: () => { x: number; z: number; edge: number } | null, wait: number): void => {
      let n = 0;
      this.floss.add({
        width: 0.036,
        color: GOLD,
        glow: 0.3,
        loose: 0,
        dash: 0.46,
        head: 0,
        live: (s, dt) => {
          const here = t.id === own;
          const end = to();
          const want = here && !this.staged && this.next === own && end && this.t - born > wait ? 1 : 0;
          n += Math.sign(want - n) * Math.min(Math.abs(want - n), dt * 2.6);
          if (end) {
            const d = Math.hypot(end.x - t.pos.x, end.z - t.pos.z) || 1;
            const [x, z] = [(end.x - t.pos.x) / d, (end.z - t.pos.z) / d];
            const far = Math.max(from + 0.05, d - end.edge);
            const y = (k: number): number => ground(t.pos.x + x * k, t.pos.z + z * k) + 0.05;
            s.a.set(t.pos.x + x * from, y(from), t.pos.z + z * from);
            s.b.set(t.pos.x + x * far, y(far), t.pos.z + z * far);
            s.c.lerpVectors(s.a, s.b, 0.5);
            s.c.y = 2 * y((from + far) / 2) - (s.a.y + s.b.y) / 2;
          }
          s.head = smooth(n);
          s.pulse = (this.t * 0.6) % 1.8;
          return here || n > 0.02;
        },
      });
    };
    lead(1.12, () => ({ x: p.x, z: p.z, edge: EDGE[p.id] ?? 0.5 }), 0.15);
    // And where the shadow would go.
    if (p.shape === 'shade')
      lead(1.12, () => {
        const at = shadowOnWall(p, t.pos.x, t.pos.z);
        return at && { x: at.x, z: at.z, edge: 0.15 };
      }, 0.4);
  }

  /** Go there. From the feet of whoever has to go, to the nearest place worth their going to, and it runs. */
  private send(world: World, me: Hero, dt: number): void {
    const you = other(world, me);
    const t = this.tied.find((q) => q.id !== null && q.id === this.next);
    const far = you && t ? flat(you.pos, t.pos) : 0;
    // Not while they have something better to be getting on with, or are nearly there.
    const want = you && t && !this.staged && (you.cry === null || you.cry.strength < 1.5) && far > 1.8;
    if (!this.way) {
      if (!want) return;
      this.way = { n: 0, id: this.next, s: this.floss.add({ width: 0.055, color: GOLD, glow: 0.42, loose: 0, dash: -0.62, head: 0, live: (s) => this.way?.s === s }) };
    }
    const { way } = this;
    if (want && way.n < 0.02) way.id = this.next;
    const on = want && way.id === this.next;
    way.n = clamp(way.n + (on ? dt * 3.2 : -dt * 5), 0, 1);
    if (you && t && way.id === this.next && far > 0.1) {
      const [x, z] = [(t.pos.x - you.pos.x) / far, (t.pos.z - you.pos.z) / far];
      const at = (k: number, off: number, out: THREE.Vector3): THREE.Vector3 => {
        const [px, pz] = [you.pos.x + x * k - z * off, you.pos.z + z * k + x * off];
        return out.set(px, world.ground(px, pz) + 0.06, pz);
      };
      const { s } = way;
      const end = Math.max(0.7, far - 1.15);
      at(0.5, 0, s.a);
      at(end, 0, s.b);
      // It has to touch the ground in the middle too.
      at((0.5 + end) / 2, 0.05 * far, s.c);
      s.c.set(2 * s.c.x - (s.a.x + s.b.x) / 2, 2 * s.c.y - (s.a.y + s.b.y) / 2, 2 * s.c.z - (s.a.z + s.b.z) / 2);
    }
    way.s.head = smooth(way.n);
    if (way.n <= 0 && !want) this.way = null;
  }

  /** Whoever would see it, and what they would be looking at, this minute. */
  private seen(world: World, me: Hero): { who: number; hero: number } | null {
    if (other(world, me)) {
      const it = me.hoarse > 0 ? null : seesInFriend(world, me);
      return it && { who: -1 - me.id, hero: it.hero.id };
    }
    const it = !me.cry || me.ring ? preview(world, me) : null;
    return it && (me.state === 'move' || me.state === 'ring' || me.state === 'air') ? { who: it.who.id, hero: me.id } : null;
  }

  /** While somebody is standing on a knot: a thread from the one who would see it. */
  private lookers(world: World, me: Hero): void {
    const it = this.seen(world, me);
    const who = it?.who ?? null;
    if (this.look && this.look.who !== who) {
      reel(this.look.a, this.look.who, false, this.holds);
      reel(this.look.b, this.look.who, false, this.holds);
      this.look = null;
    }
    if (it === null || who === null || this.look) return;
    let t = 0;
    const make = (to: (out: THREE.Vector3) => boolean, wide: number, wait: number): Strand =>
      this.floss.add({
        width: wide,
        color: PALE,
        glow: 0.16,
        loose: 0.06,
        head: 0,
        live: (s, d) => {
          if (wait === 0) t += d;
          this.holds.eyes(who, s.a);
          const ok = to(s.b);
          s.c.lerpVectors(s.a, s.b, 0.5);
          s.c.y -= 0.03 * s.a.distanceTo(s.b);
          const g = ok ? smooth(clamp((t - wait) / 0.22, 0, 1)) : 0;
          s.head = g;
          s.pulse = (this.t * 0.9) % 1.4;
          return true;
        },
      });
    this.look = {
      who,
      a: make((o) => (this.holds.heart(it.hero, o), true), 0.012, 0),
      b: make((o) => {
        if (!this.hoop) return false;
        o.copy(this.hoop);
        return true;
      }, 0.009, 0.08),
    };
  }

  /** `dt` is the world's time; `real` is everybody else's. */
  update(world: World, dt: number, real: number, cam: THREE.Vector3): void {
    const me = world.heroes[this.whose];
    this.group.visible = me !== undefined;
    if (!me) return;
    this.t += real;
    this.knots(world, me, real, cam);
    this.send(world, me, real);
    this.lookers(world, me);
    this.floss.eye.copy(cam);
    this.floss.near.value.set(this.staged ? 0.5 : 1.7, this.staged ? 1.3 : 4.4);
    this.floss.update(dt > 0 ? Math.max(dt, real * 0.4) : 0);
  }

  clear(): void {
    this.floss.clear();
    this.look = this.way = null;
    this.next = null;
    for (const t of this.tied) {
      t.id = null;
      t.grown = false;
      t.ring.clear();
    }
    for (const s of this.signs.values()) s.e.clear();
    for (const m of this.marks.values()) m.e.clear();
  }
}
