// Everything standing on the valley floor that is not alive: instanced scatter (trees, rocks,
// cacti...) and one-off structures (town, landmarks, nest kit, campfires).
import * as THREE from 'three';
import { buildProp, buildStructure, PROP_TYPES } from './models/index.js';
import { propMaterial, globalTime } from './materials.js';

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
    this.camps = new Map(); // key -> setLit
    const buckets = new Map();
    const singles = [];
    for (const p of world.props) {
      if (PROP_TYPES.includes(p.t)) {
        const key = `${p.t}:${p.v % 3}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = { t: p.t, v: p.v % 3, items: [] }));
        b.items.push(p);
      } else singles.push(p);
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const col = new THREE.Color(), gc = [0, 0, 0];
    const mats = new Map();
    for (const b of buckets.values()) {
      const { geo, sway } = buildProp(b.t, b.v);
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
      });
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      this.group.add(im);
    }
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
      if (p.t === 'camp' && o.userData.setLit) this.camps.set(`${Math.round(p.x)},${Math.round(p.z)}`, o.userData.setLit);
    }
    // the town has its own campfire, where the posse first gathers
    const tc = world.townCamp;
    const town = buildStructure({ t: 'camp', x: tc.x, z: tc.z }, world);
    town.object.position.set(tc.x, world.heightAt(tc.x, tc.z), tc.z);
    this.group.add(town.object);
    this.animated.push(town.update);
    this.camps.set(`${Math.round(tc.x)},${Math.round(tc.z)}`, town.object.userData.setLit);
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
    for (const [key, setLit] of this.camps) setLit(key === best);
  }
  update(dt, t) { for (const fn of this.animated) fn(dt, t); }
}
