// The painted world. One material covers everything that is really there: felt, clay, cloth, wood and
// stone, lit softly the way wool is, with the night air between it and the eye.

import * as THREE from 'three';
import { WATER } from '../sim/lie.ts';
import { ALONG, ARCH, GATE, OUT, SQUARE, inTown, quayAt } from '../sim/valley.ts';
import { tint } from './palette.ts';
import { STUFF_OF } from './freight.ts';
import { stuff } from './stuff.ts';
import { LAYER, WAYS } from './textures.ts';

/** How many feet at once can leave rings on the water. */
export const PLASHES = 8;
/** How many places there can be that nobody has said anything about. */
const BARE = 6;
const rgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b);

/** Values every material shares. Change them here and the whole night changes. */
export const night = {
  uTime: { value: 0 },
  /** Steps eight times a second: the shimmer of wool that somebody has just had their fingers on. */
  uBoil: { value: 0 },
  /** How much of the grass there is any call for: less of it, where there are two pictures to be drawn in the time of one. */
  uMown: { value: 1 },
  uStuff: { value: null as THREE.DataArrayTexture | null },
  uMoonDir: { value: new THREE.Vector3(0, 0.2, -1) },
  uAirDark: { value: new THREE.Color('#0b1024') },
  uAirMoon: { value: new THREE.Color('#5c6b93') },
  uWind: { value: new THREE.Vector3(0.5, 0, -0.3) },
  uFire: { value: new THREE.Vector4(0, 1.2, 0, 1) },
  /** How far the colour has been squeezed out of things (being hurt, going down). */
  uDrain: { value: 0 },
  /** The story, on its way past, and how much light it is giving off. */
  uMoth: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** Where she is. Nothing nearer the camera is allowed to hide her. */
  uSeen: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** Where the stitched picture is, and how big. Nothing hides that either. */
  uPeep: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** What has been carried out of the way: where it stands, how far it reaches, and how much of it has gone. */
  uGone: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
  /** How wide a hole there is in a giant, all the way to her. Wider than the giant, if we are standing in it. */
  uVast: { value: 1.05 },
  /** How wide one dot of the screen is, a metre away. */
  uPixel: { value: 0.001 },
  /** Everything that has been written on the ground, from straight above; and what turns metres into the sides of it. */
  uMarks: { value: null as THREE.Texture | null },
  uFrame: { value: new THREE.Vector4(1 / 18.5, 1 / 18.5, 0, 0) },
  /** How high the mud comes up out of whichever river this is. */
  uShore: { value: WATER + 0.42 },
  /** How much of the red has gone out of everything. */
  uRed: { value: 0 },
  /** Where it is coming from, how far it has got, and nought if there is no such thing. */
  uQuiet: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** For when it goes the other way: how far it had got, and the places where there still isn't anything. */
  uWas: { value: new THREE.Vector3(0, 0, 0) },
  /** One for anything that has been brought there since. */
  uBrought: { value: 0 },
  uBare: { value: Array.from({ length: BARE }, () => new THREE.Vector3(0, 0, 0)) },
  /** The small fire by the gate, for anything that can see it in a puddle. */
  uSmallFire: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** How tall each of them is. */
  uTall: { value: new THREE.Vector2(3, 2.14) },
  /** Where somebody has just put a foot in it, and when. */
  uPlash: { value: Array.from({ length: PLASHES }, () => new THREE.Vector3(0, 0, -99)) },
  /** Who the water draws back from: where they are, how far, and how much it means it. */
  uParted: { value: [new THREE.Vector4(0, 0, 1, 0), new THREE.Vector4(0, 0, 1, 0)] },
  /** Everything that has been written along the road, unrolled. */
  uLane: { value: null as THREE.Texture | null },
  /** How far open the gate is, for whatever is lying in the road in front of it. */
  uAjar: { value: 1 },
  /** The inside of a wall: which way is indoors, how far along that is, and whether there is somebody stuck in it. */
  uPlaster: { value: new THREE.Vector4(1, 0, 0, 0) },
  /** And the hole in it: its middle, half its width, and how high the lintel is. */
  uHole: { value: new THREE.Vector3(0, 0.5, 2) },
  // What follows is what a night looks like. `day.ts` knows what a morning does.
  /** How far on the morning is: nought is the middle of the night, and one is the sun on the wall. */
  uDay: { value: 0 },
  /** What finds the edge of everything: the whole of the sky, and the side of it that the light is on. */
  uRim: { value: rgb(0.2, 0.27, 0.5) },
  uEdge: { value: rgb(0.4, 0.55, 1) },
  /** The sky: overhead, half way down, and where it meets the hills. */
  uHigh: { value: rgb(0.0052, 0.0082, 0.024) },
  uMid: { value: rgb(0.0155, 0.026, 0.066) },
  uLow: { value: rgb(0.026, 0.04, 0.082) },
  /** Clouds, and the side of them that the light is on. */
  uCloud: { value: rgb(0.03, 0.043, 0.085) },
  uLit: { value: rgb(0.34, 0.36, 0.42) },
  /** Where the sun is, or would be. */
  uSunAt: { value: new THREE.Vector3(0.63, 0.1, 0.77) },
  /** How much of the moon there is to be seen before it is dark. */
  uRisen: { value: 0.16 },
  /** Whether edges are being smoothed, so that something can be half there without being half dots. */
  uSmooth: { value: 1 },
  /** The moon in a puddle, or whatever else is up there. */
  uGlint: { value: rgb(1.5, 1.4, 1.15) },
  /** How thick the mist is, and how close to the light it glows: the higher, the closer. */
  uMist: { value: 1 },
  uLobe: { value: 7 },
  /** What thread has to shine in: the light itself, and what comes down from the sky and up from the ground. */
  uThread: { value: rgb(0.399, 0.494, 0.817) },
  uOver: { value: rgb(0.15, 0.18, 0.3) },
  uUnder: { value: rgb(0.075, 0.066, 0.075) },
};

/** Everything a shader has to be told before it can see through the air. */
export const AIRS = {
  uFire: night.uFire,
  uMoonDir: night.uMoonDir,
  uAirDark: night.uAirDark,
  uAirMoon: night.uAirMoon,
  uMist: night.uMist,
  uLobe: night.uLobe,
  uThread: night.uThread,
  uOver: night.uOver,
  uUnder: night.uUnder,
};

export const AIR = /* glsl */ `
uniform vec3 uMoonDir;
uniform vec3 uAirDark;
uniform vec3 uAirMoon;
uniform vec4 uFire;
uniform float uMist;
uniform float uLobe;
uniform vec3 uThread;
uniform vec3 uOver;
uniform vec3 uUnder;
/** What colour the mist is, looking this way. */
vec3 hazeAlong(vec3 dir) { return mix(uAirDark, uAirMoon, pow(clamp(dot(dir, uMoonDir) * 0.5 + 0.5, 0.0, 1.0), uLobe) * 0.85 + 0.05); }
vec3 throughAir(vec3 c, vec3 p, vec3 eye) {
  vec3 d = p - eye;
  float len = length(d);
  vec3 dir = d / max(len, 1e-3);
  // Mist lies in the low ground and thins out above it.
  float low = exp(-max(p.y + 3.0, 0.0) * 0.16);
  float f = 1.0 - exp(-max(len - 6.0, 0.0) * (0.0026 + 0.0105 * low) * uMist);
  vec3 haze = hazeAlong(dir);
  // Smoke near the fire catches its light.
  float warm = uFire.w * exp(-dot(p.xz - uFire.xz, p.xz - uFire.xz) * 0.006) * 0.05;
  return mix(c, haze + vec3(1.0, 0.45, 0.16) * warm, f);
}
`;

/** How far a point is inside the tunnel between the camera and her, or the picture: above nought, it is in the way. */
export const TUNNEL = /* glsl */ `
uniform vec4 uSeen;
uniform vec4 uPeep;
uniform vec4 uGone[6];
uniform float uVast;
// How much of whatever stands here has been taken away, all of it alike. Less than nothing if it is nobody's business.
float carriedOff(vec3 p) {
  float gone = -1.0;
  for (int i = 0; i < 6; i++) if (uGone[i].z > 0.0 && distance(p.xz, uGone[i].xy) < uGone[i].z) gone = max(gone, uGone[i].w);
  return gone;
}
float overPicture(vec3 p) {
  if (uPeep.w < 0.01) return -1.0;
  vec3 d = uPeep.xyz - cameraPosition;
  float len = length(d);
  d /= len;
  float t = dot(p - cameraPosition, d);
  // Up to a little behind it, so that a wall can't be standing in the middle of it either.
  if (t > len + uPeep.w * 0.16 || t < 0.0) return -1.0;
  // A clean edge: just wider than the frame, wherever along the way it is cut.
  return clamp((uPeep.w * t / len - length(p - cameraPosition - d * t)) * 7.0 / max(t / len, 0.2), -1.0, 1.0);
}
float inTheWay(vec3 p) {
  if (uSeen.w < 0.5) return -1.0;
  vec3 d = uSeen.xyz - cameraPosition;
  float len = length(d);
  d /= len;
  float t = dot(p - cameraPosition, d);
  float off = length(p - cameraPosition - d * t);
  // Wide at the camera's end, closing up before it reaches her.
#ifdef VAST
  // Something this big and this near has a hole in it the size of her, all the way to her.
  float wide = uVast * smoothstep(len + 0.5, len - 0.2, t);
#else
  float wide = 0.62 * smoothstep(len - 0.75, len - 1.7, t);
#endif
  return max(min(wide - off, wide > 0.0 ? 1.0 : -1.0) + smoothstep(0.75, 0.35, length(p - cameraPosition)), overPicture(p));
}
`;

/**
 * For what can't have a clean hole cut in it, like fire and loose thread: how much of it is left at `p`.
 * It thins to nothing between the camera and her, and wherever it is close enough to the lens to be all there is.
 */
export const PARTED = /* glsl */ `
float parted(vec3 p, float wide, float near, float whole) {
  float left = smoothstep(near, whole, distance(p, cameraPosition));
  if (uSeen.w < 0.5) return left;
  vec3 d = uSeen.xyz - cameraPosition;
  float len = length(d);
  d /= len;
  float t = dot(p - cameraPosition, d);
  float open = wide * smoothstep(len + 0.1, len - 0.6, t);
  float off = length(p - cameraPosition - d * t);
  return left * (open > 0.01 ? smoothstep(open * 0.5, open, off) : 1.0);
}
`;

export const TRIPLANAR = /* glsl */ `
uniform highp sampler2DArray uStuff;
struct Grain { vec3 slope; float height; float hollow; };
Grain grainAt(vec3 p, vec3 n, float layer) {
  vec3 w = pow(abs(n) + 1e-3, vec3(5.0));
  w /= w.x + w.y + w.z;
  vec4 a = texture(uStuff, vec3(p.zy, layer));
  vec4 b = texture(uStuff, vec3(p.xz, layer));
  vec4 c = texture(uStuff, vec3(p.xy, layer));
  Grain g;
  vec2 sa = a.xy * 2.0 - 1.0;
  vec2 sb = b.xy * 2.0 - 1.0;
  vec2 sc = c.xy * 2.0 - 1.0;
  g.slope = w.x * vec3(0.0, sa.y, sa.x) + w.y * vec3(sb.x, 0.0, sb.y) + w.z * vec3(sc.x, sc.y, 0.0);
  g.height = w.x * a.z + w.y * b.z + w.z * c.z;
  g.hollow = w.x * a.w + w.y * b.w + w.z * c.w;
  return g;
}
/** The same, for something that says which way its grain runs. */
Grain grainAlong(vec3 p, vec3 n, float laid) {
  float layer = floor(laid);
  float code = floor((laid - layer) * 2048.0 + 0.5) - 1.0;
  if (code < 0.0) return grainAt(p, n, layer);
  vec2 o = vec2(mod(code, ${WAYS.toFixed(1)}), floor(code / ${WAYS.toFixed(1)})) / ${((WAYS - 1) / 2).toFixed(1)} - 1.0;
  vec3 d = vec3(o.x + o.y, o.x - o.y, 0.0) * 0.5;
  d.z = 1.0 - abs(d.x) - abs(d.y);
  d = normalize(d);
  vec3 e = normalize(cross(abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), d));
  mat3 turn = mat3(d, e, cross(d, e));
  Grain g = grainAt(p * turn, n * turn, layer);
  g.slope = turn * g.slope;
  return g;
}
`;

/** What grows on stones. It starts in the cracks, and wherever it has got to there is an edge to it. */
const MOSS = tint('moss', 0.62);
const MOSSY = /* glsl */ `
{
  vec3 px = dFdx(vRest);
  vec3 py = dFdy(vRest);
  if (vLayer == ${LAYER.stone.toFixed(1)} && vSurf.z > 0.07) {
    float much = (vSurf.z - 0.05) / 0.95 + (0.5 - grain.height) * 0.55;
    float grown = smoothstep(0.45, 0.55, much);
    vec3 a = abs(restN);
    bool sideways = a.x > a.y && a.x > a.z;
    bool above = !sideways && a.y > a.z;
    vec2 at = sideways ? vRest.zy : above ? vRest.xz : vRest.xy;
    vec2 gx = sideways ? px.zy : above ? px.xz : px.xy;
    vec2 gy = sideways ? py.zy : above ? py.xz : py.xy;
    vec4 wool = textureGrad(uStuff, vec3(at * 3.4, ${LAYER.felt.toFixed(1)}), gx * 3.4, gy * 3.4);
    vec2 lie = wool.xy * 2.0 - 1.0;
    grain.slope = mix(grain.slope, sideways ? vec3(0.0, lie.y, lie.x) : above ? vec3(lie.x, 0.0, lie.y) : vec3(lie, 0.0), grown);
    grain.hollow = mix(grain.hollow, wool.w, grown);
    // Damp for a finger's width all round it.
    diffuseColor.rgb *= 1.0 - 0.42 * smoothstep(0.24, 0.46, much);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${MOSS.map((v) => v.toFixed(4)).join(', ')}) * (0.62 + 0.75 * wool.z), grown);
    fuzzHere = mix(0.05, 0.95, grown);
  }
}`;

/** Rings on the water, running out from every foot that goes in it. */
export const DRAWN_BACK = /* glsl */ `
uniform vec4 uParted[2];
// It can't quite keep still, however good she has always been to it.
float brimOf(vec4 who, float a) { return who.z * who.w * (1.0 + 0.05 * sin(a * 3.0 + uTime * 0.9) + 0.035 * sin(a * 5.0 - uTime * 1.6)); }
// How far inside the edge of it this is: nought at the edge, and one at her feet.
float partedAt(vec2 p) {
  float most = 0.0;
  for (int i = 0; i < 2; i++) {
    if (uParted[i].w < 0.01) continue;
    vec2 d = p - uParted[i].xy;
    most = max(most, 1.0 - length(d) / brimOf(uParted[i], atan(d.y, d.x)));
  }
  return clamp(most, 0.0, 1.0);
}`;
export const RINGS = /* glsl */ `
uniform vec3 uPlash[${PLASHES}];
vec2 ringsAt(vec2 p) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < ${PLASHES}; i++) {
    float age = uTime - uPlash[i].z;
    if (age < 0.0 || age > 1.8) continue;
    vec2 to = p - uPlash[i].xy;
    float q = length(to) + 1e-4;
    float front = 0.05 + age * 0.8;
    sum += to / q * sin((q - front) * 34.0) * exp(-age * 2.0) * smoothstep(front + 0.06, front - 0.03, q) * smoothstep(front - 0.5, front - 0.08, q);
  }
  return sum;
}`;

/**
 * When it goes quiet. It comes from somewhere, and goes outwards, and whatever it has been past is unbleached
 * linen: the colour first, and then the threads, one at a time, until there is nothing left but what was under it.
 * Below nought it hasn't got here; by one there is no colour left; by two there is nothing standing.
 */
export const QUIET = /* glsl */ `
uniform vec4 uQuiet;
uniform float uBrought;
uniform vec3 uWas;
uniform vec3 uBare[${BARE}];
float sinceQuiet(vec2 p) {
  if (uQuiet.w < 0.5 || uQuiet.w * uBrought > 1.5) return -1.0;
  vec2 d = p - uQuiet.xy;
  // It goes along some lanes before others.
  float round = atan(d.y, d.x);
  float ragged = 1.1 * sin(round * 9.0 + 0.7) + 0.7 * sin(round * 23.0 + d.x * 0.21);
  if (uQuiet.w < 1.5) return (uQuiet.z - length(d) + ragged) / 5.5;
  float s = (length(d) - uQuiet.z + ragged) / 5.5;
  for (int i = 0; i < ${BARE}; i++) s = max(s, (uBare[i].z - distance(p, uBare[i].xy) + 0.4 * ragged) / 2.2);
  return min(s, (uWas.z - distance(p, uWas.xy) + ragged) / 5.5);
}`;
/** What is standing comes down a little, as whatever was holding it up comes out. */
const SAG = /* glsl */ `if (uQuiet.w > 0.5) {
#ifdef USE_INSTANCING
  vec3 stood = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vec3 stood = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
  float loose = clamp((sinceQuiet(stood.xz) - 0.7) / 1.3, 0.0, 1.0);
  float own = 0.5 + 0.5 * sin(stood.x * 1.9 + stood.z * 2.7 + stood.y * 1.3);
  transformed.y -= loose * loose * (0.5 + 1.5 * own) * min(1.0, max(0.0, transformed.y) * 0.6 + 0.2);
  transformed.xz += loose * uWind.xz * (0.2 + 0.5 * own) * 0.5;
}`;
/** For the uniforms of anything that didn't come up out of the ground there. */
export const BROUGHT = { value: 1 };
const LINEN = tint('linen', 0.92)
  .map((v) => v.toFixed(4))
  .join(', ');
const REDS = /* glsl */ `
if (uRed > 0.0) {
  // Everything red, one after another.
  float red = max(0.0, diffuseColor.r - 1.5 * max(diffuseColor.g, diffuseColor.b));
  float turn = fract(sin(dot(floor(vRest * 4.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float gone = smoothstep(0.0, 0.35, uRed * 1.35 - turn);
  vec3 ash = vec3(diffuseColor.r * 0.42 + diffuseColor.g * 0.5) * vec3(1.0, 0.95, 0.84);
  diffuseColor.rgb = mix(diffuseColor.rgb, ash, gone * smoothstep(0.01, 0.06, red));
}`;
/** So many threads to the metre. */
const clothStanding = (many: number): string => /* glsl */ `
float linen = 0.0;
float since = sinceQuiet(vSpot.xz);
if (since > 0.0) {
  vec3 a = abs(restN);
  bool side = a.x > a.y && a.x > a.z;
  bool top = !side && a.y > a.z;
  vec2 q = (side ? vRest.zy : top ? vRest.xz : vRest.xy) * ${many.toFixed(1)};
  vec2 id = floor(q);
  vec2 off = (fract(q) - 0.5) * 2.0;
  // No thread goes all at once: it works loose from somewhere along it, and that end comes out first.
  float weft = fract(sin(id.y * 12.9898 + 4.1) * 43758.5453);
  float warp = fract(sin(id.x * 78.233 + 1.7) * 43758.5453);
  weft = clamp(weft * 0.8 + 0.2 * (0.5 + 0.5 * sin(q.x * 0.21 + weft * 40.0)), 0.0, 1.0);
  warp = clamp(warp * 0.8 + 0.2 * (0.5 + 0.5 * sin(q.y * 0.17 + warp * 40.0)), 0.0, 1.0);
  bool over = mod(id.x + id.y, 2.0) < 0.5;
  linen = smoothstep(0.0, 0.8, since * 1.5 - 0.5 * (over ? weft : warp));
  // Across, first, and then up and down.
  bool across = weft > (since - 0.7) * 1.35;
  bool down = warp > (since - 1.0) * 1.05;
  if (!((across && (down || abs(off.y) < 0.62)) || (down && abs(off.x) < 0.62))) discard;
  bool front = across && (over || !down);
  vec2 bow = front ? vec2(0.0, off.y) : vec2(off.x, 0.0);
  float body = 1.0 - 0.5 * dot(bow, bow) - 0.22 * (front ? off.x * off.x : off.y * off.y) * float(across && down);
  bow *= -0.85;
  grain.slope = mix(grain.slope, side ? vec3(0.0, bow.y, bow.x) : top ? vec3(bow.x, 0.0, bow.y) : vec3(bow, 0.0), linen);
  grain.hollow = mix(grain.hollow, body, linen);
  grain.height = mix(grain.height, 0.5, linen);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${LINEN}) * (0.5 + 0.5 * body) * (0.9 + 0.16 * (front ? weft : warp)), linen);
  fuzzHere = mix(fuzzHere, 0.45, linen);
}`;
/** And the ground, which is what all of it was sewn on. */
const CLOTH_LAID = /* glsl */ `
float linen = 0.0;
{
  float since = sinceQuiet(vSpot.xz);
  vec2 clothX = dFdx(vSpot.xz) * 1.12;
  vec2 clothY = dFdy(vSpot.xz) * 1.12;
  if (since > -0.3) {
    // It doesn't stop in a line. Every thread runs on out over the grass by itself until it gives up, some of them a long way.
    float far = distance(vSpot.xyz, cameraPosition);
    vec4 lump = texture(uStuff, vec3(vSpot.xz * 0.06, ${LAYER.brush.toFixed(1)}));
    float here = since + (lump.z - 0.5) * 0.4;
    // Nothing is holding the ends of them straight.
    vec2 q = vSpot.xz * 31.0 + (texture(uStuff, vec3(vSpot.zx * 0.11, ${LAYER.brush.toFixed(1)})).xy - 0.5) * 7.0 * smoothstep(0.5, -0.05, here);
    vec2 id = floor(q);
    vec2 side = (fract(q) - 0.5) * 2.0;
    vec2 blur = clamp(fwidth(q) * 1.6, 0.06, 1.0);
    vec2 ends = vec2(fract(sin(id.y * 12.9898 + 3.1) * 43758.5453), fract(sin(id.x * 78.233 + 1.3) * 43758.5453));
    vec2 out_ = smoothstep(0.0, 0.015 + 0.01 * far, here - vec2(0.02, 0.1) - 0.62 * ends * ends);
    float wide = mix(0.6, 1.3, smoothstep(0.3, 0.72, here));
    vec2 lies = out_ * (1.0 - smoothstep(wide - blur.yx, wide + blur.yx, abs(side.yx)));
    linen = max(max(lies.x, lies.y), smoothstep(0.62, 0.8, here));
    // From further off than anybody could count them, there are only more of them and fewer of them.
    linen = mix(linen, smoothstep(-0.02, 0.6, here), smoothstep(9.0, 24.0, far));
    float beside = max(max(out_.x * smoothstep(1.5, 0.6, abs(side.y)), out_.y * smoothstep(1.5, 0.6, abs(side.x))) - linen, 0.0) * smoothstep(20.0, 8.0, far);
    diffuseColor.rgb *= 1.0 - 0.62 * beside;
    // Whichever is on top is round.
    vec2 round_ = (lies.x > lies.y ? vec2(0.0, side.y) : vec2(side.x, 0.0)) * smoothstep(0.62, 0.3, here) * smoothstep(16.0, 6.0, far);
    if (linen > 0.0) {
      vec2 at = vSpot.xz * 1.12;
      // In a coarser and a coarser thread the further off it is, so that wherever it is looked at from it is cloth.
      float level = min(log2(max(far, 13.0) / 13.0) * 0.62, 2.999);
      float s1 = exp2(-1.6 * floor(level));
      float s2 = s1 * exp2(-1.6);
      vec4 weave = mix(textureGrad(uStuff, vec3(at * s1, ${LAYER.weave.toFixed(1)}), clothX * s1, clothY * s1), textureGrad(uStuff, vec3(at * s2, ${LAYER.weave.toFixed(1)}), clothX * s2, clothY * s2), smoothstep(0.35, 1.0, fract(level)));
      vec4 fine = textureGrad(uStuff, vec3(at * 0.23 + 0.31, ${LAYER.weave.toFixed(1)}), clothX * 0.23, clothY * 0.23);
      vec2 lie = (weave.xy * 2.0 - 1.0) * 0.9 + (fine.xy * 2.0 - 1.0) * 0.25;
      // It has been kept folded, in somebody's chest, for longer than anybody has been alive.
      vec2 fold = vec2(vSpot.x * 0.94 + vSpot.z * 0.34, vSpot.z * 0.94 - vSpot.x * 0.34) / vec2(6.4, 5.2);
      fold += 0.012 * sin(fold.yx * 7.0);
      vec2 over = (fract(fold) - 0.5) * vec2(6.4, 5.2);
      vec2 edge = 1.0 - smoothstep(0.02, 0.16 + 0.006 * far, 0.5 * vec2(6.4, 5.2) - abs(over));
      // One width of it was never going to be enough. Wherever two of them meet, somebody has sat and sewn it, both sides.
      float sewn = 0.0;
      {
        float off = 0.5 * 6.4 - abs(over.x);
        float run = fold.y * 5.2;
        float dash = smoothstep(0.32, 0.4, abs(fract(run * 1.9) - 0.5));
        sewn = (1.0 - dash) * (1.0 - smoothstep(0.035, 0.055 + 0.0012 * far, abs(off - 0.24))) * (1.0 - smoothstep(26.0, 60.0, far));
      }
      vec2 ridge = -sign(over) * edge * (1.0 - 2.0 * step(0.5, fract(floor(fold + 0.5).yx * 0.5 + floor(fold.yx) * 0.5))) * 0.34;
      // And it lies in long soft creases, wherever it is on a slope.
      vec2 slack = (texture(uStuff, vec3(vSpot.xz * 0.021 + 0.6, ${LAYER.brush.toFixed(1)})).xy - 0.5) * 0.55;
      vec2 lean = lie - round_ * 1.1 + vec2(ridge.x * 0.94 - ridge.y * 0.34, ridge.x * 0.34 + ridge.y * 0.94) + slack;
      // The only marks on it are hers.
      vec2 g = tiltHere();
      g *= smoothstep(0.02, 0.09, length(g));
      vec3 blank = vec3(${LINEN}) * (0.62 + 0.42 * weave.w) * (0.94 + 0.12 * fine.w) * (1.0 - 0.1 * max(edge.x, edge.y)) * (1.0 - 0.42 * mark.r) * (1.0 - 0.34 * sewn);
      grain.slope = mix(grain.slope, vec3(lean.x, 0.0, lean.y) + vec3(g.x, 0.0, g.y) * 1.3 / uBump, linen);
      grain.height = mix(grain.height, 0.5, linen);
      grain.hollow = mix(grain.hollow, 0.8, linen);
      diffuseColor.rgb = mix(diffuseColor.rgb, blank, linen);
      fuzzHere = mix(fuzzHere, 0.3, linen);
      damp *= 1.0 - linen;
      pool *= 1.0 - linen;
    }
  }
}`;

/** How long and how wide the unrolled picture of the road is, in metres. */
export const LANE = { long: 118, wide: 4.4 } as const;

/** What has been trodden into the ground, in the field, along the road, or in a street with stones on it. */
const TRODDEN = {
  land: /* glsl */ `
Grain flatAt(vec4 t) {
  Grain g;
  g.slope = vec3(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0);
  g.height = t.z;
  g.hollow = t.w;
  return g;
}
/** The felt of the hills, in a coarser and a coarser stitch the further off they are, like a cloth made by somebody who knew where people would stand. */
Grain groundAt(vec2 p, float scale, float far) {
  float level = min(log2(max(far, 14.0) / 14.0) * 0.5, 2.999);
  float s = scale * exp2(-2.0 * floor(level));
  vec2 gx = dFdx(p) * s;
  vec2 gy = dFdy(p) * s;
  return flatAt(mix(textureGrad(uStuff, vec3(p * s, 0.0), gx, gy), textureGrad(uStuff, vec3(p * s * 0.25, 0.0), gx * 0.25, gy * 0.25), smoothstep(0.3, 1.0, fract(level))));
}
uniform sampler2D uMarks;
uniform vec4 uFrame;
const float DOT = 0.021;
vec2 sheetAt(vec2 p) { return (p * uFrame.xy + uFrame.zw) * 0.5 + 0.5; }
vec4 marksAt(vec2 p) { return texture2D(uMarks, sheetAt(p)); }
float dentAt(vec2 p) { vec4 m = marksAt(p); return m.b * 0.02 - m.r * 0.034; }
vec4 marksHere() {
  vec2 q = abs(sheetAt(vSpot.xz) - 0.5);
  return max(q.x, q.y) < 0.4985 ? marksAt(vSpot.xz) : vec4(0.0);
}
vec2 tiltHere() { return vec2(dentAt(vSpot.xz + vec2(DOT, 0.0)) - dentAt(vSpot.xz - vec2(DOT, 0.0)), dentAt(vSpot.xz + vec2(0.0, DOT)) - dentAt(vSpot.xz - vec2(0.0, DOT))) / (2.0 * DOT); }
`,
  lane: /* glsl */ `
uniform sampler2D uLane;
varying vec4 vLane;
const float DOT = 0.026;
const vec2 ROLL = vec2(${LANE.long.toFixed(1)}, ${LANE.wide.toFixed(1)});
float dentAt(vec2 p) { vec4 m = texture2D(uLane, p); return m.b * 0.02 - m.r * 0.034; }
vec4 marksHere() { return abs(vLane.y - 0.5) < 0.495 && vLane.x > 0.0 && vLane.x < 1.0 ? texture2D(uLane, vLane.xy) : vec4(0.0); }
vec2 tiltHere() {
  vec2 a = vec2(DOT / ROLL.x, 0.0);
  vec2 b = vec2(0.0, DOT / ROLL.y);
  vec2 g = vec2(dentAt(vLane.xy + a) - dentAt(vLane.xy - a), dentAt(vLane.xy + b) - dentAt(vLane.xy - b)) / (2.0 * DOT);
  vec2 way = normalize(vLane.zw);
  return way * g.x + vec2(-way.y, way.x) * g.y;
}
`,
  sett: '',
} as const;

/** What anybody would see who was looking up out of the water. It has to come after `AIR`. */
export const SKY_IN = /* glsl */ `
uniform vec4 uSmallFire;
uniform vec2 uTall;
uniform float uDay;
uniform vec3 uLow;
uniform vec3 uMid;
uniform vec3 uHigh;
uniform vec3 uGlint;
/** The sky, the other way up. */
vec3 skyIn(vec3 d) {
  float moonward = saturate(dot(d, uMoonDir) * 0.5 + 0.5);
  vec3 up = mix(uAirDark * 1.6 + vec3(0.006, 0.01, 0.026), uAirMoon * 0.9, pow(moonward, 7.0) * 0.85 + 0.1);
  float h = saturate(d.y * 1.25);
  vec3 light = mix(mix(uLow, uMid, smoothstep(0.0, 0.28, h)), uHigh, smoothstep(0.22, 0.85, h)) + uAirMoon * 0.8 * pow(moonward, uLobe * 1.6);
  up = mix(up, light, smoothstep(0.0, 0.45, uDay));
  return up + uGlint * smoothstep(0.99955, 0.9998, dot(d, uMoonDir)) + uAirMoon * 0.8 * pow(moonward, 220.0);
}/** A fire standing on the ground, as somebody would see it who was looking out of the puddle. */
vec3 fireAlong(vec3 p, vec3 d, vec4 fire, float high) {
  vec2 to = fire.xz - p.xz;
  float t = dot(to, d.xz) / max(dot(d.xz, d.xz), 1e-4);
  if (t < 0.0 || fire.w < 0.01) return vec3(0.0);
  // How high it is says where its foot is.
  float y = (p.y + d.y * t - fire.y) / high + 0.467;
  float lick = 0.16 * sin(y * 9.0 - uTime * 11.0) + 0.1 * sin(y * 21.0 - uTime * 17.0 + 1.0);
  float off = abs(length(to - d.xz * t) * sign(to.x * d.z - to.y * d.x) + lick * high * 0.3 * y) / (high * 0.34);
  float wide = clamp(1.0 - y, 0.0, 1.0);
  float f = smoothstep(wide, wide * 0.35, off) * step(0.0, y) * smoothstep(1.0, 0.85, y);
  return mix(vec3(2.6, 1.15, 0.26), vec3(1.7, 0.36, 0.04), clamp(y * 1.1 + off * 0.5, 0.0, 1.0)) * f * fire.w;
}`;

/** Near the town there is more than sky in a puddle. The gatehouse is in it, standing on its head. */
const GATE_IN = ((): string => {
  const o = inTown(0, 0);
  const n = (x: number): string => x.toFixed(4);
  return /* glsl */ `
uniform float uAjar;
vec3 gateIn(vec3 p, vec3 d, vec3 sky) {
  vec2 q = p.xz - vec2(${n(o.x)}, ${n(o.z)});
  float v = dot(q, vec2(${n(OUT.x)}, ${n(OUT.z)}));
  float go = dot(d.xz, vec2(${n(OUT.x)}, ${n(OUT.z)}));
  if (v < ${n(GATE.v + 0.8)} || v > 34.0 || go > -0.04) return sky;
  float t = (${n(GATE.v + 0.74)} - v) / go;
  float u = dot(q + d.xz * t, vec2(${n(ALONG.x)}, ${n(ALONG.z)}));
  float y = p.y + d.y * t - ${n(SQUARE)};
  float a = abs(u);
  float soft = 0.05 + 0.012 * t;
  float tone = texture(uStuff, vec3(vec2(u, y) * vec2(0.42, 0.62), ${LAYER.brush.toFixed(1)})).z;
  float course = texture(uStuff, vec3(u * 0.11, floor(y * 2.6) * 0.37, ${LAYER.brush.toFixed(1)})).z;
  vec3 stone = vec3(0.32, 0.235, 0.14) * (0.45 + 0.6 * tone + 0.55 * course);
  // From the bottom up, which is from the top down: the wall, the legs and the arch, the room over it, and the thatch.
  vec3 c = stone;
  float solid = smoothstep(soft, -soft, y - ${n(ARCH.wall)}) * smoothstep(soft, -soft, ${n(quayAt(GATE.v) - 0.5)} - u) * smoothstep(soft, -soft, u - 11.4);
  float house = smoothstep(soft, -soft, a - 2.56);
  float r = length(vec2(u, max(0.0, y - ${n(ARCH.high - ARCH.half)})));
  // Boards, if it is shut. If it isn't there is a town in there, and it is still in the shade.
  vec3 within = mix(vec3(0.3, 0.155, 0.066) * (0.55 + 0.8 * tone) * (1.0 - 0.5 * smoothstep(0.42, 0.48, abs(fract(u * 3.2) - 0.5))), vec3(0.15, 0.125, 0.12) * (0.7 + 0.5 * tone), uAjar);
  vec3 leg = mix(stone * 1.55, within, smoothstep(soft, -soft, r - ${n(ARCH.half)}));
  leg = mix(leg, stone * 0.95, smoothstep(${n(ARCH.half + 0.36)} - soft, ${n(ARCH.half + 0.36)} + soft, r));
  c = mix(c, leg, house * smoothstep(soft, -soft, y - 3.34));
  vec3 lime = vec3(0.6, 0.48, 0.31) * (0.75 + 0.4 * tone);
  lime = mix(lime, vec3(0.07, 0.045, 0.03), max(smoothstep(0.13, 0.09, abs(y - 3.42)), smoothstep(0.1, 0.07, abs(a - 2.46))));
  lime = mix(lime, vec3(0.34, 0.03, 0.02), smoothstep(0.36, 0.32, abs(y - 4.2)) * smoothstep(0.86, 0.82, a));
  lime = mix(lime, vec3(1.5, 0.66, 0.16), smoothstep(0.36, 0.32, abs(y - 4.2)) * smoothstep(0.46, 0.42, a));
  c = mix(c, lime, house * smoothstep(-soft, soft, y - 3.34) * smoothstep(soft, -soft, y - 4.62));
  float thatch = smoothstep(soft, -soft, a - 2.85 + 0.12 * (y - 4.5)) * smoothstep(-soft, soft, y - 4.55) * smoothstep(soft, -soft, y - 6.5);
  c = mix(c, vec3(0.3, 0.17, 0.05) * (0.6 + 0.7 * tone), thatch);
  solid = max(max(solid, thatch), house * smoothstep(soft, -soft, y - 4.62)) * smoothstep(-soft, soft, y + 0.3);
  // By night there is only the window, and where the lamp is.
  float lit = smoothstep(0.35, 1.0, uDay);
  vec3 dark = c * vec3(0.045, 0.06, 0.12) + vec3(0.9, 0.36, 0.07) * house * smoothstep(0.36, 0.32, abs(y - 4.2)) * smoothstep(0.46, 0.42, a);
  return mix(sky, mix(dark, c, lit), solid);
}`;
})();

/** And what any of the above needs to be told. */
/** Cloth that has been squashed into a doorway stays on its own side of the wall. */
export const PLASTER = /* glsl */ `
uniform vec4 uPlaster;
uniform vec3 uHole;
bool plastered(vec3 p) {
  return uPlaster.w > 0.5 && dot(p.xz, uPlaster.xy) > uPlaster.z && (abs(dot(p.xz, vec2(-uPlaster.y, uPlaster.x)) - uHole.x) > uHole.y || p.y > uHole.z);
}`;

export const SKIES = { uSmallFire: night.uSmallFire, uAjar: night.uAjar, uDay: night.uDay, uLow: night.uLow, uMid: night.uMid, uHigh: night.uHigh, uGlint: night.uGlint, uTall: night.uTall };

/** A street: stones, the mud between them, and rain that hasn't made up its mind which way to go. */
const STREET = /* glsl */ `vec2 inTown = vec2(dot(vSpot.xz, vec2(0.7725, -0.635)), dot(vSpot.xz, vec2(0.635, 0.7725)));
vec2 cell = inTown * vSurf.x;
vec4 laidAs = texture(uStuff, vec3(cell, ${LAYER.sett.toFixed(1)}));
vec2 tip = laidAs.xy * 2.0 - 1.0;
Grain grain;
grain.slope = vec3(0.7725 * tip.x + 0.635 * tip.y, 0.0, 0.7725 * tip.y - 0.635 * tip.x);
grain.height = laidAs.z;
grain.hollow = laidAs.w;
vec4 mark = vec4(0.0);
// Every stone came out of a different bit of the river.
float own = textureLod(uStuff, vec3(cell, ${LAYER.sett.toFixed(1)}), 4.6).z;
float kind = textureLod(uStuff, vec3(cell.yx * 0.93 + 0.37, ${LAYER.sett.toFixed(1)}), 5.0).z;
float dip = texture(uStuff, vec3(inTown * 0.11 + 0.21, ${LAYER.brush.toFixed(1)})).z;
float joint = smoothstep(0.42, 0.22, laidAs.z);
diffuseColor.rgb *= 0.42 + 1.35 * own;
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 0.97, 0.74), smoothstep(0.42, 0.5, kind));
diffuseColor.rgb = mix(diffuseColor.rgb, uMud * (0.55 + 0.5 * dip), joint * 0.9);
float damp = smoothstep(0.1, 0.62, vBare + (dip - 0.5) * 1.3 + (0.45 - laidAs.z) * 0.4);
float level = vBare * 0.8 + (dip - 0.5) * 0.9 + (0.47 - laidAs.z) * 0.4 - 0.06 - 0.7 * smoothstep(0.0, 0.3, partedAt(vSpot.xz));
float pool = smoothstep(0.5, 0.56, level);
float bare0 = 0.5;
grain.slope *= 1.0 - 0.55 * pool;
diffuseColor.rgb *= 1.0 - 0.34 * damp;
`;

export interface PaintOptions {
  /** How strongly the grain stands up. */
  bump?: number;
  /** How much the surface shimmers from frame to frame. */
  boil?: number;
  side?: THREE.Side;
  /** Extra vertex code, run after `transformed` exists. */
  sway?: string;
  /** Uniforms that extra code needs. */
  uniforms?: Record<string, THREE.IUniform>;
  declare?: string;
  /** Extra fragment code that may change `diffuseColor` and `totalEmissiveRadiance`. */
  tint?: string;
  declareFragment?: string;
  key?: string;
  /**
   * For the land: `aSurf.x` says how bare the ground is instead of naming a layer. For the road, `aLane` says where
   * along it and across it this is, and which way it is going. For a street, `aSurf.x` says how wet it is.
   */
  ground?: 'land' | 'lane' | 'sett';
  /** Never has a hole worn in it, whatever it is in front of. */
  solid?: boolean;
  /** Never has a hole worn in it by whatever is behind it: it is all there, or `worn` says that it isn't. */
  whole?: boolean;
  /** Built, and the camera is kept outside it: it only gives way when it is right up against the glass. */
  wall?: boolean;
  /** Big enough, and near enough, to swallow her whole. */
  vast?: boolean;
  /** Can be carried out of the way while a picture is being taken. */
  loose?: boolean;
  /** Somebody: the moon finds the edge of them, and the dark never quite has them. */
  figure?: number;
  /** Nothing happens to this when it goes quiet. */
  kept?: boolean;
  /** Hung where people go under it, camera and all: it isn't there from any nearer than this, in metres. */
  shy?: number;
}

/**
 * Geometry for this material carries, for every vertex: `color`, `aSurf` (layer, repeats per metre,
 * roughness, fuzz) and `aBake` (baked shade, glow).
 */
export function paint(o: PaintOptions = {}): THREE.MeshStandardMaterial {
  night.uStuff.value ??= stuff();
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: o.side ?? THREE.FrontSide });
  const bump = { value: o.bump ?? 1 };
  const boil = { value: o.boil ?? 0 };
  /** How much of it the moths have had: for people who will stand in front of the camera. */
  const worn = { value: 0 };
  const figure = { value: o.figure ?? 0 };
  /** How far up each arm is: it is only dark in under there while they are down. */
  const open = { value: new THREE.Vector2() };
  if (o.vast) m.defines = { ...m.defines, VAST: 1 };
  if (o.figure) m.alphaToCoverage = true;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, night, { uBump: bump, uBoilAmount: boil, uWorn: worn, uFigure: figure, uOpen: open }, o.figure ? { uBrought: BROUGHT } : {}, o.uniforms ?? {});
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 aSurf;
attribute vec2 aBake;
${o.ground ? '' : STUFF_OF}
${o.figure ? 'uniform vec2 uOpen;' : ''}
${o.ground ? 'varying float vBare;' : 'flat varying float vLayer;\nvarying vec3 vRest;\nvarying vec3 vAx;\nvarying vec3 vAy;'}
${o.ground === 'lane' ? 'attribute vec4 aLane;\nvarying vec4 vLane;' : ''}
// Taken where the triangle really is, not in the middle of the dot: at the very edge of something those are
// two different places, and off the end of a fold there is no such colour.
centroid varying vec4 vSurf;
varying vec3 vRestN;
centroid varying vec4 vSpot;
uniform float uTime;
uniform float uBoil;
uniform float uBoilAmount;
uniform vec3 uWind;
${o.ground || o.kept ? '' : QUIET}
${o.declare ?? ''}`,
      )
      .replace('#include <color_pars_vertex>', THREE.ShaderChunk.color_pars_vertex.replace('varying', 'centroid varying'))
      .replace(
        '#include <defaultnormal_vertex>',
        /* glsl */ `#include <defaultnormal_vertex>
mat3 turned = mat3(1.0);
#ifdef USE_SKINNING
  turned = mat3(skinMatrix);
#endif
vec3 restOffset = vec3(0.0);
#ifdef USE_INSTANCING
  mat3 im3 = mat3(instanceMatrix);
  turned = mat3(normalize(im3[0]), normalize(im3[1]), normalize(im3[2])) * turned;
  restOffset = instanceMatrix[3].xyz * 0.73;
#endif
${
  // The ground stays where it is, so where it is will do.
  o.ground
    ? ''
    : `vAx = normalMatrix * turned[0];
vAy = normalMatrix * turned[1];
vRest = position + restOffset + vec3(sin(uBoil * 12.9898), sin(uBoil * 78.233), sin(uBoil * 37.719)) * uBoilAmount;`
}
vRestN = normal;
${o.ground === 'lane' ? 'vLane = aLane;' : ''}
${o.ground ? 'vBare = aSurf.x' : 'vLayer = stuffOf(aSurf.x)'};
vSurf = vec4(aSurf.yzw, aBake.x);
${
  o.figure
    ? `#ifdef USE_SKINNING
{
  float raised = position.x > 0.0 ? uOpen.x : uOpen.y;
  float sleeve = dot(step(vec4(8.5), skinIndex) * step(skinIndex, vec4(14.5)) + step(vec4(29.5), skinIndex), skinWeight);
  float flank = dot(step(vec4(0.5), skinIndex) * step(skinIndex, vec4(2.5)), skinWeight) * smoothstep(0.05, 0.13, abs(position.x));
  vSurf.w = mix(vSurf.w, max(vSurf.w, 0.86), raised * max(sleeve, flank));
}
#endif`
    : ''
}`,
      )
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
${o.sway ?? ''}
${o.ground || o.kept ? '' : SAG}`,
      )
      .replace(
        '#include <fog_vertex>',
        /* glsl */ `#include <fog_vertex>
vec4 seenAt = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  seenAt = instanceMatrix * seenAt;
#endif
vSpot = vec4((modelMatrix * seenAt).xyz, aBake.y);`,
      );
    const lights = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;/,
      /* glsl */ `float fuzzy = fuzzHere;
	vec3 lampLight = directLight.color;
${
  o.figure
    ? `	// By a fire everything is the colour of the fire, faces and all, and then nobody has one. So faces get a cleaner lamp than their coats do.
	lampLight = mix(lampLight, vec3(1.42, 1.16, 0.98) * dot(lampLight, vec3(0.3, 0.55, 0.15)), 0.42 * bareSkin(fuzzy));`
    : ''
}
	float wrap = 0.05 + 0.28 * fuzzy;
	float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + wrap ) / ( 1.0 + wrap ) );
	vec3 irradiance = dotNL * lampLight * mix( 1.0, vSurf.w, 0.55 );
	vec3 sharpLight = saturate( dot( geometryNormal, directLight.direction ) ) * lampLight * ( 1.0 - fuzzy * 0.85 );
	// Wool lights up round the edges.
	float edge = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
	reflectedLight.directDiffuse += material.diffuseContribution * lampLight * ( fuzzy * 0.34 * edge * edge * edge * ( 0.25 + dotNL ) * vSurf.w );`,
    );
    const lit = lights.replace('reflectedLight.directSpecular += irradiance * specularBRDF', 'reflectedLight.directSpecular += sharpLight * specularBRDF');
    if (!lights.includes('fuzzy') || lit === lights) throw new Error('three has changed its lighting code');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${o.ground ? 'varying float vBare;\n#define vRest vSpot.xyz\n#define vAx viewMatrix[0].xyz\n#define vAy viewMatrix[1].xyz' : 'flat varying float vLayer;\nvarying vec3 vRest;\nvarying vec3 vAx;\nvarying vec3 vAy;'}
centroid varying vec4 vSurf;
varying vec3 vRestN;
centroid varying vec4 vSpot;
/** How woolly it is just here. */
float fuzzHere;
${o.figure ? '// Nothing else anybody is made of is exactly as woolly as skin.\nfloat bareSkin(float f) { return 1.0 - smoothstep(0.02, 0.06, abs(f - 0.16)); }' : ''}
uniform vec4 uMoth;
uniform float uTime;
uniform vec3 uRim;
uniform vec3 uEdge;
uniform float uBump;
uniform float uWorn;
uniform float uSmooth;
uniform float uFigure;
uniform float uDrain;
${TRIPLANAR}
${o.ground ? '' : `// Where the moths would start. Small holes, that run together: never dots.
float eaten(vec3 at) { return clamp((texture(uStuff, vec3(at.xy * 1.7 + at.z, ${LAYER.brush.toFixed(1)}), 4.4).z - 0.5) * 2.4 + 0.5, 0.0, 1.0); }`}
${AIR}
uniform float uRed;
${QUIET}
${o.ground ? `${TRODDEN[o.ground]}uniform float uShore;
#define SHORE uShore
uniform vec3 uMud;${SKY_IN}${o.ground === 'lane' ? GATE_IN : ''}${RINGS}${DRAWN_BACK}` : TUNNEL}
${o.declareFragment ?? ''}`,
      )
      .replace('#include <lights_physical_pars_fragment>', lit)
      // However close a lamp comes, there are still folds in the cloth.
      .replace('#include <lights_pars_begin>', THREE.ShaderChunk.lights_pars_begin.replace(/max\(\s*pow\(\s*lightDistance,\s*decayExponent\s*\),\s*0\.01\s*\)/, '(pow(lightDistance, decayExponent) + 2.8)'))
      .replace('#include <color_pars_fragment>', THREE.ShaderChunk.color_pars_fragment.replace('varying', 'centroid varying'))
      .replace(
        '#include <color_fragment>',
        /* glsl */ `diffuseColor.rgb *= clamp(vColor.rgb, 0.0, 1.6);
fuzzHere = vSurf.z;
vec3 restN = vRestN / max(length(vRestN), 1e-3);
${
          o.ground === 'sett'
            ? STREET
            : o.ground
            ? /* glsl */ `${
                o.ground === 'land'
                  ? `Grain grain = groundAt(vRest.xz, vSurf.x, distance(vSpot.xyz, cameraPosition));`
                  : `Grain grain = grainAt(vRest * vSurf.x, restN, 0.0);`
              }
vec4 mark = marksHere();
mark.g = min(mark.g, 1.0 - 0.72 * smoothstep(0.0, 0.3, partedAt(vSpot.xz)));
float level = mark.g;
float damp = 0.0;
float pool = 0.0;
float bare0 = 0.5;
// A long way off, with the light coming in flat, every stroke of the brush would be a ditch.
grain.slope *= 1.0 - 0.9 * min(uDay, 1.0) * smoothstep(5.0, 34.0, distance(vSpot.xyz, cameraPosition));
{
  // Trodden earth shows through wherever the wool has worn away.
  Grain bare = ${o.ground === 'land' ? `flatAt(texture(uStuff, vec3(vRest.xz * vSurf.x * 0.8, ${LAYER.earth.toFixed(1)})))` : `grainAt(vRest * vSurf.x * 0.8, restN, ${LAYER.earth.toFixed(1)})`};
  // Out of the river there is mud before there is grass, and nobody has drawn a line where the one stops.
  float shore = 0.0;
  float lie = vSpot.y + vSpot.w;
  if (lie < SHORE + 1.1) {
    float lap = texture(uStuff, vec3(vSpot.xz * 0.075, ${LAYER.brush.toFixed(1)})).z * 0.62 + texture(uStuff, vec3(vSpot.zx * 0.31 + 0.4, ${LAYER.brush.toFixed(1)})).z * 0.38;
    shore = smoothstep(-0.16, 0.2, SHORE - lie + (lap - 0.5) * 1.5 + (0.5 - bare.height) * 0.16);
    diffuseColor.rgb = mix(diffuseColor.rgb, uMud * (0.34 + 0.3 * lap), shore);
    fuzzHere *= 1.0 - 0.93 * shore;
  }
  float w = smoothstep(0.38, 0.62, max(max(vBare, shore), mark.a) + (bare.height - grain.height) * 0.45);
  grain.slope = mix(grain.slope, bare.slope * 1.25, w);
  grain.height = mix(grain.height, bare.height, w);
  grain.hollow = mix(grain.hollow, bare.hollow, w);
  diffuseColor.rgb = mix(diffuseColor.rgb, uMud, smoothstep(0.3, 0.7, mark.a + (bare.height - 0.5) * 0.4) * (1.0 - max(vBare, shore)));
${
  o.ground === 'lane'
    ? `  // By night dry dust is the palest thing there is after the moon, or nobody would ever get home.
  // But where it comes out of the field it still has the field on it.
  float field = 1.0 - smoothstep(18.6, 22.4, length(vSpot.xz) + (texture(uStuff, vec3(vSpot.xz * 0.23, ${LAYER.brush.toFixed(1)})).z - 0.5) * 5.0 + (bare.height - 0.5) * 1.2);
  diffuseColor.rgb = mix(diffuseColor.rgb, uMud * 0.94, field * w);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))) * vec3(2.5, 2.3, 1.92), 0.8 * w * (1.0 - field) * (1.0 - smoothstep(0.08, 0.36, mark.g)) * (1.0 - smoothstep(0.3, 0.95, uDay)));
  damp = max(damp, 0.4 * field * w);`
    : ''
}
  if (mark.r + mark.b + mark.g > 0.004) {
    // Wool springs back. Earth remembers.
    float soft = mix(0.42, 1.0, w);
    vec2 g = tiltHere();
    // The picture of the field has only so many greys in it. What is nearly flat is flat.
    g *= smoothstep(0.02, 0.09, length(g));
    damp = smoothstep(0.1, 0.42, mark.g + (0.5 - bare.height) * 0.16);
    grain.slope *= (1.0 - 0.6 * mark.r) * (1.0 - 0.72 * damp);
    grain.slope += vec3(g.x, 0.0, g.y) * soft / uBump;
    diffuseColor.rgb *= (1.0 - 0.3 * mark.r * soft) * (1.0 + 0.2 * mark.b);
    bare0 = bare.height;
    // Every stone and clod that is high enough stands out of it, and the edge goes round them.
    pool = smoothstep(0.5, 0.55, mark.g + (0.5 - bare.height) * 0.34);
    diffuseColor.rgb *= 1.0 - 0.34 * damp;
  }
  damp = max(damp, shore);
}`
            : `Grain grain = grainAlong(vRest * vSurf.x, restN, vLayer);${
                o.key === 'puppet'
                  ? /* glsl */ `
{
  // Cloth that is pulled tight between somebody's knees goes smooth, and is down in a crease where nothing shines.
  // It doesn't grow bigger loops.
  float pulled = length(cross(dFdx(vRest), dFdy(vRest))) / max(length(cross(dFdx(vSpot.xyz), dFdy(vSpot.xyz))), 1e-10);
  float slack = smoothstep(0.14, 0.5, pulled);
  grain.slope *= slack;
  grain.height = mix(0.5, grain.height, slack);
  grain.hollow = mix(0.55, grain.hollow, slack);
  diffuseColor.rgb *= 0.3 + 0.7 * slack;
}`
                  : MOSSY
              }`
        }
${
  o.ground
    ? ''
    : `{
  float way = max(${o.solid ? '-1.0' : o.wall ? 'max(overPicture(vSpot.xyz), uSeen.w < 0.5 ? -1.0 : 1.9 * smoothstep(0.75, 0.35, length(vSpot.xyz - cameraPosition)) - 1.9)' : o.whole || o.key === 'puppet' ? 'overPicture(vSpot.xyz)' : 'inTheWay(vSpot.xyz) * 1.9'}, ${o.shy ? `max(uWorn - 0.42, 2.4 * smoothstep(${o.shy.toFixed(2)}, ${(o.shy * 0.6).toFixed(2)}, length(vSpot.xyz - cameraPosition)) - 0.5)` : o.figure ? '-1.0' : 'uWorn - 0.42'});
${o.figure ? '  // Whoever steps in front of the camera goes to gauze, and then to nothing. Holes in a man are a horrible thing to see.\n  // As many of the corners of each dot as there is still of them, and all the same corners: so it is one thin man, and not all his insides.\n  if (uWorn > 0.004) {\n    if (uWorn > 0.985 || (uSmooth < 0.5 && uWorn * 1.02 > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))))) discard;\n    diffuseColor.a = 1.0 - uWorn;\n  }\n' : ''}${o.loose ? '  float gone = carriedOff(vSpot.xyz);\n  if (gone >= 0.0) way = max(overPicture(vSpot.xyz), gone - 0.42);\n' : ''}  if (way > -0.41 && way > (eaten(vRest) - 0.5) * ${o.key === 'told' ? '0.42' : '0.7'}) discard;
}`
}
// Nobody mixes the same colour twice.
${
  o.ground === 'land'
    ? `float mixed = mix(texture(uStuff, vec3(vRest.xz * 0.285, ${LAYER.brush.toFixed(1)})).z, texture(uStuff, vec3(vRest.xz * 0.052 + 0.3, ${LAYER.brush.toFixed(1)})).z, smoothstep(16.0, 70.0, distance(vSpot.xyz, cameraPosition)));`
    : `float mixed = texture(uStuff, vec3(vRest.xz * 0.31 * min(vSurf.x, 3.0) + vRest.y * vec2(0.17, 0.29) * min(vSurf.x, 3.0), ${LAYER.brush.toFixed(1)})).z;`
}
diffuseColor.rgb *= (0.66 + 0.62 * grain.hollow) * (0.8 + 0.42 * mixed);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))) * vec3(1.02, 1.0, 0.95), uDrain);
${o.kept || o.ground === 'sett' ? 'float linen = 0.0;' : o.ground ? CLOTH_LAID : `${o.figure ? '' : REDS}${clothStanding(o.figure ? 46 : 27)}`}`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(vSurf.y + (0.5 - grain.height) * 0.25${o.ground ? ' - 0.4 * damp' : ''}, 0.08, 1.0);`)
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `{
  vec3 g = grain.slope - restN * dot(grain.slope, restN);
  vec3 az = cross(vAx, vAy);
  normal -= uBump * faceDirection * (vAx * g.x + vAy * g.y + az * g.z);
  normal /= max(length(normal), 1e-3);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `${o.ground ? '' : 'totalEmissiveRadiance += diffuseColor.rgb * vSpot.w * (1.0 - linen);'}
if (uMoth.w > 0.0) {
  // A story gives off a little light of its own.
  vec3 to = uMoth.xyz - vSpot.xyz;
  float d2 = dot(to, to);
  float faced = 0.22 + 0.78 * saturate(dot(normal, normalize((viewMatrix * vec4(to, 0.0)).xyz)) * 0.8 + 0.2);
  totalEmissiveRadiance += (diffuseColor.rgb + 0.008) * vec3(1.0, 0.7, 0.36) * uMoth.w * faced * vSurf.w * (2.4 / (0.5 + d2) * smoothstep(42.0, 6.0, d2));
}
${
  o.ground
    ? `{
  // Down at its foot a fire comes from everywhere at once, and nothing there has a shadow to stand in.
  float away = dot(vSpot.xz - uFire.xz, vSpot.xz - uFire.xz);
  totalEmissiveRadiance += (diffuseColor.rgb + 0.012 * (1.0 - mark.r)) * vec3(1.0, 0.36, 0.09) * uFire.w * (3.4 * exp(-away * 0.42) + 0.5 * exp(-away * 0.09));
}
if (pool > 0.0) {
  // Standing water: whatever is over it, the other way up. From straight above it is only something dark to step in.
  vec3 look = normalize(vSpot.xyz - cameraPosition);
  vec2 still = texture(uStuff, vec3(vSpot.xz * 0.55 + uTime * vec2(0.011, 0.007), ${LAYER.brush.toFixed(1)})).xy + texture(uStuff, vec3(vSpot.zx * 1.3 - uTime * vec2(0.009, 0.016), ${LAYER.brush.toFixed(1)})).xy - 1.0;
  vec2 rung = ringsAt(vSpot.xz) * 0.22;
  vec3 n = normalize(vec3(still.x * 0.034 + rung.x, 1.0, still.y * 0.034 + rung.y));
  vec3 d = reflect(look, n);
  d.y = abs(d.y);
  float glance = 0.07 + 0.93 * pow(1.0 - saturate(dot(n, -look)), 3.8);
  float moonward = saturate(dot(d, uMoonDir) * 0.5 + 0.5);
  vec3 up = skyIn(d);
  // Hills, a tree or two, and the grass at the edge of it, in front of the sky and on their heads.
  float round = atan(d.x, d.z) * 0.15915494;
  float over = d.y / max(length(d.xz), 1e-3);
  float hills = 0.045 + 0.13 * textureLod(uStuff, vec3(round * 3.0, 0.31, ${LAYER.brush.toFixed(1)}), 1.0).z;
  float blades = 0.05 + 0.3 * pow(textureLod(uStuff, vec3(round * 21.0 + vSpot.xz * 0.02, ${LAYER.brush.toFixed(1)}), 0.0).z, 1.6);
  float stands = max(smoothstep(0.012, -0.012, over - hills), 0.85 * smoothstep(0.03, -0.03, over - blades));
  up = mix(up, mix(uAirDark, uLow, 0.5 * min(uDay, 1.0)) * mix(0.55, 0.22, min(uDay, 1.0)), stands);
${o.ground === 'lane' ? '  up = gateIn(vSpot.xyz, d, up);' : ''}
  // It is never as bright as what is in it.
  float stroke = texture(uStuff, vec3(vSpot.xz * 0.21 + still * 0.05, ${LAYER.brush.toFixed(1)})).z;
  up *= (0.62 + 0.5 * smoothstep(0.3, 0.75, stroke)) * mix(1.0, 0.62, saturate(uDay * 1.4 - 0.2));
  up += fireAlong(vSpot.xyz, d, uFire, uTall.x) + fireAlong(vSpot.xyz, d, uSmallFire, uTall.y);
  // The odd star has come down to have a look at itself.
  vec2 cell = floor(vSpot.xz * 3.1);
  float which = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  vec2 at = fract(vSpot.xz * 3.1) - 0.3 - 0.4 * fract(which * vec2(91.7, 57.3)) + rung;
  up += vec3(1.6, 1.64, 1.9) * step(which, 0.16) * smoothstep(0.04, 0.016, length(at)) * (0.55 + 0.45 * sin(uTime * 1.3 + which * 80.0)) * saturate(1.0 - uDay * 1.6) * (1.0 - stands);
  // Water climbs a little way up whatever holds it, and here and there the light catches in that.
  float brink = level + (0.5 - bare0) * 0.34;
  float brim = smoothstep(0.5, 0.525, brink) * smoothstep(0.585, 0.54, brink);
  up += (uAirMoon * (0.25 + 1.5 * pow(moonward, 3.0)) + fireAlong(vSpot.xyz, vec3(d.x, d.y + 0.25, d.z), uFire, uTall.x * 1.13) * 0.5) * brim * smoothstep(0.35, 0.65, stroke);
  diffuseColor.rgb *= 1.0 - 0.78 * pool;
  totalEmissiveRadiance = mix(totalEmissiveRadiance * (1.0 - 0.6 * pool), up * glance, pool * 0.94);
}`
    : `{
  // The sky finds the edge of everything, so that nobody is only a hole in the dark.
  vec3 seenFrom = normalize(vViewPosition);
  float rim = 1.0 - saturate(dot(normal, seenFrom));
  float lift = 0.5 + 0.5 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  totalEmissiveRadiance += (diffuseColor.rgb * 0.75 + 0.02) * uRim * rim * rim * (0.35 + lift) * (0.4 + 0.6 * vSurf.w)${o.figure ? ' * smoothstep(0.06, 0.5, vSurf.w)' : ''};
${
  o.figure
    ? `  float moonward = smoothstep(-0.3, 0.75, dot(normal, (viewMatrix * vec4(normalize(vec3(uMoonDir.x, 0.45, uMoonDir.z)), 0.0)).xyz));
  // Not inside their mouths, where there is no sky.
  float out_ = smoothstep(0.12, 0.62, vSurf.w);
  totalEmissiveRadiance += (diffuseColor.rgb * 0.42 + 0.05) * uEdge * pow(rim, 2.4) * (0.2 + 1.2 * moonward) * (0.3 + 0.7 * vSurf.w) * 1.35 * out_;
  // What a fire throws on the ground comes up again, and gets in under hats.
  vec3 hearth = uFire.xyz - vSpot.xyz;
  float reach = dot(hearth, hearth);
  float lookedAt = 0.5 + 0.5 * dot(normal, normalize((viewMatrix * vec4(hearth, 0.0)).xyz));
  totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(1.0, 0.5, 0.2), vec3(1.05, 0.72, 0.46), bareSkin(fuzzHere)) * uFire.w * lookedAt * lookedAt * (0.25 + 0.75 * vSurf.w) * (1.0 + 0.5 * bareSkin(fuzzHere)) * 0.62 / (1.0 + reach * 0.055);
  totalEmissiveRadiance += min(diffuseColor.rgb, vec3(0.3)) * vec3(0.066, 0.074, 0.115) * saturate(dot(normal, seenFrom)) * vSurf.w * uFigure;
  // Whoever it is about has a thin gold edge, wherever the fire is. That is how you find them.
  totalEmissiveRadiance += (diffuseColor.rgb * 0.5 + 0.09) * vec3(1.0, 0.5, 0.15) * pow(rim, 2.6) * (0.55 + 0.9 * lift) * smoothstep(0.8, 1.0, uFigure) * vSurf.w * 1.25;`
    : ''
}
}`
}
${o.tint ?? ''}`,
      )
      .replace(
        '#include <aomap_fragment>',
        // Where there was a wall there is still something of a mark, but it is nobody's shadow.
        /* glsl */ `reflectedLight.indirectDiffuse *= ${o.ground ? 'mix(vSurf.w, 1.0, 0.7 * linen)' : 'vSurf.w'} * (0.75 + 0.25 * grain.hollow);
reflectedLight.indirectSpecular *= vSurf.w;
reflectedLight.directSpecular *= vSurf.w${o.ground ? ' * mix(0.4, 1.5, damp) * (1.0 - 0.8 * pool)' : ''};`,
      )
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = throughAir(gl_FragColor.rgb, vSpot.xyz, cameraPosition);');
  };
  const key = `paint${o.key ?? ''}${o.solid ? '!' : ''}${o.loose ? '~' : ''}${o.figure ? '@' : ''}${o.kept ? '+' : ''}${o.shy ? `<${o.shy}` : ''}`;
  m.customProgramCacheKey = () => key;
  m.userData.bump = bump;
  m.userData.worn = worn;
  m.userData.open = open;
  return m;
}
