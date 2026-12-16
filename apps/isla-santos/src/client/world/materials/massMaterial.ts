/**
 * Facade material for the building massing (massBuild.ts): a procedural window grid per floor
 * over a wall colour picked by building kind and a per-building hash, on the dirty-concrete
 * texture for grain. Roofs are gravel grey (flat) or clay tile (pitched). Far away the window
 * grid fades to its average so it never shimmers.
 *
 * Kinds (MASS_KIND): 1 tower (glass curtain wall), 2 office / mid-rise (punched windows in
 * stone or concrete), 3 low-rise / landmark (stucco, brick), 4 house (stucco), 5 shed / garage /
 * hangar (sheet metal, no windows), 6 container stacks (painted steel), 7 cranes (steel).
 */
import * as THREE from 'three';
import { LAYER_CONCRETE, type GroundTextures } from './groundTextures';

const FRAG = /* glsl */ `
vec4 F = vFacade;
vec3 mP = vMPos;
float mDist = length(vViewPosition);
vec3 mN = normalize(vMNrm);
vec3 mA = abs(mN);
vec2 muv = mA.y > 0.5 ? mP.xz : (mA.x > mA.z ? mP.zy : mP.xy);
float mSc = 0.25;
vec3 mTex = texture(uGroundDiff, vec3(muv * mSc, ${LAYER_CONCRETE}.0)).rgb / max(uLayerMean[${LAYER_CONCRETE}], vec3(0.02));
mTex = mix(mTex, vec3(1.0), smoothstep(60.0, 400.0, mDist));
int mKind = int(floor(F.w));
float mHash = fract(F.w);
vec3 mCol;
float mRough = 0.85;
float mMetal = 0.0;
if (mKind == 0) {
  // Roof.
  bool pitched = F.w >= 0.5;
  float hh = fract(F.w * 2.0);
  mCol = pitched ? mix(vec3(0.42, 0.17, 0.10), vec3(0.55, 0.3, 0.2), hh) : mix(vec3(0.20, 0.20, 0.21), vec3(0.34, 0.33, 0.31), hh);
  mCol *= mTex;
} else {
  float h = F.y;
  float floorH = F.z;
  float colW = mKind == 1 ? 1.6 : mix(2.6, 3.8, mHash);
  float fx = fract(F.x / colW);
  float fy = fract(h / floorH);
  float fwx = fwidth(F.x / colW) * 1.5 + 1e-4;
  float fwy = fwidth(h / floorH) * 1.5 + 1e-4;
  // Window opening within the bay (x) and the storey (y).
  float wx0 = mKind == 1 ? 0.06 : 0.22, wx1 = 1.0 - wx0;
  float wy0 = mKind == 1 ? 0.08 : 0.32, wy1 = mKind == 1 ? 0.96 : 0.86;
  float win = smoothstep(wx0 - fwx, wx0 + fwx, fx) * (1.0 - smoothstep(wx1 - fwx, wx1 + fwx, fx))
            * smoothstep(wy0 - fwy, wy0 + fwy, fy) * (1.0 - smoothstep(wy1 - fwy, wy1 + fwy, fy));
  float ratio = (wx1 - wx0) * (wy1 - wy0);
  // Ground floor: shopfronts on offices / low-rise; none below 1 m.
  if (h < floorH && (mKind == 2 || mKind == 3)) { win = smoothstep(0.1, 0.12, fy) * (1.0 - smoothstep(0.8, 0.82, fy)) * step(0.08, fx) * step(fx, 0.92); ratio = 0.6; }
  if (h < 0.9) win = 0.0;
  vec3 wall;
  vec3 glass = vec3(0.07, 0.09, 0.11);
  if (mKind == 1) {
    wall = mix(vec3(0.33, 0.37, 0.40), vec3(0.56, 0.58, 0.58), mHash);
    glass = mix(vec3(0.10, 0.16, 0.22), vec3(0.16, 0.21, 0.22), fract(mHash * 7.0));
  } else if (mKind == 2) {
    wall = mix(vec3(0.62, 0.58, 0.52), vec3(0.42, 0.42, 0.43), step(0.5, mHash)) * mix(0.85, 1.1, fract(mHash * 13.0));
  } else if (mKind == 3) {
    wall = mHash < 0.3 ? vec3(0.55, 0.30, 0.22) : mix(vec3(0.78, 0.72, 0.62), vec3(0.86, 0.82, 0.74), fract(mHash * 5.0));
  } else if (mKind == 4) {
    wall = mix(vec3(0.88, 0.84, 0.76), vec3(0.80, 0.66, 0.52), step(0.6, mHash)) * mix(0.9, 1.05, fract(mHash * 11.0));
    win *= step(0.5, fract(F.x / colW * 0.5 + mHash));
    ratio *= 0.5;
  } else if (mKind == 5) {
    wall = mix(vec3(0.52, 0.54, 0.55), vec3(0.62, 0.58, 0.50), mHash);
    win = 0.0;
    ratio = 0.0;
    mMetal = 0.3;
  } else if (mKind == 6) {
    int c = int(mHash * 6.0);
    wall = c == 0 ? vec3(0.55, 0.12, 0.08) : c == 1 ? vec3(0.08, 0.25, 0.45) : c == 2 ? vec3(0.12, 0.38, 0.2) : c == 3 ? vec3(0.75, 0.55, 0.12) : c == 4 ? vec3(0.45, 0.45, 0.46) : vec3(0.7, 0.32, 0.1);
    win = 0.0;
    ratio = 0.0;
    mMetal = 0.4;
  } else {
    wall = vec3(0.78, 0.6, 0.1);
    win = 0.0;
    ratio = 0.0;
    mMetal = 0.5;
  }
  wall *= mTex;
  float mFar = smoothstep(150.0, 700.0, mDist);
  float w = mix(win, ratio, mFar);
  mCol = mix(wall, glass, w);
  mRough = mix(0.85, 0.25, w);
  mMetal = mix(mMetal, 0.0, w);
}
diffuseColor.rgb *= mCol;
`;

export function createMassMaterial(tex: GroundTextures): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  m.name = 'mass';
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGroundDiff = { value: tex.diffuse };
    shader.uniforms.uLayerMean = { value: tex.mean };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;\nvarying vec3 vMPos;\nvarying vec3 vMNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvFacade = facade;\nvMPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvMNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform highp sampler2DArray uGroundDiff;\nuniform vec3 uLayerMean[10];\nvarying vec4 vFacade;\nvarying vec3 vMPos;\nvarying vec3 vMNrm;`)
      .replace('#include <map_fragment>', FRAG)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mMetal;');
  };
  m.customProgramCacheKey = () => 'mass';
  return m;
}
