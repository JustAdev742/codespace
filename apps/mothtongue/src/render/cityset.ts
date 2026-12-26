// Tenter. It has four floors where anywhere else has got one, and every one of them is further out over the street than
// the one underneath, so that everybody has a good view. All of it is looking the same way.

import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { PILGRIMS, SECOND, STEP } from '../sim/chair.ts';
import type { AnyKey } from '../sim/souls.ts';
import { ARCHWAY, BOARDS, CASEMENT, CHAIRS, DESK, FRAMES, HEARTH, HERS, HER_DOOR, HOUSES, LAST_CHAIR, PLINTH, ROOM, STALLS, STANDS_AT, STOOL, TROUGH, cityAt } from '../sim/city.ts';
import type { World } from '../sim/types.ts';
import { uplandY } from '../sim/upland.ts';
import { SQUARE, inTown, toTown, townYaw } from '../sim/valley.ts';
import { clamp, forward, lerp, smooth } from '../sim/vec.ts';
import { pile } from './fire.ts';
import { chimneySmoke, type Pot } from './morning.ts';
import { hash, noise3 } from './noise.ts';
import { night, paint } from './paint.ts';
import { mixTint } from './palette.ts';
import { merge, pair, spotsOf, type Lent, type Put } from './set.ts';
import { Stretched } from './stretched.ts';
import { ground } from './valley.ts';

type Things = Record<ThingName, Made>;
const SEEN = 110;

/** Good square setts, worn down in the one place where everybody has always stood, looking the one way. */
function paving(): THREE.Mesh {
  const [pos, nor, col, surf, bake, idx] = [[], [], [], [], [], []] as number[][] as [number[], number[], number[], number[], number[], number[]];
  const stone = mixTint('stone', 'stonePale', 0.5);
  const wet = (u: number, v: number): number => {
    const gutter = Math.abs(u - 0.5 * Math.sin(v * 0.4)) - 0.35;
    return clamp(0.1 + 0.5 * Math.max(0, 1 - gutter / 0.8) * smooth((v + 9) / 3) + noise3(u * 0.3, 4, v * 0.3) * 0.36 - 0.12, 0, 1);
  };
  const shut = (u: number, v: number): number => {
    const walls = Math.min(ARCHWAY.v - ARCHWAY.deep - v + (Math.abs(u) < ARCHWAY.half ? 9 : 0), v + 15.4, 12.0 - Math.abs(u));
    // It has been stood there for years. Nothing has ever been so clean.
    const feet = 1 - smooth(Math.min(Math.hypot(u - 1.5, v - STANDS_AT.v), Math.hypot(u + 1.5, v - STANDS_AT.v)) / 1.6 - 0.35);
    return clamp(0.42 + Math.max(0, walls) * 0.7, 0.42, 1) * (1 + 0.16 * feet);
  };
  const patch = (u0: number, u1: number, v0: number, v1: number, high: (u: number, v: number) => number): void => {
    const [n, m] = [Math.round((u1 - u0) / 0.5), Math.round((v1 - v0) / 0.5)];
    const base = pos.length / 3;
    for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) {
      const [u, v] = [lerp(u0, u1, i / n), lerp(v0, v1, j / m)];
      const p = inTown(u, v);
      const w = wet(u, v);
      pos.push(p.x, high(u, v) + 0.017 + noise3(u * 0.7, 2, v * 0.7) * 0.009 - w * 0.005, p.z);
      nor.push(0, 1, 0);
      const t = 0.74 + 0.4 * noise3(u * 0.5, 5, v * 0.5);
      col.push(stone[0] * t, stone[1] * t, stone[2] * t);
      surf.push(w, 0.625, lerp(0.84, 0.6, w), 0.04);
      bake.push(shut(u, v), 0);
      if (i > 0 && j > 0) {
        const q = base + j * (n + 1) + i;
        idx.push(q - n - 2, q - 1, q - n - 1, q - n - 1, q - 1, q);
      }
    }
  };
  patch(-13.5, 13.5, -17, ARCHWAY.v - ARCHWAY.deep + 0.2, () => SQUARE);
  patch(-ARCHWAY.half - 0.2, ARCHWAY.half + 0.2, ARCHWAY.v - ARCHWAY.deep + 0.2, ARCHWAY.v + 1.9, () => SQUARE);
  return ground(pos, nor, col, surf, bake, idx, paint({ ground: 'sett', bump: 1, key: 'sett', uniforms: { uMud: { value: new THREE.Vector3(...mixTint('stoneDark', 'earth', 0.4)) } } }));
}

const LAMPLIGHT = new THREE.Color('#ffbe74');
const TALL = ['tallone', 'talltwo', 'tallthree'] as const;

export class CitySet {
  readonly group = new THREE.Group();
  readonly cloths: Stretched;
  private readonly smoke: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Everything of hers that is only there when somebody is in it; and the outside of it, when nobody is. */
  private readonly hers: THREE.Group;
  private readonly house: THREE.Mesh;
  private readonly plinth: THREE.Object3D;
  private readonly leaf: THREE.Mesh;
  /** One for everybody who was on the step. */
  private readonly candles: { mesh: THREE.Mesh; u: number; v: number }[];
  private readonly stalls: THREE.Mesh;
  private readonly shutters: THREE.Mesh[] = [];
  private readonly ropes: THREE.Mesh[] = [];
  /** And the same, on the floor: for the only two that anybody ever sits on. */
  private readonly fallen = new Map<number, THREE.Mesh>();
  private readonly second: THREE.Mesh;

  constructor(made: Things) {
    const g = this.group;
    const still = paint({ key: 'still', loose: true });
    const wall = paint({ key: 'wall', wall: true });
    const middle = inTown(0, 0);
    const lone = (name: ThingName, mat: THREE.Material, into: THREE.Group = g): THREE.Mesh => {
      const m = pair(geometryOf(made[name].skin), made[name].shade.index.length ? geometryOf(made[name].shade) : null, mat);
      m.position.set(middle.x, SQUARE, middle.z);
      m.rotation.y = townYaw(0);
      m.name = name;
      into.add(m);
      return m;
    };
    const put = (name: ThingName, u: number, v: number, turn = 0, more: Partial<Put> & { up?: number } = {}): Put => {
      const at = inTown(u, v);
      const { up, ...rest } = more;
      const y = up !== undefined ? SQUARE + up : Math.abs(u) < 13.6 && v < 7 && v > -20 ? SQUARE : uplandY(at.x, at.z);
      return { made: made[name], ...at, y, yaw: townYaw(turn), ...rest };
    };
    const lot = (list: readonly Put[], mat: THREE.Material = still, into: THREE.Group = g): THREE.Mesh => {
      const y = Math.min(...list.map((p) => p.y));
      const low = list.map((p) => ({ ...p, y: p.y - y }));
      const shades = low.filter((p) => p.made.shade.index.length);
      const m = pair(geometryOf(merge(low.map((p) => ({ b: p.made.skin, p })))), shades.length ? geometryOf(merge(shades.map((p) => ({ b: p.made.shade, p })))) : null, mat, spotsOf(low));
      m.position.y = y;
      m.name = `city ${Object.keys(made).find((k) => made[k as ThingName] === list[0]?.made)}`;
      into.add(m);
      return m;
    };
    g.add(paving());
    lone('citygate', wall);
    lone('clothhall', wall);
    lone('otherstreets', wall);
    const house = (i: number): Put => {
      const h = HOUSES[i] as (typeof HOUSES)[number];
      return put(i === HERS.k ? 'tallhers' : (TALL[h.k] as ThingName), h.u, h.v, h.turn);
    };
    lot([0, 1, 2, 3].map(house), wall);
    lot([4, 6, 7].map(house), wall);
    this.house = lot([house(HERS.k)], wall);
    this.leaf = lot([{ made: made.herleaf, x: 0, y: 0, z: 0 }], still);
    this.candles = STEP.map(([u, v], i) => {
      const k = 0.42 / Math.hypot(HERS.u - 0.6 - u, HER_DOOR.v - v);
      const at = { u: lerp(u, HERS.u - 0.6, k), v: lerp(v, HER_DOOR.v, k) };
      return { mesh: lot([put('candle', at.u, at.v, i * 1.7, { up: 0.046, tilt: 0.05 * (hash(i) - 0.5) })]), ...at };
    });
    const hinge = inTown(HERS.u + 0.03, HER_DOOR.v - HER_DOOR.half + 0.015);
    this.leaf.position.set(hinge.x, SQUARE, hinge.z);
    lot([put('clerksdesk', DESK.u, DESK.v, Math.PI / 2)]);
    this.plinth = lot([put('plinth', PLINTH.u, PLINTH.v, 0.5)]);
    this.stalls = lot([put('coatstall', STALLS[0].u, STALLS[0].v, STALLS[0].turn), put('teethstall', STALLS[1].u, STALLS[1].v, STALLS[1].turn)]);
    lot([put('stoodsign', -2.9, -9.4, 0.25), put('theirbanner', -6.4, -12.9, 0.62), put('theirbanner', 7.4, -13.4, -0.5, { size: 0.9 })]);
    lot([put('trough', TROUGH.u, TROUGH.v, 0), put('handcart', 5.4, 9.3, 2.2), put('barrel', 4.6, 7.85, 0.4)]);
    this.cloths = new Stretched(made);
    this.stand(FRAMES.length);
    g.add(this.cloths.group);

    // Hers, which has a good deal in it, and nothing that anybody is allowed to touch.
    this.hers = new THREE.Group();
    this.hers.position.y = BOARDS - SQUARE;
    g.add(this.hers);
    lone('herroom', still, this.hers);
    lot(CHAIRS.map((c, i) => put('plainchair', c.u, c.v, c.face, { up: 0, size: 0.97 + 0.05 * hash(i + 3) })), still, this.hers);
    for (const c of CHAIRS) this.ropes.push(lot([put('chairrope', c.u, c.v, c.face, { up: 0 })], still, this.hers));
    this.ropeY = this.ropes[0]?.position.y ?? 0;
    for (const i of [LAST_CHAIR, LAST_CHAIR + 1]) {
      const c = CHAIRS[i] as (typeof CHAIRS)[number];
      const mesh = lot([put('chairfreed', c.u, c.v, c.face, { up: 0 })], still, this.hers);
      mesh.visible = false;
      this.fallen.set(i, mesh);
    }
    lot([put('barrel', ROOM.u0 + 0.4, ROOM.v1 - 0.55, 0.4, { up: 0, size: 0.72 }), put('stool', STOOL.u, STOOL.v, 0.4, { up: 0 })], still, this.hers);
    this.second = lot([put('stool', SECOND.u, SECOND.v, 1.9, { up: 0 })], still, this.hers);
    for (const m of [-1, 1]) {
      // Made where nought is, because each of them has got a hinge to go on.
      const s = lot([{ made: made.hershutter, x: 0, y: 0, z: 0 }], still);
      s.userData.m = m;
      this.shutters.push(s);
    }
    this.hers.visible = false;

    const pots: Pot[] = ([[-13.6, 1.2, 12.6, 0.8], [-14.2, -9.4, 12.9, 0.7], [14.1, 3.4, 12.7, 0.75], [14.2, -10.2, 11.4, 0.9], [2.8, -20.6, 12.2, 0.5]] as const).map(([u, v, high, much]) => ({ ...inTown(u, v), y: SQUARE + high, much }));
    this.smoke = chimneySmoke(pots);
    g.add(this.smoke);
    g.visible = false;
  }

  /** What there is on the plinth is only as far as they have got. */
  boots(on: boolean): void {
    this.plinth.visible = on;
  }

  /** There is one for everything that is said of her. */
  stand(n: number): void {
    this.group.add(this.cloths.group);
    this.cloths.stand(FRAMES.slice(0, n).map((f) => ({ ...cityAt(f.u, f.v), yaw: townYaw(f.turn) })));
  }

  /** The leaves of her shutters, from folded right back to not there being a window; and from out in the square, what there is behind the glass. */
  private shut(k: number, out = false): void {
    // Flat back against the wall, on the inside.
    const a = lerp(-2.95, 0, smooth(k));
    for (const s of this.shutters) {
      const m = s.userData.m as number;
      const at = inTown(out ? HERS.u - 0.074 : ROOM.u0 + 0.07, CASEMENT.v + m * CASEMENT.half);
      s.position.set(at.x, (out ? SQUARE : BOARDS) + CASEMENT.sill, at.z);
      s.rotation.set(0, townYaw(Math.PI / 2) + (m > 0 ? 0 : Math.PI) + m * a, 0);
      s.scale.set(1, 1, m > 0 ? 1 : -1);
    }
  }

  update(world: World, dt: number, eye: THREE.Vector3, lent: Lent): boolean {
    const c = world.cost;
    const { u, v } = toTown(eye.x, eye.z);
    const here = c !== null && (c.scene === 'city' || c.scene === 'chair') && world.upland !== null && Math.hypot(u, v) < SEEN;
    this.group.visible = here;
    if (!here || !c) return false;
    this.cloths.group.visible = true;
    void dt;
    const indoors = c.scene === 'chair' && c.part !== 'step';
    this.hers.visible = indoors;
    this.house.visible = this.leaf.visible = !indoors;
    // It is light, and she has got them shut; and then it opens, all the same.
    const step = c.scene === 'chair' && !indoors;
    for (const s of this.shutters) s.visible = indoors || step;
    if (step) this.shut(1, true);
    this.leaf.rotation.y = townYaw(-Math.PI / 2 + 1.75 * (step && c.used.opens !== undefined ? smooth(clamp((c.t - c.used.opens) / 1.2, 0, 1)) : 0));
    // They pack up at dusk, and it is on their pitch that all of those people have been kneeling.
    this.stalls.visible = c.scene !== 'chair';
    this.smoke.visible = !indoors;
    this.cloths.group.visible = !indoors;
    const t = night.uTime.value;
    const flick = 1 + 0.05 * Math.sin(t * 13) + 0.04 * Math.sin(t * 21);
    const day = world.country?.day ?? 1;
    let [lit, um, vm] = [0, 0, 0];
    this.candles.forEach(({ mesh, u: cu, v: cv }, i) => {
      mesh.visible = step && !c.company?.step.includes(PILGRIMS[i] as AnyKey);
      if (!mesh.visible) return;
      const p = inTown(cu, cv);
      lent.flames.push({ x: p.x, y: SQUARE + 0.187, z: p.z, w: 0.026, h: 0.078, heat: 1, seed: 0.4 + i * 1.3 });
      [lit, um, vm] = [lit + 1, um + cu, vm + cv];
    });
    if (lit > 0) {
      const p = inTown(um / lit, vm / lit);
      lent.small.at.set(p.x, SQUARE + 1.5, p.z);
      lent.small.power = 1.1 * lit * flick;
      lent.small.reach = 7;
    }
    if (indoors) {
      lent.lamp.color.copy(LAMPLIGHT);
      this.shut(c.company?.shut ?? 0);
      this.second.visible = world.heroes.length > 1;
      // They come off when somebody wants to sit down, and at no other time.
      const s0 = c.part === 'sits' && c.once.includes('rope') ? c.t - c.n : -1;
      const its = world.rival && c.used.till ? c.t - (c.used.till - 2.6) : -1;
      this.ropes.forEach((_, i) => this.freed(i, i === LAST_CHAIR ? s0 : i === LAST_CHAIR + 1 ? its : -1));
      // A fire, that she keeps in herself; and there is a candle on the sill for anybody who wants to look in.
      const h = inTown(HEARTH.u - 0.28, HEARTH.v);
      lent.fire.at.set(h.x, SQUARE + 0.62, h.z);
      lent.fire.power = 15 * flick;
      lent.fire.reach = 9;
      const g = inTown(ROOM.u1 + 0.07, HEARTH.v);
      lent.flames.push(...pile(g.x, SQUARE + 0.2, g.z, 0.2, 0.56, 7, 5));
      const s = inTown(ROOM.u0 - 0.13, CASEMENT.v + 0.4);
      lent.flames.push({ x: s.x, y: BOARDS + CASEMENT.sill + 0.142, z: s.z, w: 0.028, h: 0.084, heat: 1, seed: 0.4 });
      // Its light is a bit further in than it is, or it would be nearly all sill.
      const l = inTown(ROOM.u0 + 0.3, CASEMENT.v + 0.4);
      lent.small.at.set(l.x, BOARDS + CASEMENT.sill + 0.34, l.z);
      lent.small.power = 3.6 * flick * (1 - 0.7 * (c.company?.shut ?? 0));
      lent.small.reach = 6;
      const [from, to] = [inTown(STOOL.u + 0.2, STOOL.v + 0.4), inTown(STOOL.u + 0.2, STOOL.v - 1.6)];
      lent.lamp.at.set(from.x, SQUARE + 2.35, from.z);
      lent.lamp.to.set(to.x, SQUARE + 0.5, to.z);
      lent.lamp.power = 5;
      lent.lamp.reach = 6;
      return true;
    }
    const tall = c.it?.tall ?? 1;
    if (tall > 2 && day > -0.6) {
      // All that gold has to go somewhere, and where it goes is on to everybody's face.
      const hot = c.kept.pieces.some((p) => !p.off && (p.said.thing === 'fire' || p.said.thing === 'hot'));
      const [from, to] = [inTown(0.4, STANDS_AT.v + 3.6), inTown(0, 4.4)];
      lent.lamp.at.set(from.x, SQUARE + 0.8 * tall, from.z);
      lent.lamp.to.set(to.x, SQUARE + 0.9, to.z);
      lent.lamp.color.set(hot ? '#ffa850' : '#ffc979');
      lent.lamp.power = 62 * smooth((tall - 2) / 4) * (hot ? 1 + 0.07 * Math.sin(t * 9.1) + 0.05 * Math.sin(t * 17) : 1);
      lent.lamp.reach = 44;
      return true;
    }
    lent.lamp.color.copy(LAMPLIGHT);
    const it = world.rival;
    if (it && c.it && day < 0) {
      // There is still that much gold in it. Whoever it is looking at is the better for it.
      const h = world.heroes.reduce((a, b) => (Math.hypot(b.pos.x - it.pos.x, b.pos.z - it.pos.z) < Math.hypot(a.pos.x - it.pos.x, a.pos.z - it.pos.z) ? b : a));
      const far = Math.hypot(h.pos.x - it.pos.x, h.pos.z - it.pos.z);
      const [x, z] = [(h.pos.x - it.pos.x) / Math.max(0.1, far), (h.pos.z - it.pos.z) / Math.max(0.1, far)];
      lent.lamp.at.set(it.pos.x + x * 0.62, it.pos.y + 1.72, it.pos.z + z * 0.62);
      lent.lamp.to.set(it.pos.x + x * 2.4, it.pos.y + 1.0, it.pos.z + z * 2.4);
      lent.lamp.color.set('#ffc979');
      lent.lamp.power = 7.5 * smooth((-0.2 - day) / 0.5) * smooth((7 - far) / 3) * (c.it.act === 'goes' ? smooth(1 - c.it.t / 5) : 1);
      lent.lamp.reach = 8;
    }
    if (day < -0.6) {
      // Somebody has left a candle on the clerk's desk, and gone home.
      const d = inTown(DESK.u - 0.12, DESK.v + 0.5);
      lent.flames.push({ x: d.x, y: SQUARE + 1.182, z: d.z, w: 0.036, h: 0.104, heat: 1, seed: 2.1 });
      lent.small.at.set(d.x, SQUARE + 1.5, d.z);
      lent.small.power = 8 * flick;
      lent.small.reach = 9;
      const w = inTown(HERS.u - 1.4, HERS.v - 0.6);
      lent.fire.at.set(w.x, SQUARE + 2.4, w.z);
      lent.fire.power = 15 * flick;
      lent.fire.reach = 12;
    }
    return true;
  }
  /** So long since somebody took the rope off that one. It slides down off the front, sign and candle and all. */
  private freed(i: number, since: number): void {
    const r = this.ropes[i];
    const c = CHAIRS[i];
    if (!r || !c) return;
    const k = clamp(since / 0.55, 0, 1);
    r.visible = since < 0.5;
    const down = this.fallen.get(i);
    if (down) down.visible = !r.visible;
    const f = forward(townYaw(c.face));
    r.position.set(f.x * 0.34 * k, this.ropeY - 0.42 * k * k, f.z * 0.34 * k);
  }
  private ropeY = 0;
}
