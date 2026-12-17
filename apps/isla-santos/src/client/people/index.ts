/**
 * People: the customisable character system on the CC0 MakeHuman base (kit.ts, person.ts,
 * factory.ts). The kit loads the first time something asks for it, so boot does not wait on it.
 *
 * Debug commands:
 *   peopleLineup(count = 8, seed = 1, mode = 'idle' | 'walk' | 'crowd', spacing = 1.1, x?, z?, headingDeg?)
 *     random people in front of the player (or of x, z looking along headingDeg): a row facing
 *     that point (idle), pacing along the row (walk), or a pavement crowd across the view
 *   peopleClear()        remove the lineup
 *   peopleStats()        presets, materials and textures in use, and what the live people draw
 *   peopleDetail(budget?, level?)
 *     pixels of error allowed for distance versions (default 1); a level 0-3 pins every
 *     person's meshes to it, -1 lets distance choose again
 *   peopleParts(prefix, visible)
 *     show or hide every live person's meshes whose names start with prefix ('body',
 *     'top', 'hair', ...), to see what one piece looks like on its own
 *
 * Distance: every frame the service tells each live person how many metres a pixel spans
 * where they stand (Person.setDetail), which picks their meshes' levels. Whoever moves people
 * can read person.pixelSize to animate distant ones less often, as the lineup does.
 */
import * as THREE from 'three';
import type { BootOptions } from '../boot';
import { token, type Context } from '../core/context';
import { LocalPlayerToken, WorldQueryToken } from '../core/contracts';
import { registerDebug } from '../core/debug';
import { Phase, type System } from '../core/engine';
import { Animator } from '../gameplay/character/animator';
import { CameraToken, RendererToken, SceneToken } from '../render/renderer';
import { CLOTH_PUSH, PeopleFactory, type Person } from './factory';
import { loadPeopleKit, type Sex } from './kit';
import { looksOf, randomPerson, rng, type PersonSpec } from './person';

export { PeopleFactory, Person } from './factory';
export { clothingKey, looksOf, randomPerson, type PersonSpec } from './person';

interface Walker {
  person: Person;
  anim: Animator;
  position: THREE.Vector3;
  heading: number;
  velocity: THREE.Vector3;
  /** Pacing: centre, axis heading and half-length; null stands still. */
  pace: { centre: THREE.Vector3; axis: number; half: number; speed: number; dir: 1 | -1 } | null;
  /** Frames since the pose was last updated, and the time they add up to. */
  skipped: number;
  waited: number;
}

/**
 * How often a person's pose is worked out, by the metres a pixel spans at them: every frame
 * up close, every second frame across the street, every third for the far crowd.
 */
export function poseStride(pixel: number): number {
  return pixel > 0.05 ? 3 : pixel > 0.02 ? 2 : 1;
}

const _axis = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _at = new THREE.Vector3();
const _size = new THREE.Vector2();

export class PeopleService implements System {
  readonly name = 'people';
  readonly phase = Phase.Animation;
  #factory: Promise<PeopleFactory> | null = null;
  #ready: PeopleFactory | null = null;
  #scene: THREE.Scene | null = null;
  #ground: ((x: number, z: number) => number) | null = null;
  #camera: THREE.PerspectiveCamera | null = null;
  #renderer: THREE.WebGLRenderer | null = null;
  readonly #walkers: Walker[] = [];
  /** Pixels of error the distance versions may show. */
  budget = 1;
  /** Pin every mesh to one level (debug), or null to choose by distance. */
  force: number | null = null;

  init(ctx: Context): void {
    this.#scene = ctx.get(SceneToken);
    if (ctx.has(CameraToken)) this.#camera = ctx.get(CameraToken);
    if (ctx.has(RendererToken)) this.#renderer = ctx.get(RendererToken);
    if (ctx.has(WorldQueryToken)) {
      const wq = ctx.get(WorldQueryToken);
      this.#ground = (x, z) => wq.groundHeight(x, z);
    }
  }

  /**
   * The factory, once the kit's meshes for `sexes` (both by default) have loaded: a story
   * character asks for theirs alone, so a phone that meets only one carries one sex's meshes.
   */
  factory(sexes: readonly Sex[] = ['m', 'f']): Promise<PeopleFactory> {
    if (!this.#factory) {
      const f = loadPeopleKit(undefined, []).then((kit) => (this.#ready = new PeopleFactory(kit)));
      f.catch(() => {
        if (this.#factory === f) this.#factory = null;
      });
      this.#factory = f;
    }
    return this.#factory.then(async (f) => {
      for (const s of sexes) if (f.kit.json.sexes[s]) await f.kit.load(s);
      return f;
    });
  }

  /** The factory if the kit has loaded. */
  loaded(): PeopleFactory | null {
    return this.#ready;
  }

  /**
   * People in front of a point (`around`, looking along its heading): `idle` stand in a row
   * facing it, `walk` pace along the row, `crowd` are spread over a strip of pavement across
   * the view, most walking one way or the other and a few standing about.
   */
  async lineup(around: { x: number; y: number; z: number; heading: number }, count: number, seed: number, mode: 'idle' | 'walk' | 'crowd', spacing: number): Promise<PersonSpec[]> {
    const f = await this.factory();
    this.clear();
    const fwd = new THREE.Vector3(Math.sin(around.heading), 0, -Math.cos(around.heading));
    const right = new THREE.Vector3(Math.cos(around.heading), 0, Math.sin(around.heading));
    const centre = new THREE.Vector3(around.x, around.y, around.z).addScaledVector(fwd, mode === 'crowd' ? 7 : 4);
    const r = rng(seed * 31 + 7);
    const specs: PersonSpec[] = [];
    const inView = new Set<string>();
    for (let i = 0; i < count; i++) {
      const spec = randomPerson(f.kit.json, seed * 7919 + i * 104729, { avoid: inView });
      for (const look of looksOf(f.kit.json, spec)) inView.add(look);
      specs.push(spec);
      const person = f.create(spec);
      const along = mode === 'crowd' ? (r() - 0.5) * count * spacing : (i - (count - 1) / 2) * spacing;
      const depth = mode === 'crowd' ? (r() - 0.5) * 3.4 : 0;
      const position = centre.clone().addScaledVector(right, along).addScaledVector(fwd, depth);
      position.y = this.#ground?.(position.x, position.z) ?? around.y;
      const standing = mode === 'idle' || (mode === 'crowd' && r() < 0.25);
      const dir: 1 | -1 = r() < 0.5 ? 1 : -1;
      const heading = mode === 'crowd' ? (standing ? around.heading + Math.PI + (r() - 0.5) * 2.4 : around.heading + (dir * Math.PI) / 2) : around.heading + Math.PI;
      const anim = new Animator(person.rig);
      anim.reset(position, heading, this.#groundFn());
      this.#scene?.add(person.root);
      this.#walkers.push({
        person, anim, position, heading, velocity: new THREE.Vector3(),
        pace: standing ? null : {
          centre: position.clone(), axis: around.heading + Math.PI / 2,
          half: mode === 'crowd' ? 3 + r() * 3 : 1.6, speed: 1.05 + r() * 0.5, dir,
        },
        // The first frame always poses them (until then they stand in the kit's bind pose).
        skipped: Infinity, waited: 0,
      });
    }
    return specs;
  }

  clear(): void {
    for (const w of this.#walkers) w.person.dispose();
    this.#walkers.length = 0;
  }

  #groundFn(): ((x: number, z: number, yHint: number) => number | null) | undefined {
    const g = this.#ground;
    return g ? (x, z) => g(x, z) : undefined;
  }

  /** Tell every live person the size of a pixel where they stand (picks their meshes' levels). */
  #detail(): void {
    const f = this.#ready, cam = this.#camera;
    if (!f || f.live.size === 0 || !cam) return;
    const height = this.#renderer ? this.#renderer.getDrawingBufferSize(_size).y : 1080;
    const perMetre = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / (Math.max(1, height) * cam.zoom);
    _eye.setFromMatrixPosition(cam.matrixWorld);
    let push = 0;
    for (const person of f.live) {
      _at.setFromMatrixPosition(person.root.matrixWorld);
      const distance = Math.max(0.3, _at.distanceTo(_eye));
      person.setDetail(distance * perMetre, this.budget, this.force);
      push = Math.max(push, (CLOTH_PUSH_MARGIN * person.coverGap) / distance);
    }
    CLOTH_PUSH.ratio.value = push;
  }

  update(dt: number): void {
    this.#detail();
    if (this.#walkers.length === 0) return;
    const ground = this.#groundFn();
    for (const w of this.#walkers) {
      if (w.pace) {
        const p = w.pace;
        _axis.set(Math.sin(p.axis), 0, -Math.cos(p.axis));
        const along = _tmp.copy(w.position).sub(p.centre).dot(_axis);
        if (along * p.dir > p.half) p.dir = p.dir > 0 ? -1 : 1;
        w.heading = p.dir > 0 ? p.axis : p.axis + Math.PI;
        w.velocity.copy(_axis).multiplyScalar(p.dir * p.speed);
        w.position.addScaledVector(w.velocity, dt);
        w.position.y = this.#ground?.(w.position.x, w.position.z) ?? w.position.y;
      } else w.velocity.set(0, 0, 0);
      w.waited += dt;
      if (++w.skipped >= poseStride(w.person.pixelSize)) {
        const pose = w.anim.update({
          dt: w.waited, position: w.position, heading: w.heading, velocity: w.velocity, grounded: true, swimming: false,
          crouch: 0, lookYaw: 0, lookPitch: 0, ...(ground ? { ground } : {}),
        });
        w.person.applyPose(pose);
        w.skipped = 0;
        w.waited = 0;
      }
      w.person.root.position.set(w.position.x, w.anim.rootY, w.position.z);
      w.person.root.rotation.y = -w.heading;
    }
  }

  dispose(): void {
    this.clear();
  }
}

/** How many times the gap between a person's body and clothes their skin is pushed back by. */
const CLOTH_PUSH_MARGIN = 1.5;

export const PeopleToken = token<PeopleService>('people');

export function registerPeople(boot: BootOptions): void {
  const { engine } = boot;
  const service = engine.ctx.provide(PeopleToken, engine.add(new PeopleService()));
  registerDebug('peopleLineup', async (count = 8, seed = 1, mode: 'idle' | 'walk' | 'crowd' = 'idle', spacing = 1.1, x?: number, z?: number, headingDeg = 0) => {
    const ctx = engine.ctx;
    const p = ctx.has(LocalPlayerToken) ? ctx.get(LocalPlayerToken).snapshot() : null;
    const ground = ctx.has(WorldQueryToken) ? ctx.get(WorldQueryToken) : null;
    const around = x !== undefined && z !== undefined
      ? { x, y: ground?.groundHeight(x, z) ?? 0, z, heading: (headingDeg * Math.PI) / 180 }
      : p ? { x: p.position.x, y: p.position.y, z: p.position.z, heading: p.heading } : { x: 0, y: 0, z: 0, heading: 0 };
    const t0 = performance.now();
    const specs = await service.lineup(around, count, seed, mode, spacing);
    return { ms: Math.round(performance.now() - t0), people: specs.map((s) => `${s.sex} ${s.age}y ${s.skin} ${s.wear.map((w) => w.id).join(' ')}`), stats: service.loaded()?.stats() };
  });
  registerDebug('peopleClear', () => service.clear());
  registerDebug('peopleStats', () => {
    const f = service.loaded();
    return f ? { ...f.stats(), draw: f.drawStats() } : null;
  });
  registerDebug('peopleParts', (prefix: string, visible: boolean) => {
    let n = 0;
    for (const person of service.loaded()?.live ?? []) for (const part of person.parts) if (part.mesh.name.startsWith(prefix)) { part.mesh.visible = visible; n++; }
    return n;
  });
  registerDebug('peopleDetail', (budget?: number, level?: number) => {
    if (budget !== undefined && budget !== null) service.budget = budget;
    if (level !== undefined && level !== null) service.force = level < 0 ? null : level;
    return { budget: service.budget, force: service.force, draw: service.loaded()?.drawStats() ?? null };
  });
}
