// What the valley says she is, for as long as it goes on saying it. A Cry is everybody's at once and gone in
// nine seconds; this is worn to breakfast. Whichever pieces a field has already made of her are in `told.ts`.
// The rest are here: each hangs on bones of its own, and gives, or trails, or goes on wagging after she has stopped.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { scaleOf } from '../sim/sayings.ts';
import type { Saying, Size, ThingId } from '../sim/tale.ts';
import { TURNING } from '../sim/town.ts';
import type { Hero, PartId, World } from '../sim/types.ts';
import { OUT } from '../sim/valley.ts';
import { clamp, lerp, smooth, wrap } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { hash, noise3 } from './noise.ts';
import { CLOUD, CLOUD_X, CLOUD_Z, DROPS, FOLD, FOLDS, HALO, PRINTS, SLIPPED, STONE, TURNIP, WOLF, dance, dead, frost, gold, green, honest, nightfall, pinch, rain, tail, turnip, wolf } from './more.ts';
import { night } from './paint.ts';
import { tint } from './palette.ts';
import { CLIMBS, FISH, RINGS, SEAM, SEAMS, WAVES, bull, church, climb, ends, goat, grip, halfOf, hooves, hot, king, river, seam, strides, unseen, type Fitting, type Piece } from './pieces.ts';
import { Rig } from './rig.ts';
import type { Shadow } from './shadow.ts';
import { Embroidery, type Pattern } from './stitch.ts';
import type { Yarns } from './yarn.ts';

const V = THREE.Vector3;
const M = THREE.Matrix4;
const Q = THREE.Quaternion;
const UP = new V(0, 1, 0);
const ACROSS = new V(1, 0, 0);
const NOWHERE: P3 = [0, 0, 0];

/** Those that only a town can put on her. */
export type Own = Exclude<ThingId, 'fire' | 'wings' | 'arms' | 'giant' | 'crows' | 'iron' | 'ghost' | 'twin'>;
export const OWN: readonly Own[] = [
  'goat', 'bull', 'king', 'grip', 'hot', 'church', 'river', 'strides', 'hooves', 'unseen',
  'turnip', 'honest', 'green', 'gold', 'pinch', 'tail', 'rain', 'frost', 'dance', 'dead', 'night', 'wolf',
];
/** Everything that has to be sewn for her: those, the road behind the boots, the way it all gets on to her, and what is left when somebody forgets. */
export type Cut = Own | 'seam' | 'climb' | `no ${PartId}` | `${Own} ${Side}`;
export type Side = 'left' | 'right';
const SIDES: readonly Side[] = ['left', 'right'];
const sideOf = (c: Cut): Side | null => (c.endsWith(' left') ? 'left' : c.endsWith(' right') ? 'right' : null);
export const CUTS: readonly Cut[] = [...OWN, 'seam', 'climb', 'no head', 'no hands', 'no back', 'no feet', 'no shadow'];
export const isOwn = (t: ThingId): t is Own => (OWN as readonly ThingId[]).includes(t);

/** The other storyteller's thread. Nobody in this valley dyes green but the inn. */
export const BORROWED = tint('moss', 2.4);

/** How long it takes to go on, from the root of it to the tip: it is done when the bar is. */
export const SEWS = 1.3;
/** What there was on her head for as long as it took somebody to blink. */
const ONCE = { thing: 'goat', part: 'head', size: 2, mood: 'plain', lent: null, touched: false, town: '', tale: '' } as unknown as Saying;

/** A thing on her, as a town would have it. */
export interface Worn {
  /** How much of it there ought to be. */
  to: number;
  /** How big, and how strong: about a half for the thing itself. */
  k: number;
  size: Size;
}

/** How far up her arms the heat has got; and how little of her there is to be seen. */
const ARMS_UP = [0, 0.4, 0.62, 0.84, 1] as const;
const THIN = [0, 0.42, 0.6, 0.72, 0.8] as const;

/** How long a stitch lasts in a public road. */
const STAYS = 2.7;

export const mightOfSize = (s: Size): number => [0, 0.2, 0.5, 0.8, 1.05][s] as number;
/** And how big it is, beside the one they would shout about: she can have a sparrow's wings, or a barn door's. */
export const swellOf = (s: Size): number => [0, 0.66, 0.97, 1.16, 1.38][s] as number;

interface Made {
  e: Embroidery;
  rig: Rig;
  piece: Fitting;
  /** Where the joints were of whoever it was cut for. */
  rest: readonly P3[];
  /** Where the end of each thing that swings has got to, and how fast it is going. */
  at: (THREE.Vector3 | null)[];
  v: THREE.Vector3[];
  big: number;
  fresh: boolean;
}

/** Something there is only a pair of, when there are two people it might belong to: how big each side of it is on this one of them. */
export interface Halves {
  s: Saying;
  left: number;
  right: number;
  /** The one that is to come, for its shadow to come first. */
  next: Side;
}

/** Puts on it whatever they think of it, and whoever's it was. */
export function dye(e: Embroidery, s: Saying | null): void {
  e.mood.value = s?.mood === 'sour' ? -1 : s?.mood === 'sweet' ? 1 : 0;
  if (s?.lent) e.lent.value.set(BORROWED[0], BORROWED[1], BORROWED[2], 1);
  else e.lent.value.w = 0;
}

const FITTED: ReadonlySet<string> = new Set(['climb', 'hot', 'unseen', 'green', 'gold']);
/** Those that nobody can see on a wall: they are lying down, or there is nothing to them. */
const FLAT: ReadonlySet<string> = new Set(['unseen', 'river', 'seam', 'climb', 'frost', 'night']);
/** How long the ground remembers. */
const THAWS = 6.5;

export class Legend {
  readonly group = new THREE.Group();
  readonly made = new Map<Cut, Made>();
  private readonly body: Body;
  private readonly her: Puppet;
  private readonly layer: number;
  private readonly rest: readonly P3[];
  private readonly yarns: Yarns;
  private clock = 0;
  /** What is on its way: its shadow has got here first. */
  private readonly dark = new Map<ThingId, number>();
  /** Where the water has got to, a little after her. */
  private readonly wet = new V();
  /** How far back it has drawn. */
  private apart = 0;
  /** How much of the floor there is for it to be on. */
  private roomy = 1;
  /** How much of her there isn't. */
  thin = 0;
  /** How hot her hands are, and where, for lighting things with. */
  heat = 0;
  /** The road behind her: each stitch of it, where it goes in and where it comes out, and how long ago. */
  private readonly road = Array.from({ length: SEAMS }, () => ({ a: new V(), b: new V(), t: 99 }));
  private next = 0;
  private readonly trod = new V(0, -99, 0);

  /** Something behind her would like it known that it is there. */
  private swish = 0;
  /** How far round it has gone; and how far down over her eyes. */
  private spun = 0;
  private slip = 0;
  /** Where it has got to, for whatever comes along after her and has its own ideas about how fast. */
  private readonly over = new V();
  private heading = 0;
  /** Which way the water is not going. */
  private bound: number | null = null;
  private vane = 0;
  private hop = 0;
  private readonly folds = Array.from({ length: FOLDS }, () => new V());
  private readonly prints = Array.from({ length: PRINTS }, () => ({ at: new V(), yaw: 0, t: 99 }));
  private print = 0;
  private readonly beast = { at: new V(), yaw: 0, speed: 0, stride: 0, still: 0, sat: 0 };
  private readonly shadow: Shadow;
  /** Whoever these were sewn for in the first place, if it wasn't her. */
  private readonly like: Legend | null;
  /** Whether this is somebody else altogether, and not only another of the same. */
  private readonly other: boolean;
  /** Not all of it is hers. */
  halves: Halves | null = null;
  private halved: Own | null = null;

  constructor(made: Puppet, body: Body, layer: number, yarns: Yarns, shadow: Shadow, like: Legend | null = null, other = false) {
    this.her = made;
    this.like = like;
    this.other = other;
    this.shadow = shadow;
    this.body = body;
    this.layer = layer;
    this.yarns = yarns;
    this.rest = made.rest.joint;
  }

  /** How thick whatever she is made of is, if it isn't clay. */
  private thick = 0;
  thicken(by: number): void {
    if (this.thick === by) return;
    this.thick = by;
    const was = this.made.get('unseen');
    if (was) this.group.remove(was.e.group);
    this.made.delete('unseen');
  }

  /** Sews one of them, if nobody has yet. It takes a moment. */
  ready(what: Cut): Made {
    const had = this.made.get(what);
    if (had) return had;
    const { her, rest } = this;
    // What is sewn straight on to somebody has to be cut to fit them.
    const lent = this.other && FITTED.has(what) ? undefined : this.like?.ready(what);
    const cut: Record<Own | 'seam' | 'climb', () => Piece> = {
      goat, bull, king, church, river, seam,
      climb: () => climb(her.skin, rest),
      grip: () => grip(rest),
      hot: () => hot(her.skin, rest),
      strides: () => strides(rest),
      hooves: () => hooves(rest),
      unseen: () => (this.thick > 0 ? unseen(her.far ?? her.skin, rest, this.thick) : unseen(her.shade, rest)),
      turnip, honest, tail, rain, dead, wolf,
      night: nightfall,
      green: () => green(her.skin, rest),
      gold: () => gold(her.skin, rest),
      pinch: () => pinch(rest),
      frost: () => frost(rest),
      dance: () => dance(rest),
    };
    const side = sideOf(what);
    const { pattern, ...p }: { pattern: Pattern | Embroidery } & Fitting = lent
      ? { ...lent.piece, pattern: lent.e }
      : side ? halfOf(cut[what.split(' ')[0] as Own](), side === 'left' ? 1 : -1) : what in cut ? cut[what as Own | 'seam' | 'climb']() : ends(what.slice(3) as PartId, rest);
    const rig = new Rig(p.joints);
    const e = new Embroidery(pattern, rig.skeleton, this.layer, { again: this.other, shadow: !FLAT.has(what), loose: isOwn(what as ThingId) ? 14 : 0, shade: this.shadow });
    if (what === 'hot') e.sheen.value = 0.3;
    if (what === 'gold') e.sheen.value = 1.15;
    this.yarns.watch(e, 1);
    this.group.add(e.group);
    // What was cut for somebody else goes on wherever theirs would have been: a hat is for a head, however low down that is.
    const m: Made = { e, rig, piece: p, rest: lent ? lent.rest : rest, at: p.tip.map((t) => (t ? new V() : null)), v: p.tip.map(() => new V()), big: 1, fresh: true };
    this.made.set(what, m);
    return m;
  }

  /** One of them as it would be if she had it on, for somebody who thought she had. */
  as(what: Own): Embroidery {
    const m = this.ready(what);
    [m.big, m.fresh] = [1, true];
    this.hang(m, 0, 0, 1);
    m.e.skeleton.update();
    m.fresh = false;
    return m.e;
  }

  /** Somebody's shadow has grown something, and nobody has noticed yet but the smallest of them. */
  shade(thing: ThingId): void {
    this.dark.set(thing, 0);
    if (thing === 'hooves') this.swish = 2.6;
    if (isOwn(thing)) this.ready(thing);
  }

  /** She has put a foot down. If they are those boots, that is the end of one stitch and the beginning of another. */
  plant(x: number, y: number, z: number): void {
    const cold = this.made.get('frost');
    if (cold && cold.e.cover > 0.35) {
      const p = this.prints[this.print] as (typeof this.prints)[number];
      this.print = (this.print + 1) % PRINTS;
      p.at.set(x, y, z);
      [p.yaw, p.t] = [this.body.yaw, 0];
    }
    const boots = this.made.get('strides');
    const far = Math.hypot(this.trod.x - x, this.trod.z - z);
    if (boots && boots.e.cover > 0.4 && far > 0.45 && far < 8 && Math.abs(y - this.trod.y) < 0.8) {
      const s = this.road[this.next] as (typeof this.road)[number];
      this.next = (this.next + 1) % SEAMS;
      const to = new V(x, y, z);
      s.a.lerpVectors(this.trod, to, 0.13);
      s.b.lerpVectors(this.trod, to, 0.87);
      s.t = 0;
    }
    this.trod.set(x, y, z);
  }

  /** How much of its shadow there is. */
  dusk(thing: ThingId): number {
    return this.dark.get(thing) ?? 0;
  }

  /** All of it is here now, and has a shadow of its own. */
  caught(thing: ThingId): void {
    this.dark.delete(thing);
  }

  begin(): void {
    this.dark.clear();
    for (const m of this.made.values()) {
      m.e.clear();
      m.fresh = true;
    }
    this.thin = this.heat = this.spun = this.slip = 0;
    this.bound = null;
    for (const s of this.road) s.t = 99;
    for (const p of this.prints) p.t = 99;
  }

  /** What is said of her here, and whether it is out just now. `only`: the one thing her shadow is to be about, if there is one. */
  update(world: World, h: Hero, dt: number, gaps: readonly PartId[], only: ThingId | null, glimpsed = false): void {
    this.clock += dt;
    for (const [t, k] of this.dark) this.dark.set(t, Math.min(1, k + dt / 0.8));
    const lash = 1 + 0.1 * Math.min(6, Math.hypot(h.vel.x, h.vel.z));
    for (const s of h.said) if (isOwn(s.thing)) this.ready(s.thing);
    if (glimpsed) this.ready('goat');
    if (h.said.some((s) => s.thing === 'strides')) this.ready('seam');
    for (const p of gaps) this.ready(`no ${p}`);
    const { halves } = this;
    const of = halves && isOwn(halves.s.thing) ? halves.s.thing : null;
    if (halves && of) for (const d of SIDES) if (halves[d] > 0 || (halves.next === d && this.dark.has(of))) this.ready(`${of} ${d}`);
    // It is all hers now, and there is nothing to be seen where it was joined.
    if (this.halved && !of && h.said.some((s) => s.thing === this.halved)) {
      this.ready(this.halved).e.stand();
      for (const d of SIDES) this.made.get(`${this.halved} ${d}`)?.e.clear();
    }
    this.halved = of;
    // Up her arms first, in front of everybody, from the moment her shadow has something to say.
    const b = world.phase === 'gate' ? (world.country?.town.becoming ?? null) : null;
    const start = b ? (b.gate ? TURNING.first : TURNING.sudden) : 0;
    const up = b !== null && b.said.length > 0 && b.t > start - 0.12 && b.t < start + (b.said.length - 1) * TURNING.each + TURNING.lag + 1.0;
    if (up) this.ready('climb');
    const top = b?.said[clamp(Math.floor((b.t - start + 0.5) / TURNING.each), 0, b.said.length - 1)]?.part === 'head';
    this.swish = Math.max(0, this.swish - dt);
    let thin = 0;
    this.heat = 0;
    for (const [id, m] of this.made) {
      const side = sideOf(id);
      if (side) {
        this.half(m, of !== null && id.startsWith(of) ? halves : null, side, dt, lash);
        continue;
      }
      if (id === of) {
        if (m.e.cover > 0) m.e.clear();
        m.fresh = true;
        continue;
      }
      const once = id === 'goat' && !h.said.some((d) => d.thing === id) && (glimpsed || (world.first !== null && m.e.cover > 0));
      const s = h.said.find((d) => d.thing === id) ?? (once && glimpsed ? ONCE : null);
      if (id === 'climb') {
        m.e.aside = 0;
        m.e.update(dt, up ? (top ? 1 : CLIMBS) : 0, 0.95, 0.42, lash);
        if (m.e.group.visible) this.hang(m, dt, 0, 1);
        continue;
      }
      if (id === 'seam') {
        this.trail(m, dt, h.said.find((d) => d.thing === 'strides') ?? null);
        continue;
      }
      const gone = id.startsWith('no ');
      const to = s ? (id === 'hot' ? (ARMS_UP[s.size] as number) : s.size === 1 ? 0.78 : 1) : gone && gaps.some((p) => id === `no ${p}`) ? 1 : 0;
      if (s) dye(m.e, s);
      m.e.ahead = gone ? 0 : this.dusk(id as ThingId);
      m.e.aside = clamp(m.e.aside + (only && only !== id ? dt : -dt) / 0.2, 0, 1);
      m.e.update(dt, to, once ? 2.6 : 1 / SEWS, once ? 1.5 : 0.45, lash);
      if (s && m.e.cover >= to) this.dark.delete(id as ThingId);
      if (!m.e.group.visible) {
        m.fresh = true;
        continue;
      }
      const big = s && id !== 'hot' ? scaleOf(s.size) : m.fresh ? 1 : m.big;
      m.big = m.fresh ? big : m.big + (big - m.big) * (1 - Math.exp(-dt * 5));
      this.spun += ((h.giddy > 0.3 ? Math.PI : 0) - this.spun) * (id === 'turnip' ? 1 - Math.exp(-dt * 13) : 0);
      this.slip += ((h.state === 'ring' || h.state === 'stagger' ? 1 : 0) - this.slip) * (id === 'honest' ? 1 - Math.exp(-dt * 11) : 0);
      if (id === 'river') this.wade(world, h, m, dt);
      else if (id === 'rain') this.pour(world, m, dt);
      else if (id === 'dead') this.bury(world, h, m, dt);
      else if (id === 'night') this.drag(world, m);
      else if (id === 'wolf') this.heel(world, h, m, dt);
      else this.hang(m, dt, s?.mood === 'sour' ? 1 : 0, id === 'hot' ? (s ? 0.62 + 0.26 * s.size : 1) : 1);
      if (id === 'frost') this.chill(world, h, m, dt);
      if (id === 'hot') this.heat = m.e.cover * (0.86 + 0.14 * Math.sin(this.clock * 13) * Math.sin(this.clock * 7.1));
      if (id === 'unseen' && s) thin = m.e.cover * (THIN[s.size] as number);
      m.fresh = false;
    }
    // And the real one. It would like it known that it has always had a great deal of time for her.
    const river = this.made.get('river');
    this.apart += ((river?.e.group.visible ? clamp(river.e.cover / 0.7, 0, 1) : 0) - this.apart) * (1 - Math.exp(-dt * 3));
    // The river has only ever had the two of them to get out of the way of.
    if (h.id > 1) this.apart = 0;
    else if (this.apart > 0.004) (night.uParted.value[h.id % 2] as THREE.Vector4).set(this.wet.x, this.wet.z, 1.85 + 0.45 * (river?.big ?? 1), this.apart);
    else (night.uParted.value[h.id % 2] as THREE.Vector4).w = 0;
    this.thin += (thin - this.thin) * (1 - Math.exp(-dt * 6));
    // Nobody can get two pairs of feet into one pair of boots.
    const shod = Math.max(this.made.get('strides')?.e.cover ?? 0, this.made.get('hooves')?.e.cover ?? 0, this.made.get('dance')?.e.cover ?? 0);
    if (shod > 0) {
      const s = 1 - 0.62 * smooth(clamp(shod * 1.6, 0, 1));
      for (const b of [BONE.footL, BONE.footR]) this.body.boneMatrix(b).scale(new V(s, s, s));
    }
  }

  /** How much of a big right hand there is. Anybody draws theirs in a bit, to pick up something small. */
  dainty = 1;

  /** Whichever half of it she has, and however much of that anybody believes. */
  private half(m: Made, w: Halves | null, side: Side, dt: number, lash: number): void {
    const k = w ? w[side] : 0;
    if (w) dye(m.e, w.s);
    m.e.aside = 0;
    m.e.ahead = w && k <= 0 && w.next === side ? this.dusk(w.s.thing) : 0;
    m.e.update(dt, k > 0 ? 1 : 0, 1 / SEWS, 0.85, lash);
    if (w && k > 0 && m.e.cover >= 1) this.dark.delete(w.s.thing);
    if (!m.e.group.visible) {
      m.fresh = true;
      return;
    }
    const big = w && k > 0 ? scaleOf(w.s.size) * k : m.fresh ? 1 : m.big;
    m.big = m.fresh ? big : m.big + (big - m.big) * (1 - Math.exp(-dt * 11));
    this.hang(m, dt, w?.s.mood === 'sour' ? 1 : 0, 1);
    m.fresh = false;
  }

  /** Pulled tight behind her heel, and picked out again from the far end a little after. */
  private trail(m: Made, dt: number, s: Saying | null): void {
    let any = false;
    const x = new V();
    const y = new V();
    const z = new V();
    const a = new V();
    this.road.forEach((q, i) => {
      q.t += dt;
      const on = q.t < STAYS;
      any ||= on;
      const at = m.rig.at(i);
      if (!on) {
        at.makeScale(0, 0, 0).setPosition(0, -50, 0);
        return;
      }
      const out = smooth(clamp((q.t - STAYS + 0.35) / 0.35, 0, 1));
      const into = clamp(q.t / 0.09, 0.05, 1);
      a.lerpVectors(q.a, q.b, out);
      z.subVectors(q.b, q.a);
      const l = z.length();
      z.normalize();
      x.crossVectors(UP, z).normalize();
      y.crossVectors(z, x);
      const fat = 0.92 + 0.13 * (s?.size ?? 2) * (s ? 1 : 0.5);
      at.makeBasis(x, y, z).scale(new V(fat, fat, (l * Math.max(0.02, into - out)) / SEAM)).setPosition(a);
    });
    if (s) dye(m.e, s);
    m.e.update(dt, any ? 1 : 0, 99, 99);
  }

  /** Everything of it that is on her. */
  *worn(): Iterable<Embroidery> {
    for (const m of this.made.values()) if (m.e.group.visible) yield m.e;
  }

  /** Whoever is following her about may find themselves in the nave, or with their nose against the wall of it. For as long as they do, there isn't one. */
  clear(eye: THREE.Vector3, dt: number, atOnce: boolean): void {
    const m = this.made.get('church');
    if (!m?.e.group.visible) return;
    const j = m.piece.joints[0] as P3;
    const g = m.e.cloth.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const p = eye.clone().applyMatrix4(m.rig.at(0).clone().invert()).add(new V(j[0], j[1], j[2]));
    const off = (g.boundingBox as THREE.Box3).distanceToPoint(p) * m.big;
    const { away } = m.e;
    const want = off < (away.value > 0.5 ? 1.55 : 1.25) ? 1 : 0;
    away.value = atOnce ? want : clamp(away.value + Math.sign(want - away.value) * dt * 7, 0, 1);
  }

  /** The place on the living body where that bit of the coat was made. */
  private on(bone: number, out: THREE.Matrix4, rest: readonly P3[] = this.rest): THREE.Matrix4 {
    const j = rest[bone] as P3;
    return out.copy(this.body.boneMatrix(bone)).multiply(new M().makeTranslation(-j[0], -j[1], -j[2]));
  }

  /**
   * Everything that is fast to her goes where she goes, and gets bigger from the place where it grows. Whatever
   * swings has an end with some weight in it, which would like to be where it was sewn, and is always a little late.
   */
  private hang(m: Made, dt: number, sour: number, flames: number): void {
    const { piece, rig } = m;
    const draws = this.dainty < 1 && m === this.made.get('grip');
    const base = new M();
    const p0 = new V();
    const tip = new V();
    const d0 = new V();
    const d1 = new V();
    const turn = new Q();
    piece.joints.forEach((j, i) => {
      const to = rig.at(i);
      const on = piece.on[i] as number;
      if (on === i) {
        // Her own bone, sewn right over.
        to.copy(this.body.boneMatrix(i));
        return;
      }
      if (on >= 0) {
        const r = piece.root[i] as P3;
        const s = (piece.fits[i] ? 1 : m.big) * (draws && (on === BONE.handR || on === BONE.foreR) ? this.dainty : 1);
        this.on(on, to, m.rest)
          .multiply(base.makeTranslation(r[0], r[1], r[2]))
          .multiply(base.makeScale(s, s, s))
          .multiply(base.makeTranslation(j[0] - r[0], j[1] - r[1], j[2] - r[2]));
      } else {
        const q = -1 - on;
        const from = piece.joints[q] as P3;
        to.copy(rig.at(q)).multiply(base.makeTranslation(j[0] - from[0], j[1] - from[1], j[2] - from[2]));
      }
      if (i === 0 && (j === HALO ? this.slip > 0.002 : piece === this.made.get('turnip')?.piece && this.spun > 0.002)) {
        // Round the other way; or down off the back of her head and over her eyes.
        const [c, k] = j === HALO ? [HALO, this.slip] : [TURNIP, 0];
        const to2 = j === HALO ? SLIPPED : TURNIP;
        turn.setFromAxisAngle(j === HALO ? ACROSS : UP, j === HALO ? k * 1.86 : this.spun);
        to.multiply(base.makeTranslation(-j[0], -j[1], -j[2]))
          .multiply(base.makeRotationFromQuaternion(turn).setPosition(lerp(c[0], to2[0], k), lerp(c[1], to2[1], k), lerp(c[2], to2[2], k)))
          .multiply(base.makeTranslation(j[0] - c[0], j[1] - c[1], j[2] - c[2]));
      }
      const end = piece.tip[i];
      const x = m.at[i];
      if (!end || !x) return;
      const give = Math.abs(piece.give[i] as number);
      const plumb = (piece.give[i] as number) < 0;
      p0.setFromMatrixPosition(to);
      tip.set(end[0] - j[0], end[1] - j[1], end[2] - j[2]).applyMatrix4(to);
      d0.subVectors(tip, p0);
      const l = d0.length();
      if (give > 1) {
        // A flame: up, whatever it is standing on.
        const lick = 0.8 + 0.36 * noise3(this.clock * 3.4, i * 3.7, 2);
        d1.set(0, l, 0).addScaledVector(night.uWind.value, 0.05 * l);
        const v = this.body.vel;
        d1.x -= v.x * 0.045 * l;
        d1.z -= v.z * 0.045 * l;
        d1.x += 0.16 * l * noise3(this.clock * 2.6, i * 5.1, 7);
        turn.setFromUnitVectors(UP, d1.normalize());
        const s = flames * lick;
        to.compose(p0, turn, tip.set(flames * 0.92, s, flames * 0.92));
        return;
      }
      if (this.swish > 0 && give > 0.3) {
        const s = Math.sin(this.clock * 8.5) * 0.62 * l * Math.min(1, this.swish);
        tip.x += OUT.z * s;
        tip.z -= OUT.x * s;
        tip.y += 0.4 * Math.abs(s);
      }
      // Some things only know the one direction.
      if (plumb) tip.set(p0.x, p0.y - l, p0.z);
      // Said badly it hangs its head.
      tip.y -= l * sour * (0.62 + 0.5 * give);
      tip.addScaledVector(night.uWind.value, 0.035 * give * l * (1 + 0.7 * noise3(this.clock * 0.9, i * 2.3, 5)));
      if (m.fresh || x.distanceToSquared(tip) > (1.2 + l) ** 2) {
        x.copy(tip);
        (m.v[i] as THREE.Vector3).set(0, 0, 0);
      }
      const v = m.v[i] as THREE.Vector3;
      const o = lerp(7.5, 1.7, give ** 0.7) * Math.PI * 2;
      const z = lerp(0.42, 0.3, give);
      const f = 1 + 2 * dt * z * o;
      const oo = dt * o * o;
      const det = 1 / (f + dt * oo);
      for (const k of ['x', 'y', 'z'] as const) {
        const [was, going] = [x[k], v[k]];
        x[k] = (f * was + dt * going + dt * oo * tip[k]) * det;
        v[k] = (going + oo * (tip[k] - was)) * det;
      }
      d0.normalize();
      d1.subVectors(x, p0).normalize();
      const a = Math.acos(clamp(d0.dot(d1), -1, 1));
      const most = plumb ? 3 : 0.5 + 0.8 * give + 0.7 * sour;
      turn.setFromUnitVectors(d0, d1);
      if (a > most) turn.slerp(new Q(), 1 - most / a);
      // Round the place where it starts, wherever that is.
      base.makeRotationFromQuaternion(turn);
      to.setPosition(0, 0, 0).premultiply(base).setPosition(p0);
    });
  }

  /** The bit of ground round her that it has got to lie on: where it is, a little after her, and which way it slopes, and how much of it there is. */
  private lie(world: World, h: Hero, m: Made, dt: number, far = 1.05): { x: number; y: number; z: number; s: number; lie: THREE.Quaternion; floor: (x: number, z: number) => number } {
    const at = this.body.pos;
    if (m.fresh || Math.hypot(this.wet.x - at.x, this.wet.z - at.z) > 1.6) this.wet.copy(at);
    // It comes after her a bit late, like a skirt.
    const k = 1 - Math.exp(-dt * 13);
    this.wet.x += (at.x - this.wet.x) * k;
    this.wet.z += (at.z - this.wet.z) * k;
    const floor = (x: number, z: number): number => {
      const y = world.ground(x, z);
      return Math.abs(y - at.y) < 0.6 ? y : at.y;
    };
    const { x, z } = this.wet;
    const y = lerp(floor(x, z), at.y, h.grounded ? 0 : 0.5);
    const e = 0.7 * m.big;
    const n = new V(floor(x - e, z) - floor(x + e, z), 2 * e, floor(x, z - e) - floor(x, z + e)).normalize();
    const lie = new Q().setFromUnitVectors(UP, n);
    // Where there is only a step to lie on, it draws itself in, and doesn't hang out over the edge like a plate.
    let room = 1;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      for (let r = 0.3; r < far * m.big; r += 0.15) {
        const [dx, dz] = [Math.sin(a) * r, Math.cos(a) * r];
        if (Math.abs(world.ground(x + dx, z + dz) - (y - (n.x * dx + n.z * dz) / n.y)) < 0.2) continue;
        room = Math.min(room, Math.max(0.4, r / (far * m.big)));
        break;
      }
    }
    this.roomy += (room - this.roomy) * (m.fresh ? 1 : 1 - Math.exp(-dt * 6));
    return { x, y, z, s: m.big * this.roomy, lie, floor };
  }

  /** The river, wherever she happens to be standing in it. */
  private wade(world: World, h: Hero, m: Made, dt: number): void {
    const { rig } = m;
    const t = this.clock;
    const { x, y, z, s, lie, floor } = this.lie(world, h, m, dt);
    const flat = new Q();
    const p = new V();
    const scale = new V();
    // It is always coming the other way, whichever way that is.
    const bound = Math.hypot(h.vel.x, h.vel.z) > 0.5 ? Math.atan2(h.vel.x, h.vel.z) : h.yaw;
    if (this.bound === null) this.bound = bound;
    this.bound = wrap(this.bound + wrap(bound - this.bound) * (1 - Math.exp(-dt * 2.8)));
    for (let i = 0; i < RINGS; i++) {
      // Each is on its way out, and never gets there.
      const beat = 1 + 0.022 * Math.sin(t * 2.6 - i * 0.9);
      flat.setFromAxisAngle(UP, this.bound);
      rig.at(i).compose(p.set(x, y + 0.012 + 0.006 * i, z), lie.clone().multiply(flat), scale.set(s * beat, s, s * beat));
    }
    const speed = Math.hypot(h.vel.x, h.vel.z);
    const going = Math.atan2(h.vel.x, h.vel.z);
    for (let i = 0; i < WAVES; i++) {
      const a = (i / WAVES) * Math.PI * 2 + t * 0.22;
      const heave = Math.sin(t * 2.7 - i * 2.1);
      // Behind her they run up on one another, and in front they are pushed down flat.
      const astern = speed > 0.4 ? -Math.cos(a - going) * clamp(speed / 5, 0, 1) : 0;
      const r = s * (0.5 + 0.03 * heave + 0.16 * Math.max(0, astern));
      const [px, pz] = [x + Math.sin(a) * r, z + Math.cos(a) * r];
      const tall = s * (0.86 + 0.2 * heave + 0.42 * astern);
      flat.setFromAxisAngle(UP, a + 0.12 * heave);
      rig.at(RINGS + i).compose(p.set(px, floor(px, pz) - 0.01, pz), flat, scale.set(s * 0.98, Math.max(0.3, tall), s));
    }
    for (let i = 0; i < FISH; i++) {
      // Out of the water, and over, and in again.
      const a = -t * (0.75 + 0.12 * i) + i * 2.1;
      const j = (t * 0.62 + hash(i + 4)) % 1;
      const up = Math.sin(clamp(j / 0.62, 0, 1) * Math.PI);
      const r = s * (0.78 + 0.1 * i);
      const [px, pz] = [x + Math.sin(a) * r, z + Math.cos(a) * r];
      const pitch = j < 0.62 ? -Math.cos((j / 0.62) * Math.PI) * 0.95 : 0;
      flat.setFromEuler(new THREE.Euler(pitch, a - Math.PI / 2, 0, 'YXZ'));
      const size = s * 1.15 * smooth(clamp(up * 5, 0, 1));
      rig.at(RINGS + WAVES + i).compose(p.set(px, floor(px, pz) + 0.02 + 0.4 * s * up, pz), flat, scale.set(size, size, size));
    }
  }

  /** White, wherever she is; and everywhere she has been, for a bit. */
  private chill(world: World, h: Hero, m: Made, dt: number): void {
    const { rig } = m;
    const { x, y, z, s, lie } = this.lie(world, h, m, dt);
    // It has to begin again wherever she goes, so there is less of it when she is going somewhere.
    const speed = Math.hypot(h.vel.x, h.vel.z);
    const k = s * (1 - 0.34 * clamp(speed / 5, 0, 1));
    rig.at(0).compose(new V(x, y + 0.004, z), lie, new V(k, s, k));
    this.prints.forEach((p, i) => {
      p.t += dt;
      const on = smooth(clamp(p.t / 0.28, 0, 1)) * smooth(clamp((THAWS - p.t) / 1.6, 0, 1)) * lerp(0.8, 1.15, clamp(m.big - 0.7, 0, 1));
      if (on <= 0.002) rig.at(1 + i).makeScale(0, 0, 0).setPosition(0, -50, 0);
      else rig.at(1 + i).compose(new V(p.at.x, p.at.y + 0.004, p.at.z), new Q().setFromAxisAngle(UP, p.yaw), new V(on, on, on));
    });
  }

  /** Her own weather. It isn't always looking where she is going. */
  private pour(world: World, m: Made, dt: number): void {
    const { rig } = m;
    const t = this.clock;
    const at = this.body.pos;
    const s = m.big;
    const high = at.y + CLOUD[1] - 0.36 + 0.36 * s;
    const to = new V(at.x - Math.sin(this.body.yaw) * 0.06, high, at.z - Math.cos(this.body.yaw) * 0.06);
    if (m.fresh || this.over.distanceToSquared(to) > 9) this.over.copy(to);
    const was = this.over.clone();
    this.over.lerp(to, 1 - Math.exp(-dt * 4.6));
    const [vx, vz] = dt > 0 ? [(this.over.x - was.x) / dt, (this.over.z - was.z) / dt] : [0, 0];
    const [cx, cy, cz] = [this.over.x, this.over.y + 0.035 * Math.sin(t * 1.3), this.over.z];
    this.vane += wrap(this.body.yaw - this.vane) * (m.fresh ? 1 : 1 - Math.exp(-dt * 2.2));
    const lean = new Q().setFromEuler(new THREE.Euler(clamp(vz * 0.05, -0.3, 0.3), 0, clamp(-vx * 0.05, -0.3, 0.3)));
    const breathe = 1 + 0.025 * Math.sin(t * 2.1);
    rig.at(0).compose(new V(cx, cy, cz), lean.multiply(new Q().setFromAxisAngle(UP, this.vane)), new V(s * breathe, s / breathe, s * breathe));
    const [c, n] = [Math.cos(this.vane), Math.sin(this.vane)];
    const base = cy - 0.1 * s;
    for (let k = 0; k < DROPS; k++) {
      const a = k * 2.39996;
      const r = Math.sqrt((k + 0.5) / DROPS);
      const [dx, dz] = [Math.sin(a) * r * CLOUD_X * s, Math.cos(a) * r * CLOUD_Z * s];
      const [x, z] = [cx + dx * c + dz * n, cz - dx * n + dz * c];
      const u = (t * 1.35 + hash(k * 7 + 1)) % 1;
      const ground = world.ground(x, z);
      const floor = Math.abs(ground - at.y) < 1.2 ? ground : at.y;
      // Down as far as there is, and nothing hangs about on the way in or out.
      const y = lerp(base, floor + 0.32, u);
      const on = smooth(clamp(u * 7, 0, 1)) * smooth(clamp((1 - u) * 9, 0, 1)) * Math.sqrt(s);
      rig.at(1 + k).compose(new V(x - vx * 0.09 * u, y, z - vz * 0.09 * u), new Q(), new V(on, on, on));
    }
    const cross = (t * 0.21 + 0.4) % 1;
    const lit = cross < 0.022 || (cross > 0.034 && cross < 0.05) ? s : 0;
    if (lit) rig.at(1 + DROPS).compose(new V(cx + 0.1 * s, base, cz), new Q().setFromAxisAngle(UP, this.vane), new V(lit, lit, lit));
    else rig.at(1 + DROPS).makeScale(0, 0, 0).setPosition(0, -50, 0);
  }

  /** She takes it with her: the plot, and what is standing at the end of it, which has to hop. */
  private bury(world: World, h: Hero, m: Made, dt: number): void {
    const { rig } = m;
    const { x, y, z, s, lie, floor } = this.lie(world, h, m, dt, 0.95);
    const off = wrap(this.body.yaw - this.heading);
    this.heading += off * (m.fresh ? 1 : 1 - Math.exp(-dt * 3.4));
    const speed = Math.hypot(h.vel.x, h.vel.z);
    this.hop += dt * (3 + speed * 2.6) * Math.min(1, speed + Math.abs(off) * 2);
    const going = clamp(speed / 2.4 + Math.abs(off) * 1.4, 0, 1);
    const turn = new Q().setFromAxisAngle(UP, this.heading);
    rig.at(0).compose(new V(x, y + 0.004, z), lie.clone().multiply(turn), new V(s, s, s));
    const [px, pz] = [x - Math.sin(this.heading) * STONE * s, z - Math.cos(this.heading) * STONE * s];
    const up = Math.abs(Math.sin(this.hop)) * 0.075 * going * s;
    const tip = new Q().setFromEuler(new THREE.Euler(-0.07 - 0.05 * going, 0, 0.035 + 0.1 * Math.sin(this.hop) * going, 'YXZ'));
    rig.at(1).compose(new V(px, floor(px, pz) + up, pz), turn.multiply(tip), new V(s, s, s));
  }

  /** Every fold of it goes where the one in front of it went. */
  private drag(world: World, m: Made): void {
    const { rig } = m;
    const at = this.body.pos;
    const s = m.big;
    const far = FOLD * s;
    const { folds } = this;
    const back = new V(-Math.sin(this.body.yaw), 0, -Math.cos(this.body.yaw));
    const first = folds[0] as THREE.Vector3;
    const lost = m.fresh || first.distanceToSquared(at) > 16;
    first.copy(at).addScaledVector(back, -0.05);
    const d = new V();
    for (let i = 1; i < FOLDS; i++) {
      const [p, q] = [folds[i] as THREE.Vector3, folds[i - 1] as THREE.Vector3];
      if (lost) p.copy(q).addScaledVector(back, far);
      d.subVectors(p, q).setY(0);
      let l = d.length();
      if (l < 0.001) d.copy(back), (l = 1);
      // No further than it stretches; and it won't be trodden on.
      p.copy(q).addScaledVector(d, clamp(l, far * 0.86, far) / l);
    }
    const floor = (x: number, z: number): number => {
      const g = world.ground(x, z);
      return Math.abs(g - at.y) < 0.9 ? g : at.y;
    };
    const [x, y, z] = [new V(), new V(), new V()];
    folds.forEach((p, i) => {
      z.subVectors(folds[Math.max(0, i - 1)] as THREE.Vector3, folds[Math.min(FOLDS - 1, i + 1)] as THREE.Vector3).setY(0).normalize();
      x.set(z.z, 0, -z.x);
      const w = 0.42 * s;
      const e = 0.2 * s;
      const [l, r] = [floor(p.x - x.x * w, p.z - x.z * w), floor(p.x + x.x * w, p.z + x.z * w)];
      const [f, b] = [floor(p.x + z.x * e, p.z + z.z * e), floor(p.x - z.x * e, p.z - z.z * e)];
      p.y = Math.max((l + r) / 2, floor(p.x, p.z));
      z.y = (f - b) / (2 * e);
      z.normalize();
      x.y = (r - l) / (2 * w);
      x.addScaledVector(z, -x.dot(z)).normalize();
      y.crossVectors(z, x);
      rig.at(i).makeBasis(x, y, z).scale(new V(s, s, s)).setPosition(p.x, p.y + 0.004, p.z);
    });
  }

  /** At her heel, whatever she thinks about it. It trots when she runs, and when she stops it sits down and looks at people. */
  private heel(world: World, h: Hero, m: Made, dt: number): void {
    const { rig } = m;
    const { beast: b, clock: t } = this;
    const at = this.body.pos;
    const s = m.big;
    const yaw = this.body.yaw;
    const [side, back] = [-0.5 - 0.3 * s, -0.55 - 0.42 * s];
    const to = new V(at.x + Math.cos(yaw) * side + Math.sin(yaw) * back, at.y, at.z - Math.sin(yaw) * side + Math.cos(yaw) * back);
    if (m.fresh || b.at.distanceToSquared(to) > 36) {
      b.at.copy(to);
      [b.yaw, b.speed, b.sat, b.still] = [yaw, 0, 0, 0];
    }
    const d = to.sub(b.at).setY(0);
    const off = d.length();
    // Not for the sake of a step.
    const near = b.speed > 0.15 ? 0.1 : 0.42;
    const want = off < near ? 0 : clamp(off * 3.4, 0, 9.5);
    b.speed += (want - b.speed) * (1 - Math.exp(-dt * 9));
    if (off > 1e-4) b.at.addScaledVector(d, Math.min(1, (b.speed * dt) / off));
    const face = b.speed > 0.4 && off > 0.12 ? Math.atan2(d.x, d.z) : yaw;
    b.yaw += wrap(face - b.yaw) * (1 - Math.exp(-dt * (b.speed > 0.4 ? 8 : 3)));
    b.still = b.speed < 0.2 && Math.hypot(h.vel.x, h.vel.z) < 0.3 ? b.still + dt : 0;
    b.sat += ((b.still > 1.1 ? 1 : 0) - b.sat) * (1 - Math.exp(-dt * 5));
    b.stride += (b.speed * dt) / (0.46 * s);
    const run = clamp(b.speed / 2.6, 0, 1);
    const k = smooth(clamp(b.sat, 0, 1));
    const [fx, fz] = [Math.sin(b.yaw), Math.cos(b.yaw)];
    const floor = (u: number): number => {
      const g = world.ground(b.at.x + fx * u, b.at.z + fz * u);
      return Math.abs(g - at.y) < 1.1 ? g : at.y;
    };
    const [front, hind] = [floor(0.3 * s), floor(-0.4 * s)];
    b.at.y += ((front + hind) / 2 - b.at.y) * (m.fresh ? 1 : 1 - Math.exp(-dt * 14));
    const root = new M().compose(b.at, new Q().setFromEuler(new THREE.Euler(-Math.atan2(front - hind, 0.7 * s) * 0.8, b.yaw, 0, 'YXZ')), new V(s, s, s));
    const c = (p: number): number => Math.cos(b.stride + p);
    const n = (p: number): number => Math.sin(b.stride + p);
    const breath = Math.sin(t * 5.2) * 0.5 + 0.5;
    const bob = 0.022 * Math.abs(c(0)) * run;
    // Each bone's own turn: about x, and about y. The first is where the whole of it is.
    const look = 0.42 * noise3(t * 0.33, 4, 1) * (0.4 + 0.6 * k);
    const leg = (p: number, far: number): [number, number] => [-far * n(p) * run, -(0.2 + 0.72 * Math.max(0, c(p))) * run];
    const [fl, fr, hl, hr] = [leg(0, 0.5), leg(Math.PI, 0.5), leg(Math.PI, 0.46), leg(0, 0.46)];
    const turns: readonly (readonly [number, number])[] = [
      [-0.66 * k, 0.04 * n(0) * run], [0.03 * run, -0.05 * n(0) * run], [0.1 * run + 0.18 * k + 0.02 * breath, look * 0.5], [0.24 * k - 0.05 * run + 0.05 * noise3(t * 0.5, 9, 2), look], [0.1 + 0.13 * breath * (0.4 + 0.6 * run + 0.3 * k), 0],
      [fl[0] + 0.62 * k, 0], [fl[1], 0], [fr[0] + 0.62 * k, 0], [fr[1], 0],
      [lerp(hl[0], -0.72, k), 0.12 * k], [lerp(-hl[1] * 0.9, 1.72, k), 0], [lerp(hr[0], -0.72, k), -0.12 * k], [lerp(-hr[1] * 0.9, 1.72, k), 0],
      [0.34 * run + 0.5 * k, 0.3 * Math.sin(t * (k > 0.5 ? 3 : 6)) * (0.3 + 0.7 * k)], [0.2 * run - 0.75 * k, 0.24 * Math.sin(t * (k > 0.5 ? 3 : 6) - 0.8)],
    ];
    const step = new M();
    WOLF.forEach(([p, on], i) => {
      const [x, y] = turns[i] as readonly [number, number];
      const from = on < 0 ? NOWHERE : (WOLF[on] as (typeof WOLF)[number])[0];
      step.makeRotationFromEuler(new THREE.Euler(x, y, 0, 'YXZ')).setPosition(p[0] - from[0], p[1] - from[1] - (on < 0 ? 0.285 * k - bob : 0), p[2] - from[2] + (on < 0 ? 0.02 * k : 0));
      rig.at(i).multiplyMatrices(on < 0 ? root : rig.at(on), step);
    });
  }

  /** Where her hands are, both of them, for a light. */
  hands(out: THREE.Vector3): THREE.Vector3 {
    const a = this.body.joint(BONE.handL, out);
    return a.add(this.body.joint(BONE.handR, new V())).multiplyScalar(0.5);
  }
}
