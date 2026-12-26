// Embroidery. What is told is made of thread: each stitch is a real, separate thing, laid in offset
// rows over dark cloth and bowed up in the middle so that it catches the light. Every one of them
// remembers its place in the order of sewing, and which thread it is part of. So a lie goes on the way anybody
// would sew it, the outline tacked in first and then filled, from the root to the tip; and it comes undone the way
// sewing does: somebody pulls an end, and stitch after stitch runs out of the cloth, a thread here and a thread
// there, until there is only the outline left. What happens to the thread after that is in `yarn.ts`.

import * as THREE from 'three';
import type { P3 } from '../sculpt/shape.ts';
import { stuffs } from './freight.ts';
import { AIR, AIRS, BROUGHT, PLASTER, TUNNEL, night, paint } from './paint.ts';
import { ACT, type Shadow } from './shadow.ts';
import { LAYER } from './textures.ts';

/** What nearly every shadow does, which is as it is told. */
const STILL = { value: new THREE.Vector4() };
const ACROSS = { value: new THREE.Vector2(1, 0) };

export type Rgb = readonly [number, number, number];

/** How long it is all there, once it has been sewn on, before anybody starts to pick at it. */
const WHOLE = 0.3;

/** How far back the thread remembers, in steps. */
const PAST = 16;
const STEP = 0.11;

export const FLUTTER = /* glsl */ `
uniform float uTime;
uniform vec3 uWind;
uniform float uLash;
vec3 flutter(vec3 p, float a) {
  if (a <= 0.0) return vec3(0.0);
  float t = uTime * uLash;
  vec3 d = vec3(
    sin(p.y * 3.4 - t * 5.2 + p.x * 2.3) * 0.62 + sin(p.y * 7.1 - t * 9.7 + p.z * 5.0) * 0.26,
    sin(p.x * 6.0 + t * 7.3 + p.z * 4.0) * 0.36,
    cos(p.y * 3.0 - t * 4.6 + p.x * 3.1) * 0.55 + sin(p.y * 6.3 - t * 8.4) * 0.22);
  return (d + uWind * 0.55) * a;
}`;

const BONES_GLSL = /* glsl */ `
uniform highp sampler2D uBones;
mat4 boneAt(float i) {
  int size = textureSize(uBones, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  return mat4(texelFetch(uBones, ivec2(x, y), 0), texelFetch(uBones, ivec2(x + 1, y), 0), texelFetch(uBones, ivec2(x + 2, y), 0), texelFetch(uBones, ivec2(x + 3, y), 0));
}`;

/** One stitch: four points along, three across. Twelve triangles; or six, without the middle one. */
const FULL = new THREE.Uint16BufferAttribute([0, 1, 2].flatMap((i) => [0, 1].flatMap((k) => { const a = i * 3 + k; return [a, a + 1, a + 3, a + 1, a + 4, a + 3]; })), 1);
const RIBBON = new THREE.Uint16BufferAttribute([0, 1, 2].flatMap((i) => { const a = i * 3; return [a, a + 2, a + 3, a + 2, a + 5, a + 3]; }), 1);
function stitchGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  const p: number[] = [];
  for (let i = 0; i < 4; i++) for (const s of [-1, 0, 1]) p.push(i / 3, s, 0);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(FULL);
  return g;
}

/**
 * Whatever is said of her, she is in the middle of it. Between her and whoever is playing there is a gap in it the
 * size of her, from the top of her hood to her knees: how much of a gap, at `p`.
 */
const HERSELF = /* glsl */ `
float herself(vec3 p) {
  if (uSeen.w < 0.5) return 0.0;
  vec3 d = uSeen.xyz - cameraPosition;
  float len = length(d);
  d /= len;
  vec3 q = p - cameraPosition;
  float t = dot(q, d);
  if (t < 0.0 || t > len - 0.32) return 0.0;
  // Where it is against her, as it looks from here.
  vec3 off = (q - d * t) * (len / max(t, 0.3));
  float up = off.y + 0.04;
  float side = sqrt(max(0.0, dot(off, off) - off.y * off.y));
  float edge = length(vec2(side / 0.44, up / (up > 0.0 ? 0.74 : 0.86)));
  return (1.0 - smoothstep(0.72, 1.0, edge)) * smoothstep(len - 0.32, len - 0.5, t);
}`;

/** Shared light for thread: what the fire, the moon and the lantern do to floss. */
export const SATIN = /* glsl */ `
uniform vec4 uHer;
uniform vec3 uHerColor;
vec3 satin(vec3 p, vec3 n, vec3 t, vec3 v, vec3 base, float sheen) {
  vec3 light = mix(uUnder, uOver, n.y * 0.5 + 0.5);
  vec3 shine = vec3(0.0);
  // Moon, or whatever is up there.
  vec3 l = normalize(uMoonDir + vec3(0.0, 0.25, 0.0));
  float d = max(0.0, dot(n, l) * 0.7 + 0.3);
  vec3 mc = uThread;
  light += mc * d * d;
  float th = dot(t, normalize(l + v));
  shine += mc * pow(max(0.0, 1.0 - th * th), 46.0) * max(0.0, dot(n, l) + 0.35);
  // Bonfire.
  vec3 f = uFire.xyz - p;
  float r = length(f);
  f /= r;
  d = max(0.0, dot(n, f) * 0.72 + 0.28);
  // A fire is as big as she is: near it, it is all round you, and not much brighter for being nearer still.
  vec3 fc = vec3(1.0, 0.45, 0.16) * uFire.w * 21.0 / (8.0 + pow(r, 1.6));
  light += fc * d * d;
  th = dot(t, normalize(f + v));
  shine += fc * pow(max(0.0, 1.0 - th * th), 46.0) * max(0.0, dot(n, f) + 0.35);
  // Whatever she is giving off herself.
  if (uHer.w > 0.0) {
    vec3 h = uHer.xyz - p;
    float q = length(h) + 0.3;
    light += uHerColor * uHer.w * (0.6 + 0.4 * dot(n, h / q)) / (1.0 + q * q * 0.9);
  }
  vec3 c = base * light + shine * mix(base, vec3(1.0), 0.45) * sheen;
  // White thread beside a bonfire is cream. If it burned out, there would be nothing to see of the stitching.
  float m = max(c.r, max(c.g, c.b));
  return m > 0.45 ? c * (0.45 + 0.5 * (1.0 - exp(-(m - 0.45) / 0.5))) / m : c;
}`;

const LIFE = PAST * STEP;

/**
 * Whatever has got as far as this is drawn out to nothing there, so that a horn that is only half on has an end to it all
 * the same, and grows, instead of being sawn off and added to. By the time it is all there it is as thick as it was made.
 */
const SLIM = /* glsl */ `
float slim(float front, float ord) {
  return pow(clamp((front - ord) / max(0.002, min(0.36, (1.0 - front) * 1.4)), 0.0, 1.0), 0.72);
}`;

const THREAD_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iDir;
attribute vec4 iNor;
attribute vec4 iCol;
attribute vec4 iBone;
attribute float iOn;
uniform float uOn;
uniform float uCover[${PAST}];
uniform float uTick;
uniform float uFree;
uniform float uGlow;
uniform float uFly;
uniform float uRise;
uniform float uBoil;
uniform float uPixel;
uniform vec2 uFat;
uniform float uSheen;
uniform float uAsh;
uniform float uMood;
uniform vec4 uLent;
uniform float uGild;
uniform vec4 uInto;
uniform float uAway;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
${FLUTTER}
${BONES_GLSL}
${AIR}
${SATIN}
${TUNNEL}
${PLASTER}
${HERSELF}
float rand(float s) { return fract(sin(s * 91.17) * 43758.5453); }
${SLIM}

// When was this one last sewn, or last picked out?
float sinceOf(float ord, bool here) {
  for (int i = 1; i < ${PAST}; i++) {
    bool then = uCover[i] > ord;
    if (then != here) {
      float a = uCover[i - 1];
      float b = uCover[i];
      float k = abs(a - b) > 1e-5 ? clamp((a - ord) / (a - b), 0.0, 1.0) : 0.0;
      return i == 1 ? k * uTick : uTick + (float(i - 2) + k) * ${STEP.toFixed(2)};
    }
  }
  return ${LIFE.toFixed(2)};
}

void main() {
  float t = position.x;
  float s = position.y;
  // What is left over from the seed is which thread it is: 1 for one that could be somebody else's, 2 for gold that only goes on with a good word,
  // 4 for one with something else sewn on the other side of it, and 8 for one that is only there to show where the rest are to go.
  float kind = floor(iNor.w);
  float seed = iNor.w - kind;
  bool guide = kind > 7.5;
  if (guide) kind -= 8.0;
  bool lined = kind > 3.5;
  if (lined) kind -= 4.0;
  float ord = uOn > 0.5 ? iOn : iDir.w;
  bool here = uCover[0] > ord;
  float since = sinceOf(ord, here);
  bool over = since >= (uFree > 0.5 ? ${(LIFE - 0.02).toFixed(2)} : 0.15);
  if ((!here && over) || (kind > 1.5 && uMood < 0.5) || (guide && uOn < 0.5 && uCover[0] > 0.45)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float sour = clamp(-uMood, 0.0, 1.0);

  vec3 rest = iPos.xyz;
  // Somebody else's thread lies across the grain, the way a darn does: whoever can't tell the colour of it can tell that.
  bool theirs = uLent.w > 0.5 && kind > 0.5 && kind < 1.5;
  vec3 lies = iDir.xyz;
  if (theirs) lies = (lies * 0.5 + cross(normalize(iNor.xyz), lies) * 0.8) * 0.66;
  // How far it stands off the middle of what it is sewn round, if it goes round anything.
  float round_ = length(iNor.xyz) - 1.0;
  if (uOn > 0.5 && round_ > 0.001) rest -= normalize(iNor.xyz) * round_ * (1.0 - slim(uCover[0], guide ? 0.1 + 2.1 * ord : ord));
  mat4 m = boneAt(iBone.x);
  if (iBone.z > 0.001) m = m * (1.0 - iBone.z) + boneAt(iBone.y) * iBone.z;
  vec3 p0 = (m * vec4(rest - lies * 0.5, 1.0)).xyz + flutter(rest - lies * 0.5, iBone.w);
  vec3 p1 = (m * vec4(rest + lies * 0.5, 1.0)).xyz + flutter(rest + lies * 0.5, iBone.w);
  vec3 n = normalize(mat3(m) * iNor.xyz);
  float grow = length(m[0].xyz);
  float w = iPos.w * grow * uFat.x * (theirs ? 1.3 : 1.0);
  // Fewer of them, so each has further to go.
  { vec3 on = (p1 - p0) * (uFat.y - 1.0) * 0.5; p0 -= on; p1 += on; }
  // There is only ever the one side of it to be seen, so that is the side it is sewn on.
  if (!lined && dot(n, normalize(cameraPosition - p0)) < -0.3) {
    n = -n;
    p0 += n * 0.012 * grow;
    p1 += n * 0.012 * grow;
  }
#ifndef SOLID
  // Nor right up against the lens, where one thread is as big as a rope.
  if (here && (inTheWay(p0) > 0.0 || length(cameraPosition - p0) < 0.75 + 0.45 * rand(seed + 5.0) || (uSeen.w > 0.5 && (uAway > rand(seed + 11.0) || herself(p0) > 0.08 + 0.84 * rand(seed + 17.0) || length(cameraPosition - p0) < 1.15 + 0.5 * rand(seed + 5.0))))) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif
  if (plastered(p0) || plastered(p1)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Never thinner than the eye can follow.
  float dist = length(cameraPosition - p0);
  w = max(w, dist * uPixel * 1.35);
  if (theirs) {
    p0 += n * w * 0.3;
    p1 += n * w * 0.3;
  }
  vec3 along = p1 - p0;
  float len = length(along);
  vec3 dir = along / max(len, 1e-5);
  vec3 side = normalize(cross(n, dir));

  // Lying flat, bowed in the middle like a bridge.
  float arch = 4.0 * t * (1.0 - t);
  float high = len * 0.075 + w * 0.35;
  vec3 p = p0 + along * t;
  vec3 tan = normalize(dir + n * (1.0 - 2.0 * t) * 4.0 * high / max(len, 1e-4));
  float hot = 0.0;
  if (here) {
    // Going in: it comes up through the cloth, shoots across, and is pulled tight.
    float pull = clamp(since / 0.17, 0.0, 1.0);
    pull = 1.0 - (1.0 - pull) * (1.0 - pull);
    p = p0 + along * t * pull + n * arch * high * (1.0 + 2.2 * (1.0 - pull));
    // Said with a bad grace, it isn't all pulled tight: one in a dozen of them hangs down in a loop.
    p += (n * 0.06 - vec3(0.0, 0.06 + 1.9 * step(0.915, rand(seed + 7.0)), 0.0)) * arch * len * sour * (1.0 - 0.6 * uAsh);
    hot = 1.0 - pull;
  } else if (uFree < 0.5) {
    // Coming out: back through the way it came.
    float out_ = smoothstep(0.0, 0.14, since);
    p = p0 + along * (out_ + t * (1.0 - out_)) + n * (arch * high * (1.0 - out_) + 0.5 * w * out_);
    w *= 1.0 - out_ * out_;
  } else {
    // One end lets go first, and then the wind has it.
    float g = since;
    float free = smoothstep(0.0, 0.22, g - (1.0 - t) * 0.14);
    float fly = max(0.0, g - 0.1);
    float a = seed * 40.0;
    vec3 drift = uWind * (1.1 + rand(seed + 1.0)) * fly * 1.7 + vec3(sin(a), 0.0, cos(a)) * 0.35 * fly + n * 0.8 * fly * exp(-fly * 2.0);
    // Down, in the end, like anything else; or up and away, if that is where it is wanted.
    drift.y += 0.95 * fly * exp(-fly * 1.8) + 0.12 * fly - 0.5 * fly * fly + uRise * fly * (0.7 + 0.8 * rand(seed + 3.0));
    // Loose thread is longer than it looked, and never straight.
    float curl = min(1.0, g * 3.0);
    // There are only three lengths to each, so it can't turn twice in one: that is wire.
    vec3 wave = side * sin(t * 2.6 + uTime * 5.0 + a) + n * cos(t * 2.2 + uTime * 4.3 + a * 1.7);
    p += n * arch * high * (1.0 - curl);
    p += n * free * 0.09 * uFly + drift * (0.75 + 0.5 * t) * mix(1.0, uFly, 0.6) + dir * (t - 0.5) * curl * (0.16 + 0.14 * rand(seed + 2.0)) * uFly;
    p += wave * curl * (0.03 + 0.055 * t) * uFly;
    tan = normalize(mix(tan, dir + side * cos(t * 2.6 + uTime * 5.0 + a) * 0.5 - n * sin(t * 2.2 + uTime * 4.3 + a * 1.7) * 0.5, curl));
    side = normalize(cross(normalize(cameraPosition - p), tan));
    n = normalize(cross(tan, side));
    w *= mix(1.0, 0.5, curl) * smoothstep(${(LIFE - 0.05).toFixed(2)}, ${(LIFE - 0.55).toFixed(2)}, g * (1.0 + 0.5 * uRise));
  }
  float taper = 0.62 + 0.38 * smoothstep(0.0, 0.3, min(t, 1.0 - t));
  p += side * s * w * 0.5 * taper + n * (1.0 - abs(s)) * w * 0.42 * taper;
  vec3 nn = normalize(n + side * s * 0.95);
  vec3 v = normalize(cameraPosition - p);
  // Stitches settle and shift under the lamp, like everything else on the set.
  float held = 0.93 + 0.14 * rand(seed + floor(uBoil) * 0.37);
  vec3 dye = iCol.rgb;
  float lum = dot(dye, vec3(0.3, 0.55, 0.15));
  if (theirs) dye = uLent.rgb * (0.45 + 0.9 * min(1.0, lum * 1.6));
  if (uGild > 0.0) dye = mix(dye, uInto.rgb * (uInto.w + (1.85 - uInto.w) * lum), uGild);
  float edge = uAsh * smoothstep(0.3, 0.4, iCol.a);
  vec3 sulk = mix(vec3(lum), dye, 0.72) * vec3(0.44, 0.33, 0.42) * (1.0 + 0.6 * uAsh) + vec3(0.004, 0.002, 0.007);
  sulk = mix(sulk, iCol.a > 0.7 ? vec3(0.62, 0.035, 0.02) : vec3(0.36, 0.32, 0.33), edge);
  dye = mix(dye, sulk, sour);
  vCol = satin(p, nn, tan, v, dye * held, uSheen * (1.0 - 0.6 * sour)) + dye * (iCol.a * uGlow * (1.0 - 0.7 * sour * (1.0 - edge)) + hot * 0.9);
  vCol = throughAir(vCol, p, cameraPosition);
  vAt = vec2(t, s);
  vLong = len / max(w, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const THREAD_FRAG = /* glsl */ `
uniform float uDrain;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
void main() {
  // Two plies, twisted. From far off they blur into one.
  float turns = vAt.x * vLong * 0.62;
  float seen = 1.0 - smoothstep(0.25, 0.7, fwidth(turns));
  float s = clamp(vAt.y, -1.0, 1.0);
  float ply = sin((turns + s * 0.8) * 3.14159 * 1.4) * seen;
  float round = 1.0 - s * s;
  vec3 c = clamp(vCol, 0.0, 12.0) * (0.46 + 0.54 * round) * (0.89 + 0.18 * ply);
  // From near enough, it is a skein of hairs, going round as the whole of it does, with a ditch between each and the next.
  float near = 1.0 - smoothstep(0.05, 0.15, fwidth(vAt.y));
  if (near > 0.0) {
    float end = min(vAt.x, 1.0 - vAt.x);
    // It has no corners. Where it goes in, it goes in at a point, and it is dark down there.
    float in_ = max(0.0, 1.0 - end * vLong * 1.7);
    c *= 1.0 - 0.86 * smoothstep(0.82, 1.06, s * s + in_ * in_) * near;
    float u = asin(s) * 2.7 + vAt.x * vLong * 0.5;
    float ditch = smoothstep(0.35, 1.0, abs(fract(u) - 0.5) * 2.0) * (1.0 - smoothstep(0.3, 0.8, fwidth(u)));
    float hair = (1.1 - 0.62 * ditch) * (0.84 + 0.32 * fract(sin(floor(u) * 12.9898 + 3.1) * 43758.5453));
    c *= mix(1.0, hair * (0.45 + 0.55 * smoothstep(0.0, 0.2, end)), near);
  }
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  gl_FragColor = vec4(c, 1.0);
}`;

/** Where the light coming off the hero is, shared by all thread. */
export const her = { uHer: { value: new THREE.Vector4() }, uHerColor: { value: new THREE.Color(1, 0.5, 0.2) } };

export interface Hold {
  a: number;
  b?: number;
  /** Share of b. */
  w?: number;
}

/** One thread, as it was sewn: where each stitch is, what it is fast to, when it went in, and how far along it is. */
export interface Row {
  at: Float32Array;
  bone: Float32Array;
  ord: Float32Array;
  run: Float32Array;
  color: Rgb;
}

/** Stitches and cloth being laid out, before they are handed to the card. */
export class Pattern {
  readonly pos: number[] = [];
  readonly dir: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly bone: number[] = [];
  /** When each goes in, if it is being sewn on whole: the outline first, and then in rows from the root to the tip. */
  readonly on: number[] = [];
  private readonly tacked: boolean[] = [];
  /** Which thread each stitch belongs to. Stitches of one thread are laid down in order. */
  readonly lane: number[] = [];
  /** The thread being sewn with. Below nought, every stitch is its own. */
  thread = -1;
  /** Sewing with gold, that nobody will see unless it is well meant. */
  gilt = false;
  /** Sewing one side of something that has another side to it, and not the same. */
  lined = false;
  /** Tacking in the outline, which is the first of it to go on and the last of it to come out. */
  tacking = false;
  /** And those that will be covered up by the rest of it. */
  guide = false;
  threads = 0;
  count = 0;
  // cloth
  readonly cp: number[] = [];
  readonly cn: number[] = [];
  readonly cc: number[] = [];
  readonly ci: number[] = [];
  readonly cs: number[] = [];
  readonly cw: number[] = [];
  readonly co: number[] = [];

  /** `round`: how far it is from the middle of what it goes round, if it is that sort of thing. */
  stitch(p: P3, d: P3, n: P3, width: number, c: Rgb, glow: number, ord: number, hold: Hold, flutter = 0, round = 0): void {
    this.pos.push(p[0], p[1], p[2], width);
    this.dir.push(d[0], d[1], d[2], Math.min(0.999, Math.max(0, ord)));
    const s = Math.sin(this.count * 12.9898 + p[0] * 78.233) * 43758.5453;
    const mine = Math.sin((this.thread < 0 ? this.count : this.thread) * 7.77 + 2.1) * 9143.31;
    const far = (1 + round) / (Math.hypot(n[0], n[1], n[2]) || 1);
    this.nor.push(n[0] * far, n[1] * far, n[2] * far, Math.min(0.9999, s - Math.floor(s)) + (mine - Math.floor(mine) < 0.42 ? 1 : 0) + (this.gilt ? 2 : 0) + (this.lined ? 4 : 0) + (this.guide ? 8 : 0));
    this.col.push(c[0], c[1], c[2], glow);
    this.bone.push(hold.a, hold.b ?? hold.a, hold.w ?? 0, flutter);
    const o = Math.min(1, Math.max(0, ord));
    this.on.push(this.tacking ? 0.42 * o : Math.min(0.985, 0.1 + 0.88 * o + 0.03 * (mine - Math.floor(mine))));
    this.tacked.push(this.tacking);
    this.lane.push(this.thread);
    this.count++;
  }

  /** So many new threads: the number of the first. */
  fresh(n = 1): number {
    this.threads += n;
    return this.threads - n;
  }

  /**
   * How unevenly it goes. At nought every thread runs out at the same height; at a half, some are gone from
   * end to end before others have begun, so that what is left is threadbare all over and keeps its shape.
   */
  fray = 0;
  private chained: number[][] | null = null;

  /** The stitches of each thread, from the first to go in to the last. */
  chain(): number[][] {
    if (this.chained) return this.chained;
    const rows = new Map<number, number[]>();
    this.chained = [];
    const share = 1 - this.fray;
    // The cloth lasts as long as there is one thread left in it.
    for (let i = 0; i < this.co.length; i += 4) this.co[i] = (this.co[i] as number) * share;
    for (let i = 0; i < this.count; i++) {
      const l = this.lane[i] as number;
      if (l < 0) this.dir[i * 4 + 3] = (this.dir[i * 4 + 3] as number) * share * (this.tacked[i] ? 0.5 : 1);
      else {
        const r = rows.get(l);
        if (r) r.push(i);
        else rows.set(l, [i]);
      }
    }
    const ord = (i: number): number => this.dir[i * 4 + 3] as number;
    const rand = (l: number, k: number): number => {
      const q = Math.sin(l * 12.9898 + k * 4.1) * 43758.5453;
      return q - Math.floor(q);
    };
    for (const [l, r] of rows) {
      // Whichever way it was laid out, it is sewn from the root to the tip.
      if (ord(r[0] as number) > ord(r[r.length - 1] as number)) r.reverse();
      const outline = this.tacked[r[0] as number] === true;
      const late = outline ? 0 : this.fray * rand(l, 2);
      let least = 0;
      for (const i of r) {
        // Never sewn before the one it comes from.
        least = Math.min(0.998, Math.max(least + 0.0004, ord(i) * share * (outline ? 0.5 : 1) + late));
        this.dir[i * 4 + 3] = least;
      }
      this.chained.push(r);
    }
    return this.chained;
  }

  cloth(p: P3, n: P3, c: Rgb, ord: number, hold: Hold, flutter = 0, round = 0): number {
    this.cp.push(p[0], p[1], p[2]);
    this.cn.push(n[0], n[1], n[2]);
    this.cc.push(c[0], c[1], c[2]);
    this.cs.push(hold.a, hold.b ?? hold.a, 0, 0);
    this.cw.push(1 - (hold.w ?? 0), hold.w ?? 0, 0, 0);
    this.co.push(ord, flutter, Math.min(0.985, 0.13 + 0.87 * ord), round);
    return this.cp.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.ci.push(a, b, c);
  }

  /** As much of it as is on one side of her: 1 for her left. It has been cut, and it looks it. */
  half(m: 1 | -1): Pattern {
    const o = new Pattern();
    o.fray = this.fray;
    o.threads = this.threads;
    const four = [['pos', this.pos, o.pos], ['dir', this.dir, o.dir], ['nor', this.nor, o.nor], ['col', this.col, o.col], ['bone', this.bone, o.bone]] as const;
    for (let i = 0; i < this.count; i++) {
      if ((this.pos[i * 4] as number) * m < 0) continue;
      for (const [, from, to] of four) for (let k = 0; k < 4; k++) to.push(from[i * 4 + k] as number);
      o.on.push(this.on[i] as number);
      o.lane.push(this.lane[i] as number);
      o.tacked.push(this.tacked[i] as boolean);
      o.count++;
    }
    for (const [from, to] of [[this.cp, o.cp], [this.cn, o.cn], [this.cc, o.cc], [this.cs, o.cs], [this.cw, o.cw], [this.co, o.co]] as const) for (const v of from) to.push(v);
    for (let i = 0; i < this.ci.length; i += 3) {
      const t = [this.ci[i], this.ci[i + 1], this.ci[i + 2]] as [number, number, number];
      if (t.reduce((s, q) => s + (this.cp[q * 3] as number), 0) * m > 0) o.ci.push(...t);
    }
    return o;
  }
}

const HIDE = /* glsl */ `
attribute vec4 aSew;
uniform float uOn;
uniform float uCoverNow;
varying float vSew;
${SLIM}
${FLUTTER.replace('uniform float uTime;', '').replace('uniform vec3 uWind;', '')}
`;

/** A step that visits every place once and never two neighbours in a row. */
function strideFor(n: number): number {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  let s = Math.max(1, Math.floor(n * 0.618));
  while (gcd(s, n) !== 1) s++;
  return s;
}

/** The same stitches, for somebody else to be drawn in. There is only ever the one set of them. */
export function lentStitches(g: THREE.InstancedBufferGeometry): THREE.InstancedBufferGeometry {
  const own = new THREE.InstancedBufferGeometry();
  own.setIndex(g.getIndex());
  for (const [k, a] of Object.entries(g.attributes)) own.setAttribute(k, a);
  own.instanceCount = g.instanceCount;
  return own;
}

/** For every bone, how far off it the furthest of whatever hangs from it is; or less than nothing, if nothing does. */
function reaches(thread: THREE.BufferGeometry, cloth: THREE.BufferGeometry, skeleton: THREE.Skeleton): Float32Array {
  const out = new Float32Array(skeleton.bones.length).fill(-1);
  const p = new THREE.Vector3();
  const hangs = (at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, by: (i: number) => readonly [number, number, number]): void => {
    for (let i = 0; i < at.count; i++) {
      const [a, b, w] = by(i);
      for (const [n, k] of [[a, 1 - w], [b, w]] as const) {
        const back = skeleton.boneInverses[n];
        if (back && k > 0.001) out[n] = Math.max(out[n] as number, p.fromBufferAttribute(at, i).applyMatrix4(back).length());
      }
    }
  };
  const on = thread.getAttribute('iBone');
  hangs(thread.getAttribute('iPos'), (i) => [on.getX(i), on.getY(i), on.getZ(i)]);
  const [bone, much] = [cloth.getAttribute('skinIndex'), cloth.getAttribute('skinWeight')];
  if (bone && much) hangs(cloth.getAttribute('position'), (i) => [bone.getX(i), bone.getY(i), much.getY(i)]);
  return out;
}

/** So many of the longest threads, and never all from the one place. */
function pick(p: Pattern, chain: number[][], many: number): Row[] {
  if (many <= 0) return [];
  const all = chain.filter((r) => r.length > 6).map((r) => {
    const run = new Float32Array(r.length);
    for (let k = 1; k < r.length; k++) {
      const [a, b] = [(r[k - 1] as number) * 4, (r[k] as number) * 4];
      run[k] = (run[k - 1] as number) + Math.hypot((p.pos[b] as number) - (p.pos[a] as number), (p.pos[b + 1] as number) - (p.pos[a + 1] as number), (p.pos[b + 2] as number) - (p.pos[a + 2] as number));
    }
    return { r, run };
  });
  const long = [...all].sort((a, b) => (b.run[b.run.length - 1] as number) - (a.run[a.run.length - 1] as number)).slice(0, Math.max(many, Math.ceil(all.length * 0.55)));
  const kept = new Set(long);
  const fair = all.filter((q) => kept.has(q));
  const every = Math.max(1, fair.length / many);
  const out: Row[] = [];
  for (let i = 0; i < many && Math.floor((i + 0.5) * every) < fair.length; i++) {
    const { r, run } = fair[Math.floor((i + 0.5) * every)] as (typeof fair)[number];
    const at = new Float32Array(r.length * 3);
    const bone = new Float32Array(r.length * 3);
    const ord = new Float32Array(r.length);
    r.forEach((q, k) => {
      for (let c = 0; c < 3; c++) {
        at[k * 3 + c] = p.pos[q * 4 + c] as number;
        bone[k * 3 + c] = p.bone[q * 4 + c] as number;
      }
      ord[k] = p.dir[q * 4 + 3] as number;
    });
    // Whatever colour most of it is.
    const mid = (r[Math.floor(r.length * 0.45)] as number) * 4;
    out.push({ at, bone, ord, run, color: [p.col[mid] as number, p.col[mid + 1] as number, p.col[mid + 2] as number] });
  }
  return out;
}

/*
 * These two are out here because anything in the same room as a shader that hasn't been needed yet is kept for as long
 * as the shader is: every pattern there had ever been was still in a drawer, and it came to a hundred megabytes.
 */

/** Every stitch, dealt out like cards, so that the first third of them is a fair sample of the whole. */
function threaded(g: THREE.BufferGeometry, p: Pattern): void {
  const deal = strideFor(p.count);
  const put = (name: string, a: ArrayLike<number>, n: number): void => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < p.count; i++) for (let k = 0; k < n; k++) out[((i * deal) % p.count) * n + k] = a[i * n + k] as number;
    g.setAttribute(name, new THREE.InstancedBufferAttribute(out, n));
  };
  put('iPos', p.pos, 4);
  put('iDir', p.dir, 4);
  put('iNor', p.nor, 4);
  put('iCol', p.col, 4);
  put('iBone', p.bone, 4);
  put('iOn', p.on, 1);
}

/** And the cloth that goes underneath. */
function cut(p: Pattern): THREE.BufferGeometry {
  const c = new THREE.BufferGeometry();
  c.setAttribute('position', new THREE.Float32BufferAttribute(p.cp, 3));
  c.setAttribute('normal', new THREE.Float32BufferAttribute(p.cn, 3));
  c.setAttribute('color', new THREE.Float32BufferAttribute(p.cc, 3));
  c.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(p.cs, 4));
  c.setAttribute('skinWeight', new THREE.Float32BufferAttribute(p.cw, 4));
  c.setAttribute('aSew', new THREE.Float32BufferAttribute(p.co, 4));
  const n = p.cp.length / 3;
  const surf = new Float32Array(n * 4);
  const bake = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    surf.set([LAYER.weave, 3.2, 0.95, 0.15], i * 4);
    bake.set([1, 0], i * 2);
  }
  c.setAttribute('aSurf', stuffs(surf));
  c.setAttribute('aBake', new THREE.BufferAttribute(bake, 2));
  c.setIndex(p.ci);
  return c;
}

const HERE = new THREE.Matrix4();
const EVERYWHERE = new THREE.Sphere(new THREE.Vector3(), Infinity);

/** A finished piece: thread, the cloth beneath it, and the cloth's shadow. */
const GOLDEN = new THREE.Vector4(0.74, 0.4, 0.075, 0.3);

export class Embroidery {
  readonly group = new THREE.Group();
  readonly thread: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly cloth: THREE.SkinnedMesh;
  readonly shade: THREE.SkinnedMesh;
  private readonly past = new Float32Array(PAST);
  private readonly now = { value: 0 };
  /** One while it is being sewn on, whole; and nought once it has been, when it is only ever as good as the thread left in it. */
  private readonly on = { value: 1 };
  /** How long it has been all there. */
  private whole = 0;
  /** It makes no difference to some things which way they are sewn. */
  private readonly plain: boolean;
  /** How much of its shadow there is: as much as there is of it, unless the shadow has got there first. */
  private readonly dusk = { value: 0 };
  ahead = 0;
  /** And how much of that has been asked to stand out of the light for a moment. */
  aside = 0;
  /** What they meant by it: one for well, and one below nought for badly. */
  readonly mood = { value: 0 };
  /** The colour of whoever's thread it was before, and whether it was anybody's. */
  readonly lent = { value: new THREE.Vector4(0, 0, 0, 0) };
  private readonly since = { value: 0 };
  /** Nobody pulls it: every stitch goes its own way. */
  readonly free = { value: 0 };
  private readonly lash = { value: 1 };
  readonly glow = { value: 1 };
  /** How long its loose ends are. Small things have short ones. */
  readonly fly = { value: 1 };
  /** How much thicker the thread is than it was meant to be, if somebody is making do. */
  plump = 1;
  /** How much fatter each one is than it was sewn, and how much longer. */
  private readonly fat = { value: new THREE.Vector2(1, 1) };
  /** Silk, or something a good deal cheaper. */
  readonly sheen = { value: 0.8 };
  /** Black to begin with, so that a bad word can't make it any blacker: it goes grey round the edges, and red in the eye. */
  readonly ash = { value: 0 };
  /** How much of the thread they used was gold, whatever colour it ought to have been. */
  readonly gild = { value: 0 };
  /** Or whatever they used instead of gold: what colour that is, and how much of that the darkest of it still has. */
  readonly into = { value: GOLDEN };
  /** How fast loose thread goes up instead of down. */
  readonly rise = { value: 0 };
  /** How much of it has been taken out of the way of whoever is playing, because they are in it. Nobody else can tell. */
  readonly away = { value: 0 };
  private tick = 0;
  cover = 0;
  readonly count: number;
  /** How far through the sewing the last of the cloth is needed: it is all there some time before the last thread is. */
  private readonly share: number;
  skeleton: THREE.Skeleton;
  /** How much of it there is meant to be, when it has finished. */
  to = 0;
  /** The threads that can be seen to come out, if it was asked for any: the long ones, from all over. */
  readonly rows: readonly Row[];

  /** `p` is what to sew; or a piece that has been sewn already, and this is the same one again on somebody else's bones. */
  constructor(p: Pattern | Embroidery, skeleton: THREE.Skeleton, layer: number, o: { shadow?: boolean; solid?: boolean; vast?: boolean; /** How big a hole there is in it, if it isn't as big as everybody else's. */ hole?: { value: number }; loose?: number; /** Whether thread comes out of this one too, if it is one that has been sewn already. */ again?: boolean; /** Whose shadow it is part of, if that has ideas of its own. */ shade?: Shadow } = {}) {
    if (!skeleton.boneTexture) skeleton.computeBoneTexture();
    this.count = p.count;
    this.share = p instanceof Embroidery ? p.share : 1 - p.fray;
    this.plain = p instanceof Embroidery ? p.plain : p.fray === 0;
    if (this.plain) this.on.value = 0;
    this.skeleton = skeleton;
    const g = p instanceof Embroidery ? lentStitches(p.thread.geometry) : stitchGeometry();
    if (p instanceof Embroidery) this.rows = o.again ? p.rows : [];
    else {
      this.rows = pick(p, p.chain(), o.loose ?? 0);
      threaded(g, p);
    }
    g.instanceCount = p.count;
    this.thread = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: night.uTime,
          uBoil: night.uBoil,
          uWind: night.uWind,
          ...AIRS,
          uDrain: night.uDrain,
          uPixel: night.uPixel,
          uSeen: night.uSeen,
          uPeep: night.uPeep,
          uVast: o.hole ?? night.uVast,
          uPlaster: night.uPlaster,
          uHole: night.uHole,
          ...her,
          uLash: this.lash,
          uGlow: this.glow,
          uFly: this.fly,
          uFat: this.fat,
          uSheen: this.sheen,
          uAsh: this.ash,
          uMood: this.mood,
          uLent: this.lent,
          uGild: this.gild,
          uInto: this.into,
          uAway: this.away,
          uRise: this.rise,
          uCover: { value: this.past },
          uOn: this.on,
          uTick: this.since,
          uFree: this.free,
          uBones: { value: skeleton.boneTexture },
        },
        vertexShader: THREAD_VERT,
        fragmentShader: THREAD_FRAG,
        side: THREE.DoubleSide,
        defines: { ...(o.solid ? { SOLID: 1 } : {}), ...(o.vast ? { VAST: 1 } : {}) },
      }),
    );

    const c = p instanceof Embroidery ? p.cloth.geometry : cut(p);
    const own = { uCoverNow: this.now, uLash: this.lash, uOn: this.on };
    this.cloth = new THREE.SkinnedMesh(
      c,
      paint({
        key: 'told',
        solid: o.solid,
        vast: o.vast,
        side: THREE.DoubleSide,
        bump: 0.7,
        uniforms: { ...own, uAway: this.away, uPlaster: night.uPlaster, uHole: night.uHole, uBrought: BROUGHT, ...(o.hole ? { uVast: o.hole } : {}) },
        declare: HIDE,
        sway: 'transformed += flutter(position, aSew.y); vSew = uOn > 0.5 ? aSew.z : aSew.x; if (uOn > 0.5) transformed -= objectNormal * aSew.w * (1.0 - slim(uCoverNow, vSew));',
        declareFragment: `uniform float uCoverNow; uniform float uAway; varying float vSew;${PLASTER}${o.solid ? '' : HERSELF}`,
        tint: `if (plastered(vSpot.xyz) || vSew > uCoverNow + (eaten(vRest) - 0.5) * 0.09${o.solid ? '' : ' || (uSeen.w > 0.5 && (eaten(vRest) < uAway * 1.2 - 0.1 || herself(vSpot.xyz) > 0.42 + 0.2 * eaten(vRest) || length(vSpot.xyz - cameraPosition) < 1.3 + (eaten(vRest) - 0.5) * 0.4))'}) discard;`,
      }),
    );
    this.cloth.bind(skeleton, new THREE.Matrix4());
    this.cloth.receiveShadow = true;
    this.shade = new THREE.SkinnedMesh(c, new THREE.MeshBasicMaterial({ color: 0, side: THREE.DoubleSide }));
    this.shade.bind(skeleton, new THREE.Matrix4());
    // Some shadows have a mind of their own.
    this.shade.frustumCulled = !o.shade;
    this.shade.castShadow = o.shadow !== false;
    for (const m of [this.thread, this.cloth, this.shade]) Object.defineProperty(m, 'boundingSphere', { get: () => this.ball(m) });
    this.shade.layers.set(layer);
    const hide = (m: THREE.Material): THREE.Material => {
      m.side = THREE.DoubleSide;
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, own, { uTime: night.uTime, uWind: night.uWind, uCoverNow: this.dusk }, o.shade?.uniforms ?? { uAct: STILL, uSide: ACROSS });
        s.vertexShader = s.vertexShader
          .replace('#include <common>', `#include <common>\nattribute vec4 aSew;\nuniform float uOn;\nuniform float uCoverNow;\nvarying float vSew;\n${SLIM}\n${FLUTTER}\n${ACT}`)
          .replace(
            '#include <skinning_vertex>',
            `#include <skinning_vertex>
vSew = uOn > 0.5 ? aSew.z : aSew.x;
if (uOn > 0.5) transformed -= ((boneMatX * skinWeight.x + boneMatY * skinWeight.y) * vec4(normal, 0.0)).xyz * aSew.w * (1.0 - slim(uCoverNow, vSew));
transformed = act(transformed + flutter(position, aSew.y));`,
          );
        // It stops where the sewing has got to, wherever in the cloth that is.
        s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float uCoverNow;\nvarying float vSew;\nvoid main() {\nif (vSew > uCoverNow) discard;');
      };
      return m;
    };
    this.shade.customDepthMaterial = hide(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    this.shade.customDistanceMaterial = hide(new THREE.MeshDistanceMaterial());
    this.group.add(this.thread, this.cloth, this.shade);
    this.group.visible = false;
  }

  /** How much of it is sewn, from 0 to 1, moving towards `to`. */
  update(dt: number, to: number, up = 2.4, down = 0.55, lash = 1): void {
    this.lash.value = lash;
    this.to = to;
    let left = dt;
    if (this.on.value > 0.5 && to > 0) {
      // Whatever it is worth, it goes on whole, and is whole for a moment. Then the first of the thread begins to come out of it.
      const need = (1 - this.cover) / up;
      this.cover = dt < need ? this.cover + up * dt : 1;
      this.whole = this.cover < 1 ? 0 : this.whole + Math.max(0, dt - need);
      left = this.whole - WHOLE;
      if (left > 0) this.on.value = 0;
    }
    if (left > 0 && (this.on.value < 0.5 || to <= 0)) this.cover = to > this.cover ? Math.min(to, this.cover + up * left) : Math.max(to, this.cover - down * left);
    this.tick += dt;
    while (this.tick >= STEP) {
      this.tick -= STEP;
      this.past.copyWithin(1, 0, PAST - 1);
    }
    this.past[0] = this.cover;
    this.since.value = this.tick;
    // Dark cloth comes away last, so that even threadbare it keeps its shape. But it doesn't go on first: the thread runs
    // ahead by itself and the cloth is only ever just behind it, or for half the time she would be wearing a paper cut-out.
    if (this.on.value > 0.5) this.now.value = this.cover;
    else {
      const all = this.cover + 0.05 * Math.min(1, this.cover * 7);
      this.now.value = Math.min(all, this.now.value + (this.share * up + 0.06) * dt);
    }
    this.dusk.value = Math.max(this.now.value * (1 - this.aside), this.ahead);
    const any = this.cover > 0.0005 || this.past.some((v) => v > 0.0005);
    this.thread.visible = this.cloth.visible = any;
    this.group.visible = any || this.ahead > 0;
    if (!any && !this.plain) {
      this.on.value = 1;
      this.whole = 0;
    }
  }

  /** Everywhere that any of it could be, as things stand: whatever isn't in the picture needn't be sewn. */
  private ball(m: THREE.Mesh): THREE.Sphere {
    const { center: c } = this.about;
    const { bones } = this.skeleton;
    this.reach ??= reaches(this.thread.geometry, this.cloth.geometry, this.skeleton);
    c.set(0, 0, 0);
    let [n, far] = [0, 0];
    for (const [i, r] of this.reach.entries()) {
      if (r < 0) continue;
      const e = (bones[i] as THREE.Bone).matrixWorld.elements;
      c.x += e[12];
      c.y += e[13];
      c.z += e[14];
      n++;
    }
    c.divideScalar(Math.max(1, n));
    for (const [i, r] of this.reach.entries()) {
      if (r < 0) continue;
      const e = (bones[i] as THREE.Bone).matrixWorld.elements;
      const big = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
      far = Math.max(far, Math.hypot(e[12] - c.x, e[13] - c.y, e[14] - c.z) + r * big);
    }
    // And there are ends that come loose. It is where it is in the world, whatever it has been put inside.
    this.about.radius = far + 1.6;
    return m.matrixWorld.equals(HERE) ? this.about : EVERYWHERE;
  }
  private readonly about = new THREE.Sphere();
  private reach: Float32Array | null = null;

  /** From far enough off it takes fewer stitches to cover it, so long as they are fatter ones; and so it does if there is a great deal else to look at. */
  seen(from: number, near: number, share = 1): void {
    const k = Math.max(0.3, share * Math.min(1, near / Math.max(from, 0.01)));
    this.thread.geometry.instanceCount = Math.ceil(this.count * k);
    // Fatter and longer at once, or from the other side of a field it is not stitching but sweetcorn.
    this.fat.value.set(k ** -0.52 * this.plump, k ** -0.4);
  }

  /** From across a green nobody can see that they have got an edge to them, and half of it will do. */
  ribbon(far: boolean): void {
    if (far === this.flat) return;
    this.flat = far;
    this.thread.geometry.setIndex(far ? RIBBON : FULL);
  }
  private flat = false;

  /** Moves it on to somebody else's bones. */
  hang(skeleton: THREE.Skeleton): void {
    if (!skeleton.boneTexture) skeleton.computeBoneTexture();
    this.skeleton = skeleton;
    this.reach = null;
    (this.thread.material.uniforms.uBones as THREE.IUniform).value = skeleton.boneTexture;
    this.cloth.bind(skeleton, new THREE.Matrix4());
    this.shade.bind(skeleton, new THREE.Matrix4());
  }

  /** It has been there all along. */
  stand(k = 1): void {
    this.cover = this.to = this.now.value = this.dusk.value = k;
    this.ahead = this.aside = 0;
    this.past.fill(k);
    this.on.value = 0;
    this.whole = WHOLE;
    this.thread.visible = this.cloth.visible = this.group.visible = k > 0;
  }

  clear(): void {
    this.cover = this.ahead = this.aside = this.to = 0;
    this.past.fill(0);
    this.on.value = this.plain ? 0 : 1;
    this.whole = 0;
    this.now.value = this.dusk.value = 0;
    this.group.visible = false;
  }
}
