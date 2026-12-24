// The mud pit as the physics sees it: a coarse mesh where no wheel has been yet, and a patch of 6 cm triangles for every square metre
// with ruts in it. The depth of the ruts comes from the core through a RutMap and lies in a texture that the shaders read.
import * as THREE from 'three';
import type { RutMap, World } from 'shunt-physics';
import type { Ground } from './ground';
import { worldMaterial } from './material';

const CELLS = 16;
export class Mud {
  readonly group = new THREE.Group();
  private readonly map: RutMap; private readonly half: Uint16Array; private readonly rut: THREE.DataTexture; private readonly part: THREE.DataTexture;
  private readonly x0: number; private readonly z1: number; private readonly marked: Uint8Array; private readonly mask: THREE.DataTexture; private readonly patches: THREE.InstancedBufferGeometry; private readonly at: THREE.InstancedBufferAttribute;

  constructor(g: Ground, world: World, tex: Record<string, THREE.IUniform>, quality: 'low' | 'medium' | 'high') {
    const f = g.mudField(), W = (f.nx - 1) * f.cell, H = (f.nz - 1) * f.cell, z1 = f.z0 + H; this.x0 = f.x0; this.z1 = z1;
    this.map = world.rutMap({ corner: { x: f.x0, y: 0, z: z1 }, nx: W, ny: H });
    const { width: w, height: h } = this.map; this.half = new Uint16Array(w * h); this.marked = new Uint8Array(W * H);
    const half = () => { const t = new THREE.DataTexture(this.half, w, h, THREE.RedFormat, THREE.HalfFloatType); t.magFilter = t.minFilter = THREE.LinearFilter; return t; };
    this.rut = half(); this.rut.needsUpdate = true; this.part = half();                  // `part` is never uploaded: it is where single tiles are copied from
    this.mask = new THREE.DataTexture(this.marked, W, H, THREE.RedFormat, THREE.UnsignedByteType); this.mask.unpackAlignment = 1; this.mask.needsUpdate = true;

    // Height and normal of the ground as it was made, one texel per sample.
    const base = new THREE.BufferGeometry(), pos = new Float32Array(f.nx * f.nz * 3), idx = new Uint32Array((f.nx - 1) * (f.nz - 1) * 6);
    for (let j = 0; j < f.nz; ++j) for (let i = 0; i < f.nx; ++i) pos.set([f.x0 + i * f.cell, f.heights[j * f.nx + i], f.z0 + j * f.cell], 3 * (j * f.nx + i));
    for (let j = 0, k = 0; j < f.nz - 1; ++j) for (let i = 0; i < f.nx - 1; ++i, k += 6) { const a = j * f.nx + i, b = a + 1, c = a + f.nx, d = c + 1; idx.set([a, c, d, a, d, b], k); }     // same diagonal as the physics field
    base.setAttribute('position', new THREE.BufferAttribute(pos, 3)); base.setIndex(new THREE.BufferAttribute(idx, 1)); base.computeVertexNormals();
    const made = new Float32Array(f.nx * f.nz * 4), N = base.attributes.normal.array; for (let k = 0; k < f.nx * f.nz; ++k) made.set([f.heights[k], N[3 * k], N[3 * k + 1], N[3 * k + 2]], 4 * k);
    const tMade = new THREE.DataTexture(made, f.nx, f.nz, THREE.RGBAFormat, THREE.FloatType); tMade.needsUpdate = true;

    const uniforms = { ...tex, tRut: { value: this.rut }, tMask: { value: this.mask } }, n = (x: number) => x.toFixed(3);
    const head = /* glsl */ `
      vec2 pit(vec2 p){ return vec2(p.x - ${n(f.x0)}, ${n(z1)} - p.y); }
      float cell(vec2 p){ return texture2D(tRut, pit(p) / vec2(${n(W)}, ${n(H)})).r; }
      float rut(vec2 p){ const float h = .5 / 16.; return .25 * (cell(p + vec2(h, h)) + cell(p + vec2(-h, h)) + cell(p + vec2(h, -h)) + cell(p - vec2(h, h))); }      // rounds the steps between cells
      float marked(vec2 p){ vec2 q = floor(pit(p)); return q.x < 0. || q.y < 0. || q.x >= ${n(W)} || q.y >= ${n(H)} ? 0. : texelFetch(tMask, ivec2(q), 0).r; }
      float around(vec2 p, float s){ return marked(p + vec2(s, s)) * marked(p + vec2(-s, s)) * marked(p + vec2(s, -s)) * marked(p - vec2(s, s)); }      /* 1 where all tiles that meet here have ruts */`;
    const look = (patch: boolean): string => /* glsl */ `
      vec2 p = vW.xz; float d = 0., side = 0.; gBase = vWN;
      ${patch ? /* glsl */ `
      const float e = 1. / 16.; float l = rut(p - vec2(e, 0.)), r = rut(p + vec2(e, 0.)), a = rut(p - vec2(0., e)), b = rut(p + vec2(0., e)); d = rut(p);
      gBase = normalize(vWN + vec3(r - l, 0., b - a) / (2. * e) * vWN.y);                        // the ground falls towards deeper ruts
      float far = .25 * (rut(p + vec2(.17, .17)) + rut(p + vec2(-.17, .17)) + rut(p + vec2(.17, -.17)) + rut(p - vec2(.17, .17))); side = d - far;`
      : 'if (around(p, .004) > .5) discard;'}
      float m = tx(tMid, .16).r, f = tx(tFine, .8).r, grit = tx(tFine, 3.1).r, low = clamp((-.42 - vW.y - .6 * max(d, 0.)) * 2.2, -.25, .35);
      float wet = smoothstep(.40, .66, tx(tMid, .05).r + low), heap = smoothstep(.004, .05, -d), pressed = smoothstep(.006, .04, d);
      wet = mix(wet, max(wet, .55 + .3 * m), pressed); wet *= 1. - .8 * heap;
      float pool = smoothstep(.055, .085, d + .05 * m) * smoothstep(.80, .97, gBase.y) * smoothstep(.0, .035, side + .02);      // water gathers in the deep ones
      gAlb = mix(vec3(.135, .092, .058), vec3(.075, .052, .034), wet) * (.65 + .6 * f * m * 2.); gAlb = mix(gAlb, vec3(.155, .104, .066) * (.55 + .8 * grit), heap * .8);
      gAlb *= 1. - .55 * clamp(side * 7., 0., 1.); gAlb = mix(gAlb, vec3(.060, .044, .030), pool); gRough = mix(mix(.88, .27, wet), .05, pool);
      vec3 n1 = tx(nMid, .22).xyz * 2. - 1., n2 = tx(nFine, .9).xyz * 2. - 1., n3 = tx(nFine, 2.7).xyz * 2. - 1.;
      gNrm = normalize(vec3((n1.xy * .8 + n2.xy * .4) * (1. - .55 * wet) * (1. - pressed * .6) + n3.xy * (heap * .9 + pressed * .18), 1.)); gNrm = normalize(mix(gNrm, vec3(0., 0., 1.), pool * .95)); gBase = normalize(mix(gBase, vec3(0., 1., 0.), pool * .9));`;
    const flat = new THREE.Mesh(base, worldMaterial({}, uniforms, look(false), { head })); flat.receiveShadow = true;

    const cells = quality === 'low' ? CELLS / 2 : CELLS, p = this.patches = new THREE.InstancedBufferGeometry(), v = new Float32Array((cells + 1) ** 2 * 3), t = new Uint16Array(cells * cells * 6), nrm = new Float32Array(v.length);
    for (let j = 0, k = 0; j <= cells; ++j) for (let i = 0; i <= cells; ++i, k += 3) { v[k] = i / cells; v[k + 2] = j / cells; nrm[k + 1] = 1; }
    for (let j = 0, k = 0; j < cells; ++j) for (let i = 0; i < cells; ++i, k += 6) { const a = j * (cells + 1) + i, b = a + 1, c = a + cells + 1, d = c + 1; t.set((i + j) & 1 ? [a, c, b, b, c, d] : [a, c, d, a, d, b], k); }
    p.setAttribute('position', new THREE.BufferAttribute(v, 3)); p.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); p.setIndex(new THREE.BufferAttribute(t, 1));
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(2 * W * H), 2).setUsage(THREE.DynamicDrawUsage); p.setAttribute('at', this.at); p.instanceCount = 0;
    const fine = new THREE.Mesh(p, worldMaterial({}, { ...uniforms, tMade: { value: tMade } }, look(true), { head, vertexHead: 'attribute vec2 at;', vertex: /* glsl */ `
      vec2 P = position.xz + at, u = (P - vec2(${n(f.x0)}, ${n(f.z0)})) / ${n(f.cell)}, c = min(floor(u), vec2(${n(f.nx - 2)}, ${n(f.nz - 2)})), q = u - c; ivec2 I = ivec2(c);
      vec4 ma = texelFetch(tMade, I, 0), mb = texelFetch(tMade, I + ivec2(1, 0), 0), mc = texelFetch(tMade, I + ivec2(0, 1), 0), md = texelFetch(tMade, I + ivec2(1, 1), 0);
      vec4 made = q.x > q.y ? ma + (mb - ma) * q.x + (md - mb) * q.y : ma + (mc - ma) * q.y + (md - mc) * q.x;
      // The edge towards untouched ground stays where that is.
      transformed = vec3(P.x, made.x - (around(P, .02) > .5 ? rut(P) : 0.), P.y); vW = transformed; vWN = normalize(made.yzw);` })); fine.receiveShadow = true; fine.frustumCulled = false;
    this.group.add(flat, fine);
  }

  /** Fetches what wheels have done since the last frame. */
  update(renderer: THREE.WebGLRenderer): void {
    const M = this.map; if (!M.update()) return; const W = M.width; if (M.rebuilt) { this.half.fill(0); this.marked.fill(0); this.patches.instanceCount = 0; }
    let n = this.patches.instanceCount; const first = n, region = new THREE.Box2(), to = new THREE.Vector2();
    for (const k of M.changed) {
      const tx = k % M.nx, ty = (k - tx) / M.nx; for (let j = 0; j < CELLS; ++j) for (let i = 0; i < CELLS; ++i) { const c = (CELLS * ty + j) * W + CELLS * tx + i; this.half[c] = THREE.DataUtils.toHalfFloat(M.depth[c]); }
      if (!this.marked[k]) { this.marked[k] = 255; this.at.setXY(n++, this.x0 + tx, this.z1 - ty - 1); }
      if (!M.rebuilt) { region.min.set(CELLS * tx, CELLS * ty); region.max.set(CELLS * (tx + 1), CELLS * (ty + 1)); renderer.copyTextureToTexture(this.part, this.rut, region, to.copy(region.min)); }
    }
    if (M.rebuilt) this.rut.needsUpdate = true; if (n !== first || M.rebuilt) { this.at.needsUpdate = true; this.mask.needsUpdate = true; this.patches.instanceCount = n; }
  }
}
