// The painted world. One material covers everything that is really there: felt, clay, cloth, wood and
// stone, lit softly the way wool is, with the night air between it and the eye.

import * as THREE from 'three';
import { stuff } from './stuff.ts';
import { LAYER, WAYS } from './textures.ts';

/** Values every material shares. Change them here and the whole night changes. */
/** How many feet at once can leave rings on the water. */
export const PLASHES = 8;

export const night = {
  uTime: { value: 0 },
  /** Steps eight times a second: the shimmer of wool that somebody has just had their fingers on. */
  uBoil: { value: 0 },
  uStuff: { value: null as THREE.DataArrayTexture | null },
  uMoonDir: { value: new THREE.Vector3(0, 0.2, -1) },
  uAirDark: { value: new THREE.Color('#0b1024') },
  uAirMoon: { value: new THREE.Color('#5c6b93') },
  uWind: { value: new THREE.Vector3(0.5, 0, -0.3) },
  uFire: { value: new THREE.Vector4(0, 1.2, 0, 1) },
  /** How far the colour has been squeezed out of things (being hurt, going down). */
  uDrain: { value: 0 },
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
  /** Everything that has been written on the ground, from straight above. */
  uMarks: { value: null as THREE.Texture | null },
  /** The small fire by the gate, for anything that can see it in a puddle. */
  uSmallFire: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** Where somebody has just put a foot in it, and when. */
  uPlash: { value: Array.from({ length: PLASHES }, () => new THREE.Vector3(0, 0, -99)) },
};

export const AIR = /* glsl */ `
uniform vec3 uMoonDir;
uniform vec3 uAirDark;
uniform vec3 uAirMoon;
uniform vec4 uFire;
vec3 throughAir(vec3 c, vec3 p, vec3 eye) {
  vec3 d = p - eye;
  float len = length(d);
  vec3 dir = d / max(len, 1e-3);
  // Mist lies in the low ground and thins out above it.
  float low = exp(-max(p.y + 3.0, 0.0) * 0.16);
  float f = 1.0 - exp(-max(len - 6.0, 0.0) * (0.0026 + 0.0105 * low));
  float m = pow(clamp(dot(dir, uMoonDir) * 0.5 + 0.5, 0.0, 1.0), 7.0);
  vec3 haze = mix(uAirDark, uAirMoon, m * 0.85 + 0.05);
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

/** Rings on the water, running out from every foot that goes in it. */
const RINGS = /* glsl */ `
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

/** What has been trodden into the ground and what has run down into it, and what can be seen in that. */
const WRITTEN = /* glsl */ `
uniform sampler2D uMarks;
uniform vec4 uSmallFire;
uniform vec3 uMud;
const float SPREAD = 18.5;
const float DOT = 0.021;
vec4 marksAt(vec2 p) { return texture2D(uMarks, p / (2.0 * SPREAD) + 0.5); }
float dentAt(vec2 p) { vec4 m = marksAt(p); return m.b * 0.02 - m.r * 0.034; }
/** A fire standing on the ground, as somebody would see it who was looking out of the puddle. */
vec3 fireAlong(vec3 p, vec3 d, vec4 fire, float high) {
  vec2 to = fire.xz - p.xz;
  float t = dot(to, d.xz) / max(dot(d.xz, d.xz), 1e-4);
  if (t < 0.0 || fire.w < 0.01) return vec3(0.0);
  float y = (p.y + d.y * t) / high;
  float lick = 0.16 * sin(y * 9.0 - uTime * 11.0) + 0.1 * sin(y * 21.0 - uTime * 17.0 + 1.0);
  float off = abs(length(to - d.xz * t) * sign(to.x * d.z - to.y * d.x) + lick * high * 0.3 * y) / (high * 0.34);
  float wide = clamp(1.0 - y, 0.0, 1.0);
  float f = smoothstep(wide, wide * 0.35, off) * step(0.0, y) * smoothstep(1.0, 0.85, y);
  return mix(vec3(2.6, 1.15, 0.26), vec3(1.7, 0.36, 0.04), clamp(y * 1.1 + off * 0.5, 0.0, 1.0)) * f * fire.w;
}`;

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
  /** For the land: `aSurf.x` says how bare the ground is instead of naming a layer. */
  ground?: boolean;
  /** Never has a hole worn in it, whatever it is in front of. */
  solid?: boolean;
  /** Never has a hole worn in it by whatever is behind it: it is all there, or `worn` says that it isn't. */
  whole?: boolean;
  /** Big enough, and near enough, to swallow her whole. */
  vast?: boolean;
  /** Can be carried out of the way while a picture is being taken. */
  loose?: boolean;
  /** Somebody: the moon finds the edge of them, and the dark never quite has them. */
  figure?: number;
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
  if (o.vast) m.defines = { ...m.defines, VAST: 1 };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, night, { uBump: bump, uBoilAmount: boil, uWorn: worn, uFigure: figure }, o.uniforms ?? {});
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 aSurf;
attribute vec2 aBake;
${o.ground ? 'varying float vBare;' : 'flat varying float vLayer;'}
// Taken where the triangle really is, not in the middle of the dot: at the very edge of something those are
// two different places, and off the end of a fold there is no such colour.
centroid varying vec4 vSurf;
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vAx;
varying vec3 vAy;
centroid varying vec4 vSpot;
uniform float uTime;
uniform float uBoil;
uniform float uBoilAmount;
uniform vec3 uWind;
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
vAx = normalMatrix * turned[0];
vAy = normalMatrix * turned[1];
vRest = position + restOffset + vec3(sin(uBoil * 12.9898), sin(uBoil * 78.233), sin(uBoil * 37.719)) * uBoilAmount;
vRestN = normal;
${o.ground ? 'vBare' : 'vLayer'} = aSurf.x;
vSurf = vec4(aSurf.yzw, aBake.x);`,
      )
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${o.sway ?? ''}`)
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
      /* glsl */ `float fuzzy = vSurf.z;
	float wrap = 0.05 + 0.28 * fuzzy;
	float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + wrap ) / ( 1.0 + wrap ) );
	vec3 irradiance = dotNL * directLight.color * mix( 1.0, vSurf.w, 0.55 );
	vec3 sharpLight = saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * ( 1.0 - fuzzy * 0.85 );
	// Wool lights up round the edges.
	float edge = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
	reflectedLight.directDiffuse += material.diffuseContribution * directLight.color * ( fuzzy * 0.34 * edge * edge * edge * ( 0.25 + dotNL ) * vSurf.w );`,
    );
    const lit = lights.replace('reflectedLight.directSpecular += irradiance * specularBRDF', 'reflectedLight.directSpecular += sharpLight * specularBRDF');
    if (!lights.includes('fuzzy') || lit === lights) throw new Error('three has changed its lighting code');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${o.ground ? 'varying float vBare;' : 'flat varying float vLayer;'}
centroid varying vec4 vSurf;
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vAx;
varying vec3 vAy;
centroid varying vec4 vSpot;
uniform float uTime;
uniform float uBump;
uniform float uWorn;
uniform float uFigure;
uniform float uDrain;
${TRIPLANAR}
${AIR}
${o.ground ? WRITTEN + RINGS : TUNNEL}
${o.declareFragment ?? ''}`,
      )
      .replace('#include <lights_physical_pars_fragment>', lit)
      // However close a lamp comes, there are still folds in the cloth.
      .replace('#include <lights_pars_begin>', THREE.ShaderChunk.lights_pars_begin.replace(/max\(\s*pow\(\s*lightDistance,\s*decayExponent\s*\),\s*0\.01\s*\)/, '(pow(lightDistance, decayExponent) + 2.8)'))
      .replace('#include <color_pars_fragment>', THREE.ShaderChunk.color_pars_fragment.replace('varying', 'centroid varying'))
      .replace(
        '#include <color_fragment>',
        /* glsl */ `diffuseColor.rgb *= clamp(vColor.rgb, 0.0, 1.6);
vec3 restN = vRestN / max(length(vRestN), 1e-3);
${
          o.ground
            ? /* glsl */ `Grain grain = grainAt(vRest * vSurf.x, restN, 0.0);
vec4 mark = max(abs(vSpot.x), abs(vSpot.z)) < SPREAD - 0.05 ? marksAt(vSpot.xz) : vec4(0.0);
float damp = 0.0;
float pool = 0.0;
float bare0 = 0.5;
{
  // Trodden earth shows through wherever the wool has worn away.
  Grain bare = grainAt(vRest * vSurf.x * 0.8, restN, ${LAYER.earth.toFixed(1)});
  float w = smoothstep(0.38, 0.62, max(vBare, mark.a) + (bare.height - grain.height) * 0.45);
  grain.slope = mix(grain.slope, bare.slope * 1.25, w);
  grain.height = mix(grain.height, bare.height, w);
  grain.hollow = mix(grain.hollow, bare.hollow, w);
  diffuseColor.rgb = mix(diffuseColor.rgb, uMud, smoothstep(0.3, 0.7, mark.a + (bare.height - 0.5) * 0.4) * (1.0 - vBare));
  if (mark.r + mark.b + mark.g > 0.004) {
    // Wool springs back. Earth remembers.
    float soft = mix(0.42, 1.0, w);
    vec2 g = vec2(dentAt(vSpot.xz + vec2(DOT, 0.0)) - dentAt(vSpot.xz - vec2(DOT, 0.0)), dentAt(vSpot.xz + vec2(0.0, DOT)) - dentAt(vSpot.xz - vec2(0.0, DOT))) / (2.0 * DOT);
    // The picture of the field has only so many greys in it. What is nearly flat is flat.
    g *= smoothstep(0.02, 0.09, length(g));
    damp = smoothstep(0.1, 0.42, mark.g + (0.5 - bare.height) * 0.16);
    grain.slope *= (1.0 - 0.6 * mark.r) * (1.0 - 0.72 * damp);
    grain.slope += vec3(g.x, 0.0, g.y) * soft / uBump;
    diffuseColor.rgb *= (1.0 - 0.3 * mark.r * soft) * (1.0 + 0.2 * mark.b);
    bare0 = bare.height;
    pool = smoothstep(0.5, 0.56, mark.g + (0.5 - bare.height) * 0.12);
    diffuseColor.rgb *= 1.0 - 0.34 * damp;
  }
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
                  : ''
              }`
        }
${
  o.ground
    ? ''
    : `{
  float way = max(${o.solid ? '-1.0' : o.whole || o.key === 'puppet' ? 'overPicture(vSpot.xyz)' : 'inTheWay(vSpot.xyz) * 1.9'}, uWorn - 0.42);
${o.loose ? '  float gone = carriedOff(vSpot.xyz);\n  if (gone >= 0.0) way = max(overPicture(vSpot.xyz), gone - 0.42);\n' : ''}  if (way > -0.41 && way > (texture(uStuff, vec3(vRest.xy * 1.7 + vRest.z, ${LAYER.brush.toFixed(1)})).z - 0.5) * 0.8) discard;
}`
}
// Nobody mixes the same colour twice.
float mixed = texture(uStuff, vec3(vRest.xz * 0.31 * min(vSurf.x, 3.0) + vRest.y * vec2(0.17, 0.29) * min(vSurf.x, 3.0), ${LAYER.brush.toFixed(1)})).z;
diffuseColor.rgb *= (0.66 + 0.62 * grain.hollow) * (0.8 + 0.42 * mixed);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))) * vec3(1.02, 1.0, 0.95), uDrain);`,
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
        /* glsl */ `totalEmissiveRadiance += diffuseColor.rgb * vSpot.w;
${
  o.ground
    ? `{
  // Down at its foot a fire comes from everywhere at once, and nothing there has a shadow to stand in.
  float away = dot(vSpot.xz - uFire.xz, vSpot.xz - uFire.xz);
  totalEmissiveRadiance += (diffuseColor.rgb + 0.012 * (1.0 - mark.r)) * vec3(1.0, 0.36, 0.09) * uFire.w * (3.4 * exp(-away * 0.42) + 0.5 * exp(-away * 0.09));
}
if (pool > 0.0) {
  // Standing water: the sky, both fires and the moon, the other way up.
  vec3 look = normalize(vSpot.xyz - cameraPosition);
  vec2 still = texture(uStuff, vec3(vSpot.xz * 0.55 + uTime * vec2(0.011, 0.007), ${LAYER.brush.toFixed(1)})).xy - 0.5;
  vec2 rung = ringsAt(vSpot.xz) * 0.22;
  vec3 n = normalize(vec3(still.x * 0.05 + rung.x, 1.0, still.y * 0.05 + rung.y));
  vec3 d = reflect(look, n);
  d.y = abs(d.y);
  float glance = 0.05 + 0.95 * pow(1.0 - saturate(dot(n, -look)), 3.2);
  float moonward = saturate(dot(d, uMoonDir) * 0.5 + 0.5);
  vec3 up = mix(uAirDark * 1.6 + vec3(0.006, 0.01, 0.026), uAirMoon * 0.9, pow(moonward, 7.0) * 0.85 + 0.1);
  up += vec3(1.5, 1.4, 1.15) * smoothstep(0.99955, 0.9998, dot(d, uMoonDir)) + uAirMoon * 0.8 * pow(moonward, 220.0);
  up += fireAlong(vSpot.xyz, d, uFire, 3.0) + fireAlong(vSpot.xyz, d, uSmallFire, 2.1);
  // Strokes of paint lying across the way it is looked at, wider the nearer they are, and shivering a little.
  vec2 off = vSpot.xz - cameraPosition.xz;
  float gone = length(off);
  vec2 ahead = off / max(gone, 0.01);
  vec2 lie = vec2(dot(vSpot.xz, vec2(-ahead.y, ahead.x)) * 0.16, log(max(gone, 0.3)) * 1.55 + uTime * 0.004) + rung * 0.4;
  float stroke = texture(uStuff, vec3(lie, ${LAYER.brush.toFixed(1)})).z * 0.6 + texture(uStuff, vec3(lie * vec2(2.3, 2.9) + 0.37, ${LAYER.brush.toFixed(1)})).z * 0.4;
  up *= 0.42 + 1.5 * smoothstep(0.28, 0.78, stroke);
  // The odd star has come down to have a look at itself.
  vec2 cell = floor(vSpot.xz * 3.1);
  float which = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  vec2 at = fract(vSpot.xz * 3.1) - 0.3 - 0.4 * fract(which * vec2(91.7, 57.3)) + rung;
  up += vec3(0.8, 0.82, 0.95) * step(which, 0.16) * smoothstep(0.045, 0.018, length(at)) * (0.55 + 0.45 * sin(uTime * 1.3 + which * 80.0));
  float edge = smoothstep(0.5, 0.62, mark.g);
  // Water climbs a little way up whatever holds it, and here and there the light catches in that.
  float brim = smoothstep(0.5, 0.535, mark.g + (0.5 - bare0) * 0.12) * smoothstep(0.6, 0.55, mark.g + (0.5 - bare0) * 0.12);
  up += (uAirMoon * (0.12 + 0.7 * pow(moonward, 3.0)) + fireAlong(vSpot.xyz, vec3(d.x, d.y + 0.25, d.z), uFire, 3.4) * 0.5) * brim * smoothstep(0.4, 0.66, bare0 * 0.5 + stroke * 0.5);
  diffuseColor.rgb *= 1.0 - 0.7 * pool;
  totalEmissiveRadiance = mix(totalEmissiveRadiance * (1.0 - 0.6 * pool), up * glance, pool * (0.55 + 0.45 * edge));
}`
    : `{
  // The sky finds the edge of everything, so that nobody is only a hole in the dark.
  vec3 seenFrom = normalize(vViewPosition);
  float rim = 1.0 - saturate(dot(normal, seenFrom));
  float lift = 0.5 + 0.5 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  totalEmissiveRadiance += (diffuseColor.rgb * 0.75 + 0.02) * vec3(0.2, 0.27, 0.5) * rim * rim * (0.35 + lift) * (0.4 + 0.6 * vSurf.w);
${
  o.figure
    ? `  float moonward = smoothstep(-0.3, 0.75, dot(normal, (viewMatrix * vec4(normalize(vec3(uMoonDir.x, 0.45, uMoonDir.z)), 0.0)).xyz));
  totalEmissiveRadiance += (diffuseColor.rgb * 0.42 + 0.05) * vec3(0.4, 0.55, 1.0) * pow(rim, 2.4) * (0.2 + 1.2 * moonward) * (0.3 + 0.7 * vSurf.w) * 1.35;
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
        /* glsl */ `reflectedLight.indirectDiffuse *= vSurf.w * (0.75 + 0.25 * grain.hollow);
reflectedLight.indirectSpecular *= vSurf.w;
reflectedLight.directSpecular *= vSurf.w${o.ground ? ' * mix(0.4, 1.5, damp) * (1.0 - 0.8 * pool)' : ''};`,
      )
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = throughAir(gl_FragColor.rgb, vSpot.xyz, cameraPosition);');
  };
  const key = `paint${o.key ?? ''}${o.solid ? '!' : ''}${o.loose ? '~' : ''}${o.figure ? '@' : ''}`;
  m.customProgramCacheKey = () => key;
  m.userData.bump = bump;
  m.userData.worn = worn;
  return m;
}
