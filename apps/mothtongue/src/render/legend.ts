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
import { clamp, lerp, smooth } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { hash, noise3 } from './noise.ts';
import { night } from './paint.ts';
import { tint } from './palette.ts';
import { CLIMBS, FISH, RINGS, SEAM, SEAMS, WAVES, bull, church, climb, ends, goat, grip, halfOf, hooves, hot, king, river, seam, strides, unseen, type Piece } from './pieces.ts';
import { Rig } from './rig.ts';
import type { Shadow } from './shadow.ts';
import { Embroidery } from './stitch.ts';
import type { Yarns } from './yarn.ts';

const V = THREE.Vector3;
const M = THREE.Matrix4;
const Q = THREE.Quaternion;
const UP = new V(0, 1, 0);

/** Those that only a town can put on her. */
export type Own = Exclude<ThingId, 'fire' | 'wings' | 'arms' | 'giant' | 'crows'>;
export const OWN: readonly Own[] = ['goat', 'bull', 'king', 'grip', 'hot', 'church', 'river', 'strides', 'hooves', 'unseen'];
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
  piece: Piece;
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

const FITTED: ReadonlySet<string> = new Set(['climb', 'hot', 'unseen']);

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
      unseen: () => unseen(her.shade, rest),
    };
    const side = sideOf(what);
    const p =
      lent?.piece ??
      (side ? halfOf(cut[what.split(' ')[0] as Own](), side === 'left' ? 1 : -1) : what in cut ? cut[what as Own | 'seam' | 'climb']() : ends(what.slice(3) as PartId, rest));
    const rig = new Rig(p.joints);
    const e = new Embroidery(lent?.e ?? p.pattern, rig.skeleton, this.layer, { again: this.other, shadow: what !== 'unseen' && what !== 'river' && what !== 'seam' && what !== 'climb', loose: isOwn(what as ThingId) ? 14 : 0, shade: this.shadow });
    if (what === 'hot') e.sheen.value = 0.3;
    this.yarns.watch(e, 1);
    this.group.add(e.group);
    const m: Made = { e, rig, piece: p, at: p.tip.map((t) => (t ? new V() : null)), v: p.tip.map(() => new V()), big: 1, fresh: true };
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
    this.thin = this.heat = 0;
    for (const s of this.road) s.t = 99;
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
      if (id === 'river') this.wade(world, h, m, dt);
      else this.hang(m, dt, s?.mood === 'sour' ? 1 : 0, id === 'hot' ? (s ? 0.62 + 0.26 * s.size : 1) : 1);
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
    const shod = Math.max(this.made.get('strides')?.e.cover ?? 0, this.made.get('hooves')?.e.cover ?? 0);
    if (shod > 0) {
      const s = 1 - 0.62 * smooth(clamp(shod * 1.6, 0, 1));
      for (const b of [BONE.footL, BONE.footR]) this.body.boneMatrix(b).scale(new V(s, s, s));
    }
  }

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
  private on(bone: number, out: THREE.Matrix4): THREE.Matrix4 {
    const j = this.rest[bone] as P3;
    return out.copy(this.body.boneMatrix(bone)).multiply(new M().makeTranslation(-j[0], -j[1], -j[2]));
  }

  /**
   * Everything that is fast to her goes where she goes, and gets bigger from the place where it grows. Whatever
   * swings has an end with some weight in it, which would like to be where it was sewn, and is always a little late.
   */
  private hang(m: Made, dt: number, sour: number, flames: number): void {
    const { piece, rig } = m;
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
        const s = piece.fits[i] ? 1 : m.big;
        this.on(on, to)
          .multiply(base.makeTranslation(r[0], r[1], r[2]))
          .multiply(base.makeScale(s, s, s))
          .multiply(base.makeTranslation(j[0] - r[0], j[1] - r[1], j[2] - r[2]));
      } else {
        const q = -1 - on;
        const from = piece.joints[q] as P3;
        to.copy(rig.at(q)).multiply(base.makeTranslation(j[0] - from[0], j[1] - from[1], j[2] - from[2]));
      }
      const end = piece.tip[i];
      const x = m.at[i];
      if (!end || !x) return;
      const give = piece.give[i] as number;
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
      const most = 0.5 + 0.8 * give + 0.7 * sour;
      turn.setFromUnitVectors(d0, d1);
      if (a > most) turn.slerp(new Q(), 1 - most / a);
      // Round the place where it starts, wherever that is.
      base.makeRotationFromQuaternion(turn);
      to.setPosition(0, 0, 0).premultiply(base).setPosition(p0);
    });
  }

  /** The river, wherever she happens to be standing in it. */
  private wade(world: World, h: Hero, m: Made, dt: number): void {
    const { rig } = m;
    const t = this.clock;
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
      for (let r = 0.3; r < 1.05 * m.big; r += 0.15) {
        const [dx, dz] = [Math.sin(a) * r, Math.cos(a) * r];
        if (Math.abs(world.ground(x + dx, z + dz) - (y - (n.x * dx + n.z * dz) / n.y)) < 0.2) continue;
        room = Math.min(room, Math.max(0.4, r / (1.05 * m.big)));
        break;
      }
    }
    this.roomy += (room - this.roomy) * (m.fresh ? 1 : 1 - Math.exp(-dt * 6));
    const s = m.big * this.roomy;
    const flat = new Q();
    const p = new V();
    const scale = new V();
    for (let i = 0; i < RINGS; i++) {
      // Each is on its way out, and never gets there.
      const beat = 1 + 0.045 * Math.sin(t * 2.6 - i * 1.7);
      flat.setFromAxisAngle(UP, t * (i & 1 ? -0.16 : 0.12) + i);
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

  /** Where her hands are, both of them, for a light. */
  hands(out: THREE.Vector3): THREE.Vector3 {
    const a = this.body.joint(BONE.handL, out);
    return a.add(this.body.joint(BONE.handR, new V())).multiplyScalar(0.5);
  }
}
