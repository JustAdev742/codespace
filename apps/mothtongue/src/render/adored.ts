// What everybody has made of somebody else. It is done with the same needle and the same thread as anything that has ever
// been said about her; only there has never been anybody who could take it off, and it has all been meant kindly.
//
// There isn't room for it in there. What would be standing behind her out of doors has had to go flat on the wall.

import * as THREE from 'three';
import type { Puppet } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import { makeHero } from '../sim/bonfire.ts';
import { FOUR, MADE_OF, PILGRIMS, type Company } from '../sim/chair.ts';
import { BOARDS, CASEMENT, ROOM } from '../sim/city.ts';
import { idOf } from '../sim/souls.ts';
import type { ThingId } from '../sim/tale.ts';
import type { Hero, World } from '../sim/types.ts';
import { SQUARE, inTown, townYaw } from '../sim/valley.ts';
import { yawTo } from '../sim/vec.ts';
import { allOver, type AllOver } from './allover.ts';
import type { Floss } from './floss.ts';
import { mixTint } from './palette.ts';
import { Rig } from './rig.ts';
import type { SoulActor } from './souls.ts';
import { Embroidery, type Pattern } from './stitch.ts';
import { Told } from './told.ts';

/** Nobody has this number. */
const NOBODY = 7;
/** How many times her own size they have her, and how far off the plaster it stands. */
const WALL = { u: 15.0, v: ROOM.v0 + 0.13, size: 2.24, flat: 0.16 } as const;

type Own = Parameters<Told['legend']['ready']>[0];

/** A shadow, by somebody who was told that she was as big as a house and had only got the blue. Only the front of it: the rest is wall. */
const SHADOW: AllOver = {
  ramp: [mixTint('indigoDeep', 'crow', 0.4, 0.5), mixTint('indigoDeep', 'indigo', 0.5, 0.95), mixTint('indigo', 'indigoPale', 0.6, 1.0), mixTint('indigoPale', 'linen', 0.45, 1.0), mixTint('linen', 'indigoPale', 0.12, 1.0)],
  // Her hair and her face, which there isn't any getting wrong; and then whatever she had on, a good deal darker than it was.
  own: (l, head) => (head ? 0.52 + 0.75 * l : 0.06 + 0.95 * l),
  under: [0.42, 0.42, 0.46], row: 0.034, gap: 0.0094, glow: [0.05, 0.15], round: false,
  // They have never seen it with the eyes open; she had always just nodded off.
  face: 'asleep', ink: mixTint('indigoDeep', 'crow', 0.4, 0.42), red: mixTint('madder', 'indigo', 0.35, 0.8),
};

export class Adored {
  readonly group = new THREE.Group();
  readonly told: Told;
  readonly actor: SoulActor;
  private readonly wall: Embroidery;
  private readonly rig: Rig;
  /** Only something to hang it on. */
  private readonly as: Hero = makeHero(NOBODY, 0, 0, 0);
  private on: Company | null = null;
  private readonly floss: Floss;
  private readonly middle = new THREE.Vector3();

  /** Everything they have ever sung about her, sewn while somebody waits. */
  static async sew(made: Puppet, actor: SoulActor, like: Told, floss: Floss, layer: number, breath: () => Promise<void>): Promise<Adored> {
    const work = allOver(made.far ?? made.skin, made.rest.joint, SHADOW);
    let done = work.next();
    while (!done.done) {
      await breath();
      done = work.next();
    }
    await breath();
    const it = new Adored(made, actor, like, floss, layer, done.value);
    for (const f of FOUR) {
      await breath();
      const [thing] = MADE_OF[f];
      if (thing !== 'giant') it.told.legend.ready(thing as Own);
    }
    return it;
  }

  constructor(made: Puppet, actor: SoulActor, like: Told, floss: Floss, layer: number, shadow: Pattern) {
    this.actor = actor;
    this.floss = floss;
    this.told = new Told(made, actor.body, layer, like, true, true);
    this.rig = new Rig(made.rest.joint);
    this.wall = new Embroidery(shadow, this.rig.skeleton, layer, { shadow: false, vast: true });
    this.wall.sheen.value = 0.55;
    this.group.add(this.told.group, this.wall.group);
    this.group.visible = false;
  }

  get here(): boolean {
    return this.on !== null;
  }

  away(): void {
    if (!this.on) return;
    this.on = null;
    this.told.begin();
    this.wall.clear();
    this.group.visible = false;
  }

  /** It has all been on her for years, so nobody sees it go on. */
  private begin(world: World, m: Company): void {
    this.on = m;
    this.told.begin();
    for (const s of m.said) if (s.thing === 'giant') this.wall.stand(); else this.told.legend.ready(s.thing as Own).e.stand();
    // And there is somebody on the other end of each of them, with a candle.
    FOUR.forEach((f, i) => this.sung(world, m, MADE_OF[f][0], idOf(PILGRIMS[i] as (typeof PILGRIMS)[number]), i));
  }

  /** From somebody's mouth, in at the window, to whatever of it is theirs. */
  private sung(world: World, m: Company, thing: ThingId, by: number, i: number): void {
    const sill = inTown(ROOM.u0 - 0.1, CASEMENT.v + (i - 1.5) * 0.2);
    const via = new THREE.Vector3(sill.x, SQUARE + CASEMENT.sill + 0.36 + 0.16 * i, sill.z);
    const { body } = this.actor;
    const to = new THREE.Vector3();
    const place = (): THREE.Vector3 => {
      if (thing === 'church') return body.point(BONE.chest, 0.05, 1.62, -0.24, to);
      if (thing === 'honest') return body.point(BONE.head, 0.1, 1.42, -0.12, to);
      if (thing === 'gold') return body.point(BONE.handR, ...(body.rest.joint[BONE.handR] as [number, number, number]), to);
      const p = inTown(WALL.u - 0.4, WALL.v + 0.12);
      return to.set(p.x, SQUARE + 1.7, p.z);
    };
    this.floss.add({
      width: 0.0125, color: [0.5, 0.43, 0.33], glow: 0.22, loose: 0.1, head: 1,
      live: (s, dt) => {
        if (this.on !== m || !world.cost) return false;
        const q = world.country?.souls.find((o) => o.id === by);
        if (q) s.a.set(q.pos.x, SQUARE + 0.86, q.pos.z);
        s.b.copy(place());
        // It has got to come in over the sill, wherever it is going.
        s.c.copy(via).multiplyScalar(2).addScaledVector(s.a, -0.5).addScaledVector(s.b, -0.5);
        const held = m.said.some((o) => o.thing === thing) && m.shut < 0.55;
        // As far as she is, in the time that it takes to sing it; and then somebody shuts the shutter on it.
        if (held) {
          if (s.tail > 0) [s.tail, s.head] = [0, 0];
          s.head = Math.min(1, s.head + dt * 1.1);
          s.loose = 0.1;
        } else {
          s.tail = Math.min(s.head, s.tail + dt * 1.5);
          s.loose = 0.5;
        }
        s.glow = 0.12 + 0.14 * m.sings;
        return true;
      },
    });
  }

  update(world: World, dt: number, slow: number, eye: THREE.Vector3): void {
    const c = world.cost;
    const m = c?.scene === 'chair' && c.part !== 'step' ? c.company : null;
    if (!m) return this.away();
    if (this.on !== m) this.begin(world, m);
    const { as, told, rig, wall } = this;
    const { body } = this.actor;
    as.said = m.said.filter((s) => s.thing !== 'giant');
    Object.assign(as.pos, { x: body.pos.x, y: body.pos.y, z: body.pos.z });
    as.yaw = as.view = body.yaw;
    as.state = 'held';
    told.view = told.from = yawTo(eye, body.pos);
    told.staged = false;
    told.back = 9;
    told.lens = eye;
    this.group.visible = told.group.visible = this.actor.here;
    told.update(world, as, slow, dt);
    wall.update(dt, m.said.length > as.said.length ? 1 : 0, 0.9, 0.42, 1);
    if (!wall.group.visible) return;
    // Whatever she does, it does, and it has never been known to do anything else.
    const p = inTown(WALL.u, WALL.v);
    const root = new THREE.Matrix4()
      .compose(this.middle.set(p.x, BOARDS, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), townYaw(0)), new THREE.Vector3(WALL.size, WALL.size, WALL.size * WALL.flat))
      .multiply(new THREE.Matrix4().copy(body.root).invert());
    for (let i = 0; i < rig.bones.length; i++) rig.at(i).multiplyMatrices(root, body.boneMatrix(i));
  }

  seen(from: number, eye: THREE.Vector3, k: number): void {
    if (!this.on || !this.group.visible) return;
    this.told.seen(from);
    this.wall.seen((eye.distanceTo(this.middle) * k) / WALL.size, 9, 1);
  }
}
