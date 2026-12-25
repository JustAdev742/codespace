// The sky is a painted cloth behind the set, and the moon is a thumb-pressed disc hung in front of it.

import * as THREE from 'three';
import { MOON } from '../sim/bonfire.ts';
import { night } from './paint.ts';
import { LAYER } from './textures.ts';

export const MOON_DIR = new THREE.Vector3(Math.sin(MOON.az) * Math.cos(MOON.el), Math.sin(MOON.el), Math.cos(MOON.az) * Math.cos(MOON.el));

export function makeSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    uniforms: { ...night, uMoonSize: { value: MOON.size }, uMoonAt: { value: MOON_DIR } },
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
  gl_Position.z *= 0.99999;
}`,
    fragmentShader: /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uStuff;
uniform vec3 uMoonDir;
uniform vec3 uMoonAt;
uniform float uRisen;
uniform vec3 uSunAt;
uniform vec3 uAirDark;
uniform vec3 uAirMoon;
uniform vec3 uHigh;
uniform vec3 uMid;
uniform vec3 uLow;
uniform vec3 uCloud;
uniform vec3 uLit;
uniform vec3 uGlint;
uniform float uLobe;
uniform float uDay;
uniform float uMoonSize;
uniform float uTime;
uniform float uDrain;
varying vec3 vDir;
float brush(vec2 p) { return textureLod(uStuff, vec3(p, ${LAYER.brush.toFixed(1)}), 0.0).z; }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
/** Specks, so many to a radian, a share of the places they could be in, and so big. */
vec3 flicked(float az, float y, float many, float share, float least, float most, float px, float seed) {
  // As many in each row as there is sky for, by where the row is and not by where the dot is, or they lean over.
  float row = (floor(y * many) + 0.5) / many;
  float round = max(0.25, sqrt(max(0.0, 1.0 - row * row)));
  // Whole numbers of them all the way round, or there is a seam.
  float each = floor(3.14159265 * many * round) / 3.14159265;
  vec2 g = vec2(az * each, y * many);
  vec2 id = floor(g) + seed;
  float r = hash(id);
  if (r > share) return vec3(0.0);
  vec2 o = (fract(g) - vec2(0.2 + 0.6 * hash(id + 3.1), 0.2 + 0.6 * hash(id + 7.7))) * vec2(round / each, 1.0 / (many * round));
  float big = pow(hash(id + 9.2), 4.0);
  float size = mix(least, most, big);
  // One that is smaller than a dot of the picture is a dot of it, and fainter.
  float wide = max(size, px * 0.75);
  float dab = smoothstep(wide + px * 0.6, wide - px * 0.4, length(o)) * min(1.0, (size * size) / (wide * wide));
  float look = 0.72 + 0.28 * sin(uTime * (0.4 + 1.3 * hash(id + 5.5)) + r * 90.0);
  return dab * look * mix(vec3(0.72, 0.78, 1.0), vec3(1.0, 0.82, 0.56), hash(id + 2.2)) * (0.22 + 1.5 * big + 0.4 * hash(id + 6.1));
}
/**
 * How far this is from the middle of something round, as it lies in the picture. A wide lens pulls everything near
 * the edge of it out longways, and nobody has ever seen a moon like that.
 */
vec2 flatly(vec3 d, vec3 it) {
  vec3 a = (viewMatrix * vec4(d, 0.0)).xyz;
  vec3 b = (viewMatrix * vec4(it, 0.0)).xyz;
  if (a.z > -0.05 || b.z > -0.05) return vec2(9.0);
  return (a.xy / a.z - b.xy / b.z) * b.z;
}
void main() {
  vec3 d = normalize(vDir);
  float up = clamp(d.y, -0.2, 1.0);
  float toMoon = acos(clamp(dot(d, uMoonAt), -1.0, 1.0));
  // Whichever of them it is that is lighting things.
  float toLight = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
  float day = smoothstep(0.3, 1.0, uDay);
  // Measured from the moon, and in whole repeats, so that the cloth has no seam in it.
  float az = atan(d.x * uMoonAt.z - d.z * uMoonAt.x, d.x * uMoonAt.x + d.z * uMoonAt.z);
  float turn = az / 6.2831853;
  // Strokes follow the curve of the sky.
  float s1 = brush(vec2(turn * 6.0, up * 2.2) + 0.13);
  float s2 = brush(vec2(turn * 16.0, up * 5.3) + 0.57);
  float stroke = s1 * 0.65 + s2 * 0.35;

  // The colour of a morning is all on one side of it.
  float near = pow(max(0.0, 1.0 - toLight / mix(1.5, 2.2, day)), 2.0);
  vec3 low = mix(uLow * mix(vec3(1.0), vec3(0.62, 0.74, 0.98), day * (1.0 - near)), uAirMoon * mix(0.62, 1.05, day), near);
  float h = clamp(up * 1.25 + (stroke - 0.5) * 0.24, 0.0, 1.0);
  vec3 c = mix(low, uMid, smoothstep(0.0, 0.28 + 0.1 * day, h));
  c = mix(c, uHigh, smoothstep(0.22, 0.85, h));
  c *= mix(0.72 + 0.62 * stroke, 0.84 + 0.34 * stroke, day);

  // Long clouds, combed flat, lit from the moon's side.
  float cloud = brush(vec2(turn * 2.0 + uTime * 0.0005, up * 2.4)) * 0.62 + brush(vec2(turn * 6.0 + uTime * 0.0013 + 0.3, up * 6.2 + 0.3)) * 0.38;
  float band = smoothstep(0.02, 0.12, up) * (1.0 - smoothstep(0.24, 0.62, up));
  float cover = smoothstep(0.5, 0.72, cloud) * band;
  vec3 lit = mix(uCloud, uLit, pow(max(0.0, 1.0 - toLight / mix(0.95, 2.0, day)), 2.4));
  c = mix(c, lit * (0.7 + 0.6 * s2), cover * 0.72);

  // Stars: paint flicked off the end of a brush. Most of it is nearly nothing, and it falls in drifts.
  float clear = (1.0 - cover) * smoothstep(0.03, 0.2, up) * smoothstep(0.1, 0.6, toMoon) * smoothstep(0.62, 0.05, uDay);
  if (clear > 0.0) {
    float px = length(fwidth(d)) * 0.7;
    float drift = smoothstep(0.32, 0.72, brush(vec2(turn * 2.0 + 0.4, up * 0.9 + 0.2)));
    c += clear * (flicked(az, d.y, 58.0, 0.1 + 0.2 * drift, 0.0007, 0.0012, px, 3.0) * 0.5 + flicked(az, d.y, 21.0, 0.17, 0.0011, 0.0025, px, 11.0));
  }

  // Rings of paint round the moon.
  float halo = exp(-toMoon * 5.0) * 0.24 + exp(-toMoon * 17.0) * 0.55;
  halo *= 0.84 + 0.3 * brush(vec2(atan(d.y - uMoonAt.y, az) * 0.3183, toMoon * 3.4));
  float still = smoothstep(0.75, 0.25, uDay);
  c += halo * vec3(0.5, 0.55, 0.68) * still;

  float edge = uMoonSize * (1.0 + 0.007 * sin(atan(d.y - uMoonAt.y, d.x - uMoonAt.x) * 5.0));
  vec2 m = flatly(d, uMoonAt) / uMoonSize;
  float outBy = length(m) * uMoonSize;
  if (outBy < edge * 1.06 && toMoon < 1.0) {
    vec4 press = texture(uStuff, vec3(m * 0.21 + vec2(0.31, 0.62), ${LAYER.clay.toFixed(1)}));
    float ball = sqrt(max(0.0, 1.0 - dot(m, m) * 0.86));
    float maria = brush(m * 0.16 + 0.4);
    vec3 face = mix(vec3(1.0, 0.8, 0.52), vec3(1.0, 0.93, 0.78), ball) * (0.5 + 0.5 * ball);
    face *= 0.66 + 0.5 * press.a + (press.x - 0.5) * 0.8 - (press.y - 0.5) * 0.5;
    face *= 0.62 + 0.5 * smoothstep(0.36, 0.6, maria);
    float in1 = smoothstep(edge * 1.02, edge * 0.985, outBy);
    c = mix(c, face * 1.45, in1 * (1.0 - cover * 0.35) * mix(uRisen, 1.0, still));
  }
  if (uDay > 0.55) {
    // Beaten out of brass, by somebody who only had a hammer.
    float toSun = acos(clamp(dot(d, uSunAt), -1.0, 1.0));
    float rise = smoothstep(0.7, 1.0, uDay);
    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), uSunAt));
    vec2 m = vec2(dot(d, side), dot(d, cross(uSunAt, side)));
    float ray = brush(vec2(atan(m.y, m.x) * 0.955, toSun * 0.9 + 0.2));
    c += uAirMoon * (exp(-toSun * 3.2) * 0.55 + exp(-toSun * 11.0) * 1.1) * rise * (0.62 + 0.76 * ray);
    float big = uMoonSize * 1.25;
    float rim = big * (1.0 + 0.016 * sin(atan(m.y, m.x) * 9.0) + 0.01 * sin(atan(m.y, m.x) * 23.0));
    m = flatly(d, uSunAt);
    outBy = length(m);
    if (outBy < rim * 1.1 && toSun < 1.0) {
      vec4 press = texture(uStuff, vec3(m / big * 0.24 + vec2(0.71, 0.22), ${LAYER.clay.toFixed(1)}));
      float ball = sqrt(max(0.0, 1.0 - dot(m, m) / (big * big) * 0.8));
      vec3 face = mix(vec3(2.6, 1.15, 0.34), vec3(3.6, 2.3, 1.05), ball) * (0.74 + 0.4 * press.a + (press.y - 0.5) * 0.5);
      c = mix(c, face, smoothstep(rim * 1.02, rim * 0.97, outBy));
    }
  }
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain);
  // The foot of the cloth disappears into the mist.
  c = mix(c, mix(uAirDark, uAirMoon, pow(clamp(dot(normalize(vec3(d.x, 0.0, d.z)), uMoonDir) * 0.5 + 0.5, 0.0, 1.0), uLobe) * 0.85 + 0.05), smoothstep(0.06, -0.03, d.y));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), mat);
  m.frustumCulled = false;
  m.renderOrder = -5;
  return m;
}
