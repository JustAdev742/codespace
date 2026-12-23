// The painted world. One material covers everything that is really there: felt, clay, cloth, wood and
// stone, lit softly the way wool is, with the night air between it and the eye.

import * as THREE from 'three';
import { stuff } from './stuff.ts';
import { LAYER } from './textures.ts';

/** Values every material shares. Change them here and the whole night changes. */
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
  /** What has been carried out of the way for as long as a picture lasts: where it stands, and how far it reaches. */
  uGone: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
  /** How wide one dot of the screen is, a metre away. */
  uPixel: { value: 0.001 },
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
bool carriedOff(vec3 p) {
  for (int i = 0; i < 6; i++) if (uGone[i].z > 0.0 && distance(p.xz, uGone[i].xy) < uGone[i].z) return true;
  return false;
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
#ifdef FELLED
  // A tree with a hole in it leaves a stump: this one goes all the way down, and takes the whole trunk.
  float sight = cameraPosition.y + d.y * dot(p.xz - cameraPosition.xz, d.xz) / max(dot(d.xz, d.xz), 0.2);
  bool below = p.y < sight + 0.35;
  p.y = max(p.y, sight);
#endif
  float t = dot(p - cameraPosition, d);
  float off = length(p - cameraPosition - d * t);
  // Wide at the camera's end, closing up before it reaches her.
#ifdef VAST
  // Something this big and this near has a hole in it the size of her, all the way to her.
  float wide = 1.05 * smoothstep(len + 0.5, len - 0.2, t);
#elif defined(FELLED)
  float wide = below ? 0.92 * smoothstep(len - 0.1, len - 0.6, t) : 0.62 * smoothstep(len - 0.75, len - 1.7, t);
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
  /** For the land: `aSurf.x` says how bare the ground is instead of naming a layer. */
  ground?: boolean;
  /** Never has a hole worn in it, whatever it is in front of. */
  solid?: boolean;
  /** A tree: whatever hole is worn in it goes all the way down. */
  felled?: boolean;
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
  if (o.felled) m.defines = { ...m.defines, FELLED: 1 };
  if (o.vast) m.defines = { ...m.defines, VAST: 1 };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, night, { uBump: bump, uBoilAmount: boil, uWorn: worn, uFigure: figure }, o.uniforms ?? {});
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 aSurf;
attribute vec2 aBake;
flat varying float vLayer;
varying float vBare;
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
vLayer = aSurf.x;
vBare = aSurf.x;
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
flat varying float vLayer;
varying float vBare;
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
${o.ground ? '' : TUNNEL}
${o.declareFragment ?? ''}`,
      )
      .replace('#include <lights_physical_pars_fragment>', lit)
      // However close a lamp comes, there are still folds in the cloth.
      .replace('#include <lights_pars_begin>', THREE.ShaderChunk.lights_pars_begin.replace(/max\(\s*pow\(\s*lightDistance,\s*decayExponent\s*\),\s*0\.01\s*\)/, '(pow(lightDistance, decayExponent) + 1.5)'))
      .replace('#include <color_pars_fragment>', THREE.ShaderChunk.color_pars_fragment.replace('varying', 'centroid varying'))
      .replace(
        '#include <color_fragment>',
        /* glsl */ `diffuseColor.rgb *= clamp(vColor.rgb, 0.0, 1.6);
vec3 restN = vRestN / max(length(vRestN), 1e-3);
${
          o.ground
            ? /* glsl */ `Grain grain = grainAt(vRest * vSurf.x, restN, 0.0);
{
  // Trodden earth shows through wherever the wool has worn away.
  Grain bare = grainAt(vRest * vSurf.x * 0.7, restN, 1.0);
  float w = smoothstep(0.38, 0.62, vBare + (bare.height - grain.height) * 0.45);
  grain.slope = mix(grain.slope, bare.slope * 1.25, w);
  grain.height = mix(grain.height, bare.height, w);
  grain.hollow = mix(grain.hollow, bare.hollow, w);
}`
            : 'Grain grain = grainAt(vRest * vSurf.x, restN, vLayer);'
        }
${
  o.ground
    ? ''
    : `{
  float way = max(${o.solid ? '-1.0' : o.key === 'puppet' ? 'overPicture(vSpot.xyz)' : 'inTheWay(vSpot.xyz)'}, uWorn - 0.42);
${o.loose ? '  if (carriedOff(vSpot.xyz)) discard;\n' : ''}  if (way > -0.41 && way > (texture(uStuff, vec3(vRest.xy * 1.7 + vRest.z, ${LAYER.brush.toFixed(1)})).z - 0.5) * 0.8) discard;
}`
}
// Nobody mixes the same colour twice.
float mixed = texture(uStuff, vec3(vRest.xz * 0.31 * min(vSurf.x, 3.0) + vRest.y * vec2(0.17, 0.29) * min(vSurf.x, 3.0), ${LAYER.brush.toFixed(1)})).z;
diffuseColor.rgb *= (0.66 + 0.62 * grain.hollow) * (0.8 + 0.42 * mixed);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))) * vec3(1.02, 1.0, 0.95), uDrain);`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(vSurf.y + (0.5 - grain.height) * 0.25, 0.08, 1.0);`)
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
  totalEmissiveRadiance += (diffuseColor.rgb + 0.012) * vec3(1.0, 0.36, 0.09) * uFire.w * (3.4 * exp(-away * 0.42) + 0.5 * exp(-away * 0.09));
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
  totalEmissiveRadiance += min(diffuseColor.rgb, vec3(0.3)) * vec3(0.066, 0.074, 0.115) * saturate(dot(normal, seenFrom)) * vSurf.w * uFigure;`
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
reflectedLight.directSpecular *= vSurf.w${o.ground ? ' * 0.4' : ''};`,
      )
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = throughAir(gl_FragColor.rgb, vSpot.xyz, cameraPosition);');
  };
  const key = `paint${o.key ?? ''}${o.solid ? '!' : ''}${o.loose ? '~' : ''}${o.figure ? '@' : ''}`;
  m.customProgramCacheKey = () => key;
  m.userData.bump = bump;
  m.userData.worn = worn;
  return m;
}
