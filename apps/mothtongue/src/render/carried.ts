// What there is up at the gap besides rock: a lamb, wherever it has got to; a word that has set off over the top to be
// true somewhere else; and the three things he says about people that a queue will laugh at.

import * as THREE from 'three';
import type { Baked, Made } from '../sculpt/jobs.ts';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { PASS, SEAT, type Upland } from '../sim/gap.ts';
import { gap } from '../sim/upland.ts';
import type { Hero, SimEvent, World } from '../sim/types.ts';
import { clamp, smooth } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { add, leaf, mul, norm, spineOf, sub, tube } from './forms.ts';
import { flock, mothGeometry } from './moths.ts';
import { hash } from './noise.ts';
import { paint } from './paint.ts';
import { mixTint, tint } from './palette.ts';
import { corner, holdsOf } from './pieces.ts';
import { Rig } from './rig.ts';
import { SHADE_LAYER, shadeMat } from './set.ts';
import { Embroidery, Pattern, type Hold, type Rgb } from './stitch.ts';
import { Trail } from './trail.ts';

const V = THREE.Vector3;
const upright = new V(0, 1, 0);

/** Button. */
export class Lamb {
  readonly group = new THREE.Group();
  private readonly stood: THREE.Mesh;
  private readonly held: THREE.Mesh;
  private readonly at = new V();
  private readonly other = new V();
  private readonly turn = new THREE.Quaternion();
  private readonly tip = new THREE.Quaternion();
  private readonly one = new V(1, 1, 1);
  private cry = 0;
  private yaw = 0;
  private t = 0;

  constructor(made: Record<ThingName, Made>) {
    const mat = paint({ key: 'still', loose: true });
    const make = (name: ThingName): THREE.Mesh => {
      const m = new THREE.Mesh(geometryOf(made[name].skin), mat);
      const under = new THREE.Mesh(geometryOf(made[name].shade), shadeMat);
      under.castShadow = true;
      under.layers.set(SHADE_LAYER);
      m.receiveShadow = true;
      m.add(under);
      m.matrixAutoUpdate = false;
      m.visible = false;
      this.group.add(m);
      return m;
    };
    this.stood = make('lamb');
    this.held = make('lambheld');
  }

  event(e: SimEvent): void {
    if (e.type === 'giant' && (e.act === 'bleat' || e.act === 'lamb' || e.act === 'palm' || e.act === 'home')) this.cry = 1;
  }

  /** `them` is whoever could be carrying her, and `his` is the hand she might be in instead. */
  update(world: World, them: readonly Body[], his: Body | null, dt: number): void {
    const up = world.upland;
    this.stood.visible = this.held.visible = false;
    if (!up) return;
    this.t += dt;
    this.cry = Math.max(0, this.cry - dt * 1.4);
    const l = up.loads.find((q) => q.id === 'lamb');
    if (!l) return;
    const t = this.t;
    // She is never quite still, and never quite in time with anybody.
    const shake = 0.05 * Math.sin(t * 9.3) * (0.25 + this.cry) + 0.12 * this.cry * Math.sin(t * 31);
    const put = (m: THREE.Mesh, p: THREE.Vector3, yaw: number, roll: number, big = 1): void => {
      m.visible = true;
      m.matrix.compose(p, this.turn.setFromAxisAngle(upright, yaw).multiply(this.tip.setFromEuler(new THREE.Euler(0.06 * this.cry, 0, roll))), this.one.setScalar(big));
      m.matrixWorldNeedsUpdate = true;
    };
    const who = up.lamb === 'borne' ? world.heroes.findIndex((h) => h.arms === 'lamb') : -1;
    const by = them[who];
    if (up.lamb === 'borne' && by) {
      const [a, b] = [by.joint(BONE.handL, this.at), by.joint(BONE.handR, this.other)];
      const roll = clamp((a.y - b.y) * 1.2, -0.4, 0.4);
      a.add(b).multiplyScalar(0.5);
      const h = world.heroes[who] as Hero;
      a.y += h.state === 'offer' ? 0.05 : -0.015;
      a.x += Math.sin(by.yaw) * 0.05;
      a.z += Math.cos(by.yaw) * 0.05;
      put(this.held, a, by.yaw, roll + shake * 0.6);
      return;
    }
    if (up.lamb === 'palm' && his) {
      // In the middle of a hand that has been a fist for thirty years.
      const p = his.point(BONE.handL, 0.6, 0.512, 0.11, this.at);
      // On top of it, whichever way up it is.
      p.y = Math.max(p.y, his.joint(BONE.handL, this.other).y) + 0.034 * his.size + 0.02 * Math.sin(t * 2.1);
      put(this.stood, p, gapwards + 0.35 * Math.sin(t * 0.6), shake);
      return;
    }
    if (up.lamb === 'home' || l.mode === 'flies') {
      put(this.held, this.at.set(l.pos.x, l.pos.y, l.pos.z), l.mode === 'flies' ? l.yaw : this.yaw, shake * 0.6 + (l.mode === 'flies' ? 0.4 * Math.sin(t * 7) : 0));
      return;
    }
    put(this.stood, this.at.set(l.pos.x, l.pos.y, l.pos.z), l.yaw + 0.25 * Math.sin(t * 0.7), shake * 0.5);
  }

  /** Which way whoever has her now is facing. */
  toward(yaw: number): void {
    this.yaw = yaw;
  }
}
const gapwards = Math.atan2(gap(-1, 0).x - gap(0, 0).x, gap(-1, 0).z - gap(0, 0).z);

// ---------------------------------------------------------------- the word

const LONG = 8.4;

/** Out of a drover's mouth, once round his ear, and away over the hill to a town where nobody has any reason to doubt it. */
export class Away {
  readonly group = new THREE.Group();
  private readonly trail = new Trail();
  private readonly moth: THREE.InstancedMesh;
  private way: THREE.CatmullRomCurve3 | null = null;
  private readonly at = new V();
  private readonly then = new V();
  private readonly m = new THREE.Matrix4();

  constructor() {
    this.moth = flock(mothGeometry(), 0, 1);
    this.moth.visible = false;
    this.group.add(this.trail.group, this.moth);
  }

  clear(): void {
    this.trail.clear();
    this.moth.visible = false;
    this.way = null;
  }

  update(world: World, dt: number): void {
    const it = world.upland?.moth;
    if (!it) {
      if (this.way) this.clear();
      return;
    }
    const f = it.from;
    this.way ??= new THREE.CatmullRomCurve3(
      [[f.x, f.y, f.z] as const, [f.x + 0.3, f.y + 0.9, f.z + 0.4] as const].map(([x, y, z]) => new V(x, y, z)).concat(
        ([[-5, -0.8, 3.2], [-1.6, 2.2, 6.3], [1.4, 1.6, 7.6], [0.6, -1.4, 7.2], [-1.4, -0.6, 7.9], [3, 1.6, 8.8], [16, 1, 8.4], [40, -3, 9], [84, -14, 13]] as const).map(([s, q, y]) => new V(gap(SEAT.s + s, SEAT.q + q).x, PASS + y, gap(SEAT.s + s, SEAT.q + q).z)),
      ),
      false,
      'centripetal',
    );
    const u = clamp(it.t / LONG, 0, 1);
    const k = 0.62 * smooth(u) + 0.38 * u;
    const flit = (t: number): number => 0.1 * Math.sin(t * 11) + 0.06 * Math.sin(t * 17.3);
    this.way.getPoint(k, this.at);
    this.way.getPoint(Math.min(1, k + 0.012), this.then);
    this.at.y += flit(it.t);
    this.at.x += flit(it.t + 3) * 0.6;
    const there = smooth(it.t / 0.3) * (1 - smooth((u - 0.93) / 0.07));
    const size = 0.34 * there;
    const yaw = Math.atan2(this.then.x - this.at.x, this.then.z - this.at.z);
    this.moth.setMatrixAt(0, this.m.compose(this.at, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.25, yaw, 0.2 * Math.sin(it.t * 5), 'YXZ')), new V(size, size, size)));
    this.moth.instanceMatrix.needsUpdate = true;
    this.moth.visible = size > 0.01;
    this.trail.update(dt, this.at, there, 0.4);
  }
}

// ---------------------------------------------------------------- "YOUR FEET ARE ON THE WRONG LEGS."

/** Two shoes' worth of label, each of them on the other one. */
function wrongFeet(like: Baked): Pattern {
  const o = new Pattern();
  const holds = holdsOf(like);
  const LETTER: Record<'L' | 'R', readonly (readonly [number, number])[]> = {
    L: [[-0.26, 0.42], [-0.26, 0.0], [-0.26, -0.42], [0.02, -0.42], [0.3, -0.42]],
    R: [[-0.26, -0.42], [-0.26, 0.0], [-0.26, 0.42], [0.1, 0.42], [0.28, 0.24], [0.1, 0.04], [-0.24, 0.02], [0.04, -0.18], [0.3, -0.42]],
  };
  for (const [bone, m, said] of [[BONE.footL, 1, 'R'], [BONE.footR, -1, 'L']] as const) {
    // The back of a heel, and the top of a toe.
    let [back, up] = [9, 0];
    for (let i = 0; i < holds.length; i++) {
      if ((holds[i] as Hold).a !== bone) continue;
      const p = corner(like.position, i);
      if (Math.abs(p[1] - 0.09) < 0.025) back = Math.min(back, p[2]);
      if (Math.abs(p[2] - 0.1) < 0.02) up = Math.max(up, p[1]);
    }
    const hold: Hold = { a: bone };
    for (const [c, u, n, big] of [
      [[m * 0.094, 0.1, back - 0.004] as P3, [0, 1, -0.05] as P3, [0, 0.05, -1] as P3, 0.072],
      [[m * 0.1, up + 0.006, 0.1] as P3, [0, 0.12, 1] as P3, [0, 1, -0.12] as P3, 0.07],
    ] as const) {
      const [y, z] = [norm(u), norm(n)];
      const x = norm([y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]]);
      const at = (a: number, b: number, off = 0): P3 => add(add(add(c, x, a * big), y, b * big), z, off);
      leaf(o, {
        ...spineOf([at(0, -0.92), at(0, 0), at(0, 0.92)], z),
        wide: (v) => big * (0.62 + 0.3 * Math.sqrt(Math.max(0, 1 - (v * 2 - 1) ** 2))),
        cup: 0.12,
        gap: 0.0125,
        len: 0.05,
        slant: 0.1,
        color: () => tint('oatPale', 1.1),
        glow: () => 0.14,
        cloth: tint('madderDeep', 0.6),
        ord: (v) => 0.2 + 0.3 * v,
        hold: () => hold,
        flutter: () => 0.02,
        edge: tint('madderBright', 1.2),
        edgeWidth: 0.014,
      });
      const line = LETTER[said];
      for (let i = 0; i + 1 < line.length; i++) {
        const [[ax, ay], [bx, by]] = [line[i], line[i + 1]] as [readonly [number, number], readonly [number, number]];
        const [a, b] = [at(ax, ay, 0.013), at(bx, by, 0.013)];
        for (const s of [0.25, 0.75]) o.stitch(add(a, sub(b, a), s), mul(sub(b, a), 0.62), z, 0.019, tint('madderBright', 1.05), 0.2, 0.6 + 0.02 * i, hold);
      }
    }
  }
  return o;
}

// ---------------------------------------------------------------- "THERE'S NOTHING OF HER."

/** Somebody has taken her in, everywhere, with whatever thread there was. */
function takenIn(like: Baked): Pattern {
  const o = new Pattern();
  const holds = holdsOf(like);
  const I = like.index;
  const BODY = new Set<number>([BONE.hips, BONE.spine, BONE.chest, BONE.coatFL, BONE.coatFR, BONE.coatBL, BONE.coatBR]);
  const [white, red] = [tint('oatPale', 1.25), tint('madderBright', 1.15)];
  const TAU = Math.PI * 2;
  const seen = new Set<string>();
  const cut = (value: (p: P3) => number, every: number, along: (p: P3) => number, many: number, dye: Rgb): void => {
    for (let t = 0; t < I.length; t += 3) {
      const ids = [I[t] as number, I[t + 1] as number, I[t + 2] as number] as const;
      if (ids.some((i) => !BODY.has((holds[i] as Hold).a))) continue;
      const ps = ids.map((i) => corner(like.position, i)) as [P3, P3, P3];
      const vs = ps.map(value) as [number, number, number];
      if (Math.max(...vs) - Math.min(...vs) > every * 2) continue;
      for (let k = Math.ceil(Math.min(...vs) / every); k * every < Math.max(...vs); k++) {
        const y = k * every;
        const ends: P3[] = [];
        for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) if (vs[a] <= y !== vs[b] <= y) ends.push(add(ps[a], sub(ps[b], ps[a]), (y - vs[a]) / (vs[b] - vs[a])));
        const [e0, e1] = ends;
        if (!e0 || !e1) continue;
        const [f0, f1] = [along(e0) * many, along(e1) * many];
        if (Math.abs(f1 - f0) > many * 0.5) continue;
        for (let j = Math.ceil(Math.min(f0, f1)); j < Math.max(f0, f1); j++) {
          const name = `${dye === red ? 'r' : 'w'}${k}:${j}`;
          if (seen.has(name)) continue;
          seen.add(name);
          const p = add(e0, sub(e1, e0), (j - f0) / (f1 - f0 || 1));
          const n = norm(add(add(corner(like.normal, ids[0]), corner(like.normal, ids[1])), corner(like.normal, ids[2])));
          o.stitch(add(p, n, 0.011), mul(norm(sub(e1, e0)), 0.052), n, 0.0125, dye, 0.22, 0.1 + 0.8 * hash(k * 7 + j * 3), holds[ids[0]] as Hold);
        }
      }
    }
  };
  // Round and round, and up and down.
  cut((p) => p[1] - 0.02, 0.17, (p) => Math.atan2(p[0], p[2]) / TAU + 0.5, 15, white);
  cut((p) => Math.atan2(p[0], p[2]) / TAU + 0.53, 1 / 9, (p) => p[1] / 0.09 / 40, 40, red);
  return o;
}

// ---------------------------------------------------------------- "THAT'S NOT A BELL. THAT'S A SPOON."

/** For porridge, for a family, in a hurry. As long as what she had, and up is the end that goes in the pot. */
function spoon(): Pattern {
  const o = new Pattern();
  const wood = mixTint('timberPale', 'gold', 0.35, 1.2);
  const dark = tint('bark', 0.7);
  const path = (u: number): P3 => [0.02 * Math.sin(u * 3), -0.42 + 0.98 * u, 0.012 * Math.sin(u * 5)];
  tube(o, {
    path,
    length: 0.98,
    radius: (v) => 0.026 - 0.007 * Math.sin(v * Math.PI) + 0.012 * smooth((v - 0.86) / 0.14),
    gap: 0.0115,
    len: 0.085,
    spiral: 0.5,
    color: (_a, v) => ((v * 9) % 1 < 0.2 && v < 0.42 ? tint('madderBright', 1.1) : wood),
    glow: 0.14,
    cloth: dark,
    ord: (v) => 0.1 + 0.4 * v,
    hold: () => ({ a: 0 }),
    up: [0, 0, 1],
    guides: false,
  });
  for (const side of [1, -1]) {
    // A bowl has an inside and an outside, and the one is only the other pushed.
    leaf(o, {
      ...spineOf([[0, 0.52, -0.012 * side], [0, 0.68, -0.05 + 0.006 * side], [0, 0.86, -0.012 + 0.01 * side]], [0, 0, side]),
      wide: (v) => 0.03 + 0.1 * Math.sin(Math.PI * Math.min(1, 0.06 + v * 0.93)) ** 0.75,
      cup: side * 0.42,
      gap: 0.0125,
      len: 0.08,
      slant: 0.12,
      color: (u, v) => (side > 0 && Math.hypot(u * 0.9, (v - 0.52) * 1.7) < 0.62 ? tint('oatPale', 1.05) : wood),
      glow: () => 0.14,
      cloth: dark,
      ord: (v) => 0.5 + 0.4 * v,
      hold: () => ({ a: 0 }),
      flutter: () => 0.012,
      edge: mixTint('timberPale', 'gold', 0.2, 1.45),
      edgeWidth: 0.018,
    });
  }
  return o;
}

const HOW = { feet: wrongFeet, small: takenIn } as const;

/** Whatever he has said about her that somebody laughed at. It isn't true for long. */
export class Rudeness {
  readonly group = new THREE.Group();
  private readonly rig = new Rig([[0, 0, 0]]);
  private readonly body: Body;
  private readonly made: Record<'feet' | 'small' | 'spoon', Embroidery>;

  constructor(body: Body, layer: number) {
    const { made } = body;
    this.body = body;
    const sew = (p: Pattern, s: THREE.Skeleton): Embroidery => {
      const e = new Embroidery(p, s, layer, { shadow: false });
      e.shade.visible = false;
      e.fly.value = 0.3;
      this.group.add(e.group);
      return e;
    };
    this.made = { feet: sew(HOW.feet(made.skin), body.mesh.skeleton), small: sew(HOW.small(made.skin), body.mesh.skeleton), spoon: sew(spoon(), this.rig.skeleton) };
  }

  clear(): void {
    for (const e of Object.values(this.made)) e.clear();
    this.body.turnout = 0;
  }

  update(world: World, h: Hero, dt: number): void {
    this.rig.at(0).copy(this.body.held);
    for (const [id, e] of Object.entries(this.made)) {
      const on = world.upland !== null && h.curse?.id === id && world.t < h.curse.until;
      e.update(dt, on ? 1 : 0, 2.6, 1.1);
      e.group.visible = e.cover > 0.004;
    }
    this.body.turnout = this.made.feet.cover;
  }
}

/** Which way she is looking, whoever has got the lamb. */
export const nurse = (world: World): { yaw: number } | undefined => ((world.upland as Upland | null)?.lamb === 'home' ? world.country?.souls.find((s) => s.key === 'nettle') : undefined);
