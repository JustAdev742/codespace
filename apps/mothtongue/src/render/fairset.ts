// Low Carding, close to: a square, with a wall round the front of it and houses round the rest, and at the far end a
// stage, with everything on it that anybody could possibly be mistaken for part of.

import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { BACKCLOTH, BALES, PENS, RIG, STAGE, STALL, STILE } from '../sim/fairground.ts';
import type { World } from '../sim/types.ts';
import { uplandY } from '../sim/upland.ts';
import { SQUARE, inTown, toTown, townYaw } from '../sim/valley.ts';
import { clamp, smooth } from '../sim/vec.ts';
import { pile } from './fire.ts';
import { hash } from './noise.ts';
import { chimneySmoke, type Pot } from './morning.ts';
import { night, paint } from './paint.ts';
import { merge, pair, spotsOf, type Lent, type Put } from './set.ts';

type Things = Record<ThingName, Made>;
/** From how far off it is worth having it there at all. */
const SEEN = 96;

export class FairSet {
  readonly group = new THREE.Group();
  private readonly glow: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly smoke: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** How much of the lantern there is, and of the brazier. */
  private lit = 1;

  constructor(made: Things) {
    const g = this.group;
    const still = paint({ key: 'still', loose: true });
    const wall = paint({ key: 'wall', wall: true });
    const flags = paint({ key: 'flags', loose: true, shy: 2.4 });
    // Cloth, with people in front of it, and some weather behind it.
    const cloth = paint({ key: 'sail', loose: true, sway: /* glsl */ `{
  float down = clamp(1.0 - (transformed.y - ${(STAGE.high).toFixed(2)}) / ${BACKCLOTH.top.toFixed(2)}, 0.0, 1.0);
  transformed.z += down * (0.045 * sin(uTime * 1.1 + transformed.x * 1.4) + 0.02 * sin(uTime * 2.3 + transformed.x * 3.7 + transformed.y));
}` });
    const middle = inTown(0, 0);
    const face = townYaw(0);
    const lone = (name: ThingName, mat: THREE.Material): THREE.Mesh => {
      const m = pair(geometryOf(made[name].skin), made[name].shade.index.length ? geometryOf(made[name].shade) : null, mat);
      m.position.set(middle.x, SQUARE, middle.z);
      m.rotation.y = face;
      m.name = name;
      g.add(m);
      return m;
    };
    /** So far across, and so far towards the gap; and which way it looks, where none is out through it. */
    const put = (name: ThingName, u: number, v: number, turn = 0, more: Partial<Put> & { up?: number } = {}): Put => {
      const at = inTown(u, v);
      const { up, ...rest } = more;
      const y = up !== undefined ? SQUARE + up : Math.max(Math.abs(u), 0) < 13.6 && v < 8 && v > -20 ? SQUARE : uplandY(at.x, at.z);
      return { made: made[name], ...at, y, yaw: townYaw(turn), ...rest };
    };
    const lot = (list: readonly Put[], mat: THREE.Material = still, shade = true): THREE.Mesh => {
      const y = Math.min(...list.map((p) => p.y));
      const low = list.map((p) => ({ ...p, y: p.y - y }));
      const shades = shade ? low.filter((p) => p.made.shade.index.length) : [];
      const m = pair(geometryOf(merge(low.map((p) => ({ b: p.made.skin, p })))), shades.length ? geometryOf(merge(shades.map((p) => ({ b: p.made.shade, p })))) : null, mat, spotsOf(low));
      m.position.y = y;
      m.name = `fair ${Object.keys(made).find((k) => made[k as ThingName] === list[0]?.made)}`;
      g.add(m);
      return m;
    };

    lone('countwall', wall);
    lone('stage', still);
    lone('backcloth', cloth);
    lone('fairflags', flags);
    lone('fairlitter', still);
    const up = STAGE.high;
    const turned = (k: number): number => (hash(k * 7 + 3) - 0.5) * 0.3;
    lot([
      put('canvasmoon', ...RIG.moon, 0.12, { up }), put('brazier', ...RIG.fire, 0.4, { up }), put('shears', ...RIG.shears, -0.04, { up }), put('stagehorns', ...RIG.antlers, -0.12, { up }),
      put('lantern', ...RIG.footlight, 0.7, { up }), put('keg', -STAGE.half + 0.45, STAGE.v1 + 0.5, 1, { up, size: 0.9 }),
    ]);
    // All that they sell; and what they sit on while they aren't selling it.
    lot([
      put('stall', STALL.u, STALL.v, Math.PI / 2), ...BALES.map((b, i) => put('woolbale', b.u, b.v, turned(i))),
      put('woolbale', -10.3, -4.7, 0.2), put('woolbale', -10.2, -3.6, -0.1), put('woolbale', -10.25, -4.2, 0.1, { up: 0.48 }), put('woolbale', -10.5, -0.2, 1.4), put('countstool', STILE.u, STILE.v, 0.35),
    ]);
    // Hurdles, and a good deal of opinion about what is on the other side of them.
    const pens: Put[] = [];
    const { u0, v0, v1 } = PENS;
    for (let i = 0; i < 5; i++) pens.push(put('hurdle', u0 + 0.04, v0 + 1 + i * 2, -Math.PI / 2 + turned(i + 20) * 0.3, { size: 1.08 }));
    for (const v of [v0, (v0 + v1) / 2, v1]) for (const i of [0, 1]) pens.push(put('hurdle', u0 + 1 + i * 1.95, v, turned(i + v) * 0.3, { size: 1.06 }));
    lot(pens);
    const flock = [[9.7, -5.2, 0.6], [11.2, -4.3, 2.4], [10.1, -2.7, -1.5], [11.6, -5.4, 3.6], [9.6, 0.2, 1.8], [11.3, 1.1, -0.7], [10.3, 2.4, 2.9]] as const;
    // Three at the one end and four at the other, so that nobody has to count every curl of the ones across the square.
    const penned = flock.map(([u, v, yaw], i) => put('sheep', u, v, yaw, { size: 0.9 + 0.12 * hash(i + 5) }));
    for (const end of [penned.slice(0, 4), penned.slice(4)]) lot(end);

    // Round the outside: the long one, that all of it goes into, and the ones that all of them do.
    lot([put('woolhouse', -13.95, -3.0, Math.PI / 2)], wall);
    lot([put('lowinn', 15.5, -0.4, -Math.PI / 2)], wall);
    lot([put('lowhouse', 12.0, -14.6, -0.62)], wall);
    lot([put('lowhouse', -12.6, -14.2, 0.7, { size: 0.96 })], wall);
    lot([put('maypost', 12.4, -8.6), put('settle', 12.95, 4.75, -Math.PI / 2 - 0.1), put('trough', 7.9, 5.4, 0.3), put('handcart', -10.6, 3.1, 1.9), put('barrel', 13.0, -4.6, 0.4), put('barrel', 12.8, -5.4, 1.4)]);
    // And what comes after that.
    const far = paint({ key: 'far', solid: true });
    lot(([[-6.5, -21, 1.35, 1], [-2.4, -23.4, 1.6, 2], [3.2, -22.2, 1.45, 0], [8.1, -21.3, 1.25, 1], [-16.5, -19.5, 1.5, 2], [17.3, -18.5, 1.4, 0], [-19.6, 6.2, 1.2, 1], [21.5, 8.2, 1.15, 2]] as const).map(([u, v, size, k], i) => put((['tree0', 'tree1', 'tree2'] as const)[k], u, v, i * 1.7, { size })), far);

    this.glow = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 5.2, 1.9) }));
    const foot = inTown(...RIG.footlight);
    this.glow.position.set(foot.x, SQUARE + up + 0.23, foot.z);
    this.glow.scale.y = 1.5;
    g.add(this.glow);

    const pots: Pot[] = ([[-13.95, -6.6, 5.85, 0.9], [15.45, 2.1, 5.2, 1], [13.35, -15.55, 4.6, 0.7], [-13.75, -13.1, 4.4, 0.6]] as const).map(([u, v, high, much]) => ({ ...inTown(u, v), y: SQUARE + high, much }));
    this.smoke = chimneySmoke(pots);
    g.add(this.smoke);
    g.visible = false;
  }

  /** Whatever light there is in it by day, for as long as there is anybody near enough. */
  update(world: World, dt: number, eye: THREE.Vector3, lent: Lent): boolean {
    const { u, v } = toTown(eye.x, eye.z);
    this.group.visible = world.upland !== null && Math.hypot(u, v) < SEEN;
    if (!this.group.visible) return false;
    const t = night.uTime.value;
    const on = (id: string): boolean => world.phase !== 'stage' || (world.props.find((p) => p.id === id)?.on ?? true);
    this.lit += ((on('lantern') ? 1 : 0) - this.lit) * (1 - Math.exp(-dt * 6));
    const flick = 1 + 0.05 * Math.sin(t * 13) + 0.04 * Math.sin(t * 21);
    this.glow.material.color.setRGB(9, 5.2, 1.9).multiplyScalar(0.02 + this.lit);
    if (Math.hypot(u, v) > 40) return false;
    // The lantern is at her feet, and what it is for is behind her. The other is in a basket.
    const near = clamp(1.6 - Math.hypot(u, v) / 25, 0, 1);
    const [foot, back, basket] = [inTown(RIG.footlight[0], RIG.footlight[1] + 0.1), inTown(0, BACKCLOTH.v), inTown(...RIG.fire)];
    const floor = SQUARE + STAGE.high;
    lent.lamp.at.set(foot.x, floor + 0.32, foot.z);
    lent.lamp.to.set(back.x, floor + 1.75, back.z);
    // Nobody ever remembers to put it out.
    const day = 1 - 0.75 * smooth((world.country?.day ?? 0) - 1);
    lent.lamp.power = 15 * this.lit * flick * near * day;
    lent.lamp.reach = 12;
    lent.small.at.set(basket.x, floor + 1.25, basket.z);
    lent.small.power = 5 * flick * near * smooth(near * 2) * day;
    lent.small.reach = 7;
    lent.flames.push(...pile(basket.x, floor + 0.78, basket.z, 0.16, 0.62, 3, 5));
    return true;
  }
}
