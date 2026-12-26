// What they say she is, sewn on to her. Six pieces of embroidery, each moved in its own way, each only
// as complete as the crowd's belief in it; or, once it has got to a town ahead of her, as big as the story.
// Those that only a town could think of are in `legend.ts`, and she can be wearing any of them at once.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE, BONES } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { CRY_IDS } from '../sim/cries.ts';
import { blocked } from '../sim/glimpse.ts';
import { mightOf } from '../sim/powers.ts';
import { gapsOf, has } from '../sim/legend.ts';
import { PELL } from '../sim/pell.ts';
import { scaleOf } from '../sim/sayings.ts';
import type { ThingId } from '../sim/tale.ts';
import { onTheWall } from '../sim/town.ts';
import type { Blow, CryId, Hero, SimEvent, World } from '../sim/types.ts';
import { OUT } from '../sim/valley.ts';
import { looms, out as clearOut, sideOf } from '../game/loom.ts';
import { clamp, forward, lerp, smooth, wrap, yawTo } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { ARM, ARMS, FLOCK, LICKS, PERCHES, SHOULDER, STRIP, WING, antlers, arms, crowCloak, crowRuff, flames, giant, strip, wings } from './forms.ts';
import { Legend, SEWS, dye, mightOfSize, swellOf } from './legend.ts';
import { RAGS, ROUNDS, coatForTwo, mist, otherHead, plates, pond, railings } from './others.ts';
import { Shadow } from './shadow.ts';
import { hash, noise3 } from './noise.ts';
import { night } from './paint.ts';
import { Rig } from './rig.ts';
import { Embroidery, her, type Pattern } from './stitch.ts';
import { Yarns } from './yarn.ts';

const V = THREE.Vector3;
const M = THREE.Matrix4;
const Q = THREE.Quaternion;
const ONE = new V(1, 1, 1);
const UP = new V(0, 1, 0);
const AHEAD = new V(0, 0, 1);

const ramp = (t: number, a: number, b: number): number => smooth(clamp((t - a) / (b - a), 0, 1));
const hump = (t: number, a: number, b: number): number => Math.sin(clamp((t - a) / (b - a), 0, 1) * Math.PI);

/** The most stitches there are ever to be on her at once; and from how far off nobody can tell that they are round. */
const THREAD = 26000;
const FLATTENS = 6;
/** Wings, if what whoever shouted it had seen was a fire. */
const ORANGE = new THREE.Vector4(0.66, 0.15, 0.012, 0.34);
/** Where the crows go in a picture of her: round from straight up, how far out, how big. */
const FAN: readonly (readonly [number, number, number])[] = [
  [0.08, 1.2, 1.3],
  [0.98, 1.22, 1.2],
  [-0.86, 1.26, 1.26],
  [1.84, 1.12, 1.06],
  [-1.74, 1.16, 1.12],
];

/** Wings, for a picture of wings: root up, root back, elbow up, elbow back, wrist up, wrist back. */
const RAISED = [0.6, 0.1, 0.12, 0.02, -0.2, 0.05] as const;
/** A giant having its picture taken: how far behind her it stands, and how many times her size it is. */
export const BEHIND = 2.4;
const PORTRAIT = 4.1;

/** Where the mist begins; and where another head would go, if it were where hers is. */
const BELT: P3 = [0, 0.98, 0];
const NAPE: P3 = [0, 1.38, 0.03];

/** How long the crows are in the air when they all go somewhere else at once. */
const BURST = 0.4;

/** How long before somebody stops believing it their share of the thread begins to go. */
const WEARS = 3.5;
/**
 * How much of a legend is sewn on for this much belief: a flicker, solid, magnificent. Below about a half it
 * shrinks; above that the whole shape is there, and what changes is how much of its own cloth shows.
 */
const SEWN = [0, 0.4, 0.56, 0.68, 0.79, 0.85, 0.89, 0.92, 0.95, 0.98, 1] as const;
/** How many loose threads there are ever to be seen, of each of them. Few enough to follow with the eye. */
const LOOSE: Readonly<Record<CryId, number>> = { fire: 26, wings: 26, horns: 24, giant: 30, arms: 26, crows: 16, iron: 22, ghost: 20, water: 16, twin: 22 };
const all = (v: number): Record<CryId, number> => Object.fromEntries(CRY_IDS.map((c) => [c, v])) as Record<CryId, number>;
const sewn = (n: number): number => {
  const i = Math.min(9, Math.floor(n));
  return lerp(SEWN[i] as number, SEWN[i + 1] as number, Math.min(1, n - i));
};

/** How much further out her wings are set than they were sewn. */
const ROOTS = 0.085;
/** How far in front of her the Tongue comes down, when she is swinging it over her head. */
const STROKE = 1.16;

interface Slam {
  x: number;
  z: number;
  t: number;
  /** Which way it is facing when the blow comes down. */
  yaw: number;
}

interface Bird {
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  air: number;
  flap: number;
  /** All of them going somewhere at once draw themselves in. */
  big: number;
  /** Out on an errand: where to, and how long ago it left. */
  go: { x: number; y: number; z: number; t: number; far: number } | null;
}

export class Told {
  readonly group = new THREE.Group();
  readonly body: Body;
  readonly forms: Readonly<Record<CryId, Embroidery[]>>;
  /** Everything else that a town can make of her. */
  readonly legend: Legend;
  /** How strong each of them is, whoever is saying it; and how long it has been out. */
  private readonly might = all(0);
  /** What people have made of it since: how many times bigger, or smaller, than when it was only shouted. */
  private readonly swell = all(1);
  private readonly age = all(0);
  private readonly blaze: Rig;
  private readonly wing: Rig;
  private readonly arm: Rig;
  private readonly bird: Rig;
  private readonly horn: Rig;
  private readonly big: Rig;
  private readonly path: Rig;
  private readonly gate: Rig;
  private readonly haze: Rig;
  private readonly ford: Rig;
  private readonly pal: Rig;
  private readonly pair: Rig;
  /** Which way the mist is being left behind; and where her bit of river has got to. */
  private readonly drift = new V();
  private readonly pool = new V(0, -99, 0);
  private spun = 0;
  private readonly rest: THREE.Vector3[];
  private readonly fan = new Float32Array(6);
  private readonly fanV = new Float32Array(6);
  private readonly reach = Array.from({ length: ARMS }, () => ({ a: new V(0, 1, 0), b: new V(0, 1, 0), s: 1 }));
  private readonly flock: Bird[];
  private punch = 9;
  private gust = 9;
  private beat = 9;
  private slam: Slam | null = null;
  readonly giantAt = new V();
  /** And where it has stepped to, to hit somebody. */
  readonly giantNow = new V();
  /** Where its eyes are, in the last picture of it. */
  readonly eyes = [new V(), new V()] as const;
  private giantYaw = 0;
  private giantSize = 4;
  private giantHere = false;
  /** Whether it is standing for its picture, or doing what she does. */
  private giantPosed = false;
  /** Whether that is somewhere behind whoever is looking, and which way they were looking. */
  private giantPast = false;
  private giantSeen = 0;
  private giantSide: -1 | 0 | 1 = 0;
  /** 1 while there is nothing under the coat but birds. */
  hidden = 0;
  /** Light she gives off. */
  readonly light = { pos: new V(), color: new THREE.Color(), power: 0 };
  /** Which way the camera is looking, so that nothing enormous stands in front of it. */
  view = 0;
  /** Which way it is from the camera to her, whoever's camera it is just now. */
  from = 0;
  /** Whether somebody is composing the picture, or she is only being played. */
  staged = false;
  /** How far behind her the camera has room to be. */
  back = 9;
  /** And where exactly the eye is, if there is one. */
  lens: THREE.Vector3 | null = null;
  private clock = 0;
  /** Who still believes it, so that it can be seen who has stopped. */
  private readonly faithful = new Set<number>();
  /** Which way the flames are being blown, a little behind the times. */
  private readonly lean = new V();
  /** The last one to let go of her: they still have the end of the thread. */
  private readonly puller = new V(0, 1.5, 9);
  readonly yarns = new Yarns();
  readonly shadow = new Shadow();
  /** Nobody is wearing it. It is only for drawing, and gives off no light. */
  private readonly paper: boolean;

  /** `like`: whoever is really wearing all this, if this is only somebody to draw it from; or, if they are `real`, whoever it was sewn for first. */
  /** `like`: whoever it has all been sewn for already. `same`: and they are the same shape, too. */
  constructor(made: Puppet, body: Body, layer: number, like: Told | null = null, real = false, same = false) {
    this.paper = like !== null && !real;
    this.body = body;
    this.shadow.wear(body.shade);
    body.shade.frustumCulled = false;
    this.rest = made.rest.joint.map((p) => new V(p[0], p[1], p[2]));
    const own = body.mesh.skeleton;
    const [a, b, c] = WING.joints;
    const right = (p: P3): P3 => [-p[0], p[1], p[2]];
    this.blaze = new Rig(LICKS.map((l) => l.at));
    this.wing = new Rig([[0, 0, 0], a, b, c, right(a), right(b), right(c)]);
    this.arm = new Rig(Array.from({ length: ARMS * 2 }, (): P3 => [0, 0, 0]));
    this.bird = new Rig(Array.from({ length: FLOCK * 3 }, (): P3 => [0, 0, 0]));
    this.horn = new Rig(made.rest.joint);
    this.big = new Rig(made.rest.joint);
    this.path = new Rig(Array.from({ length: STRIP }, (): P3 => [0, 0, 0]));
    this.gate = new Rig([made.rest.joint[BONE.chest] as P3]);
    this.haze = new Rig(Array.from({ length: RAGS + 1 }, (): P3 => BELT));
    this.ford = new Rig(Array.from({ length: ROUNDS + 2 }, (): P3 => [0, 0, 0]));
    this.pal = new Rig([NAPE]);
    this.pair = new Rig([made.rest.joint[BONE.hips] as P3, made.rest.joint[BONE.chest] as P3]);
    const make = (id: CryId, i: number, p: () => Pattern, s: THREE.Skeleton, loose: number, shadow = true, vast = false): Embroidery => {
      const e = new Embroidery((real && vast && !same ? null : like?.forms[id][i]) ?? p(), s, layer, { shadow, vast, loose, again: real, shade: vast ? undefined : this.shadow });
      this.yarns.watch(e, vast ? 2.6 : 1);
      this.group.add(e.group);
      return e;
    };
    this.forms = {
      fire: [make('fire', 0, flames, this.blaze.skeleton, LOOSE.fire)],
      wings: [make('wings', 0, wings, this.wing.skeleton, LOOSE.wings)],
      horns: [make('horns', 0, antlers, this.horn.skeleton, LOOSE.horns)],
      giant: [make('giant', 0, () => giant(made.shade, made.far ?? made.skin, made.rest.joint, made.seam), this.big.skeleton, LOOSE.giant, true, true), make('giant', 1, strip, this.path.skeleton, 0, false)],
      arms: [make('arms', 0, arms, this.arm.skeleton, LOOSE.arms)],
      crows: [make('crows', 0, crowCloak, this.bird.skeleton, LOOSE.crows), make('crows', 1, crowRuff, own, 4)],
      iron: [make('iron', 0, () => plates(made.far ?? made.skin, made.rest.joint), own, 8), make('iron', 1, railings, this.gate.skeleton, LOOSE.iron)],
      ghost: [make('ghost', 0, mist, this.haze.skeleton, LOOSE.ghost)],
      water: [make('water', 0, pond, this.ford.skeleton, LOOSE.water, false)],
      twin: [make('twin', 0, () => otherHead(made.far ?? made.skin), this.pal.skeleton, LOOSE.twin), make('twin', 1, coatForTwo, this.pair.skeleton, LOOSE.twin)],
    };
    // Nobody has that much silk.
    (this.forms.giant[0] as Embroidery).sheen.value = 0.42;
    // And moonlight on red silk is pink.
    (this.forms.fire[0] as Embroidery).sheen.value = 0.25;
    for (const e of this.forms.crows) e.ash.value = 1;
    for (const e of this.forms.ghost) e.sheen.value = 0.3;
    this.legend = new Legend(made, body, layer, this.yarns, this.shadow, like?.legend, real);
    this.group.add(this.legend.group);
    // Only the player is there to see it go.
    this.yarns.mesh.layers.set(1);
    this.group.add(this.yarns.mesh);
    this.flock = Array.from({ length: FLOCK }, () => ({ p: new V(), v: new V(), q: new Q(), air: 1, flap: 0, big: 1, go: null }));
  }

  /** A joint, where it was made. */
  private joint(bone: number): THREE.Matrix4 {
    const j = this.rest[bone] as THREE.Vector3;
    return new M().makeTranslation(j.x, j.y, j.z);
  }

  /** Rest pose of the puppet, as somewhere on the living one. */
  private on(bone: number, out: THREE.Matrix4): THREE.Matrix4 {
    const j = this.rest[bone] as THREE.Vector3;
    return out.copy(this.body.boneMatrix(bone)).multiply(new M().makeTranslation(-j.x, -j.y, -j.z));
  }

  /** What there was to see, if somebody small has got it a bit wrong. It is how she said it was, all the same. */
  private amiss: CryId | null = null;

  private muddle(what: CryId | null): void {
    if (what === this.amiss) return;
    this.amiss = what;
    for (const e of this.forms.wings) {
      e.gild.value = what === 'fire' ? 0.93 : 0;
      if (what === 'fire') e.into.value = ORANGE;
    }
  }

  /** Another night, and nobody has heard of her. */
  begin(): void {
    this.muddle(null);
    for (const e of Object.values(this.forms).flat()) e.clear();
    this.legend.begin();
    this.shadow.begin();
    this.yarns.clear();
    this.faithful.clear();
    this.giantHere = false;
    this.slam = null;
  }

  /** Whether there is any of it to be seen. */
  private out(id: CryId): boolean {
    return this.forms[id].some((e) => e.group.visible);
  }

  /** They come down out of the dark, from wherever the real ones went. */
  private gather(h: Hero): void {
    for (const [i, b] of this.flock.entries()) {
      const a = hash(i) * 6.28;
      b.p.set(h.pos.x + Math.sin(a) * (3 + 4 * hash(i + 5)), h.pos.y + 2.5 + 3 * hash(i + 9), h.pos.z + Math.cos(a) * (3 + 4 * hash(i + 5)));
      b.air = 1;
      b.go = null;
    }
  }

  event(world: World, h: Hero, e: SimEvent): void {
    if (!('hero' in e) || e.hero !== h.id) return;
    if (e.type === 'shade') {
      this.legend.shade(e.thing);
      this.shadow.hear(e.thing);
      if (e.thing === 'crows') this.gather(h);
    } else if (e.type === 'cry') {
      this.age[e.cry] = 0;
      const real = e.shouter === PELL ? world.props.find((p) => p.id === e.prop)?.cry : undefined;
      this.muddle(real && real !== e.cry && !has(h, e.cry as ThingId) ? real : null);
      this.faithful.clear();
      if (e.cry === 'giant') this.giantHere = false;
      if (e.cry === 'crows') this.gather(h);
    } else if (e.type === 'power') {
      if (e.act === 'flurry') this.punch = 0;
      if (e.act === 'gust') this.gust = 0;
      if (e.act === 'leap') this.beat = 0;
      if (e.act === 'slam') {
        const b = world.blows.findLast((q) => q.kind === 'slam' && q.hero === h.id);
        // Across the picture, from whichever side it is standing on, so that nobody has to look round it.
        if (b) this.slam = { x: b.x, z: b.z, t: 0, yaw: this.stroke(world, h, b) };
      }
      if (e.act === 'peck') this.send(world.blows.filter((q) => q.kind === 'peck' && q.hero === h.id && q.t < 0.02), h);
    }
  }

  private send(list: Blow[], h: Hero): void {
    list.forEach((b, k) => {
      for (let i = 0; i < 4; i++) {
        const bird = this.flock[(k * 7 + i * 5 + Math.floor(this.clock * 3)) % FLOCK] as Bird;
        bird.go = { x: b.x + (hash(i + k) - 0.5) * 0.7, y: h.pos.y + 1.1 + hash(i * 3 + k) * 0.7, z: b.z + (hash(i + k + 5) - 0.5) * 0.7, t: -i * 0.03, far: b.delay };
        bird.air = 1;
      }
    });
  }

  /** `dt` is the world's time; `real` is everybody else's. */
  update(world: World, h: Hero, dt: number, real: number): void {
    this.clock += dt;
    this.punch += dt;
    this.gust += dt;
    this.beat += dt;
    const c = h.cry;
    // Everyone's belief wears thin before it goes, so she has it coming to bits round her while she can still use it.
    let faith = 0;
    if (c) for (const p of world.people) if (p.belief?.hero === h.id && p.belief.cry === c.id) faith += clamp((p.belief.until - world.t) / WEARS, 0, 1);
    let to = c ? sewn(faith) : 0;
    if (c && faith > 0 && faith < 2.6) to += 0.1 * noise3(this.clock * 7, h.id, 0);
    // The moment it is said, more of it is true than there are people to hold it up.
    if (c) to = Math.max(to, 0.86 * (1 - smooth((world.t - c.since - 0.4) / 1.2)));
    // One person, once, for one heartbeat. While she thinks so there is no doubt about it at all.
    if (c && world.first) to = 1;
    const lash = 1 + 0.1 * Math.min(6, Math.hypot(h.vel.x, h.vel.z));
    this.heed(world, h);
    const cried = mightOf(h);
    // One thing at a time, on the wall, or it is only a blot.
    const b = world.country?.town.becoming ?? null;
    const only = b?.hero === h.id ? onTheWall(b) : null;
    for (const [id, list] of Object.entries(this.forms) as [CryId, Embroidery[]][]) {
      const was = this.out(id);
      // It was a goat's that she saw, and a goat's is what there is. The other sort only grow in fields.
      const mine = c?.id === id && c.prop !== 'goat' ? to : 0;
      // What a town says doesn't come and go with who is looking. It has been to bed with it.
      const s = has(h, id as ThingId);
      const known = s ? (s.size === 1 ? 0.78 : 1) : 0;
      if (known > 0) this.might[id] = mightOfSize(s?.size ?? 2);
      // It can grow while it is on her, and is seen to. Shouted as well as told, it is whichever is the bigger.
      const big = Math.max(mine > 0 ? 1 : 0, s ? swellOf(s.size) : 0) || this.swell[id];
      this.swell[id] = was ? this.swell[id] + (big - this.swell[id]) * (1 - Math.exp(-dt * 6)) : big;
      if (mine > 0) this.might[id] = Math.max(cried, known > 0 ? this.might[id] : 0);
      const dusk = this.legend.dusk(id as ThingId);
      for (const [i, e] of list.entries()) {
        dye(e, mine > 0 ? null : s);
        // Shouted, it is somebody's real head, and all that wants sewing is the coat they are both in.
        const not = id === 'twin' && (i === 0 ? mine > 0 && known === 0 && h.second !== null : mine === 0 || h.second === null);
        // Only the one of them that has a shadow has it come first.
        e.ahead = dusk;
        e.aside = clamp(e.aside + (only && only !== id ? dt : -dt) / 0.2, 0, 1);
        e.update(dt, not ? 0 : Math.max(mine, known), world.first ? 3.4 : mine > 0 ? 2.3 : 1 / SEWS, h.damp > 0 ? 3 : world.first ? 1.1 : 0.45, lash);
      }
      if (known > 0 && (list[0] as Embroidery).cover >= known) this.legend.caught(id as ThingId);
      this.age[id] = this.out(id) && was ? this.age[id] + real : 0;
    }
    this.legend.update(world, h, dt, gapsOf(world, h), only, c?.prop === 'goat');
    this.shadow.update(h, this.body.pos, dt, only);

    this.hidden = 0;
    const flick = 1 + 0.1 * Math.sin(this.clock * 17) + 0.07 * Math.sin(this.clock * 29 + 1);
    const cover = (this.forms.fire[0] as Embroidery).cover;
    this.light.power = 0;
    if (this.out('fire') || this.legend.heat <= 0) this.body.joint(BONE.chest, this.light.pos).y += cover > 0 ? 0.5 : 0;
    else this.legend.hands(this.light.pos);
    if (cover > 0) {
      // A fire wants to be brighter than whatever it is in front of, and by day that is a good deal to ask of it.
      (this.forms.fire[0] as Embroidery).glow.value = 0.95 * flick * (1 + 1.5 * night.uDay.value);
      this.light.color.set('#ff8a3a');
      this.light.power = cover * flick;
    } else if (this.legend.heat > 0) {
      this.light.color.set('#ff7a30');
      this.light.power = this.legend.heat * 0.42;
    }
    if (!this.paper) this.shine();

    const { might } = this;
    if (this.out('fire')) this.burn(h, dt, might.fire, this.from, world.ground(h.pos.x, h.pos.z), this.swell.fire);
    if (this.out('horns')) this.horns(might.horns);
    if (this.out('wings')) this.spread(h, real, might.wings);
    if (this.out('arms')) this.many(h, dt, might.arms);
    if (this.out('crows')) this.birds(h, dt);
    if (this.out('giant')) this.loom(world, h, dt, might.giant);
    else this.giantHere = false;
    if (this.out('iron')) this.stand(might.iron);
    if (this.out('ghost')) this.trail(h, dt, might.ghost);
    if (this.out('water')) this.wade(world, h, dt, might.water);
    if (this.out('twin')) this.double(h, might.twin);
    this.yarns.update(dt, world.ground, this.puller);
  }

  /** Whatever is sewn is lit by her. There is only one light to do it with, so if there are two of them it goes to the brighter. */
  shine(): void {
    const { pos } = this.light;
    her.uHer.value.set(pos.x, pos.y, pos.z, this.light.power * 0.55);
    her.uHerColor.value.copy(this.light.color);
  }

  /** How far off whoever is looking at her is, as it seems to them. There is only so much thread, and if she is wearing three things it has to go round; and less of it if they have only got half a window to look through. */
  seen(from: number, ration = 1): void {
    const out: [Embroidery, number][] = [];
    for (const e of this.legend.worn()) out.push([e, 7.5]);
    for (const [cry, l] of Object.entries(this.forms)) for (const e of l) if (e.group.visible) out.push([e, cry === 'giant' ? 11.5 : 7.5]);
    const sum = out.reduce((n, [e, near]) => n + e.count * Math.min(1, near / Math.max(from, 0.01)), 0);
    for (const [e, near] of out) {
      e.seen(from, near, Math.min(1, (THREAD * ration) / sum));
      e.ribbon(from > FLATTENS);
    }
  }

  /** Notices who has stopped believing it. Whoever it was still has hold of the end of the thread. */
  private heed(world: World, h: Hero): void {
    for (const p of world.people) {
      const still = p.belief !== null && p.belief.hero === h.id;
      if (still) this.faithful.add(p.id);
      else if (this.faithful.delete(p.id)) this.puller.set(p.pos.x, p.pos.y + 1.3, p.pos.z);
    }
  }

  /** She sits for it, wearing the whole of one thing, for as long as it takes to draw. Call what comes back when it is done. */
  sit(world: World, h: Hero, cry: CryId | null, eye: THREE.Vector3): () => void {
    const undo: (() => void)[] = [];
    // Nobody is ever drawn from the side: she is looking at them, or she is walking away.
    const to = yawTo(h.pos, eye);
    const turned = wrap(this.body.yaw - to);
    const back = Math.abs(turned) > Math.PI / 2 ? Math.PI : 0;
    undo.push(this.body.face(to + back + clamp(wrap(turned - back), -0.35, 0.35)));
    for (const r of [this.blaze, this.wing, this.arm, this.bird, this.horn, this.big, this.path, this.gate, this.haze, this.ford, this.pal, this.pair]) undo.push(r.hold());
    // As big as they would shout it, whatever else has been said about her, and with everything on the right end.
    const amiss = this.amiss;
    this.amiss = null;
    undo.push(() => (this.amiss = amiss));
    const grown = { ...this.swell };
    for (const id of Object.keys(grown) as CryId[]) this.swell[id] = 1;
    undo.push(() => Object.assign(this.swell, grown));
    if (cry === 'fire') this.burn(null, 0, 0.9, yawTo(eye, h.pos), h.pos.y);
    if (cry === 'horns') this.horns(0.9);
    if (cry === 'crows') this.portrait(h, eye);
    if (cry === 'giant') this.behind(world, h, eye);
    if (cry === 'wings') this.pin(RAISED, 0.5);
    if (cry === 'iron') this.stand(0.9);
    if (cry === 'ghost') this.trail(null, 0, 0.9);
    if (cry === 'water') this.wade(world, null, 0, 0.9);
    if (cry === 'twin') this.double(null, 0.9);
    if (cry === 'arms') {
      const was = this.reach.map((r) => ({ a: r.a.clone(), b: r.b.clone(), s: r.s }));
      // Long enough for all of them to have settled.
      for (let i = 0; i < 12; i++) this.many(h, 1 / 12, 0.9);
      undo.push(() => this.reach.forEach((r, i) => Object.assign(r, was[i])));
    }
    return () => {
      for (const f of undo) f();
    };
  }

  /** The top of the giant's hood, in the last picture of it. */
  crown(): THREE.Vector3 {
    const j = this.rest[BONE.head] as THREE.Vector3;
    return new V(-j.x, 1.9 - j.y, 0.02 - j.z).applyMatrix4(this.big.at(BONE.head));
  }

  /** Where the giant's eyes are, wherever it is standing. */
  giantEyes(): [THREE.Vector3, THREE.Vector3] | null {
    if (!this.towering) return null;
    const j = this.rest[BONE.head] as THREE.Vector3;
    const eye = (s: number): THREE.Vector3 => new V(s * 0.034 - j.x, 1.548 - j.y, 0.178 - j.z).applyMatrix4(this.big.at(BONE.head));
    return [eye(-1), eye(1)];
  }

  /** Whether that is her face, or the back of her hood. */
  facing(eye: THREE.Vector3): boolean {
    return Math.cos(wrap(this.body.yaw - yawTo(this.body.pos, eye))) > 0.2;
  }

  /** Where her eyes are, as she sits. */
  herEyes(): [THREE.Vector3, THREE.Vector3] {
    const on = this.on(BONE.head, new M());
    return [new V(-0.036, 1.548, 0.15).applyMatrix4(on), new V(0.036, 1.548, 0.15).applyMatrix4(on)];
  }

  /** Every tongue stands where it caught, but goes the way flames go: up, and back from where she is running. `view` is which way whoever it is is looking. */
  private burn(h: Hero | null, dt: number, k: number, view: number, ground: number, big = 1): void {
    if (h) {
      const to = new V(h.vel.x * -0.13, 0, h.vel.z * -0.13).addScaledVector(night.uWind.value, 0.12);
      this.lean.lerp(to, 1 - Math.exp(-dt * 6));
    }
    const face = new Q().setFromAxisAngle(UP, view + Math.PI);
    const hips = this.body.joint(BONE.hips, new V());
    const chest = this.body.joint(BONE.chest, new V());
    const [low, high] = [(this.rest[BONE.hips] as THREE.Vector3).y, (this.rest[BONE.chest] as THREE.Vector3).y];
    const p = new V();
    const up = new V();
    const tilt = new Q();
    const roll = new Q();
    const s = new V();
    const on = new M();
    const wide = (0.84 + 0.18 * k) * lerp(1, big, 0.62);
    // What is up her sleeves keeps down, if there is something on her head to be seen over the top of it.
    const crowned = h?.said.some((s) => s.part === 'head') ? 0.5 : 1;
    LICKS.forEach((l, i) => {
      const [x, y, z] = l.at;
      if (l.on !== null) p.set(x, y, z).applyMatrix4(this.on(l.on, on));
      else {
        // It goes with her, but it never lies down.
        const u = clamp((y - low) / (high - low), 0, 1);
        p.set(x * wide, 0, z).applyQuaternion(face);
        p.x += lerp(hips.x, chest.x, u);
        p.z += lerp(hips.z, chest.z, u);
        p.y = Math.max(ground + 0.03, y + lerp(hips.y - low, chest.y - high, u));
      }
      // They leap, and drop back, no two together: fast up, slow down.
      const rate = 1.7 + 0.9 * hash(i * 3 + 1);
      const beat = (this.clock * rate + hash(i * 7 + 2) * 9) % 1;
      const jump = h ? (beat < 0.25 ? beat / 0.25 : 1 - (beat - 0.25) / 0.75) : 0.5;
      const sway = h ? noise3(this.clock * 2.6, i * 3.1, 0) : 0;
      up.set(this.lean.x * (0.6 + 0.6 * hash(i + 40)), 1, this.lean.z * (0.6 + 0.6 * hash(i + 40)));
      if (!h) up.set(0, 1, 0);
      tilt.setFromUnitVectors(UP, up.normalize());
      roll.setFromAxisAngle(AHEAD, sway * 0.2);
      if (l.loose) {
        // Up, getting smaller, and then another one.
        const go = h ? (this.clock * rate * 0.5 + hash(i * 7 + 2)) % 1 : 0.3;
        p.addScaledVector(up, (0.95 * go - 0.35) * (0.7 + 0.5 * k) + (big - 1) * 1.6);
        const size = Math.sin(Math.min(1, go * 3.2) * 1.5708) * (1 - go) ** 0.7 * big;
        s.set(size, size * 1.15, size);
      } else s.set(wide, (0.62 + 0.4 * k) * (0.86 + 0.28 * jump) * big * (l.on !== null && y > 0.8 ? crowned : 1), wide);
      this.blaze.at(i).compose(p, tilt.multiply(face).multiply(roll), s);
    });
  }

  /** She has the gate on her back. It is a very old one, and it was never hung straight. */
  private stand(k: number): void {
    const s = (0.88 + 0.2 * k) * lerp(1, this.swell.iron, 0.8);
    const j = this.rest[BONE.chest] as THREE.Vector3;
    this.gate.at(0).copy(this.body.boneMatrix(BONE.chest)).multiply(new M().makeTranslation(0, 1.24 - j.y, -0.27 - j.z)).scale(new V(s, s, s)).multiply(new M().makeTranslation(0, j.y - 1.24, j.z + 0.27));
  }

  /** From the belt down she is only weather, and most of it is still where she was a moment ago. */
  private trail(h: Hero | null, dt: number, k: number): void {
    if (h) this.drift.lerp(new V(h.vel.x * -0.105, 0, h.vel.z * -0.105).addScaledVector(night.uWind.value, 0.09), 1 - Math.exp(-dt * 3.6));
    const at = this.body.joint(BONE.hips, new V());
    at.y += BELT[1] - (this.rest[BONE.hips] as THREE.Vector3).y;
    const face = new Q().setFromAxisAngle(UP, this.body.yaw);
    const wide = (0.86 + 0.24 * k) * lerp(1, this.swell.ghost, 0.75);
    this.haze.at(0).compose(at, face, new V(1, 1, 1));
    const to = new V();
    const tilt = new Q();
    for (let i = 0; i < RAGS; i++) {
      const t = this.clock * (0.5 + 0.3 * hash(i * 3)) + hash(i) * 20;
      const sway = h ? 1 : 0;
      const give = 0.75 + 0.5 * hash(i * 5 + 1);
      to.set(-this.drift.x * give * sway - 0.1 * noise3(t, i * 2.1, 0), 1, -this.drift.z * give * sway - 0.1 * noise3(t, i * 2.1, 5)).normalize();
      tilt.setFromUnitVectors(UP, to);
      // They breathe, each of them out while the next is in.
      const long = 0.97 + 0.07 * Math.sin(t * 1.9);
      this.haze.at(i + 1).compose(at, tilt.multiply(face), new V(wide * (1 + 0.1 * Math.sin(t * 1.3 + 1)), long, wide * (1 + 0.1 * Math.sin(t * 1.3 + 1))));
    }
  }

  /** As much of the river as will hold her up. It comes along behind, and lies down on whatever there is. */
  private wade(world: World, h: Hero | null, dt: number, k: number): void {
    const p = this.pool;
    if (h) {
      const on = h.grounded ? h.pos.y : Math.min(p.y, h.pos.y);
      if (Math.hypot(p.x - h.pos.x, p.z - h.pos.z) > 3 || p.y < -90) p.set(h.pos.x, h.pos.y, h.pos.z);
      const f = 1 - Math.exp(-dt * 13);
      p.set(lerp(p.x, h.pos.x, f), lerp(p.y, on, 1 - Math.exp(-dt * 18)), lerp(p.z, h.pos.z, f));
      this.spun += dt * 0.22;
    } else p.set(this.body.pos.x, this.body.pos.y, this.body.pos.z);
    const e = 0.55;
    const g = (x: number, z: number): number => {
      const y = world.ground(p.x + x, p.z + z);
      // On the real thing it lies flat.
      return y < p.y - 0.3 ? p.y : y;
    };
    const slope = new V(g(-e, 0) - g(e, 0), 2 * e, g(0, -e) - g(0, e)).normalize();
    const lie = new Q().setFromUnitVectors(UP, slope);
    const s = (0.78 + 0.34 * k) * this.swell.water;
    const at = new V(p.x, p.y + 0.012, p.z);
    const spin = (a: number): THREE.Quaternion => lie.clone().multiply(new Q().setFromAxisAngle(UP, a));
    this.ford.at(0).compose(at, spin(this.spun), new V(s, 1, s));
    this.ford.at(4).compose(at, spin(this.spun), new V(s, 0.9 + 0.22 * Math.sin(this.clock * 3.1), s));
    for (let i = 0; i < ROUNDS; i++) {
      const u = h ? (this.clock * 0.42 + i / ROUNDS) % 1 : (i + 0.8) / ROUNDS;
      const r = s * lerp(0.35, 2, u);
      this.ford.at(1 + i).compose(at, spin(-this.spun), new V(r, 1.1 - 0.5 * u, r));
    }
  }

  /** It is looking at whatever she isn't. */
  private double(h: Hero | null, k: number): void {
    const j = this.rest[BONE.chest] as THREE.Vector3;
    const t = this.clock;
    const s = (0.86 + 0.12 * k) * lerp(1, this.swell.twin, 0.6);
    const turn = h ? 0.55 + 0.5 * noise3(t * 0.6, 4, 1) + 0.25 * Math.sign(noise3(t * 0.35, 9, 2)) : 0.22;
    const nod = h ? 0.12 * noise3(t * 0.9, 2, 7) : 0;
    const e = new THREE.Euler(nod, turn, -0.2, 'ZYX');
    this.pal.at(0).copy(this.body.boneMatrix(BONE.chest)).multiply(new M().makeTranslation(0.225 - j.x, 1.375 - j.y, 0.03 - j.z)).multiply(new M().makeRotationFromEuler(e)).scale(new V(s, s, s));
    const face = new Q().setFromAxisAngle(UP, this.body.yaw);
    for (const [i, b] of [BONE.hips, BONE.chest].entries()) {
      // One steps left, and the other steps left.
      const roll = new Q().setFromAxisAngle(AHEAD, (h ? 0.05 : 0) * Math.sin(this.body.phase * Math.PI * 2 + i) * clamp(Math.hypot(h?.vel.x ?? 0, h?.vel.z ?? 0) / 4, 0, 1));
      this.pair.at(i).compose(this.body.joint(b, new V()), face.clone().multiply(roll), new V(1, 1, 1));
    }
  }

  private horns(k: number): void {
    for (let i = 0; i < BONES; i++) this.horn.at(i).copy(this.body.boneMatrix(i));
    const s = 0.86 + 0.34 * k;
    const j = this.rest[BONE.head] as THREE.Vector3;
    // They grow from the crown, not from the neck.
    const up = 1.6 - j.y;
    if (this.amiss === 'arms') {
      // All down the side, she said.
      const c = this.rest[BONE.chest] as THREE.Vector3;
      const r = s * 0.92;
      this.horn.at(BONE.head).copy(this.body.boneMatrix(BONE.chest)).multiply(new M().makeTranslation(0.13, 1.1 - c.y, 0)).multiply(new M().makeRotationZ(-1.42)).scale(new V(r, r, r)).multiply(new M().makeTranslation(0, -up, 0));
      return;
    }
    this.horn.at(BONE.head).multiply(new M().makeTranslation(0, up * (1 - s), 0)).scale(new V(s, s, s));
  }

  private spread(h: Hero, dt: number, k: number): void {
    const t = this.clock;
    const speed = Math.hypot(h.vel.x, h.vel.z);
    const run = clamp(speed / 5.5, 0, 1);
    // Six wishes: root up, root back, elbow up, elbow back, wrist up, wrist back.
    // Held high, over the heads of everybody in front of her: she has to be able to see past them, and so does whoever is playing.
    let w: readonly number[] = [0.7 + 0.05 * Math.sin(t * 2.4) + 0.07 * run * Math.sin(this.body.phase * Math.PI * 4), 0.3 + run * 0.3, 0.14, 0.12, -0.3 - 0.06 * Math.sin(t * 2.4 - 0.6), 0.16];
    let hz = 3.2;
    const since = this.age.wings;
    if (h.state === 'air') {
      const glide = h.held.jump && h.vel.y < 1.5 && h.combo !== 9;
      if (h.combo === 9) {
        w = [0.75, 1.05, 0.25, 0.3, -0.3, 0.5];
        hz = 7;
      } else if (this.beat < 0.34) {
        // One great downbeat gets her off the ground.
        const d = ramp(this.beat, 0.02, 0.24);
        w = [lerp(0.95, -0.72, d), 0.1, lerp(0.3, -0.12, d), 0, lerp(-0.7, 0.5, d), 0];
        hz = 9;
      } else if (glide) {
        const beat = Math.sin(t * 3.1) * 0.06;
        w = [-0.16 + beat, 0.05, 0.02, 0.02, 0.12 - beat * 1.6, 0.08];
        hz = 3.6;
      } else w = [0.3, 0.2, 0, 0, -0.1, 0.1];
    } else if (h.state === 'cast' || this.gust < 0.5) {
      const d = ramp(this.gust, 0.06, 0.2);
      const back = ramp(this.gust, 0.32, 0.5);
      // Forward over the top of her, rather than across the front of whoever is behind her.
      w = [lerp(0.66, 0.4, d), lerp(0.75, -1.05, d) * (1 - back) + 0.4 * back, lerp(0.2, 0.02, d), lerp(0.2, -0.4, d), lerp(-0.4, 0.12, d), lerp(0.3, -0.35, d)];
      hz = 9;
    } else if (since < 1.1) {
      // Out they come, for everyone to see.
      w = [0.3, 0.04, 0.08, 0, 0.05, 0];
      hz = 4.5;
    }
    // With an eye close behind them they go up, one either side of the picture, instead of being all of it.
    const close = h.state === 'air' ? 0 : smooth((5 - this.back) / 1.7);
    if (close > 0) w = [lerp(w[0] as number, 0.8, close), (w[1] as number) * (1 - close) - 0.3 * close, lerp(w[2] as number, 0.22, close), (w[3] as number) * (1 - close), w[4] as number, (w[5] as number) * (1 - close)];
    for (let i = 0; i < 6; i++) {
      const o = hz * Math.PI * 2;
      const f = 1 + 2 * dt * 0.62 * o;
      const oo = dt * o * o;
      const det = 1 / (f + dt * oo);
      const x = this.fan[i] as number;
      const v = this.fanV[i] as number;
      this.fan[i] = (f * x + dt * v + dt * oo * (w[i] as number)) * det;
      this.fanV[i] = (v + oo * ((w[i] as number) - x)) * det;
    }
    this.pin(this.fan, k);
  }

  /** Puts the wings on her back, held like this. */
  private pin(F: ArrayLike<number>, k: number): void {
    const back = this.on(BONE.chest, new M());
    this.wing.at(0).copy(back);
    const [a, b, c] = WING.joints;
    const s = (0.82 + 0.34 * k) * this.swell.wings;
    const e = new THREE.Euler(0, 0, 0, 'ZYX');
    for (const m of [1, -1]) {
      const o = m > 0 ? 1 : 4;
      const turn = (i: number): THREE.Matrix4 => new M().makeRotationFromEuler(e.set(0, (F[i * 2 + 1] as number) * m, (F[i * 2] as number) * m));
      // Set wide on her shoulders, so that from behind there is somebody between them.
      this.wing.at(o).copy(back).multiply(new M().makeTranslation((a[0] + ROOTS) * m, a[1] + 0.05, a[2])).multiply(turn(0)).scale(new V(s, s, s));
      this.wing.at(o + 1).copy(this.wing.at(o)).multiply(new M().makeTranslation((b[0] - a[0]) * m, b[1] - a[1], b[2] - a[2])).multiply(turn(1));
      this.wing.at(o + 2).copy(this.wing.at(o + 1)).multiply(new M().makeTranslation((c[0] - b[0]) * m, c[1] - b[1], c[2] - b[2])).multiply(turn(2));
    }
  }

  private many(h: Hero, dt: number, k: number): void {
    const back = this.on(BONE.chest, new M());
    const turn = new Q().setFromRotationMatrix(back);
    const crown = this.on(BONE.head, new M());
    const t = this.clock;
    // While it is only her shadow that has them, it keeps them all inside the light.
    const omen = this.legend.dusk('arms') > 0 && (this.forms.arms[0] as Embroidery).cover <= 0;
    const base = (1.08 + 0.3 * k) * (omen ? 0.72 : this.swell.arms);
    const x = new V();
    const z = new V();
    for (let i = 0; i < ARMS; i++) {
      const m = i % 2 === 0 ? 1 : -1;
      const tier = Math.floor(i / 2);
      const r = this.reach[i] as (typeof this.reach)[number];
      // On its head, she said: one each side, the way a stag has them.
      const head = this.amiss === 'horns' && tier === 0;
      const n = (q: number): number => noise3(t * 0.9 + i * 7, q * 5, i);
      // Spread like the ribs of a fan, each a little bent at the elbow.
      const up = (head ? 0.5 : ([1.2, 0.72, 0.24, -0.26][tier] as number)) + n(1) * 0.13;
      const bent = up + (head ? 1.0 : ([0.16, 0.4, 0.58, 0.7][tier] as number)) + n(3) * 0.2;
      const a = new V(m * Math.cos(up), Math.sin(up), -0.2 + tier * 0.07 + n(2) * 0.12).normalize();
      const b = new V(m * Math.cos(bent), Math.sin(bent), 0.16 + n(5) * 0.18).normalize();
      a.applyQuaternion(turn);
      b.applyQuaternion(turn);
      let s = base;
      let hurry = 9;
      // Three rounds of punches, and everybody gets a turn.
      for (let p = 0; p < 3; p++) {
        if (p < 2 && (i + p) % 2 === 1) continue;
        const at = 0.08 + p * 0.15;
        const go = ramp(this.punch, at - 0.07, at + 0.015) * (1 - ramp(this.punch, at + 0.06, at + 0.17));
        if (go <= 0) continue;
        const ang = h.yaw + (i / ARMS) * Math.PI * 2 + p * 0.39;
        const d = new V(Math.sin(ang), -0.04 + 0.16 * Math.sin(i * 2.4), Math.cos(ang)).normalize();
        a.lerp(d, go).normalize();
        b.lerp(d, go).normalize();
        s = lerp(s, base * 1.55, go);
        hurry = 60;
      }
      const f = 1 - Math.exp(-dt * hurry);
      r.a.lerp(a, f).normalize();
      r.b.lerp(b, f).normalize();
      r.s += (s - r.s) * f;
      const root = head ? new V(m * 0.055, 1.66, -0.02).applyMatrix4(crown) : new V(m * (0.13 + 0.03 * tier), 1.28 - tier * 0.1, -0.16 - 0.015 * tier).applyMatrix4(back);
      const put = (bone: number, o: THREE.Vector3, d: THREE.Vector3, facing: THREE.Vector3): void => {
        x.crossVectors(d, facing).normalize();
        z.crossVectors(x, d);
        this.arm.at(bone).makeBasis(x, d, z).setPosition(o).scale(new V(r.s, r.s, r.s));
      };
      const ahead = new V(0, 0.15, 1).applyQuaternion(turn);
      put(i * 2, root, r.a, ahead);
      put(i * 2 + 1, root.addScaledVector(r.a, ARM.upper * r.s), r.b, ahead);
    }
  }

  /** Crows as anybody would draw them in a hurry: a few, big, black, all round her, every wing out. */
  private portrait(h: Hero, eye: THREE.Vector3): void {
    const to = new V(eye.x - h.pos.x, 0, eye.z - h.pos.z).normalize();
    const side = new V().crossVectors(UP, to);
    const m = new M();
    const step = Math.floor(this.clock * 6);
    for (let i = 0; i < FLOCK; i++) {
      const f = FAN[i];
      const [a, r, s] = f ?? [0, 0, 0];
      const out = side.clone().multiplyScalar(Math.sin(a)).addScaledVector(UP, Math.cos(a));
      const p = new V(h.pos.x, h.pos.y + 1.22, h.pos.z).addScaledVector(out, r).addScaledVector(to, 0.1);
      // Seen from behind and a little above, which is how a child draws a bird: two strokes and a dot.
      const z = to.clone().multiplyScalar(-0.75).addScaledVector(UP, 0.62).addScaledVector(side, Math.sin(a) * 0.3).normalize();
      const x = new V().crossVectors(UP, z).normalize();
      const u = new V().crossVectors(z, x);
      const body = this.bird.at(i * 3).compose(p, new Q().setFromRotationMatrix(m.makeBasis(x, u, z)), new V(s, s, s));
      const lift = [0.8, 0.55, 0.3, 0.55][(step + i) % 4] as number;
      for (const k of [1, -1]) this.wingOf(i, body, k, lift, 0);
    }
  }

  /** One wing of a crow: how high it is held, and how far shut. Shut, it is laid back along the side of it, with the long feathers under its tail. */
  private wingOf(i: number, body: THREE.Matrix4, side: number, lift: number, shut: number): void {
    const [x, y, z] = SHOULDER;
    const s = lerp(1, 0.8, shut);
    const turn = new M().makeRotationFromEuler(new THREE.Euler(0, side * lerp(-0.12, 1.36, shut), side * lerp(lift, -1.22, shut), 'ZYX'));
    this.bird
      .at(i * 3 + (side > 0 ? 1 : 2))
      .copy(body)
      .multiply(new M().makeTranslation(side * x, y, z))
      .multiply(turn)
      .scale(new V(s, 1, lerp(1, 0.86, shut)));
  }

  /** As many of them as there is somewhere for, sat down, with everything put away; and which way each of them is looking, and how big it is. */
  roost(on: readonly (readonly [at: THREE.Vector3, yaw: number, size: number])[]): void {
    for (let i = 0; i < FLOCK; i++) {
      const [at, yaw, size] = on[i] ?? [new V(), 0, 1e-4];
      const body = this.bird.at(i * 3).compose(at, new Q().setFromEuler(new THREE.Euler(-0.5, yaw, 0, 'YXZ')), new V(size, size, size));
      for (const s of [1, -1]) this.wingOf(i, body, s, 0, 1);
    }
  }

  private birds(h: Hero, dt: number): void {
    const t = this.clock;
    const burst = h.state === 'burst';
    this.hidden = burst ? 1 : 0;
    if (burst) (this.forms.crows[1] as Embroidery).group.visible = false;
    const home = new V();
    const nose = new V();
    const out = new V();
    const m = new M();
    const f = forward(h.aim);
    // Some people have a few crows. Some people have all of them.
    const grown = this.swell.crows;
    const many = h.cry?.id === 'crows' ? FLOCK : Math.round(clamp(6 + (grown - 0.66) * 14, 6, FLOCK));
    // They fly higher over anybody who has got horns already.
    const taken = h.said.some((s) => s.part === 'head');
    // Or it was one, and it was enormous.
    const whole = this.amiss === 'giant' && h.cry?.id === 'crows';
    this.flock.forEach((b, i) => {
      const perch = whole && i > 0 ? undefined : PERCHES[i];
      let open = 0;
      if (perch) {
        const on = this.on(perch.bone, m);
        home.set(...perch.at).applyMatrix4(on);
        nose.set(...perch.nose).transformDirection(on);
        out.set(...perch.up).transformDirection(on);
        open = perch.open;
      } else if (whole) {
        // A head, two for a tail, and six to a wing, hanging off it like feathers, with their tails out: and all of them keeping
        // still for it, which nobody has ever seen crows do.
        const side = i % 2 ? 1 : -1;
        const flap = 0.17 * Math.sin(t * 4.4);
        let [x, y, z, lean] = i === 1 ? [0, 2.36, 0.3, 0] : [0.17, 0.98, -0.36, 0.2];
        if (i > 3) {
          const k = Math.floor((i - 4) / 2);
          // Along the arm of it, up from her shoulder and over.
          [x, y, z] = [0.26, 1.58, -0.2 - 0.035 * k];
          for (let j = 0; j <= k; j++) {
            const up = lerp(1.05, -0.12, j / 5) + flap * (0.6 + 0.12 * j);
            x += 0.34 * Math.cos(up);
            y += 0.34 * Math.sin(up);
          }
          lean = 0.12 + 0.3 * k + flap * (1 + 0.16 * k);
          x += 0.3 * Math.sin(lean);
          y -= 0.3 * Math.cos(lean);
        }
        x *= side;
        home.set(h.pos.x - f.z * x + f.x * z, h.pos.y + y + (taken ? 0.35 : 0), h.pos.z + f.x * x + f.z * z);
        if (i === 1) {
          nose.set(f.x, -0.16, f.z);
          out.set(0, 1, 0);
        } else {
          const s = -side * Math.sin(lean);
          nose.set(-f.z * s, Math.cos(lean), f.x * s);
          out.set(-f.x, 0, -f.z);
          open = 0.62;
        }
      } else {
        // The rest go round and round her head, a good way out, like the brim of a hat: a wide one, tipped, and another inside it
        // going the other way. None of them as low as her shoulders, or there would be nobody in the middle of it to look at.
        const n = i - PERCHES.length;
        const inner = n % 3 === 2;
        const ring = many - PERCHES.length;
        const w = (n / Math.max(1, ring)) * Math.PI * 2 + (inner ? -1 : 1) * t * (inner ? 0.95 : 0.72) + 0.25 * Math.sin(t * 0.9 + i * 2.1);
        const r = (inner ? 1.25 : 1.95) * lerp(0.88, 1.12, hash(i + 3)) * lerp(0.85, 1, grown);
        home.set(h.pos.x + Math.sin(w) * r, h.pos.y + (inner ? 2.75 : 2.2) + (taken ? 0.35 : 0) + 0.32 * Math.sin(w + 0.7) + 0.13 * Math.sin(t * 2.3 + i * 1.7), h.pos.z + Math.cos(w) * r);
        const on = inner ? -1 : 1;
        nose.set(on * Math.cos(w), 0.1, on * -Math.sin(w));
        // They lean into it.
        out.set(-Math.sin(w) * 0.55, 1, -Math.cos(w) * 0.55);
        this.aside(home, h, taken ? 1.92 : 1.68, taken ? 1.35 : 1.1);
      }
      const before = b.p.clone();
      let settle = 0;
      if (burst) {
        // Out like a thrown handful, all of it going where she is going, and in again when it gets there.
        const w = i * 2.4;
        const apart = 1 - ramp(h.st, BURST * 0.5, BURST);
        const wide = 0.2 + 2.9 * apart * Math.sqrt((i + 0.6) / FLOCK);
        const lag = (0.4 - 3.2 * hash(i + 7)) * apart;
        home.set(h.pos.x + f.x * lag - f.z * Math.cos(w) * wide, h.pos.y + 1.3 + 0.5 * apart + Math.sin(w) * wide * 0.56, h.pos.z + f.z * lag + f.x * Math.cos(w) * wide);
        b.p.lerp(home, 1 - Math.exp(-dt * 30));
        b.air = 1;
        b.go = null;
      } else if (b.go) {
        b.go.t += dt;
        const g = b.go;
        const there = ramp(g.t, 0, g.far);
        const back = ramp(g.t, g.far + 0.1, g.far + 0.55);
        const to = new V(g.x, g.y + Math.sin(g.t * 40 + i) * 0.12, g.z);
        b.p.lerpVectors(home, to, there * (1 - back));
        b.p.y += 0.7 * hump(there * (1 - back), 0, 1);
        if (g.t > g.far + 0.55) b.go = null;
        b.air = 1;
      } else {
        const far = b.p.distanceTo(home);
        const holds = perch || whole;
        const hurry = far > 0.5 || !holds ? 9 : 60;
        b.p.lerp(home, 1 - Math.exp(-dt * hurry));
        // Held on by habit; one lifts off now and then and thinks better of it.
        const itch = Math.max(0, noise3(t * 0.8 + i * 3.1, i, 4) - 0.52) * 3;
        b.air += ((holds ? clamp(far * 2.4 - 0.15 + (whole ? 0 : itch), 0, 1) : 0.75) - b.air) * Math.min(1, dt * 12);
        settle = holds ? 1 - b.air : 0;
        if (perch) b.p.addScaledVector(out, itch * 0.12);
      }
      if (dt > 0) b.v.lerp(new V().subVectors(b.p, before).divideScalar(dt), Math.min(1, dt * 18));
      const flying = b.v.lengthSq() > 0.6 ? b.v.clone().normalize() : nose;
      const z = nose.clone().multiplyScalar(settle + 0.001).addScaledVector(flying, 1 - settle).normalize();
      const u = out.clone().multiplyScalar(settle).addScaledVector(UP, 1 - settle);
      const x = new V().crossVectors(u, z).normalize();
      if (x.lengthSq() < 0.5) x.set(1, 0, 0);
      u.crossVectors(z, x);
      m.makeBasis(x, u, z);
      b.q.slerp(new Q().setFromRotationMatrix(m), 1 - Math.exp(-dt * 20));
      const full = i < many ? lerp(1, grown, perch ? 0.4 : 0.75) : 0;
      b.big += ((burst ? 0.74 : 1) * full - b.big) * (1 - Math.exp(-dt * 14));
      const size = ((perch ? 0.66 : 0.86) + 0.12 * hash(i + 31)) * b.big * (whole && i > 0 && !burst ? (i === 1 ? 2 : i < 4 ? 1.3 : 1.3 + 0.05 * Math.floor((i - 4) / 2)) : 1);
      const body = this.bird.at(i * 3).compose(b.p, b.q, new V(size, size, size));
      b.flap += dt * lerp(4, perch ? 46 : 30, b.air);
      const beat = Math.sin(b.flap + i * 1.7) * (0.25 + 0.6 * b.air) * b.air + 0.12 * b.air;
      // Holding on, when you have only just got there, is mostly a matter of holding out your wings.
      const still = 1 - b.air;
      const balance = 0.16 * Math.sin(t * 5.1 + i * 2.3) + 0.3 * noise3(t * 2.2, i, 9);
      for (const s of [1, -1]) this.wingOf(i, body, s, beat + (0.7 + balance) * open * still, smooth(clamp(still * 1.6 - 0.4, 0, 1)) * (1 - open));
    });
  }

  /** None of them may get between whoever is looking and her face, or whatever she has on her head. */
  private aside(p: THREE.Vector3, h: Hero, high: number, berth: number): void {
    if (!this.lens) return;
    const to = new V(h.pos.x, h.pos.y + high, h.pos.z).sub(this.lens);
    const far = to.length();
    to.divideScalar(Math.max(far, 0.01));
    const off = p.clone().sub(this.lens);
    const along = off.dot(to);
    if (along < 0.2 || along > far + 0.15) return;
    off.addScaledVector(to, -along);
    const d = off.length();
    // Less of one the nearer it is, since everything is.
    const room = berth * (0.3 + 0.7 * clamp(along / far, 0, 1));
    if (d >= room) return;
    if (d < 0.05) off.set(0, 1, 0);
    else off.divideScalar(d);
    off.y += 0.35;
    p.addScaledVector(off.normalize(), room - d);
  }

  /** The giant, while there is one: where it stands, or has stepped to, and how high it goes. */
  get towering(): { x: number; y: number; z: number; high: number } | null {
    return this.out('giant') && this.giantHere ? { x: this.giantNow.x, y: this.giantNow.y, z: this.giantNow.z, high: this.giantSize * 1.76 } : null;
  }

  /** Where the Tongue is about to come down, or just has. */
  get landing(): { x: number; y: number; z: number } | null {
    return this.out('giant') && this.slam ? { x: this.slam.x, y: this.giantAt.y, z: this.slam.z } : null;
  }

  /** Where it is being watched from, as near as makes no difference. */
  private eye(h: Hero): { x: number; z: number } {
    const v = forward(this.from);
    return { x: h.pos.x - v.x * this.back, z: h.pos.z - v.z * this.back };
  }

  /** Which way the blow comes: across the picture, from wherever there is somewhere to stand to do it that isn't in front of her. */
  private stroke(world: World, h: Hero, b: { x: number; z: number }, now: number | null = null, loth = 0): number {
    const far = STROKE * this.giantSize;
    const view = this.from;
    const eye = this.eye(h);
    const mine = this.giantSide || 1;
    const price = (yaw: number): number => {
      const turn = wrap(view - yaw);
      const a = Math.abs(turn);
      const f = forward(yaw);
      const p = { x: b.x - f.x * far, z: b.z - f.z * far };
      const off = Math.hypot(p.x - eye.x, p.z - eye.z);
      let cost = Math.abs(a - 1.08) + (turn * mine > 0 ? 0 : 0.35) + (clearOut(world.solids, p, this.giantSize) === p ? 0 : 1.6) + 2 * Math.max(0, 1.1 - off / this.giantSize);
      // Its hem is a third as wide as it is high, and more when it bends.
      const past = Math.abs(wrap(yawTo(eye, p) - view)) - Math.atan2(this.giantSize * 0.5, off);
      if (off < this.back + 0.5) cost += 6 * clamp(0.25 - past, 0, 0.5);
      // Nor does it hit people through a wall.
      if (blocked(world.solids, p.x, h.pos.y + 3, p.z, b.x, h.pos.y + 1.2, b.z, null)) cost += 1.4;
      return cost;
    };
    let best = now ?? view;
    // Having made up its mind it takes some shifting.
    let least = now === null ? Infinity : price(now) - loth;
    for (const side of [mine, -mine])
      for (const a of [1.08, 0.75, 1.45, 0.4, 1.8, 2.2, 2.6]) {
        const yaw = view - side * a;
        const cost = price(yaw);
        if (cost < least) [least, best] = [cost, yaw];
      }
    return best;
  }

  /** For a picture of it: all of it, right behind her, and looking at whoever is looking. */
  private behind(world: World, h: Hero, eye: THREE.Vector3): void {
    const a = yawTo(eye, h.pos);
    const x = h.pos.x + Math.sin(a) * BEHIND;
    const z = h.pos.z + Math.cos(a) * BEHIND;
    this.pose(new V(x, world.ground(x, z), z), a + Math.PI, PORTRAIT, 0);
    const j = this.rest[BONE.head] as THREE.Vector3;
    this.eyes.forEach((e, i) => e.set((i ? 1 : -1) * 0.034 - j.x, 1.548 - j.y, 0.178 - j.z).applyMatrix4(this.big.at(BONE.head)));
    this.lay(world, h.pos, { x, z }, PORTRAIT);
  }

  /** Bent over whoever it is, with its arms up, as every child knows a giant stands. `t`: it can't keep quite still. */
  private pose(at: THREE.Vector3, yaw: number, size: number, t: number): void {
    const root = new M().compose(at, new Q().setFromAxisAngle(UP, yaw), new V(size, size, size));
    root.multiply(new M().makeRotationX(0.1 + 0.03 * Math.sin(t * 1.7)));
    for (let i = 0; i < BONES; i++) this.big.at(i).copy(root).multiply(this.joint(i));
    const turn = (b: number, of: number, m: THREE.Matrix4): void => {
      const p = this.rest[b] as THREE.Vector3;
      const q = this.rest[of] as THREE.Vector3;
      this.big.at(b).copy(this.big.at(of)).multiply(new M().makeTranslation(p.x - q.x, p.y - q.y, p.z - q.z)).multiply(m);
    };
    turn(BONE.head, BONE.neck, new M().makeRotationX(0.12).multiply(new M().makeRotationZ(0.05 * Math.sin(t * 1.1))));
    for (const [m, arm, fore, hand] of [
      [1, BONE.armL, BONE.foreL, BONE.handL],
      [-1, BONE.armR, BONE.foreR, BONE.handR],
    ] as const) {
      turn(arm, BONE.chest, new M().makeRotationZ(m * (0.8 + 0.05 * Math.sin(t * 2.3 + m))));
      turn(fore, arm, new M().makeRotationZ(m * (1.05 + 0.08 * Math.sin(t * 2.3 + m + 0.8))));
      turn(hand, fore, new M().makeRotationZ(m * -0.5));
    }
  }

  private loom(world: World, h: Hero, dt: number, k: number): void {
    const lamp = world.props.find((p) => p.id === h.cry?.prop) ?? world.props.find((p) => p.cry === 'giant');
    const said = h.cry?.id === 'giant' ? null : has(h, 'giant');
    const size = said ? 2.4 * scaleOf(said.size) : 3.8 + 2 * k;
    // It stands where her shadow would fall, unless that is right in front of the camera. In a town first thing in the morning that is the sun's doing.
    const lit = said ? { x: h.pos.x + OUT.x * 60, z: h.pos.z + OUT.z * 60 } : lamp && lamp.shape !== 'sky' ? lamp : null;
    this.giantSide = sideOf(h.pos, lit, this.view, this.giantSide);
    // Nobody sees it cross the field between one picture and the next.
    const v = forward(this.view);
    // If we are looking at something else, with her behind us, then it is behind us too.
    const past = this.staged && this.lens !== null && (h.pos.x - this.lens.x) * v.x + (h.pos.z - this.lens.z) * v.z < 0.6;
    const cut = this.staged !== this.giantPosed || past !== this.giantPast || (this.staged && Math.abs(wrap(this.view - this.giantSeen)) > 0.4);
    this.giantPosed = this.staged;
    this.giantPast = past;
    this.giantSeen = this.view;
    const to = looms(world.solids, h.pos, lit, past ? this.view + Math.PI : this.view, size, this.staged ? 0 : this.giantSide, this.back, this.giantHere && !cut ? this.giantAt : null);
    const { x, z } = to;
    let yaw = h.yaw;
    let w = 0;
    if (this.slam) {
      this.slam.t += dt;
      const s = this.slam;
      w = ramp(s.t, 0.02, 0.36) * (1 - ramp(s.t, 0.74, 1.3));
      if (s.t > 1.3) this.slam = null;
    }
    if (!this.giantHere) this.giantSize = size;
    if (!this.giantHere || cut) {
      this.giantAt.set(x, h.pos.y, z);
      this.giantYaw = yaw;
      this.giantHere = true;
    }
    const g = this.giantAt;
    // If it has been left between her and the camera, it had better hurry.
    const astray = Math.abs(wrap(yawTo(h.pos, g) - this.view)) > 1.7;
    const f = 1 - Math.exp(-dt * (astray ? 11 : 3.4));
    const step = clearOut(world.solids, { x: g.x + (x - g.x) * f, z: g.z + (z - g.z) * f }, this.giantSize);
    g.set(step.x, world.ground(step.x, step.z), step.z);
    this.giantSize += (size - this.giantSize) * (1 - Math.exp(-dt * 4));
    this.giantNow.copy(g);
    if (this.staged) {
      this.pose(g, this.view + Math.PI + clamp(wrap(yawTo(g, h.pos) - this.view - Math.PI), -0.5, 0.5), this.giantSize, this.clock);
      this.lay(world, h.pos, g, this.giantSize);
      return;
    }
    if (this.slam) yaw = this.slam.yaw;
    this.giantYaw += wrap(yaw - this.giantYaw) * (1 - Math.exp(-dt * (w > 0 ? 9 : 4)));
    // It does whatever she does, and steps up to where the Tongue will come down on whoever it was meant for.
    const at = g.clone();
    if (this.slam) {
      const f = forward(this.giantYaw);
      const far = STROKE * this.giantSize;
      const foot = clearOut(world.solids, { x: lerp(g.x, this.slam.x - f.x * far, w), z: lerp(g.z, this.slam.z - f.z * far, w) }, this.giantSize);
      at.set(foot.x, world.ground(foot.x, foot.z), foot.z);
      this.giantNow.copy(at);
      // Until the Tongue comes down there is time to come at it from somewhere better, if somebody has turned round.
      // After that it only shifts if they have got it in the face.
      const eye = this.eye(h);
      const close = Math.hypot(at.x - eye.x, at.z - eye.z) < 0.34 * this.giantSize + 1.4;
      if (this.slam.t < 0.34 || (close && this.slam.t < 0.8)) this.slam.yaw = this.stroke(world, h, this.slam, this.slam.yaw, close ? 0 : 0.7);
    }
    const root = new M().compose(at, new Q().setFromAxisAngle(UP, this.giantYaw), ONE.clone().multiplyScalar(this.giantSize));
    const own = new M().copy(this.body.root).invert();
    // A shadow never leaves the ground, however fast she is running.
    const foot = (b: number): number => new V().setFromMatrixPosition(this.body.boneMatrix(b)).applyMatrix4(own).y - (this.rest[b] as THREE.Vector3).y;
    const lift = Math.max(0, Math.min(foot(BONE.footL), foot(BONE.footR)));
    root.multiply(new M().makeTranslation(0, -lift, 0)).multiply(own);
    for (let i = 0; i < BONES; i++) this.big.at(i).multiplyMatrices(root, this.body.boneMatrix(i));
    this.lay(world, h.pos, at, this.giantSize);
  }

  /** Lays the shadow along the ground, from her heels to its boots. */
  private lay(world: World, from: { x: number; z: number }, to: { x: number; z: number }, size: number): void {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const d = Math.hypot(dx, dz) || 1;
    const z = new V();
    const y = new V();
    const x = new V();
    const spot = (s: number): THREE.Vector3 => {
      const [px, pz] = [from.x + dx * s, from.z + dz * s];
      return new V(px, world.ground(px, pz), pz);
    };
    for (let j = 0; j < STRIP; j++) {
      const s = j / (STRIP - 1);
      const p = spot(s);
      z.subVectors(spot(s + 0.12 / d), spot(s - 0.12 / d)).normalize();
      x.set(dz / d, 0, -dx / d);
      y.crossVectors(z, x).normalize();
      const wide = lerp(0.5, size * 0.36, smooth(s));
      p.y += 0.035 + 0.02 * s;
      this.path.at(j).makeBasis(x.multiplyScalar(wide), y, z).setPosition(p);
    }
  }

  /** Everything that any of it hangs on, but for her own bones. */
  *rigs(): Iterable<Rig> {
    yield* [this.blaze, this.wing, this.arm, this.bird, this.horn, this.big, this.path, this.gate, this.haze, this.ford, this.pal, this.pair];
    for (const m of this.legend.made.values()) yield m.rig;
  }

  /** Whatever there is of that one thing, for anybody who wants to know what colours it was done in. */
  threadOf(thing: ThingId): Embroidery | null {
    const own = (this.forms as Partial<Record<ThingId, Embroidery[]>>)[thing]?.[0];
    if (own) return own;
    for (const [cut, m] of this.legend.made) if (cut === thing || cut.startsWith(`${thing} `)) return m.e;
    return null;
  }

  /** How many stitches are out there at this moment. */
  get stitches(): number {
    return [...Object.values(this.forms).flat(), ...[...this.legend.made.values()].map((m) => m.e)].reduce((n, e) => n + (e.thread.visible && e.group.visible ? e.count : 0), 0);
  }
}
