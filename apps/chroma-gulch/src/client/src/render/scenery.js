// Everything standing on the valley floor that is not alive: instanced scatter (trees, rocks,
// cacti...) and one-off structures (town, landmarks, nest kit, campfires).
import * as THREE from 'three';
import { buildProp, buildFarProp, buildStructure, PROP_TYPES } from './models/index.js';
import { propMaterial, globalTime } from './materials.js';

// Scatter is drawn per patch of valley, in one of two ways.
//   near: instanced, full detail, one mesh per kind of prop in the patch. It sways and casts shadows.
//   far:  every prop in the patch merged into one coarse mesh (models/lod.js): one draw call.
// One instanced mesh for every pine in the valley can never be culled - its bounds are the
// valley - so all 364k triangles of scatter were drawn in every view, and again into a shadow
// map that only covers the 92 m around the player. Patches let the renderer drop what is behind
// the camera and nearly everything from the shadow pass; the far meshes keep a vista, where
// everything is in view, to a few dozen draw calls.
const PATCH = 160;
const NEAR = 260; // metres from the camera to a patch's edge, times the quality tier's lodBias

const TINTED = { rock: [0.5, 0.48, 0.46, 0.42, 0.9], bush: [0.3, 0.46, 0.2, 0.62, 1], scrub: [0.56, 0.6, 0.4, 0.5, 0.95] }; // [r,g,b, mix toward it, brightness]

function swayMaterial(amount) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = globalTime;
    sh.uniforms.uSway = { value: amount };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uSway;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float swPh = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.27;
          float swW = max(0.0, transformed.y) * uSway;
          transformed.x += (sin(uTime * 1.3 + swPh) * 0.022 + sin(uTime * 3.1 + swPh * 1.7) * 0.008) * swW;
          transformed.z += cos(uTime * 1.1 + swPh * 1.3) * 0.02 * swW;
        #endif`);
  };
  return mat;
}

export class Scenery {
  constructor(world, engine) {
    this.world = world;
    this.group = new THREE.Group();
    this.group.name = 'scenery';
    this.animated = [];
    this.camps = new Map(); // key -> { setLit, x, y, z }
    // One firelight for the whole valley, always in the scene and dark until a camp is lit. The
    // renderer builds a shader per count of lights, so a light that came and went with the fire
    // made it compile every lit material again: 13 programs on the ride out of town, measured.
    this.fireLight = new THREE.PointLight(0xff9a40, 0, 34, 1.6);
    this.fireLit = false;
    this.group.add(this.fireLight);
    const buckets = new Map();
    const singles = [];
    for (const p of world.props) {
      if (PROP_TYPES.includes(p.t)) {
        const patch = `${Math.floor(p.x / PATCH)},${Math.floor(p.z / PATCH)}`, key = `${p.t}:${p.v % 3}:${patch}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = { t: p.t, v: p.v % 3, patch, items: [] }));
        b.items.push(p);
      } else singles.push(p);
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const col = new THREE.Color(), gc = [0, 0, 0];
    const mats = new Map(), built = new Map(), patches = new Map(), v = new THREE.Vector3();
    // how much far mesh each patch needs, so its arrays are allocated once
    for (const b of buckets.values()) {
      const kind = `${b.t}:${b.v}`;
      if (!built.has(kind)) built.set(kind, { ...buildProp(b.t, b.v), far: buildFarProp(b.t, b.v) });
      let patch = patches.get(b.patch);
      if (!patch) patches.set(b.patch, (patch = { near: new THREE.Group(), n: 0, at: 0, pos: null, col: null, far: null, box: new THREE.Box3(), isNear: false }));
      patch.n += built.get(kind).far.pos.length * b.items.length;
    }
    for (const patch of patches.values()) { patch.pos = new Float32Array(patch.n); patch.col = new Float32Array(patch.n); }
    for (const b of buckets.values()) {
      const { geo, sway, far } = built.get(`${b.t}:${b.v}`), patch = patches.get(b.patch);
      const fp = far.pos, fc = far.col, pp = patch.pos, pc = patch.col;
      let mat = propMaterial();
      if (sway > 0) { mat = mats.get(sway); if (!mat) mats.set(sway, (mat = swayMaterial(sway))); }
      const im = new THREE.InstancedMesh(geo, mat, b.items.length);
      im.castShadow = true; im.receiveShadow = false;
      const tint = TINTED[b.t];
      b.items.forEach((p, i) => {
        q.setFromAxisAngle(up, p.r);
        pos.set(p.x, p.y - 0.08, p.z); scl.setScalar(p.s);
        m.compose(pos, q, scl);
        im.setMatrixAt(i, m);
        const jitter = 0.93 + ((i * 7919) % 100) / 700;
        if (tint) {
          world.groundColorAt(p.x, p.z, gc);
          col.setRGB((gc[0] + (tint[0] - gc[0]) * tint[3]) * tint[4] * jitter, (gc[1] + (tint[1] - gc[1]) * tint[3]) * tint[4] * jitter, (gc[2] + (tint[2] - gc[2]) * tint[3]) * tint[4] * jitter, THREE.SRGBColorSpace);
        } else col.setRGB(jitter, jitter, jitter);
        im.setColorAt(i, col);
        // the same prop, in place and tinted, for the patch's far mesh
        let at = patch.at;
        for (let k = 0; k < fp.length; k += 3, at += 3) {
          v.set(fp[k], fp[k + 1], fp[k + 2]).applyMatrix4(m);
          pp[at] = v.x; pp[at + 1] = v.y; pp[at + 2] = v.z;
          pc[at] = fc[k] * col.r; pc[at + 1] = fc[k + 1] * col.g; pc[at + 2] = fc[k + 2] * col.b;
        }
        patch.at = at;
      });
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      patch.near.add(im);
    }
    this.patches = [...patches.values()];
    for (const patch of this.patches) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(patch.pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(patch.col, 3));
      g.computeBoundingBox(); g.computeBoundingSphere();
      patch.box.copy(g.boundingBox);
      patch.far = new THREE.Mesh(g, propMaterial());
      patch.far.castShadow = false; patch.far.receiveShadow = false; // nothing this far off is inside the shadow map
      patch.near.visible = false;
      patch.pos = patch.col = null;
      this.group.add(patch.near, patch.far);
    }
    this.cam = engine.camera;
    this.nearR = NEAR * engine.q.lodBias;
    for (const p of singles) {
      const s = buildStructure(p, world);
      if (!s) continue;
      const o = s.object;
      o.position.set(p.x, p.y, p.z);
      o.rotation.y = p.r || 0;
      if (p.s && p.s !== 1) o.scale.setScalar(p.s);
      o.updateMatrixWorld(true);
      this.group.add(o);
      if (s.update) this.animated.push(s.update);
      if (p.t === 'camp' && o.userData.setLit) this.camps.set(`${Math.round(p.x)},${Math.round(p.z)}`, { setLit: o.userData.setLit, x: p.x, y: p.y, z: p.z });
    }
    // the town has its own campfire, where the posse first gathers
    const tc = world.townCamp;
    const town = buildStructure({ t: 'camp', x: tc.x, z: tc.z }, world), ty = world.heightAt(tc.x, tc.z);
    town.object.position.set(tc.x, ty, tc.z);
    this.group.add(town.object);
    this.animated.push(town.update);
    this.camps.set(`${Math.round(tc.x)},${Math.round(tc.z)}`, { setLit: town.object.userData.setLit, x: tc.x, y: ty, z: tc.z });
    engine.scene.add(this.group);
  }
  /** Light the campfire nearest (x, z) and put the rest out. Pass null to douse them all. */
  lightCamp(x, z) {
    let best = null, bd = 30 * 30;
    for (const key of this.camps.keys()) {
      const [cx, cz] = key.split(',').map(Number);
      const d = x === null ? 1e9 : (cx - x) * (cx - x) + (cz - z) * (cz - z);
      if (d < bd) { bd = d; best = key; }
    }
    for (const [key, camp] of this.camps) camp.setLit(key === best);
    this.fireLit = best !== null;
    if (this.fireLit) { const c = this.camps.get(best); this.fireLight.position.set(c.x, c.y + 1.3, c.z); }
  }
  update(dt, t) {
    for (const fn of this.animated) fn(dt, t);
    this.fireLight.intensity = this.fireLit ? 46 + Math.sin(t * 11) * 6 + Math.sin(t * 27) * 4 : 0;
    // full detail near the camera, the merged stand-in beyond; a margin stops a patch flickering at the line
    const c = this.cam.position;
    for (const p of this.patches) {
      const near = p.box.distanceToPoint(c) < (p.isNear ? this.nearR * 1.1 : this.nearR);
      if (near !== p.isNear) { p.isNear = near; p.near.visible = near; p.far.visible = !near; }
    }
  }
}
