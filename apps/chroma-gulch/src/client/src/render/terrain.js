// The valley floor: the exact height field the physics uses, drawn as 16x16 chunks with
// distance LODs, plus the crisp painted floors of each nest (the camouflage puzzle boards).
import * as THREE from 'three';
import { GRID_N, CELL, WORLD_HALF } from '../../../shared/world.js';

const CH = 32; // cells per chunk side
const VN = CH + 1; // vertices per chunk side
const CHUNKS = (GRID_N - 1) / CH; // 16
const STEPS = [1, 2, 4, 8];
const SKIRT = 9; // metres the skirt hangs down, hiding cracks between LODs

/** One index buffer shared by every chunk: [lod0 | lod1 | lod2 | lod3], each with its skirt. */
function buildIndex() {
  const ranges = [];
  const idx = [];
  const base = VN * VN;
  for (const s of STEPS) {
    const start = idx.length;
    for (let z = 0; z < CH; z += s) for (let x = 0; x < CH; x += s) {
      const a = z * VN + x, b = (z + s) * VN + x, c = z * VN + x + s, d = (z + s) * VN + x + s;
      idx.push(a, b, c, c, b, d); // diagonal (1,0)-(0,1): identical to World.heightAt
    }
    const quad = (a, b, sa, sb) => { idx.push(a, b, sa, b, sb, sa, a, sa, b, b, sa, sb); };
    for (let i = 0; i < CH; i += s) {
      quad(i, i + s, base + i, base + i + s); // z = 0 edge
      quad(CH * VN + i, CH * VN + i + s, base + VN + i, base + VN + i + s); // z = max edge
      quad(i * VN, (i + s) * VN, base + 2 * VN + i, base + 2 * VN + i + s); // x = 0 edge
      quad(i * VN + CH, (i + s) * VN + CH, base + 3 * VN + i, base + 3 * VN + i + s); // x = max edge
    }
    ranges.push({ start, count: idx.length - start });
  }
  return { attr: new THREE.BufferAttribute(new Uint32Array(idx), 1), ranges };
}

const NOISE_GLSL = /* glsl */`
float tHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float tNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(tHash(i), tHash(i+vec2(1,0)), f.x), mix(tHash(i+vec2(0,1)), tHash(i+vec2(1,1)), f.x), f.y); }`;

export function groundMaterial(opts = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: !opts.map, ...opts });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNor = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNor;\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // Grain and speckle give the eye something to track when moving; the average colour
        // (what camouflage is judged against) is left untouched.
        float gDist = length(vWPos - cameraPosition);
        float gFade = 1.0 - smoothstep(28.0, 150.0, gDist);
        float g1 = tNoise(vWPos.xz * 2.7), g2 = tNoise(vWPos.xz * 0.71 + 31.7), g3 = tNoise(vWPos.xz * 0.097 + 7.3);
        float gSpeck = smoothstep(0.83, 0.9, tNoise(vWPos.xz * 6.3 + 3.0)) * gFade;
        diffuseColor.rgb *= 1.0 + ((g1 - 0.5) * 0.075 + (g2 - 0.5) * 0.07) * gFade + (g3 - 0.5) * 0.05 - gSpeck * 0.085;
        // Cliffs and mountain walls: sedimentary bands that follow height, warped so they never
        // run ruler-straight, plus erosion streaks (noise over xz stretches down a steep face).
        // Only steep ground gets it, so walkable ground keeps its exact camouflage colour.
        float gSteep = 1.0 - smoothstep(0.6, 0.88, normalize(vWNor).y);
        if (gSteep > 0.001) {
          float sWarp = tNoise(vWPos.xz * 0.017) * 11.0 + tNoise(vWPos.xz * 0.061) * 3.0;
          float sY = vWPos.y + sWarp;
          float sBand = tNoise(vec2(sY * 0.36, 3.7));
          float sFine = tNoise(vec2(sY * 1.45, 11.1));
          float sEro = tNoise(vWPos.xz * 0.19) * 0.62 + tNoise(vWPos.xz * 0.47 + 9.0) * 0.38;
          float sLedge = smoothstep(0.42, 0.5, sBand) - smoothstep(0.5, 0.58, sBand);
          diffuseColor.rgb *= 1.0 + gSteep * ((sBand - 0.5) * 0.42 + (sFine - 0.5) * 0.14 + (sEro - 0.5) * 0.3 - sLedge * 0.16);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.13, 1.0, 0.84), gSteep * smoothstep(0.52, 0.8, sBand) * 0.55);
        }`);
  };
  return mat;
}

export class Terrain {
  constructor(world, engine) {
    this.world = world;
    this.engine = engine;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    this.material = groundMaterial();
    this.chunks = [];
    const { attr, ranges } = buildIndex();
    this.ranges = ranges;
    const H = world.heights, C = world.colors;
    const col = new THREE.Color();
    for (let cz = 0; cz < CHUNKS; cz++) for (let cx = 0; cx < CHUNKS; cx++) {
      const count = VN * VN + 4 * VN;
      const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), rgb = new Float32Array(count * 3);
      let minY = Infinity, maxY = -Infinity;
      for (let z = 0; z < VN; z++) for (let x = 0; x < VN; x++) {
        const gx = cx * CH + x, gz = cz * CH + z, k = gz * GRID_N + gx, o = (z * VN + x) * 3;
        const h = H[k];
        pos[o] = gx * CELL - WORLD_HALF; pos[o + 1] = h; pos[o + 2] = gz * CELL - WORLD_HALF;
        if (h < minY) minY = h; if (h > maxY) maxY = h;
        // smooth normal from the full-resolution grid so lighting matches across LODs
        const hl = H[gz * GRID_N + Math.max(0, gx - 1)], hr = H[gz * GRID_N + Math.min(GRID_N - 1, gx + 1)];
        const hd = H[Math.max(0, gz - 1) * GRID_N + gx], hu = H[Math.min(GRID_N - 1, gz + 1) * GRID_N + gx];
        const nx = hl - hr, ny = 2 * CELL, nz = hd - hu, l = Math.hypot(nx, ny, nz);
        nor[o] = nx / l; nor[o + 1] = ny / l; nor[o + 2] = nz / l;
        col.setRGB(C[k * 3], C[k * 3 + 1], C[k * 3 + 2], THREE.SRGBColorSpace);
        rgb[o] = col.r; rgb[o + 1] = col.g; rgb[o + 2] = col.b;
      }
      const skirt = (n, src) => {
        const o = (VN * VN + n) * 3, s = src * 3;
        pos[o] = pos[s]; pos[o + 1] = pos[s + 1] - SKIRT; pos[o + 2] = pos[s + 2];
        nor[o] = nor[s]; nor[o + 1] = nor[s + 1]; nor[o + 2] = nor[s + 2];
        rgb[o] = rgb[s]; rgb[o + 1] = rgb[s + 1]; rgb[o + 2] = rgb[s + 2];
      };
      for (let i = 0; i < VN; i++) { skirt(i, i); skirt(VN + i, CH * VN + i); skirt(2 * VN + i, i * VN); skirt(3 * VN + i, i * VN + CH); }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      geo.setIndex(attr);
      const x0 = cx * CH * CELL - WORLD_HALF, z0 = cz * CH * CELL - WORLD_HALF, size = CH * CELL;
      const centre = new THREE.Vector3(x0 + size / 2, (minY + maxY) / 2, z0 + size / 2);
      geo.boundingSphere = new THREE.Sphere(centre, Math.hypot(size / 2, size / 2, (maxY - minY) / 2 + SKIRT));
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.chunks.push({ mesh, geo, centre, lod: -1 });
    }
    this._buildNestFloors();
    engine.scene.add(this.group);
    this.update(engine.camera.position);
  }

  /** Paint each nest's patchwork onto a texture and drape it over the terrain grid. */
  _buildNestFloors() {
    const world = this.world;
    this.floors = [];
    for (const nest of world.nests) {
      const R = nest.r + 7, px = 512;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = px;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(px, px);
      const zone = nest.zone;
      const seedId = new Int16Array(px * px).fill(-1);
      const seeds = nest.seeds;
      for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
        const x = nest.x - R + ((i + 0.5) / px) * 2 * R, z = nest.z - R + ((j + 0.5) / px) * 2 * R;
        if (!zone.contains(x, z)) continue;
        seedId[j * px + i] = seeds.indexOf(zone.seedAt(x, z));
      }
      for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
        const k = j * px + i, id = seedId[k];
        if (id < 0) continue;
        const c = seeds[id].c;
        // a painted line where two patches meet, so the boundaries read at a glance
        const edge = (i > 0 && seedId[k - 1] !== id) || (j > 0 && seedId[k - px] !== id) || (i < px - 1 && seedId[k + 1] !== id) || (j < px - 1 && seedId[k + px] !== id);
        const m = edge ? 0.8 : 1;
        img.data[k * 4] = c[0] * 255 * m; img.data[k * 4 + 1] = c[1] * 255 * m; img.data[k * 4 + 2] = c[2] * 255 * m; img.data[k * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      // drape: reuse the terrain's own grid vertices so the decal is coplanar with the ground
      const gx0 = Math.floor((nest.x - R + WORLD_HALF) / CELL), gx1 = Math.ceil((nest.x + R + WORLD_HALF) / CELL);
      const gz0 = Math.floor((nest.z - R + WORLD_HALF) / CELL), gz1 = Math.ceil((nest.z + R + WORLD_HALF) / CELL);
      const nx = gx1 - gx0 + 1, nz = gz1 - gz0 + 1;
      const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), nor = new Float32Array(nx * nz * 3);
      for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const wx = (gx0 + x) * CELL - WORLD_HALF, wz = (gz0 + z) * CELL - WORLD_HALF, o = z * nx + x;
        pos[o * 3] = wx; pos[o * 3 + 1] = world.heights[(gz0 + z) * GRID_N + gx0 + x]; pos[o * 3 + 2] = wz;
        uv[o * 2] = (wx - (nest.x - R)) / (2 * R); uv[o * 2 + 1] = 1 - (wz - (nest.z - R)) / (2 * R);
        const n = world.normalAt(wx, wz, [0, 1, 0], CELL);
        nor[o * 3] = n[0]; nor[o * 3 + 1] = n[1]; nor[o * 3 + 2] = n[2];
      }
      const idx = [];
      for (let z = 0; z < nz - 1; z++) for (let x = 0; x < nx - 1; x++) {
        const a = z * nx + x, b = (z + 1) * nx + x, c = a + 1, d = b + 1;
        idx.push(a, b, c, c, b, d);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      const mat = groundMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.floors.push({ nest: nest.id, mesh, canvas });
    }
  }

  update(camPos) {
    const bias = this.engine.q.lodBias;
    const r = this.ranges;
    for (const c of this.chunks) {
      const d = Math.hypot(camPos.x - c.centre.x, camPos.z - c.centre.z) + Math.max(0, camPos.y - c.centre.y - 60) * 0.5;
      const lod = d < 150 * bias ? 0 : d < 330 * bias ? 1 : d < 700 * bias ? 2 : 3;
      if (lod !== c.lod) { c.lod = lod; c.geo.setDrawRange(r[lod].start, r[lod].count); }
    }
  }
}
