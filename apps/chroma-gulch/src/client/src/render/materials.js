// Shared materials. Everything in the valley is lit through these so the art stays coherent:
//  - props/buildings: flat-shaded, vertex-coloured "carved toy" surfaces
//  - characters/creatures: soft 4-step toon shading
//  - paintable skin: toon shading that can be coated in ground colour (the camouflage look)
import * as THREE from 'three';

let _ramp = null;
/** 4-step toon ramp shared by every toon material. */
export function toonRamp() {
  if (_ramp) return _ramp;
  const data = new Uint8Array([70, 70, 70, 255, 135, 135, 135, 255, 205, 205, 205, 255, 255, 255, 255, 255]);
  _ramp = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  _ramp.minFilter = _ramp.magFilter = THREE.NearestFilter;
  _ramp.needsUpdate = true;
  return _ramp;
}

export function toonMaterial(color, opts = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonRamp(), ...opts });
}

/** Flat-shaded material that reads per-vertex colours. One instance can serve many meshes. */
let _prop = null, _propDouble = null;
export function propMaterial(doubleSided = false) {
  if (doubleSided) return _propDouble || (_propDouble = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }));
  return _prop || (_prop = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
}

/** Uniforms every paintable material shares: the light that falls on flat open ground. */
export const groundLight = { value: new THREE.Color(1, 1, 1) };
export const globalTime = { value: 0 };

/**
 * Chameleon skin. `uPaint` is the coat colour, `uCover` how much of it is left (0..1), and
 * `uSpread` animates a fresh coat creeping up from the feet. Painted areas are shaded flat
 * with the same light as open ground, so a good match genuinely melts into the terrain.
 */
export function paintableMaterial(skin, opts = {}) {
  const mat = new THREE.MeshToonMaterial({ color: skin, gradientMap: toonRamp(), ...opts });
  const u = {
    uPaint: { value: new THREE.Color(1, 1, 1) },
    uCover: { value: 0 },
    uSpread: { value: 1 },
    uHeight: { value: 1.6 },
    uBaseY: { value: 0 },
    uGroundLight: groundLight,
    uTime: globalTime,
    uHidden: { value: 0 },
  };
  mat.userData.paint = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;\nvarying float vRelY;\nuniform float uBaseY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;\nvRelY = (modelMatrix * vec4(position, 1.0)).y - uBaseY;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vObjPos;
        varying float vRelY;
        uniform vec3 uPaint; uniform float uCover; uniform float uSpread; uniform float uHeight; uniform vec3 uGroundLight; uniform float uTime; uniform float uHidden;
        float cgHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float cgNoise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
          return mix(mix(mix(cgHash(i), cgHash(i+vec3(1,0,0)), f.x), mix(cgHash(i+vec3(0,1,0)), cgHash(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(cgHash(i+vec3(0,0,1)), cgHash(i+vec3(1,0,1)), f.x), mix(cgHash(i+vec3(0,1,1)), cgHash(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <opaque_fragment>', `
        float n = cgNoise(vObjPos * 5.0) * 0.6 + cgNoise(vObjPos * 13.0) * 0.4;
        // a fresh coat climbs from the feet; an old coat flakes away in patches
        float climb = smoothstep(0.0, 0.12, uSpread * 1.25 - (vRelY / uHeight) - n * 0.22);
        float flake = smoothstep(0.0, 0.1, uCover * 1.15 - n);
        float coat = climb * flake;
        vec3 flat_ = uPaint * uGroundLight;
        // keep a whisper of form shading so friends can still find each other up close
        float form = dot(outgoingLight, vec3(0.333)) / max(0.001, dot(diffuseColor.rgb * uGroundLight, vec3(0.333)));
        outgoingLight = mix(outgoingLight, flat_ * mix(1.0, clamp(form, 0.82, 1.08), 0.5), coat);
        float edge = coat * (1.0 - coat) * 4.0;
        outgoingLight += edge * 0.2 * uPaint;
        #include <opaque_fragment>`);
  };
  return mat;
}

/** Inverted-hull outline. Scale is baked by pushing vertices along normals in the shader. */
export function outlineMaterial(width = 0.03, color = 0x1a1210) {
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  const u = { uWidth: { value: width } };
  mat.userData.outline = u;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWidth = u.uWidth;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWidth;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(objectNormal) * uWidth;');
  };
  return mat;
}

/** Glossy shell for eggs so they catch the light and read as precious. */
export function eggMaterial(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.0, ...opts });
}

// --- tiny geometry helpers used by every procedural model -----------------------
const _c = new THREE.Color();
/** Paint every vertex of a geometry one colour (optionally a vertical gradient to `top`). */
export function tint(geo, color, top = null) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  let minY = Infinity, maxY = -Infinity;
  if (top !== null) for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const a = new THREE.Color(color), b = top !== null ? new THREE.Color(top) : null;
  for (let i = 0; i < pos.count; i++) {
    if (b) _c.copy(a).lerp(b, (pos.getY(i) - minY) / Math.max(1e-6, maxY - minY)); else _c.copy(a);
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
/** Merge geometries (all must carry position, normal and color). Returns a non-indexed geometry. */
export function merge(geos) {
  let count = 0;
  const parts = geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; count += n.attributes.position.count; return n; });
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, o * 3); else col.fill(1, o * 3, (o + g.attributes.position.count) * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
/** Shorthand: build, transform, tint. `m` is [x,y,z, rx,ry,rz, sx,sy,sz] (missing = identity). */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export function part(geo, color, m = [], top = null) {
  _e.set(m[3] || 0, m[4] || 0, m[5] || 0);
  _q.setFromEuler(_e);
  _p.set(m[0] || 0, m[1] || 0, m[2] || 0);
  _s.set(m[6] ?? 1, m[7] ?? 1, m[8] ?? 1);
  _m.compose(_p, _q, _s);
  const g = geo.clone().applyMatrix4(_m);
  return tint(g, color, top);
}
