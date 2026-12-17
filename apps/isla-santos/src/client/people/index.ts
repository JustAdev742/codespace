/**
 * People: the customisable character system on the CC0 MakeHuman base (kit.ts, person.ts,
 * factory.ts). The kit loads the first time something asks for it, so boot does not wait on it.
 *
 * Debug commands:
 *   peopleLineup(count = 8, seed = 1, mode = 'idle' | 'walk' | 'crowd', spacing = 1.1, x?, z?, headingDeg?)
 *     random people in front of the player (or of x, z looking along headingDeg): a row facing
 *     that point (idle), pacing along the row (walk), or a pavement crowd across the view
 *   peopleClear()        remove the lineup
 *   peopleStats()        presets, materials and textures in use
 */
import * as THREE from 'three';
import type { BootOptions } from '../boot';
import { token, type Context } from '../core/context';
import { LocalPlayerToken, WorldQueryToken } from '../core/contracts';
import { registerDebug } from '../core/debug';
import { Phase, type System } from '../core/engine';
import { Animator } from '../gameplay/character/animator';
import { SceneToken } from '../render/renderer';
import { PeopleFactory, type Person } from './factory';
import { loadPeopleKit } from './kit';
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
}

const _axis = new THREE.Vector3();
const _tmp = new THREE.Vector3();

export class PeopleService implements System {
  readonly name = 'people';
  readonly phase = Phase.Animation;
  #factory: Promise<PeopleFactory> | null = null;
  #ready: PeopleFactory | null = null;
  #scene: THREE.Scene | null = null;
  #ground: ((x: number, z: number) => number) | null = null;
  readonly #walkers: Walker[] = [];

  init(ctx: Context): void {
    this.#scene = ctx.get(SceneToken);
    if (ctx.has(WorldQueryToken)) {
      const wq = ctx.get(WorldQueryToken);
      this.#ground = (x, z) => wq.groundHeight(x, z);
    }
  }

  /** The factory, loading the kit on first use. */
  factory(): Promise<PeopleFactory> {
    this.#factory ??= loadPeopleKit().then((kit) => (this.#ready = new PeopleFactory(kit)));
    this.#factory.catch(() => (this.#factory = null));
    return this.#factory;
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

  update(dt: number): void {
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
      const pose = w.anim.update({
        dt, position: w.position, heading: w.heading, velocity: w.velocity, grounded: true, swimming: false,
        crouch: 0, lookYaw: 0, lookPitch: 0, ...(ground ? { ground } : {}),
      });
      w.person.applyPose(pose);
      w.person.root.position.set(w.position.x, w.anim.rootY, w.position.z);
      w.person.root.rotation.y = -w.heading;
    }
  }

  dispose(): void {
    this.clear();
  }
}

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
  registerDebug('peopleStats', () => service.loaded()?.stats() ?? null);
}
