// The last hill there is. There isn't anything on it but what has been brought: some frames with cloth on them, a wheel,
// a rack, a lantern on a crook, and a stool for whoever is asking. A long way down, over the river, there are some
// places without a light on.
//
// And then whatever people say was up here comes up, and is made of thread, because none of them ever saw it.

import * as THREE from 'three';
import type { ClayRoom } from '../game/clay.ts';
import { LANTERN, RACK, STOOL, WICK } from '../sculpt/bench.ts';
import { pack, type Made } from '../sculpt/jobs.ts';
import { empty } from '../sculpt/mesh.ts';
import { timber } from '../sculpt/skins.ts';
import { board, pole, through } from '../sculpt/sweep.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { HOUSES, hillY, type HouseId } from '../sim/hill.ts';
import type { P3 } from '../sculpt/shape.ts';
import { BONE } from '../sculpt/rig.ts';
import { HUNG, OVER_THERE, STONE, UNDER_IT, overThere, plan } from '../sim/linen.ts';
import type { World } from '../sim/types.ts';
import { smooth } from '../sim/vec.ts';
import { allOver, type AllOver } from './allover.ts';
import type { Body } from './body.ts';
import { Flames } from './fire.ts';
import { add, leaf, mix, spineOf } from './forms.ts';
import { GOLDEN, golden } from './heardof.ts';
import { chimneySmoke, type Pot } from './morning.ts';
import { BROUGHT, night, paint } from './paint.ts';
import { mixTint, tint } from './palette.ts';
import { Rig } from './rig.ts';
import { SHADE_LAYER, merge, pair, spotsOf, type Lent, type Put } from './set.ts';
import { Embroidery, type Pattern } from './stitch.ts';
import type { Stretched } from './stretched.ts';

type Things = Record<ThingName, Made>;
const V3 = THREE.Vector3;

/** Where the door is, that somebody opens when it gets there. */
const PANE = { x: 2.3, y: 1.15, z: 0.4 } as const;
const lightOf = (n: number, out: THREE.Vector3): THREE.Vector3 => {
  const p = OVER_THERE[n % OVER_THERE.length] as (typeof OVER_THERE)[number];
  const yaw = Math.PI / 2 + p.turn;
  return out.set(p.x + Math.sin(yaw) * PANE.x + Math.cos(yaw) * PANE.z, hillY(p.x, p.z) + PANE.y, p.z + Math.cos(yaw) * PANE.x - Math.sin(yaw) * PANE.z);
};

/** Whoever it was that made the bells there. She will have been golden, and she will have sung. */
const BRIGHT: AllOver = {
  ramp: [mixTint('goldDeep', 'madderDeep', 0.35, 0.62), mixTint('goldDeep', 'gold', 0.3, 0.95), mixTint('gold', 'goldDeep', 0.15, 0.98), mixTint('gold', 'goldPale', 0.6, 0.98), mixTint('goldPale', 'oatPale', 0.45, 1.02)],
  own: (l, head) => (head ? 0.5 + 0.7 * l : 0.3 + 1.15 * l),
  under: [0.8, 0.66, 0.44], row: 0.036, gap: 0.0104, glow: [0.08, 0.2], round: true,
  face: 'smiles', ink: mixTint('madderDeep', 'crow', 0.45, 0.42), red: mixTint('madder', 'madderBright', 0.4, 0.95),
  skin: { pale: mixTint('goldPale', 'skinPale', 0.62, 1.12), blush: mixTint('madderBright', 'goldPale', 0.45, 0.9) },
};
/** And there is always somebody who is quite sure about the wings. */
function winged(o: Pattern, joints: readonly P3[]): Pattern {
  const c = joints[BONE.chest] as P3;
  const [gold, pale, cream] = [mixTint('gold', 'goldPale', 0.4, 1.0), mixTint('goldPale', 'oatPale', 0.4, 1.02), tint('oatPale', 1.0)];
  for (const m of [1, -1] as const) for (let row = 0; row < 2; row++) for (let i = 0; i < 7 - row; i++) {
    const k = i / (6 - row);
    const root: P3 = [m * (0.06 + 0.12 * k), c[1] - 0.02 + 0.2 * k - row * 0.02, c[2] - 0.17 - row * 0.022];
    const a = mix(-0.85, 1.12, k) + row * 0.05;
    const long = mix(0.34, 0.74, k ** 0.8) * (row ? 0.6 : 1);
    const d: P3 = [m * Math.cos(a), Math.sin(a), -0.32];
    leaf(o, {
      ...spineOf([root, add(add(root, d, long * 0.55), [0, 0.05 * (1 - k), 0]), add(add(root, d, long), [m * 0.02, -0.03, 0.02])], [0, 0, -1]),
      wide: (v) => 0.062 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.8 * v)) ** 0.6, gap: 0.0125, len: 0.05, slant: 0.5, edge: gold, edgeWidth: 0.009,
      color: (u, v) => (Math.abs(u) < 0.14 ? gold : v > 0.75 ? cream : pale), glow: () => 0.14, cloth: tint('goldDeep', 0.4), ord: (v) => 0.6 + 0.3 * v, hold: () => ({ a: BONE.chest })
    });
    // And a plain inside to it, for anybody she has turned round to.
    const f = (p: P3): P3 => [p[0], p[1], p[2] + 0.009];
    leaf(o, {
      ...spineOf([f(root), f(add(add(root, d, long * 0.55), [0, 0.05 * (1 - k), 0])), f(add(add(root, d, long), [m * 0.02, -0.03, 0.02]))], [0, 0, 1]),
      wide: (v) => 0.061 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.8 * v)) ** 0.6, gap: 0.0165, len: 0.062, slant: 0.5,
      color: (u, v) => (Math.abs(u) < 0.14 ? gold : v > 0.75 ? cream : pale), glow: () => 0.14, cloth: tint('goldDeep', 0.4), ord: (v) => 0.6 + 0.3 * v, hold: () => ({ a: BONE.chest })
    });
  }
  return o;
}

interface Sewn { id: HouseId; e: Embroidery; rig: Rig; at: THREE.Vector3 }

export class WhiteHill {
  readonly group = new THREE.Group();
  /** The wheel, and all of what goes with it. */
  readonly clay: ClayRoom;
  /** The cloths out of the square. There is only the one lot of them. */
  private readonly cloths: Stretched;
  private readonly sewn = new Map<HouseId, Sewn>();
  private readonly panes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly smokes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  /** How well each of those has taken. */
  private readonly lit = OVER_THERE.map(() => 0);
  /** And how much of a light there is in all the rest of the windows there. */
  private readonly up = OVER_THERE.map(() => ({ value: 0 }));
  private readonly flame = new Flames(2, 0.2);
  private hung: World | null = null;
  private readonly ball = new THREE.Sphere();
  private readonly glass = new THREE.Frustum();
  private readonly through = new THREE.Matrix4();
  private sees(v: THREE.PerspectiveCamera): THREE.Frustum {
    v.updateMatrixWorld();
    return this.glass.setFromProjectionMatrix(this.through.multiplyMatrices(v.projectionMatrix, v.matrixWorldInverse));
  }
  private readonly p = new V3();

  constructor(made: Things, clay: ClayRoom, cloths: Stretched) {
    this.clay = clay;
    this.cloths = cloths;
    const g = this.group;
    const still = paint({ key: 'still', loose: true, uniforms: { uBrought: BROUGHT } });
    const y = hillY(STONE.x, STONE.z);
    const wheel = clay.scene;
    wheel.position.set(STONE.x, y, STONE.z);
    wheel.rotation.y = STONE.yaw;
    g.add(wheel);
    // Two posts and two props to hold the rack up, and a crook to hang the lantern on.
    const o = empty();
    const oak = { ...timber('timber', 0.8), scale: 3.2 };
    const [hw, hh] = [RACK.wide / 2, RACK.high / 2];
    const out = new V3(Math.sin(RACK.yaw), 0, Math.cos(RACK.yaw));
    const on = (x: number, up: number, z: number): [number, number, number] => {
      const v = new V3(Math.cos(RACK.yaw) * x, 0, -Math.sin(RACK.yaw) * x).addScaledVector(out, z);
      return [RACK.x + v.x, RACK.y + up, RACK.z + v.z];
    };
    for (const m of [-1, 1]) {
      board(o, on(m * (hw - 0.05), -RACK.y - 0.22, -0.075), on(m * (hw - 0.055), hh + 0.13, -0.075), [Math.cos(RACK.yaw), 0, -Math.sin(RACK.yaw)], 0.062, 0.05, oak, { seed: 31 + m, steps: 5 });
      board(o, on(m * (hw - 0.05), -RACK.y - 0.16, -0.62), on(m * (hw - 0.055), hh - 0.02, -0.1), [Math.cos(RACK.yaw), 0, -Math.sin(RACK.yaw)], 0.05, 0.036, oak, { seed: 41 + m, steps: 5 });
    }
    board(o, on(-hw - 0.04, -hh - 0.16, -0.05), on(hw + 0.04, -hh - 0.145, -0.05), [0, 1, 0], 0.06, 0.026, oak, { seed: 51, steps: 5 });
    const [lx, lz, top] = [LANTERN.x, LANTERN.z, LANTERN.y + 1.1];
    pole(o, through([[lx - 0.34, -0.3, lz - 0.3], [lx - 0.33, 0.9, lz - 0.27], [lx - 0.36, 1.75, lz - 0.29], [lx - 0.3, top - 0.02, lz - 0.25], [lx - 0.12, top + 0.09, lz - 0.1], [lx, top + 0.01, lz]]), (u) => 0.027 - 0.011 * u, timber('bark', 1.25), 0, { sides: 8, steps: 24, seed: 9 });
    const legs = geometryOf(pack(o));
    wheel.add(pair(legs, legs, still));
    const stool = pair(geometryOf(made.stool.skin), geometryOf(made.stool.shade), still);
    stool.position.set(STOOL.x, 0, STOOL.z);
    stool.rotation.y = 0.4;
    wheel.add(stool);

    // All of those are dark. There is nobody in them who has got anything to stay up for.
    const glow = new THREE.PlaneGeometry(1, 1);
    const plank = empty();
    board(plank, [-1.0, UNDER_IT.high - 0.03, 0], [1.0, UNDER_IT.high - 0.02, 0.01], [0, 0, 1], 0.36, 0.055, { ...timber('timberPale', 0.62), scale: 3.2 }, { seed: 61, steps: 5 });
    for (const m of [-0.74, 0.74]) board(plank, [m, -0.3, 0], [m, UNDER_IT.high - 0.05, 0], [0, 0, 1], 0.3, 0.07, oak, { seed: 63 + m, steps: 2 });
    const seat = pack(plank);
    OVER_THERE.forEach((p, i) => {
      const roofs: Put[] = [];
      const yaw = Math.PI / 2 + p.turn;
      const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
      for (const [a, b, turn, size] of [[-1.4, 0.2, 0, 1], [-4.5, -7.8, 0.7, 0.86], [-6, 7, -0.5, 0.92]] as const) {
        const [x, z] = [p.x + s * a + c * b, p.z + c * a - s * b];
        roofs.push({ made: made.lowhouse, x, y: hillY(x, z) - 0.05, z, yaw: yaw + turn, size });
      }
      const low = Math.min(...roofs.map((r) => r.y));
      const down = roofs.map((r) => ({ ...r, y: r.y - low }));
      const dark = paint({
        key: 'dark', wall: true, uniforms: { uUp: this.up[i] as THREE.IUniform }, declareFragment: 'uniform float uUp;',
        tint: 'totalEmissiveRadiance += diffuseColor.rgb * vSpot.w * (1.0 - linen) * (uUp - 1.0);',
      });
      const b0 = overThere(i, UNDER_IT.out, UNDER_IT.along);
      const all = pair(geometryOf(merge([...down.map((r) => ({ b: r.made.skin, p: r })), { b: seat, p: { made: made.lowhouse, x: b0.x, y: hillY(b0.x, b0.z) - low, z: b0.z, yaw: b0.yaw } }])), geometryOf(merge([{ b: made.lowhouse.shade, p: down[0] as Put }])), dark, spotsOf(down));
      all.position.y = low;
      g.add(all);
      // The light of it falls out over the step, and a good way up the road.
      const halo = new THREE.Mesh(glow, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uUp: this.up[i] as THREE.IUniform },
        vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy * 2.0; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy * 13.0; gl_Position = projectionMatrix * c; }',
        fragmentShader: 'uniform float uUp; varying vec2 vAt; void main() { float r = length(vAt); float k = pow(max(0.0, 1.0 - r), 2.6); gl_FragColor = vec4(vec3(1.0, 0.5, 0.16) * k * 0.42 * uUp, 1.0); }',
      }));
      lightOf(i, halo.position);
      halo.position.x += 1.4;
      halo.frustumCulled = false;
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 2.1), new THREE.MeshBasicMaterial({ color: '#000' }));
      pane.add(halo);
      halo.position.sub(lightOf(i, pane.position));
      pane.rotation.y = yaw;
      pane.visible = false;
      this.panes.push(pane);
      const pot: Pot = { x: p.x - s * 1.4, y: hillY(p.x, p.z) + 5.1, z: p.z - c * 1.4, much: 1.2 };
      const smoke = chimneySmoke([pot]);
      smoke.visible = false;
      this.smokes.push(smoke);
      g.add(pane, smoke);
    });
    g.add(this.flame.mesh, this.flame.solid);
    g.visible = false;
  }

  /** Somebody has said what it was like. It has got to be sewn before it can be seen, and it is better done one at a time. */
  private house(id: HouseId): Sewn {
    let s = this.sewn.get(id);
    if (s) return s;
    const rig = new Rig([[0, 0, 0]]);
    const h = HOUSES[id];
    const at = new V3(h.x, hillY(h.x, h.z), h.z);
    rig.at(0).makeRotationY(h.yaw).setPosition(at);
    rig.skeleton.update();
    const e = new Embroidery(golden(id), rig.skeleton, SHADE_LAYER, { shadow: true, vast: true });
    e.sheen.value = 0.62;
    e.clear();
    this.group.add(e.group);
    this.sewn.set(id, (s = { id, e, rig, at }));
    return s;
  }
  /** What people have made of whoever hums. */
  private bright: Embroidery | null = null;
  async gild(body: Body, breath: () => Promise<void>): Promise<void> {
    const work = allOver(body.made.far ?? body.made.skin, body.made.rest.joint, BRIGHT);
    let done = work.next();
    while (!done.done) {
      await breath();
      done = work.next();
    }
    await breath();
    this.bright = new Embroidery(winged(done.value, body.made.rest.joint), body.mesh.skeleton, SHADE_LAYER, { shadow: false });
    this.bright.sheen.value = 0.7;
    this.group.add(this.bright.group);
  }
  /** Whether it is that one that is up there; and if it is, nobody is going to see the other. */
  golden(world: World, body: Body, dt: number, eye: THREE.Vector3): boolean {
    const e = this.bright;
    if (!e) return false;
    const on = world.cost?.scene === 'linen' && world.cost.part === 'bell' && world.cost.hands?.marl === 'told' && body.shade.visible;
    if (!on) {
      e.group.visible = false;
      return false;
    }
    e.stand();
    e.update(dt, 1);
    const d = body.pos.distanceTo(eye);
    e.seen(d, 4.5, 1);
    e.ribbon(d > 2.5);
    return true;
  }

  /** For getting the paint ready, before there is any call for it. */
  sample(): void {
    this.house('orrices').e.stand();
  }

  private begin(world: World): void {
    const c = world.cost;
    if (!c) return;
    this.hung = world;
    const { cloths } = this;
    this.group.add(cloths.group);
    cloths.group.visible = true;
    cloths.stand(HUNG.slice(0, c.kept.pieces.length).map((p) => ({ x: p.x, y: hillY(p.x, p.z), z: p.z, yaw: p.yaw })));
    const given = c.kept.given.map((g) => g.part as string);
    cloths.hang(c.kept.pieces, ['all', ...given]);
    this.lit.forEach((_, i) => (this.lit[i] = i < given.length ? 1 : 0));
    this.clay.afresh();
    this.clay.scene.visible = true;
    for (const s of this.sewn.values()) s.e.clear();
  }
  /** What has just been let go of is on its way, and has got there. */
  lights(n: number): void {
    if (n < this.lit.length) this.lit[n] = Math.max(this.lit[n] as number, 0.001);
  }

  update(world: World, dt: number, eye: THREE.Vector3, lent: Lent, views: readonly THREE.PerspectiveCamera[]): boolean {
    const c = world.cost;
    const v = c?.hands;
    const here = c?.scene === 'linen' && !!v && world.first !== null;
    this.group.visible = here;
    if (!here || !c || !v) {
      this.hung = null;
      return false;
    }
    if (this.hung !== world) this.begin(world);
    const t = night.uTime.value;
    // Nobody can be kept waiting while a house is sewn. The first there is of it is while she is being asked.
    const list = v.houses.length ? v.houses : c.part === 'asked' ? plan(c.kept, []) : [];
    const next = list.find((h) => h.how === 'told' && !this.sewn.has(h.id));
    if (next) this.house(next.id);
    for (const s of this.sewn.values()) {
      const h = v.houses.find((q) => q.id === s.id && q.how === 'told');
      const up = h !== undefined && (c.part === 'bell' || (h.at !== null && c.t >= h.at));
      if (!up) {
        s.e.group.visible = false;
        continue;
      }
      s.e.update(dt, 1, 0.24);
      const d = Math.max(1, s.at.distanceTo(eye) - GOLDEN[s.id][0]);
      s.e.seen(d, 13, 0.9);
      s.e.ribbon(d > 4);
      // They are very big, and most of them are behind whoever is looking.
      const [round, tall] = GOLDEN[s.id];
      this.ball.center.set(s.at.x, s.at.y + tall / 2, s.at.z);
      this.ball.radius = Math.hypot(round, tall / 2);
      s.e.thread.visible = views.some((v) => this.sees(v).intersectsSphere(this.ball));
    }
    // From up here it is a light. From over there it is somebody's window.
    let [by, off] = [-1, 30];
    this.panes.forEach((p, i) => {
      const d = p.position.distanceTo(eye);
      if (d < off) [by, off] = [i, d];
    });
    this.lit.forEach((k, i) => {
      if (k > 0) this.lit[i] = Math.min(1, k + dt / 1.6);
      const pane = this.panes[i] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
      const s = smooth(k) * (1 + 0.06 * Math.sin(t * 7 + i * 2) + 0.05 * Math.sin(t * 12.7 + i));
      pane.visible = k > 0 && i !== by;
      (this.up[i] as { value: number }).value = (i === by ? 1.25 : 1.9) * s;
      pane.material.color.setRGB(3.4 * s, 1.55 * s, 0.42 * s);
      const smoke = this.smokes[i] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
      smoke.visible = k > 0.4;
      smoke.material.uniforms.uMuch!.value = smooth((k - 0.4) / 0.6);
    });

    // Once there is a village there isn't any call for a wheel in the middle of it.
    const cleared = c.part === 'bell';
    this.clay.scene.visible = !cleared;
    this.flame.mesh.visible = this.flame.solid.visible = !cleared;
    if (cleared) return true;
    // Somebody has brought a lamp.
    const at = this.clay.at(LANTERN.x, LANTERN.y - WICK, LANTERN.z, this.p);
    const flick = 1 + 0.035 * Math.sin(t * 11.3) + 0.03 * Math.sin(t * 17.9 + 1) + 0.02 * Math.sin(t * 5.1);
    const day = c.part === 'rises' ? 0.7 : 1;
    this.flame.set([{ x: at.x, y: at.y, z: at.z, w: 0.026, h: 0.088, heat: 1, seed: 0.37 }], eye);
    lent.small.at.set(at.x, at.y + 0.16, at.z);
    lent.small.color.set('#ffb765');
    lent.small.power = 3.6 * flick * day;
    lent.small.reach = 8;
    // And round with it, once she has something in her hand to see by it.
    const b = this.clay.round;
    const mix = (x: number, y: number): number => x + (y - x) * b;
    this.clay.at(mix(LANTERN.x + 0.05, -0.62), mix(LANTERN.y + 0.04, 1.13), mix(LANTERN.z + 0.1, 0.6), lent.lamp.at);
    this.clay.at(mix(0.42, 0.05), mix(0.72, 0.76), mix(-0.36, -0.05), lent.lamp.to);
    lent.lamp.color.set('#ffbe74');
    lent.lamp.power = mix(11, 15) * flick * day;
    lent.lamp.reach = 8;
    this.clay.at(0.3, 1.55, 0.72, lent.fire.at);
    lent.fire.color.set('#ffb070');
    lent.fire.power = Math.max(lent.fire.power, 1.7 * b);
    lent.fire.reach = Math.max(lent.fire.reach, 5);
    if (by >= 0) {
      // Out of the window, and over the backs of their heads.
      const p = overThere(by, 0.86, UNDER_IT.along);
      lent.fire.at.set(p.x, hillY(p.x, p.z) + 1.66, p.z);
      lent.fire.color.set('#ffa552');
      lent.fire.power = 8 * (this.up[by] as { value: number }).value;
      lent.fire.reach = 10;
    }
    return true;
  }
}
