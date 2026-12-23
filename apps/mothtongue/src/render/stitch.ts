// Embroidery. What is told is made of thread: each stitch is a real, separate thing, laid in offset
// rows over dark cloth and bowed up in the middle so that it catches the light. Every one of them
// remembers its place in the order of sewing, and which stitch the same thread goes on to next. So a
// lie goes on in rows, from the root to the tip, and it comes undone the way sewing does: somebody pulls
// an end, and a whole row runs out of the cloth in one long piece.

import * as THREE from 'three';
import type { P3 } from '../sculpt/shape.ts';
import { AIR, TUNNEL, night, paint } from './paint.ts';
import { LAYER } from './textures.ts';

export type Rgb = readonly [number, number, number];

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

/** One stitch: four points along, three across. Twelve triangles. */
function stitchGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  const p: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < 4; i++) for (const s of [-1, 0, 1]) p.push(i / 3, s, 0);
  for (let i = 0; i < 3; i++)
    for (let k = 0; k < 2; k++) {
      const a = i * 3 + k;
      idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  return g;
}

/** Shared light for thread: what the fire, the moon and the lantern do to floss. */
export const SATIN = /* glsl */ `
uniform vec4 uHer;
uniform vec3 uHerColor;
vec3 satin(vec3 p, vec3 n, vec3 t, vec3 v, vec3 base, float sheen) {
  vec3 light = mix(vec3(0.075, 0.066, 0.075), vec3(0.15, 0.18, 0.3), n.y * 0.5 + 0.5);
  vec3 shine = vec3(0.0);
  // Moon.
  vec3 l = normalize(uMoonDir + vec3(0.0, 0.25, 0.0));
  float d = max(0.0, dot(n, l) * 0.7 + 0.3);
  vec3 mc = vec3(0.42, 0.52, 0.86) * 0.95;
  light += mc * d * d;
  float th = dot(t, normalize(l + v));
  shine += mc * pow(max(0.0, 1.0 - th * th), 46.0) * max(0.0, dot(n, l) + 0.35);
  // Bonfire.
  vec3 f = uFire.xyz - p;
  float r = length(f);
  f /= r;
  d = max(0.0, dot(n, f) * 0.72 + 0.28);
  vec3 fc = vec3(1.0, 0.45, 0.16) * uFire.w * 15.0 / (1.0 + pow(r, 1.6));
  light += fc * d * d;
  th = dot(t, normalize(f + v));
  shine += fc * pow(max(0.0, 1.0 - th * th), 46.0) * max(0.0, dot(n, f) + 0.35);
  // Whatever she is giving off herself.
  if (uHer.w > 0.0) {
    vec3 h = uHer.xyz - p;
    float q = length(h) + 0.3;
    light += uHerColor * uHer.w * (0.6 + 0.4 * dot(n, h / q)) / (1.0 + q * q * 0.9);
  }
  return base * light + shine * mix(base, vec3(1.0), 0.45) * sheen;
}`;

/** Thread that shines more than this is an eye. */
const EYE = 3;

const LIFE = PAST * STEP;

const THREAD_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iDir;
attribute vec4 iNor;
attribute vec4 iCol;
attribute vec4 iBone;
attribute vec4 iLane;
attribute vec3 iSoft;
attribute vec3 iEase;
uniform float uCover[${PAST}];
uniform vec3 uWas[${PAST}];
uniform float uTick;
uniform float uYarn;
uniform float uFree;
uniform vec4 uPull;
uniform vec3 uFloss[3];
uniform float uScale;
uniform float uGlow;
uniform float uFly;
uniform float uRise;
uniform float uBoil;
uniform float uPixel;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vLong;
${FLUTTER}
${BONES_GLSL}
${AIR}
${SATIN}
${TUNNEL}
float rand(float s) { return fract(sin(s * 91.17) * 43758.5453); }

// When was this one last sewn, or last picked out? And how far has she gone since?
float sinceOf(float ord, bool here, out vec3 went) {
  went = vec3(0.0);
  for (int i = 1; i < ${PAST}; i++) {
    bool then = uCover[i] > ord;
    if (then != here) {
      float a = uCover[i - 1];
      float b = uCover[i];
      float k = abs(a - b) > 1e-5 ? clamp((a - ord) / (a - b), 0.0, 1.0) : 0.0;
      // Round the corners: she does not run in straight lines a ninth of a second long.
      vec3 q0 = uWas[max(i - 2, 0)];
      vec3 q1 = uWas[i - 1];
      vec3 q2 = uWas[i];
      vec3 q3 = uWas[min(i + 1, ${PAST - 1})];
      went = 0.5 * (2.0 * q1 + (q2 - q0) * k + (2.0 * q0 - 5.0 * q1 + 4.0 * q2 - q3) * k * k + (3.0 * q1 - q0 - 3.0 * q2 + q3) * k * k * k);
      return i == 1 ? k * uTick : uTick + (float(i - 2) + k) * ${STEP.toFixed(2)};
    }
  }
  return ${LIFE.toFixed(2)};
}

// A thread that has been let go of. Nothing at first; then it is drawn off towards whoever has hold of the other
// end, and it sags, and it still has all the kinks in it from having been sewn.
vec3 drawn(float g, float q) {
  float big = uPull.w / 1.7;
  float s = uPull.w * (g - 0.42 * (1.0 - exp(-g / 0.42))) * (0.7 + 0.6 * rand(q + 1.0));
  float a = q * 40.0;
  vec3 across = normalize(vec3(-uPull.z, 0.0, uPull.x) + vec3(1e-4, 0.0, 0.0));
  vec3 o = uPull.xyz * s + across * (rand(q + 2.0) - 0.5) * 0.9 * s;
  o.y += big * ((0.3 + 0.5 * rand(q + 3.0)) * (1.0 - exp(-g * g * 2.2)) - 0.3 * g * g);
  float round = 0.075 * big * (1.0 - exp(-g * g * 7.0)) * (1.0 - 0.4 * smoothstep(0.5, 1.5, g));
  float turn = g * (9.0 + 7.0 * rand(q + 4.0)) + a;
  float wide = 0.17 * big * (1.0 - exp(-g * g * 2.4));
  float roll = g * 5.6 - uTime * 2.6 + a;
  return o + across * (round * cos(turn) + wide * sin(roll)) + vec3(0.0, round * sin(turn) + wide * 0.7 * cos(roll * 0.83), 0.0);
}

float lane;
float step1;
float spare;

// Where a piece of the thread is, this far along towards the next stitch.
vec3 loose(mat4 m, float t, out float g, out bool in_) {
  float ord = iDir.w + step1 * t;
  bool here = uCover[0] > ord;
  vec3 went;
  float since = sinceOf(ord, here, went);
  in_ = here;
  // It keeps the shape of the sewing for a moment, and then relaxes.
  vec3 at = mix(iPos.xyz + iLane.xyz * t, iPos.xyz + iSoft + iEase * t, here ? 0.0 : smoothstep(0.02, 0.36, since));
  vec3 p = (m * vec4(at, 1.0)).xyz + flutter(at, iBone.w);
  g = here ? 0.0 : since;
  spare = 0.0;
  if (here) return p;
  // Never sewn at all, yet.
  if (since >= ${(LIFE - 0.02).toFixed(2)}) return p;
  spare = 1.0 - smoothstep(0.8, ${(LIFE - 2 * STEP).toFixed(2)}, since);
  return p + went + drawn(since, lane);
}

void main() {
  float t = position.x;
  float s = position.y;
  float seed = iNor.w;
  float ord = iDir.w;
  bool laned = iLane.w >= 0.0;
  lane = floor(iLane.w) / 512.0;
  step1 = laned ? fract(iLane.w) : 0.0;
  bool yarn = laned && lane < uYarn;
  bool here = uCover[0] > ord;
  vec3 went;
  float since = sinceOf(ord, here, went);
  // A sketch has no eyes: whoever is drawing puts those in themselves.
  bool eye = uScale > 1.01 && iCol.w > ${EYE.toFixed(1)};
  bool over = since >= (yarn || uFree > 0.5 ? ${(LIFE - 0.02).toFixed(2)} : 0.15);
  if (eye || (!here && over)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 rest = iPos.xyz;
  mat4 m = boneAt(iBone.x);
  if (iBone.z > 0.001) m = m * (1.0 - iBone.z) + boneAt(iBone.y) * iBone.z;
  vec3 p0 = (m * vec4(rest - iDir.xyz * 0.5, 1.0)).xyz + flutter(rest - iDir.xyz * 0.5, iBone.w);
  vec3 p1 = (m * vec4(rest + iDir.xyz * 0.5, 1.0)).xyz + flutter(rest + iDir.xyz * 0.5, iBone.w);
  vec3 n = normalize(mat3(m) * iNor.xyz);
  float grow = length(m[0].xyz);
  float w = iPos.w * uScale * grow;
#ifndef SOLID
  // Nor right up against the lens, where one thread is as big as a rope.
  if (here && (inTheWay(p0) > 0.0 || (uSeen.w > 0.5 && length(cameraPosition - p0) < 1.15 + 0.5 * rand(seed + 5.0)))) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif
  // Never thinner than the eye can follow.
  float dist = length(cameraPosition - p0);
  w = max(w, dist * uPixel * 1.35);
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
  float shown = 0.0;
  bool last = false;
  if (yarn) {
    // The end of a row, half in the cloth and half out of it, is one piece of thread all the same.
    float g;
    last = uCover[0] <= ord + step1;
    if (last) {
      bool in0;
      bool in1;
      float g1;
      vec3 a = loose(m, t, g, in0);
      float left = spare;
      float e = t > 0.5 ? -0.3 : 0.3;
      vec3 b = loose(m, t + e, g1, in1);
      vec3 q = p + n * arch * high;
      float k = in0 ? 0.0 : smoothstep(0.0, 0.16, g);
      p = mix(q, a, k);
      tan = normalize(mix(tan, normalize((b - a) * sign(e) + dir * 1e-4), k));
      float d = length(cameraPosition - p);
      side = normalize(mix(side, normalize(cross(normalize(cameraPosition - p), tan)), k));
      n = normalize(cross(tan, side));
      // It wears away from the free end, and never gets too fine to be drawn as one line.
      float fine = min(w * 0.55, 0.0135 * max(1.0, 0.45 * grow)) * (in0 ? 1.0 : left);
      fine = max(fine, d * uPixel * 1.55) * (in0 ? 1.0 : step(0.04, left)) * smoothstep(0.7, 1.7, d);
      w = mix(w, fine, k);
      shown = k;
    }
  }
  if (!last) {
    if (here) {
      // Going in: it comes up through the cloth, shoots across, and is pulled tight.
      float pull = clamp(since / 0.17, 0.0, 1.0);
      pull = 1.0 - (1.0 - pull) * (1.0 - pull);
      p = p0 + along * t * pull + n * arch * high * (1.0 + 2.2 * (1.0 - pull));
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
      vec3 wave = side * sin(t * 6.5 + uTime * 7.0 + a) + n * cos(t * 5.0 + uTime * 6.0 + a * 1.7);
      p += n * arch * high * (1.0 - curl);
      p += n * free * 0.09 * uFly + drift * (0.75 + 0.5 * t) * mix(1.0, uFly, 0.6) + dir * (t - 0.5) * curl * (0.16 + 0.14 * rand(seed + 2.0)) * uFly;
      p += wave * curl * (0.03 + 0.055 * t) * uFly;
      tan = normalize(mix(tan, dir + wave * 0.6, curl));
      side = normalize(cross(normalize(cameraPosition - p), tan));
      n = normalize(cross(tan, side));
      w *= mix(1.0, 0.62, curl) * smoothstep(${(LIFE - 0.05).toFixed(2)}, ${(LIFE - 0.55).toFixed(2)}, g * (1.0 + 0.5 * uRise));
    }
  }
  // Yarn is as thick at one end of a stitch as at the other.
  float taper = last ? 1.0 : 0.62 + 0.38 * smoothstep(0.0, 0.3, min(t, 1.0 - t));
  p += side * s * w * 0.5 * taper + n * (1.0 - abs(s)) * w * 0.42 * taper;
  vec3 nn = normalize(n + side * s * 0.95);
  vec3 v = normalize(cameraPosition - p);
  // Stitches settle and shift under the lamp, like everything else on the set.
  float held = 0.93 + 0.14 * rand(seed + floor(uBoil) * 0.37);
  // Pulled straight, it turns out to have been all one colour.
  vec3 dye = mix(iCol.rgb, uFloss[int(rand(lane + 6.0) * 2.99)], shown);
  vCol = satin(p, nn, tan, v, dye * held, 0.8) + dye * (mix(iCol.a * uGlow, 0.42, shown) + hot * 0.9);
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
  float ply = sin((turns + vAt.y * 0.8) * 3.14159 * 1.4) * seen;
  float round = 1.0 - min(1.0, vAt.y * vAt.y);
  vec3 c = clamp(vCol, 0.0, 12.0) * (0.46 + 0.54 * round) * (0.89 + 0.18 * ply);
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

/** Stitches and cloth being laid out, before they are handed to the card. */
export class Pattern {
  readonly pos: number[] = [];
  readonly dir: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly bone: number[] = [];
  /** Which thread each stitch belongs to. Stitches of one thread are laid down in order. */
  readonly lane: number[] = [];
  /** The thread being sewn with. Below nought, every stitch is its own. */
  thread = -1;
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

  stitch(p: P3, d: P3, n: P3, width: number, c: Rgb, glow: number, ord: number, hold: Hold, flutter = 0): void {
    this.pos.push(p[0], p[1], p[2], width);
    this.dir.push(d[0], d[1], d[2], Math.min(0.999, Math.max(0, ord)));
    const s = Math.sin(this.count * 12.9898 + p[0] * 78.233) * 43758.5453;
    this.nor.push(n[0], n[1], n[2], s - Math.floor(s));
    this.col.push(c[0], c[1], c[2], glow);
    this.bone.push(hold.a, hold.b ?? hold.a, hold.w ?? 0, flutter);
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
  private chained: Float32Array | null = null;
  /** The same thread once it has relaxed: how far each stitch is from there, and from there to the next. */
  soft = new Float32Array(0);
  ease = new Float32Array(0);

  /** From each stitch to the next one along its thread, and how much later that is sewn. */
  chain(): Float32Array {
    if (this.chained) return this.chained;
    const out = new Float32Array(this.count * 4);
    this.chained = out;
    this.soft = new Float32Array(this.count * 3);
    this.ease = new Float32Array(this.count * 3);
    const rows = new Map<number, number[]>();
    const share = 1 - this.fray;
    // The cloth lasts as long as there is one thread left in it.
    for (let i = 0; i < this.co.length; i += 2) this.co[i] = (this.co[i] as number) * share;
    for (let i = 0; i < this.count; i++) {
      out[i * 4 + 3] = -1;
      const l = this.lane[i] as number;
      if (l < 0) this.dir[i * 4 + 3] = (this.dir[i * 4 + 3] as number) * share;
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
      const seed = Math.floor(rand(l, 1) * 511);
      const late = this.fray * rand(l, 2);
      let least = 0;
      for (const i of r) {
        // Never sewn before the one it comes from.
        least = Math.min(0.998, Math.max(least + 0.0004, ord(i) * share + late));
        this.dir[i * 4 + 3] = least;
      }
      r.forEach((i, k) => {
        const next = r[k + 1];
        const d = i * 4;
        if (next === undefined) {
          for (let c = 0; c < 3; c++) out[d + c] = (this.dir[d + c] as number) * 0.8;
          out[d + 3] = seed + 0.004;
          return;
        }
        let same = 0;
        for (let c = 0; c < 3; c++) {
          out[d + c] = (this.pos[next * 4 + c] as number) - (this.pos[d + c] as number);
          same += (out[d + c] as number) * (this.dir[d + c] as number);
        }
        if (same < 0) for (let c = 0; c < 3; c++) this.dir[d + c] = -(this.dir[d + c] as number);
        out[d + 3] = seed + Math.min(0.9, Math.max(0.0003, ord(next) - ord(i)));
      });
      // Smoothed over about a tenth of its length, twice.
      const n = r.length;
      const wide = Math.max(1, Math.min(14, Math.round((0.05 * n) / Math.max(0.05, ord(r[n - 1] as number) - ord(r[0] as number)))));
      let line = r.map((i) => [this.pos[i * 4], this.pos[i * 4 + 1], this.pos[i * 4 + 2]] as [number, number, number]);
      for (let pass = 0; pass < 2; pass++)
        line = line.map((_, k) => {
          const w = Math.min(wide, k, n - 1 - k);
          const m: [number, number, number] = [0, 0, 0];
          for (let q = k - w; q <= k + w; q++) for (let c = 0; c < 3; c++) m[c as 0] += ((line[q] as number[])[c] as number) / (2 * w + 1);
          return m;
        });
      r.forEach((i, k) => {
        const a = line[k] as [number, number, number];
        const b = line[k + 1];
        for (let c = 0; c < 3; c++) {
          this.soft[i * 3 + c] = (a[c as 0] as number) - (this.pos[i * 4 + c] as number);
          this.ease[i * 3 + c] = b ? (b[c as 0] as number) - a[c as 0] : (out[i * 4 + c] as number) * 0.5;
        }
      });
    }
    return out;
  }

  cloth(p: P3, n: P3, c: Rgb, ord: number, hold: Hold, flutter = 0): number {
    this.cp.push(p[0], p[1], p[2]);
    this.cn.push(n[0], n[1], n[2]);
    this.cc.push(c[0], c[1], c[2]);
    this.cs.push(hold.a, hold.b ?? hold.a, 0, 0);
    this.cw.push(1 - (hold.w ?? 0), hold.w ?? 0, 0, 0);
    this.co.push(ord, flutter);
    return this.cp.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.ci.push(a, b, c);
  }
}

const HIDE = /* glsl */ `
attribute vec2 aSew;
uniform float uCoverNow;
varying float vSew;
${FLUTTER.replace('uniform float uTime;', '').replace('uniform vec3 uWind;', '')}
`;

/** A step that visits every place once and never two neighbours in a row. */
function strideFor(n: number): number {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  let s = Math.max(1, Math.floor(n * 0.618));
  while (gcd(s, n) !== 1) s++;
  return s;
}

/** A finished piece: thread, the cloth beneath it, and the cloth's shadow. */
export class Embroidery {
  readonly group = new THREE.Group();
  readonly thread: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly cloth: THREE.SkinnedMesh;
  readonly shade: THREE.SkinnedMesh;
  private readonly past = new Float32Array(PAST);
  private readonly now = { value: 0 };
  /** Where it was hung, all that time, less where it is hung now. */
  private readonly was = new Float32Array(PAST * 3);
  private readonly spot = new Float32Array(PAST * 3);
  private readonly since = { value: 0 };
  /** What share of the threads is seen to run out in one piece; the rest slip through to the back. */
  readonly yarn = { value: 0 };
  /** Nobody pulls it: every stitch goes its own way. */
  readonly free = { value: 0 };
  /** Which way it is being pulled out, and how fast. */
  readonly pull = { value: new THREE.Vector4(0, 0.3, 0, 1.7) };
  /** The colours the thread turns out to be, once it is out. */
  readonly floss = { value: [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)] };
  private readonly lash = { value: 1 };
  readonly glow = { value: 1 };
  /** Fattens or thins every thread at once. */
  readonly scale = { value: 1 };
  /** How long its loose ends are. Small things have short ones. */
  readonly fly = { value: 1 };
  /** How fast loose thread goes up instead of down. */
  readonly rise = { value: 0 };
  private tick = 0;
  cover = 0;
  readonly count: number;
  /** How many separate threads it took. */
  readonly threads: number;

  constructor(p: Pattern, skeleton: THREE.Skeleton, layer: number, o: { shadow?: boolean; solid?: boolean; vast?: boolean } = {}) {
    if (!skeleton.boneTexture) skeleton.computeBoneTexture();
    this.count = p.count;
    this.threads = p.threads;
    const g = stitchGeometry();
    // Dealt out like cards, so that the first third of them is a fair sample of the whole.
    const deal = strideFor(p.count);
    const chain = p.chain();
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
    put('iLane', chain, 4);
    put('iSoft', p.soft, 3);
    put('iEase', p.ease, 3);
    g.instanceCount = p.count;
    this.thread = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: night.uTime,
          uBoil: night.uBoil,
          uWind: night.uWind,
          uFire: night.uFire,
          uMoonDir: night.uMoonDir,
          uAirDark: night.uAirDark,
          uAirMoon: night.uAirMoon,
          uDrain: night.uDrain,
          uPixel: night.uPixel,
          uSeen: night.uSeen,
          uPeep: night.uPeep,
          ...her,
          uLash: this.lash,
          uGlow: this.glow,
          uFly: this.fly,
          uRise: this.rise,
          uScale: this.scale,
          uCover: { value: this.past },
          uWas: { value: this.was },
          uTick: this.since,
          uYarn: this.yarn,
          uFree: this.free,
          uPull: this.pull,
          uFloss: this.floss,
          uBones: { value: skeleton.boneTexture },
        },
        vertexShader: THREAD_VERT,
        fragmentShader: THREAD_FRAG,
        side: THREE.DoubleSide,
        defines: { ...(o.solid ? { SOLID: 1 } : {}), ...(o.vast ? { VAST: 1 } : {}) },
      }),
    );
    this.thread.frustumCulled = false;

    const c = new THREE.BufferGeometry();
    c.setAttribute('position', new THREE.Float32BufferAttribute(p.cp, 3));
    c.setAttribute('normal', new THREE.Float32BufferAttribute(p.cn, 3));
    c.setAttribute('color', new THREE.Float32BufferAttribute(p.cc, 3));
    c.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(p.cs, 4));
    c.setAttribute('skinWeight', new THREE.Float32BufferAttribute(p.cw, 4));
    c.setAttribute('aSew', new THREE.Float32BufferAttribute(p.co, 2));
    const n = p.cp.length / 3;
    const surf = new Float32Array(n * 4);
    const bake = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      surf.set([LAYER.weave, 3.2, 0.95, 0.15], i * 4);
      bake.set([1, 0], i * 2);
    }
    c.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4));
    c.setAttribute('aBake', new THREE.BufferAttribute(bake, 2));
    c.setIndex(p.ci);
    const own = { uCoverNow: this.now, uLash: this.lash };
    this.cloth = new THREE.SkinnedMesh(
      c,
      paint({
        key: 'told',
        solid: o.solid,
        vast: o.vast,
        side: THREE.DoubleSide,
        bump: 0.7,
        uniforms: own,
        declare: HIDE,
        sway: 'transformed += flutter(position, aSew.y); vSew = aSew.x;',
        declareFragment: 'uniform float uCoverNow; varying float vSew;',
        tint: `if (vSew > uCoverNow + (grain.height - 0.5) * 0.09${o.solid ? '' : ' || (uSeen.w > 0.5 && length(vSpot.xyz - cameraPosition) < 1.3 + (grain.height - 0.5) * 0.5)'}) discard;`,
      }),
    );
    this.cloth.bind(skeleton, new THREE.Matrix4());
    this.cloth.frustumCulled = false;
    this.cloth.receiveShadow = true;
    this.shade = new THREE.SkinnedMesh(c, new THREE.MeshBasicMaterial({ color: 0, side: THREE.DoubleSide }));
    this.shade.bind(skeleton, new THREE.Matrix4());
    this.shade.frustumCulled = false;
    this.shade.castShadow = o.shadow !== false;
    this.shade.layers.set(layer);
    const hide = (m: THREE.Material): THREE.Material => {
      m.side = THREE.DoubleSide;
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, own, { uTime: night.uTime, uWind: night.uWind });
        s.vertexShader = s.vertexShader
          .replace('#include <common>', `#include <common>\nattribute vec2 aSew;\nuniform float uCoverNow;\n${FLUTTER}`)
          .replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed += flutter(position, aSew.y);\nif (aSew.x > uCoverNow) transformed = vec3(0.0, -90.0, 0.0);');
      };
      return m;
    };
    this.shade.customDepthMaterial = hide(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    this.shade.customDistanceMaterial = hide(new THREE.MeshDistanceMaterial());
    this.group.add(this.thread, this.cloth, this.shade);
    this.group.visible = false;
  }

  /** How much of it is sewn, from 0 to 1, moving towards `to`. `at` is where whoever is wearing it is. */
  update(dt: number, to: number, up = 2.4, down = 0.55, lash = 1, at?: { x: number; y: number; z: number }): void {
    this.lash.value = lash;
    this.cover = to > this.cover ? Math.min(to, this.cover + up * dt) : Math.max(to, this.cover - down * dt);
    this.tick += dt;
    while (this.tick >= STEP) {
      this.tick -= STEP;
      this.past.copyWithin(1, 0, PAST - 1);
      this.spot.copyWithin(3, 0, PAST * 3 - 3);
    }
    this.past[0] = this.cover;
    this.since.value = this.tick;
    // Dark cloth goes down first and comes away last, so that even threadbare it keeps its shape.
    this.now.value = this.cover + 0.05 * Math.min(1, this.cover * 7);
    if (at) {
      this.spot[0] = at.x;
      this.spot[1] = at.y;
      this.spot[2] = at.z;
      for (let i = 0; i < PAST * 3; i++) this.was[i] = (this.spot[i] as number) - (this.spot[i % 3] as number);
    }
    this.group.visible = this.cover > 0.0005 || this.past.some((v) => v > 0.0005);
  }

  /** Moves it on to somebody else's bones. */
  hang(skeleton: THREE.Skeleton): void {
    if (!skeleton.boneTexture) skeleton.computeBoneTexture();
    (this.thread.material.uniforms.uBones as THREE.IUniform).value = skeleton.boneTexture;
    this.cloth.bind(skeleton, new THREE.Matrix4());
    this.shade.bind(skeleton, new THREE.Matrix4());
  }

  /** Fewer, fatter stitches, for when it is only going to be seen small. */
  sketch(share: number): void {
    this.thread.geometry.instanceCount = Math.ceil(this.count * share);
    this.scale.value = share > 0 && share < 1 ? 1 / Math.sqrt(share) : 1;
  }

  /** All of it, at once, for a picture. Call what comes back to put everything as it was. */
  whole(share: number): () => void {
    const past = this.past.slice();
    const now = this.now.value;
    const seen = this.group.visible;
    this.past.fill(1);
    this.now.value = 1;
    this.group.visible = true;
    this.sketch(share);
    return () => {
      this.past.set(past);
      this.now.value = now;
      this.group.visible = seen;
      this.sketch(1);
    };
  }

  clear(): void {
    this.cover = 0;
    this.past.fill(0);
    this.now.value = 0;
    this.group.visible = false;
  }
}
