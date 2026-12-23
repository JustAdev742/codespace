// Gold thread is belief, and nothing else in the world is that colour. It runs from the eyes of whoever
// believes her, jumps from one of them to the next, and is tied in a knot wherever a lie is possible.

import * as THREE from 'three';
import { preview } from '../sim/belief.ts';
import { knotFor } from '../sim/knots.ts';
import { shadowOnWall } from '../sim/glimpse.ts';
import type { CryId, Hero, Knot, Person, SimEvent, World } from '../sim/types.ts';
import { clamp, flat, forward, smooth } from '../sim/vec.ts';
import type { FolkActor, HeroActor } from './act.ts';
import { emblem, groundKnot } from './emblems.ts';
import { Floss, type Strand } from './floss.ts';
import { hash } from './noise.ts';
import { tint } from './palette.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { Embroidery, type Pattern, type Rgb } from './stitch.ts';
import { BONE } from '../sculpt/rig.ts';

const V = THREE.Vector3;

const GOLD: Rgb = tint('gold', 1.5);
const BRIGHT: Rgb = tint('goldPale', 1.5);
const PALE: Rgb = tint('goldPale', 0.9);

/** One knot on the ground with its flag above it. Kept and used again. */
interface Tied {
  rig: Rig;
  ring: Embroidery;
  flagRig: Rig;
  flags: Partial<Record<CryId, Embroidery>>;
  id: number | null;
  hero: number;
  cry: CryId;
  pos: THREE.Vector3;
  stalk: Strand | null;
  /** 0 to 1: how much she is standing on it. */
  held: number;
  up: number;
  age: number;
}

const PER_HERO = 5;

export class Gold {
  readonly group = new THREE.Group();
  readonly floss = new Floss();
  private readonly tied: Tied[] = [];
  private readonly patterns = new Map<CryId, Pattern>();
  private readonly ringPattern = groundKnot();
  private readonly folk: FolkActor[];
  private readonly heroes: HeroActor[];
  /** Threads from believers, by person. */
  private readonly from = new Map<number, Strand>();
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
    this.group.add(this.floss.mesh);
    this.floss.mesh.layers.set(GOLD_LAYER);
  }

  private sheet(cry: CryId): Pattern {
    let p = this.patterns.get(cry);
    if (!p) this.patterns.set(cry, (p = emblem(cry)));
    return p;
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
      this.tied.push({ rig, ring: this.make(this.ringPattern, rig), flagRig: new Rig([[0, 0, 0]]), flags: {}, id: null, hero: 0, cry: 'fire', pos: new V(), stalk: null, held: 0, up: 0, age: 0 });
    }
    // One of each picture; a slot that needs another makes its own.
    this.tied.forEach((t, i) => this.flag(t, (['fire', 'wings', 'horns', 'giant', 'arms', 'crows'] as const)[i % 6] as CryId));
  }

  private flag(t: Tied, cry: CryId): Embroidery {
    let e = t.flags[cry];
    if (!e) {
      // Borrow one that nobody is using.
      for (const o of this.tied) {
        const spare = o.flags[cry];
        if (o !== t && spare && !(o.id !== null && o.cry === cry) && !spare.group.visible) {
          delete o.flags[cry];
          spare.hang(t.flagRig.skeleton);
          return (t.flags[cry] = spare);
        }
      }
      e = this.make(this.sheet(cry), t.flagRig);
      t.flags[cry] = e;
    }
    return e;
  }

  private eyes(id: number, out: THREE.Vector3): THREE.Vector3 {
    const f = this.folk[id];
    if (!f) return out;
    f.body.joint(BONE.eyeL, out);
    return out.add(f.body.joint(BONE.eyeR, this.spare)).multiplyScalar(0.5);
  }

  private heart(hero: number, out: THREE.Vector3): THREE.Vector3 {
    const a = this.heroes[hero];
    return a ? a.body.joint(BONE.chest, out) : out;
  }

  /** Where, in the world, the thing she is being taken for is. */
  private behind(world: World, h: Hero, prop: string, out: THREE.Vector3): THREE.Vector3 {
    const p = world.props.find((q) => q.id === prop);
    if (!p) return out.set(h.pos.x, h.pos.y + 1, h.pos.z);
    // To the middle of it, or to the fork, if it is a tree: a thread has to be tied to something.
    if (p.shape === 'standing') return out.set(p.x, p.y + (p.cry === 'horns' ? p.y0 + 0.05 : (p.y0 + p.y1) * 0.46), p.z);
    if (p.shape === 'sky') {
      const f = forward(p.az);
      return out.set(h.pos.x + f.x * 70, h.pos.y + 1.4 + Math.tan(p.el) * 70, h.pos.z + f.z * 70);
    }
    const s = shadowOnWall(p, h.pos.x, h.pos.z);
    return s ? out.set(s.x, p.y + 0.8 * s.grow, s.z) : out.set(p.wall.x, p.y + 2, p.wall.z);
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
      if (s) this.drop(s, e.told);
      this.from.delete(e.who);
    } else if (e.type === 'rout') {
      const s = this.from.get(e.who);
      if (s) this.drop(s, true);
      this.from.delete(e.who);
    } else if (e.type === 'cry') {
      this.fasten(world, e.hero, e.shouter, e.prop);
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
        return t < 0.82;
      },
    });
  }

  /** A thread from somebody's eyes to her. */
  private believe(p: Person, hero: number, wait: number): void {
    const old = this.from.get(p.id);
    if (old) this.drop(old, false);
    let t = -wait;
    const seed = hash(p.id * 3 + 1);
    const s = this.floss.add({
      width: 0.0135,
      color: GOLD,
      glow: 0.55,
      loose: 0.05,
      head: 0,
      live: (q, dt) => {
        t += dt;
        this.eyes(p.id, q.a);
        this.heart(hero, q.b);
        q.b.y += (seed - 0.5) * 0.34;
        q.c.lerpVectors(q.a, q.b, 0.5);
        // Taut when they are sure of it, and slacker as they begin to wonder.
        const sure = p.belief ? clamp((p.belief.until - this.now) / 2.4, 0, 1) : 0;
        const d = q.a.distanceTo(q.b);
        q.c.y -= 0.05 * d + (1 - sure) * 0.75 * Math.min(1, d / 4);
        q.loose = 0.05 + (1 - sure) * 0.5;
        q.head = smooth(clamp(t / 0.26, 0, 1));
        q.pulse = (this.t * 0.55 + seed * 3) % 1.6;
        q.glow = 0.22 + 0.42 * sure;
        return true;
      },
    });
    this.from.set(p.id, s);
  }

  /** Eye, hero, fire: the one line that explains everything. */
  private fasten(world: World, hero: number, who: number, prop: string): void {
    const old = this.tie.get(hero);
    if (old) this.drop(old, false);
    const end = new V();
    const h = world.heroes.find((q) => q.id === hero) as Hero;
    this.behind(world, h, prop, end);
    let t = 0;
    const s = this.floss.add({
      width: 0.026,
      color: BRIGHT,
      glow: 0.95,
      loose: 0.02,
      head: 0,
      live: (q, dt) => {
        t += dt;
        this.heart(hero, q.a);
        q.b.copy(end);
        q.c.lerpVectors(q.a, q.b, 0.5);
        const moon = end.y > 9;
        const fade = clamp((t - 1.5) / 2.2, 0, 1);
        q.c.y -= moon ? 0 : 0.035 * q.a.distanceTo(q.b) + fade * 0.5;
        q.head = smooth(clamp(t / 0.16, 0, 1));
        q.pulse = 1 - clamp(t / 0.5, 0, 1.4);
        q.glow = 0.95 - 0.35 * smooth((t - 0.2) / 0.6) - fade * 0.25;
        q.width = 0.026 - fade * 0.013;
        // Nobody can hold on to the moon for long.
        if (moon) q.tail = smooth((t - 1.3) / 1.1);
        return true;
      },
    });
    this.tie.set(hero, s);
    void who;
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
      va.y -= 5.5 * dt;
      vb.y -= 4 * dt;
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
      q.glow *= Math.exp(-dt * 2.6);
      q.pulse = -9;
      q.tail = Math.min(q.head, q.tail + dt * 0.55 * Math.max(0, t - 0.35) * 2);
      return q.tail < q.head - 0.01 && t < 2.4;
    };
  }

  private now = 0;
  private readonly spare = new V();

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
      slot.flags[slot.cry]?.clear();
      slot.id = id;
      slot.hero = h.id;
      slot.cry = k.cry;
      slot.pos.set(k.pos.x, k.pos.y, k.pos.z);
      slot.held = 0;
      slot.age = 0;
      slot.stalk = null;
    }
    const at = new V();
    for (const t of this.tied) {
      const it = t.id !== null ? live.get(t.id) : null;
      t.age += dt;
      const h = it?.h ?? null;
      const near = h ? flat(h.pos, t.pos) : 99;
      const on = h !== null && knotFor(h)?.id === t.id;
      t.held += ((on ? 1 : 0) - t.held) * (1 - Math.exp(-dt * 12));
      if (it) t.pos.lerp(at.set(it.k.pos.x, it.k.pos.y, it.k.pos.z), 1 - Math.exp(-dt * 14));
      const beat = 1 + 0.035 * Math.sin(this.t * 3.1 + t.pos.x) * (1 - t.held);
      // It draws tight round her feet.
      const size = 1.12 * beat * (1 - 0.13 * t.held);
      t.rig.at(0).makeRotationY(this.t * 0.16 + t.pos.z).scale(at.set(size, 1, size)).setPosition(t.pos.x, t.pos.y + 0.015, t.pos.z);
      t.ring.glow.value = 0.5 + 0.55 * t.held + 0.15 * Math.sin(this.t * 3.1 + t.pos.x);
      t.ring.update(dt, it ? 1 : 0, 3.2, 2.2);

      // The flag: a scrap of cloth on a gold thread, high enough to be seen over a crowd.
      const flag = this.flag(t, t.cry);
      const d = Math.hypot(cam.x - t.pos.x, cam.z - t.pos.z);
      // Never smaller than can be made out, never so big it hides the person it is for.
      const wide = clamp(d * 0.062, 0.42, 1.25) * (1 - 0.25 * smooth((3.4 - near) / 2));
      const up = 2.25 + wide * 0.62 + 0.06 * Math.sin(this.t * 1.7 + t.pos.z * 3);
      // Out of the way when she is under it, and when it would hang right in front of whoever is looking.
      const gone = Math.max(smooth((2.6 - near) / 1.2), smooth((4.6 - d) / 1.3));
      t.up += (up - t.up) * (1 - Math.exp(-dt * (t.age < 0.1 ? 60 : 8)));
      const yaw = Math.atan2(cam.x - t.pos.x, cam.z - t.pos.z) + 0.1 * Math.sin(this.t * 1.1 + t.pos.x);
      const e = new THREE.Euler(-0.05 + 0.05 * Math.sin(this.t * 1.9), yaw, 0.045 * Math.sin(this.t * 1.4 + t.pos.x), 'YXZ');
      t.flagRig.at(0).makeRotationFromEuler(e).scale(at.set(wide, wide, wide)).setPosition(t.pos.x, t.pos.y + t.up, t.pos.z);
      flag.glow.value = 0.95;
      // It goes up and away as she steps in: nothing may hang over her while she is being looked at.
      flag.rise.value = 2.4;
      flag.update(dt, it && gone < 0.5 && !this.staged ? 1 : 0, 3.4, this.staged ? 90 : 7);
      t.ring.group.visible = t.ring.group.visible && !(this.staged && t.held < 0.4);
      if (this.staged) flag.group.visible = false;
      for (const [cry, f] of Object.entries(t.flags) as [CryId, Embroidery][]) if (cry !== t.cry) f.update(dt, 0, 1, 3);
      if (it && !t.stalk) {
        const born = this.t;
        const own = t.id;
        t.stalk = this.floss.add({
          width: 0.012,
          color: GOLD,
          glow: 0.6,
          loose: 0.12,
          head: 0,
          live: (s) => {
            const here = t.id === own;
            const g = smooth(clamp((this.t - born) / 0.3, 0, 1));
            const top = t.up - wideOf(t) * 0.5;
            s.a.set(t.pos.x, t.pos.y + 0.03, t.pos.z);
            s.b.set(t.pos.x, t.pos.y + top, t.pos.z);
            s.c.set(t.pos.x + 0.05 * Math.sin(this.t * 1.3 + t.pos.z), t.pos.y + top * 0.5, t.pos.z + 0.05 * Math.cos(this.t * 1.1));
            s.head = here ? Math.min(g, this.staged ? 0 : 1 - (flag.cover > 0.02 ? 0 : 1)) : s.head;
            if (!here) s.tail = Math.min(1, s.tail + dt * 3);
            s.pulse = (this.t * 0.8 + t.pos.x) % 1.5;
            return here || s.tail < s.head;
          },
        });
      }
      if (!it) t.stalk = null;
    }
  }

  /** While she stands on a knot: a thread from the one who would see it. */
  private lookers(world: World, dt: number): void {
    const h = world.heroes[0];
    if (!h) return;
    const seen = !h.cry || h.ring ? preview(world, h) : null;
    const who = seen && (h.state === 'move' || h.state === 'ring' || h.state === 'air') ? seen.who.id : null;
    if (this.look && this.look.who !== who) {
      this.drop(this.look.a, false);
      this.drop(this.look.b, false);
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
    this.knots(world, real, cam);
    this.lookers(world, real);
    this.floss.update(dt > 0 ? Math.max(dt, real * 0.4) : 0);
  }

  clear(): void {
    this.floss.clear();
    this.from.clear();
    this.tie.clear();
    this.look = null;
    for (const t of this.tied) {
      t.id = null;
      t.stalk = null;
      t.ring.clear();
      for (const f of Object.values(t.flags)) f.clear();
    }
  }
}

const wideOf = (t: Tied): number => t.flagRig.at(0).elements[1] !== undefined ? Math.hypot(t.flagRig.at(0).elements[4] ?? 0, t.flagRig.at(0).elements[5] ?? 0, t.flagRig.at(0).elements[6] ?? 0) : 0.6;
