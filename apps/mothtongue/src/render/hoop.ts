// The stitched picture: what the nearest believer would see from where they are standing. It is taken
// from their own eyes, with the same Glimpse that will judge the pose, and then sewn.

import * as THREE from 'three';
import { preview } from '../sim/belief.ts';
import { eyeOf } from '../sim/knots.ts';
import { TOO_FAR } from '../sim/glimpse.ts';
import type { CryId, Hero, Person, World } from '../sim/types.ts';
import { clamp, flat, forward, smooth } from '../sim/vec.ts';
import { night } from './paint.ts';
import { GOLD_LAYER } from './set.ts';
import { BEHIND, type Told } from './told.ts';

const V = THREE.Vector3;
const SIZE = 208;

/** How many metres of the world go into the picture, and how high its middle is. */
const FRAME: Record<CryId | 'none', readonly [number, number]> = {
  fire: [3.5, 1.45],
  wings: [4.6, 1.75],
  horns: [3.5, 1.65],
  giant: [9.6, 3.95],
  arms: [3.7, 1.55],
  crows: [3.8, 1.5],
  none: [2.7, 1.1],
};

/** What is behind her in the picture, when night won't do: lantern light on a wall, and the sky the birds went up into. */
const GROUND: Partial<Record<CryId | 'none', readonly [number, number, number, number]>> = {
  giant: [0.8, 0.46, 0.14, 1],
  crows: [0.5, 0.56, 0.68, 1],
};

const VERT = /* glsl */ `
varying vec2 vAt;
varying vec3 vN;
void main() {
  vAt = position.xy / 0.5;
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Long and short satin stitch, laid in offset rows that lean a little with the light and dark of the
// thing being drawn, each thread one colour from end to end.
const FRAG = /* glsl */ `
uniform sampler2D uPic;
uniform highp sampler2D uFar;
uniform vec4 uHer;
uniform vec4 uGround;
uniform vec4 uEyes;
uniform float uRows;
uniform float uDone;
uniform float uLift;
uniform float uBare;
varying vec2 vAt;
varying vec3 vN;
float rand(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float depthAt(vec2 at) {
  float z = texture2D(uFar, clamp(at, -0.99, 0.99) * 0.5 + 0.5).x * 2.0 - 1.0;
  return 2.0 * uHer.x * uHer.y / (uHer.y + uHer.x - z * (uHer.y - uHer.x));
}
vec3 pick(vec2 at, vec2 along) {
  vec3 c = vec3(0.0);
  float near = 1e5;
  for (int i = -1; i <= 1; i++) {
    vec2 q = at + along * float(i) * 0.33;
    c += min(texture2D(uPic, clamp(q, -0.99, 0.99) * 0.5 + 0.5).rgb, vec3(4.0));
    near = min(near, depthAt(q));
  }
  c /= 3.0;
  // Everybody draws the thing they saw, and hardly bothers with the rest. Behind her it goes to indigo.
  float back = smoothstep(uHer.z, uHer.w, near);
  float m = max(c.r, max(c.g, c.b));
  float v = m / (m + 0.24) * 1.24;
  vec3 hue = c / max(m, 1e-3);
  hue = mix(vec3(dot(hue, vec3(0.33))), hue, 1.12);
  vec3 dull = mix(vec3(0.06, 0.085, 0.2), vec3(0.16, 0.2, 0.36), v);
  // Or to something plain and bright, if what they saw was dark.
  dull = mix(dull, uGround.rgb * mix(0.34, 1.0, clamp(0.72 + 0.3 * v - 0.62 * dot(at, at), 0.0, 1.0)), uGround.a);
  vec3 lit = max(vec3(0.0), hue) * floor(v * 8.0 + 0.5) / 8.0;
  // A line of dark thread round her, where the picture steps back.
  float step = 0.0;
  vec2 e = vec2(1.5 / 104.0, 0.0);
  float here = depthAt(at);
  step = max(max(depthAt(at + e.xy) - here, depthAt(at - e.xy) - here), max(depthAt(at + e.yx) - here, depthAt(at - e.yx) - here));
  float edge = smoothstep(0.7, 1.4, step) * (1.0 - smoothstep(uHer.z - 0.2, uHer.z + 0.4, here));
  vec3 out3 = mix(lit, mix(dull, lit, smoothstep(0.62, 0.95, v) * (1.0 - uGround.a)), back);
  return mix(out3, vec3(0.012, 0.012, 0.028), edge * 0.85);
}
void main() {
  float r = length(vAt);
  if (r > 1.0) discard;
  float k = 0.16;
  // Threads run a little uphill.
  vec2 q = mat2(cos(k), sin(k), -sin(k), cos(k)) * vAt;
  vec2 g = vec2(q.x, q.y) * uRows * 0.5;
  float row = floor(g.y);
  float across = fract(g.y) * 2.0 - 1.0;
  float len = 2.7;
  float shift = rand(vec2(row, 3.0)) + 0.5 * mod(row, 2.0);
  float x = g.x / len + shift;
  float cell = floor(x);
  float along = fract(x);
  vec2 mid = vec2((cell + 0.5 - shift) * len, row + 0.5) / (uRows * 0.5);
  mid = mat2(cos(k), -sin(k), sin(k), cos(k)) * mid;
  float who = rand(vec2(cell, row));
  float round = 1.0 - across * across;
  float ends = smoothstep(0.0, 0.1, along) * smoothstep(1.0, 0.9, along);
  float bow = 4.0 * along * (1.0 - along);
  vec3 cloth = vec3(0.028, 0.03, 0.06) * (0.7 + 0.5 * sin(vAt.x * 260.0) * sin(vAt.y * 260.0));
  vec2 run = mat2(cos(k), -sin(k), sin(k), cos(k)) * vec2(len * 0.8 / (uRows * 0.5), 0.0);
  vec3 thread = pick(mid, run) * (0.9 + 0.2 * who);
  float ply = 0.93 + 0.12 * sin((along * 5.0 + across * 0.7) * 6.283);
  float sheen = pow(max(0.0, 1.0 - abs(across - 0.28) * 1.5), 3.0) * bow;
  thread = thread * (0.32 + 0.78 * round * ends) * ply + (thread * 0.55 + 0.03) * sheen * 0.6;
  // It is worked from the middle outwards, and comes undone the other way.
  float order = r * 0.62 + who * 0.36;
  float there = step(order, uDone * 1.02) * smoothstep(0.02, 0.2, ends * round);
  vec3 c = mix(cloth, thread, there);
  c *= 1.0 - 0.45 * (1.0 - uBare) * smoothstep(0.82, 1.0, r);
  // Two knots, sewn on last, looking back.
  for (int i = 0; i < 2; i++) {
    vec2 to = (vAt - (i == 0 ? uEyes.xy : uEyes.zw)) / 0.036;
    float d = length(to);
    float turns = 0.82 + 0.26 * sin(atan(to.y, to.x) * 2.0 - d * 8.0 + float(i) * 2.0);
    vec3 knot = vec3(1.3, 1.0, 0.36) * (0.3 + 0.9 * sqrt(max(0.0, 1.0 - d * d))) * turns;
    float sewn = step(0.55, uDone);
    c = mix(c * (1.0 - 0.75 * sewn * smoothstep(1.9, 1.0, d)), knot, sewn * smoothstep(1.0, 0.85, d));
  }
  if (uBare > 0.5) {
    // Straight on to the linen: no cloth of its own, and a cord round the edge when it is finished.
    float turn = atan(vAt.y, vAt.x) / 6.2831853;
    float rim = smoothstep(0.945, 0.955, r);
    if (rim < 0.5 && order > uDone * 1.02) discard;
    if (rim >= 0.5 && fract(turn + 0.25) > uDone * 1.3 - 0.3) discard;
    float lay = sin((turn * 118.0 + (r - 0.97) * 9.0) * 6.2831853);
    float over = 1.0 - pow(abs(r - 0.972) / 0.028, 2.0);
    vec3 cord = mix(vec3(0.03, 0.035, 0.09), vec3(0.11, 0.14, 0.32), 0.5 + 0.5 * lay) * (0.35 + 0.65 * max(0.0, over));
    c = mix(c, cord, rim);
  }
  gl_FragColor = vec4(c * uLift, 1.0);
}`;

const sheet = (n = SIZE): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(n, n, THREE.UnsignedIntType) });

const satin = (from: THREE.WebGLRenderTarget): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uPic: { value: from.texture }, uFar: { value: from.depthTexture }, uHer: { value: new THREE.Vector4(0.4, 260, 9.2, 12.5) }, uGround: { value: new THREE.Vector4() }, uEyes: { value: new THREE.Vector4(9, 9, 9, 9) }, uRows: { value: 52 }, uDone: { value: 0 }, uLift: { value: 1 }, uBare: { value: 0 } },
  });

/** One picture taken out of the hoop and kept. */
export interface Keepsake {
  mesh: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  dispose: () => void;
}

export class Hoop {
  readonly group = new THREE.Group();
  readonly cam = new THREE.PerspectiveCamera(20, 1, 0.4, 260);
  private readonly target = sheet();
  private readonly pic: THREE.ShaderMaterial;
  readonly at = new V();
  /** What it shows, and whose eyes it is. */
  cry: CryId | null = null;
  who: Person | null = null;
  private out = 0;
  private big = 0;
  private side = 1;
  private done = 0;
  private since = 9;
  private fresh = true;
  private pop = 0;
  private readonly wide = { m: 3, y: 1.2 };
  private boil = -1;
  /** A scrap of cloth pinned to the bottom of it, with the key that rings the Tongue. */
  private readonly tag = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 4), new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.35 }));
  private tagOn = false;
  /** The wall her shadow falls on. Nobody who has seen a giant remembers a wall. */
  wall: THREE.Object3D | null = null;

  constructor(wood: THREE.Mesh) {
    wood.layers.set(GOLD_LAYER);
    // It is always held up to the light.
    const bake = wood.geometry.getAttribute('aBake');
    for (let i = 0; i < bake.count; i++) bake.setY(i, 0.32);
    wood.castShadow = false;
    this.pic = satin(this.target);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.5, 56), this.pic);
    disc.layers.set(GOLD_LAYER);
    disc.position.z = 0.012;
    this.tag.layers.set(GOLD_LAYER);
    this.tag.visible = false;
    this.group.add(wood, disc, this.tag);
    this.group.visible = false;
    this.cam.layers.set(0);
  }

  /** Pins a label on, or takes it off. */
  label(cloth: HTMLCanvasElement | null): void {
    this.tagOn = cloth !== null;
    if (!cloth) return;
    const m = this.tag.material;
    m.map?.dispose();
    m.map = new THREE.CanvasTexture(cloth);
    m.map.colorSpace = THREE.SRGBColorSpace;
    m.map.anisotropy = 4;
    m.color.setScalar(0.92);
    m.needsUpdate = true;
    const h = 0.36;
    this.tag.scale.set((h * cloth.width) / cloth.height, h, 1);
  }

  /** It came true: the picture goes to her. */
  burst(): void {
    if (!this.away) this.pop = 1;
  }

  get shown(): boolean {
    return this.group.visible;
  }

  /** From the middle of it to the outside of the frame, and a finger's breadth more. */
  get reach(): number {
    return this.group.visible ? this.group.scale.x * 0.62 : 0;
  }

  /** The key that rings the Tongue is hanging from it. */
  get tagged(): boolean {
    return this.tag.visible;
  }

  /** Put away at once, while the thing itself is being looked at. */
  away = false;

  /** True when a new picture has to be taken this frame. */
  update(world: World, h: Hero, main: THREE.PerspectiveCamera, dt: number, boil: number): boolean {
    if (this.away) {
      this.group.visible = false;
      this.out = this.done = this.pop = this.big = 0;
      this.since = 9;
      this.fresh = true;
      return false;
    }
    const seen = !h.tongue ? preview(world, h) : null;
    const free = h.state === 'move' || h.state === 'air' || h.state === 'ring' || h.state === 'dodge';
    let who: Person | null = seen?.who ?? null;
    let cry: CryId | null = seen?.sight.cry ?? null;
    if (h.held.glimpse && !who) {
      // Nobody could mistake her for anything. This is what a person in a coat looks like.
      cry = null;
      let best: number = TOO_FAR;
      for (const p of world.people) {
        const d = flat(p.pos, h.pos);
        if (p.state !== 'gone' && p.state !== 'flee' && p.state !== 'leave' && d < best && d > 1.4) {
          best = d;
          who = p;
        }
      }
    }
    const want = free && who !== null && world.phase !== 'over' && this.pop === 0;
    if (want && who) {
      if (this.cry !== cry || this.who?.id !== who.id) {
        this.fresh = true;
        if (this.cry !== cry) this.done = Math.min(this.done, 0.25);
      }
      this.cry = cry;
      this.who = who;
      this.since = 0;
    } else this.since += dt;
    const on = this.since < 0.12;
    if (this.pop > 0) {
      this.pop = Math.max(0, this.pop - dt * 2.9);
      // It has gone to her, frame and all.
      if (this.pop === 0) {
        this.out = 0;
        this.since = 9;
      }
    }
    this.out += ((on ? 1 : 0) - this.out) * (1 - Math.exp(-dt * (on ? 15 : 11)));
    this.big += ((h.held.glimpse && on ? 1 : 0) - this.big) * (1 - Math.exp(-dt * 13));
    this.done = clamp(this.done + (on ? dt * 3.4 : -dt * 3.6), 0, 1);
    this.group.visible = this.out > 0.02 || this.pop > 0;
    if (!this.group.visible) {
      this.done = 0;
      return false;
    }

    // Beside her, on whichever side the person looking isn't.
    const right = new V().setFromMatrixColumn(main.matrixWorld, 0);
    const up = new V().setFromMatrixColumn(main.matrixWorld, 1);
    const back = new V().setFromMatrixColumn(main.matrixWorld, 2);
    if (this.who && this.out < 0.4) {
      const a = (this.who.pos.x - h.pos.x) * right.x + (this.who.pos.z - h.pos.z) * right.z;
      this.side = a > 0.6 ? -1 : 1;
    }
    const d = main.position.distanceTo(new V(h.pos.x, h.pos.y + 1.2, h.pos.z));
    const b = smooth(this.big);
    // When it comes true the picture swells, and then goes home to the person it is a picture of.
    const home = this.pop > 0 ? 1 - this.pop : 0;
    const size = (0.98 + 0.75 * b) * (0.55 + 0.45 * smooth(this.out)) * (d / 5) * (1 + 0.3 * Math.sin(Math.min(1, home * 2.4) * Math.PI)) * (1 - 0.93 * smooth((home - 0.3) / 0.7));
    const to = new V(h.pos.x, h.pos.y + 1.55 + 0.1 * b, h.pos.z)
      .addScaledVector(right, this.side * (1.28 + 0.42 * b) * (d / 5))
      .addScaledVector(back, 0.75)
      .addScaledVector(up, 0.02);
    if (this.fresh || this.at.distanceTo(to) > 4) this.at.copy(to);
    this.at.lerp(to, 1 - Math.exp(-dt * 13));
    const t = performance.now() / 1000;
    const g = this.group;
    g.position.copy(this.at);
    if (home > 0) g.position.lerp(new V(h.pos.x, h.pos.y + 1.15, h.pos.z), smooth((home - 0.3) / 0.7));
    g.position.y += 0.02 * Math.sin(t * 1.7);
    g.quaternion.copy(main.quaternion);
    g.rotateY(-this.side * 0.16 * (1 - b) + 0.04 * Math.sin(t * 1.1));
    g.rotateZ(0.05 * Math.sin(t * 1.4) - this.side * 0.04);
    g.scale.setScalar(size);
    this.tag.visible = this.tagOn && this.cry !== null && this.pop === 0 && this.out > 0.5;
    this.tag.position.set(0.02 * Math.sin(t * 2.1), -0.66, 0.05);
    this.tag.rotation.z = 0.07 * Math.sin(t * 2.1 + 0.6);
    g.updateMatrixWorld(true);
    this.pic.uniforms.uDone!.value = this.pop > 0 ? 1 : this.done;
    this.pic.uniforms.uRows!.value = 52 + 24 * b;
    this.pic.uniforms.uLift!.value = 1.25 + 0.5 * (this.pop > 0 ? this.pop : 0);

    // Sewn again twelve times a second, like everything else that moves here.
    const due = on && (this.fresh || boil !== this.boil);
    if (due) {
      this.boil = boil;
      this.fresh = false;
    }
    return due;
  }

  private aim(world: World, h: Hero): void {
    const who = this.who;
    if (!who) return;
    const e = eyeOf(who);
    const [m, y] = FRAME[this.cry ?? 'none'];
    const k = this.fresh ? 1 : 0.4;
    this.wide.m += (m - this.wide.m) * k;
    this.wide.y += (y - this.wide.y) * k;
    const look = new V(h.pos.x, h.pos.y + this.wide.y, h.pos.z);
    if (this.cry === 'giant') {
      const f = forward(Math.atan2(h.pos.x - e.x, h.pos.z - e.z));
      look.x += f.x * BEHIND;
      look.z += f.z * BEHIND;
    }
    this.cam.position.set(e.x, e.y, e.z);
    this.cam.lookAt(look);
    const d = this.cam.position.distanceTo(look);
    this.cam.fov = clamp((2 * Math.atan(this.wide.m / 2 / d) * 180) / Math.PI, 5, 80);
    this.cam.updateProjectionMatrix();
    this.cam.updateMatrixWorld(true);
    // How far off she is, and how far behind her the thing they are taking her for.
    const prop = world.props.find((p) => p.cry === this.cry && p.on);
    const gap = prop && prop.shape !== 'sky' ? Math.hypot(prop.x - h.pos.x, prop.z - h.pos.z) : 3;
    const off = this.cam.position.distanceTo(new V(h.pos.x, h.pos.y + 1, h.pos.z));
    const giant = this.cry === 'giant';
    this.pic.uniforms.uHer!.value.set(this.cam.near, this.cam.far, off + (giant ? BEHIND + 1 : 1.2), off + (giant ? BEHIND + 1.4 : clamp(gap, 2, 5) + 1.5));
    (this.pic.uniforms.uGround!.value as THREE.Vector4).set(...(GROUND[this.cry ?? 'none'] ?? [0, 0, 0, 0]));
  }

  /** The moment it came true, seen by the one who said so, to be looked at when the night is over. */
  keep(r: THREE.WebGLRenderer, scene: THREE.Scene, world: World, h: Hero, told: Told, cry: CryId, who: Person): Keepsake {
    const was = [this.cry, this.who] as const;
    this.cry = cry;
    this.who = who;
    this.fresh = true;
    const to = sheet(288);
    this.take(r, scene, world, h, told, to);
    const m = satin(to);
    (m.uniforms.uHer!.value as THREE.Vector4).copy(this.pic.uniforms.uHer!.value as THREE.Vector4);
    (m.uniforms.uEyes!.value as THREE.Vector4).copy(this.pic.uniforms.uEyes!.value as THREE.Vector4);
    (m.uniforms.uGround!.value as THREE.Vector4).copy(this.pic.uniforms.uGround!.value as THREE.Vector4);
    m.uniforms.uRows!.value = 86;
    m.uniforms.uLift!.value = 1.35;
    m.uniforms.uBare!.value = 1;
    [this.cry, this.who] = was;
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(0.5, 72), m);
    mesh.layers.set(GOLD_LAYER);
    return {
      mesh,
      dispose: () => {
        to.depthTexture?.dispose();
        to.dispose();
        m.dispose();
        mesh.geometry.dispose();
      },
    };
  }

  /** Takes the picture, with her dressed as what they would take her for. */
  take(r: THREE.WebGLRenderer, scene: THREE.Scene, world: World, h: Hero, told: Told, to = this.target): void {
    this.aim(world, h);
    const undress = told.dress(world, h, this.cry, this.cam.position);
    if (this.wall) this.wall.visible = this.cry !== 'giant';
    const eyes = this.pic.uniforms.uEyes!.value as THREE.Vector4;
    eyes.set(9, 9, 9, 9);
    if (this.cry === 'giant') {
      const [a, b] = told.eyes.map((e) => e.clone().project(this.cam)) as [THREE.Vector3, THREE.Vector3];
      // However small it is drawn, there are two of them.
      const out = Math.max(0.054, Math.abs(b.x - a.x) / 2);
      eyes.set((a.x + b.x) / 2 - out, (a.y + b.y) / 2, (a.x + b.x) / 2 + out, (a.y + b.y) / 2);
    }
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    // The holes worn in things are for the player to see through, and this is not the player looking.
    const seen = night.uSeen.value.w;
    const peep = night.uPeep.value.w;
    const pixel = night.uPixel.value;
    night.uSeen.value.w = night.uPeep.value.w = 0;
    night.uPixel.value = (2 * Math.tan((this.cam.fov * Math.PI) / 360)) / to.height;
    r.setRenderTarget(to);
    r.clear();
    r.render(scene, this.cam);
    r.shadowMap.autoUpdate = auto;
    night.uSeen.value.w = seen;
    night.uPeep.value.w = peep;
    night.uPixel.value = pixel;
    if (this.wall) this.wall.visible = true;
    undress();
  }
}
