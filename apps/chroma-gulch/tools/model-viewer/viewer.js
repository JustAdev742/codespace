// Chroma Gulch model viewer: renders contact sheets of procedural models under game-like light.
//
// Build:  node tools/model-viewer/build.mjs        (bundles into dist/viewer)
// Serve:  node tools/model-viewer/serve.mjs        (static server on :8097)
// Shoot:  node tools/model-viewer/shoot.cjs [sheet...]   (Playwright screenshots + smoke test)
//
// The page exposes:
//   window.renderSheet(sheet) -> Promise<stats>   sheet = { cols, cw, ch, time, ground, cells: [cell] }
//     cell = { m: spec | [spec, ...], s: state preset | object, play: [name, opts], at: s after play,
//              t: warm-up seconds, cam: '34'|'front'|'side'|'back'|'top'|'game'|'fight'|{ yaw, pitch, dist, h, fov },
//              move: bool (drive the root forward at s.speed), spacing, label, paint: [hex, cover] }
//   window.runSmoke() -> Promise<report>            constructs and animates everything (see smoke.js)
// Without a sheet the page shows `?m=<spec>&s=<state>&cam=<cam>` interactively (drag to orbit).
import '@fontsource/rye/400.css';
import '@fontsource/zilla-slab/400.css';
import * as THREE from 'three';
import { groundLight, globalTime } from '../../src/client/src/render/materials.js';
import { TIMES } from '../../src/client/src/render/sky.js';
import { makeModel, chamState, birdState, BS } from './catalog.js';
import { COVER } from '../../src/shared/nests.js';
import { runSmoke } from './smoke.js';
import { renderWorld } from './world.js';

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setPixelRatio(1);
renderer.info.autoReset = false;
const labels = document.getElementById('labels');
const status = document.getElementById('status');

function lighting(scene, timeName, radius) {
  const T = TIMES[timeName] || TIMES.morning;
  scene.background = T.horizon.clone().lerp(T.zenith, 0.25);
  const sun = new THREE.DirectionalLight(T.sunC, T.sunI);
  sun.position.copy(T.sun).multiplyScalar(80);
  sun.castShadow = true;
  const R = Math.max(4, radius * 1.4);
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 220 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05 * Math.max(1, R / 6);
  const hemi = new THREE.HemisphereLight(T.skyC, T.gndC, T.hemiI);
  scene.add(sun, sun.target, hemi);
  scene.fog = new THREE.FogExp2(T.fog, T.fogD);
  const k = Math.max(0, T.sun.y) * T.sunI;
  groundLight.value.setRGB((T.sunC.r * k + T.skyC.r * T.hemiI) / Math.PI, (T.sunC.g * k + T.skyC.g * T.hemiI) / Math.PI, (T.sunC.b * k + T.skyC.b * T.hemiI) / Math.PI);
  return sun;
}

function ground(scene, color, size) {
  const g = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ color }));
  g.rotation.x = -Math.PI / 2; g.receiveShadow = true;
  scene.add(g);
  const grid = new THREE.GridHelper(size, size, 0x000000, 0x000000);
  grid.material.transparent = true; grid.material.opacity = 0.06; grid.position.y = 0.003;
  scene.add(grid);
}

const isVehicle = (spec) => /^(buggy|horse|plane)/.test(spec);
function defaultState(spec, s) {
  if (spec.startsWith('cham')) return chamState(s);
  if (spec.startsWith('bird')) return birdState(s);
  if (spec.startsWith('buggy')) return Object.assign({ steer: 0, comp: [0.13, 0.13, 0.13, 0.13], spin: 0, speed: 0, engine: false }, typeof s === 'object' ? s : {});
  if (spec.startsWith('horse')) return Object.assign({ speed: 0 }, typeof s === 'object' ? s : {});
  if (spec.startsWith('plane')) { // the sim rests the plane 0.1 rad nose-up on the ground below 6 m/s
    const st = Object.assign({ throttle: 0, speed: 0, air: false, roll: 0 }, typeof s === 'object' ? s : {});
    if (st.pitch === undefined) st.pitch = st.air ? 0 : st.speed < 6 ? 0.1 : 0;
    return st;
  }
  return {};
}

function boundsOf(obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  obj.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    if (o.isSkinnedMesh) { const sp = o.boundingSphere || o.geometry.boundingSphere; if (sp) { const c = sp.center.clone().applyMatrix4(o.matrixWorld); box.expandByPoint(c.clone().addScalar(sp.radius * 0.7)); box.expandByPoint(c.clone().addScalar(-sp.radius * 0.7)); } return; }
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
  });
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
  return box;
}

/** Triangles a model draws (instanced meshes count once, like a single instance). */
export function triangles(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (!(o.isMesh || o.isLine || o.isPoints) || !o.geometry) return;
    const g = o.geometry;
    if (o.isMesh) n += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  });
  return Math.round(n);
}
export function drawables(obj, onlyVisible = true) {
  let n = 0;
  obj.traverse((o) => { if ((o.isMesh || o.isLine || o.isSprite) && (!onlyVisible || o.visible)) n += Array.isArray(o.material) ? o.material.length : 1; });
  return n;
}

const DT = 1 / 60;
function simulate(models, cell, seconds, clock) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    clock.t += DT;
    globalTime.value = clock.t;
    for (const m of models) {
      const s = m.state;
      if (cell.move && s.speed && m.root.parent && m.root.parent.isScene) {
        const yaw = m.root.rotation.y;
        m.root.position.x += Math.sin(yaw) * s.speed * DT; m.root.position.z += Math.cos(yaw) * s.speed * DT;
      }
      if (m.kind === 'vehicle' && m.spec.startsWith('buggy')) s.spin = (s.spin || 0) + (s.speed || 0) / 0.44 * DT;
      if (cell.rates && m.spec.startsWith('plane')) { // [pitch, yaw, roll] rad/s: what the sim's attitude does when the pilot steers
        s.pitch += cell.rates[0] * DT; s.roll += cell.rates[2] * DT;
        m.root.rotation.set(-s.pitch, m.root.rotation.y + cell.rates[1] * DT, -s.roll, 'YXZ');
      }
      m.root.updateMatrixWorld(true);
      m.tick(DT, clock.t, s);
    }
  }
}

function camFor(cell, box, focus) {
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) * 0.5;
  const c = typeof cell.cam === 'object' ? cell.cam : { preset: cell.cam || '34' };
  const P = {
    '34': { yaw: 0.7, pitch: 0.28 }, front: { yaw: 0, pitch: 0.12 }, side: { yaw: Math.PI / 2, pitch: 0.1 }, back: { yaw: Math.PI, pitch: 0.2 },
    top: { yaw: 0, pitch: 1.5 }, backleft: { yaw: 2.4, pitch: 0.3 }, low: { yaw: 0.5, pitch: 0.05 },
  }[c.preset] || {};
  const yaw = c.yaw ?? P.yaw ?? 0.7, pitch = c.pitch ?? P.pitch ?? 0.28;
  let fov = c.fov || 32;
  let dist = c.dist, target = new THREE.Vector3();
  box.getCenter(target);
  if (c.h !== undefined) target.y = focus.y + c.h;
  if (c.preset === 'game') { // the stealth camera: 6.2 m behind and above, looking at 1.45 m
    fov = 58; dist = 6.2; target.set(focus.x, focus.y + 1.45, focus.z);
    return place(target, c.yaw ?? Math.PI + 0.35, 0.32, dist, fov);
  }
  if (c.preset === 'fight') { // the top-down showdown camera: 25 m up, 13.5 m back
    const cam = new THREE.PerspectiveCamera(46, 1, 0.3, 500);
    cam.position.set(focus.x, focus.y + 25, focus.z + 13.5); cam.lookAt(focus.x, focus.y, focus.z);
    return cam;
  }
  if (c.target) target.set(...c.target); // look at an explicit point (street views)
  if (!dist) dist = (radius / Math.sin((fov * Math.PI) / 360)) * (c.zoom || 1.08);
  return place(target, yaw, pitch, dist, fov);
}
function place(target, yaw, pitch, dist, fov) {
  const cam = new THREE.PerspectiveCamera(fov, 1, 0.05, 2000);
  cam.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * Math.cos(pitch) * dist);
  cam.lookAt(target);
  return cam;
}

function buildCell(cell, sheet) {
  const scene = new THREE.Scene();
  const specs = Array.isArray(cell.m) ? cell.m : [cell.m];
  const models = [];
  const spacing = cell.spacing || 1.8;
  specs.forEach((spec, i) => {
    const t0 = performance.now();
    const m = makeModel(spec);
    m.ms = performance.now() - t0;
    m.state = defaultState(spec, Array.isArray(cell.s) ? cell.s[i] : cell.s);
    m.root.position.x = (i - (specs.length - 1) / 2) * spacing;
    if (cell.lift) m.root.position.y = cell.lift;
    if (m.kind === 'egg') m.root.position.y = m.api.radius; // loose eggs rest at ground + radius (entities.js)
    if (cell.yaw !== undefined) m.root.rotation.y = Array.isArray(cell.yaw) ? cell.yaw[i] : cell.yaw;
    if (spec.startsWith('plane')) { // entities.js: position = physics origin (GEAR above the wheels), attitude from the sim
      if (!cell.lift) m.root.position.y = 0.95 + (m.state.air ? cell.alt ?? 2.5 : 0);
      m.root.rotation.set(-m.state.pitch, m.root.rotation.y, -m.state.roll, 'YXZ');
    }
    if (cell.paint && m.api.setPaint) m.api.setPaint(cell.paint[0], cell.paint[1] ?? 1, !!cell.paint[2]);
    if (cell.ghost && m.api.setGhost) m.api.setGhost(cell.ghost);
    if (cell.outfit && m.api.setOutfit) m.api.setOutfit(cell.outfit);
    scene.add(m.root);
    models.push(m);
    // what entities.js parents to a chameleon: eggs in the carry anchors, a log under a seated one
    if (m.kind === 'cham' && m.state.carry) {
      const c = m.state.carry, an = m.api.anchors;
      const add = (eggSpec, anchor) => { const e = makeModel(eggSpec); anchor.add(e.root); };
      if (c === 3) add('egg:1:4', an.carry); else { add('egg:0:0', an.carry); if (c >= 2) add('egg:0:2', an.carry2); }
    }
    if (m.kind === 'bird' && (m.state.carrying || m.state.state === BS.CARRY)) { const e = makeModel('egg:0:1'); m.api.anchors.carry.add(e.root); }
    if (m.kind === 'cham' && m.state.seated) { const lg = makeModel('helper:log'); lg.root.position.copy(m.root.position); scene.add(lg.root); }
    // what entities.js puts on a vehicle: eggs in the crate / cargo, riders on the seat anchors
    if (m.kind === 'vehicle') {
      const api = m.api;
      if (cell.crate && api.crate) {
        for (let i = 0; i < cell.crate; i++) {
          const e = makeModel(i === 5 ? 'egg:0:1' : i === 9 ? 'egg:0:2' : 'egg:0:0' + (cell.crackedAt === i ? ':cracked' : ''));
          const layer = Math.floor(i / 8), col = i % 4, row = Math.floor((i % 8) / 4);
          e.root.position.set((col - 1.5) * 0.29 + Math.sin(i * 7.1) * 0.02, 0.3 + layer * 0.2, (row - 0.5) * 0.36 + Math.cos(i * 3.3) * 0.02);
          e.root.rotation.set(0, (i * 2.4) % 6.28, Math.sin(i * 1.9) * 0.18);
          api.crate.add(e.root);
        }
      }
      if (cell.cargo && api.cargo) api.cargo.add(makeModel('egg:1:4').root);
      if (cell.riders) {
        const seats = api.seats || (api.seat ? [api.seat] : []);
        cell.riders.forEach((rs, si) => {
          if (!rs || !seats[si]) return;
          const r = makeModel(rs);
          const mount = spec.startsWith('buggy') ? (si === 0 ? 1 : 2) : spec.startsWith('horse') ? 3 : si === 0 ? 4 : 5;
          r.state = chamState({ mount, steer: m.state.steer || 0 });
          if (spec.startsWith('buggy') && si >= 2) r.root.rotation.y = Math.PI;
          seats[si].add(r.root);
          r.ms = 0;
          if (mount === 5 && !cell.cargo) r.api.anchors.carry.add(makeModel('egg:1:4').root);
          models.push(r);
        });
      }
    }
  });
  // extras: other models placed around the subject (eggs on their spots, a sitter on the hoard,
  // seated posse round the camp...). They animate but do not steer the camera framing.
  const extras = [];
  if (cell.extras) for (const ex of cell.extras) {
    const m = makeModel(ex.m);
    m.state = defaultState(ex.m, ex.s);
    m.root.position.set(...(ex.p || [0, 0, 0])); m.root.rotation.y = ex.r || 0;
    scene.add(m.root);
    extras.push(m);
    if (m.kind === 'cham' && m.state.seated && ex.log) { const lg = makeModel('helper:log'); lg.root.position.copy(m.root.position); lg.root.rotation.y = m.root.rotation.y; scene.add(lg.root); }
  }
  // the collision footprint a cover piece must fill (red) and its sight-blocking height
  if (cell.footprint) for (const m of models) if (m.kind === 'struct' && m.p.t === 'cover') {
    const d = COVER[m.p.v]; if (!d) continue;
    const pts = [];
    if (d.k === 0) for (let i = 0; i <= 48; i++) { const a = (i / 48) * Math.PI * 2; pts.push(new THREE.Vector3(Math.sin(a) * d.r, 0.03, Math.cos(a) * d.r)); }
    else for (const [x, z] of [[1, 1], [-1, 1], [-1, -1], [1, -1], [1, 1]]) pts.push(new THREE.Vector3(x * d.hx, 0.03, z * d.hz));
    const loop = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xff2020 }));
    const top = loop.clone(); top.position.y = d.h; top.material = new THREE.LineBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.35 });
    m.root.add(loop, top);
  }
  const clock = { t: cell.t0 || 0 };
  simulate(models.concat(extras), cell, cell.t ?? 1.2, clock);
  if (cell.play) {
    const [name, opts] = Array.isArray(cell.play) ? cell.play : [cell.play];
    for (const m of models) if (m.api.play) m.api.play(name, opts || {});
    simulate(models.concat(extras), cell, cell.at ?? 0.3, clock);
  }
  for (const m of models) m.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const m of models) box.union(boundsOf(m.root));
  const focus = new THREE.Vector3(); box.getCenter(focus); focus.y = 0;
  if (models.length === 1) focus.set(models[0].root.position.x, 0, models[0].root.position.z);
  const radius = box.getSize(new THREE.Vector3()).length() * 0.5;
  const sun = lighting(scene, cell.time || sheet.time || 'morning', cell.shadowR || radius + 2);
  sun.target.position.copy(focus); sun.position.add(focus);
  ground(scene, cell.ground ?? sheet.ground ?? 0xc9a66e, cell.groundSize || Math.max(40, radius * 8));
  const cam = camFor(cell, box, focus);
  return { scene, cam, models };
}

async function renderSheet(sheet) {
  const cols = sheet.cols || 4, cw = sheet.cw || 360, ch = sheet.ch || 360;
  const rows = Math.ceil(sheet.cells.length / cols);
  const W = cols * cw, H = rows * ch;
  renderer.setSize(W, H, false);
  canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  labels.innerHTML = '';
  renderer.setScissorTest(true);
  const stats = [];
  for (let i = 0; i < sheet.cells.length; i++) {
    const cell = sheet.cells[i];
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    let built;
    try { built = buildCell(cell, sheet); } catch (err) {
      stats.push({ i, error: String(err && err.stack || err) });
      const d = document.createElement('div'); d.textContent = `ERROR ${cell.m}: ${err.message}`; d.style.left = `${x + 4}px`; d.style.top = `${y + 4}px`; d.style.color = '#ff8a7a'; labels.appendChild(d);
      continue;
    }
    built.cam.aspect = cw / ch; built.cam.updateProjectionMatrix();
    renderer.setViewport(x, H - y - ch, cw, ch);
    renderer.setScissor(x, H - y - ch, cw, ch);
    renderer.info.reset();
    renderer.render(built.scene, built.cam);
    const info = renderer.info.render;
    stats.push({ i, m: cell.m, calls: info.calls, tris: built.models.map((m) => triangles(m.root)), draws: built.models.map((m) => drawables(m.root)), ms: built.models.map((m) => +m.ms.toFixed(2)) });
    if (cell.label !== false) {
      const d = document.createElement('div');
      d.textContent = cell.label || `${Array.isArray(cell.m) ? cell.m.join(' ') : cell.m} ${typeof cell.s === 'string' ? cell.s : ''} ${cell.play ? (Array.isArray(cell.play) ? cell.play.join(' ').replace('[object Object]', JSON.stringify(cell.play[1])) : cell.play) : ''}`;
      d.style.left = `${x + 4}px`; d.style.top = `${y + 4}px`;
      labels.appendChild(d);
    }
    // free GPU memory of this cell's scene (geometry is cached by the factories; keep it)
    built.scene.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose(); });
  }
  renderer.setScissorTest(false);
  status.textContent = `${sheet.cells.length} cells`;
  return stats;
}

// --- interactive single-model mode -------------------------------------------------
function interactive() {
  const q = new URLSearchParams(location.search);
  const cell = { m: q.get('m') || 'cham:tongue', s: q.get('s') || 'idle', cam: q.get('cam') || '34', move: q.has('move') };
  if (q.get('play')) cell.play = [q.get('play'), q.get('k') ? { k: q.get('k') } : {}];
  const built = buildCell(cell, { time: q.get('time') || 'morning' });
  const { scene, cam, models } = built;
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); canvas.style.width = '100%'; canvas.style.height = '100%'; cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); };
  resize(); addEventListener('resize', resize);
  const target = new THREE.Vector3(); boundsOf(models[0].root).getCenter(target);
  let yaw = 0.7, pitch = 0.25, dist = cam.position.distanceTo(target), drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; });
  addEventListener('pointerup', () => { drag = null; });
  addEventListener('pointermove', (e) => { if (!drag) return; yaw -= (e.clientX - drag[0]) * 0.01; pitch = Math.max(-0.2, Math.min(1.5, pitch + (e.clientY - drag[1]) * 0.01)); drag = [e.clientX, e.clientY]; });
  addEventListener('wheel', (e) => { dist *= e.deltaY > 0 ? 1.1 : 0.9; });
  const clock = { t: 0 };
  let last = performance.now();
  const loop = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
    clock.t += dt; globalTime.value = clock.t;
    for (const m of models) { m.root.updateMatrixWorld(true); m.tick(dt, clock.t, m.state); }
    cam.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    cam.lookAt(target);
    renderer.setViewport(0, 0, innerWidth, innerHeight);
    renderer.render(scene, cam);
    requestAnimationFrame(loop);
  };
  loop();
}

window.renderSheet = renderSheet;
window.renderWorld = (sheet) => renderWorld(sheet, renderer, canvas, labels);
window.makeModel = makeModel; // for ad-hoc probes from Playwright
window.runSmoke = runSmoke;
window.__viewerReady = true;
status.textContent = 'ready';
if (!new URLSearchParams(location.search).has('sheet') && new URLSearchParams(location.search).has('m')) interactive();
