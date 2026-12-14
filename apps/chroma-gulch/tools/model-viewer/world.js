// World integration views: the real World (src/shared/world.js), the real Terrain and Scenery
// (src/client/src/render), and live models placed where the sim puts them (vehicles from the
// physics makers, birds on their posts and patrol paths at ground height, eggs on their spots,
// the posse seated round the lit town campfire). Checks that the art reads in context: scale
// against the terrain, colours against the ground, the instanced props' tint path.
//   window.renderWorld({ cols, cw, ch, views: [{ label, at, eye: [dx, dy, dz], look: [dx, dy, dz], fov, time, t }] })
//   `at`: town | camp | buggy | horses | plane | nest:<id> | roost | landmark:<id> | <prop type>; eye/look are offsets
//   from that point's ground, or orbit: [yaw from the anchor's heading, distance, height].
import * as THREE from 'three';
import { World } from '../../src/shared/world.js';
import { Terrain } from '../../src/client/src/render/terrain.js';
import { Scenery } from '../../src/client/src/render/scenery.js';
import { globalTime, groundLight } from '../../src/client/src/render/materials.js';
import { TIMES } from '../../src/client/src/render/sky.js';
import { makeBuggy } from '../../src/shared/physics/buggy.js';
import { makeHorse } from '../../src/shared/physics/horse.js';
import { makePlane } from '../../src/shared/physics/plane.js';
import { createChameleon, createBird, createBuggy, createHorse, createPlane, createEgg } from '../../src/client/src/render/models/index.js';
import { chamState, birdState } from './catalog.js';

const GANG_INDEX = { magpie: 1, vulture: 2, heron: 3, rooster: 4 };
let W = null;
function build() {
  if (W) return W;
  const t0 = performance.now();
  const world = new World();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 1500);
  camera.position.set(world.town.x, 40, world.town.z);
  const engine = { scene, camera, q: { lodBias: 0 } };
  const terrain = new Terrain(world, engine);
  const scenery = new Scenery(world, engine);
  const actors = [];
  const add = (api, x, y, z, yaw, state, kind) => {
    api.root.position.set(x, y, z);
    if (typeof yaw === 'number') api.root.rotation.y = yaw; else if (yaw) api.root.quaternion.copy(yaw);
    scene.add(api.root);
    actors.push({ api, state, kind });
    return api;
  };
  const gy = (x, z) => world.heightAt(x, z);
  // the posse round the town campfire (seats at radius 3.4, every 45 degrees), the fire lit
  const tc = world.townCamp;
  ['tongue', 'tail', 'eyes', 'scales'].forEach((r, i) => {
    const a = (i * 2 + 1) * (Math.PI / 4);
    const x = tc.x + Math.sin(a) * 3.4, z = tc.z + Math.cos(a) * 3.4;
    add(createChameleon(r), x, gy(tc.x, tc.z), z, a + Math.PI, chamState({ seated: true, talking: i === 1 }), 'cham');
  });
  scenery.lightCamp(tc.x, tc.z);
  // vehicles exactly where the sim spawns them
  const q = (arr) => new THREE.Quaternion(arr[0], arr[1], arr[2], arr[3]);
  const bs = makeBuggy(world.buggyStart.x, world.buggyStart.z, world.buggyStart.yaw, world);
  const buggy = add(createBuggy(), bs.p[0], bs.p[1], bs.p[2], q(bs.q), { steer: 0, comp: [0.13, 0.13, 0.13, 0.13], spin: 0, speed: 0, engine: false }, 'veh');
  for (let i = 0; i < 14; i++) {
    const e = createEgg(0, [0, 1, 2, 3][i % 4]);
    const layer = Math.floor(i / 8), col = i % 4, row = Math.floor((i % 8) / 4);
    e.root.position.set((col - 1.5) * 0.29, 0.3 + layer * 0.2, (row - 0.5) * 0.36);
    buggy.crate.add(e.root);
  }
  world.horseStarts.forEach((h) => { const s = makeHorse(h.x, h.z, Math.PI, world); add(createHorse(), s.p[0], s.p[1], s.p[2], q(s.q), { speed: 0 }, 'veh'); });
  const ps = makePlane(world.planeStart.x, world.planeStart.z, world.planeStart.yaw, world);
  const plane = add(createPlane(), ps.p[0], ps.p[1], ps.p[2], new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, world.planeStart.yaw, 0, 'YXZ')), { throttle: 0, speed: 0, air: false, pitch: 0.1, roll: 0 }, 'veh');
  // each nest: birds on their posts and along their patrols, eggs on their spots
  const at = (x, z, yaw = 0, y = gy(x, z)) => ({ p: [x, y, z], yaw });
  const anchors = {
    town: at(world.town.x, world.town.z), camp: at(tc.x, tc.z), buggy: at(bs.p[0], bs.p[2], world.buggyStart.yaw),
    plane: at(ps.p[0], ps.p[2], world.planeStart.yaw), horses: at(world.horseStarts[0].x, world.horseStarts[0].z),
  };
  for (const p of world.props) {
    const key = p.t === 'landmark' ? `landmark:${p.v}` : p.t;
    if (!anchors[key]) anchors[key] = at(p.x, p.z, p.r || 0, p.y);
  }
  for (const n of world.nests) {
    const final = n.final || n.gang === 'rooster';
    anchors[`nest:${n.id}`] = at(n.hoard.x, n.hoard.z, n.entry, n.hoard.y);
    n.posts.forEach((p, i) => {
      const kind = final && i === 0 ? 'boss' : p.kind || 'sentry';
      add(createBird(kind, n.gang), p.x, gy(p.x, p.z), p.z, p.yaw || 0, birdState(i % 3 === 2 ? 'suspicious' : 'idle'), 'bird');
    });
    n.patrols.forEach((path, i) => {
      const a = path[0], b = path[1] || a;
      add(createBird(i % 2 ? 'pecker' : 'patrol', n.gang), a.x, gy(a.x, a.z), a.z, Math.atan2(b.x - a.x, b.z - a.z), birdState('patrol'), 'bird');
    });
    n.eggSpots.forEach((sp, i) => {
      const e = createEgg(final ? 1 : 0, GANG_INDEX[n.gang] || 0);
      e.root.position.set(sp.x, sp.y, sp.z); e.root.rotation.set(0, i * 2.4, 0.25 * Math.sin(i));
      scene.add(e.root);
    });
  }
  anchors.roost = anchors['nest:roost'] || anchors.town;
  W = { world, scene, camera, engine, terrain, scenery, actors, anchors, clock: { t: 0 }, ms: performance.now() - t0, plane };
  return W;
}

function tick(seconds) {
  const dt = 1 / 60;
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    W.clock.t += dt; globalTime.value = W.clock.t;
    for (const a of W.actors) { a.api.root.updateMatrixWorld(true); a.state.t = W.clock.t; a.api.update(dt, a.state); }
    W.scenery.update(dt, W.clock.t);
  }
}

let lights = null;
function light(timeName, target) {
  const T = TIMES[timeName] || TIMES.morning, scene = W.scene;
  if (lights) for (const l of lights) scene.remove(l);
  scene.background = T.horizon.clone().lerp(T.zenith, 0.25);
  const sun = new THREE.DirectionalLight(T.sunC, T.sunI);
  sun.position.copy(T.sun).multiplyScalar(120).add(target);
  sun.target.position.copy(target);
  sun.castShadow = true;
  const R = 70;
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 400 });
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.6;
  const hemi = new THREE.HemisphereLight(T.skyC, T.gndC, T.hemiI);
  scene.add(sun, sun.target, hemi);
  scene.fog = new THREE.FogExp2(T.fog, T.fogD);
  const k = Math.max(0, T.sun.y) * T.sunI;
  groundLight.value.setRGB((T.sunC.r * k + T.skyC.r * T.hemiI) / Math.PI, (T.sunC.g * k + T.skyC.g * T.hemiI) / Math.PI, (T.sunC.b * k + T.skyC.b * T.hemiI) / Math.PI);
  lights = [sun, sun.target, hemi];
}

export async function renderWorld(sheet, renderer, canvas, labels) {
  build();
  const cols = sheet.cols || 3, cw = sheet.cw || 640, ch = sheet.ch || 400;
  const rows = Math.ceil(sheet.views.length / cols), Wd = cols * cw, H = rows * ch;
  renderer.setSize(Wd, H, false);
  canvas.style.width = `${Wd}px`; canvas.style.height = `${H}px`;
  labels.innerHTML = '';
  renderer.setScissorTest(true);
  tick(sheet.warm ?? 2);
  const stats = [];
  sheet.views.forEach((v, i) => {
    const A = W.anchors[v.at] || W.anchors.town, o = A.p;
    // orbit: [yaw offset from the anchor's own heading (a nest's entry, a vehicle's yaw), distance, height]
    const e = v.orbit ? [Math.sin(A.yaw + v.orbit[0]) * v.orbit[1], v.orbit[2], Math.cos(A.yaw + v.orbit[0]) * v.orbit[1]] : v.eye;
    const lk = v.look || [0, 1, 0];
    const eye = new THREE.Vector3(o[0] + e[0], o[1] + e[1], o[2] + e[2]);
    const look = new THREE.Vector3(o[0] + lk[0], o[1] + lk[1], o[2] + lk[2]);
    const cam = W.camera;
    cam.fov = v.fov || 58; cam.aspect = cw / ch; cam.position.copy(eye); cam.lookAt(look); cam.updateProjectionMatrix();
    if (v.t) tick(v.t);
    W.terrain.update(cam.position);
    light(v.time || sheet.time || 'morning', look);
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    renderer.setViewport(x, H - y - ch, cw, ch); renderer.setScissor(x, H - y - ch, cw, ch);
    renderer.info.reset();
    renderer.render(W.scene, cam);
    stats.push({ i, label: v.label, calls: renderer.info.render.calls, tris: renderer.info.render.triangles });
    const d = document.createElement('div'); d.textContent = v.label; d.style.left = `${x + 4}px`; d.style.top = `${y + 4}px`; labels.appendChild(d);
  });
  renderer.setScissorTest(false);
  return { buildMs: +W.ms.toFixed(0), actors: W.actors.length, stats };
}
