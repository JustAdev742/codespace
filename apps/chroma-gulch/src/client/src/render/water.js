// Lake and creek. One stylised water shader: depth-tinted, soft shore foam, drifting
// ripples and a sun glint. Depth comes from the terrain so the shoreline is exact.
import * as THREE from 'three';
import { LAKE, WATER_Y } from '../../../shared/world.js';
import { globalTime } from './materials.js';

const VERT = /* glsl */`
attribute float depth;
varying float vDepth; varying vec3 vWPos; varying float vFlow;
#include <fog_pars_vertex>
void main() {
  vDepth = depth; vFlow = uv.x;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
precision highp float;
varying float vDepth; varying vec3 vWPos; varying float vFlow;
uniform vec3 uShallow, uDeep, uSky, uSunDir, uSunColor, uLight;
uniform float uTime, uFlowSpeed;
#include <fog_pars_fragment>
float wHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float wNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(wHash(i), wHash(i+vec2(1,0)), f.x), mix(wHash(i+vec2(0,1)), wHash(i+vec2(1,1)), f.x), f.y); }
void main() {
  vec2 p = vWPos.xz;
  vec2 drift = vec2(uTime * 0.35, uTime * 0.22) + vec2(0.0, uTime * uFlowSpeed);
  float r1 = wNoise(p * 0.32 + drift), r2 = wNoise(p * 0.85 - drift * 1.3 + 9.0);
  float ripple = r1 * 0.6 + r2 * 0.4;
  // fake normal from the ripple field
  float e = 0.35;
  float rx = wNoise((p + vec2(e, 0.0)) * 0.32 + drift) - r1, rz = wNoise((p + vec2(0.0, e)) * 0.32 + drift) - r1;
  vec3 n = normalize(vec3(-rx * 2.4, 1.0, -rz * 2.4));
  vec3 v = normalize(cameraPosition - vWPos);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float d = max(vDepth, 0.0);
  vec3 col = mix(uShallow, uDeep, smoothstep(0.0, 4.5, d));
  col *= uLight;
  col = mix(col, uSky, fres * 0.62);
  // sun glint
  vec3 h = normalize(uSunDir + v);
  col += uSunColor * pow(max(dot(n, h), 0.0), 140.0) * 0.9;
  // stylised bands of foam where the water meets the land
  float shore = 1.0 - smoothstep(0.0, 0.55, d);
  float lap = sin(d * 9.0 - uTime * 1.6 + ripple * 3.0) * 0.5 + 0.5;
  float foam = smoothstep(0.55, 0.9, shore + lap * 0.35 * smoothstep(1.1, 0.1, d)) ;
  col = mix(col, vec3(1.0) * (0.55 + uLight * 0.5), foam * 0.75);
  float alpha = mix(0.5, 0.93, smoothstep(0.0, 1.6, d)) + foam * 0.3;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Water {
  constructor(world, engine, sky) {
    this.sky = sky;
    const scene = engine.scene;
    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uShallow: { value: new THREE.Color('#5fc2b4') }, uDeep: { value: new THREE.Color('#1f5f86') }, uSky: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uLight: { value: new THREE.Color(1, 1, 1) },
      uFlowSpeed: { value: 0 },
    }]);
    this.uniforms.uTime = globalTime;
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, fog: true });
    this.material = mat;

    // lake: a disc of grid cells, each vertex knowing the water depth beneath it
    const R = 236, N = 118, step = (2 * R) / N;
    const pos = [], depth = [], uv = [], idx = [];
    const map = new Int32Array((N + 1) * (N + 1)).fill(-1);
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = LAKE.x - R + i * step, z = LAKE.z - R + j * step;
      const d = WATER_Y - world.heightAt(x, z);
      map[j * (N + 1) + i] = pos.length / 3;
      pos.push(x, WATER_Y, z); depth.push(d); uv.push(0, 0);
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = map[j * (N + 1) + i], b = map[(j + 1) * (N + 1) + i], c = map[j * (N + 1) + i + 1], d = map[(j + 1) * (N + 1) + i + 1];
      // skip quads that are entirely dry land
      if (depth[a] < -0.6 && depth[b] < -0.6 && depth[c] < -0.6 && depth[d] < -0.6) continue;
      idx.push(a, b, c, c, b, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const lake = new THREE.Mesh(geo, mat);
    lake.renderOrder = 2;
    scene.add(lake);

    // creek: a ribbon riding just above the channel bed
    const cp = world.creek;
    const cpos = [], cdepth = [], cuv = [], cidx = [];
    const W = 5.2;
    for (let i = 0; i < cp.length; i++) {
      const a = cp[Math.max(0, i - 1)], b = cp[Math.min(cp.length - 1, i + 1)];
      const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1;
      const nx = -tz / tl, nz = tx / tl;
      const y = Math.max(WATER_Y, world.heightAt(cp[i].x, cp[i].z) + 0.42);
      for (const s of [-1, 0, 1]) {
        const x = cp[i].x + nx * W * s, z = cp[i].z + nz * W * s;
        cpos.push(x, y, z);
        cdepth.push(Math.max(-0.2, y - world.heightAt(x, z)));
        cuv.push(i / cp.length, s);
      }
      if (i < cp.length - 1) { const o = i * 3; cidx.push(o, o + 3, o + 1, o + 1, o + 3, o + 4, o + 1, o + 4, o + 2, o + 2, o + 4, o + 5); }
    }
    const cgeo = new THREE.BufferGeometry();
    cgeo.setAttribute('position', new THREE.Float32BufferAttribute(cpos, 3));
    cgeo.setAttribute('depth', new THREE.Float32BufferAttribute(cdepth, 1));
    cgeo.setAttribute('uv', new THREE.Float32BufferAttribute(cuv, 2));
    cgeo.setIndex(cidx);
    const creek = new THREE.Mesh(cgeo, mat);
    creek.renderOrder = 2;
    scene.add(creek);
  }
  update() {
    const c = this.sky.cur, u = this.uniforms;
    u.uSky.value.copy(c.horizon).lerp(c.zenith, 0.45);
    u.uSunDir.value.copy(c.sun); u.uSunColor.value.copy(c.sunC);
    const k = (Math.max(0, c.sun.y) * c.sunI + c.hemiI) / Math.PI;
    u.uLight.value.setRGB(Math.min(1.2, c.sunC.r * k), Math.min(1.2, c.sunC.g * k), Math.min(1.2, c.sunC.b * k));
  }
}
