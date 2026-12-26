// The stitched picture: what the nearest believer would see from where they are standing. It is taken
// from their own eyes, with the same Glimpse that will judge the pose, and then sewn.

import * as THREE from 'three';
import { preview } from '../sim/belief.ts';
import { eyesOf, other, seesInFriend } from '../sim/friend.ts';
import { eyeOf } from '../sim/knots.ts';
import { TOO_FAR } from '../sim/glimpse.ts';
import type { CryId, Eyes, Hero, World } from '../sim/types.ts';
import { clamp, flat, smooth } from '../sim/vec.ts';
import { HEADS, putFace, sheet, type Board, type Sheet } from './draft.ts';
import { GOLD_LAYER } from './set.ts';
import { stuffOf } from './freight.ts';
import { LAYER } from './textures.ts';
import type { Told } from './told.ts';

const V = THREE.Vector3;
/** How much of a picture is there from the start: a dark line round most of it. */
const SKETCHED = 0.36;
const SIZE = 256;

/** How many metres of the world go into the picture, and how high its middle is. */
const FRAME: Record<CryId | 'none', readonly [number, number]> = {
  fire: [3.9, 1.65],
  wings: [4.9, 1.65],
  horns: [3.7, 1.7],
  giant: [9.8, 4.05],
  arms: [3.7, 1.5],
  crows: [3.9, 1.5],
  iron: [3.7, 1.55],
  ghost: [3.7, 1.3],
  water: [4.1, 1.25],
  twin: [3.5, 1.5],
  none: [3.95, 1.32],
};
/** And how high a picture has to be for the Long Cloth, where everybody stands on the same line. */
const TALL: Record<CryId, number> = { fire: 3.35, wings: 4.6, horns: 3.9, giant: 8.6, arms: 2.95, crows: 3.05, iron: 2.9, ghost: 2.6, water: 2.5, twin: 2.8 };
/** Where that line comes in the picture, down from the middle: −1 is the bottom edge. */
export const FEET = -0.82;
/** How far off somebody has to be to have all of themselves in a picture. */
const WHOLE = 3.1;
/** There is room round the edges of a kept picture for the tops of trees and the ends of carts, which go over the border. */
export const OVER = 1.36;
/** A hay cart is longer than anything else is wide. */
const BROAD = 1.5;

/** The cloth it is worked on. Night is indigo; but there was a lamp behind the giant, and the birds went up into what light there was. */
const NIGHT = [0.019, 0.027, 0.066] as const;
const GROUND: Partial<Record<CryId | 'none', readonly [number, number, number]>> = {
  giant: [0.33, 0.2, 0.066],
  crows: [0.14, 0.158, 0.21],
};

const VERT = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xy / 0.5;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * Satin stitch. Every colour is laid at its own slant, thread by thread, and each thread stops where the shape
 * does, a hair early or a hair late. Outlines are one dark cord. Where there is nothing to draw there is cloth.
 */
const FRAG = /* glsl */ `
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uC;
uniform vec3 uCloth;
uniform vec4 uEyes;
uniform vec4 uFaces[${HEADS * 2}];
uniform float uRows;
uniform float uDone;
uniform float uLift;
uniform float uBare;
uniform float uHem;
uniform float uFoot;
uniform float uOver;
uniform float uBroad;
// How far to each side of the middle there is any cloth to sew it on.
uniform vec2 uClip;
varying vec2 vAt;
const vec3 SILK[11] = vec3[11](
  vec3(0.011, 0.013, 0.026), vec3(0.56, 0.4, 0.225), vec3(0.107, 0.055, 0.021), vec3(0.25, 0.034, 0.021), vec3(0.58, 0.235, 0.048), vec3(0.66, 0.112, 0.03),
  vec3(1.05, 0.8, 0.48), vec3(0.045, 0.072, 0.19), vec3(0.6, 0.31, 0.175), vec3(0.105, 0.132, 0.05), vec3(0.108, 0.108, 0.125)
);
const float LAY[11] = float[11](0.7, 1.36, 1.12, 0.14, 0.92, 1.52, 0.34, -0.5, 0.05, 0.5, 0.8);
float rand(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float soft(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rand(i), rand(i + vec2(1.0, 0.0)), f.x), mix(rand(i + vec2(0.0, 1.0)), rand(i + 1.0), f.x), f.y);
}
/** Which reel, by how much it wins, and whether there is anything here at all. */
int reel(vec2 at, out float win, out float any) {
  vec2 uv = clamp(at / vec2(uOver * uBroad, uOver), -0.995, 0.995) * 0.5 + 0.5;
  vec4 a = texture2D(uA, uv);
  vec4 b = texture2D(uB, uv);
  vec4 c = texture2D(uC, uv);
  float best = 0.0;
  float next = 0.0;
  int k = 0;
  for (int i = 0; i < 11; i++) {
    float w = i < 4 ? a[i] : i < 8 ? b[i - 4] : c[i - 8];
    if (w > best) { next = best; best = w; k = i; }
    else if (w > next) next = w;
  }
  any = dot(a + b + c, vec4(1.0));
  // On a long cloth nothing is cut off by the edge of a picture. It just hasn't been finished.
  if (uBare > 0.5) any -= smoothstep(uOver - uHem, uOver - 0.12 * uHem, max(abs(at.x) - uOver * (uBroad - 1.0), at.y) + 0.12 * (rand(vec2(floor(at.y * uRows * 0.5), 3.0)) - 0.5));
  win = best - max(next, 1.0 - any);
  return k;
}
/** One thread among many, at this slant: colour, light and all. */
vec3 satin(vec2 at, vec3 silk, float slant, float seed, float edge, out float order) {
  // And it goes the way the shape goes, more or less, or it would look like something that had been printed.
  slant += (soft(at * 1.5 + seed) - 0.5) * 0.7;
  vec2 q = mat2(cos(slant), -sin(slant), sin(slant), cos(slant)) * at;
  q.y += 0.02 * sin(q.x * 3.1 + seed);
  float g = q.y * uRows * 0.5;
  float row = floor(g);
  float across = fract(g) * 2.0 - 1.0;
  float len = 0.42;
  float x = q.x / len + rand(vec2(row, seed));
  float cell = floor(x);
  float along = fract(x);
  float who = rand(vec2(cell, row + seed * 7.0));
  // As the picture gets smaller the threads run together.
  float seen = clamp(1.7 - fwidth(g) * 2.1, 0.0, 1.0);
  float round = mix(0.8, sqrt(max(0.0, 1.0 - across * across)), seen);
  float ends = mix(1.0, smoothstep(0.0, 0.03, along) * smoothstep(1.0, 0.97, along), seen);
  float shine = exp(-pow((across - 0.3) * 2.4, 2.0)) * seen + 0.4 * (1.0 - seen);
  // Padded underneath, so that it stands up in the middle and dives at the edges.
  float pad = mix(0.62, 1.06, smoothstep(0.0, 0.55, edge));
  // Silk is brightest when it lies across the light.
  float turn = 0.86 + 0.26 * abs(sin(slant - 0.5));
  order = 0.24 + 0.5 * (0.5 - 0.5 * at.y) * 0.0 + 0.62 * (0.5 + 0.5 * at.y) + 0.14 * who;
  vec3 c = silk * (0.86 + 0.26 * who) * pad * turn;
  return c * (0.36 + 0.72 * round * (0.35 + 0.65 * ends)) + (c * 0.5 + 0.025) * shine * 0.55 * (0.5 + 0.5 * soft(at * 3.0 + 9.0));
}
/** An eye, and a brow over it, and a mouth. */
vec3 features(vec2 at, vec3 col) {
  for (int i = 0; i < ${HEADS}; i++) {
    vec4 e = uFaces[i * 2];
    vec4 m = uFaces[i * 2 + 1];
    float s = m.z;
    if (s <= 0.0 || distance(at, m.xy) > s * 3.0) continue;
    vec2 mid = e.x > 8.0 ? e.zw : e.z > 8.0 ? e.xy : (e.xy + e.zw) * 0.5;
    // Which way up their head is.
    vec2 up = mid - m.xy;
    up = length(up) > 1e-4 ? normalize(mix(vec2(0.0, 1.0), normalize(up), e.x > 8.0 || e.z > 8.0 ? 0.0 : 1.0)) : vec2(0.0, 1.0);
    vec2 side = vec2(up.y, -up.x);
    float px = fwidth(at.y) / s;
    // From a long way off it is two dots, however good anybody is with a needle.
    float fine = smoothstep(0.14, 0.075, px);
    for (int j = 0; j < 2; j++) {
      vec2 c = j == 0 ? e.xy : e.zw;
      if (c.x > 8.0) continue;
      vec2 q = vec2(dot(at - c, side), dot(at - c, up)) / s;
      float almond = abs(q.y) / 0.155 + pow(abs(q.x) / 0.27, 1.8);
      float d = (almond - 1.0) * 0.11;
      col = mix(col, SILK[0], fine * smoothstep(px, -px, d - 0.05));
      col = mix(col, SILK[6], fine * smoothstep(px, -px, d + 0.012));
      col = mix(col, SILK[0], smoothstep(px, -px, length(q - vec2(0.0, 0.012)) - mix(0.17, 0.105, fine)));
      float arch = q.y - (0.335 - 0.9 * q.x * q.x);
      col = mix(col, SILK[0], fine * smoothstep(px, -px, abs(arch) - 0.042) * smoothstep(px, -px, abs(q.x) - 0.31));
    }
    vec2 q = vec2(dot(at - m.xy, side), dot(at - m.xy, up)) / s;
    float open = m.w;
    float lips = length(vec2(q.x / 0.25, (q.y + 0.1 * open) / (0.055 + 0.17 * open)));
    col = mix(col, SILK[3], fine * smoothstep(1.0 + 4.0 * px, 1.0 - 4.0 * px, lips));
    col = mix(col, SILK[0], fine * smoothstep(0.1, 0.3, open) * smoothstep(1.0 + 4.0 * px, 1.0 - 4.0 * px, lips * 1.5));
  }
  return col;
}
void main() {
  float r = length(vAt);
  if ((uBare < 0.5 && r > 1.0) || vAt.x < uClip.x || vAt.x > uClip.y) discard;
  // Nobody's hand is perfectly steady.
  vec2 at = vAt + (vec2(soft(vAt * 7.0), soft(vAt * 7.0 + 31.0)) - 0.5) * 0.012;
  float win;
  float any;
  int k = reel(at, win, any);
  bool figure = any > 0.5;
  bool cord = figure && k == 0;
  float order = 0.0;
  vec3 c;
  if (figure && !cord) {
    // Each thread finds its own place to stop.
    float s = LAY[k];
    vec2 dir = vec2(cos(s), sin(s));
    float row = floor(dot(at, vec2(-dir.y, dir.x)) * uRows * 0.5);
    float win2;
    float any2;
    int k2 = reel(at + dir * (rand(vec2(row, float(k))) - 0.5) * 0.014, win2, any2);
    if (any2 > 0.5 && k2 != 0) { k = k2; win = win2; }
    c = satin(at, SILK[k], LAY[k], float(k) * 3.7, win, order);
  } else if (cord) {
    // Two plies of the darkest, twisted.
    float turn = sin((vAt.x * 0.8 + vAt.y) * uRows * 1.35);
    c = SILK[0] * (0.8 + 0.5 * turn * smoothstep(0.1, 0.6, win)) + vec3(0.012, 0.015, 0.032) * smoothstep(0.3, 0.9, win);
    order = 0.52 * (0.5 + 0.5 * at.y) + 0.03 * rand(floor(at * 18.0));
  }
  vec3 cloth = vec3(0.0);
  if (uBare < 0.5) {
    vec2 w = vAt * 46.0;
    vec2 i = floor(w);
    vec2 f = fract(w) - 0.5;
    bool over = mod(i.x + i.y, 2.0) < 1.0;
    vec2 g = over ? f : f.yx;
    float clear = clamp(1.6 - fwidth(w.x) * 2.2, 0.0, 1.0);
    float bump = mix(0.86, 0.62 + 0.44 * sqrt(max(0.0, 1.0 - 3.6 * g.x * g.x)) * (0.75 + 0.25 * cos(g.y * 2.8)), clear);
    cloth = uCloth * bump * (0.9 + 0.2 * rand(over ? vec2(i.x, 1.0) : vec2(i.y, 2.0)));
    // The ground: a few rows of brown, and stubble stitched along the top of it.
    float top = uFoot + 0.012 * sin(vAt.x * 9.0) + 0.02 * sin(vAt.x * 4.0 + 1.0) - 0.05 * vAt.x * vAt.x;
    if (!figure && vAt.y < top) {
      c = satin(vAt, vec3(0.082, 0.05, 0.022), 0.05, 41.0, clamp((top - vAt.y) * 9.0, 0.0, 1.0), order);
      figure = true;
      order = 0.1 + 0.5 * abs(vAt.x);
    } else if (!figure && vAt.y < top + 0.1) {
      float x = vAt.x * 15.0 + (vAt.y - top) * 5.0 * (rand(vec2(floor(vAt.x * 15.0), 5.0)) - 0.5);
      float id = floor(x);
      float d = abs(fract(x) - 0.5);
      if (vAt.y < top + 0.03 + 0.06 * rand(vec2(id, 8.0)) && d < 0.14) {
        c = SILK[4] * (0.55 + 0.4 * (1.0 - d * 7.0));
        figure = true;
        order = 0.35 + 0.5 * abs(vAt.x);
      }
    }
    // It is a hoop, and the middle of it is nearer the lamp.
    cloth *= 1.0 - 0.5 * smoothstep(0.35, 1.0, r);
  }
  bool sewn = figure && order <= uDone * 1.02;
  if (uBare > 0.5 && !sewn) discard;
  // What has been sewn stands up off the cloth and has a shadow under it.
  float dark = 0.0;
  if (!sewn && uBare < 0.5) {
    float w2;
    float a2;
    reel(at + vec2(-0.012, 0.02), w2, a2);
    dark = smoothstep(0.2, 0.7, a2) * smoothstep(0.3, 0.7, uDone);
  }
  vec3 col = sewn ? c : cloth * (1.0 - 0.6 * dark);
  if (uDone > 0.6 && figure) col = features(vAt, col);
  // And the great big one has the same two, only great big, with the lamp in them.
  for (int i = 0; i < 2; i++) {
    vec2 to = vAt - (i == 0 ? uEyes.xy : uEyes.zw);
    float d = length(to * vec2(1.0, 0.72));
    float there = step(0.7, uDone);
    col = mix(col, SILK[0], there * smoothstep(0.0235, 0.018, d));
    col = mix(col, SILK[6] * 1.2, there * smoothstep(0.0095, 0.0055, length(to - vec2(0.006, 0.009))));
  }
  gl_FragColor = vec4(col * uLift, 1.0);
}`;

export const satin = (from: Sheet): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uA: { value: from.textures[0] },
      uB: { value: from.textures[1] },
      uC: { value: from.textures[2] },
      uCloth: { value: new THREE.Vector3(...NIGHT) },
      uEyes: { value: new THREE.Vector4(9, 9, 9, 9) },
      uFaces: { value: Array.from({ length: HEADS * 2 }, (_, i) => new THREE.Vector4(9, 9, i % 2 ? 0 : 9, i % 2 ? 0 : 9)) },
      uRows: { value: 64 },
      uDone: { value: 0 },
      uLift: { value: 1 },
      uBare: { value: 0 },
      // How far in from the edge of the paper it stops, if there is no hoop to stop it.
      uHem: { value: 0.17 },
      uFoot: { value: -0.8 },
      uOver: { value: 1 },
      uBroad: { value: 1 },
      uClip: { value: new THREE.Vector2(-99, 99) },
    },
  });

/** One picture taken out of the hoop and kept. */
export interface Keepsake {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  /** How far it goes to the left and right of her, all told and down where the trees between the pictures stand, and how far below the line, for one a metre high. */
  spans: () => Spans;
  dispose: () => void;
}
export type Span = readonly [number, number];
interface Spans {
  all: Span;
  low: Span;
  /** How far it hangs down past the ground, and how far it falls short of it. */
  under: number;
  over: number;
}

/** A drawing, finished off on linen, to be sewn on to something. `broad` is how many times as wide as it is high. */
export function keepsake(r: THREE.WebGLRenderer, to: Sheet, m: THREE.ShaderMaterial, broad: number): Keepsake {
  const [w, h] = [to.width, to.height];
  m.uniforms.uOver!.value = OVER;
  m.uniforms.uBroad!.value = broad;
  m.uniforms.uRows!.value = 118;
  m.uniforms.uBare!.value = 1;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(OVER * broad, OVER), m);
  mesh.layers.set(GOLD_LAYER);
  let known: Spans | null = null;
  return {
    mesh,
    spans: () => {
      if (known) return known;
      // Everything has a dark cord round it, so the first of the three sheets is enough.
      const was = new Uint8Array(w * h * 4);
      r.readRenderTargetPixels(to, 0, 0, w, h, was);
      const row = (y: number): number => Math.floor(((y / OVER) * 0.5 + 0.5) * h);
      const reach = (from: number, upTo: number): Span => {
        let [a, b] = [w / 2, w / 2];
        for (let y = from; y < upTo; y++) for (let x = 0; x < w; x++) if ((was[(y * w + x) * 4] as number) > 90) [a, b] = [Math.min(a, x), Math.max(b, x)];
        return [((a + 0.5) / w - 0.5) * OVER * broad, ((b + 0.5) / w - 0.5) * OVER * broad];
      };
      let y = 0;
      for (; y < h; y++) {
        const [a, b] = reach(y, y + 1);
        if (b > a) break;
      }
      known = { all: reach(0, h), low: reach(row(FEET), row(FEET + 1.02)), under: clamp(((row(FEET) - y) / h) * OVER, 0, 0.16), over: clamp(((y - row(FEET)) / h) * OVER, 0, 0.12) };
      return known;
    },
    dispose: () => {
      to.dispose();
      m.dispose();
      mesh.geometry.dispose();
    },
  };
}

/** How big a round of cloth, for a hoop a metre across. */
const BADGE = 0.42;

export class Hoop {
  readonly group = new THREE.Group();
  readonly cam = new THREE.PerspectiveCamera(20, 1, 0.4, 260);
  private readonly target = sheet(SIZE);
  private readonly board: Board;
  private readonly pic: THREE.ShaderMaterial;
  readonly at = new V();
  /** What it shows, and of whom, and whose eyes it is. */
  cry: CryId | null = null;
  about = 0;
  who: Pick<Eyes, 'id' | 'pos'> | null = null;
  /** On the road nobody sees her. They only hear about it, and the picture is of what they would make of it. */
  wonder: (world: World, h: Hero) => { key: string; who: Pick<Eyes, 'id' | 'pos'> | null; auto: boolean } | null = () => null;
  consider: (world: World, key: string, way: THREE.Vector2, dt: number) => boolean = () => false;
  paint: (r: THREE.WebGLRenderer, to: Sheet, m: THREE.ShaderMaterial) => void = () => undefined;
  private tale: string | null = null;
  private prop: string | null = null;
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
  /** Whose eyes it is, on a round of cloth, sewn to the frame where the thread from them comes in. */
  private readonly badge = new THREE.Mesh(new THREE.PlaneGeometry(BADGE, BADGE), new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.35 }));
  private readonly badges = new Map<number, THREE.CanvasTexture>();
  private readonly from = new THREE.Vector2(1, 0);
  /** Somebody's face, ready to be sewn on to something. */
  likeness: (who: number) => HTMLCanvasElement | null = () => null;

  readonly wood: THREE.Mesh;

  /** `layer`: whoever it is for. Nobody else can see it. */
  constructor(wood: THREE.Mesh, board: Board, layer: number) {
    this.wood = wood;
    this.board = board;
    wood.layers.set(layer);
    // It is always held up to the light.
    const { userData } = wood.geometry;
    if (!userData.held) {
      const bake = wood.geometry.getAttribute('aBake').clone();
      const of = wood.geometry.getAttribute('aSurf');
      for (let i = 0; i < bake.count; i++) bake.setY(i, stuffOf(of.getX(i)) === LAYER.wood ? 0.3 : 0.05);
      wood.geometry.setAttribute('aBake', bake);
      userData.held = true;
    }
    wood.castShadow = false;
    this.pic = satin(this.target);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.5, 56), this.pic);
    disc.layers.set(layer);
    disc.position.z = 0.012;
    this.tag.layers.set(layer);
    this.tag.visible = false;
    this.badge.layers.set(layer);
    this.badge.visible = false;
    this.group.add(wood, disc, this.tag, this.badge);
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

  /** Puts whoever it is on the frame, on the side they are really on. */
  private pin(who: Pick<Eyes, 'id' | 'pos'>, right: THREE.Vector3, up: THREE.Vector3, dt: number): void {
    let t = this.badges.get(who.id);
    if (!t) {
      const cloth = this.likeness(who.id);
      if (!cloth) {
        this.badge.visible = false;
        return;
      }
      t = new THREE.CanvasTexture(cloth);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      this.badges.set(who.id, t);
    }
    const m = this.badge.material;
    if (m.map !== t) {
      const first = m.map === null;
      m.map = t;
      if (first) m.needsUpdate = true;
    }
    const to = new V(who.pos.x - this.at.x, who.pos.y + 1.4 - this.at.y, who.pos.z - this.at.z);
    const q = new THREE.Vector2(to.dot(right), to.dot(up) * 0.8);
    if (q.lengthSq() < 1e-4) q.set(1, 0);
    q.normalize();
    // Not over the label, nor over the screw at the top.
    if (Math.abs(q.x) < 0.5) q.set((Math.sign(q.x) || 1) * 0.5, Math.sign(q.y || 1) * 0.866);
    this.from.lerp(q, this.badge.visible ? 1 - Math.exp(-dt * 12) : 1).normalize();
    this.badge.position.set(this.from.x * 0.56, this.from.y * 0.56, 0.06);
    this.badge.visible = true;
  }

  /** It came true: the picture goes to whoever it is a picture of. */
  burst(): void {
    if (!this.away && this.out > 0.1) this.pop = 1;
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

  /** True when a new picture has to be taken this frame. `h` is whoever is looking at it, and unless she is on her own the picture isn't of her. */
  update(world: World, h: Hero, main: THREE.PerspectiveCamera, dt: number, boil: number): boolean {
    if (this.away) {
      this.group.visible = false;
      this.out = this.done = this.pop = this.big = 0;
      this.since = 9;
      this.fresh = true;
      return false;
    }
    const you = other(world, h);
    const mine = you && h.hoarse === 0 ? seesInFriend(world, h) : null;
    const seen = you ? mine && { who: eyesOf(h), sight: mine.sight } : !h.tongue ? preview(world, h) : null;
    const free = h.state === 'move' || h.state === 'air' || h.state === 'ring' || h.state === 'dodge';
    let who: Pick<Eyes, 'id' | 'pos'> | null = seen?.who ?? null;
    let cry: CryId | null = seen?.sight.cry ?? null;
    const said = !seen && free && !you ? this.wonder(world, h) : null;
    // She has nothing on, there, and nobody who sees anything else.
    const plain = world.cost !== null && world.cost.scene !== 'back';
    if (plain) who = null;
    else if (said) who = said.auto || h.held.glimpse ? (said.who ?? { id: -9, pos: h.pos }) : null;
    else if (you && !who) {
      // They are only whoever they are, from here.
      if (h.held.glimpse && !world.country?.open && flat(you.pos, h.pos) < TOO_FAR) who = eyesOf(h);
    } else if (h.held.glimpse && !who && !world.country?.open) {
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
      this.about = you?.id ?? h.id;
      if (this.cry !== cry || this.who?.id !== who.id || this.tale !== (said?.key ?? null)) {
        this.fresh = true;
        if (this.cry !== cry || said) this.done = Math.min(this.done, SKETCHED);
      }
      this.tale = said?.key ?? null;
      // Whoever sews these has the outline down before you look.
      this.done = Math.max(this.done, SKETCHED);
      this.cry = cry;
      this.who = who;
      this.prop = seen?.sight.prop ?? null;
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

    // Beside her, on whichever side the person looking isn't; or if she is the one looking, whichever side the one she is looking at isn't.
    const right = new V().setFromMatrixColumn(main.matrixWorld, 0);
    const up = new V().setFromMatrixColumn(main.matrixWorld, 1);
    const back = new V().setFromMatrixColumn(main.matrixWorld, 2);
    if (this.who && this.out < 0.4) {
      const at = you?.pos ?? this.who.pos;
      const a = (at.x - h.pos.x) * right.x + (at.z - h.pos.z) * right.z;
      this.side = a > 0.6 ? -1 : 1;
    }
    const d = main.position.distanceTo(new V(h.pos.x, h.pos.y + 1.2, h.pos.z));
    const b = smooth(this.big);
    // When it comes true the picture swells, and then goes home to the person it is a picture of.
    const home = this.pop > 0 ? 1 - this.pop : 0;
    // With only half a page to look at there had better be some of it left over.
    const less = clamp(main.aspect / 1.25, 0.7, 1);
    const size = less * (0.8 + 0.78 * b) * (0.55 + 0.45 * smooth(this.out)) * (d / 5) * (1 + 0.3 * Math.sin(Math.min(1, home * 2.4) * Math.PI)) * (1 - 0.93 * smooth((home - 0.3) / 0.7));
    const to = new V(h.pos.x, h.pos.y + 1.55 + 0.1 * b, h.pos.z)
      .addScaledVector(right, this.side * (1.12 + 0.5 * b) * (0.42 + 0.58 * less) * (d / 5))
      .addScaledVector(back, 0.75)
      .addScaledVector(up, 0.02);
    if (this.fresh || this.at.distanceTo(to) > 4) this.at.copy(to);
    this.at.lerp(to, 1 - Math.exp(-dt * 13));
    const t = performance.now() / 1000;
    const g = this.group;
    g.position.copy(this.at);
    const whose = world.heroes[this.about] ?? h;
    if (home > 0) g.position.lerp(new V(whose.pos.x, whose.pos.y + 1.15, whose.pos.z), smooth((home - 0.3) / 0.7));
    g.position.y += 0.02 * Math.sin(t * 1.7);
    g.quaternion.copy(main.quaternion);
    g.rotateY(-this.side * 0.16 * (1 - b) + 0.04 * Math.sin(t * 1.1));
    g.rotateZ(0.05 * Math.sin(t * 1.4) - this.side * 0.04);
    g.scale.setScalar(size);
    this.tag.visible = this.tagOn && this.cry !== null && this.pop === 0 && this.out > 0.5;
    this.tag.position.set(0.02 * Math.sin(t * 2.1), -0.66, 0.05);
    this.tag.rotation.z = 0.07 * Math.sin(t * 2.1 + 0.6);
    if (this.who && this.who.id >= 0 && this.pop === 0 && this.out > 0.4) this.pin(this.who, right, up, dt);
    else this.badge.visible = false;
    this.badge.scale.setScalar(1.12 - 0.34 * b);
    g.updateMatrixWorld(true);
    this.pic.uniforms.uDone!.value = this.pop > 0 ? 1 : this.done;
    this.pic.uniforms.uRows!.value = 62 + 34 * b;
    this.pic.uniforms.uLift!.value = 1 + 0.8 * (this.pop > 0 ? this.pop : 0);

    if (this.tale !== null) {
      this.fresh = false;
      return on && this.consider(world, this.tale, this.from, dt);
    }
    // Sewn again twelve times a second, like everything else that moves here.
    const due = on && (this.fresh || boil !== this.boil);
    if (due) {
      this.boil = boil;
      this.fresh = false;
    }
    return due;
  }

  /** From the witness's own eyes, and only which way they look is up to whoever is sewing. `line` puts her feet where the Long Cloth has the ground. */
  private aim(world: World, h: Hero, who: Pick<Eyes, 'id' | 'pos' | 'high'>, cry: CryId | null, line: boolean, told: Told): void {
    const e = eyeOf(who);
    const { cam } = this;
    const [m, y] = FRAME[cry ?? 'none'];
    const k = this.fresh || line ? 1 : 0.4;
    this.wide.m += (m - this.wide.m) * k;
    this.wide.y += (y - this.wide.y) * k;
    const ground = new V(h.pos.x, world.ground(h.pos.x, h.pos.z), h.pos.z);
    if (line && cry === 'wings') {
      // It isn't her who stands on the line, it is the near wheels of the cart.
      const d = Math.max(0.1, Math.hypot(e.x - h.pos.x, e.z - h.pos.z));
      const [x, z] = [h.pos.x + ((e.x - h.pos.x) / d) * 1.25, h.pos.z + ((e.z - h.pos.z) / d) * 1.25];
      ground.set(x, world.ground(x, z), z);
    }
    cam.position.set(e.x, e.y, e.z);
    const near = Math.hypot(e.x - h.pos.x, e.z - h.pos.z);
    if (cry === null && near < WHOLE) {
      // Anybody as close as that knows perfectly well what they are looking at. They only want the rest of it in.
      const [x, z] = near > 0.05 ? [(e.x - h.pos.x) / near, (e.z - h.pos.z) / near] : [Math.sin(h.yaw), Math.cos(h.yaw)];
      cam.position.set(h.pos.x + x * WHOLE, e.y, h.pos.z + z * WHOLE);
    }
    if (!line && cry !== 'giant') {
      const look = new V(h.pos.x, h.pos.y + this.wide.y, h.pos.z);
      cam.lookAt(look);
      cam.fov = clamp((2 * Math.atan(this.wide.m / 2 / cam.position.distanceTo(look)) * 180) / Math.PI, 5, 100);
    } else {
      // Two things that have to come in particular places: what she stands on, or her belt, and the top of whatever it is.
      const [low, from] = line ? [ground, FEET] : [new V(h.pos.x, h.pos.y + 0.62, h.pos.z), -0.86];
      const [high, to] = cry === 'giant' ? [told.crown(), line ? 0.86 : 0.8] : [new V(h.pos.x, ground.y + TALL[cry as CryId], h.pos.z), 0.94];
      const up = (p: THREE.Vector3): number => Math.atan2(p.y - e.y, Math.hypot(p.x - e.x, p.z - e.z));
      const [a, b] = [up(low), up(high)];
      // Somewhere between the two of them is the way to look: nearer the one that has to come nearer the middle.
      let [l, r] = [a, b];
      for (let i = 0; i < 30; i++) {
        const m = (l + r) / 2;
        if (Math.tan(a - m) * to > Math.tan(b - m) * from) l = m;
        else r = m;
      }
      const flat = new V(h.pos.x - e.x, 0, h.pos.z - e.z).normalize();
      cam.lookAt(cam.position.clone().addScaledVector(flat, Math.cos(l)).add(new V(0, Math.sin(l), 0)));
      cam.fov = clamp((2 * Math.atan((Math.tan(b - l) / to) * (line ? OVER : 1)) * 180) / Math.PI, 5, 130);
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  /** Takes the picture, with her dressed as what they would take her for. */
  private draw(r: THREE.WebGLRenderer, world: World, h: Hero, told: Told, who: Pick<Eyes, 'id' | 'pos' | 'high'>, cry: CryId | null, prop: string | null, line: boolean, to: Sheet, m: THREE.ShaderMaterial, goat = false): void {
    const { cam } = this;
    const e = eyeOf(who);
    const up = told.sit(world, h, cry, new V(e.x, e.y, e.z));
    const over = m.uniforms.uOver!.value as number;
    const broad = m.uniforms.uBroad!.value as number;
    cam.aspect = broad;
    this.aim(world, h, who, cry, line, told);
    const put = (e: THREE.Vector3): THREE.Vector3 => e.project(cam).multiply(new V(over * broad, over, 1));
    const eyes = m.uniforms.uEyes!.value as THREE.Vector4;
    eyes.set(9, 9, 9, 9);
    if (cry === 'giant') {
      const [a, b] = told.eyes.map((e) => put(e.clone())) as [THREE.Vector3, THREE.Vector3];
      // However small it is drawn, there are two of them.
      const out = Math.max(0.034, Math.abs(b.x - a.x) / 2);
      eyes.set((a.x + b.x) / 2 - out, (a.y + b.y) / 2, (a.x + b.x) / 2 + out, (a.y + b.y) / 2);
    }
    putFace(m, 0, told.body, cam, over * broad, over);
    (m.uniforms.uCloth!.value as THREE.Vector3).set(...(GROUND[cry ?? 'none'] ?? NIGHT));
    m.uniforms.uFoot!.value = new V(h.pos.x, world.ground(h.pos.x, h.pos.z), h.pos.z).project(cam).y + 0.03;
    this.board.draw(r, cam, world, h.id, cry, prop, to, line ? new V(h.pos.x, world.ground(h.pos.x, h.pos.z), h.pos.z) : null, goat ? told.legend.as('goat') : null);
    up();
  }

  /** The moment it came true, seen by the one who said so, to be sewn on the Long Cloth when the night is over. */
  keep(r: THREE.WebGLRenderer, world: World, h: Hero, told: Told, cry: CryId, who: Pick<Eyes, 'id' | 'pos' | 'high'>, goat = false): Keepsake {
    const n = 512;
    const to = sheet(n);
    const m = satin(to);
    const broad = cry === 'wings' ? BROAD : 1;
    m.uniforms.uOver!.value = OVER;
    m.uniforms.uBroad!.value = broad;
    const was = { ...this.wide };
    this.draw(r, world, h, told, who, cry, h.cry?.prop ?? null, true, to, m, goat);
    Object.assign(this.wide, was);
    this.fresh = true;
    return keepsake(r, to, m, broad);
  }

  /** What whoever is looking would see just now. */
  take(r: THREE.WebGLRenderer, world: World, told: readonly Told[]): void {
    if (!this.who) return;
    const [h, t] = [world.heroes[this.about], told[this.about]];
    if (this.tale !== null) this.paint(r, this.target, this.pic);
    else if (h && t) this.draw(r, world, h, t, this.who, this.cry, this.prop, false, this.target, this.pic);
  }

  /** Every picture there could be, once, before anybody is looking. */
  async warm(r: THREE.WebGLRenderer, world: World, h: Hero, told: Told): Promise<void> {
    const who = world.people[0];
    if (!who) return;
    await this.board.ready(r, this.cam);
    for (const cry of Object.keys(TALL) as CryId[]) this.draw(r, world, h, told, who, cry, null, false, this.target, this.pic);
    this.fresh = true;
  }
}
