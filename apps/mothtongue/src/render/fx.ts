// Everything that flies about. What is really there is paint, clay and cotton wool; what they only
// believe is thread.

import * as THREE from 'three';
import { BONE, coatBones } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import { PLACE, ground as field } from '../sim/bonfire.ts';
import type { Blow, Hero, SimEvent, World } from '../sim/types.ts';
import { bodyBy } from '../sim/powers.ts';
import { HEARD, WAKE } from '../sim/step.ts';
import { clamp, lerp, offWay, smooth } from '../sim/vec.ts';
import type { FolkActor, HeroActor } from './act.ts';
import type { Floss } from './floss.ts';
import { FRONT, THREAD, flameFront, ripple } from './forms.ts';
import { landY } from '../sim/lie.ts';
import { DOOR, SQUARE, inTown } from '../sim/valley.ts';
import { HUNG, UNDER_IT, goes, overThere } from '../sim/linen.ts';
import { Moths } from './moths.ts';
import { hash } from './noise.ts';
import { AIR, AIRS, night } from './paint.ts';
import { tint, type Tint } from './palette.ts';
import { Puffs } from './puffs.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { Embroidery, Pattern, SATIN, her, type Rgb } from './stitch.ts';
import { Stroke } from './stroke.ts';

const V = THREE.Vector3;

/** What comes out of each of them. */
// Everybody is stuffed with fleece, and there is a little of what they have on in it. Never the red: nobody bleeds here.
const COATS: readonly Tint[] = ['indigo', 'linen', 'sage', 'bark', 'oatDark', 'indigo', 'oatDark', 'oatDark', 'timber', 'stone', 'timber', 'moss', 'goldDeep'];

interface Wave {
  rig: Rig;
  e: Embroidery;
  t: number;
  b: Blow | null;
  k: number;
}

interface Ripple {
  rig: Rig;
  e: Embroidery;
  t: number;
  at: THREE.Vector3;
  r: number;
}

/** The clank itself, going out across the field: one ring, painted with a dry brush. */
class Rings {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly list = Array.from({ length: 4 }, () => ({ at: new V(), t: 9, r: 9, life: 0.7 }));
  private readonly attr = new THREE.InstancedBufferAttribute(new Float32Array(16), 4);

  constructor() {
    const g = new THREE.BufferGeometry();
    const p: number[] = [];
    const idx: number[] = [];
    const n = 72;
    for (let i = 0; i <= n; i++) for (let k = 0; k < 4; k++) p.push((i / n) * Math.PI * 2, k / 3, 0);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++) {
        const a = i * 4 + k;
        idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4);
      }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    g.setAttribute('aRing', this.attr);
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uStuff: night.uStuff, ...AIRS, uPale: { value: new THREE.Vector3(...tint('oatPale', 0.9)) }, ...her },
        vertexShader: /* glsl */ `
attribute vec4 aRing;
varying vec3 vAt;
varying vec3 vLit;
${AIR}
${SATIN}
void main() {
  float r = aRing.x - (1.0 - position.y) * aRing.z;
  vec3 home = instanceMatrix[3].xyz;
  float a = position.x;
  vec3 p = home + vec3(sin(a) * r, 0.04 + 0.09 * position.y * (1.0 - aRing.y), cos(a) * r);
  // Close enough to the lie of the land.
  p.y += 0.16 * sin(p.x * 0.23 + 1.1) * cos(p.z * 0.2 - 0.4) + 0.07 * sin(p.x * 0.51 - p.z * 0.37) - 0.03;
  vAt = vec3(a * r, position.y, aRing.y);
  vec3 v = normalize(cameraPosition - p);
  vLit = satin(p, vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), v, vec3(1.0), 0.0) + 0.05;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
        fragmentShader: /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
uniform vec3 uPale;
varying vec3 vAt;
varying vec3 vLit;
void main() {
  float hair = clamp((texture(uStuff, vec3(vAt.x * 0.11, vAt.y * 0.8, 3.0)).z - 0.55) * 1.8 + 0.55, 0.0, 1.0);
  float blot = texture(uStuff, vec3(vAt.x * 0.13, vAt.y * 0.2 + 0.3, 7.0)).z;
  float across = smoothstep(0.0, 1.0, vAt.y) * smoothstep(1.0, 0.92, vAt.y);
  float wet = (1.0 - vAt.z) * 1.02 - 0.1;
  if (hair * 0.55 + blot * 0.45 > wet * across) discard;
  gl_FragColor = vec4(uPale * vLit * (0.5 + 0.35 * hair) * (1.0 - 0.45 * vAt.z), 1.0);
}`,
      }),
      4,
    );
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(GOLD_LAYER);
    this.mesh.visible = false;
  }

  /** A picture is being taken from the height of somebody's eyes, and from there a ring on the ground is only a stripe. */
  hidden = false;

  start(x: number, y: number, z: number, r: number, life = 0.7): void {
    const o = [...this.list].sort((a, b) => b.t / b.life - a.t / a.life)[0];
    if (!o) return;
    o.at.set(x, y, z);
    o.t = 0;
    o.r = r;
    o.life = life;
  }

  update(dt: number): void {
    let any = false;
    const m = new THREE.Matrix4();
    this.list.forEach((o, i) => {
      o.t += dt;
      const u = Math.min(1, o.t / o.life);
      if (u < 1) any = true;
      const r = o.r * (1 - (1 - u) ** 2.6);
      this.attr.setXYZW(i, 0.35 + r, u, 0.25 + 1.5 * u, 0);
      this.mesh.setMatrixAt(i, u < 1 ? m.makeTranslation(o.at.x, o.at.y, o.at.z) : m.makeTranslation(0, -900, 0));
    });
    this.attr.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = any && !this.hidden;
  }
}

/** A bootlace, crossed five times down the back of the coat. It is all that is holding it together. Nobody told it to anybody: it is brown. */
function seam(points: readonly P3[]): Pattern {
  const o = new Pattern();
  const red = tint('bark', 0.62);
  const dark = tint('bark', 0.4);
  points.forEach((p, i) => {
    // The bottom one goes first.
    const from = (points.length - 1 - i) / points.length;
    const b = { a: i };
    const n: P3 = [0, 0.1, -1];
    for (let k = 0; k < 2; k++)
      for (const s of [1, -1]) o.stitch([p[0], p[1] + k * 0.014, p[2] - 0.001 - 0.005 * (s > 0 ? 1 : 0)], [0.105 * s, 0.062, 0], n, 0.0165, k ? dark : red, 0.02, from + 0.02 + 0.13 * hash(i * 4 + k * 2 + s), b);
  });
  return o;
}

/** Where the cloth has got to under each of them. Whoever is wearing it has sat down, or is halfway up a wall, and none of her bones is there. */
class Eyelets {
  readonly rig: Rig;
  private readonly body: HeroActor['body'];
  /** The middle of each, and a little to either side of it, and what each of those is fast to. */
  private readonly spots: { p: P3; to: (readonly [bone: number, share: number])[] }[][];
  private readonly flat: THREE.Matrix4[] = [];
  private readonly far: number[] = [];
  private readonly now: THREE.Vector3[][];

  constructor(body: HeroActor['body'], points: readonly P3[]) {
    this.body = body;
    this.rig = new Rig(points);
    const share = coatBones(body.made.frame, 0.5);
    this.spots = points.map(([x, y, z]) =>
      [0, 0.045, -0.045].map((d) => {
        const to: (readonly [number, number])[] = [];
        share(x + d, y, z, (bone, w) => w > 0.004 && to.push([bone, w]));
        const all = to.reduce((s, [, w]) => s + w, 0);
        return { p: [x + d, y, z] as const, to: to.map(([b, w]) => [b, w / all] as const) };
      }),
    );
    this.now = this.spots.map((l) => l.map(({ p }) => new V(...p)));
    points.forEach((_, i) => {
      this.flat.push(this.lie(i, new THREE.Matrix4()).transpose());
      this.far.push(E2.length());
    });
  }

  /** Which way the cloth faces there, and which way is up it: and that is as long as it was, unless it has been sat on. */
  private lie(i: number, out: THREE.Matrix4): THREE.Matrix4 {
    const { now } = this;
    const [, a, b] = now[i] as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const x = E1.copy(a).sub(b).normalize();
    const y = E2.copy((now[Math.max(0, i - 1)] as THREE.Vector3[])[0] as THREE.Vector3).sub((now[Math.min(now.length - 1, i + 1)] as THREE.Vector3[])[0] as THREE.Vector3);
    y.addScaledVector(x, -y.dot(x));
    const l = y.length();
    E3.crossVectors(x, y).normalize();
    const was = this.far[i];
    y.multiplyScalar(was ? clamp(l / was, 0.35, 1.15) / l : 1 / l);
    out.makeBasis(x, y, E3);
    if (!was) y.setLength(l);
    return out;
  }

  update(): void {
    this.spots.forEach((l, i) =>
      l.forEach(({ p, to }, k) => {
        const at = ((this.now[i] as THREE.Vector3[])[k] as THREE.Vector3).set(0, 0, 0);
        for (const [b, w] of to) at.addScaledVector(this.body.point(b, p[0], p[1], p[2], E4), w);
      }),
    );
    this.now.forEach((l, i) => {
      this.lie(i, this.rig.at(i)).multiply(this.flat[i] as THREE.Matrix4).setPosition(l[0] as THREE.Vector3);
    });
  }
}
const [E1, E2, E3, E4] = [new V(), new V(), new V(), new V()];

/** How many moths there are in one breath. */
const SWARM = 15;

export class Fx {
  /** How high the ground is, wherever this is. */
  private lie: (x: number, z: number) => number = field;
  readonly group = new THREE.Group();
  readonly puffs = new Puffs();
  readonly rings = new Rings();
  readonly strokes: Stroke[] = [];
  readonly moths: Moths;
  private readonly waves: Wave[] = [];
  private readonly ripples = new Map<string, Ripple[]>();
  private readonly seams: Embroidery[] = [];
  private readonly eyelets: Eyelets[] = [];
  private readonly floss: Floss;
  private readonly heroes: HeroActor[];
  private readonly folk: FolkActor[];
  /** Where there is somebody asleep, soonest woken first. */
  private readonly windows: readonly THREE.Vector3[];
  /** What he has let out of his mouth, and how far it has got. */
  /** How long since something was let go of in a kitchen. */
  private indoors = 9;
  private readonly flights: { t: number; take: number; wait: number; size: number; seed: number; legs: THREE.Vector3[]; lift?: number; calm?: number }[] = [];
  private flown = 0;
  private trail = 0;
  /** Somebody else who is her, and hits like it. */
  rival: { a: HeroActor; stroke: Stroke } | null = null;
  /** 0 to 1: how near each of them is to coming apart. For the edges of the picture. */
  readonly linen = [0, 0];
  private readonly flinch = [0, 0];

  constructor(floss: Floss, heroes: HeroActor[], folk: FolkActor[], points: readonly P3[], windows: readonly THREE.Vector3[]) {
    this.windows = windows;
    this.floss = floss;
    this.heroes = heroes;
    this.folk = folk;
    this.moths = new Moths([
      { x: PLACE.lantern.x, y: 0.75, z: PLACE.lantern.z, r: 0.75 },
      { x: 0, y: 3.1, z: 0, r: 2.6 },
      { x: PLACE.brazier.x, y: 1.9, z: PLACE.brazier.z, r: 1 },
    ]);
    this.group.add(this.puffs.group, this.rings.mesh, this.moths.mesh);
    const front = flameFront();
    for (let i = 0; i < 2; i++) {
      const rig = new Rig(Array.from({ length: FRONT }, (): P3 => [0, 0, 0]));
      const e = this.hide(new Embroidery(front, rig.skeleton, GOLD_LAYER, { shadow: false }));
      e.sheen.value = 0.25;
      this.waves.push({ rig, e, t: 9, b: null, k: 1 });
    }
    const make = (name: string, c: readonly Rgb[], glow: number, n: number, air = false): void => {
      const p = ripple(c, glow, air);
      this.ripples.set(
        name,
        Array.from({ length: n }, () => {
          const rig = new Rig([[0, 0, 0]]);
          const e = this.hide(new Embroidery(p, rig.skeleton, GOLD_LAYER, { shadow: false }));
          return { rig, e, t: 9, at: new V(), r: 1 };
        }),
      );
    };
    make('giant', THREAD.giant, 0.4, 2);
    make('wings', THREAD.wings, 0.3, 2, true);
    make('iron', THREAD.iron, 0.14, 2);
    make('water', THREAD.water, 0.3, 2);
    for (const h of heroes) this.add(h, points);
  }

  /** Somebody else who can be hit, and hit back. `points`: where their coat laces up. */
  add(h: HeroActor, points: readonly P3[]): void {
    const stroke = new Stroke();
    this.strokes.push(stroke);
    const e = new Eyelets(h.body, points);
    this.eyelets.push(e);
    const s = new Embroidery(seam(points), e.rig.skeleton, GOLD_LAYER, { shadow: false });
    s.shade.visible = false;
    s.fly.value = 0.7;
    s.free.value = 1;
    this.seams.push(s);
    this.group.add(s.group, stroke.mesh);
  }

  /** And somebody who can be hit all day, and comes to no harm by it. */
  other(a: HeroActor): void {
    const stroke = new Stroke();
    this.rival = { a, stroke };
    this.group.add(stroke.mesh);
  }

  /** The same instant, for somebody who is standing somewhere else. `thin`: how much of each of them there isn't, from there. */
  face(eye: THREE.Vector3, thin: readonly number[]): void {
    this.puffs.update(0, eye);
    for (const w of this.waves) if (w.b) this.fan(w, w.b, eye);
    this.seams.forEach((s, i) => {
      if (s.cover > 0) s.group.visible = (this.heroes[i]?.body.shade.visible ?? false) && (thin[i] ?? 0) < 0.45;
    });
  }

  /** Every tongue of it, turned to whoever is looking. */
  private fan(w: (typeof this.waves)[number], b: Blow, cam: THREE.Vector3): void {
    const at = new V();
    const front = clamp((w.t - 0.09) * 15, 0, b.reach);
    for (let i = 0; i < FRONT; i++) {
      const a = b.yaw + b.spread * 0.94 * ((i / (FRONT - 1)) * 2 - 1) + 0.05 * Math.sin(w.t * 9 + i);
      const r = 0.5 + front * (0.8 + 0.22 * hash(i + b.id));
      const u = smooth(clamp(w.t / 0.26, 0, 1));
      const s = w.k * (0.35 + 0.85 * u) * (0.85 + 0.4 * hash(i * 3 + b.id)) * (1 + 0.09 * Math.sin(w.t * 26 + i * 2));
      const x = b.x + Math.sin(a) * r;
      const z = b.z + Math.cos(a) * r;
      // They are the same from both sides, so they may as well be seen.
      w.rig.at(i).makeRotationY(Math.atan2(cam.x - x, cam.z - z)).scale(at.set(s, s * (1.08 - 0.3 * clamp((w.t - 0.5) / 0.6, 0, 1)), s)).setPosition(x, Math.max(this.lie(x, z), b.y - 0.4), z);
    }
    w.e.seen(Math.hypot(b.x + Math.sin(b.yaw) * front - cam.x, b.y - cam.y, b.z + Math.cos(b.yaw) * front - cam.z), 8);
  }

  private hide(e: Embroidery): Embroidery {
    e.shade.visible = false;
    e.thread.layers.set(GOLD_LAYER);
    e.cloth.layers.set(GOLD_LAYER);
    this.group.add(e.group);
    return e;
  }

  private wave(b: Blow): void {
    const w = [...this.waves].sort((a, c) => c.t - a.t)[0];
    if (!w) return;
    w.b = { ...b };
    w.t = 0;
    w.k = clamp(b.reach / 7, 0.5, 1.2);
    w.e.clear();
  }

  private ripple(name: string, x: number, z: number, r: number): void {
    const o = [...(this.ripples.get(name) ?? [])].sort((a, c) => c.t - a.t)[0];
    if (!o) return;
    o.t = 0;
    o.r = r;
    o.at.set(x, this.lie(x, z) + 0.03, z);
    o.e.clear();
  }

  /** A star of thread where something that isn't there has hit somebody who thinks it is. */
  private star(p: THREE.Vector3, colors: readonly Rgb[], n: number, size: number): void {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + hash(i + p.x) * 0.8;
      const el = (hash(i * 3 + p.z) - 0.35) * 1.5;
      const d = new V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
      const l = size * (0.7 + 0.7 * hash(i * 7 + p.x));
      let t = 0;
      this.floss.add({
        width: 0.026,
        color: colors[i % colors.length] as Rgb,
        glow: 0.75,
        loose: 0.06,
        live: (s, dt) => {
          t += dt;
          const go = 1 - (1 - clamp(t / 0.24, 0, 1)) ** 3;
          s.a.copy(p).addScaledVector(d, 0.08);
          s.b.copy(p).addScaledVector(d, l);
          s.b.y -= t * t * 1.6;
          s.c.lerpVectors(s.a, s.b, 0.5);
          s.c.y += 0.05;
          s.head = go;
          s.tail = smooth(clamp((t - 0.08) / 0.3, 0, 1));
          s.loose = 0.06 + t;
          return t < 0.4;
        },
      });
    }
  }

  /** A wingbeat: a cone of pale threads rolling outwards. */
  private gust(b: Blow, colors: readonly Rgb[] = THREAD.wings, many = 20, shake = 0.22): void {
    const at = new V(b.x, b.y + 1.1, b.z);
    for (let i = 0; i < many; i++) {
      const a = b.yaw + (hash(i * 3 + b.id) - 0.5) * 2 * b.spread;
      const y = (hash(i * 5 + b.id) - 0.45) * 1.7;
      const far = b.reach * (0.75 + 0.4 * hash(i * 7));
      const curl = (hash(i * 11) - 0.5) * 0.9;
      const long = 0.7 + 1.1 * hash(i * 13);
      let t = -0.1 - 0.12 * hash(i);
      this.floss.add({
        width: 0.02,
        color: colors[i % 3] as Rgb,
        glow: 0.28,
        loose: 0.3,
        head: 0,
        live: (s, dt) => {
          t += dt;
          const u = clamp(t / 0.42, 0, 1);
          const r = 0.7 + far * (1 - (1 - u) ** 1.7);
          const put = (o: THREE.Vector3, back: number): void => {
            const q = Math.max(0.5, r - back);
            const w = a + curl * (q / far) ** 2;
            o.set(at.x + Math.sin(w) * q, at.y + y * (0.4 + (0.6 * q) / far) + shake * Math.sin(q * 2.2 + i), at.z + Math.cos(w) * q);
          };
          put(s.a, long);
          put(s.b, 0);
          put(s.c, long * 0.5);
          s.head = t > 0 ? 1 : 0;
          s.tail = smooth(clamp((t - 0.3) / 0.26, 0, 1));
          return t < 0.6;
        },
      });
    }
  }

  private chest(id: number): THREE.Vector3 {
    const f = this.folk[id];
    return f ? f.body.joint(BONE.chest, new V()) : new V();
  }

  /** One of hers that has been let go of, on its way to somewhere that hadn't got one. It takes a good few to carry it. */
  private carried(world: World, i: number, k: number): void {
    const at = HUNG[i % HUNG.length] as (typeof HUNG)[number];
    const a = new V(at.x, world.ground(at.x, at.z) + 1.3, at.z);
    const { there, ends } = goes(k);
    const over = (out: number, along: number, up: number): THREE.Vector3 => {
      const p = overThere(k, out, along);
      return new V(p.x, world.ground(p.x, p.z) + up, p.z);
    };
    for (let j = 0; j < 17; j++) {
      const h = (n: number): number => hash(j * 13 + n * 7 + k * 101);
      const from = a.clone().add(new V((h(1) - 0.5) * 1.5, (h(2) - 0.5) * 1.3, (h(3) - 0.5) * 1.5));
      const b = over(4, UNDER_IT.along + 1.5 * (h(4) - 0.5), 1.8 + 0.8 * h(5));
      const mid = (u: number): THREE.Vector3 => from.clone().lerp(b, u).add(new V((h(6) - 0.5) * 9, 2 + 26 * u * (1 - u) + 5 * (h(7) - 0.5), (h(8) - 0.5) * 12));
      // Once they have got there they go round the window, the way they do.
      const round = Array.from({ length: 6 }, (_, n) => over(0.95 + 0.9 * h(20 + n), UNDER_IT.along + 2 * (h(30 + n) - 0.5), 1.25 + 0.95 * h(40 + n)));
      this.flights.push({ t: 0, take: ends - 0.2 + 1.6 * h(9), wait: 0.15 + 0.9 * h(10), size: 0.075 + 0.05 * h(11), seed: h(12), legs: [from, from.clone().add(new V(0, 0.35, 0)), from.clone().add(new V(0, 0.9, 0)), mid(0.16), mid(0.5), mid(0.84), b, ...round], lift: Math.max(0.7, there * 0.24), calm: 0.3 });
    }
  }

  /** Somebody has said what it was. Everybody that had been told anything else has got it to let go of, and there is only the one way it can go. */
  private letGo(world: World, at: { x: number; y: number; z: number }): void {
    const [dx, dz] = [-71.1 - at.x, -88 - at.z];
    const d = Math.hypot(dx, dz);
    const [ux, uz] = d > 24 ? [dx / d, dz / d] : [0.635, 0.7725];
    const all = [...(world.first?.souls ?? world.country?.souls ?? []), ...world.people].filter((s) => s.pos.x !== at.x && Math.hypot(s.pos.x - at.x, s.pos.z - at.z) < 7).slice(0, 5);
    const out = (from: THREE.Vector3, on: number, off: number, up: number): THREE.Vector3 => new V(from.x + ux * on - uz * off, at.y + up, from.z + uz * on + ux * off);
    for (let j = 0; j < 38; j++) {
      const h = (n: number): number => hash(j * 17 + n * 5 + 811);
      // One in two of them is off whoever it was that said it.
      const p = j % 2 || !all.length ? at : (all[j % all.length] as (typeof all)[number]).pos;
      const from = new V(p.x + (h(1) - 0.5) * 0.5, p.y + 0.9 + 0.5 * h(2), p.z + (h(3) - 0.5) * 0.5);
      const w = (h(4) - 0.5) * 2;
      this.flights.push({
        t: 0, take: 4.6 + 1.6 * h(9), wait: 0.05 + 1.1 * h(10), size: 0.075 + 0.06 * h(11), seed: h(12), lift: 0.9 + 0.7 * h(13), calm: 0.5,
        legs: [from, from.clone().add(new V((h(5) - 0.5) * 0.5, 0.45, (h(6) - 0.5) * 0.5)), from.clone().add(new V((h(7) - 0.5) * 1.2, 1.1 + 0.5 * h(8), (h(9) - 0.5) * 1.2)), out(from, 2.5, w, 2.7 + h(14)), out(from, 7, w * 1.4, 4.2 + 1.3 * h(15)), out(from, 15, w * 2.4, 7 + 2 * h(16)), out(from, 34, w * 4, 12 + 3 * h(17))],
      });
    }
  }

  event(world: World, e: SimEvent): void {
    this.lie = world.ground;
    if (e.type === 'cost' && e.act === 'aloud' && world.cost?.visit) this.letGo(world, world.cost.visit.at);
    if (e.type === 'cost' && e.act === 'given') this.carried(world, e.n ?? 0, (world.cost?.kept.given.length ?? 1) - 1);
    const P = this.puffs;
    const hero = 'hero' in e && typeof e.hero === 'number' ? bodyBy(world, e.hero) : undefined;
    const person = 'who' in e && typeof e.who === 'number' ? world.people.find((p) => p.id === e.who) : undefined;
    switch (e.type) {
      case 'clank':
        if (hero) {
          const a = hero.id === world.rival?.id ? this.rival?.a : this.heroes[hero.id];
          const at = a ? a.tip : hero.pos;
          this.rings.start(hero.pos.x, hero.pos.y, hero.pos.z, 11, 0.75);
          P.ring(at.x, hero.pos.y, at.z, 9, 3.4, 0.11, { life: 0.5 });
        }
        break;
      case 'hit': {
        const c = COATS[e.who] ?? 'oatDark';
        const p = this.chest(e.who);
        const dx = p.x - (hero?.pos.x ?? p.x);
        const dz = p.z - (hero?.pos.z ?? p.z);
        const l = Math.hypot(dx, dz) || 1;
        // Wool comes out of people when you hit them.
        for (let i = 0; i < (e.heavy ? 9 : 6); i++) {
          const s = 1.2 + 2.6 * hash(i * 3 + e.x);
          P.tuft(e.x, e.y, e.z, { v: [(dx / l) * s + (hash(i + 2) - 0.5) * 2.4, 0.6 + 1.6 * hash(i + 5), (dz / l) * s + (hash(i + 8) - 0.5) * 2.4], size: 0.06 + 0.07 * hash(i), life: 0.5, color: i % 3 === 1 ? c : i % 2 ? 'oat' : 'linen', lighter: 1.3, fall: 2.4, drag: 2.2 });
        }
        if (e.heavy) P.ring(e.x, this.lie(e.x, e.z), e.z, 8, 2.8, 0.14);
        break;
      }
      case 'raise':
        break;
      case 'hurt':
        if (hero) {
          if (hero.id < 2) this.flinch[hero.id] = 1;
          for (let i = 0; i < 9; i++) {
            const a = hash(i + hero.pos.x) * 6.28;
            P.tuft(hero.pos.x, hero.pos.y + 0.9 + 0.4 * hash(i + 3), hero.pos.z, { v: [Math.sin(a) * 2.4, 1 + hash(i) * 1.4, Math.cos(a) * 2.4], size: 0.08 + 0.06 * hash(i + 1), life: 0.6, color: i % 3 ? 'oat' : 'linen', lighter: 1.2, fall: 2.6, drag: 2 });
          }
        }
        break;
      case 'duel':
        // Nobody bleeds. A certain amount of oatmeal comes off.
        if (e.act === 'knock' && hero) {
          const hard = (e.n ?? 0) > 0;
          P.ring(hero.pos.x, hero.pos.y, hero.pos.z, hard ? 11 : 6, hard ? 3 : 1.9, hard ? 0.13 : 0.09);
          for (let i = 0; i < (hard ? 13 : 8); i++) {
            const a = hash(i + hero.pos.x) * 6.28;
            P.tuft(hero.pos.x, hero.pos.y + 0.9 + 0.4 * hash(i + 3), hero.pos.z, { v: [Math.sin(a) * 2.2, 0.9 + hash(i) * 1.5, Math.cos(a) * 2.2], size: 0.05 + 0.05 * hash(i + 7), life: 0.8, color: i % 3 ? 'oatPale' : 'oatDark' });
          }
        }
        break;
      case 'heave':
      case 'door': {
        // A house gives a little before she does.
        // What was a good plain door has got out into leaf; or has gone up in value.
        if (e.type === 'door' && (e.act === 'leaf' || e.act === 'gilt')) {
          for (let i = 0; i < 22; i++) {
            const k = i * 5 + world.t * 11;
            const p = inTown(DOOR.u - 0.16, DOOR.v + (hash(k) - 0.5) * 0.9);
            const w = inTown(DOOR.u - 0.16, DOOR.v);
            P.tuft(p.x, SQUARE + 0.4 + 1.4 * hash(k + 1), p.z, { v: [(p.x - w.x) * 1.6 - 0.5 * hash(k + 2), 0.5 + 0.9 * hash(k + 3), (p.z - w.z) * 1.6 - 0.4 * hash(k + 4)], size: 0.04 + 0.05 * hash(k + 5), life: 1.1, color: e.act === 'gilt' ? (i % 3 ? 'gold' : 'goldPale') : i % 4 ? 'moss' : 'sage', lighter: e.act === 'gilt' ? 1.3 : 1.2, fall: 3.2 });
          }
          break;
        }
        if (e.type === 'door' && e.act !== 'jam' && e.act !== 'free') break;
        const many = e.type === 'heave' ? 10 : e.act === 'free' ? 26 : 15;
        for (let i = 0; i < many; i++) {
          const k = i * 7 + world.t * 13;
          const side = hash(k) > 0.5 ? 1 : -1;
          const top = hash(k + 1) > 0.6;
          const out = hash(k + 2) > 0.45 ? -0.2 : 0.22;
          const p = inTown(DOOR.u + out, DOOR.v + side * (top ? hash(k + 3) * 0.5 : 0.5 + 0.12 * hash(k + 3)));
          const y = SQUARE + (top ? DOOR.high + 0.06 : 0.7 + hash(k + 4) * 1.1);
          const v = inTown(DOOR.u + out * 4, DOOR.v + side * 0.4 * hash(k + 5));
          const w = inTown(DOOR.u, DOOR.v);
          if (i % 3 === 0) P.puff(p.x, y, p.z, { v: [(v.x - w.x) * 0.5, -0.1, (v.z - w.z) * 0.5], size: 0.14 + 0.1 * hash(k + 6), life: 0.8, color: 'lime', lighter: 1.1 });
          else P.tuft(p.x, y, p.z, { v: [v.x - w.x, 0.3 + hash(k + 7) * 0.7, v.z - w.z], size: 0.035 + 0.05 * hash(k + 8), life: 0.75, color: i % 5 === 1 ? 'oatDark' : 'lime', lighter: 1.15, fall: 5.5, drag: 0.5, chaff: true });
        }
        break;
      }
      case 'fall':
        if (hero) P.ring(hero.pos.x, hero.pos.y, hero.pos.z, 10, 2.2, 0.18);
        break;
      case 'land':
        if (hero && e.speed > 5) {
          P.ring(hero.pos.x, hero.pos.y, hero.pos.z, e.speed > 10 ? 13 : 6, 1.2 + e.speed * 0.17, 0.08 + e.speed * 0.006);
          if (hero.cry?.id === 'wings' && e.speed > 9) this.ripple('wings', hero.pos.x, hero.pos.z, 2.4);
        }
        break;
      case 'dodge':
        if (hero) for (let i = 0; i < 5; i++) P.puff(hero.pos.x, hero.pos.y + 0.08, hero.pos.z, { v: [-Math.sin(hero.aim) * 1.6 + (hash(i) - 0.5) * 1.5, 0.4, -Math.cos(hero.aim) * 1.6 + (hash(i + 4) - 0.5) * 1.5], size: 0.12, life: 0.5 });
        break;
      case 'jump':
        if (hero) P.ring(hero.pos.x, hero.pos.y, hero.pos.z, e.big ? 12 : 4, e.big ? 3 : 1.1, e.big ? 0.17 : 0.08);
        if (hero && e.big) this.ripple('wings', hero.pos.x, hero.pos.z, 2.2);
        break;
      case 'step':
        if (e.who === 'hero') {
          const h = world.heroes[e.id];
          if (h && Math.hypot(h.vel.x, h.vel.z) > 4) P.puff(h.pos.x, h.pos.y + 0.05, h.pos.z, { v: [-h.vel.x * 0.12, 0.35, -h.vel.z * 0.12], size: 0.075, life: 0.42 });
        }
        break;
      case 'thump':
        if (person) P.ring(person.pos.x, person.pos.y, person.pos.z, 7, 1.9, 0.13);
        break;
      case 'rout':
        if (person) P.ring(person.pos.x, person.pos.y, person.pos.z, 5, 1.6, 0.13, { r: 0.3 });
        break;
      case 'topple': {
        const p = world.props.find((q) => q.id === e.prop);
        if (p && p.shape !== 'sky') P.ring(p.x, p.y, p.z, 9, 2, 0.14, { color: 'stone' });
        break;
      }
      case 'break': {
        const s = PLACE.scythes;
        for (let i = 0; i < 16; i++) P.tuft(s.x + (hash(i) - 0.5) * 2, this.lie(s.x, s.z) + 0.5 + hash(i + 3), s.z + (hash(i + 5) - 0.5), { v: [(hash(i + 7) - 0.5) * 5, 2 + hash(i + 9) * 2, (hash(i + 11) - 0.5) * 5], size: 0.09, life: 0.8, color: i % 2 ? 'timberPale' : 'hay', fall: 5, drag: 1.4, chaff: true });
        break;
      }
      case 'slam':
        P.ring(e.x, this.lie(e.x, e.z), e.z, 22, 5.2, 0.26, { r: 0.6, life: 0.8 });
        this.ripple('giant', e.x, e.z, e.r * 1.25);
        this.rings.start(e.x, this.lie(e.x, e.z), e.z, e.r * 2.2, 0.55);
        break;
      case 'giant':
        if (e.act === 'slap' && e.x !== undefined && e.z !== undefined) {
          const [y, r] = [this.lie(e.x, e.z), e.n ?? 2];
          P.ring(e.x, y, e.z, 30, 3.6 + 1.7 * r, 0.2 + 0.09 * r, { r: 0.55 * r, life: 1.05 });
          P.ring(e.x, y, e.z, 14, 1.6 + r, 0.3 + 0.1 * r, { r: 0.8 * r, life: 1.5, color: 'earth' });
          this.ripple('giant', e.x, e.z, r * 1.7);
          this.rings.start(e.x, y, e.z, r * 3, 0.6);
        }
        break;
      case 'power': {
        const b = hero ? world.blows.findLast((q) => q.hero === hero.id) : undefined;
        if (e.act === 'wave' && b) this.wave(b);
        if (e.act === 'gust' && b) this.gust(b);
        if (e.act === 'wail' && b) this.gust(b, THREAD.ghost, 34, 0.55);
        if (e.act === 'stamp' && hero) {
          P.ring(hero.pos.x, hero.pos.y, hero.pos.z, 18, 4.4, 0.22, { r: 0.5, life: 0.75 });
          this.ripple('iron', hero.pos.x, hero.pos.z, (b?.reach ?? 3) * 1.05);
          this.rings.start(hero.pos.x, hero.pos.y, hero.pos.z, (b?.reach ?? 3) * 1.7, 0.5);
        }
        if (e.act === 'ripple' && hero) {
          this.ripple('water', hero.pos.x, hero.pos.z, (b?.reach ?? 4) * 1.05);
          this.rings.start(hero.pos.x, hero.pos.y, hero.pos.z, (b?.reach ?? 4) * 1.4, 0.6);
        }
        if (e.act === 'both' && hero) for (const m of [1, -1]) this.star(new V(hero.pos.x + Math.sin(hero.yaw) * 1.1 * m, hero.pos.y + 1.05, hero.pos.z + Math.cos(hero.yaw) * 1.1 * m), THREAD.twin, 9, 0.8);
        // It went in one side of her and out at the other, and brought some of her with it.
        if (e.act === 'through' && hero) this.star(new V(hero.pos.x, hero.pos.y + 0.95, hero.pos.z), THREAD.ghost, 12, 0.95);
        if (e.act === 'clang' && hero) this.star(new V(hero.pos.x + Math.sin(hero.yaw) * 0.3, hero.pos.y + 1.15, hero.pos.z + Math.cos(hero.yaw) * 0.3), THREAD.iron, 11, 0.6);
        if (e.act === 'burst' && hero) this.star(new V(hero.pos.x, hero.pos.y + 1, hero.pos.z), THREAD.crows, 14, 1.3);
        if (e.act === 'charge' && hero) P.ring(hero.pos.x, hero.pos.y, hero.pos.z, 8, 2.4, 0.16);
        if (e.act === 'stoop' && hero) this.rings.start(hero.pos.x, hero.pos.y, hero.pos.z, 3, 0.4);
        break;
      }
      case 'blow': {
        const h = world.heroes.find((q) => q.cry);
        if (person && h?.cry) this.star(this.chest(e.who), THREAD[h.cry.id], h.cry.id === 'giant' ? 10 : 7, h.cry.id === 'giant' ? 1.1 : 0.75);
        break;
      }
      case 'jostle':
        if (person) P.ring(person.pos.x, person.pos.y, person.pos.z, 4, 1.4, 0.09);
        break;
      case 'cut': {
        // That is the last of it. It went out at the door, and nobody ran after it.
        const a = hero && this.heroes[hero.id];
        if (!hero || !a) break;
        // From between the two hands of whoever it was.
        const by = world.country?.souls.find((q) => q.id === e.who);
        const from = a.body.joint(BONE.chest, new V());
        if (by) from.lerp(new V(by.pos.x, from.y, by.pos.z), 0.55);
        this.indoors = 0;
        const out = world.upland || !world.country?.open ? { x: Math.sin(hero.yaw), z: Math.cos(hero.yaw) } : null;
        const legs = [from.clone(), from.clone().add(new V(0.05, 0.12, 0.04)), from.clone().setY(hero.pos.y + 1.24)];
        const go = (x: number, up: number, z: number): void => void legs.push(new V(x, hero.pos.y + up, z));
        if (out) for (const [d, up] of [[2.4, 2.1], [6, 4.4], [13, 9], [26, 17]] as const) go(hero.pos.x + out.x * d, up, hero.pos.z + out.z * d);
        else
          for (const [u, v, up] of [[DOOR.u + 0.6, DOOR.v + 0.05, 1.3], [DOOR.u - 0.8, DOOR.v, 1.42], [DOOR.u - 3.2, DOOR.v - 0.8, 2.5], [-3, -5, 9], [-9, -16, 19]] as const) {
            const p = inTown(u, v);
            go(p.x, up, p.z);
          }
        this.flights.push({ t: 0, take: 7.2, wait: 0.62, size: 0.12, seed: hash(world.seed + 7), legs, lift: 1.9, calm: 0.16 });
        // And whatever it was hanging by.
        for (let i = 0; i < 15; i++) {
          const w = hash(i + 41) * Math.PI * 2;
          const gold = i % 3 === 0;
          let t = -0.42 - 0.5 * hash(i * 3 + 2);
          const root = from.clone().add(new V((hash(i * 5) - 0.5) * 0.2, 0.1 - 0.4 * hash(i * 7), (hash(i * 9) - 0.5) * 0.2));
          const v = new V(Math.sin(w) * 0.35, 0.5 + 0.7 * hash(i + 11), Math.cos(w) * 0.35);
          const long = 0.05 + 0.08 * hash(i + 3);
          this.floss.add({
            width: 0.008, color: tint(gold ? 'gold' : i % 2 ? 'madder' : 'oat', 1), glow: gold ? 0.3 : 0.12, loose: 0.5, head: 0,
            live: (s, dt) => {
              t += dt;
              s.head = t > 0 ? 1 : 0;
              if (t <= 0) return true;
              v.y -= 1.5 * dt;
              v.multiplyScalar(Math.exp(-dt * 0.9));
              root.addScaledVector(v, dt);
              root.y = Math.max(root.y, hero.pos.y + 0.02);
              const turn = w + t * 2.6;
              s.a.set(root.x + Math.sin(turn) * long, root.y + 0.03 * Math.cos(t * 5 + i), root.z + Math.cos(turn) * long);
              s.b.set(root.x - Math.sin(turn) * long, root.y, root.z - Math.cos(turn) * long);
              s.c.copy(root).setY(root.y + 0.03);
              s.tail = smooth(clamp((t - 2.6) / 0.8, 0, 1));
              return t < 3.4;
            },
          });
        }
        break;
      }
      case 'moth': {
        const f = this.folk[e.who];
        const from = f ? f.body.joint(BONE.jaw, new V()) : new V();
        const { road } = world;
        const inside = Math.hypot(from.x, from.z) < world.radius - 1;
        const begin = inside ? 0 : Math.min(road.length - 8, Math.floor(offWay(road, from.x, from.z).i) + 4);
        // Round his head once, up over the wall, and then down on the town, faster than any man can run.
        for (let k = 0; k < SWARM; k++) {
          const i = this.flown++;
          const lane = k === 0 ? 0 : 1;
          const a = i * 2.4;
          const legs = [from.clone(), from.clone().add(new V(Math.sin(a) * 0.5, 0.55, Math.cos(a) * 0.5)), from.clone().add(new V(Math.sin(a + 2.2) * 0.75, 1.25, Math.cos(a + 2.2) * 0.75))];
          const home = this.windows[i % this.windows.length] as THREE.Vector3;
          const high = 8.5 + 3.5 * (hash(i * 11) - 0.4) * lane;
          const wide = (hash(i * 7) - 0.5) * 6 * lane;
          for (let n = 1; n <= 5; n++) {
            const u = n / 6;
            const p = road[Math.floor(lerp(begin, road.length - 12, u ** 1.15))] as { x: number; z: number };
            const over = Math.sin(Math.PI * u ** 0.72);
            legs.push(new V(p.x + wide * over, Math.max(landY(p.x, p.z) + 2.4, lerp(from.y + 1, home.y + 1.6, u) + high * over), p.z - wide * 0.8 * over));
          }
          legs.push(home.clone().add(new V(0, 1.6, 0)), home.clone());
          // The first of them gets there when the town hears it. After that they come as they come.
          const take = this.flown <= SWARM && k === 0 ? (world.ending === 'dead' ? WAKE.heard : HEARD) - world.phaseT : 4.9 + hash(i + 3) * 1.2 - 0.04 * begin;
          this.flights.push({ t: 0, take: Math.max(1.6, take), wait: k * 0.06, size: k === 0 ? 0.2 : 0.09 + 0.07 * hash(i + 5), seed: hash(i + 9), legs });
        }
        break;
      }
      default:
    }
  }

  /** `dt` is the world's time; `real` everybody else's. */
  update(world: World, dt: number, real: number, cam: THREE.Vector3): void {
    this.puffs.update(dt, cam);
    this.rings.update(real);
    if (this.indoors < 9 && (this.indoors += real) < 9) this.moths.nearer(0.3, 0.7);
    else this.moths.nearer(2, 4.6);
    this.moths.follow(world.upland !== null);
    this.moths.update(real);
    const at = new V();
    for (const w of this.waves) {
      w.t += dt;
      const b = w.b;
      if (!b) continue;
      w.e.update(dt, w.t < 0.46 ? 1 : 0, 12, 2.9, 1.7);
      this.fan(w, b, cam);
      if (w.t > 0.6 && !w.e.group.visible) w.b = null;
    }
    for (const list of this.ripples.values())
      for (const o of list) {
        o.t += dt;
        if (o.t > 3) continue;
        const u = 1 - (1 - clamp(o.t / 0.34, 0, 1)) ** 2.6;
        const s = o.r * (0.25 + 0.85 * u);
        o.rig.at(0).makeRotationY(o.at.x + u * 0.12).scale(at.set(s, 0.5 + s * 0.5, s)).setPosition(o.at.x, o.at.y, o.at.z);
        o.e.update(dt, o.t < 0.3 ? 1 : 0, 9, 1.7);
      }
    this.heroes.forEach((a, i) => {
      const h = world.heroes[i] as Hero | undefined;
      const stroke = this.strokes[i];
      if (!stroke) return;
      if (!h) {
        // They have gone home.
        stroke.clear();
        this.seams[i]?.clear();
        return;
      }
      stroke.update(Math.max(dt, real * 0.5), a.swinging > 0 && h.freeze <= 0, a.neck, a.tip);
      const s = this.seams[i];
      if (s) {
        this.eyelets[i]?.update();
        s.update(real, h.stitches / 5 + (h.stitches >= 5 ? 0.02 : 0), 2, 6);
        s.group.visible = s.group.visible && a.body.mesh.visible && a.thin < 0.45;
      }
      // Kicking up the field when there is a lot of her.
      this.trail += dt;
      if (h.state === 'charge' && this.trail > 0.045) {
        this.trail = 0;
        for (const q of [1, -1]) {
            const j = hash(world.clock * 3 + q) - 0.5;
            const side = 0.24 * q + j * 0.5;
            this.puffs.puff(h.pos.x + Math.cos(h.yaw) * side, h.pos.y + 0.08, h.pos.z - Math.sin(h.yaw) * side, { v: [-Math.sin(h.yaw) * 1.4 + j * 2.4, 0.5 + 0.9 * hash(world.clock + q), -Math.cos(h.yaw) * 1.4 - j * 1.8], size: 0.11 + 0.13 * hash(world.clock * 7 + q), life: 0.55 });
          }
      }
    });
    if (this.rival) {
      const { a, stroke } = this.rival;
      if (world.rival) stroke.update(Math.max(dt, real * 0.5), a.swinging > 0 && world.rival.freeze <= 0, a.neck, a.tip);
      else stroke.clear();
    }
    this.linen.forEach((was, i) => {
      const h = world.heroes[i];
      const flinch = (this.flinch[i] = Math.max(0, (this.flinch[i] as number) - real * 2.2));
      const thin = h ? ([1.25, 0.56, 0.27, 0.08, 0, 0][h.stitches] ?? 0) : 0;
      // Once it is all over it draws back off her again, to let them be seen deciding what happened.
      const want = world.ending === 'dead' ? (world.phaseT < 0.3 ? 1.35 : 0.2 * (1 - clamp((world.phaseT - WAKE.home) / 2, 0, 1))) : h && (h.state === 'down' || h.stitches === 0) ? 1.35 : thin;
      this.linen[i] = was + (want + 0.35 * flinch - was) * (1 - Math.exp(-real * (want > was ? 7 : 2.4)));
    });

    const own = this.moths.own;
    this.flights.forEach((f, slot) => {
      if (slot >= own.length) return;
      f.t += real;
      const t = f.t - f.wait;
      if (t < 0 || t > f.take) {
        own[slot] = null;
        return;
      }
      // Slowly at first, so that everybody sees it.
      const last = f.legs.length - 1;
      const lift = f.lift ?? Math.min(1.15, f.take * 0.3);
      const u = t < lift ? (t / lift) * 2 : 2 + ((t - lift) / (f.take - lift)) ** 1.25 * (last - 2);
      const k = Math.min(last - 0.001, u);
      const i = Math.floor(k);
      const q = k - i;
      const g = (j: number): THREE.Vector3 => f.legs[Math.max(0, Math.min(last, j))] as THREE.Vector3;
      const c = (x0: number, x1: number, x2: number, x3: number): number => 0.5 * (2 * x1 + (x2 - x0) * q + (2 * x0 - 5 * x1 + 4 * x2 - x3) * q * q + (3 * x1 - x0 - 3 * x2 + x3) * q * q * q);
      const p = new V(c(g(i - 1).x, g(i).x, g(i + 1).x, g(i + 2).x), c(g(i - 1).y, g(i).y, g(i + 1).y, g(i + 2).y), c(g(i - 1).z, g(i).z, g(i + 1).z, g(i + 2).z));
      const wander = (0.1 + 0.5 * smooth(t / 3) * smooth((f.take - t) / 0.7)) * (f.calm === undefined ? 1 : lerp(f.calm, 1, smooth((t - 4) / 2)));
      p.y += wander * Math.sin(t * 5.3 + f.seed * 20);
      p.x += wander * Math.sin(t * 3.1 + f.seed * 40);
      const m = own[slot] ?? { pos: p.clone(), yaw: 0, size: f.size };
      const v = p.clone().sub(m.pos);
      if (v.lengthSq() > 1e-7) m.yaw = Math.atan2(v.x, v.z);
      m.pos.copy(p);
      m.size = f.size * lerp(0.35, 1, clamp(t * 2.4, 0, 1)) * (1 + 0.55 * smooth(t / 2.5));
      own[slot] = m;
    });
  }

  /** Where the story has got to, if it is on its way. */
  get story(): THREE.Vector3 | null {
    return this.moths.own[0]?.pos ?? null;
  }

  clear(): void {
    this.puffs.clear();
    this.flights.length = 0;
    this.flown = 0;
    this.moths.own.fill(null);
    for (const w of this.waves) {
      w.e.clear();
      w.b = null;
    }
    for (const l of this.ripples.values()) for (const o of l) o.e.clear();
    for (const s of this.strokes) s.clear();
    for (const s of this.seams) s.clear();
    this.linen.fill(0);
    this.flinch.fill(0);
  }
}
