// Everybody off the road, all together: who is near enough to be worth the trouble, and where between two
// sixtieths of a second they have got to. They come in one at a time, as they are finished.

import * as THREE from 'three';
import { HELD, type Held } from '../sculpt/held.ts';
import type { Made, Puppet } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { idOf, isStray, SOUL_KEYS, type AnyKey, type Soul } from '../sim/souls.ts';
import type { World } from '../sim/types.ts';
import { lerp, wrap } from '../sim/vec.ts';
import { since } from './hill.ts';
import { blankAt } from './upland.ts';
import type { Body } from './body.ts';
import { BROUGHT, paint } from './paint.ts';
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
  private readonly hard = paint({ key: 'still', loose: true, uniforms: { uBrought: BROUGHT } });
  private readonly now = new Map<number, Spot>();
  private readonly was = new Map<number, Spot>();
  private readonly layer: number;
  private readonly shade: number;
  /** Somebody who is there, but can't be seen for what people say about them. */
  lost: number | null = null;
  /** Told when anybody puts a foot down. */
  onPlant: ((x: number, y: number, z: number, yaw: number, side: number, child: boolean) => void) | null = null;

  constructor(things: Record<ThingName, Made>, layer: number, shade: number) {
    this.layer = layer;
    this.shade = shade;
    for (const k of HELD) this.held[k] = geometryOf(things[k as ThingName].skin);
  }

  /** Whether everybody down the road is here. */
  get full(): boolean {
    return SOUL_KEYS.every((k) => this.actors.has(idOf(k)));
  }

  /** Whoever there is, wherever this is. */
  private static souls(world: World): readonly Soul[] {
    return world.first?.souls ?? world.country?.souls ?? [];
  }

  add(key: AnyKey, made: Puppet): SoulActor {
    const id = idOf(key);
    const before = this.actors.get(id);
    if (before) return before;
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

  /** Whether that is anybody there is. */
  knows(key: AnyKey): boolean {
    return this.actors.has(idOf(key));
  }

  /** Somebody who doesn't live anywhere, for somebody to draw: they sit how a child does. */
  guest(made: Puppet, like: Body): SoulActor {
    const a = new SoulActor(made, like.mesh.material as THREE.Material, this.hard, 'comfit', this.held, this.shade, { body: like });
    a.body.sling = like.sling;
    return a;
  }

  /** Another of them out of the same clay, for somebody to draw. */
  double(key: AnyKey): SoulActor {
    const a = this.actors.get(idOf(key)) as SoulActor;
    return new SoulActor(a.body.made, a.body.mesh.material as THREE.Material, this.hard, key, this.held, this.shade, a);
  }

  begin(): void {
    this.now.clear();
    this.was.clear();
    for (const a of this.actors.values()) a.body.reset();
  }

  /** Called after every step of the simulation. */
  stepped(world: World): void {
    for (const s of Locals.souls(world)) {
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
  update(world: World, alpha: number, dt: number, wind: THREE.Vector3, eyes: readonly THREE.Vector3[]): void {
    const c = world.country;
    const f = world.first;
    // In a field with a wall round it, there is only ever whoever has come over the wall.
    const souls = f || c?.open || world.upland || world.cost ? Locals.souls(world) : c?.camp ? c.souls.filter((s) => isStray(s.key)) : [];
    for (const [id, a] of this.actors) {
      const s = souls.find((q) => q.id === id);
      const n = this.now.get(id);
      const w = this.was.get(id);
      if (!s || !n || !w || id === this.lost || s.act === 'gone' || eyes.every((eye) => Math.hypot(n.x - eye.x, n.z - eye.z) > (f ? 90 : FAR)) || (f && !world.cost && since(f, n.x, n.z) > 2.3) || (world.upland && blankAt(world.upland.hem.edge, n.x, n.z) > 2.6)) {
        a.show(false, 99);
        continue;
      }
      const at = { x: lerp(w.x, n.x, alpha), y: lerp(w.y, n.y, alpha), z: lerp(w.z, n.z, alpha) };
      a.update(world, s, at, w.yaw + wrap(n.yaw - w.yaw) * alpha, dt, wind);
      a.here = true;
    }
  }
}
