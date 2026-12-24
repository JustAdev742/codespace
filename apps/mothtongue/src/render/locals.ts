// Everybody off the road, all together: who is near enough to be worth the trouble, and where between two
// sixtieths of a second they have got to. They come in one at a time, as they are finished.

import * as THREE from 'three';
import { HELD, type Held } from '../sculpt/held.ts';
import type { Made, Puppet } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { SOUL_KEYS, type SoulKey } from '../sim/souls.ts';
import type { World } from '../sim/types.ts';
import { lerp, wrap } from '../sim/vec.ts';
import { paint } from './paint.ts';
import { SoulActor } from './souls.ts';

/** Further off than this nobody can see what anybody is doing. */
const FAR = 52;

interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export class Locals {
  readonly group = new THREE.Group();
  readonly actors = new Map<number, SoulActor>();
  private readonly held: Partial<Record<Held, THREE.BufferGeometry>> = {};
  private readonly hard = paint({ key: 'still', loose: true });
  private readonly now = new Map<number, Spot>();
  private readonly was = new Map<number, Spot>();
  private readonly layer: number;
  private readonly shade: number;
  /** Told when anybody puts a foot down. */
  onPlant: ((x: number, y: number, z: number, yaw: number, side: number, child: boolean) => void) | null = null;

  constructor(things: Record<ThingName, Made>, layer: number, shade: number) {
    this.layer = layer;
    this.shade = shade;
    for (const k of HELD) this.held[k] = geometryOf(things[k as ThingName].skin);
  }

  /** Whether they are all here. */
  get full(): boolean {
    return this.actors.size === SOUL_KEYS.length;
  }

  add(key: SoulKey, made: Puppet): SoulActor {
    const id = 100 + SOUL_KEYS.indexOf(key);
    const a = new SoulActor(made, paint({ key: 'puppet', figure: 0.75 }), this.hard, key, this.held, this.shade);
    for (const m of a.body.parts) {
      if (m !== a.body.shade) m.layers.set(this.layer);
      m.visible = false;
    }
    a.thing.layers.set(this.layer);
    const child = made.frame.shoulder < 0.9;
    a.body.onPlant = (x, y, z, yaw, side) => this.onPlant?.(x, y, z, yaw, side, child);
    this.group.add(...a.body.parts, a.thing);
    this.actors.set(id, a);
    return a;
  }

  /** Another of them out of the same clay, for somebody to draw. */
  double(key: SoulKey): SoulActor {
    const a = this.actors.get(100 + SOUL_KEYS.indexOf(key)) as SoulActor;
    return new SoulActor(a.body.made, a.body.mesh.material as THREE.Material, this.hard, key, this.held, this.shade, a);
  }

  begin(): void {
    this.now.clear();
    this.was.clear();
    for (const a of this.actors.values()) a.body.reset();
  }

  /** Called after every step of the simulation. */
  stepped(world: World): void {
    const c = world.country;
    if (!c) return;
    for (const s of c.souls) {
      let n = this.now.get(s.id);
      let w = this.was.get(s.id);
      if (!n || !w) {
        n = { x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.yaw };
        w = { ...n };
        this.now.set(s.id, n);
        this.was.set(s.id, w);
        continue;
      }
      Object.assign(w, n);
      Object.assign(n, { x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.yaw });
      // Anybody who has gone further than a person can has been moved.
      if (Math.hypot(n.x - w.x, n.z - w.z) > 1) Object.assign(w, n);
    }
  }

  /** `dt` is how long that was for them. */
  update(world: World, alpha: number, dt: number, wind: THREE.Vector3, eye: THREE.Vector3): void {
    const c = world.country;
    for (const [id, a] of this.actors) {
      const s = c?.souls.find((q) => q.id === id);
      const n = this.now.get(id);
      const w = this.was.get(id);
      if (!c || !c.open || !s || !n || !w || s.act === 'gone' || Math.hypot(n.x - eye.x, n.z - eye.z) > FAR) {
        a.show(false, 99);
        continue;
      }
      const at = { x: lerp(w.x, n.x, alpha), y: lerp(w.y, n.y, alpha), z: lerp(w.z, n.z, alpha) };
      a.update(world, s, at, w.yaw + wrap(n.yaw - w.yaw) * alpha, dt, wind);
      a.here = true;
    }
  }
}
