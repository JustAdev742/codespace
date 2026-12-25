// Somebody to stand in for her while other people are telling it. She isn't there: nobody who tells it has ever
// met her. This is whoever they think they are talking about, in the coat, wearing whatever it has got to by now,
// and drawn in silk like anything else that is only said. She is dressed by the same hands that dress the real
// one, so whatever is in the picture is what will come in at the gate.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { bonfire, makeHero } from '../sim/bonfire.ts';
import type { Country } from '../sim/country.ts';
import { extent, scaleOf } from '../sim/sayings.ts';
import { MISTAKEN } from '../sim/legend.ts';
import { partOf, type Detail, type Saying, type ThingId } from '../sim/tale.ts';
import type { CryId, Hero, PartId, World } from '../sim/types.ts';
import { OUT } from '../sim/valley.ts';
import { yawTo } from '../sim/vec.ts';
import { HeroActor } from './act.ts';
import { NOBODY, Press, dyeOf, plain, putFace, silk, type Dyed, type Fronts, type Sheet } from './draft.ts';
import type { Embroidery } from './stitch.ts';
import { SHADE_LAYER } from './set.ts';
import { Told } from './told.ts';

const V = THREE.Vector3;

/** How much of a thing is between her and the mouth it is coming out of, or going back into. */
const LENGTH = 0.42;
/** How fast it goes on or comes off, in wholes a second. */
const SEWS = 0.95;

interface Piece {
  /** Which part of her it goes on. */
  part: PartId;
  e: Embroidery;
  f: Fronts;
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** The road her boots stitch behind her isn't a thing by itself: it is there or it isn't. */
  loose: boolean;
}

export class Likeness {
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(20, 1, 0.4, 120);
  readonly actor: HeroActor;
  readonly told: Told;
  readonly h: Hero;
  readonly world: World;
  /** Where the end of the thread is, and whether anybody has hold of it. */
  readonly mouth: THREE.IUniform<THREE.Vector4> = { value: new THREE.Vector4(0, 0, 0, 0) };
  readonly pixel = { value: 0.002 };
  private readonly pieces = new Map<Embroidery, Piece>();
  private readonly wind = new V(0.25, 0, 0.1);
  private snap = true;
  private readonly she: THREE.SkinnedMesh;
  /** How much of the world goes in the picture, from bottom to top, where she is. */
  tall = 2.4;
  /** How fast a thing goes on or comes off, in wholes a second. */
  sews = SEWS;

  constructor(made: Puppet, actor: HeroActor, told: Told, who: Dyed = 'hers') {
    const h = makeHero(0, 0, 0, 0);
    const world = bonfire(1);
    Object.assign(world, { people: [], solids: [], props: [], heroes: [h], ground: () => 0, radius: 1e6, phase: 'road' });
    // As much of a country as anybody needs to stand in to be talked about.
    world.country = { open: false, day: 0, souls: [], life: [{ hero: 0, tales: [], known: [{ town: '', name: null, said: [], gaps: [] }] }], town: { becoming: null, door: { at: 'open', how: null } } } as unknown as Country;
    h.pos.y = 0;
    this.h = h;
    this.world = world;
    const mat = actor.body.mesh.material as THREE.Material;
    this.actor = new HeroActor(made, mat, SHADE_LAYER, actor);
    this.told = new Told(made, this.actor.body, SHADE_LAYER, told);
    this.told.staged = true;
    this.she = plain(this.actor.body, 1);
    (this.she.material as THREE.ShaderMaterial).uniforms.uDyed!.value = dyeOf(who, true);
    this.scene.add(this.she);
    this.cam.layers.set(0);
  }

  /** What they say she has. */
  wear(details: readonly Detail[], gaps: readonly PartId[]): void {
    this.h.said = details as unknown as Saying[];
    const known = this.world.country?.life[0]?.known[0];
    if (known) known.gaps = gaps;
    // Something has to have been said, or nothing can have been forgotten.
    if (this.h.said.length === 0 && gaps.length > 0) this.h.said = [{ thing: 'none', part: 'none' } as unknown as Saying];
  }

  /** The next picture of her has nothing to do with the last one. */
  cut(): void {
    this.snap = true;
    this.told.begin();
    this.actor.body.reset();
  }

  /** Only what they are talking about is in colour, and she is gone round with a line and left. If they aren't talking about any of it in particular, it is all in colour. */
  only: PartId | null = null;

  private piece(e: Embroidery, part: PartId, loose = false): Piece {
    const had = this.pieces.get(e);
    if (had) return had;
    const f: Fronts = { sewn: { value: -LENGTH }, gild: { value: -LENGTH }, sour: { value: -LENGTH } };
    const mesh = silk(e, 2, this.pixel, { fronts: f, mouth: loose ? NOBODY : this.mouth });
    this.scene.add(mesh);
    const p: Piece = { part, e, f, mesh, loose };
    this.pieces.set(e, p);
    return p;
  }

  /** All of it that is made has something to be drawn with. */
  sewn(): void {
    for (const [id, list] of Object.entries(this.told.forms) as [CryId, readonly Embroidery[]][]) list.slice(0, id === 'giant' ? 1 : list.length).forEach((e) => this.piece(e, partOf(MISTAKEN[id])));
    for (const [id, m] of this.told.legend.made) this.piece(m.e, id === 'seam' ? 'feet' : id.startsWith('no ') ? (id.slice(3) as PartId) : partOf(id as ThingId), id === 'seam');
  }

  /** A moment goes by. `yaw` is which way she is facing, and `vel` how fast she is going, whichever way that is. */
  update(dt: number, yaw = this.h.yaw, vel: { x: number; z: number } = { x: 0, z: 0 }): void {
    const { h, world, told, actor } = this;
    // A picture she has only just been put into has been going on for some time.
    const n = this.snap ? 40 : 1;
    const step = this.snap ? 0.05 : dt;
    for (let i = 0; i < n; i++) {
      h.yaw = h.view = h.aim = yaw;
      h.vel.x = vel.x;
      h.vel.z = vel.z;
      if (!this.snap) {
        h.pos.x += vel.x * step;
        h.pos.z += vel.z * step;
      }
      world.t += step;
      actor.update(world, h, h.pos, yaw, step, this.wind);
      told.view = told.from = yawTo(this.cam.position, h.pos);
      told.back = Math.hypot(this.cam.position.x - h.pos.x, this.cam.position.z - h.pos.z);
      told.lens = this.cam.position;
      told.update(world, h, step, step);
    }
    this.sewn();
    for (const p of this.pieces.values()) {
      if (p.loose) p.f.sewn.value = p.e.cover > 0 ? 1 : -1;
      else
        for (const [f, to] of this.goals(p)) {
          if (this.snap) f.value = to;
          else f.value = to > f.value ? Math.min(to, f.value + this.sews * dt) : Math.max(to, f.value - this.sews * dt);
        }
      p.mesh.visible = p.f.sewn.value > -LENGTH && p.e.group.visible;
      (p.mesh.material.uniforms.uLent as THREE.IUniform).value = p.e.lent.value.w;
      (p.mesh.material.uniforms.uHush as THREE.IUniform).value = this.only !== null && p.part !== this.only ? 1 : 0;
    }
    const she = (this.she.material as THREE.ShaderMaterial).uniforms;
    she.uSilk!.value = told.legend.thin > 0.3 ? 11 : -1;
    // Whatever they are talking about, it is her that it is about.
    she.uHush!.value = 0;
    this.snap = false;
  }

  /** Where each of the three ways a thing can be part done would like to get to. */
  private goals(p: Piece): readonly (readonly [{ value: number }, number])[] {
    const { to } = p.e;
    const mood = p.e.mood.value;
    return [
      [p.f.sewn, to > 0 ? to : -LENGTH],
      [p.f.gild, to > 0 && mood >= 0.5 ? to : -LENGTH],
      // Taking it off again isn't a change of heart.
      [p.f.sour, mood <= -0.5 ? 1.01 : to > 0 ? -LENGTH : p.f.sour.value],
    ];
  }

  /** Nothing is on its way on or off. */
  get still(): boolean {
    for (const p of this.pieces.values()) if (!p.loose && this.goals(p).some(([f, to]) => Math.abs(to - f.value) > 1e-3)) return false;
    return true;
  }

  /**
   * From in front of her, where the light is, or so far round from that. As much of her as there is, in the round.
   * `wide` is how many times as wide as it is high the picture is, `at` where she comes in it: −1 is the left of it, and 1 the right; and `ground` how far up it she stands.
   */
  look(tall = roomFor(this.h.said), turn = 0, wide = 1, at = 0, ground = GROUND): void {
    const { cam, h } = this;
    this.tall = tall;
    const a = Math.atan2(OUT.x, OUT.z) + turn;
    const far = FROM + tall * 1.2;
    cam.position.set(h.pos.x + Math.sin(a) * far, 1.35, h.pos.z + Math.cos(a) * far);
    cam.aspect = wide;
    cam.fov = (2 * Math.atan(tall / 2 / far) * 180) / Math.PI;
    // Level, or anybody at the edge of it leans; it is the paper that is moved up.
    cam.lookAt(h.pos.x, 1.35, h.pos.z);
    cam.updateProjectionMatrix();
    cam.projectionMatrix.elements[8] = -at;
    cam.projectionMatrix.elements[9] = (tall / 2 - ground * tall - 1.35) / (tall / 2);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
  }

  /** Which way she should face to be looking at whoever is looking. */
  get facing(): number {
    return yawTo(this.h.pos, this.cam.position);
  }

  /** The middle of her chest. */
  heart(out: THREE.Vector3): THREE.Vector3 {
    return this.actor.body.joint(BONE.chest, out);
  }

  /** Puts her eyes and her mouth in, for whoever sews them. `wide` is how many times as wide as it is high the picture is. */
  face(m: THREE.ShaderMaterial, wide = 1, high = 1): void {
    putFace(m, 0, this.told.legend.thin > 0.3 ? null : this.actor.body, this.cam, wide, high);
  }

  /** Where the great big one's eyes come in it, from −1 to 1, if there is one. */
  bigEyes(): readonly [THREE.Vector3, THREE.Vector3] | null {
    const e = this.told.giantEyes();
    return e && [e[0].project(this.cam), e[1].project(this.cam)];
  }

  draw(r: THREE.WebGLRenderer, press: Press, to: Sheet): void {
    for (const p of this.pieces.values()) if (p.mesh.visible) p.e.skeleton.update();
    this.pixel.value = (2 * Math.tan((this.cam.fov * Math.PI) / 360)) / press.rough.height;
    press.pull(r, this.scene, this.cam, to);
  }
}

/** How far off whoever is looking stands, for a picture of no height at all. */
const FROM = 9;
/** How far up a picture the ground is. */
export const GROUND = 0.1;

/** How high up each of them really goes when she is walking about in it, which somebody has been round with a stick and measured: so much, and so much more for its size. */
const TOP: Partial<Record<ThingId, readonly [number, number]>> = {
  goat: [1.68, 0.6], bull: [1.7, 0.5], king: [1.7, 0.5], arms: [1.36, 1.4], fire: [1.4, 1.62], wings: [1.3, 2.25], church: [1.15, 2.04], giant: [0.05, 3.96], crows: [4.9, 0],
  turnip: [1.62, 0.62], honest: [1.62, 0.5], twin: [1.78, 0.1], rain: [2.0, 0.66], tail: [1.5, 0.35], wolf: [0.6, 1.2],
};

/** How high a picture has to be to have all of her in, if there is no end to how wide it is. */
export function heightFor(said: readonly { thing: ThingId; size: Saying['size'] }[], least = 2.6): number {
  return said.reduce((tall, s) => {
    const top = TOP[s.thing];
    return top ? Math.max(tall, (top[0] + top[1] * scaleOf(s.size)) / 0.875) : tall;
  }, least);
}

/** How high a round picture of her has to be to have all of it in. */
export function roomFor(said: readonly { thing: ThingId; size: Saying['size'] }[]): number {
  let tall = 2.25;
  for (const s of said) {
    if (s.thing === 'giant') {
      // It is further off than she is, and it is still the biggest thing in it.
      const size = 2.4 * scaleOf(s.size);
      const back = 1 + size * 0.36 + 0.6;
      tall = Math.max(tall, (1.35 + ((size * 1.86 - 1.35) * FROM) / (FROM + back)) / 0.86);
      continue;
    }
    const at = extent(s);
    if (!at) continue;
    const [wide, high] = at;
    // Nothing square fits in a hoop: it is the corners that have to go in.
    let t = high / 0.88;
    for (let i = 0; i < 12; i++) if (Math.hypot(wide, high - t * (0.5 - GROUND)) > t * 0.475) t *= 1.05;
    tall = Math.max(tall, t);
  }
  return tall;
}
