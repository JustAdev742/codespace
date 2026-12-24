// Gold thread is belief, and nothing else in the world is that colour. It runs from the eyes of whoever
// believes her, jumps from one of them to the next, and is tied in a knot wherever a lie is possible. Red
// running stitch is the reason why: it joins her to whatever she is being taken for.

import * as THREE from 'three';
import { preview } from '../sim/belief.ts';
import { PLACE, ROAD } from '../sim/bonfire.ts';
import { knotFor } from '../sim/knots.ts';
import { shadowOnWall } from '../sim/glimpse.ts';
import { TURNING } from '../sim/town.ts';
import type { CryId, Hero, Knot, PartId, Person, SimEvent, World } from '../sim/types.ts';
import type { P3 } from '../sculpt/shape.ts';
import { clamp, forward, smooth, wrap, yawTo } from '../sim/vec.ts';
import { idOf } from '../sim/souls.ts';
import type { FolkActor, HeroActor } from './act.ts';
import type { Body } from './body.ts';
import { Floss, type Strand } from './floss.ts';
import { hash } from './noise.ts';
import { tint } from './palette.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { drawn, emblem, groundKnot } from './signs.ts';
import { Embroidery, type Pattern, type Rgb } from './stitch.ts';
import { BONE } from '../sculpt/rig.ts';
import { THORN_YAW } from '../sculpt/things.ts';

const V = THREE.Vector3;

const GOLD: Rgb = tint('gold', 1.5);
const BRIGHT: Rgb = tint('goldPale', 1.5);
const PALE: Rgb = tint('goldPale', 0.9);

/** One knot on the ground. Kept and used again. */
interface Tied {
  rig: Rig;
  ring: Embroidery;
  id: number | null;
  hero: number;
  prop: string;
  cry: CryId;
  pos: THREE.Vector3;
  /** 0 to 1: how much she is standing on it. */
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

const PER_HERO = 5;
/** How many people's eyes it is on the end of, at a gate. */
const WATCHERS = 10;
const LIES: readonly CryId[] = ['fire', 'wings', 'horns', 'giant', 'arms', 'crows'];
/** How far off the ground the bow is: over the stubble, and just about over people's heads by the top of the picture. */
const HUNG = 1.22;
/** How close to the middle of each thing the stitching that leads to it goes. */
const EDGE: Record<string, number> = { bonfire: 1.85, thorn: 0.62, scythes: 0.35, crows: 0.36, lantern: 0.46, brazier: 0.66 };
/** The moon's stitches hang this far off: near enough that the night doesn't swallow them. */
const SKY = 26;
/** Where her heart is, before she has moved. */
const HEART: P3 = [0.05, 1.215, 0.215];

export class Gold {
  readonly group = new THREE.Group();
  readonly floss = new Floss();
  private readonly tied: Tied[] = [];
  private readonly signs = new Map<string, Sign>();
  private readonly marks = new Map<string, Mark>();
  private readonly ringPattern = groundKnot();
  private readonly folk: FolkActor[];
  private readonly heroes: HeroActor[];
  /** Threads from believers, by person. */
  private readonly from = new Map<number, Strand>();
  /** From the lamp to whoever is standing in front of it. */
  private readonly tie = new Map<number, Strand>();
  private look: { a: Strand; b: Strand; who: number } | null = null;
  private t = 0;
  /** While somebody is looking at her and nobody is looking for anywhere to stand. */
  staged = false;
  /** Where the stitched picture hangs, if it does, so that a thread can run to it. */
  hoop: THREE.Vector3 | null = null;

  constructor(folk: FolkActor[], heroes: HeroActor[]) {
    this.folk = folk;
    this.heroes = heroes;
    for (const m of [this.floss.mesh, this.floss.needles]) {
      this.group.add(m);
      m.layers.set(GOLD_LAYER);
    }
  }

  private make(p: Pattern, rig: Rig): Embroidery {
    const e = new Embroidery(p, rig.skeleton, GOLD_LAYER, { shadow: false });
    e.shade.visible = false;
    e.fly.value = 0.26;
    e.thread.layers.set(GOLD_LAYER);
    e.cloth.layers.set(GOLD_LAYER);
    this.group.add(e.group);
    return e;
  }

  /** So that nothing has to be made in the middle of a fight. */
  warm(heroes = 1): void {
    while (this.tied.length < PER_HERO * heroes) {
      const rig = new Rig([[0, 0, 0]]);
      this.tied.push({ rig, ring: this.make(this.ringPattern, rig), id: null, hero: 0, prop: '', cry: 'fire', pos: new V(), held: 0, grown: false });
    }
    for (let i = 0; i < heroes; i++)
      for (const cry of LIES) {
        if (this.marks.has(`${i}/${cry}`)) continue;
        const rig = new Rig([[0, 0, 0]]);
        this.marks.set(`${i}/${cry}`, { rig, e: this.make(emblem(cry), rig), at: new V(), on: false });
      }
    if (this.signs.size === 0)
      for (const id of ['bonfire', 'moon', 'thorn', 'lantern', 'scythes', 'crows', 'brazier']) {
        const rig = new Rig([[0, 0, 0]]);
        this.signs.set(id, { rig, e: this.make(drawn(id), rig) });
      }
  }

  private eyes(id: number, out: THREE.Vector3): THREE.Vector3 {
    const body = this.folk[id]?.body ?? this.other(id);
    if (!body) return out;
    body.joint(BONE.eyeL, out);
    return out.add(body.joint(BONE.eyeR, this.spare)).multiplyScalar(0.5);
  }
  /** Anybody who isn't in the field. */
  other: (id: number) => Body | null = () => null;

  /**
   * The first there ever was. It lies about on the water, like any other thread, until she says it; and then it is
   * as tight as a rope, for about as long as it takes to blink.
   */
  private sight(hero: number, who: number): void {
    let t = 0;
    const top = new V();
    this.seen = this.floss.add({
      width: 0.03,
      color: GOLD,
      glow: 0.6,
      loose: 0.4,
      head: 0,
      needle: true,
      live: (q, dt) => {
        t += dt;
        this.eyes(who, q.a);
        const a = this.heroes[hero];
        if (a) q.b.copy(a.body.point(BONE.head, 0, 1.86, 0.02, top));
        const d = q.a.distanceTo(q.b);
        const tight = smooth(clamp((t - 0.2) / 0.24, 0, 1));
        const hum = Math.exp(-Math.max(0, t - 0.44) * 4.2) * tight;
        q.c.lerpVectors(q.a, q.b, 0.5);
        q.c.y += -0.16 * d * (1 - tight) + 0.022 * d * hum * Math.sin(t * 74);
        q.loose = 0.4 * (1 - tight);
        q.head = smooth(clamp(t / 0.34, 0, 1));
        q.pulse = t > 0.44 ? (t - 0.44) / 0.34 : -9;
        q.glow = 0.35 + 0.8 * hum;
        q.width = 0.018 + 0.012 * hum;
        return true;
      },
    });
  }
  private seen: Strand | null = null;

  /** Over her heart, which is where all of it is sewn on. */
  private heart(hero: number, out: THREE.Vector3): THREE.Vector3 {
    const a = this.heroes[hero];
    return a ? a.body.point(BONE.chest, HEART[0], HEART[1], HEART[2], out) : out;
  }

  /** How many are holding on to each hero, and how many petals there are to show for it. */
  private readonly sure = new Map<number, number>();
  private readonly sewn = new Map<number, number>();

  /** A rose, with a petal in it for everybody who believes her. */
  private rose(world: World): void {
    for (const h of world.heroes) {
      let n = this.bond ? 5 : 0;
      for (const p of world.people) if (p.belief?.hero === h.id) n++;
      this.sure.set(h.id, n);
      for (let k = this.sewn.get(h.id) ?? 0; k < n; k++) {
        this.petal(h.id, k);
        this.sewn.set(h.id, k + 1);
      }
    }
  }

  private petal(hero: number, k: number): void {
    let u = 0;
    let turn = k * 2.4;
    this.floss.add({
      width: 0.001,
      color: k % 3 ? GOLD : BRIGHT,
      glow: 0.34,
      loose: 0,
      live: (q, dt) => {
        const n = this.sure.get(hero) ?? 0;
        const a = this.heroes[hero];
        const on = k < n;
        u += ((on ? 1 : 0) - u) * (1 - Math.exp(-dt * (on ? 13 : 5)));
        turn += wrap((k / Math.max(1, n)) * Math.PI * 2 - turn) * (1 - Math.exp(-dt * 9));
        if (!a || (!on && u < 0.05)) {
          this.sewn.set(hero, Math.min(this.sewn.get(hero) ?? 0, k));
          return false;
        }
        const [c, s] = [Math.sin(turn), Math.cos(turn)];
        const far = 0.074 * u;
        a.body.point(BONE.chest, HEART[0] + c * 0.014, HEART[1] + s * 0.014, HEART[2] - 0.004, q.a);
        a.body.point(BONE.chest, HEART[0] + c * far, HEART[1] + s * far, HEART[2] - 0.012, q.b);
        a.body.point(BONE.chest, HEART[0] + c * far * 0.6, HEART[1] + s * far * 0.6, HEART[2] + 0.03 * u, q.c);
        q.width = a.body.mesh.visible ? 0.03 * u : 0;
        return true;
      },
    });
  }

  event(world: World, e: SimEvent): void {
    if (e.type === 'believe') {
      const p = world.people.find((q) => q.id === e.who);
      const h = p?.belief ? world.heroes.find((q) => q.id === p.belief?.hero) : null;
      if (!p || !h) return;
      if (e.from !== null) this.leap(e.from, e.who);
      this.believe(p, h.id, e.from !== null ? 0.2 : 0);
    } else if (e.type === 'doubt') {
      const s = this.from.get(e.who);
      if (s) this.reel(s, e.who, e.told);
      this.from.delete(e.who);
    } else if (e.type === 'rout') {
      const s = this.from.get(e.who);
      if (s) this.reel(s, e.who, true);
      this.from.delete(e.who);
    } else if (e.type === 'beaten') {
      this.bind(world, e.who);
    } else if (e.type === 'hit' && this.bond && world.ending === 'silent') {
      // Whatever he was going to say, that was the end of it.
      this.drop(this.bond, true);
      this.bond = null;
    } else if (e.type === 'sight') {
      this.sight(e.hero, idOf('wherry'));
    } else if (e.type === 'unsee') {
      if (this.seen) this.drop(this.seen, true);
      this.seen = null;
    } else if (e.type === 'cry') {
      this.fasten(world, e.hero, e.prop);
    } else if (e.type === 'cryEnd') {
      const s = this.tie.get(e.hero);
      if (s) this.drop(s, false);
      this.tie.delete(e.hero);
    }
  }

  /** From one mouth to the next pair of ears. */
  private leap(a: number, b: number): void {
    let t = 0;
    const p = new V();
    const q = new V();
    this.floss.add({
      width: 0.02,
      color: BRIGHT,
      glow: 1.15,
      loose: 0.15,
      needle: true,
      live: (s, dt) => {
        t += dt;
        this.eyes(a, p);
        this.eyes(b, q);
        s.a.copy(p);
        s.b.copy(q);
        s.c.lerpVectors(p, q, 0.5);
        s.c.y += 0.55 + 0.12 * p.distanceTo(q);
        s.head = smooth(clamp(t / 0.2, 0, 1));
        s.tail = smooth(clamp((t - 0.42) / 0.4, 0, 1));
        s.pulse = s.head;
        s.width = 0.022 * (1 - s.tail * 0.6);
        if (this.staged) s.head = 0;
        return t < 0.82;
      },
    });
  }

  /** A thread from somebody's eyes to her. */
  private believe(p: Person, hero: number, wait: number): void {
    const old = this.from.get(p.id);
    if (old) this.reel(old, p.id, false);
    let t = -wait;
    const seed = hash(p.id * 3 + 1);
    const s = this.floss.add({
      width: 0.0135,
      color: GOLD,
      glow: 0.55,
      loose: 0.05,
      head: 0,
      needle: true,
      live: (q, dt) => {
        t += dt;
        this.eyes(p.id, q.a);
        this.heart(hero, q.b);
        q.b.y += (seed - 0.5) * 0.05;
        q.c.lerpVectors(q.a, q.b, 0.5);
        // Taut when they are sure of it, and slacker as they begin to wonder.
        const sure = p.belief ? clamp((p.belief.until - this.now) / 2.4, 0, 1) : 0;
        const d = q.a.distanceTo(q.b);
        q.c.y -= 0.075 * d + (1 - sure) * 0.75 * Math.min(1, d / 4);
        q.loose = 0.05 + (1 - sure) * 0.5;
        q.head = smooth(clamp(t / 0.26, 0, 1));
        // It is news when it gets there. After that it is only true.
        const news = Math.exp(-Math.max(0, t - 0.26) * 2.1);
        q.pulse = t < 0.8 ? t / 0.5 : -9;
        q.glow = 0.05 + 0.6 * news;
        q.width = 0.0095 + 0.005 * news;
        return true;
      },
    });
    this.from.set(p.id, s);
  }

  /**
   * What it is that they think is part of her is right behind her, and they are all looking at it. It wants no
   * pointing out, but for a lamp: that can be put out, and it is a long way from what it is doing.
   */
  private fasten(world: World, hero: number, prop: string): void {
    const old = this.tie.get(hero);
    if (old) this.drop(old, false);
    const p = world.props.find((q) => q.id === prop);
    if (!p || p.shape !== 'shade') return;
    const { ground } = world;
    let t = 0;
    const s = this.floss.add({
      width: 0.036,
      color: GOLD,
      glow: 0.34,
      loose: 0,
      dash: 0.46,
      head: 0,
      live: (q, dt) => {
        t += dt;
        const h = world.heroes[hero];
        if (!h) return false;
        const d = Math.hypot(h.pos.x - p.x, h.pos.z - p.z) || 1;
        const [x, z] = [(h.pos.x - p.x) / d, (h.pos.z - p.z) / d];
        const [near, far] = [EDGE.lantern as number, Math.max(0.6, d - 0.34)];
        const y = (k: number): number => ground(p.x + x * k, p.z + z * k) + 0.05;
        q.a.set(p.x + x * near, y(near), p.z + z * near);
        q.b.set(p.x + x * far, y(far), p.z + z * far);
        q.c.lerpVectors(q.a, q.b, 0.5);
        q.c.y = 2 * y((near + far) / 2) - (q.a.y + q.b.y) / 2;
        q.head = this.staged ? 0 : smooth(clamp(t / 0.3, 0, 1));
        q.pulse = (this.t * 0.8) % 1.6;
        return true;
      },
    });
    this.tie.set(hero, s);
  }

  /** Everybody in the square who is watching it happen to her. It is only what they can see. */
  private readonly watching = new Map<number, Strand>();

  private watched(world: World): void {
    const b = world.country?.town.becoming ?? null;
    const h = world.heroes[0];
    const since = b ? b.t - (b.gate ? TURNING.first : TURNING.sudden) : -1;
    if (world.phase !== 'gate' || !b || !h || since < 0.1 || b.asked) {
      for (const [who, s] of this.watching) this.reel(s, who, false);
      this.watching.clear();
      return;
    }
    if (this.watching.size) return;
    const near = (world.country?.souls ?? [])
      .filter((s) => s.act !== 'gone' && this.other(s.id) !== null && Math.hypot(s.pos.x - h.pos.x, s.pos.z - h.pos.z) < 15)
      .sort((p, q) => Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z) - Math.hypot(q.pos.x - h.pos.x, q.pos.z - h.pos.z))
      .slice(0, WATCHERS);
    near.forEach((s, k) => {
      let t = -0.09 * k;
      const to = new V();
      const was = new V();
      let first = true;
      this.watching.set(
        s.id,
        this.floss.add({
          width: 0.012,
          color: GOLD,
          glow: 0.4,
          loose: 0.02,
          head: 0,
          needle: true,
          live: (q, dt) => {
            t += dt;
            this.eyes(s.id, q.a);
            const now = world.country?.town.becoming;
            const n = now ? clamp(Math.floor((now.t - (now.gate ? TURNING.first : TURNING.sudden) + 0.4) / TURNING.each), 0, now.said.length - 1) : 0;
            // Whatever it is that they are all looking at, from whichever side of her they are on.
            const left = (s.pos.x - h.pos.x) * Math.cos(h.yaw) - (s.pos.z - h.pos.z) * Math.sin(h.yaw) > 0 ? 1 : -1;
            this.sewing(h.id, now?.said[n]?.part ?? 'back', left, to);
            if (first) was.copy(to);
            first = false;
            was.lerp(to, 1 - Math.exp(-dt * 9));
            q.b.copy(was);
            const d = q.a.distanceTo(q.b);
            const hum = Math.exp(-Math.max(0, t - 0.24) * 3.4);
            q.c.lerpVectors(q.a, q.b, 0.5);
            q.c.y += -0.028 * d + 0.012 * d * hum * Math.sin(t * 61);
            q.head = smooth(clamp(t / 0.24, 0, 1));
            q.pulse = (this.t * 0.85 + k * 0.29) % 1.5;
            q.glow = 0.22 + 0.6 * hum;
            return true;
          },
        }),
      );
    });
  }

  /** Where on her it is going on. */
  private sewing(hero: number, part: PartId, left: number, out: THREE.Vector3): THREE.Vector3 {
    const a = this.heroes[hero]?.body;
    if (!a) return out;
    if (part === 'head') return a.point(BONE.head, left * 0.062, 1.735, 0.0, out);
    if (part === 'hands') return a.joint(left > 0 ? BONE.handL : BONE.handR, out);
    if (part === 'feet') return a.joint(left > 0 ? BONE.footL : BONE.footR, out);
    if (part === 'back') return a.point(BONE.chest, left * 0.17, 1.37, -0.05, out);
    return this.heart(hero, out);
  }

  /** The one between her and the last of them, which goes wherever he goes with it. */
  private bond: Strand | null = null;

  private bind(world: World, who: number): void {
    const p = world.people[who];
    const h = world.heroes[0];
    if (!p || !h) return;
    let t = -0.5;
    // Round the gatepost on the side the road turns to, at about the height of a hand.
    const g = Math.atan2(world.gate.x, world.gate.z);
    const way = ROAD[Math.min(ROAD.length - 1, 14)] as { x: number; z: number };
    const side = Math.sign((way.x - world.gate.x) * Math.cos(g) - (way.z - world.gate.z) * Math.sin(g)) || 1;
    const r = Math.hypot(world.gate.x, world.gate.z) + 0.55;
    const post = new V(Math.sin(g) * r + Math.cos(g) * 1.26 * side, 0, Math.cos(g) * r - Math.sin(g) * 1.26 * side);
    post.y = world.ground(post.x, post.z) + 0.92;
    const back = new V();
    /** How much of it has gone from his eyes to his back, now that he is running. */
    let turned = 0;
    this.bond = this.floss.add({
      width: 0.016,
      color: GOLD,
      glow: 0.4,
      loose: 0.02,
      head: 0,
      live: (q, dt) => {
        t += dt;
        const off = p.state === 'released' && p.st > 0.9;
        turned += ((off ? 1 : 0) - turned) * (1 - Math.exp(-dt * 6));
        this.eyes(who, q.a);
        this.folk[who]?.body.joint(BONE.chest, back);
        q.a.lerp(back, turned);
        this.heart(h.id, q.b);
        // Once he is through the gate it goes round the post.
        const out = Math.hypot(p.pos.x, p.pos.z) > world.radius;
        if (out) q.a.copy(post);
        const d = q.a.distanceTo(q.b);
        q.c.lerpVectors(q.a, q.b, 0.5);
        q.c.y -= Math.min(0.75, (0.02 + 0.05 * turned) * d);
        q.head = smooth(clamp(t / 0.35, 0, 1));
        q.glow = 0.4 + 0.5 * turned;
        q.pulse = (this.t * 0.7) % 1.6;
        return true;
      },
    });
    // And on down the road after him.
    this.floss.add({
      width: 0.016,
      color: GOLD,
      glow: 0.9,
      loose: 0.02,
      head: 0,
      live: (q) => {
        this.folk[who]?.body.joint(BONE.chest, q.b);
        q.a.copy(post);
        q.c.lerpVectors(q.a, q.b, 0.5);
        q.c.y -= Math.min(0.5, 0.05 * q.a.distanceTo(q.b));
        q.head = p.state === 'released' && Math.hypot(p.pos.x, p.pos.z) > world.radius ? 1 : 0;
        q.pulse = (this.t * 0.7 + 0.6) % 1.6;
        return this.bond !== null;
      },
    });
  }

  /** Whoever was holding on to her has let go, and it goes back to them. Nothing is ever left hanging in the air. */
  private reel(s: Strand, who: number, sharp: boolean): void {
    let t = 0;
    const from = s.head;
    const long = sharp ? 0.5 : 0.36;
    s.needle = false;
    s.live = (q, dt) => {
      t += dt;
      this.eyes(who, q.a);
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

  /** It goes slack, and falls. */
  private drop(s: Strand, snapped: boolean): void {
    let t = 0;
    let first = true;
    const va = new V();
    const vb = new V();
    const floor = Math.min(s.a.y, s.b.y) - 1.5;
    s.live = (q, dt) => {
      if (first) {
        first = false;
        va.set((hash(q.seed * 91) - 0.5) * 1.2, snapped ? 2.2 : 0.3, (hash(q.seed * 57) - 0.5) * 1.2);
        vb.set((hash(q.seed * 33) - 0.5) * 0.6, 0.2, (hash(q.seed * 77) - 0.5) * 0.6);
        if (snapped) va.add(new V().subVectors(q.b, q.a).multiplyScalar(0.8));
      }
      t += dt;
      va.y -= 9 * dt;
      vb.y -= 8 * dt;
      const air = Math.exp(-dt * 2.2);
      va.multiplyScalar(air);
      vb.multiplyScalar(air);
      q.a.addScaledVector(va, dt);
      q.b.addScaledVector(vb, dt);
      q.a.y = Math.max(floor, q.a.y);
      q.b.y = Math.max(floor, q.b.y);
      const mid = new V().lerpVectors(q.a, q.b, 0.5);
      mid.y = Math.max(floor - 0.2, mid.y - 0.5 * Math.min(1, t * 2));
      q.c.lerp(mid, 1 - Math.exp(-dt * 7));
      q.loose = Math.min(1, q.loose + dt * 2.5);
      q.glow *= Math.exp(-dt * 5);
      q.pulse = -9;
      q.tail = Math.min(q.head, q.tail + dt * 3.4 * Math.max(0, t - 0.28));
      return q.tail < q.head - 0.01 && t < 1.3;
    };
  }

  private now = 0;
  private readonly spare = new V();
  private readonly turn = new THREE.Euler();

  private knots(world: World, dt: number, cam: THREE.Vector3): void {
    this.warm(world.heroes.length);
    const live = new Map<number, { k: Knot; h: Hero }>();
    for (const h of world.heroes) for (const k of h.knots) live.set(k.id, { k, h });
    for (const t of this.tied) if (t.id !== null && !live.has(t.id)) t.id = null;
    for (const [id, { k, h }] of live) {
      if (this.tied.some((t) => t.id === id)) continue;
      // One that has finished coming undone, or failing that, the most undone there is.
      const slot = [...this.tied].filter((t) => t.id === null).sort((a, b) => a.ring.cover - b.ring.cover)[0];
      if (!slot) continue;
      slot.ring.clear();
      slot.id = id;
      slot.hero = h.id;
      slot.prop = k.prop;
      slot.cry = k.cry;
      slot.pos.set(k.pos.x, k.pos.y, k.pos.z);
      slot.held = 0;
      slot.grown = false;
    }
    const at = new V();
    for (const t of this.tied) {
      const it = t.id !== null ? live.get(t.id) : null;
      const on = it !== undefined && it !== null && knotFor(it.h)?.id === t.id;
      t.held += ((on ? 1 : 0) - t.held) * (1 - Math.exp(-dt * 12));
      if (it) t.pos.lerp(at.set(it.k.pos.x, it.k.pos.y, it.k.pos.z), 1 - Math.exp(-dt * 14));
      const beat = 1 + 0.035 * Math.sin(this.t * 3.1 + t.pos.x) * (1 - t.held);
      // It draws tight round her feet.
      const size = 1.12 * beat * (1 - 0.13 * t.held);
      t.rig.at(0).makeRotationY(this.t * 0.16 + t.pos.z).scale(at.set(size, 1, size)).setPosition(t.pos.x, t.pos.y + 0.015, t.pos.z);
      t.ring.glow.value = 0.5 + 0.55 * t.held + 0.15 * Math.sin(this.t * 3.1 + t.pos.x);
      t.ring.update(dt, it ? 1 : 0, 3.2, 2.2);
      t.ring.group.visible = t.ring.group.visible && !(this.staged && t.held < 0.4);
      if (it && !t.grown) {
        t.grown = true;
        this.grow(world, t);
      }
    }
    for (const [key, m] of this.marks) {
      const t = this.tied.find((q) => q.id !== null && `${q.hero}/${q.cry}` === key);
      const d = t ? Math.hypot(cam.x - t.pos.x, cam.z - t.pos.z) : 0;
      // It comes undone as she steps on it: by then there is a better picture to look at.
      const on = t !== undefined && t.held < 0.5 && d > 2.4;
      if (t) {
        const to = at.set(t.pos.x, t.pos.y + HUNG + 0.03 * Math.sin(this.t * 1.3 + t.pos.z), t.pos.z);
        if (m.e.cover < 0.02) m.at.copy(to);
        else m.at.lerp(to, 1 - Math.exp(-dt * 12));
      }
      m.on = on;
      // Small from close to, and not much smaller from a long way off.
      const size = 0.8 * clamp(Math.hypot(cam.x - m.at.x, cam.z - m.at.z) / 9, 1, 1.8);
      m.rig.at(0).makeRotationFromEuler(this.turn.set(0, Math.atan2(cam.x - m.at.x, cam.z - m.at.z), 0.05 * Math.sin(this.t * 1.1 + m.at.x), 'YXZ')).scale(at.set(size, size, size)).setPosition(m.at);
      m.e.glow.value = 1 + 0.18 * Math.sin(this.t * 2.6 + m.at.x);
      m.e.update(dt, on ? 1 : 0, 2.1, 3.4);
      if (this.staged) m.e.group.visible = false;
    }
    const wanted = new Set([...live.values()].map((q) => q.k.prop));
    for (const [id, s] of this.signs) {
      this.place(world, id, cam, s.rig.at(0));
      s.e.glow.value = 1 + 0.25 * Math.sin(this.t * 2.3 + s.e.count);
      s.e.update(dt, wanted.has(id) ? 1 : 0, 1.5, 1.8);
      if (this.staged) s.e.group.visible = false;
    }
  }

  /** Where one of the things in the field is, and which way round it stands. */
  private place(world: World, id: string, cam: THREE.Vector3, out: THREE.Matrix4): void {
    const p = world.props.find((q) => q.id === id);
    if (!p) return;
    if (p.shape === 'sky') {
      const f = forward(p.az);
      const [c, u] = [Math.cos(p.el), Math.sin(p.el)];
      const r = SKY * Math.tan(p.size);
      out.makeRotationFromEuler(new THREE.Euler(p.el, p.az + Math.PI, 0, 'YXZ')).scale(this.spare.set(r, r, r));
      out.setPosition(cam.x + f.x * c * SKY, cam.y + u * SKY, cam.z + f.z * c * SKY);
      return;
    }
    const yaw = id === 'thorn' ? THORN_YAW : id === 'scythes' ? yawTo(PLACE.scythes, PLACE.fire) : id === 'crows' ? yawTo(PLACE.scarecrow, PLACE.fire) : 0;
    out.makeRotationY(yaw).setPosition(p.x, p.y, p.z);
  }

  /** The end of the cord, going up to the bow; and the stitching that leads from the knot to the thing itself. */
  private grow(world: World, t: Tied): void {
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
        const m = this.marks.get(`${t.hero}/${t.cry}`);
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
        return here || up > 0.03;
      },
    });
    const p = world.props.find((q) => q.id === t.prop);
    if (!p || p.shape === 'sky') return;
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
          const want = here && !this.staged && end && this.t - born > wait ? 1 : 0;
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
    // And where her shadow would go.
    if (p.shape === 'shade')
      lead(1.12, () => {
        const at = shadowOnWall(p, t.pos.x, t.pos.z);
        return at && { x: at.x, z: at.z, edge: 0.15 };
      }, 0.4);
  }

  /** While she stands on a knot: a thread from the one who would see it. */
  private lookers(world: World, dt: number): void {
    const h = world.heroes[0];
    if (!h) return;
    const seen = !h.cry || h.ring ? preview(world, h) : null;
    const who = seen && (h.state === 'move' || h.state === 'ring' || h.state === 'air') ? seen.who.id : null;
    if (this.look && this.look.who !== who) {
      this.reel(this.look.a, this.look.who, false);
      this.reel(this.look.b, this.look.who, false);
      this.look = null;
    }
    if (who === null || this.look) return;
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
          this.eyes(who, s.a);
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
      a: make((o) => (this.heart(h.id, o), true), 0.012, 0),
      b: make((o) => {
        if (!this.hoop) return false;
        o.copy(this.hoop);
        return true;
      }, 0.009, 0.08),
    };
    void dt;
  }

  /** `dt` is the world's time; `real` is everybody else's. */
  update(world: World, dt: number, real: number, cam: THREE.Vector3): void {
    this.t += real;
    this.now = world.t;
    // Once she is through the gate she is going after him, and there is nothing left to hold her there.
    const h = world.heroes[0];
    if (this.bond && world.country?.open && h && Math.hypot(h.pos.x, h.pos.z) > world.radius + 0.4) {
      this.drop(this.bond, false);
      this.bond = null;
    }
    this.knots(world, real, cam);
    this.lookers(world, real);
    this.watched(world);
    this.rose(world);
    this.floss.eye.copy(cam);
    this.floss.near.value.set(this.staged ? 0.5 : 1.7, this.staged ? 1.3 : 4.4);
    this.floss.update(dt > 0 ? Math.max(dt, real * 0.4) : 0);
  }

  clear(): void {
    this.floss.clear();
    this.from.clear();
    this.tie.clear();
    this.watching.clear();
    this.sewn.clear();
    this.look = null;
    this.bond = this.seen = null;
    for (const t of this.tied) {
      t.id = null;
      t.grown = false;
      t.ring.clear();
    }
    for (const s of this.signs.values()) s.e.clear();
    for (const m of this.marks.values()) m.e.clear();
  }
}
