// Gold thread is belief, and nothing else in the world is that colour. It runs from the eyes of whoever
// believes her, jumps from one of them to the next, and is tied in a knot wherever a lie is possible. Red
// running stitch is the reason why: it joins her to whatever she is being taken for.

import * as THREE from 'three';
import { ROAD } from '../sim/bonfire.ts';
import { RIVAL, swornTo } from '../sim/fair.ts';
import { bodies, bodyBy } from '../sim/powers.ts';
import { TURNING } from '../sim/town.ts';
import type { PartId, Person, SimEvent, World } from '../sim/types.ts';
import type { P3 } from '../sculpt/shape.ts';
import { clamp, smooth, wrap } from '../sim/vec.ts';
import { idOf } from '../sim/souls.ts';
import type { FolkActor, HeroActor } from './act.ts';
import type { Body } from './body.ts';
import { Floss, type Strand } from './floss.ts';
import { hash } from './noise.ts';
import { tint } from './palette.ts';
import { GOLD_LAYER } from './set.ts';
import type { Rgb } from './stitch.ts';
import { BONE } from '../sculpt/rig.ts';
import { EDGE, GOLD, Ties, reel, type Holds } from './ties.ts';

const V = THREE.Vector3;

const BRIGHT: Rgb = tint('goldPale', 1.5);

/** How many people's eyes it is on the end of, at a gate. */
const WATCHERS = 10;
/** Where her heart is, before she has moved. */
const HEART: P3 = [0.05, 1.215, 0.215];

export class Gold implements Holds {
  readonly group = new THREE.Group();
  readonly floss = new Floss();
  /** Where to stand, for each pair of eyes there is to see it. */
  readonly ties: Ties[] = [];
  private readonly folk: FolkActor[];
  private readonly heroes: HeroActor[];
  /** Somebody else who is her. */
  rival: HeroActor | null = null;
  private whose(hero: number): HeroActor | undefined {
    return hero === RIVAL ? (this.rival ?? undefined) : this.heroes[hero];
  }
  /** Whom each of a crowd that has been asked to choose has chosen. */
  private readonly sworn = new Map<number, { to: number; s: Strand }>();
  /** Threads from believers, by person. */
  private readonly from = new Map<number, Strand>();
  /** From the lamp to whoever is standing in front of it. */
  private readonly tie = new Map<number, Strand>();
  private t = 0;
  /** While somebody is looking at her and nobody is looking for anywhere to stand. */
  staged = false;

  constructor(folk: FolkActor[], heroes: HeroActor[]) {
    this.folk = folk;
    this.heroes = heroes;
    for (const m of [this.floss.mesh, this.floss.needles]) {
      this.group.add(m);
      m.layers.set(GOLD_LAYER);
    }
    this.another();
  }

  /** Somebody else is going to be looking. */
  another(): void {
    const t = new Ties(this, this.ties.length === 0 ? 0 : 1, this.ties[0]);
    this.ties.push(t);
    this.group.add(t.group);
  }

  eyes(id: number, out: THREE.Vector3): THREE.Vector3 {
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
  heart(hero: number, out: THREE.Vector3): THREE.Vector3 {
    const a = this.whose(hero);
    return a ? a.body.point(BONE.chest, HEART[0], HEART[1], HEART[2], out) : out;
  }

  /** How many are holding on to each hero, and how many petals there are to show for it. */
  private readonly sure = new Map<number, number>();
  private readonly sewn = new Map<number, number>();

  /** A rose, with a petal in it for everybody who believes her. */
  private rose(world: World): void {
    for (const h of bodies(world)) {
      let n = this.bond ? 5 : 0;
      if (world.rival) for (const { to } of this.sworn.values()) n += to === h.id ? 1 : 0;
      else for (const p of world.people) if (p.belief?.hero === h.id) n++;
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
        const a = this.whose(hero);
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
      const h = p?.belief ? bodyBy(world, p.belief.hero) : null;
      if (!p || !h) return;
      if (e.from !== null) this.leap(e.from, e.who);
      // Where there are two of her, they are all holding on to one or the other already.
      if (world.rival) return;
      this.believe(p, h.id, e.from !== null ? 0.2 : 0);
    } else if (e.type === 'doubt') {
      const s = this.from.get(e.who);
      if (s) reel(s, e.who, e.told, this);
      this.from.delete(e.who);
    } else if (e.type === 'rout') {
      const s = this.from.get(e.who);
      if (s) reel(s, e.who, true, this);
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

  /** Ten people, and two of her. */
  private swear(world: World): void {
    if (!world.rival && this.sworn.size === 0) return;
    for (const p of world.people) {
      // From outside the wall there is nothing to see but wall.
      const want = world.fair?.part === 'road' ? null : swornTo(world, p);
      const had = this.sworn.get(p.id);
      if (had ? had.to === want : want === null) continue;
      if (had) reel(had.s, p.id, false, this);
      if (want === null) this.sworn.delete(p.id);
      else this.sworn.set(p.id, { to: want, s: this.holdOn(p, want, had ? 0.2 : 0.04 * (p.id % 5)) });
    }
  }

  /** And they go on holding it, whether anybody is shouting or not. */
  private holdOn(p: Person, hero: number, wait: number): Strand {
    let t = -wait;
    let sure = 0.5;
    const seed = hash(p.id * 3 + 1);
    return this.floss.add({
      width: 0.0135,
      color: GOLD,
      glow: 0.5,
      loose: 0.05,
      head: 0,
      needle: true,
      live: (q, dt) => {
        t += dt;
        this.eyes(p.id, q.a);
        this.heart(hero, q.b);
        q.b.y += (seed - 0.5) * 0.06;
        // Tight while somebody is being magnificent. The rest of the time they have hold of it, that's all.
        sure += ((p.belief ? 1 : 0.55) - sure) * (1 - Math.exp(-dt * 4));
        const d = q.a.distanceTo(q.b);
        q.c.lerpVectors(q.a, q.b, 0.5);
        q.c.y -= 0.05 * d + (1 - sure) * 0.6 * Math.min(1, d / 4);
        q.loose = 0.04 + (1 - sure) * 0.2;
        q.head = this.staged && d < 1.2 ? 0 : smooth(clamp(t / 0.3, 0, 1));
        const news = Math.exp(-Math.max(0, t - 0.3) * 1.7);
        q.pulse = t < 0.9 ? t / 0.55 : -9;
        q.glow = 0.08 + 0.6 * news + 0.1 * sure;
        q.width = 0.0085 + 0.005 * news + 0.002 * sure;
        return true;
      },
    });
  }

  /** A thread from somebody's eyes to her. */
  private believe(p: Person, hero: number, wait: number): void {
    const old = this.from.get(p.id);
    if (old) reel(old, p.id, false, this);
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
        const h = bodyBy(world, hero);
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

  private whom = 0;
  private watched(world: World): void {
    const b = world.country?.town.becoming ?? null;
    const h = world.heroes[b?.hero ?? 0];
    const since = b ? b.t - (b.gate ? TURNING.first : TURNING.sudden) : -1;
    if (world.phase !== 'gate' || !b || !h || since < 0.1 || b.asked) {
      for (const [who, s] of this.watching) reel(s, who, false, this);
      this.watching.clear();
      return;
    }
    // With two of them it is one after the other, and everybody looks round.
    if (this.whom !== h.id) for (const [who, s] of this.watching) reel(s, who, false, this);
    if (this.whom !== h.id) this.watching.clear();
    this.whom = h.id;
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
  private bound = 0;

  private bind(world: World, who: number): void {
    const p = world.people[who];
    // Whichever of them he is looking up at.
    const h = p && [...world.heroes].sort((a, b) => Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) - Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z))[0];
    if (!p || !h) return;
    this.bound = h.id;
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

  /** `dt` is the world's time; `real` is everybody else's. */
  update(world: World, dt: number, real: number, cams: readonly THREE.Vector3[]): void {
    this.t += real;
    this.now = world.t;
    // Once she is through the gate she is going after him, and there is nothing left to hold her there.
    const h = world.heroes[this.bound] ?? world.heroes[0];
    if (this.bond && world.country?.open && h && Math.hypot(h.pos.x, h.pos.z) > world.radius + 0.4) {
      this.drop(this.bond, false);
      this.bond = null;
    }
    this.ties.forEach((t, i) => {
      t.staged = this.staged;
      t.update(world, dt, real, cams[i] ?? (cams[0] as THREE.Vector3));
    });
    this.watched(world);
    this.swear(world);
    this.rose(world);
    this.floss.eye.copy(cams[0] as THREE.Vector3);
    this.floss.near.value.set(this.staged ? 0.5 : 1.7, this.staged ? 1.3 : 4.4);
    this.floss.update(dt > 0 ? Math.max(dt, real * 0.4) : 0);
  }

  clear(): void {
    this.floss.clear();
    this.from.clear();
    this.tie.clear();
    this.watching.clear();
    this.sworn.clear();
    this.sewn.clear();
    this.bond = this.seen = null;
    for (const t of this.ties) t.clear();
  }
}
