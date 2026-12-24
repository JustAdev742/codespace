// Everything a world looks like. It reads the simulation and never writes to it.

import * as THREE from 'three';
import { FolkActor, HeroActor } from '../render/act.ts';
import { night, paint } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { Fx } from '../render/fx.ts';
import { Gold } from '../render/gold.ts';
import { Hoop } from '../render/hoop.ts';
import { Loose } from '../render/loose.ts';
import { CUTS } from '../render/legend.ts';
import { Locals } from '../render/locals.ts';
import { hash } from '../render/noise.ts';
import { Likeness } from '../render/likeness.ts';
import { Rumour } from '../render/rumour.ts';
import { Tellers } from '../render/teller.ts';
import { HillSet, since } from '../render/hill.ts';
import { Label } from '../render/label.ts';
import { FieldSet, GOLD_LAYER, SHADE_LAYER, shadeMat } from '../render/set.ts';
import { Told } from '../render/told.ts';
import { ValleySet, makeBank } from '../render/valley.ts';
import { Hung } from '../render/fireside.ts';
import { Word } from '../render/word.ts';
import type { Made, Puppet } from '../sculpt/jobs.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { BONE } from '../sculpt/rig.ts';
import type { ThingName } from '../sculpt/things.ts';
import { hearth, whoLeans } from '../sim/fire.ts';
import { BRAM } from '../sim/folk.ts';
import { extent, girth } from '../sim/sayings.ts';
import { blocked } from '../sim/glimpse.ts';
import { idOf } from '../sim/souls.ts';
import { THE_INN } from '../sim/town.ts';
import type { CryId, SimEvent, World } from '../sim/types.ts';
import { ROOM as INDOORS, SINGING, SQUARE, toTown } from '../sim/valley.ts';
import { clamp, forward, lerp, smooth, wrap, yawTo, type Vec3 } from '../sim/vec.ts';
import { Body } from '../render/body.ts';
import type { Country } from './cast.ts';
import type { Take } from './take.ts';
import { SLIGHT, houseClear, rackClear, slightClear, thornClear } from './thorn.ts';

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
  things: Record<ThingName, Made>;
  hero: Puppet & { seam?: readonly (readonly [number, number, number])[] };
  folk: Puppet[];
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
};

/** In the cottage, with the door shut or without. */
const indoors = (x: number, z: number): boolean => {
  const { u, v } = toTown(x, z);
  return u > INDOORS.u0 && u < INDOORS.u1 && v > INDOORS.v0 && v < INDOORS.v1;
};

const KEY = new THREE.Color('#ffb98a');
/** A house that has got out of the way stays there this long after it need not, in seconds. */
const AWAY_FOR = 0.7;
/** Whoever is having their portrait done, and nobody else, is on this layer. */
const SITTING = 6;
/** Whoever has hold of the Tongue before she does. */
const MARL = idOf('marl');
/** Nobody can see what anybody is doing in the field from further down the road than this. */
const OUT_OF_SIGHT = 47;
/** Until she is this far from the middle of the field, the moon has the whole of the field to do. */
const FIELDS_EDGE = 13;

export class Show {
  readonly r: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 500);
  readonly print: Print;
  readonly set: FieldSet;
  readonly heroes: HeroActor[] = [];
  readonly folk: FolkActor[] = [];
  readonly told: Told[] = [];
  readonly gold: Gold;
  readonly hoop: Hoop;
  readonly fx: Fx;
  /** What is hanging off the back of her. */
  readonly thread: Loose;
  /** The whole world is holding its breath behind a cloth, and doesn't need its shadows seen to. */
  still = false;
  /** How far off a cloth is hanging that covers nearly everything, if one is. */
  front = 0;
  /** She has pulled it before, and knows what it does. */
  pulled = false;
  /** Where she was before any of it, if anybody has made that. */
  home: HillSet | null = null;
  /** Everything past the field gate, once there is anything there. */
  valley: ValleySet | null = null;
  locals: Locals | null = null;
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
    // Whatever else is forgotten, she isn't. Not by whoever is looking at her.
    const wet = { value: new THREE.Vector2(0, 2) };
    const clay = paint({
      key: 'her', figure: 1, kept: true, uniforms: { uWet: wet }, declareFragment: 'uniform vec2 uWet;',
      // Wool holds a great deal of river, and goes dark with it.
      tint: `{
  float soaked = uWet.x * (1.0 - smoothstep(uWet.y - 0.1, uWet.y + 0.1, vRest.y + 0.14 * (grain.height - 0.5)));
  float cloth = 1.0 - step(abs(vSurf.x - 1.9), 0.25);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.4, 0.37, 0.4), soaked * cloth);
  roughnessFactor = mix(roughnessFactor, 0.3 + 0.3 * grain.hollow, soaked * 0.85);
  totalEmissiveRadiance *= mix(1.0, 0.4, soaked * cloth);
  float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
  totalEmissiveRadiance += uRim * soaked * (0.16 * pow(edge, 5.0) + 0.05 * smoothstep(0.55, 0.85, grain.height) * edge);
}`,
    });
    const she = new HeroActor(cast.hero, clay, SHADE_LAYER);
    she.wet = wet.value;
    this.heroes.push(she);
    this.told.push(new Told(cast.hero, she.body, SHADE_LAYER));
    this.scene.add(...this.told.map((t) => t.group));
    cast.folk.forEach((p, i) => this.folk.push(new FolkActor(p, paint({ key: 'puppet', figure: 0.75 }), i, SHADE_LAYER)));
    for (const a of [...this.heroes, ...this.folk]) this.scene.add(...a.body.parts);
    // Everybody leaves tracks. Hers are smaller than most, and nobody's are the size of Bram's.
    const { tracks } = this.set;
    she.body.onPlant = (x, y, z, yaw, side) => {
      tracks.step(x, y, z, yaw, side, 0.94, 1);
      this.told[0]?.legend.plant(x, y, z);
    };
    for (const f of this.folk) f.body.onPlant = (x, y, z, yaw, side) => tracks.step(x, y, z, yaw, side, f.id === BRAM ? 1.3 : 1 + 0.12 * hash(f.id + 3), f.id === BRAM ? 1 : 0.85);
    // The crowd, and anything only the player can see, stay out of the pictures people have of her.
    for (const f of this.folk) for (const m of f.body.parts) if (m !== f.body.shade) m.layers.set(GOLD_LAYER);
    this.cam.layers.enable(GOLD_LAYER);
    this.gold = new Gold(this.folk, this.heroes);
    this.hoop = new Hoop(new THREE.Mesh(geometryOf(cast.things.hoop.skin), paint({ key: 'puppet', solid: true })), cast.things, this.told[0] as Told);
    this.fx = new Fx(this.gold.floss, this.heroes, this.folk, cast.hero.seam ?? [], this.set.windows.asleep);
    this.thread = new Loose(she.body, (this.told[0] as Told).yarns, cast.hero.seam ?? []);
    this.gold.other = (id) => (id < 0 ? this.heroes[-1 - id] : this.locals?.actors.get(id))?.body ?? null;
    this.tags = new Label(this.gold.floss);
    this.scene.add(this.gold.group, this.hoop.group, this.fx.group, this.thread.tag, this.tags.mesh, this.word.group);
    this.gold.warm();
    // Whoever mixed the paint has mixed it by now.
    this.print.uniforms.uStuff.value = night.uStuff.value;
  }

  /** The river the field has. */
  private readonly bank: THREE.Object3D;

  /** On a small picture everything might as well be further off: nobody can count the stitches on a telephone. */
  private small = 1;

  resize(w: number, h: number): void {
    this.small = clamp(860 / h, 1, 1.7);
    this.print.resize(w, h);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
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
      if (performance.now() - last < 5) return;
      await new Promise((go) => setTimeout(go, 4));
      last = performance.now();
    };
  }

  /** Whoever isn't here already. */
  private async people(made: Country, breath: () => Promise<void>): Promise<Locals> {
    const locals = this.locals ?? new Locals(made.things, GOLD_LAYER, SHADE_LAYER);
    for (const [key, puppet] of made.souls) {
      locals.add(key, puppet);
      await breath();
    }
    const { tracks } = this.set;
    locals.onPlant = (x, y, z, yaw, side, child) => {
      // Cloth remembers one person.
      if (this.first && since(this.first, x, z) > 0) return;
      tracks.step(x, y, z, yaw, side, child ? 0.68 : 1.04, 0.85);
    };
    if (!this.locals) {
      locals.begin();
      this.scene.add(locals.group);
      this.locals = locals;
    }
    return locals;
  }
  private first: World['first'] = null;
  /** Keys, on scraps of cloth, tied to whatever wants one. */
  readonly tags: Label;
  /** The first thing she ever says. */
  readonly word = new Word();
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
  }

  /** Which way the sun is, from anywhere. */
  get sun(): Vec3 {
    const { x, y, z } = night.uSunAt.value;
    return { x, y, z };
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
    const rumour = new Rumour(geometryOf(this.cast.things.hoop.skin), this.hoop.wood.material as THREE.Material, this.gold.floss, stand(), stand());
    await breath();
    await rumour.ready(r);
    // And what there is to look at at a fire, which has her on it as well.
    const hung = new Hung(geometryOf(this.cast.things.hoop.skin), this.hoop.wood.material as THREE.Material, this.gold.floss, rumour.spare);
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
    for (const g of [this.gold.group, this.hoop.group, this.fx.group]) hide(g);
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
    this.fx.clear();
    for (const t of this.told) t.begin();
    this.set.again();
    this.first = world.first;
    this.word.begin();
    this.home?.again(world);
    this.home?.update(world, 0, this.cam.position);
    this.over = false;
    this.set.hour(this.day(world));
    this.valley?.again();
    this.locals?.begin();
    this.rumour?.begin();
    this.hung?.begin();
    this.set.tracks.begin(world);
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
    for (const p of world.people) {
      const t = this.folkTrack[p.id];
      if (t) follow(t, p.pos, p.yaw);
      else this.folkTrack[p.id] = track(p.pos, p.yaw);
    }
    if (world.first || world.country?.open || world.country?.camp) this.locals?.stepped(world);
  }

  event(world: World, e: SimEvent): void {
    this.set.on(e);
    this.set.tracks.event(world, e);
    world.heroes.forEach((h, i) => this.told[i]?.event(world, h, e));
    this.gold.event(world, e);
    this.fx.event(world, e);
    this.rumour?.event(world, e);
    if (e.type === 'cry') this.hoop.burst();
    // Whatever is said to it, it swings.
    if (e.type === 'spun') this.hung?.jog(1);
    if (e.type === 'unsaid') this.hung?.jog(0.55);
    if (e.type === 'say') {
      const loud = e.how === 'shout' ? 1 : e.how === 'mutter' ? 0.25 : 0.55;
      if (e.how === 'hero') this.heroes[-1 - e.who]?.face.say(e.text, loud);
      // One line, and as many mouths as want to join in.
      else for (const who of [e.who, ...(e.with ?? [])]) (this.folk[who] ?? this.locals?.actors.get(who))?.face.say(e.text, loud);
    } else if (e.type === 'pose') {
      const a = this.heroes[e.hero];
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
    if (who === THE_INN) {
      // A whole house has no mouth to speak of. It comes out over the top of the door.
      p.set(SINGING.x, SQUARE + 2.3, SINGING.z);
    } else {
      const body = this.bodyOf(who);
      if (!body) return null;
      body.joint(BONE.head, p);
      if (p.lengthSq() < 1e-9) return null;
      // There is a wall between somebody who is indoors and anybody who isn't, and she is in the only door.
      const eye = this.cam.position;
      if (who >= 0 && indoors(eye.x, eye.z) !== indoors(p.x, p.z)) return { x: p.x < eye.x ? 0 : 1, y: 0.5, r: 1, mouth: null, far: 1, behind: true };
      const e = body.boneMatrix(BONE.head).elements;
      const front = this.spot3.set(e[8], e[9], e[10]).normalize();
      const from = this.spot.subVectors(this.cam.position, p).normalize();
      // In profile will do.
      if (front.dot(from) > -0.3) {
        // Where it opens, which is lower down than where it is hung.
        const m = body.joint(BONE.jaw, new THREE.Vector3()).addScaledVector(front, 0.15).addScaledVector(this.spot4.set(e[4], e[5], e[6]).normalize(), -0.034).project(this.cam);
        if (m.z < 1) mouth = { x: m.x * 0.5 + 0.5, y: 0.5 - m.y * 0.5 };
      }
      p.y += 0.36;
    }
    const v = p.applyMatrix4(this.cam.matrixWorldInverse);
    const far = -v.z;
    const side = v.x;
    const r = 0.17 / (Math.max(0.3, far) * 2 * Math.tan((this.cam.fov * Math.PI) / 360));
    if (far < 0.3) return { x: side < 0 ? 0 : 1, y: 0.5, r, mouth: null, far, behind: true };
    p.applyMatrix4(this.cam.projectionMatrix);
    // Half a head in the picture is not somebody anybody could be looking at.
    return { x: p.x * 0.5 + 0.5, y: 0.5 - p.y * 0.5, r, mouth, far, behind: Math.abs(p.x) > 0.985 || p.y < -1 };
  }

  /** Whoever that is, if they are anywhere they could be seen. */
  private bodyOf(who: number): Body | null {
    if (who < 0) return this.heroes[-1 - who]?.body ?? null;
    const f = this.folk[who];
    if (f) return f.body.shade.visible ? f.body : null;
    const a = this.locals?.actors.get(who);
    return a?.here ? a.body : null;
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
    const she = this.heroes[0];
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
    if (!this.portraits[who]) {
      const body = who < 0 ? null : this.bodyOf(who);
      if (body && body.joint(BONE.head, this.spot2).lengthSq() > 1e-9) this.sit(who, body);
    }
    return this.portraits[who] ?? null;
  }

  /** There is something between whoever is looking and whoever that is. */
  hid(world: World, who: number): boolean {
    const body = who < 0 || who === THE_INN ? null : this.bodyOf(who);
    if (!body) return false;
    const p = body.joint(BONE.head, this.spot2);
    const eye = this.cam.position;
    return blocked(world.solids, eye.x, eye.y, eye.z, p.x, p.y + 0.16, p.z, null);
  }

  /** Where everybody's face is in the picture: its middle, its bottom, and how wide it is, and nobody further off than would matter. */
  faces(): { x: number; y: number; r: number }[] {
    const out: { x: number; y: number; r: number }[] = [];
    const add = (body: Body): void => {
      const p = body.joint(BONE.head, this.spot2);
      if (p.lengthSq() < 1e-9) return;
      const v = p.applyMatrix4(this.cam.matrixWorldInverse);
      const far = -v.z;
      if (far < 0.6 || far > 15) return;
      const r = 0.17 / (far * 2 * Math.tan((this.cam.fov * Math.PI) / 360));
      v.applyMatrix4(this.cam.projectionMatrix);
      if (Math.abs(v.x) < 1 && Math.abs(v.y) < 1) out.push({ x: v.x * 0.5 + 0.5, y: 0.5 - v.y * 0.5, r });
    };
    for (const f of this.folk) if (f.body.shade.visible) add(f.body);
    for (const a of this.locals?.actors.values() ?? []) if (a.here) add(a.body);
    return out;
  }

  /** Each of them sits for it once, while nobody is watching. */
  private sit(who: number, body: Body): void {
    const { r, set } = this;
    const head = body.boneMatrix(BONE.head);
    const e = head.elements;
    // However their head happens to be tilted, that is the way up it is.
    const front = new THREE.Vector3(e[8], e[9], e[10]).normalize();
    const up = new THREE.Vector3(e[4], e[5], e[6]).normalize();
    const side = new THREE.Vector3().crossVectors(up, front).normalize();
    const at = body.joint(BONE.head, new THREE.Vector3()).addScaledVector(up, 0.2);
    // From whichever side his rake isn't.
    if (body.joint(BONE.weapon, new THREE.Vector3()).sub(at).dot(side) > 0) side.negate();
    const cam = new THREE.PerspectiveCamera(12.2, 1, 0.1, 20);
    cam.position.copy(at).addScaledVector(front, 2.05).addScaledVector(side, 0.75);
    cam.position.addScaledVector(up, 0.08);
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
    const shown = mesh.visible;
    mesh.visible = true;
    mesh.layers.enable(SITTING);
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
    mesh.layers.disable(SITTING);
    mesh.visible = shown;
    lamps.forEach((l, i) => {
      const w = was[i] as (typeof was)[number];
      l.position.copy(w.p);
      l.color.copy(w.c);
      l.intensity = w.i;
    });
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
    if (this.rumour) for (const { at, r } of this.rumour.boxes()) box({ x: at.x, y: at.y, z: at.z }, r * 2, -r, r);
    return out;
  }

  private readonly spot2 = new THREE.Vector3();
  private readonly spot3 = new THREE.Vector3();
  private readonly spot4 = new THREE.Vector3();

  /** Moves the whole picture over to the right, by a share of its width. */
  slide(by: number): void {
    const c = this.cam;
    if (by > 0.0005) c.setViewOffset(1000 * c.aspect, 1000, -by * 1000 * c.aspect, 0, 1000 * c.aspect, 1000);
    else if (c.view?.enabled) c.clearViewOffset();
  }

  /** Puts the camera where the eye is. */
  look(eye: Shot): void {
    const c = this.cam;
    c.position.set(eye.pos.x, eye.pos.y, eye.pos.z);
    c.lookAt(eye.look.x, eye.look.y, eye.look.z);
    if (Math.abs(c.fov - eye.fov) > 0.01) {
      c.fov = eye.fov;
      c.updateProjectionMatrix();
    }
    c.updateMatrixWorld(true);
    this.print.uniforms.uFocus.value = eye.focus;
    this.print.uniforms.uDeep.value = eye.deep ?? 1;
    this.print.uniforms.uNearly.value = eye.soft ?? eye.focus * 0.36;
  }

  /** Poses everybody. `dt` is real time; the world's own pace is applied where it belongs. */
  animate(world: World, dt: number, alpha: number): void {
    night.uTime.value += dt;
    night.uBoil.value = Math.floor(night.uTime.value * 8);
    this.print.uniforms.uTime.value = night.uTime.value;
    const slow = dt * world.pace;
    const at = { x: 0, y: 0, z: 0 };
    this.wind.copy(night.uWind.value);
    Body.lens.copy(this.cam.position);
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
      a.update(world, h, at, yaw, dt, this.wind, world.first ? (this.locals?.actors.get(MARL)?.body ?? null) : null);
      // Backed right up against something: she thins out too, rather than fill the picture with coat.
      const near = this.cam.position.distanceTo(this.spot.set(at.x, at.y + 1.2, at.z));
      a.thin = this.staged ? 0 : 0.9 * smooth(clamp((1.7 - near) / 0.7, 0, 1));
      (a.body.mesh.material as THREE.Material).userData.worn.value = a.thin;
      const told = this.told[i];
      if (told) {
        told.view = this.staged?.yaw ?? h.view;
        told.from = yawTo(this.cam.position, at);
        told.staged = this.staged !== null;
        told.back = Math.hypot(this.cam.position.x - at.x, this.cam.position.z - at.z);
        told.lens = this.cam.position;
        if (i === 0) {
          if (world.first) {
            const mouth = this.heroes[0]?.body.point(BONE.head, 0, 1.49, 0.15, this.spot);
            if (mouth) this.word.update(world, dt, mouth, this.ahead.set(Math.sin(h.yaw), 0, Math.cos(h.yaw)), this.cam);
          }
          this.tags.update(this.staged || this.turning || this.posing ? null : (world.first?.tag ?? null), dt, this.cam, world.heroes[0]?.pos ?? null);
          this.thread.staged = this.staged !== null || this.turning;
          this.thread.update(world, h, dt, this.cam, this.pulled);
        }
        told.update(world, h, slow, dt);
        a.body.mesh.visible = a.body.shade.visible = told.hidden < 0.5;
        // There is less of her to see if nobody has ever seen her, and nothing at all to stand in the light.
        const { thin } = told.legend;
        if (thin > 0) (a.body.mesh.material as THREE.Material).userData.worn.value = Math.max(a.thin, thin);
        if (told.shadow.gone) a.body.shade.visible = false;
        const l = this.set.herLight;
        l.position.copy(told.light.pos);
        l.color.copy(told.light.color);
        l.intensity = told.light.power * (world.country?.open || world.first ? 19 : 13);
        // Somebody who is on fire doesn't need a lamp held for her. Everybody else is lit by her, and her face by the odd one out.
        const glows = this.staged !== null && !this.folk[this.staged.witness] && told.light.power > 0.25;
        this.burning = glows ? told.light.power : 0;
        // Off to one side, somebody is holding a lamp for her face to be seen by.
        const posed = this.staged !== null || this.posing;
        this.lamp += ((posed ? 1 : 0) - this.lamp) * (posed ? 1 : 1 - Math.exp(-dt * 3));
        if (this.lamp > 0.01 && !glows) {
          const k = this.lamp / (1 + told.light.power * 3);
          const stand = this.staged?.lamp;
          if (stand) l.position.set(stand.x, stand.y, stand.z);
          else {
            this.spot.subVectors(this.cam.position, l.position).setY(0).normalize();
            l.position.addScaledVector(this.spot, 1.5 * this.lamp).y += 0.55 * k;
          }
          l.color.lerp(KEY, k);
          // With the fire behind her she is a black shape with a burning edge, until somebody says what of.
          const unsaid = this.staged?.cry === 'fire' && h.cry?.id !== 'fire';
          this.lit += ((unsaid ? 0.22 : 1) - this.lit) * (unsaid ? 1 : 1 - Math.exp(-dt * 9));
          l.intensity = Math.max(l.intensity, (stand ? 3.3 : 5.5) * this.lamp * this.lit);
        }
      }
    });
    for (const f of this.folk) {
      const p = world.people.find((q) => q.id === f.id);
      const t = this.folkTrack[f.id];
      const eye = this.cam.position;
      const here = p !== undefined && t !== undefined && p.state !== 'gone' && !(world.country?.open && Math.hypot(t.x - eye.x, t.z - eye.z) > OUT_OF_SIGHT);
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
      this.wear(f.body, f.id, this.cam.position, dt);
    }
    this.friendly = world.first !== null || (world.country?.open ?? false);
    if (this.locals) {
      this.locals.update(world, alpha, slow, this.wind, this.cam.position);
      for (const [id, a] of this.locals.actors) if (a.here) this.wear(a.body, id, this.cam.position, dt);
    }
    this.round(world, dt);
    this.prune(world, dt);
    this.settled = true;
    this.country(world, dt);
    if (this.rumour) {
      this.rumour.staged = this.staged !== null;
      this.rumour.update(world, dt, this.cam);
    }
    const him = this.staged && this.folk[this.staged.witness];
    if (him) {
      // And another for his. It is the lamp from the brazier: nobody will miss it for a second.
      const l = this.set.brazierLight;
      him.body.joint(BONE.head, l.position);
      this.spot.subVectors(this.cam.position, l.position).setY(0).normalize();
      l.position.addScaledVector(this.spot, 1.2);
      this.spot.set(this.spot.z, 0, -this.spot.x);
      const her = this.heroes[0]?.body.pos;
      const side = her ? Math.sign((her.x - l.position.x) * this.spot.x + (her.z - l.position.z) * this.spot.z) : 1;
      l.position.addScaledVector(this.spot, 0.9 * side).y += 0.35;
      l.intensity = 4.2;
    }
    const h = world.heroes[0];
    const stood = this.staged?.lamp;
    if (this.burning > 0 && this.staged && !him) {
      const l = this.set.brazierLight;
      const her = (this.heroes[0] as HeroActor).body;
      if (stood) l.position.set(stood.x, stood.y, stood.z);
      else {
        her.joint(BONE.head, l.position);
        this.spot.subVectors(this.cam.position, l.position).setY(0).normalize();
        l.position.addScaledVector(this.spot, 1.6).y += 0.5;
      }
      l.color.copy(KEY);
      l.intensity = 2.6;
    }
    this.hoop.away = this.staged !== null || this.turning;
    this.due = (h ? this.hoop.update(world, h, this.cam, dt, Math.floor(night.uTime.value * 12)) : false) || this.due;
    this.gold.hoop = this.hoop.shown ? this.hoop.at : null;
    this.fx.rings.hidden = this.staged !== null;
    this.fx.update(world, slow, dt, this.cam.position);
    // A long lens brings a thing nearer.
    const lens = Math.tan((this.cam.fov * Math.PI) / 360) / Math.tan((50 * Math.PI) / 360);
    this.told.forEach((t, i) => t.seen(this.cam.position.distanceTo((this.heroes[i] as HeroActor).body.pos) * lens * this.small));
    this.gold.update(world, slow, dt, this.cam.position);
    this.print.uniforms.uLinen.value = this.fx.linen;
  }

  /** Everybody's turn to talk, and what comes of it. */
  private round(world: World, dt: number): void {
    const { hung } = this;
    const c = world.country?.camp;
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
    const { set, valley, home, cam } = this;
    const f = world.first;
    if (home) {
      const lent = home.update(world, dt, cam.position);
      this.bank.visible = !f;
      if (f && lent) {
        if (valley) valley.group.visible = false;
        set.update(world, dt, cam.position, lent);
        const h = world.heroes[0];
        // The sun goes down behind whatever she happens to be standing on.
        if (h) set.hour(home.day, h.pos.x, h.pos.z, 22, h.pos.y);
        const q = f.quiet;
        if (f.part === 'overboard' && !this.over) {
          this.over = true;
          set.tracks.across();
        } else if (!this.over && q.front > 0.5 && f.part !== 'lost') set.tracks.blank(q.x, q.z, q.front);
        return;
      }
    }
    if (valley) valley.group.visible = true;
    const lent = valley?.update(world, dt, cam.position) ?? null;
    set.update(world, dt, cam.position, lent);
    set.windows.near(valley?.town.visible ?? false);
    set.farBridge.visible = !valley?.bridge.visible;
    const h = world.heroes[0];
    if (!world.country?.open || !h) return;
    // The lamp in the sky goes with her, once she is out of the field.
    const off = Math.hypot(h.pos.x, h.pos.z);
    const k = smooth((off - FIELDS_EDGE) / 9);
    // Somebody has arranged this one: her in the light, and what the light makes of her on the wall.
    if (this.staged && world.phase === 'gate') set.hour(world.country.day, h.pos.x, h.pos.z, 11.5, SQUARE + 5.5);
    else set.hour(world.country.day, h.pos.x * k, h.pos.z * k);
  }

  /** And so do the thorn, the scythes and the house, all of each of them at once or not at all. */
  private prune(world: World, dt: number): void {
    const h = world.heroes[0];
    const { thorn, scythes, house } = this.set;
    if (this.staged || !h) {
      thorn.value = this.staged?.gone.includes('thorn') ? 1 : 0;
      scythes.value = house.value = 0;
      for (const w of this.slight) w.value = 0;
      this.swallowed = 0;
      this.clearFor.fill(AWAY_FOR);
      return;
    }
    const eye = this.cam.position;
    const fade = (i: number, w: { value: number }, clear: number): void => {
      const inTheWay = clear < (w.value > 0.5 ? 0.45 : 0.15);
      this.clearFor[i] = inTheWay || !this.settled ? 0 : (this.clearFor[i] as number) + dt;
      // Gone at once, but it comes back only when it has been out of the way for a while: a house that winks is worse than no house.
      const want = inTheWay || (this.settled && w.value > 0.5 && (this.clearFor[i] as number) < AWAY_FOR) ? 1 : 0;
      w.value = this.settled ? clamp(w.value + Math.sign(want - w.value) * dt * 9, 0, 1) : want;
    };
    SLIGHT.forEach((s, i) => {
      const w = this.slight[i] as { value: number };
      fade(3 + i, w, slightClear(i, eye, h.pos));
      night.uGone.value[i]?.set(s.x, s.z, s.wide, w.value);
    });
    fade(0, thorn, thornClear(eye, h.pos));
    // Once they are all over the ground they are in nobody's way.
    fade(1, scythes, world.solids.some((s) => s.id === 'scythes') ? rackClear(eye, h.pos) : 9);
    const t = this.told[0];
    const big = t?.towering;
    fade(2, house, houseClear(eye, h.pos, big ?? null, t?.landing));
    // And nobody wants to know what is under a giant's coat.
    const skirts = t && big ? Math.hypot(t.giantNow.x - eye.x, t.giantNow.z - eye.z) - big.high * 0.2 : 9;
    this.swallowed = clamp(this.swallowed + (skirts < (this.swallowed > 0.5 ? 0.9 : 0.5) ? 8 : -6) * dt, 0, 1);
    night.uVast.value = 1.05 + 7 * smooth(this.swallowed);
    t?.legend.clear(eye, dt, !this.settled);
  }

  /** How far we have been walked into by a giant. */
  private swallowed = 0;
  /** How long each of them has been out of the way. */
  private readonly clearFor = Array.from({ length: 3 + SLIGHT.length }, () => AWAY_FOR);
  /** How much of each sheaf has been taken away. */
  private readonly slight = SLIGHT.map(() => ({ value: 0 }));

  /** Somebody standing between the camera and her gets holes in them. */
  private wear(body: Body, who: number, from: THREE.Vector3, dt: number): void {
    const at = body.pos;
    const to = night.uSeen.value;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    const t = ((at.x - from.x) * dx + (at.z - from.z) * dz) / len;
    const off = Math.abs((at.x - from.x) * dz - (at.z - from.z) * dx) / len;
    const near = Math.hypot(at.x - from.x, at.z - from.z);
    const w = (body.mesh.material as THREE.Material).userData.worn as { value: number };
    if (this.staged) {
      // Whoever was asked to step out of it has. And anybody who has wandered across the front of it since is not there either.
      const across = near < (w.value > 0.5 ? 1.3 : 1.05) || (t > 0 && t < len - 1.1 && off < (w.value > 0.5 ? 0.62 : 0.45));
      const want = this.staged.out.has(who) || (across && who !== this.staged.witness) ? 1 : 0;
      w.value = this.settled ? clamp(w.value + Math.sign(want - w.value) * dt * 5, 0, 1) : want;
      return;
    }
    // All there or all gone, and quickly: a man half worn away is not a thing anybody should have to look at.
    // Never the ones close enough to her to do any harm. Nobody on the road or in the town is going to.
    const gone = w.value > 0.5;
    const between = this.friendly ? t > 0 && t < len - (gone ? 0.35 : 0.55) && off < (gone ? 0.72 : 0.5) : t > 0 && t < len - (gone ? 1.9 : 2.3) && off < (gone ? 0.9 : 0.62);
    const want = near < (gone ? 1.8 : 1.5) || between ? 1 : 0;
    w.value = this.settled ? clamp(w.value + Math.sign(want - w.value) * dt * 4.5, 0, 1) : want;
  }

  /** Out of the field, and among people who only want to talk. */
  private friendly = false;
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
    night.uMist.value = take?.haze ?? 1;
    this.print.uniforms.uExposure.value = take?.light ?? 1;
    this.gold.staged = take !== null;
    this.settled = false;
  }

  /** Whether everybody who ought to be out of the way already is. */
  private settled = true;

  /** The stitched picture wants taking again. */
  private due = false;

  private readonly spot = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();

  draw(world: World): void {
    this.r.info.reset();
    const h = world.heroes[0];
    const told = this.told[0];
    if (this.due && h && told) {
      this.hoop.take(this.r, world, h, told);
      this.due = false;
    } else if (!this.hung?.draw(this.r)) this.rumour?.draw(this.r);
    // One a frame, before anybody has anything to say.
    const next = this.folk.find((f) => f.body.shade.visible && !this.portraits[f.id]);
    if (next) this.sit(next.id, next.body);
    else if (this.locals)
      for (const [id, a] of this.locals.actors)
        if (a.here && !this.portraits[id]) {
          this.sit(id, a.body);
          break;
        }
    const c = this.cam;
    // Nothing comes between the camera and her: whatever tries has a hole worn in it.
    const chest = this.heroes[0]?.body.joint(BONE.chest, this.spot);
    // Not when it has been set up: then there is nothing in the way, and it would only wear holes in the scenery.
    if (chest) night.uSeen.value.set(chest.x, chest.y, chest.z, this.staged ? 0 : 1);
    const { at } = this.hoop;
    if (this.front > 0) {
      const p = c.getWorldDirection(this.spot).multiplyScalar(this.front).add(c.position);
      night.uPeep.value.set(p.x, p.y, p.z, this.front * 2);
    } else night.uPeep.value.set(at.x, at.y, at.z, this.hoop.reach);
    night.uPixel.value = (2 * Math.tan((c.fov * Math.PI) / 360)) / this.print.target.height;
    for (const f of this.folk) {
      if (!f.body.shade.visible) continue;
      f.body.show(true, f.body.pos.distanceTo(c.position) * this.small, (f.body.mesh.material as THREE.Material).userData.worn.value > 0.98);
    }
    // In a picture that has been arranged, whoever isn't near it isn't in focus either.
    if (this.locals) for (const a of this.locals.actors.values()) if (a.here) a.show(true, a.body.pos.distanceTo(c.position) * this.small * (this.staged ? 1.25 : 1));
    this.set.shade(night.uTime.value, this.still, this.day(world));
    this.set.tracks.flush(this.r, performance.now() / 1000);
    this.r.setRenderTarget(this.print.target);
    this.r.clear();
    this.r.render(this.scene, c);
    this.stats.calls = this.r.info.render.calls;
    this.stats.triangles = this.r.info.render.triangles;
    this.print.print(c);
  }
}
