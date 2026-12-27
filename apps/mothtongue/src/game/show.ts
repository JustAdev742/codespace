// Everything a world looks like. It reads the simulation and never writes to it.

import { tagOf } from '../sim/firsthand.ts';
import { signOf } from '../sim/signs.ts';
import { awayTo } from './visits.ts';
import * as THREE from 'three';
import { Face, FolkActor, HeroActor } from '../render/act.ts';
import { night, paint } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { Fx } from '../render/fx.ts';
import { Gold } from '../render/gold.ts';
import { Hoop } from '../render/hoop.ts';
import { Loose } from '../render/loose.ts';
import { CUTS } from '../render/legend.ts';
import { Away, Lamb, Rudeness, nurse } from '../render/carried.ts';
import { WhiteHill } from '../render/whitehill.ts';
import { UNDER_IT, goes, overThere } from '../sim/linen.ts';
import { ClayRoom, type ClayCast } from './clay.ts';
import { CitySet } from '../render/cityset.ts';
import { Colossus } from '../render/colossus.ts';
import { Adored } from '../render/adored.ts';
import { Astray } from '../render/astray.ts';
import { Monument } from '../render/monument.ts';
import { Grand } from '../render/grand.ts';
import { Duel } from '../render/duel.ts';
import { Locals } from '../render/locals.ts';
import { hash } from '../render/noise.ts';
import { Likeness } from '../render/likeness.ts';
import { Rumour } from '../render/rumour.ts';
import { DRAWN, Tellers } from '../render/teller.ts';
import { HillSet, since } from '../render/hill.ts';
import { UplandSet, blankAt } from '../render/upland.ts';
import { Label } from '../render/label.ts';
import { FieldSet, GOLD_LAYER, ONLY, SHADE_LAYER, shadeMat } from '../render/set.ts';
import { Board } from '../render/draft.ts';
import { Snow } from '../render/snow.ts';
import { Told } from '../render/told.ts';
import { ValleySet, makeBank } from '../render/valley.ts';
import { Hung } from '../render/fireside.ts';
import { TallCoat } from '../render/tallcoat.ts';
import { Word } from '../render/word.ts';
import { HIM } from '../sim/gap.ts';
import { IT } from '../sim/reckon.ts';
import { LARK } from '../sim/fair.ts';
import { bodyBy } from '../sim/powers.ts';
import { GONE } from '../sim/upland.ts';
import type { Made, Puppet } from '../sculpt/jobs.ts';
import { geometryOf, spend } from '../render/freight.ts';
import { BONE } from '../sculpt/rig.ts';
import type { ThingName } from '../sculpt/things.ts';
import { LOGS } from '../sim/camp.ts';
import { LOG, hearth, whoLeans } from '../sim/fire.ts';
import { BRAM } from '../sim/folk.ts';
import { extent, girth } from '../sim/sayings.ts';
import { blocked } from '../sim/glimpse.ts';
import { idOf } from '../sim/souls.ts';
import { THE_INN } from '../sim/town.ts';
import type { CryId, Hero, SimEvent, World } from '../sim/types.ts';
import { ROOM as INDOORS, SINGING, SQUARE, inTown, toTown, townYaw } from '../sim/valley.ts';
import { PLINTH } from '../sim/city.ts';
import { STOOD, hillY } from '../sim/hill.ts';
import { before } from '../sim/past.ts';
import { clamp, forward, lerp, smooth, wrap, yawTo, type Vec3 } from '../sim/vec.ts';
import { Body } from '../render/body.ts';
import { thinner } from '../render/coarse.ts';
import { Underfoot } from '../render/underfoot.ts';
import { LOOKS_UP } from './city.ts';
import { makeHer, type Country, type Which } from './cast.ts';
import { AWAY_FOR, Pane, type Worn } from './pane.ts';
import type { Take } from './take.ts';
import { SLIGHT, houseClear, rackClear, slightClear, thornClear } from './thorn.ts';
import { still } from './still.ts';

/** Where a picture is taken from. */
export interface Shot {
  pos: { x: number; y: number; z: number };
  look: { x: number; y: number; z: number };
  fov: number;
  /** How far off things are sharp. */
  focus: number;
  /** And for how far beyond that: 1 unless it says so. */
  deep?: number;
  /** Things nearer than this go soft: about a third of the focus unless it says so. */
  soft?: number;
}

export interface Cast {
  /** Which of them it is that is being her. */
  as: Which;
  things: Record<ThingName, Made>;
  hero: Puppet & { seam?: readonly (readonly [number, number, number])[] };
  folk: Puppet[];
}

/** Somebody else being her, whoever that is. */
interface Other {
  a: HeroActor;
  told: Told;
  at: Track | null;
}

interface Track {
  x: number;
  y: number;
  z: number;
  yaw: number;
  px: number;
  py: number;
  pz: number;
  pyaw: number;
}

const track = (p: { x: number; y: number; z: number }, yaw: number): Track => ({ x: p.x, y: p.y, z: p.z, yaw, px: p.x, py: p.y, pz: p.z, pyaw: yaw });
const follow = (t: Track, p: { x: number; y: number; z: number }, yaw: number): void => {
  t.px = t.x;
  t.py = t.y;
  t.pz = t.z;
  t.pyaw = t.yaw;
  t.x = p.x;
  t.y = p.y;
  t.z = p.z;
  t.yaw = yaw;
  // Things that jump further than anyone can run have been moved, not moving.
  if (Math.hypot(t.x - t.px, t.z - t.pz) > 2) {
    t.px = t.x;
    t.py = t.y;
    t.pz = t.z;
    t.pyaw = t.yaw;
  }
};

/** How wide and how high she is, in metres, as each of the things they say. */
const ROOM: Record<Exclude<CryId, 'giant'> | 'none', readonly [number, number]> = {
  none: [0.8, 1.75],
  fire: [1.7, 2.5],
  wings: [3.8, 2.7],
  horns: [1.6, 2.6],
  arms: [2.6, 2.75],
  crows: [2.9, 3.3],
  iron: [1.5, 2.3],
  ghost: [1.9, 2.1],
  water: [2.5, 2],
  twin: [1.6, 2.1],
};

/** In the cottage, with the door shut or without. */
const indoors = (x: number, z: number): boolean => {
  const { u, v } = toTown(x, z);
  return u > INDOORS.u0 && u < INDOORS.u1 && v > INDOORS.v0 && v < INDOORS.v1;
};

const KEY = new THREE.Color('#ffb98a');
/** With half a page each, everything is that much smaller: this many times as far off as it is. */
const HALVED = 1.35;
/** How much of whatever this is made of has been worn away. */
const wornOf = (body: Body): Worn => (body.mesh.material as THREE.Material).userData.worn as Worn;
/** Whoever is having their portrait done, and nobody else, is on this layer. */
const SITTING = 6;
/** Whoever has hold of the Tongue before she does. */
const MARL = idOf('marl');
/** Nobody can see what anybody is doing in the field from further down the road than this. */
const OUT_OF_SIGHT = 47;
/** Where the portrait of somebody bigger than they are is kept. */
const BIG = 999;
/** Until she is this far from the middle of the field, the moon has the whole of the field to do. */
const FIELDS_EDGE = 13;

export class Show {
  readonly r: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly print: Print;
  /** The same, for half a page. */
  private half: Print | null = null;
  /** All of the page, for one person or for a picture that both of them are looking at. */
  private readonly whole = new Pane(0, 3 + SLIGHT.length);
  /** Or half of it each. */
  private readonly halves: Pane[] = [];
  /** Whichever there are at the moment. */
  views: readonly Pane[] = [this.whole];
  /** The one that is being looked through this minute. */
  private now: Pane = this.whole;
  readonly set: FieldSet;
  readonly heroes: HeroActor[] = [];
  readonly folk: FolkActor[] = [];
  readonly told: Told[] = [];
  readonly gold: Gold;
  private readonly board: Board;
  /** A stitched picture each. */
  readonly hoops: Hoop[] = [];
  readonly fx: Fx;
  private readonly underfoot = new Underfoot();
  /** What is hanging off the back of each of them. */
  readonly threads: Loose[] = [];
  /** How far everything has closed in from the edges because the whole of it has been stopped, and how much there is left to see it on. */
  readonly stopped = { linen: 0, lit: 1 };
  /** The whole world is holding its breath behind a cloth, and doesn't need its shadows seen to. */
  still = false;
  /** How far off a cloth is hanging that covers nearly everything, if one is. */
  front = 0;
  /** She has pulled it before, and knows what it does. */
  pulled = false;
  /** Where she was before any of it, if anybody has made that. */
  home: HillSet | null = null;
  /** The top of the hill, once somebody has put it up. */
  upland: UplandSet | null = null;
  /** Everything past the field gate, once there is anything there. */
  valley: ValleySet | null = null;
  locals: Locals | null = null;
  /** What they say about one of them. */
  colossus: Colossus | null = null;
  /** Somebody else who does her: as large as life, and with everything said about them that is said about her. */
  rival: Other | null = null;
  /** Whoever goes on as her for a living; and whoever it is that all of it was said about, in the end. */
  private others: { stage: Other; square: Other } | null = null;
  readonly duel: Duel;
  /** And the story, on its way there without her. */
  rumour: Rumour | null = null;
  /** And everybody who told it, sitting for whoever is going to sew them. */
  tellers: Tellers | null = null;
  private readonly cast: Cast;
  private readonly heroTrack: Track[] = [];
  private readonly folkTrack: Track[] = [];
  /** Draw calls and triangles in the last picture, shadows and all. */
  stats = { calls: 0, triangles: 0 };
  private readonly wind = new THREE.Vector3();

  constructor(r: THREE.WebGLRenderer, cast: Cast, w: number, h: number, print = new Print(r, w, h)) {
    this.r = r;
    this.cast = cast;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false;
    this.print = print;
    this.small = clamp(860 / h, 1, 1.7);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.set = new FieldSet(cast.things);
    this.bank = makeBank();
    this.scene.add(this.set.group, this.bank);
    this.set.group.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(SITTING);
    });
    const she = this.dress(cast.hero);
    this.told.push(new Told(cast.hero, she.body, SHADE_LAYER));
    cast.folk.forEach((p, i) => this.folk.push(new FolkActor(p, paint({ key: 'puppet', figure: 0.75 }), i, SHADE_LAYER)));
    for (const a of this.folk) this.scene.add(...a.body.parts);
    this.scene.add(...this.told.map((t) => t.group));
    const { tracks } = this.set;
    for (const f of this.folk) f.body.onPlant = (x, y, z, yaw, side) => tracks.step(x, y, z, yaw, side, f.id === BRAM ? 1.3 : 1 + 0.12 * hash(f.id + 3), f.id === BRAM ? 1 : 0.85);
    // The crowd, and anything only the player can see, stay out of the pictures people have of her.
    for (const f of this.folk) for (const m of f.body.parts) if (m !== f.body.shade) m.layers.set(GOLD_LAYER);
    this.gold = new Gold(this.folk, this.heroes);
    this.board = new Board(cast.things);
    this.board.add(she.body, (this.told[0] as Told).forms, 'hers');
    this.whole.hoop = new Hoop(new THREE.Mesh(geometryOf(cast.things.hoop.skin), paint({ key: 'puppet', solid: true })), this.board, ONLY[0]);
    this.hoops.push(this.whole.hoop);
    this.fx = new Fx(this.gold.floss, this.heroes, this.folk, cast.hero.seam ?? [], this.set.windows.asleep);
    this.threads.push(new Loose(she.body, (this.told[0] as Told).yarns, cast.hero.seam ?? [], ONLY[0]));
    this.gold.other = (id) => (id < 0 ? this.heroes[-1 - id] : this.locals?.actors.get(id))?.body ?? null;
    this.duel = new Duel(this.gold.floss);
    this.tags = new Label(this.gold.floss);
    this.astray = new Astray(this.gold.floss);
    this.spare = new Label(this.gold.floss);
    this.scene.add(this.underfoot.mesh, this.gold.group, this.hoop.group, this.fx.group, this.thread.tag, this.tags.mesh, this.spare.mesh, this.word.group, this.coat.group);
    // Whoever mixed the paint has mixed it by now.
    this.print.uniforms.uStuff.value = night.uStuff.value;
    this.used(Object.entries(cast.things) as [ThingName, Made][], cast.folk);
  }

  /** Nobody is going to cut any more bits out of these; though somebody may want a picture of one. */
  private used(things: Country['own'], people: readonly Puppet[] = []): void {
    for (const [name, m] of things) {
      if (DRAWN.has(name)) geometryOf(m.skin);
      spend(m);
    }
    for (const p of people) spend(p);
  }

  /** Looking out of whichever it is. */
  get cam(): THREE.PerspectiveCamera {
    return this.now.cam;
  }
  get hoop(): Hoop {
    return this.now.hoop;
  }
  get thread(): Loose {
    return this.threads[0] as Loose;
  }

  /** Stands somebody up who can be forgotten by anybody except whoever is playing them. */
  private dress(made: Puppet): HeroActor {
    const n = this.heroes.length;
    const she = this.clad(made);
    this.heroes.push(she);
    // Everybody leaves tracks. Hers are smaller than most, and nobody's are the size of Bram's.
    const { tracks } = this.set;
    she.body.onPlant = (x, y, z, yaw, side) => {
      tracks.step(x, y, z, yaw, side, 0.94, 1);
      this.told[n]?.legend.plant(x, y, z);
    };
    return she;
  }

  private clad(made: Puppet): HeroActor {
    // Whatever else is forgotten, she isn't. Not by whoever is looking at her.
    const wet = { value: new THREE.Vector2(0, 2) };
    const darn = { value: 0 };
    const clay = paint({
      key: 'her', figure: 1, kept: true, uniforms: { uWet: wet, uDarn: darn }, declareFragment: 'uniform vec2 uWet;\nuniform float uDarn;',
      // Wool holds a great deal of river, and goes dark with it.
      tint: `{
  float soaked = uWet.x * (1.0 - smoothstep(uWet.y - 0.1, uWet.y + 0.1, vRest.y + 0.14 * (grain.height - 0.5)));
  float cloth = 1.0 - step(abs(vSurf.x - 1.9), 0.25);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.4, 0.37, 0.4), soaked * cloth);
  roughnessFactor = mix(roughnessFactor, 0.3 + 0.3 * grain.hollow, soaked * 0.85);
  totalEmissiveRadiance *= mix(1.0, 0.4, soaked * cloth);
  float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
  totalEmissiveRadiance += uRim * soaked * (0.16 * pow(edge, 5.0) + 0.05 * smoothstep(0.55, 0.85, grain.height) * edge);
  // Somebody has been at her left elbow with a yard of grey: over one and under the next, up and down, and then across.
  if (uDarn > 0.0) {
    vec3 q = vRest.xyz - vec3(0.349, 1.062, 0.034);
    float down = dot(q, vec3(0.62, -0.784, 0.04));
    vec3 off = q - down * vec3(0.62, -0.784, 0.04);
    float turned = atan(dot(off, vec3(0.784, 0.62, 0.0)), -off.z) - 0.72;
    vec2 w = vec2(down, length(off) * turned) / 0.0094;
    w += 0.35 * vec2(sin(w.y * 0.9), sin(w.x * 1.3 + 1.0));
    float ragged = 5.6 + 0.6 * sin(floor(w.x) * 2.7) + 0.4 * sin(floor(w.y) * 1.9);
    float here = cloth * step(abs(w.x), 5.6 + 0.5 * sin(floor(w.y) * 2.3)) * step(abs(w.y), ragged) * step(w.x, mix(-6.5, 6.5, uDarn));
    vec2 f = fract(w) - 0.5;
    float over = mod(floor(w.x) + floor(w.y), 2.0);
    float strand = mix(abs(f.x), abs(f.y), over);
    float lit = 1.0 - smoothstep(0.24, 0.5, strand);
    vec3 grey = mix(vec3(0.052, 0.064, 0.074), mix(vec3(0.17, 0.2, 0.225), vec3(0.2, 0.215, 0.2), over), lit);
    diffuseColor.rgb = mix(diffuseColor.rgb, grey, here);
    totalEmissiveRadiance *= mix(1.0, 0.5 + 0.3 * lit, here);
  }
}`,
    });
    const she = new HeroActor(made, clay, SHADE_LAYER);
    she.wet = wet.value;
    she.darn = darn;
    this.scene.add(...she.body.parts);
    return she;
  }

  /** Somebody who has been living as her since Tuesday, a piece at a time. They are the same shape. That is the whole trouble. */
  async understudy(made: Puppet): Promise<void> {
    if (this.rival) return;
    const breath = this.breather();
    const a = this.clad(made);
    const { tracks } = this.set;
    a.body.onPlant = (x, y, z, yaw, side) => tracks.step(x, y, z, yaw, side, 0.94, 1);
    a.body.show(false, 0);
    await breath();
    // Whoever it is goes on as the first of them, whoever the last of them is; there is only the one costume.
    const told = new Told(made, a.body, SHADE_LAYER, this.told[0] as Told, true, this.cast.as === 0);
    told.group.visible = false;
    this.scene.add(told.group);
    await breath();
    this.fx.other(a);
    this.gold.rival = a;
    await this.hand([told.group, ...a.body.parts], breath);
    this.rival = { a, told, at: null };
  }

  /** Both of them, for as long as there are two. */
  private pretend(world: World, dt: number, slow: number, alpha: number): void {
    const { rival } = this;
    if (!rival) return;
    if (this.grand?.here) return;
    const { a, told } = rival;
    const [one, she] = [this.told[0], this.heroes[0]];
    const r = world.rival;
    if (one && she) this.duel.update(world, slow, { legend: one.legend, body: she.body }, { legend: told.legend, body: a.body });
    if (!r) {
      if (a.body.shade.visible || told.group.visible) {
        a.body.show(false, 0);
        told.group.visible = false;
      }
      rival.at = null;
      return;
    }
    const t = (rival.at ??= track(r.pos, r.yaw));
    const at = { x: lerp(t.px, t.x, alpha), y: lerp(t.py, t.y, alpha), z: lerp(t.pz, t.z, alpha) };
    a.update(world, r, at, t.pyaw + wrap(t.yaw - t.pyaw) * alpha, dt, this.wind, null);
    const { cam } = this;
    a.thin = this.staged ? 0 : 0.9 * smooth(clamp((1.35 - cam.position.distanceTo(this.spot.set(at.x, at.y + 1.2, at.z))) / 0.6, 0, 1));
    told.view = this.staged?.yaw ?? r.view;
    told.from = yawTo(cam.position, at);
    told.staged = this.staged !== null;
    told.back = Math.hypot(cam.position.x - at.x, cam.position.z - at.z);
    told.lens = cam.position;
    told.group.visible = true;
    told.update(world, r, slow, dt);
    a.body.mesh.visible = a.body.shade.visible = told.hidden < 0.5;
    wornOf(a.body).value = Math.max(a.thin, told.legend.thin);
  }

  /** Tenter, and who is to be found there; and what everybody else has come to see. */
  /** And the last of it, which is mostly cloth. */
  async lastly(made: Country, clay: ClayCast): Promise<void> {
    if (this.white || !this.city || !this.home) return;
    const breath = this.breather();
    const wheel = new ClayRoom(clay, true);
    wheel.resize(this.aspect);
    await breath();
    const white = new WhiteHill(made.things, wheel, this.city.cloths);
    white.sample();
    const marl = this.locals?.actors.get(idOf('marl'));
    if (marl) await white.gild(marl.body, breath);
    this.scene.add(white.group);
    await this.hand([white.group], breath);
    white.group.visible = false;
    this.white = white;
    this.used(made.own.filter(([n]) => n !== 'tenterframe'), marl ? [marl.body.made] : []);
  }
  /** How many of them have been let go of, that there has been a thread for. */
  private sent = 0;
  white: WhiteHill | null = null;

  async further(made: Country): Promise<void> {
    if (this.city || !this.upland || !this.rival) return;
    const breath = this.breather();
    const locals = await this.people(made, breath);
    const city = new CitySet(made.things);
    await breath();
    this.upland.city = city;
    this.upland.group.add(city.group);
    // There is only the one costume, and it is the first of them's. What is standing in the square is whoever this is about.
    const stage = this.rival;
    const bare = this.cast.as !== 0;
    let square = stage;
    if (bare) {
      const a = this.clad(this.cast.hero);
      a.body.show(false, 0);
      await breath();
      const told = new Told(this.cast.hero, a.body, SHADE_LAYER, this.told[0] as Told, true, true);
      told.group.visible = false;
      this.scene.add(told.group);
      await breath();
      await this.hand([told.group, ...a.body.parts], breath);
      square = { a, told, at: null };
    }
    const grand = await Grand.sew(square.a.body.made, square.a, square.told, SHADE_LAYER, breath, bare);
    this.others = { stage, square };
    await breath();
    this.scene.add(grand.group, this.snow.mesh);
    await this.hand([city.group, locals.group, grand.group, this.snow.mesh], breath);
    this.grand = grand;
    this.city = city;
    const enid = made.souls.find(([k]) => k === 'enid');
    const her = locals.actors.get(idOf('enid'));
    if (!enid || !her) return;
    await breath();
    const adored = await Adored.sew(enid[1], her, this.told[0] as Told, this.gold.floss, SHADE_LAYER, breath);
    this.scene.add(adored.group);
    await this.hand([adored.group], breath);
    adored.group.visible = false;
    this.adored = adored;
    // There is always somebody who wants one more frame to stretch something on; and there are two things that will be wanted on the hill.
    this.used(made.own.filter(([n]) => !['tenterframe', 'lowhouse', 'stool'].includes(n)), made.souls.map(([, p]) => p));
  }
  /** Somebody else, and what they have made of her. */
  private adored: Adored | null = null;
  city: CitySet | null = null;
  grand: Grand | null = null;
  private readonly snow = new Snow();
  private hooked: World['cost'] = null;

  /** What there is on the hooks, all along the side of the road; and over the hills from each of them, whoever said it. */
  private hooks(world: World, dt: number): void {
    const { city } = this;
    const c = world.cost;
    if (c?.scene === 'back' && c.visit) {
      if (this.hooked === c) return;
      this.hooked = c;
      // It has been on them all this time, and it goes all the way back to where it is holding something up.
      const v = c.visit;
      const from = new THREE.Vector3();
      const w = v.at;
      const far = awayTo(w);
      const b = new THREE.Vector3(far.x, w.y + far.y, far.z);
      this.gold.floss.add({
        width: 0.027, color: [0.86, 0.5, 0.11], glow: 0.62, loose: 0.04,
        live: (s, by) => {
          this.bodyOf(v.who)?.point(BONE.chest, 0.02, 1.25, 0.15, from);
          s.a.copy(from);
          s.b.copy(b);
          s.c.lerpVectors(from, b, 0.3).y -= 5.5;
          // Then they say it, and there is nothing on the other end; and off it goes, slowly, and then all at once.
          if (v.part === 'after' || (v.part === 'aloud' && c.t > c.n + 0.55)) {
            s.tail = Math.min(1, s.tail + by * (0.01 + 1.05 * s.tail));
            s.loose = Math.min(0.6, s.loose + by * 0.35);
          }
          return this.hooked === c && s.tail < 1;
        },
      });
      return;
    }
    const up = this.white?.group.visible ? this.white : null;
    if (!city || !c || !(city.group.visible || up)) {
      this.hooked = null;
      return;
    }
    const { cloths } = city;
    const { pieces } = c.kept;
    if (up) {
      // She hasn't got to say anything. It goes to whoever wants it, and goes a long way.
      const n = c.kept.given.length;
      if (this.hooked !== c) {
        this.hooked = c;
        this.sent = n;
      }
      for (; this.sent < n; this.sent++) {
        const k = this.sent;
        const i = pieces.findIndex((p) => p.said.part === c.kept.given[k]?.part);
        cloths.lose(i);
        const a = cloths.middle(i, new THREE.Vector3());
        // Into the lap of whoever is going to be telling it.
        const lap = overThere(k, UNDER_IT.out + 0.32, UNDER_IT.along + 0.34);
        const b = new THREE.Vector3(lap.x, world.ground(lap.x, lap.z) + 0.78, lap.z);
        const { there } = goes(k);
        for (let j = 0; j < 5; j++) {
          const side = (j - 2) * 0.16;
          let gone = -0.13 * j;
          this.gold.floss.add({
            width: j === 2 ? 0.034 : 0.02, color: [0.86, 0.5, 0.11], glow: 0.62, loose: 0.1, head: 0,
            live: (s, by) => {
              gone += by;
              s.a.set(a.x, a.y + side * 1.6, a.z + side);
              s.b.copy(b);
              s.c.lerpVectors(a, b, 0.4).y += 11 + j * 0.9;
              s.c.z += (j - 2) * 2.4;
              s.head = clamp(gone / (there + 0.65), 0, 1) ** 1.35;
              s.tail = clamp((gone - 1.4) / (there + 1.1), 0, 1) ** 1.35;
              if (s.head > 0.985) up.lights(k);
              return this.hooked === c && s.tail < 1;
            },
          });
        }
      }
      cloths.update(this.r, dt, (hero) => this.likenessOf(hero) ?? this.likenessOf(0));
      return;
    }
    if (this.hooked !== c) {
      this.hooked = c;
      if (c.scene === 'city' || c.scene === 'chair') city.stand(pieces.length);
      cloths.hang(pieces, [], c.kept.just);
      if (c.scene === 'city')
        pieces.forEach((p, i) => {
          if (p.off || p.fast) return;
          const a = cloths.middle(i, new THREE.Vector3());
          a.y += 0.62;
          const to = p.said.truth;
          const d = new THREE.Vector3(to.x - a.x, 0, to.z - a.z).normalize();
          const b = a.clone().addScaledVector(d, 74);
          b.y += 17;
          this.gold.floss.add({
            width: 0.034, color: [0.66, 0.37, 0.075], glow: 0.3, loose: 0.05,
            live: (s, by) => {
              s.a.copy(a);
              s.b.copy(b);
              s.c.lerpVectors(a, b, 0.42).y -= 9.5;
              // Taken back, or sewn down: either way there is nobody on the other end of it.
              if (p.off || p.fast) s.tail = Math.min(1, s.tail + by * 0.34);
              return this.hooked === c && s.tail < 1;
            },
          });
        });
    }
    pieces.forEach((p, i) => {
      if (p.off && p.said.part !== c.kept.just) cloths.lose(i);
      if (p.fast) cloths.fasten(i);
    });
    cloths.update(this.r, dt, (hero) => this.likenessOf(hero) ?? this.likenessOf(0));
  }

  /** It was all of that, and now it is a lot of thread. */
  private comesOff(world: World, part: string): void {
    const { grand } = this;
    const r = world.rival;
    const p = world.cost?.kept.pieces.find((q) => q.said.part === part && q.off);
    if (!grand || !r || !p) return;
    const k = grand.tall;
    const [wide, high] = extent(p.said) ?? [0.9, 1.8];
    const [low, top] = ({ head: [1.45, Math.max(1.9, high)], hands: [0.55, 1.5], back: [0.45, Math.max(1.7, high)], feet: [0.02, 0.55], shadow: [0.1, 1.85] } as const)[p.said.part];
    this.snow.fall(grand.told.threadOf(p.said.thing), { x: r.pos.x, z: r.pos.z, yaw: r.yaw, wide: Math.min(1.5, wide) * k, deep: 0.8 * k, low: r.pos.y + low * k, high: r.pos.y + top * k }, r.pos.y + 0.03);
  }

  /** All forty feet of it, or as much of it as there is left. It is seen to first, because of who it might have hold of. */
  private towers(world: World, dt: number, slow: number, alpha: number): void {
    const { rival, grand } = this;
    const it = world.cost?.it;
    const r = world.rival;
    if (!grand || !rival) return;
    if (!it || !r) return grand.away();
    const t = (rival.at ??= track(r.pos, r.yaw));
    const at = { x: lerp(t.px, t.x, alpha), y: lerp(t.py, t.y, alpha), z: lerp(t.pz, t.z, alpha) };
    // Nobody has looked up yet, and nobody is to know that there is anything up there.
    const { cost } = world;
    const seen = !(cost?.scene === 'city' && (cost.part === 'road' || cost.part === 'desk' || (cost.part === 'mark' && cost.t < LOOKS_UP)));
    grand.update(world, r, it, at, t.pyaw + wrap(t.yaw - t.pyaw) * alpha, dt, slow, this.cam.position, this.wind, seen, this.staged !== null);
    rival.a.body.mesh.visible = rival.a.body.shade.visible = false;
    if (rival.a.body.far) rival.a.body.far.visible = false;
  }

  /** The shape of the whole picture, however much of it anybody has got. */
  get aspect(): number {
    return this.whole.cam.aspect;
  }

  /** Somebody has just sat down, and has never been anything yet. */
  sat(world: World, i: number): void {
    const h = world.heroes[i];
    if (!h) return;
    this.heroTrack[i] = track(h.pos, h.yaw);
    this.heroes[i]?.body.reset();
    this.told[i]?.begin();
  }

  /** And whoever has got up again has taken everything that was about them away. */
  left(i: number): void {
    this.absent(i);
    this.heroTrack.length = Math.min(this.heroTrack.length, i);
    this.gold.ties[i]?.clear();
  }

  /** What somebody wears in anybody else's picture of them, for the long film. */
  likenessOf(i: number): Likeness | null {
    return this.hung?.likenesses[i] ?? this.rumour?.spare ?? null;
  }

  /** Whether there is anybody made to be the other one. */
  get able(): boolean {
    return this.halves.length === 2;
  }

  /**
   * Makes somebody for a friend to be, and everything anybody could ever say about them, a piece at a time, so that
   * whoever is in the middle of a fight feels nothing. Most of it has been sewn once already, and only wants lending.
   */
  async join(made: Cast['hero'], town: Country): Promise<void> {
    if (this.able) return;
    const { r, print, tellers, hung, gold } = this;
    const breath = this.breather();
    const first = this.told[0] as Told;
    const they = this.dress(made);
    this.absent(1);
    await breath();
    const told = new Told(made, they.body, SHADE_LAYER, first, true);
    this.told.push(told);
    this.scene.add(told.group);
    this.absent(1);
    await breath();
    for (const c of CUTS) {
      told.legend.ready(c);
      await breath();
    }
    this.board.add(they.body, told.forms, 'theirs');
    gold.another();
    this.fx.add(they, made.seam ?? []);
    await breath();
    const { wood } = this.whole.hoop;
    const hoop = new Hoop(new THREE.Mesh(wood.geometry, wood.material), this.board, ONLY[1]);
    hoop.likeness = this.whole.hoop.likeness;
    this.hoops.push(hoop);
    const thread = new Loose(they.body, told.yarns, made.seam ?? [], ONLY[1]);
    this.threads.push(thread);
    this.scene.add(hoop.group, thread.tag);
    // Something to eat out of, and something to pour from.
    const kitchen = paint({ key: 'puppet' });
    they.lend(geometryOf(town.things.bowl.skin), geometryOf(town.things.spoon.skin), kitchen);
    const jug = new THREE.Mesh(geometryOf(town.things.flagon.skin), kitchen);
    jug.matrixAutoUpdate = jug.frustumCulled = jug.visible = false;
    they.jug = jug;
    this.scene.add(...they.meal, jug);
    if (hung) {
      hung.likenesses[1] = new Likeness(made, they, told, 'theirs');
      await breath();
      await hung.ready(r);
    }
    if (tellers && this.locals) {
      tellers.guest('friend', this.locals.guest(made, they.body));
      tellers.guest('hood', this.locals.guest(this.cast.hero, (this.heroes[0] as HeroActor).body));
    }
    await this.hand([told.group, ...they.body.parts, ...they.meal, jug, (gold.ties[1] as (typeof gold.ties)[number]).group, hoop.group], breath);
    const { width, height } = print.target;
    const half = (this.half = new Print(r, Math.ceil(width / 2), height, print.samples));
    // It is one lamp, one eye and one clock, whichever half anybody is looking at.
    const { uFade, uFadeTo, uDim, uShut, uDrain, uTime, uExposure, uStuff } = print.uniforms;
    Object.assign(half.uniforms, { uFade, uFadeTo, uDim, uShut, uDrain, uTime, uExposure, uStuff });
    const [a, b] = [new Pane(0, this.whole.clearFor.length), new Pane(1, this.whole.clearFor.length)];
    a.hoop = this.whole.hoop;
    b.hoop = hoop;
    this.halves.push(a, b);
    for (const p of this.halves) {
      p.cam.aspect = width / 2 / height;
      p.cam.updateProjectionMatrix();
    }
  }

  /** Half the page each, or all of it for both. */
  split(on: boolean): void {
    const two = on && this.able;
    if (two === this.views.length > 1) return;
    this.views = two ? this.halves : [this.whole];
    this.now = this.views[0] as Pane;
    for (const v of this.views) v.settled = false;
    if (!two) for (const a of this.heroes) if (a.body.far) a.body.far.visible = false;
  }

  /** Asks the same thing of each half of the picture in turn; or once, if it is all one. */
  each<T>(ask: (i: number, of: number) => T): T[] {
    const was = this.now;
    const out = this.views.map((v, i) => {
      this.now = v;
      return ask(i, this.views.length);
    });
    this.now = was;
    return out;
  }

  /** Whatever half of it somebody is looking at. */
  private paneOf(hero: number): Pane {
    return this.views[hero] ?? (this.views[0] as Pane);
  }

  /** Everything that is there or not there depending on who is looking. */
  private *fading(): Generator<Worn> {
    const { thorn, scythes, house } = this.set;
    yield thorn;
    yield scythes;
    yield house;
    yield* this.slight;
    for (const f of this.folk) yield wornOf(f.body);
    for (const a of this.locals?.actors.values() ?? []) yield wornOf(a.body);
    for (const t of this.told) {
      const church = t.legend.made.get('church');
      if (church) yield church.e.away;
    }
  }

  /** They have gone home, or haven't come yet. */
  private absent(i: number): void {
    const a = this.heroes[i];
    if (!a) return;
    a.body.show(false, 0);
    for (const m of a.meal) m.visible = false;
    if (a.jug) a.jug.visible = false;
    const told = this.told[i];
    if (told) told.group.visible = false;
    const thread = this.threads[i];
    if (thread) thread.tag.visible = false;
    const hoop = this.hoops[i];
    if (hoop) hoop.group.visible = false;
  }

  /** The river the field has. */
  private readonly bank: THREE.Object3D;

  /** On a small picture everything might as well be further off: nobody can count the stitches on a telephone. */
  private small = 1;

  resize(w: number, h: number): void {
    this.small = clamp(860 / h, 1, 1.7);
    this.print.resize(w, h);
    if (this.half) {
      this.half.samples = this.print.samples;
      this.half.resize(Math.ceil(w / 2), h);
    }
    for (const p of [this.whole, ...this.halves]) {
      p.cam.aspect = p === this.whole ? w / h : w / 2 / h;
      p.cam.updateProjectionMatrix();
    }
  }

  /** Has everything there will ever be drawn once, while nobody is looking, so that none of it has to be got ready in the middle of a fight. */
  async warm(world: World): Promise<void> {
    const { r, scene, cam, print } = this;
    // It has to be asked for with the right sheet on the table, or it is the wrong ones that are got ready.
    r.setRenderTarget(print.target);
    const ready = r.compileAsync(scene, cam);
    r.setRenderTarget(null);
    await ready.catch(() => undefined);
    const h = world.heroes[0];
    const told = this.told[0];
    if (h && told) await this.hoop.warm(r, world, h, told);
    // Shadows aren't got ready by asking. Everything has to come out and cast one.
    const back: (() => void)[] = [];
    const lit = new Map<THREE.Object3D, boolean>();
    scene.traverse((o) => {
      if (!(o as THREE.Light).isLight) return;
      let on = true;
      for (let q: THREE.Object3D | null = o; q; q = q.parent) on &&= q.visible;
      lit.set(o, on);
      const { shadow } = o as THREE.DirectionalLight;
      if (shadow && o.castShadow) shadow.needsUpdate = true;
    });
    scene.traverse((o) => {
      const was = { seen: o.visible, cull: o.frustumCulled };
      back.push(() => {
        o.visible = was.seen;
        o.frustumCulled = was.cull;
      });
      o.visible = lit.get(o) ?? true;
      o.frustumCulled = false;
    });
    r.setRenderTarget(print.target);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(null);
    for (const f of back) f();
    // And one painting of nothing in particular, because the first real one is taken in the middle of a Cry.
    this.truly(cam, -1, 32).dispose();
  }

  /** As much at a time as fits between one picture and the next. On a slow machine there aren't many pictures to go between. */
  private breather(): () => Promise<void> {
    let last = performance.now();
    return async () => {
      // A fair share of however long a picture takes on this machine; or, for somebody who is only waiting, the most of it.
      const share = this.rush ? Math.max(30, this.pictureTime * 1600) : Math.max(5, this.pictureTime * 220);
      if (performance.now() - last < share) return;
      await new Promise((go) => setTimeout(go, this.rush ? 0 : 4));
      last = performance.now();
    };
  }
  /** How long each picture has been taking lately, in seconds. */
  pictureTime = 1 / 60;
  /** Nobody is looking at anything until this has been finished. */
  rush = false;

  /** Whoever isn't here already. */
  private async people(made: Country, breath: () => Promise<void>): Promise<Locals> {
    const locals = (this.locals ??= this.nobody(made));
    for (const [key, puppet] of made.souls) {
      locals.add(key, puppet);
      await breath();
    }
    return locals;
  }
  /** Somewhere to put them. There is only ever one of these, because two places can be going up at the same time, and there is somebody who lives in both. */
  private nobody(made: Country): Locals {
    const locals = new Locals(made.things, GOLD_LAYER, SHADE_LAYER);
    const { tracks } = this.set;
    locals.onPlant = (x, y, z, yaw, side, child) => {
      // Cloth remembers one person.
      if (this.first && since(this.first, x, z) > 0) return;
      if (this.edge < 99 && blankAt(this.edge, x, z) > 0) return;
      tracks.step(x, y, z, yaw, side, child ? 0.68 : 1.04, 0.85);
    };
    this.scene.add(locals.group);
    return locals;
  }
  private first: World['first'] = null;
  /** How far it has got, on the top of the hill. */
  private edge = 99;
  /** Keys, on scraps of cloth, tied to whatever wants one. */
  readonly tags: Label;
  /** For anybody who has lost the thread. */
  readonly astray: Astray;
  /** On the end of the log where there isn't anybody; and whether anybody would be welcome. */
  readonly spare: Label;
  room = false;
  /** The first thing she ever says. */
  readonly word = new Word();
  /** Something Pell says about a coat, while she is saying it. */
  private readonly coat = new TallCoat(SHADE_LAYER);
  private lamb: Lamb | null = null;
  private away: Away | null = null;
  private readonly rude: Rudeness[] = [];
  /** What hangs over the boatmen's fire. */
  hung: Hung | null = null;

  /** Puts up the village. There is nobody to feel it: she is in the dark, waiting for something to cool. */
  async house(made: Country): Promise<void> {
    if (this.home) return;
    const breath = this.breather();
    const home = new HillSet(made.things);
    await breath();
    const goat = new THREE.Mesh(geometryOf(made.things.goatslung.skin), paint({ key: 'still', loose: true }));
    const under = new THREE.Mesh(geometryOf(made.things.goatslung.shade), shadeMat);
    under.castShadow = true;
    under.layers.set(SHADE_LAYER);
    goat.receiveShadow = true;
    goat.add(under);
    this.heroes[0]?.yoke(goat);
    const locals = await this.people(made, breath);
    home.group.visible = false;
    this.scene.add(home.group, goat);
    await this.hand([home.group, locals.group, goat], breath);
    this.home = home;
    // Somebody is going to need the whole of Marl again, much later on.
    this.used(made.own, made.souls.filter(([k]) => k !== 'marl').map(([, p]) => p));
  }

  /** Puts up the top of the hill, a piece at a time, while somebody is busy with something else. */
  async uphill(made: Country): Promise<void> {
    if (this.upland) return;
    const breath = this.breather();
    const up = await UplandSet.raise(made.things, breath);
    await breath();
    const locals = await this.people(made, breath);
    this.scene.add(up.group);
    const [, real] = made.souls.find(([key]) => key === 'grutch') ?? [];
    const little = locals.actors.get(HIM);
    const big = real && little ? await Colossus.make(real, little.body, SHADE_LAYER, breath) : null;
    if (big) this.scene.add(big.group);
    await this.hand([up.group, locals.group, ...(big ? [big.group] : [])], breath);
    big?.begin();
    this.colossus = big;
    this.lamb = new Lamb(made.things);
    this.away = new Away();
    this.scene.add(this.lamb.group, this.away.group);
    this.board.raise(made.things, this.folk.map((f) => [f.id, f.body] as const));
    await this.hand([this.lamb.group, this.away.group], breath);
    this.tellers?.uphill(made.things);
    this.upland = up;
    this.used(made.own, made.souls.map(([, p]) => p));
  }

  /** Which way the sun is, from anywhere. */
  get sun(): Vec3 {
    const { x, y, z } = night.uSunAt.value;
    return { x, y, z };
  }

  /** A lamb, a word, and whatever he has been calling people. */
  private uphillThings(world: World, dt: number): void {
    if (!this.lamb || !this.away) return;
    if (world.upland)
      world.heroes.forEach((h, i) => {
        const a = this.heroes[i];
        if (!a) return;
        if (!this.rude[i]) this.scene.add((this.rude[i] = new Rudeness(a.body, SHADE_LAYER)).group);
        this.rude[i]?.update(world, h, dt);
      });
    const by = nurse(world);
    if (by) this.lamb.toward(by.yaw);
    this.lamb.update(world, this.heroes.map((a) => a.body), this.colossus?.here ? this.colossus.body : null, dt);
    this.away.update(world, dt);
  }

  /** All of it is handed to the graphics card here, or it would be on the way in at the gate. */
  private async hand(groups: readonly THREE.Object3D[], breath: () => Promise<void>): Promise<void> {
    const { r, cam, print } = this;
    for (const g of groups) {
      r.setRenderTarget(print.target);
      const ready = r.compileAsync(g, cam, this.scene);
      r.setRenderTarget(null);
      await ready.catch(() => undefined);
    }
    // One small corner of each of them, on something the size of a stamp.
    const stamp = new THREE.WebGLRenderTarget(1, 1);
    const plain = new THREE.MeshBasicMaterial();
    const one = new THREE.Scene();
    const all: THREE.BufferGeometry[] = [];
    for (const g of [...groups, ...this.told.map((t) => t.legend.group)])
      g.traverse((o) => {
        const geo = (o as THREE.Mesh).geometry;
        if (!geo || this.handed.has(geo) || (geo as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) return;
        this.handed.add(geo);
        all.push(geo);
      });
    for (const geo of all) {
      const { start, count } = geo.drawRange;
      geo.setDrawRange(0, 3);
      const m = new THREE.Mesh(geo, plain);
      m.frustumCulled = false;
      one.add(m);
      const auto = r.shadowMap.autoUpdate;
      r.shadowMap.autoUpdate = false;
      r.setRenderTarget(stamp);
      r.render(one, cam);
      r.setRenderTarget(null);
      r.shadowMap.autoUpdate = auto;
      one.remove(m);
      geo.setDrawRange(start, count);
      await breath();
    }
    stamp.dispose();
    plain.dispose();
  }
  private readonly handed = new WeakSet<THREE.BufferGeometry>();

  /**
   * Puts up the road and the town and everybody in them, a piece at a time, so that somebody in the middle of a
   * fight feels nothing.
   */
  async settle(made: Country): Promise<void> {
    const { r, cam } = this;
    const breath = this.breather();
    const valley = new ValleySet(made.things);
    await breath();
    const locals = await this.people(made, breath);
    // What she will be given to eat, and everything they will ever say she is, a piece at a time.
    const kitchen = paint({ key: 'puppet' });
    for (const a of this.heroes) {
      a.lend(geometryOf(made.things.bowl.skin), geometryOf(made.things.spoon.skin), kitchen);
      this.scene.add(...a.meal);
    }
    for (const t of this.told)
      for (const c of CUTS) {
        t.legend.ready(c);
        await breath();
      }
    await this.hand([valley.group, locals.group], breath);
    const stamp = new THREE.WebGLRenderTarget(1, 1);
    const one = new THREE.Scene();
    for (const t of this.told)
      for (const { e } of t.legend.made.values()) {
        const m = new THREE.Mesh(e.thread.geometry, e.thread.material);
        m.frustumCulled = false;
        const all = e.thread.geometry.instanceCount;
        e.thread.geometry.instanceCount = 1;
        one.add(m);
        r.setRenderTarget(stamp);
        r.render(one, cam);
        r.setRenderTarget(null);
        one.remove(m);
        e.thread.geometry.instanceCount = all;
        await breath();
      }
    stamp.dispose();
    // Whoever it is that they are all talking about, twice: once for whoever is telling it, and once for her to look at.
    const [she, told] = [this.heroes[0] as HeroActor, this.told[0] as Told];
    const stand = (): Likeness => new Likeness(this.cast.hero, she, told);
    const rumour = new Rumour(this.hoop.wood.geometry, this.hoop.wood.material as THREE.Material, this.gold.floss, stand(), stand());
    await breath();
    await rumour.ready(r);
    // And what there is to look at at a fire, which has her on it as well.
    const hung = new Hung(this.hoop.wood.geometry, this.hoop.wood.material as THREE.Material, this.gold.floss, rumour.spare);
    await breath();
    await hung.ready(r);
    // Whatever gets handed round.
    const [jug, mug] = [geometryOf(made.things.flagon.skin), geometryOf(made.things.mug.skin)];
    const lent = (g: THREE.BufferGeometry): THREE.Mesh => {
      const m = new THREE.Mesh(g, kitchen);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      m.visible = false;
      this.scene.add(m);
      return m;
    };
    for (const a of this.heroes) a.jug = lent(jug);
    for (const f of this.folk) f.cup = lent(mug);
    this.hoop.wonder = (w, h) => rumour.wonder(w, h);
    this.hoop.consider = (w, key, way, dt) => rumour.consider(w, key, way, dt);
    this.hoop.paint = (q, to, m) => rumour.paint(q, to, m);
    valley.again();
    this.scene.add(valley.group, rumour.group, hung.group);
    this.hung = hung;
    this.valley = valley;
    this.rumour = rumour;
    this.tellers = new Tellers(made.things, valley.pieces, locals, rumour.marks);
    this.used(made.own, made.souls.map(([, p]) => p));
  }

  private readonly blot = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { uFrom: { value: null } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      // One bad dot would be a great deal worse here than in anything that moves.
      fragmentShader: 'uniform sampler2D uFrom; varying vec2 vUv; void main() { vec3 c = texture2D(uFrom, vUv).rgb; gl_FragColor = vec4(all(lessThan(c, vec3(1e4))) ? clamp(c, 0.0, 40.0) : vec3(0.0), 1.0); }',
      depthTest: false,
      depthWrite: false,
    }),
  );

  /** What was really there, as `who` could see it: painted, and with nothing on it that anybody only said. */
  truly(cam: THREE.PerspectiveCamera, who: number, n: number, of = 0): THREE.WebGLRenderTarget {
    const { r, scene } = this;
    const back: (() => void)[] = [];
    const hide = (o: THREE.Object3D): void => {
      const was = o.visible;
      o.visible = false;
      back.push(() => (o.visible = was));
    };
    for (const t of this.told) hide(t.group);
    if (this.rival) hide(this.rival.told.group);
    for (const g of [this.gold.group, ...this.hoops.map((o) => o.group), this.fx.group]) hide(g);
    // Nobody can see themselves: not from up on a wall, nor from inside a hat.
    const own = who < 0 ? null : this.locals?.actors.get(who);
    if (own) for (const m of [...own.body.parts, own.thing]) hide(m);
    const she = this.heroes[of]?.body;
    if (who < 0 && -1 - who !== of) for (const m of this.heroes[-1 - who]?.body.parts ?? []) hide(m);
    const wear = (m: THREE.Mesh, k: number): void => {
      const w = (m.material as THREE.Material).userData.worn as { value: number };
      const was = w.value;
      w.value = k;
      back.push(() => (w.value = was));
    };
    if (she) {
      const was = she.mesh.visible;
      she.mesh.visible = true;
      back.push(() => (she.mesh.visible = was));
      wear(she.mesh, 0);
      const eye = cam.position;
      const [dx, dz] = [she.pos.x - eye.x, she.pos.z - eye.z];
      const len = Math.hypot(dx, dz) || 1;
      for (const f of this.folk) {
        const [ax, az] = [f.body.pos.x - eye.x, f.body.pos.z - eye.z];
        const along = (ax * dx + az * dz) / len;
        const off = Math.abs(ax * dz - az * dx) / len;
        // Whoever is looking can't see themselves; and nobody was standing in their way, or they wouldn't have said it.
        const out = f.id === who || Math.hypot(ax, az) < 1.7 || (along > 0 && along < len + 0.6 && off < 0.62);
        if (out) for (const m of f.body.parts) hide(m);
        else wear(f.body.mesh, 0);
      }
    }
    // Whatever has been eaten so that whoever is playing could see past it was never in anybody else's way. It is mostly what they were looking at.
    for (const u of [this.set.thorn, this.set.scythes, this.set.house]) {
      const was = u.value;
      u.value = 0;
      back.push(() => (u.value = was));
    }
    for (const v of night.uGone.value) {
      const was = v.w;
      v.w = 0;
      back.push(() => (v.w = was));
    }
    this.set.crowsFrom(cam.position, night.uTime.value);
    const [seen, peep, pixel] = [night.uSeen.value.w, night.uPeep.value.w, night.uPixel.value];
    night.uSeen.value.w = night.uPeep.value.w = 0;
    const c = cam.clone();
    // Everything that was there, and not only what anybody would bother to sew.
    c.layers.set(0);
    c.layers.enable(GOLD_LAYER);
    c.near = 0.25;
    c.far = 500;
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
    const [w, h] = [Math.round(n * c.aspect), n];
    night.uPixel.value = (2 * Math.tan((c.fov * Math.PI) / 360)) / h;
    const wet = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
    const dry = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(wet);
    r.clear();
    r.render(scene, c);
    this.blot.material.uniforms.uFrom!.value = wet.texture;
    // It isn't anywhere, so it can't be out of sight.
    this.blot.frustumCulled = false;
    r.setRenderTarget(dry);
    r.render(this.blot, c);
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = auto;
    wet.dispose();
    night.uSeen.value.w = seen;
    night.uPeep.value.w = peep;
    night.uPixel.value = pixel;
    for (const f of back.reverse()) f();
    return dry;
  }

  /** A new night. */
  begin(world: World): void {
    this.heroTrack.length = 0;
    this.folkTrack.length = 0;
    world.heroes.forEach((h, i) => {
      this.heroTrack[i] = track(h.pos, h.yaw);
      this.heroes[i]?.body.reset();
    });
    this.folk.forEach((f) => f.body.reset());
    this.gold.clear();
    this.astray.clear();
    this.fx.clear();
    for (const t of this.told) t.begin();
    if (this.others) {
      for (const o of Object.values(this.others)) {
        o.a.body.show(false, 0);
        o.told.group.visible = false;
      }
      this.rival = world.cost ? this.others.square : this.others.stage;
      this.gold.rival = this.rival.a;
    }
    if (this.rival) {
      this.rival.at = null;
      this.rival.a.body.reset();
      this.rival.told.begin();
    }
    this.duel.begin();
    this.set.again();
    this.first = world.first;
    this.word.begin();
    this.coat.clear();
    this.home?.again(world);
    this.home?.update(world, 0, this.cam.position);
    this.edge = 99;
    night.uRisen.value = 0.16;
    this.upland?.again(world);
    this.upland?.update(world, 0, this.cam.position);
    this.over = false;
    this.set.hour(this.day(world));
    this.valley?.again(world.past);
    this.locals?.begin();
    this.colossus?.begin();
    this.away?.clear();
    for (const r of this.rude) r.clear();
    this.rumour?.begin();
    this.hung?.begin();
    this.snow.clear();
    this.adored?.away();
    this.erect(world);
    this.set.tracks.begin(world);
  }

  /** Whoever there was before her, cut out of stone by somebody who had heard a good deal about it. There is one, and it is wherever she is. */
  private monument: Monument | null = null;
  private who = '';

  /** Has it made, if there is anybody to have one made of; and that takes a moment, so it had better be asked for in good time. */
  async commission(world: Pick<World, 'past'>): Promise<void> {
    const her = before(world);
    if (her && her.as !== this.cast.as) this.spared ??= await makeHer(her.as, 2);
    const it = this.carved(world);
    if (it) await this.hand([it.group], this.breather());
  }
  /** Whoever isn't being anybody at present. She doesn't mind standing still. */
  private spared: Cast['hero'] | null = null;
  private carved(world: Pick<World, 'past'>): Monument | null {
    const her = before(world);
    const who = her ? JSON.stringify(her) : '';
    if (who !== this.who) {
      const same = her?.as === this.cast.as;
      const made = same ? this.cast.hero : this.spared;
      // Not yet. There is still some of the mountain on it.
      if (her && !made) return null;
      if (this.monument) this.scene.remove(this.monument.group);
      this.monument = her && made && this.told[0] ? new Monument(made, her, this.told[0], SHADE_LAYER, same) : null;
      if (this.monument) this.scene.add(this.monument.group);
      this.who = who;
    }
    return this.monument;
  }
  /** On the green where she was born, which is wherever anybody is just now; and in front of the big hall, instead of a pair of boots. */
  private erect(world: World): void {
    const it = this.carved(world);
    const home = world.first !== null && (world.cost?.scene ?? 'linen') === 'linen';
    const square = world.cost !== null && ['city', 'chair'].includes(world.cost.scene);
    this.city?.boots(!(it && square));
    if (!it) return;
    if (home) it.stand({ x: STOOD.x, y: hillY(STOOD.x, STOOD.z), z: STOOD.z, yaw: STOOD.yaw, half: STOOD.half, high: it.stature === 'great' ? 1.05 : 0.72, size: 1 }, world.cost !== null);
    else if (square) {
      const p = inTown(PLINTH.u, PLINTH.v);
      it.stand({ x: p.x, y: SQUARE - 0.02, z: p.z, yaw: townYaw(0.5), half: PLINTH.h, high: PLINTH.high, size: 1.5 });
    } else it.away();
  }

  /** What time it is, wherever this is. */
  private day(world: World): number {
    return world.first ? (this.home?.day ?? -2) : (world.country?.day ?? 0);
  }
  /** Whether she has got to the other side of the river, and there is somewhere new to leave footprints. */
  private over = false;

  /** Called after every step of the simulation. */
  stepped(world: World): void {
    world.heroes.forEach((h, i) => {
      const t = this.heroTrack[i];
      if (t) follow(t, h.pos, h.yaw);
      else this.heroTrack[i] = track(h.pos, h.yaw);
    });
    if (world.rival && this.rival?.at) follow(this.rival.at, world.rival.pos, world.rival.yaw);
    for (const p of world.people) {
      const t = this.folkTrack[p.id];
      if (t) follow(t, p.pos, p.yaw);
      else this.folkTrack[p.id] = track(p.pos, p.yaw);
    }
    if (world.first || world.upland || world.country?.open || world.country?.camp || world.cost) this.locals?.stepped(world);
  }

  event(world: World, e: SimEvent): void {
    this.set.on(e);
    this.set.tracks.event(world, e);
    world.heroes.forEach((h, i) => this.told[i]?.event(world, h, e));
    const { rival } = this;
    if (world.rival && rival) {
      rival.told.event(world, world.rival, e);
      const [one, she] = [this.told[0], this.heroes[0]];
      if (one && she) this.duel.event(e, { legend: one.legend, body: she.body }, { legend: rival.told.legend, body: rival.a.body });
    }
    if (e.type === 'cost' && e.act === 'falls' && e.part) this.comesOff(world, e.part);
    this.gold.event(world, e);
    this.fx.event(world, e);
    this.rumour?.event(world, e);
    // Two people may have been holding a picture of it: hers goes to her, and so does the one her friend was looking at.
    if (e.type === 'cry') for (const o of this.hoops) if (o.about === e.hero) o.burst();
    // Whatever is said to it, it swings.
    if (e.type === 'spun') this.hung?.jog(1);
    if (e.type === 'unsaid') this.hung?.jog(0.55);
    if (e.type === 'say') {
      const loud = e.how === 'shout' ? 1 : e.how === 'mutter' ? 0.25 : 0.55;
      if (e.how === 'hero') this.heroes[-1 - e.who]?.face.say(e.text, loud);
      else if (e.who === IT) rival?.a.face.say(e.text, loud);
      // One line, and as many mouths as want to join in.
      else for (const who of [e.who, ...(e.with ?? [])]) (who === LARK && world.rival && !world.cost ? rival?.a : (this.folk[who] ?? this.locals?.actors.get(who)))?.face.say(e.text, loud);
      this.colossus?.event(e);
    } else if (e.type === 'giant') {
      this.colossus?.event(e);
      this.lamb?.event(e);
    }
    else if (e.type === 'pose') {
      const a = bodyBy(world, e.hero) === world.rival ? rival?.a : this.heroes[e.hero];
      if (a) a.aimFor = e.cry;
    }
  }

  /** Where the hero is between two steps. */
  heroAt(i: number, alpha: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const t = this.heroTrack[i] as Track;
    out.x = lerp(t.px, t.x, alpha);
    out.y = lerp(t.py, t.y, alpha);
    out.z = lerp(t.pz, t.z, alpha);
    return out;
  }

  /** What hangs over the fire, in the picture: the middle of it as fractions, and how big, in heights of it. */
  hungOn(): { x: number; y: number; r: number } | null {
    const { hung, cam } = this;
    if (!hung?.group.visible) return null;
    const p = this.spot2.copy(hung.at);
    const far = p.distanceTo(cam.position);
    p.project(cam);
    return p.z < 1 ? { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, r: 1.02 / (2 * Math.tan((cam.fov * Math.PI) / 360) * far) } : null;
  }

  /** The middle of a hero in the picture, as fractions of it, and how many times the height of it a metre is there. */
  middleOf(i: number): { x: number; y: number; m: number } | null {
    const b = this.heroes[i]?.body;
    if (!b) return null;
    const p = b.joint(BONE.chest, this.spot2);
    const far = p.distanceTo(this.cam.position);
    p.project(this.cam);
    return p.z < 1 ? { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, m: 1 / (2 * Math.tan((this.cam.fov * Math.PI) / 360) * far) } : null;
  }

  /** Where the top of somebody's head is in the picture, as fractions of it, how wide it is, where the words come out if that can be seen, and how far away. Heroes are −1, −2. */
  headOf(who: number): { x: number; y: number; r: number; mouth: { x: number; y: number } | null; far: number; behind: boolean } | null {
    const p = this.spot2;
    let mouth: { x: number; y: number } | null = null;
    let wide = 0.17;
    if (who === THE_INN) {
      // A whole house has no mouth to speak of. It comes out over the top of the door.
      p.set(SINGING.x, SQUARE + 2.3, SINGING.z);
    } else {
      const body = this.bodyOf(who);
      if (!body) return null;
      const it = who === IT ? this.grand : null;
      const size = it?.tall ?? body.size;
      if (it) it.point(BONE.head, p);
      else body.joint(BONE.head, p);
      if (p.lengthSq() < 1e-9) return null;
      // They were in the way of the picture, and have been asked to step out of it.
      if (who >= 0 && this.staged && wornOf(body).value > 0.6) return { x: 0, y: 0.5, r: 1, mouth: null, far: 1, behind: true };
      // There is a wall between somebody who is indoors and anybody who isn't, and she is in the only door.
      const eye = this.cam.position;
      if (who >= 0 && this.cottage && indoors(eye.x, eye.z) !== indoors(p.x, p.z)) return { x: p.x < eye.x ? 0 : 1, y: 0.5, r: 1, mouth: null, far: 1, behind: true };
      const e = body.boneMatrix(BONE.head).elements;
      const front = this.spot3.set(e[8], e[9], e[10]).normalize();
      const from = this.spot.subVectors(this.cam.position, p).normalize();
      // In profile will do.
      if (front.dot(from) > -0.3) {
        // Where it opens, which is lower down than where it is hung.
        const m = (it ? it.point(BONE.jaw, new THREE.Vector3()) : body.joint(BONE.jaw, new THREE.Vector3())).addScaledVector(front, 0.13 * size).addScaledVector(this.spot4.set(e[4], e[5], e[6]).normalize(), -0.034 * body.size).project(this.cam);
        if (m.z < 1) mouth = { x: m.x * 0.5 + 0.5, y: 0.5 - m.y * 0.5 };
      }
      p.y += (who === HIM && this.colossus?.speaks ? 0.5 : 0.36) * size;
      wide *= size;
    }
    const v = p.applyMatrix4(this.cam.matrixWorldInverse);
    const far = -v.z;
    const side = v.x;
    const r = wide / (Math.max(0.3, far) * 2 * Math.tan((this.cam.fov * Math.PI) / 360));
    if (far < 0.3) return { x: side < 0 ? 0 : 1, y: 0.5, r, mouth: null, far, behind: true };
    p.applyMatrix4(this.cam.projectionMatrix);
    // Half a head in the picture is not somebody anybody could be looking at.
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, r, mouth, far, behind: Math.abs(p.x) > 0.985 || p.y < -1 };
  }

  /** Whoever that is, if they are anywhere they could be seen. */
  private bodyOf(who: number): Body | null {
    if (who === HIM && this.colossus?.speaks) return this.colossus.body;
    if (who === IT) return this.grand?.here ? this.grand.actor.body : null;
    if (who < 0) return this.heroes[-1 - who]?.body ?? null;
    if (who === LARK && this.rival?.at && !this.grand?.here) return this.rival.a.body;
    const f = this.folk[who];
    if (f) return f.body.shade.visible ? f.body : null;
    const a = this.locals?.actors.get(who);
    return a?.here ? a.body : null;
  }

  /** Where there is a label in the picture, which is the only thing that says what to press. */
  tagsOn(): { x: number; y: number; w: number; h: number }[] {
    return [this.tags.on(this.cam), this.spare.on(this.cam)].flatMap((b) => (b ? [b] : []));
  }

  /** Where the ends of everybody's forks and crooks are in the picture. Words laid across one look like a placard on a stick. */
  polesOn(world: World): [number, number][] {
    const out: [number, number][] = [];
    for (const f of this.folk) {
      const p = world.people.find((q) => q.id === f.id);
      if (!p || !p.armed || p.weapon === 'horn' || !f.body.shade.visible || (f.body.mesh.material as THREE.Material).userData.worn.value > 0.5) continue;
      if (this.cam.position.distanceTo(f.body.pos) > 15) continue;
      for (const y of [0.55, 0.85, 1.15]) {
        const v = f.body.point(BONE.weapon, 0, y, 0, this.spot2).project(this.cam);
        if (v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1) out.push([v.x * 0.5 + 0.5, 0.5 - v.y * 0.5]);
      }
    }
    // And along the thread between the last of them and her, when that is all there is in it.
    const him = this.staged && (world.phase === 'word' || world.phase === 'after') ? this.folk[this.staged.witness] : undefined;
    const she = this.heroes[this.staged?.hero ?? 0];
    if (him && she)
      for (let i = 1; i < 9; i++) {
        const v = him.body.joint(BONE.eyeL, this.spot2).lerp(she.body.joint(BONE.chest, this.spot), i / 9).project(this.cam);
        if (v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1) out.push([v.x * 0.5 + 0.5, 0.5 - v.y * 0.5]);
      }
    return out;
  }


  private readonly portraits: HTMLCanvasElement[] = [];

  /** What somebody looks like, from close to, on a good day. If they have started talking before anybody had a look at them, they sit for it now. */
  portrait(who: number): HTMLCanvasElement | null {
    const id = who === HIM && this.colossus?.speaks ? BIG : who;
    if (!this.portraits[id]) {
      const body = this.bodyOf(who);
      if (body && body.joint(BONE.head, this.spot2).lengthSq() > 1e-9) this.sit(id, body);
    }
    return this.portraits[id] ?? null;
  }

  /** There is something between whoever is looking and whoever that is. */
  hid(world: World, who: number): boolean {
    const body = who < 0 || who === THE_INN ? null : this.bodyOf(who);
    if (!body) return false;
    const p = body.joint(BONE.head, this.spot2);
    const eye = this.cam.position;
    if (blocked(world.solids, eye.x, eye.y, eye.z, p.x, p.y + 0.16, p.z, null)) return true;
    // Or behind somebody, who would get the credit for it.
    const [dx, dy, dz] = [p.x - eye.x, p.y + 0.1 - eye.y, p.z - eye.z];
    const far = Math.hypot(dx, dz);
    const inFront = (b: Body): boolean => {
      if (b === body) return false;
      const t = ((b.pos.x - eye.x) * dx + (b.pos.z - eye.z) * dz) / (far * far);
      if (t < 0.04 || t * far > far - 0.4 * b.size) return false;
      const y = eye.y + dy * t;
      const top = b.joint(BONE.head, this.spot3);
      // There is more of anybody below the neck.
      const wide = y > top.y - 0.06 * b.size ? 0.17 : 0.3;
      return Math.hypot(eye.x + dx * t - lerp(b.pos.x, top.x, 0.7), eye.z + dz * t - lerp(b.pos.z, top.z, 0.7)) < wide * b.size && y > b.pos.y && y < top.y + 0.26 * b.size;
    };
    if (this.colossus?.speaks && inFront(this.colossus.body)) return true;
    if (this.heroes.some((a) => a.body.shade.visible && a.thin < 0.5 && inFront(a.body))) return true;
    if (this.folk.some((f) => f.body.shade.visible && inFront(f.body))) return true;
    for (const a of this.locals?.actors.values() ?? []) if (a.here && a.body.shade.visible && inFront(a.body)) return true;
    return false;
  }

  /** Whose feet are the talk of the town. */
  private shod = -1;

  /** Where everybody's face is in the picture: its middle, its bottom, and how wide it is, and nobody further off than would matter. */
  faces(): { x: number; y: number; r: number }[] {
    const out: { x: number; y: number; r: number }[] = [];
    const add = (body: Body, big = 1): void => {
      const p = body.joint(BONE.head, this.spot2);
      if (p.lengthSq() < 1e-9) return;
      const v = p.applyMatrix4(this.cam.matrixWorldInverse);
      const far = -v.z;
      if (far < 0.6 || far > 15 * big) return;
      const r = (0.17 * big) / (far * 2 * Math.tan((this.cam.fov * Math.PI) / 360));
      v.applyMatrix4(this.cam.projectionMatrix);
      if (Math.abs(v.x) < 1 && Math.abs(v.y) < 1) out.push({ x: v.x * 0.5 + 0.5, y: 0.5 - v.y * 0.5, r });
    };
    for (const f of this.folk) if (f.body.shade.visible) add(f.body);
    for (const a of this.locals?.actors.values() ?? []) if (a.here) add(a.body);
    // While she has her back to everybody there is nothing of hers to be in front of.
    if (this.staged) for (const a of this.heroes) if (a.body.shade.visible) add(a.body);
    // Nor in front of what whoever saw it is pointing with.
    const saw = this.staged && this.staged.witness !== null && this.staged.witness >= 0 ? this.bodyOf(this.staged.witness) : null;
    if (saw)
      for (const b of [BONE.hookL, BONE.hookR]) {
        const p = saw.joint(b, this.spot2).applyMatrix4(this.cam.matrixWorldInverse);
        if (-p.z < 0.4) continue;
        const r = 0.12 / (-p.z * 2 * Math.tan((this.cam.fov * Math.PI) / 360));
        p.applyMatrix4(this.cam.projectionMatrix);
        if (Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1) out.push({ x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, r });
      }
    // Everybody is looking at her feet, and so nobody is to put anything in front of those.
    const shod = this.staged && this.shod >= 0 ? this.heroes[this.shod] : undefined;
    if (shod) {
      const p = shod.body.joint(BONE.footL, this.spot2).lerp(shod.body.joint(BONE.footR, new THREE.Vector3()), 0.5).applyMatrix4(this.cam.matrixWorldInverse);
      const r = 0.3 / (-p.z * 2 * Math.tan((this.cam.fov * Math.PI) / 360));
      p.applyMatrix4(this.cam.projectionMatrix);
      out.push({ x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, r });
    }
    if (this.rival?.at) add(this.rival.a.body);
    // There is a good deal of his, and all of it is worth seeing.
    if (this.colossus?.speaks) add(this.colossus.body, 1.25 * this.colossus.body.size);
    return out;
  }

  /** Each of them sits for it once, while nobody is watching. */
  private sit(who: number, body: Body): void {
    const { r, set } = this;
    const big = who === BIG ? this.colossus : null;
    const gold = who === IT ? this.grand : null;
    const less = big?.sits();
    const head = body.boneMatrix(BONE.head);
    const e = head.elements;
    // However their head happens to be tilted, that is the way up it is.
    const front = new THREE.Vector3(e[8], e[9], e[10]).normalize();
    const up = new THREE.Vector3(e[4], e[5], e[6]).normalize();
    const side = new THREE.Vector3().crossVectors(up, front).normalize();
    // All of the face and what there is room for of the hat, whatever size they come in.
    const { frame, rest } = body.made;
    const size = Math.hypot(e[4], e[5], e[6]);
    const tall = (frame.crown - frame.chin) * size;
    const mid = ((frame.crown + frame.chin) / 2 - rest.joint[BONE.head][1]) * size;
    const at = (gold ? gold.point(BONE.head, new THREE.Vector3()) : body.joint(BONE.head, new THREE.Vector3())).addScaledVector(up, mid + tall * 0.1);
    const cam = new THREE.PerspectiveCamera(2 * THREE.MathUtils.radToDeg(Math.atan((tall * 0.76) / 2.19)), 1, 0.1, 20);
    cam.position.copy(at).addScaledVector(front, 2.05).addScaledVector(side, 0.75);
    // Up under the hood, or the brim: there is somebody in there.
    cam.position.addScaledVector(up, who < 0 ? -0.62 : 0.08);
    cam.up.copy(up);
    cam.lookAt(at);
    cam.updateMatrixWorld(true);
    cam.layers.set(SITTING);
    const lamps = [set.herLight, set.brazierLight] as const;
    const was = lamps.map((l) => ({ p: l.position.clone(), c: l.color.clone(), i: l.intensity }));
    lamps[0].position.copy(cam.position).addScaledVector(side, 0.7).y += 0.7;
    lamps[0].color.copy(KEY);
    lamps[0].intensity = 9;
    lamps[1].position.copy(at).addScaledVector(front, 0.5).addScaledVector(side, -1.4).y += 0.3;
    lamps[1].intensity = 2.4;
    const n = 192;
    const to = new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType });
    const { mesh } = body;
    const all = gold ? [gold.gold.thread, gold.gold.cloth] : (big?.sitters ?? [mesh]);
    const shown = all.map((m) => m.visible);
    for (const m of all) {
      m.visible = true;
      m.layers.enable(SITTING);
    }
    const done = less ?? (gold ? (): void => undefined : body.sits());
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    const seen = night.uSeen.value.w;
    const peep = night.uPeep.value.w;
    night.uSeen.value.w = night.uPeep.value.w = 0;
    const worn = (mesh.material as THREE.Material).userData.worn as { value: number };
    const thin = worn.value;
    worn.value = 0;
    const clear = r.getClearAlpha();
    r.setClearAlpha(0);
    r.setRenderTarget(to);
    r.clear();
    r.render(this.scene, cam);
    const px = new Uint16Array(n * n * 4);
    r.readRenderTargetPixels(to, 0, 0, n, n, px);
    r.setClearAlpha(clear);
    r.shadowMap.autoUpdate = auto;
    night.uSeen.value.w = seen;
    night.uPeep.value.w = peep;
    worn.value = thin;
    done();
    all.forEach((m, i) => {
      m.layers.disable(SITTING);
      m.visible = shown[i] as boolean;
    });
    lamps.forEach((l, i) => {
      const w = was[i] as (typeof was)[number];
      l.position.copy(w.p);
      l.color.copy(w.c);
      l.intensity = w.i;
    });
    // Put down before it is thrown away, or the next thing to be read is read off it.
    r.setRenderTarget(null);
    to.dispose();
    const el = document.createElement('canvas');
    el.width = el.height = n;
    const c = el.getContext('2d') as CanvasRenderingContext2D;
    const img = c.createImageData(n, n);
    const tone = (v: number): number => 255 * Math.pow(1 - Math.exp(-v * 2.6), 1 / 2.2);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = (y * n + x) * 4;
        const o = ((n - 1 - y) * n + x) * 4;
        for (let k = 0; k < 3; k++) img.data[o + k] = tone(THREE.DataUtils.fromHalfFloat(px[i + k] as number));
        img.data[o + 3] = 255 * Math.min(1, THREE.DataUtils.fromHalfFloat(px[i + 3] as number));
      }
    c.putImageData(img, 0, 0);
    this.portraits[who] = el;
  }

  /** Where the hoop hangs in the picture: across, down, and how far it and its label reach, all in heights of the picture. */
  hoopOn(): { x: number; y: number; r: number; low: number } | null {
    const { hoop, cam } = this;
    if (!hoop.shown) return null;
    const v = this.spot2.copy(hoop.group.position).applyMatrix4(cam.matrixWorldInverse);
    if (v.z > -0.3) return null;
    const k = hoop.group.scale.x / (-v.z * 2 * Math.tan((cam.fov * Math.PI) / 360));
    v.applyMatrix4(cam.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * cam.aspect, y: 0.5 - v.y * 0.5, r: 0.6 * k, low: (hoop.tagged ? 0.86 : 0.6) * k };
  }

  /** The parts of the picture people came to look at: her, as wide and as high as she is just now, the giant, and what it is hitting. Heights of the picture, but for `x`. */
  herOn(world: World): { x: number; y: number; w: number; h: number }[] {
    const { cam } = this;
    const out: { x: number; y: number; w: number; h: number }[] = [];
    const box = (at: { x: number; y: number; z: number }, wide: number, low: number, high: number): void => {
      const v = this.spot2.set(at.x, at.y + low, at.z).applyMatrix4(cam.matrixWorldInverse);
      if (v.z > -1) return;
      const foot = v.applyMatrix4(cam.projectionMatrix).y;
      const x = v.x;
      const top = v.set(at.x, at.y + high, at.z).applyMatrix4(cam.matrixWorldInverse);
      const k = 1 / (Math.max(1, -top.z) * 2 * Math.tan((cam.fov * Math.PI) / 360));
      const head = top.applyMatrix4(cam.projectionMatrix).y;
      out.push({ x: x * 0.5 + 0.5, y: 0.5 - foot * 0.5, w: wide * k, h: Math.max(0.02, (head - foot) * 0.5) });
    };
    world.heroes.forEach((h, i) => {
      const a = this.heroes[i];
      if (!a) return;
      const worn = h.cry && h.cry.id !== 'giant' ? ROOM[h.cry.id] : ROOM.none;
      const of = girth(h.said);
      // For one second, before anybody has said it but the ferrywoman, there is a goat's worth of horns.
      const goat = world.first?.sight ? extent({ thing: 'goat', size: 2 }) : null;
      box(a.body.pos, Math.max(worn[0], of.wide * 2, goat ? goat[0] * 1.4 : 0), 0.55, Math.max(worn[1], ROOM.none[1] + of.high, goat ? goat[1] : 0));
      const t = this.told[i];
      const big = t?.towering;
      if (big) box(big, big.high * 0.42, big.high * 0.2, big.high);
      const blow = t?.landing;
      if (blow) box(blow, 3.4, 0, 1.5);
    });
    if (this.rival?.at) box(this.rival.a.body.pos, 1.6, 0.55, 2.4);
    if (this.rumour) for (const { at, r } of this.rumour.boxes()) box({ x: at.x, y: at.y, z: at.z }, r * 2, -r, r);
    return out;
  }

  private readonly spot2 = new THREE.Vector3();
  private readonly spot3 = new THREE.Vector3();
  private readonly spot4 = new THREE.Vector3();

  /** Moves the whole picture over to the right, by a share of its width. */
  slide(by: number): void {
    const c = this.whole.cam;
    if (by > 0.0005) c.setViewOffset(1000 * c.aspect, 1000, -by * 1000 * c.aspect, 0, 1000 * c.aspect, 1000);
    else if (c.view?.enabled) c.clearViewOffset();
  }

  /** Puts the camera where the eye is; or one of them, if there are two. */
  look(eye: Shot, i = 0): void {
    const p = this.paneOf(i);
    const c = p.cam;
    c.position.set(eye.pos.x, eye.pos.y, eye.pos.z);
    c.lookAt(eye.look.x, eye.look.y, eye.look.z);
    if (Math.abs(c.fov - eye.fov) > 0.01) {
      c.fov = eye.fov;
      c.updateProjectionMatrix();
    }
    c.updateMatrixWorld(true);
    p.focus = eye.focus;
    p.deep = eye.deep ?? 1;
    p.soft = eye.soft ?? eye.focus * 0.36;
    if (p === this.whole) this.lens(this.print, p);
  }

  /** What is sharp in it. */
  private lens(print: Print, p: Pane): void {
    print.uniforms.uFocus.value = p.focus;
    print.uniforms.uDeep.value = p.deep;
    print.uniforms.uNearly.value = p.soft;
  }

  /** How much of somebody there isn't, for being too close to look at. */
  private backed(p: Pane, at: Vec3): number {
    const near = p.cam.position.distanceTo(this.spot.set(at.x, at.y + 1.2, at.z));
    return this.staged ? 0 : 0.9 * smooth(clamp((1.7 - near) / 0.7, 0, 1));
  }

  /** Poses everybody. `dt` is real time; the world's own pace is applied where it belongs. */
  animate(world: World, dt: number, alpha: number): void {
    const b = world.country?.town.becoming ?? null;
    this.shod = b && b.said.some((d, i) => d.part === 'feet' && i <= b.done) ? b.hero : -1;
    night.uTime.value += dt;
    night.uBoil.value = still.on ? 0 : Math.floor(night.uTime.value * 8);
    this.print.uniforms.uTime.value = night.uTime.value;
    const slow = dt * world.pace;
    const at = { x: 0, y: 0, z: 0 };
    const { views } = this;
    const two = views.length > 1;
    const eyes = views.map((v) => v.cam.position);
    this.now = views[0] as Pane;
    this.wind.copy(night.uWind.value);
    Body.lens.copy(this.cam.position);
    Face.posing = this.staged !== null;
    this.towers(world, dt, slow, alpha);
    world.heroes.forEach((h, i) => {
      const a = this.heroes[i];
      const t = this.heroTrack[i];
      if (!a || !t) return;
      this.heroAt(i, alpha, at);
      let yaw = t.pyaw + wrap(t.yaw - t.pyaw) * alpha;
      // Up off the end of her log, for as long as it takes to fill somebody's cup.
      const fire = world.country?.camp?.fire;
      const thirsty = fire?.stage === 'answer' && fire.pour >= 0 && whoLeans(fire) === i ? world.country?.souls.find((s) => s.id === fire.pour) : undefined;
      if (a.serving !== (thirsty !== undefined)) {
        a.serving = thirsty !== undefined;
        a.body.cut();
        a.body.reset();
      }
      if (thirsty) {
        const k = hearth(world);
        // Round behind them, at the elbow they are holding their mug out with.
        const f = forward(yawTo(thirsty.pos, k));
        at.x = thirsty.pos.x - f.x * 0.42 - f.z * 0.46;
        at.z = thirsty.pos.z - f.z * 0.42 + f.x * 0.46;
        at.y = world.ground(at.x, at.z);
        yaw = Math.atan2(f.x, f.z) + 0.1;
      }
      if (h.state === 'dangle' && this.grand?.here) {
        // By the hood, from wherever its finger and thumb have really got to.
        const { pinch } = this.grand;
        const f = forward(yaw);
        Object.assign(at, { x: pinch.x + f.x * 0.13, y: pinch.y - 1.6, z: pinch.z + f.z * 0.13 });
      }
      a.update(world, h, at, yaw, dt, this.wind, world.first ? (this.locals?.actors.get(MARL)?.body ?? null) : null);
      // Backed right up against something: she thins out too, rather than fill the picture with coat.
      const mine = this.paneOf(i);
      a.thin = mine.thin[i] = this.backed(mine, at);
      wornOf(a.body).value = a.thin;
      const told = this.told[i];
      if (told) {
        const { cam } = mine;
        told.view = this.staged?.yaw ?? h.view;
        told.from = yawTo(cam.position, at);
        told.staged = this.staged !== null;
        told.back = Math.hypot(cam.position.x - at.x, cam.position.z - at.z);
        told.lens = cam.position;
        told.group.visible = true;
        if (i === 0) {
          if (world.first) {
            const mouth = this.heroes[0]?.body.point(BONE.head, 0, 1.49, 0.15, this.spot);
            if (mouth) this.word.update(world, dt, mouth, this.ahead.set(Math.sin(h.yaw), 0, Math.cos(h.yaw)), this.cam);
          }
          const tag = tagOf(world) ?? signOf(world);
          this.tags.update((this.staged && !tag) || this.turning || this.posing ? null : (world.cost ? tag : (world.first?.tag ?? tag)), dt, this.cam, world.heroes[0]?.pos ?? null);
          this.astray.update(world, at, dt, this.staged !== null || this.turning || this.posing);
          const free = this.room && world.country?.camp?.part === 'field' && !this.turning && !this.posing;
          this.spare.update(free ? { does: 'sit', x: LOGS.friend.x, y: world.ground(LOGS.friend.x, LOGS.friend.z) + LOG + 0.72, z: LOGS.friend.z } : null, dt, this.cam, h.pos);
        }
        const thread = this.threads[i];
        if (thread) {
          thread.staged = this.staged !== null || this.turning;
          // Somebody has got the end of it.
          const o = world.country?.offer;
          thread.given = o && o.hero === h.id && o.answer !== 'no' && o.t > 0.4 ? (this.locals?.actors.get(o.who)?.body ?? null) : null;
          thread.update(world, h, dt, cam, this.pulled);
        }
        told.update(world, h, slow, dt);
        a.body.mesh.visible = a.body.shade.visible = told.hidden < 0.5;
        // There is less of her to see if nobody has ever seen her, and nothing at all to stand in the light.
        const { thin } = told.legend;
        if (thin > 0) wornOf(a.body).value = Math.max(a.thin, thin);
        if (told.shadow.gone) a.body.shade.visible = false;
      }
    });
    for (let i = world.heroes.length; i < this.heroes.length; i++) this.absent(i);
    this.pretend(world, dt, slow, alpha);
    this.kindle(world, dt);
    for (const f of this.folk) {
      const p = world.people.find((q) => q.id === f.id);
      const t = this.folkTrack[f.id];
      const here = p !== undefined && t !== undefined && p.state !== 'gone' && !((world.country?.open || world.upland) && eyes.every((eye) => Math.hypot(t.x - eye.x, t.z - eye.z) > OUT_OF_SIGHT));
      if (!here) {
        f.body.show(false, 0);
        continue;
      }
      at.x = lerp(t.px, t.x, alpha);
      at.y = lerp(t.py, t.y, alpha);
      at.z = lerp(t.pz, t.z, alpha);
      f.body.shade.visible = true;
      const sat = this.staged?.witness === f.id ? this.staged : null;
      if ((sat === null) !== (f.audience === null)) f.body.cut();
      f.audience = sat ? this.cam.position : null;
      f.swapped = sat !== null && sat.who[0] < sat.she[0];
      f.update(world, p, at, t.pyaw + wrap(t.yaw - t.pyaw) * alpha, slow, this.wind);
    }
    this.friendly = world.first !== null || world.upland !== null || (world.country?.open ?? false);
    this.cottage = world.upland === null && world.first === null;
    if (this.locals) this.locals.lost = this.colossus?.here && (world.upland?.grutch.k ?? 0) > 0.42 ? HIM : null;
    this.locals?.update(world, alpha, slow, this.wind, eyes);
    this.adored?.update(world, dt, slow, this.cam.position);
    this.monument?.update(slow, world.first !== null && since(world.first, STOOD.x, STOOD.z) > 0.42);
    this.colossus?.update(world, slow, this.wind);
    this.uphillThings(world, slow);
    this.round(world, dt);
    this.stood(world);
    for (const v of views) {
      if (two) v.lend(this.fading());
      for (const f of this.folk) if (f.body.shade.visible) this.wear(v, f.body, f.id, dt);
      for (const [id, a] of this.locals?.actors ?? []) if (a.here) this.wear(v, a.body, id, dt);
      // Nobody has ever seen her but the ones who made her up.
      const marl = this.white?.group.visible ? this.locals?.actors.get(idOf('marl')) : undefined;
      if (marl && this.white?.golden(world, marl.body, v.who === 0 ? dt : 0, v.cam.position)) wornOf(marl.body).value = 1;
      this.prune(v, world, dt);
      v.settled = true;
      if (two) v.keep(this.fading());
    }
    this.country(world, dt);
    if (this.rumour) {
      this.rumour.staged = this.staged !== null;
      this.rumour.update(world, dt, this.cam);
    }
    const him = this.staged && (this.folk[this.staged.witness] ?? (world.upland ? this.locals?.actors.get(this.staged.witness) : undefined));
    const subject = this.heroes[this.staged?.hero ?? 0];
    if (him) {
      // And another for his. It is the lamp from the brazier: nobody will miss it for a second.
      const l = this.set.brazierLight;
      him.body.joint(BONE.head, l.position);
      this.spot.subVectors(this.cam.position, l.position).setY(0).normalize();
      l.position.addScaledVector(this.spot, 1.2);
      this.spot.set(this.spot.z, 0, -this.spot.x);
      const her = subject?.body.pos;
      const side = her ? Math.sign((her.x - l.position.x) * this.spot.x + (her.z - l.position.z) * this.spot.z) : 1;
      l.position.addScaledVector(this.spot, 0.9 * side).y += 0.35;
      l.intensity = 4.2;
    }
    const stood = this.staged?.lamp;
    if (this.burning > 0 && this.staged && !him) {
      const l = this.set.brazierLight;
      const her = (subject as HeroActor).body;
      if (stood) l.position.set(stood.x, stood.y, stood.z);
      else {
        her.joint(BONE.head, l.position);
        this.spot.subVectors(this.cam.position, l.position).setY(0).normalize();
        l.position.addScaledVector(this.spot, 1.6).y += 0.5;
      }
      l.color.copy(KEY);
      l.intensity = 2.6;
    }
    this.hoops.forEach((hoop, i) => {
      const h = world.heroes[i];
      // With somebody else to look at, whoever isn't being looked over the shoulder of has nothing in her hand.
      hoop.away = this.staged !== null || this.turning || (!two && world.heroes.length > 1);
      if (h && hoop.update(world, h, this.paneOf(i).cam, dt, Math.floor(night.uTime.value * 12))) this.due[i] = true;
      const ties = this.gold.ties[i];
      if (ties) ties.hoop = h && hoop.shown ? hoop.at : null;
    });
    this.fx.rings.hidden = this.staged !== null;
    this.fx.update(world, slow, dt, this.cam.position);
    if (!two) this.unpick(this.now);
    this.gold.update(world, slow, dt, eyes);
  }

  /** Everybody who is standing on something is standing on something. */
  private stood(world: World): void {
    const u = this.underfoot;
    const ground = (x: number, z: number): number => world.ground(x, z);
    u.begin();
    world.heroes.forEach((h, i) => {
      const a = this.heroes[i];
      if (a?.body.shade.visible) u.under(a.body, ground, h.grounded ? h.pos.y : ground(h.pos.x, h.pos.z), 1 - a.thin);
    });
    if (this.rival?.at && world.rival && this.rival.a.body.mesh.visible) u.under(this.rival.a.body, ground, world.rival.grounded ? world.rival.pos.y : ground(world.rival.pos.x, world.rival.pos.z));
    for (const f of this.folk) if (f.body.shade.visible) u.under(f.body, ground, this.folkTrack[f.id]?.y ?? f.body.pos.y);
    for (const a of this.locals?.actors.values() ?? []) if (a.here && a.body.shade.visible) u.under(a.body, ground, a.body.pos.y);
    u.end();
  }

  /** So much thread, and no more, on everybody; and most of it on whoever is nearest. */
  private unpick(p: Pane): void {
    // A long lens brings a thing nearer.
    const lens = Math.tan((p.cam.fov * Math.PI) / 360) / Math.tan((50 * Math.PI) / 360);
    const two = this.views.length > 1;
    const small = this.small * (two ? HALVED : 1);
    this.told.forEach((t, i) => t.group.visible && t.seen(p.cam.position.distanceTo((this.heroes[i] as HeroActor).body.pos) * lens * small, two ? 0.6 : 1));
    if (this.colossus?.here) this.colossus.seen(p.cam.position, lens * small, two);
    this.monument?.seen(p.cam.position, lens * small * (this.staged ? 1.55 : 1));
    if (this.adored?.here) this.adored.seen(p.cam.position.distanceTo(this.adored.told.body.pos) * lens * small, p.cam.position, lens * small);
    if (this.grand?.here) {
      // As near as the nearest of it is.
      const b = this.rival?.a.body as Body;
      const [dx, dz] = [p.cam.position.x - b.pos.x, p.cam.position.z - b.pos.z];
      const tall = this.grand.tall;
      this.grand.seen(Math.hypot(Math.max(0, Math.hypot(dx, dz) - 0.3 * tall), p.cam.position.y - clamp(p.cam.position.y, b.pos.y, b.pos.y + 1.7 * tall)) * lens * small);
    } else if (this.rival?.at) this.rival.told.seen(p.cam.position.distanceTo(this.rival.a.body.pos) * lens * small);
  }

  /** The light there is from her, or the lamp that somebody is holding up for her; and there is only one of it, so if there are two of them the brighter has it. */
  private kindle(world: World, dt: number): void {
    const { staged } = this;
    const [one, other] = this.told;
    const i = staged ? (staged.hero ?? 0) : world.heroes.length > 1 && one && other && other.light.power > one.light.power ? 1 : 0;
    let [h, told]: [Hero | undefined, Told | undefined] = [world.heroes[i], this.told[i]];
    // And it is not as if Lark is on fire often.
    if (world.rival && this.rival && told && !staged && this.rival.told.light.power > told.light.power + 0.05) [h, told] = [world.rival, this.rival.told];
    if (!h || !told) return;
    if (world.heroes.length > 1 || world.rival) told.shine();
    const l = this.set.herLight;
    l.position.copy(told.light.pos);
    l.color.copy(told.light.color);
    l.intensity = told.light.power * (world.country?.open || world.first || world.upland ? 19 : 13);
    // Somebody who is on fire doesn't need a lamp held for her. Everybody else is lit by her, and her face by the odd one out.
    const glows = staged !== null && !this.folk[staged.witness] && told.light.power > 0.25;
    this.burning = glows ? told.light.power : 0;
    // Off to one side, somebody is holding a lamp for her face to be seen by.
    const posed = staged !== null || this.posing;
    this.lamp += ((posed ? 1 : 0) - this.lamp) * (posed ? 1 : 1 - Math.exp(-dt * 3));
    if (this.lamp <= 0.01 || glows) return;
    const k = this.lamp / (1 + told.light.power * 3);
    const stand = staged?.lamp;
    if (stand) l.position.set(stand.x, stand.y, stand.z);
    else {
      this.spot.subVectors(this.paneOf(i).cam.position, l.position).setY(0).normalize();
      l.position.addScaledVector(this.spot, 1.5 * this.lamp).y += 0.55 * k;
    }
    l.color.lerp(KEY, k);
    // With the fire behind her she is a black shape with a burning edge, until somebody says what of.
    const unsaid = staged?.cry === 'fire' && h.cry?.id !== 'fire';
    this.lit += ((unsaid ? 0.22 : 1) - this.lit) * (unsaid ? 1 : 1 - Math.exp(-dt * 9));
    l.intensity = Math.max(l.intensity, (stand ? 3.3 : 5.5) * this.lamp * this.lit);
  }

  /** Everybody's turn to talk, and what comes of it. */
  private round(world: World, dt: number): void {
    const { hung } = this;
    const c = world.country?.camp;
    this.coat.update(world, dt);
    if (!hung || !c) return;
    const face = (who: number, out: THREE.Vector3): boolean => {
      const b = who < 0 ? this.heroes[-1 - who]?.body : (this.locals?.actors.get(who)?.body ?? this.folk[who]?.body);
      if (!b) return false;
      b.joint(BONE.jaw, out);
      return true;
    };
    hung.update(world, dt, this.cam, face);
    const h = world.heroes[c.fire?.about ?? 0];
    const lip = this.heroes[c.fire?.about ?? 0]?.body.point(BONE.head, 0, 1.49, 0.15, this.spot);
    if (h && lip) this.word.update(world, dt, lip, this.ahead.set(Math.sin(h.yaw), 0, Math.cos(h.yaw)), this.cam, hung.group.visible ? { at: hung.wrong, face: hung.front } : null);
  }

  /** The road, the town, and what time it is there. */
  private country(world: World, dt: number): void {
    if (world.cost?.scene === 'back') this.hooks(world, dt);
    const { set, valley, home, cam } = this;
    const f = world.first;
    if (home) {
      const lent = home.update(world, dt, cam.position);
      this.bank.visible = !f;
      if (f && lent) {
        const white = this.white?.update(world, dt, cam.position, lent, this.views.map((v) => v.cam)) ?? false;
        if (white) this.hooks(world, dt);
        if (valley) valley.group.visible = false;
        set.update(world, dt, cam.position, lent);
        const h = world.heroes[0];
        // The sun goes down behind whatever she happens to be standing on.
        if (h) set.hour(home.day, h.pos.x, h.pos.z, 22, h.pos.y);
        const q = f.quiet;
        if (f.part === 'overboard' && !this.over) {
          this.over = true;
          set.tracks.across();
        } else if (q.back) {
          // It has been cloth for a long time, and nobody has been up here since.
          if (world.cost?.part === 'lane' || world.cost?.part === 'asked') set.tracks.blank(q.back.was.x, q.back.was.z, q.back.was.front);
        } else if (!this.over && q.front > 0.5 && f.part !== 'lost') set.tracks.blank(q.x, q.z, q.front);
        return;
      }
    }
    const { upland } = this;
    if (upland) {
      const lent = upland.update(world, dt, cam.position);
      const u = world.upland;
      if (u && lent) {
        this.bank.visible = false;
        if (valley) valley.group.visible = false;
        set.update(world, dt, cam.position, lent);
        const h = world.heroes[0];
        if (h) set.hour(this.day(world), h.pos.x, h.pos.z, 22, h.pos.y);
        // There is more sky than anything else up there, and it all gets in between the rocks.
        set.sky.intensity *= 1 + 0.7 * smooth((-this.day(world) - 0.3) / 0.6);
        this.edge = u.hem.edge;
        set.tracks.blank(GONE.x, GONE.z, u.hem.edge + 8.8);
        if (world.cost?.scene !== 'back') this.hooks(world, dt);
        this.snow.update(dt);
        return;
      }
    }
    if (valley) valley.group.visible = true;
    const lent = valley?.update(world, dt, this.views.map((v) => v.cam.position)) ?? null;
    set.also = this.views[1]?.cam.position ?? null;
    set.update(world, dt, cam.position, lent);
    set.windows.near(valley?.town.visible ?? false);
    set.farBridge.visible = !valley?.bridge.visible;
    const h = world.heroes[0];
    if (!world.country?.open || !h) return;
    // Somebody has arranged this one: her in the light, and what the light makes of her on the wall.
    const it = (this.staged && world.heroes[this.staged.hero ?? 0]) || h;
    if (this.staged && world.phase === 'gate') return set.hour(world.country.day, it.pos.x, it.pos.z, 11.5, SQUARE + 5.5);
    // The lamp in the sky goes with her, once she is out of the field; and halfway between them, if there are two.
    const he = world.heroes[1] ?? h;
    const [x, z] = [(h.pos.x + he.pos.x) / 2, (h.pos.z + he.pos.z) / 2];
    const k = smooth((Math.hypot(x, z) - FIELDS_EDGE) / 9);
    set.hour(world.country.day, x * k, z * k);
  }

  /** And so do the thorn, the scythes and the house, all of each of them at once or not at all. */
  private prune(p: Pane, world: World, dt: number): void {
    const h = world.heroes[p.who];
    const { thorn, scythes, house } = this.set;
    if (this.staged || !h) {
      thorn.value = this.staged?.gone.includes('thorn') ? 1 : 0;
      scythes.value = house.value = 0;
      for (const w of this.slight) w.value = 0;
      p.swallowed = 0;
      p.clearFor.fill(AWAY_FOR);
      return;
    }
    const eye = p.cam.position;
    const fade = (i: number, w: Worn, clear: number): void => {
      const inTheWay = clear < (w.value > 0.5 ? 0.45 : 0.15);
      const been = (p.clearFor[i] = inTheWay || !p.settled ? 0 : (p.clearFor[i] as number) + dt);
      // Gone at once, but it comes back only when it has been out of the way for a while: a house that winks is worse than no house.
      const want = inTheWay || (p.settled && w.value > 0.5 && been < AWAY_FOR) ? 1 : 0;
      w.value = p.settled ? clamp(w.value + Math.sign(want - w.value) * dt * 9, 0, 1) : want;
    };
    SLIGHT.forEach((_, i) => fade(3 + i, this.slight[i] as Worn, slightClear(i, eye, h.pos)));
    this.gone();
    fade(0, thorn, thornClear(eye, h.pos));
    // Once they are all over the ground they are in nobody's way.
    fade(1, scythes, world.solids.some((s) => s.id === 'scythes') ? rackClear(eye, h.pos) : 9);
    // Whichever of them it is that is as big as a house, whose own camera can hardly help it.
    const big = this.told.find((q) => q.group.visible && q.towering);
    fade(2, house, houseClear(eye, h.pos, big?.towering ?? null, big?.landing));
    // And nobody wants to know what is under a giant's coat.
    const skirts = big?.towering ? Math.hypot(big.giantNow.x - eye.x, big.giantNow.z - eye.z) - big.towering.high * 0.2 : 9;
    p.swallowed = clamp(p.swallowed + (skirts < (p.swallowed > 0.5 ? 0.9 : 0.5) ? 8 : -6) * dt, 0, 1);
    night.uVast.value = 1.05 + 7 * smooth(p.swallowed);
    for (const t of this.told) if (t.group.visible) t.legend.clear(eye, dt, !p.settled);
  }

  /** How much of each sheaf has been taken away. */
  private readonly slight: Worn[] = SLIGHT.map(() => ({ value: 0 }));
  /** Tells whatever has been taken away with it. */
  private gone(): void {
    SLIGHT.forEach((s, i) => night.uGone.value[i]?.set(s.x, s.z, s.wide, (this.slight[i] as Worn).value));
  }

  /** Somebody standing between the camera and her gets holes in them. */
  private wear(p: Pane, body: Body, who: number, dt: number): void {
    const from = p.cam.position;
    const at = body.pos;
    const to = p.her;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    const t = ((at.x - from.x) * dx + (at.z - from.z) * dz) / len;
    const off = Math.abs((at.x - from.x) * dz - (at.z - from.z) * dx) / len;
    const near = Math.hypot(at.x - from.x, at.z - from.z);
    const w = wornOf(body);
    if (this.staged) {
      // Whoever was asked to step out of it has. And anybody who has wandered across the front of it since is not there either.
      const { crowd, clear } = this.staged;
      const across = crowd || clear ? near < (clear ?? 0.62) : near < (w.value > 0.5 ? 1.3 : 1.05) || (t > 0 && t < len - 1.1 && off < (w.value > 0.5 ? 0.62 : 0.45));
      const want = this.staged.out.has(who) || (across && who !== this.staged.witness) ? 1 : 0;
      w.value = p.settled ? clamp(w.value + Math.sign(want - w.value) * dt * 5, 0, 1) : want;
      return;
    }
    // All there or all gone, and quickly: a man half worn away is not a thing anybody should have to look at.
    // Never the ones close enough to her to do any harm. Nobody on the road or in the town is going to.
    const gone = w.value > 0.5;
    const between = this.friendly ? t > 0 && t < len - (gone ? 0.35 : 0.55) && off < (gone ? 0.72 : 0.5) : t > 0 && t < len - (gone ? 1.9 : 2.3) && off < (gone ? 0.9 : 0.62);
    // Whoever is right in front of her and could reach her has to be seen, and so does she.
    const over = !between && t > 0 && t < len - 0.45 && off < 0.5;
    const want = near < (gone ? 1.8 : 1.5) || between ? 1 : over ? 0.46 : 0;
    const by = clamp(want - w.value, -dt * 4.5, dt * 4.5);
    w.value = p.settled ? w.value + by : want;
  }

  /** Out of the field, and among people who only want to talk. */
  private friendly = false;
  /** Whether this is the town with Goody Lovage's kitchen in it. */
  private cottage = false;
  private staged: Take | null = null;
  private lamp = 0;
  /** How much of that lamp she is getting. */
  private lit = 1;
  /** How brightly she is burning, in a picture of it. */
  private burning = 0;
  /** She is having her picture taken for the title. */
  posing = false;
  /** The camera is on its way round to her, and nothing should be put in front of it yet. */
  turning = false;

  /** A picture has been set up: anything that would only get in the way of it is taken out, between one frame and the next. */
  stage(take: Take | null, world: World): void {
    if (take === this.staged) return;
    this.set.without(world, take?.gone ?? []);
    this.staged = take;
    // Whatever was in the air was in the air a moment ago, and from somewhere else.
    if (take) this.fx.puffs.clear();
    night.uMist.value = take?.haze ?? 1;
    this.print.uniforms.uExposure.value = take?.light ?? 1;
    this.gold.staged = take !== null;
    for (const p of [this.whole, ...this.halves]) p.settled = false;
  }

  /** Whose stitched picture wants taking again, and whose was taken last. */
  private readonly due = [false, false];
  private took = 1;

  private readonly spot = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();

  draw(world: World): void {
    const { r, views } = this;
    const two = views.length > 1;
    r.info.reset();
    // Only one small picture at a time, turn and turn about.
    const next = [1 - this.took, this.took].find((i) => this.due[i]);
    if (next !== undefined) {
      this.hoops[next]?.take(r, world, this.told);
      this.due[next] = false;
      this.took = next;
    } else if (!this.hung?.draw(r)) this.rumour?.draw(r);
    // One a frame, before anybody has anything to say.
    const sitter = this.folk.find((f) => f.body.shade.visible && !this.portraits[f.id]);
    if (sitter) this.sit(sitter.id, sitter.body);
    else if (this.colossus?.speaks && !this.portraits[BIG]) this.sit(BIG, this.colossus.body);
    else if (this.locals)
      for (const [id, a] of this.locals.actors)
        if (a.here && !this.portraits[id]) {
          this.sit(id, a.body);
          break;
        }
    const page = r.getSize(new THREE.Vector2());
    views.forEach((v, i) => {
      this.now = v;
      if (two) this.turn(v);
      const print = (two && this.half) || this.print;
      this.ready(v, print);
      if (i === 0) {
        this.set.shade(night.uTime.value, this.still, this.day(world));
        this.set.tracks.flush(r, performance.now() / 1000);
      }
      r.setRenderTarget(print.target);
      r.clear();
      // Nobody has moved since the first of them was drawn.
      this.scene.matrixWorldAutoUpdate = i === 0;
      r.render(this.scene, v.cam);
      this.scene.matrixWorldAutoUpdate = true;
      this.stats.calls = r.info.render.calls;
      this.stats.triangles = r.info.render.triangles;
      if (!two) return print.print(v.cam);
      r.setScissorTest(true);
      print.print(v.cam, new THREE.Vector4((i * page.x) / 2, 0, page.x / 2, page.y));
      r.setScissorTest(false);
    });
    if (two) r.setViewport(0, 0, page.x, page.y);
    this.now = views[0] as Pane;
  }

  /** The same instant, for whoever is looking out of this one. */
  private turn(v: Pane): void {
    v.lend(this.fading());
    this.gone();
    night.uVast.value = 1.05 + 7 * smooth(v.swallowed);
    this.set.face(v.cam.position);
    this.heroes.forEach((a, i) => {
      const told = this.told[i];
      if (!told?.group.visible) return;
      const { thin } = told.legend;
      v.thin[i] = this.backed(v, a.body.pos);
      wornOf(a.body).value = Math.max(v.thin[i] as number, thin);
      // Whoever it is whose back this is has every stitch of her there. The other one is only somebody she knows.
      const here = told.hidden < 0.5;
      const off = v.cam.position.distanceTo(a.body.pos) * this.small * HALVED;
      a.body.show(here, i === v.who ? Math.min(7, off) : off);
      if (told.shadow.gone) a.body.shade.visible = false;
    });
    if (this.rival?.at) this.rival.a.body.show(this.rival.told.hidden < 0.5, v.cam.position.distanceTo(this.rival.a.body.pos) * this.small * HALVED);
    this.fx.face(v.cam.position, v.thin);
    this.unpick(v);
  }

  private readonly view = new THREE.Frustum();
  private readonly lie = new THREE.Matrix4();

  /** Everything that depends on where the picture is being taken from, just before it is. */
  private ready(v: Pane, print: Print): void {
    const c = v.cam;
    const two = this.views.length > 1;
    // Nothing comes between the camera and her: whatever tries has a hole worn in it.
    const chest = this.heroes[this.staged?.hero ?? v.who]?.body.joint(BONE.chest, this.spot);
    if (chest) {
      v.her.copy(chest);
      // Not when it has been set up: then there is nothing in the way, and it would only wear holes in the scenery.
      night.uSeen.value.set(chest.x, chest.y, chest.z, this.staged ? 0 : 1);
    }
    const { at } = v.hoop;
    if (this.front > 0) {
      const p = c.getWorldDirection(this.spot).multiplyScalar(this.front).add(c.position);
      night.uPeep.value.set(p.x, p.y, p.z, this.front * 2);
    } else night.uPeep.value.set(at.x, at.y, at.z, v.hoop.reach);
    night.uPixel.value = (2 * Math.tan((c.fov * Math.PI) / 360)) / print.target.height;
    const small = this.small * (two ? HALVED : 1);
    // Whatever has been set up is looked at for longer than anything that is going by.
    thinner.look(c.position, small * (this.staged ? 0.8 : two ? 1.2 : 1), v.who);
    // Nobody can see how carefully somebody has been made who is standing behind them.
    c.updateMatrixWorld();
    this.view.setFromProjectionMatrix(this.lie.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
    for (const b of [...this.heroes.map((a) => a.body), ...(this.rival?.at ? [this.rival.a.body] : [])]) b.fine(b.within(this.view) ? b.pos.distanceTo(c.position) : 99);
    night.uMown.value = two ? 0.6 : 1;
    if (two) {
      this.upland?.mow(c.position);
      this.home?.mow(c.position);
    }
    this.gold.ties[v.who]?.aim(c);
    // In a picture that has been arranged, whoever isn't near it isn't in focus either; and nor is whoever is nearly in the way.
    const [soft, blur] = this.staged ? [1.35, 1.7] : [1, 1];
    for (const f of this.folk)
      if (f.body.shade.visible) {
        const d = f.body.pos.distanceTo(c.position) * small;
        f.body.show(true, d * soft, wornOf(f.body).value > 0.98);
        f.body.fine(d * blur);
      }
    if (this.locals)
      for (const a of this.locals.actors.values())
        if (a.here) {
          const d = a.body.pos.distanceTo(c.position) * small;
          a.show(true, d * soft);
          a.body.fine(d * blur);
        }
    if (two) this.lens(print, v);
    print.uniforms.uLinen.value = Math.max(this.fx.linen[this.staged?.hero ?? v.who] ?? 0, this.stopped.linen) * this.stopped.lit;
  }
}
