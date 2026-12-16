/**
 * Character lab (dev tool, /lab/character.html): renders characters and their locomotion
 * deterministically for visual review and screenshots.
 *
 * Query parameters:
 *   src=meshy|procedural       shipped Meshy models (default) or the procedural fallback bodies
 *   model=protag-m             Meshy model id (catalog.ts); preset=0..5 for procedural bodies
 *   mode=single|lineup|strip   one character / every model side by side / gait cycle strip
 *   speed=1.4  t=2.5  turn=0  crouch=0  heading=0   locomotion to simulate before the shot
 *   cam=threequarter|front|side|back|face|feet|top|hand  quality=hero|standard|low (procedural)
 *   cam=hand: hand=R|L  view=iso|back|palm|thumb|little|tip  dist=0.42   a close look at one hand,
 *             or from the character's side: view=right|left|front|rear|above (rear is over the shoulder)
 *   curl=0.8                   close both hands by that much (0 flat, 1 fist) whatever the pose asks
 *   frames=6 (strip copies)  live (keep animating in real time instead of a still)  bind (no pose)
 *   weapon=viper_9mm           hold a weapon: raise=1 weight=1 aimYaw=0 aimPitch=0 kick=0
 *   punch=0.35                 a punch at that phase (0..1)
 *   down=0.72 supine=1         the fall at that time (s), on the back (1) or the face (0)
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULT_APPEARANCE, type CharacterAppearance } from '../../core/contracts';
import { debugApi, registerDebug } from '../../core/debug';
import { weaponDef } from '../../../shared/content/weapons';
import { WeaponModels } from '../combat/weaponModels';
import { Animator } from './animator';
import { CHARACTER_ASSETS } from './catalog';
import type { DownInput } from './down';
import { CharacterFactory, type CharacterQuality } from './factory';
import type { HoldInput } from './hold';
import { CharacterLibrary } from './library';
import { BindData, makeJointArray, Pose, solveJoints } from './pose';
import { BONE_INDEX, type Rig } from './rig';

export const PRESETS: CharacterAppearance[] = [
  DEFAULT_APPEARANCE,
  { bodyType: 'feminine', height: 0.6, build: 0.4, skinTone: 0.22, hairStyle: 3, hairColor: 0.32, facialHair: 0, outfit: { top: 4, topColor: '#9e2b3a', legs: 2, legsColor: '#28303d', shoes: 1, shoesColor: '#3a2a22', hat: 0, glasses: 0 } },
  { bodyType: 'masculine', height: 0.45, build: 0.85, skinTone: 0.72, hairStyle: 6, hairColor: 0.05, facialHair: 3, outfit: { top: 3, topColor: '#4b5a3a', legs: 1, legsColor: '#3c3f44', shoes: 1, shoesColor: '#2a2420', hat: 0, glasses: 0 } },
  { bodyType: 'feminine', height: 0.35, build: 0.3, skinTone: 0.88, hairStyle: 5, hairColor: 0.02, facialHair: 0, outfit: { top: 1, topColor: '#e6d9b8', legs: 3, legsColor: '#5b6f8f', shoes: 0, shoesColor: '#f1efe9', hat: 0, glasses: 0 } },
  { bodyType: 'masculine', height: 0.85, build: 0.35, skinTone: 0.08, hairStyle: 2, hairColor: 0.72, facialHair: 1, outfit: { top: 2, topColor: '#1d3b5c', legs: 0, legsColor: '#c9b48a', shoes: 0, shoesColor: '#d8d4cc', hat: 0, glasses: 0 } },
  { bodyType: 'masculine', height: 0.55, build: 0.65, skinTone: 0.4, hairStyle: 1, hairColor: 0.92, facialHair: 2, outfit: { top: 0, topColor: '#f0f0ec', legs: 1, legsColor: '#262a30', shoes: 2, shoesColor: '#1a1614', hat: 0, glasses: 0 } },
];

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const mode = q.get('mode') ?? 'single';
const quality = (q.get('quality') ?? 'hero') as CharacterQuality;
const camMode = q.get('cam') ?? (mode === 'strip' ? 'side' : 'threequarter');
const live = q.has('live');
const src = q.get('src') ?? 'meshy';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: q.has('capture') });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8d99a6);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;
scene.fog = new THREE.Fog(0x8d99a6, 18, 60);

const sun = new THREE.DirectionalLight(0xfff1df, 2.8);
sun.position.set(-4, 7, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -6;
sun.shadow.camera.right = 6;
sun.shadow.camera.top = 6;
sun.shadow.camera.bottom = -6;
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xc9dcff, 0x6b5a48, 0.55));
const rim = new THREE.DirectionalLight(0xbfd6ff, 0.9);
rim.position.set(3, 3, -5);
scene.add(rim);

// Ground: soft concrete tiles.
{
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#9a9690';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = 140 + Math.floor(Math.random() * 30);
    g.fillStyle = `rgba(${v},${v - 4},${v - 9},0.35)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  g.strokeStyle = 'rgba(60,58,55,0.55)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(60, 60);
  tex.anisotropy = 8;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
}

const camera = new THREE.PerspectiveCamera(camMode === 'face' ? 28 : 40, innerWidth / innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

/** What the lab needs from a character body, procedural or skeletal. */
interface Body {
  root: THREE.Object3D;
  rig: Rig;
  triangles: number;
  applyPose(pose: Pose): void;
}

interface Actor {
  model: Body;
  anim: Animator;
  pos: THREE.Vector3;
  heading: number;
  offset: THREE.Vector3;
  weapon: THREE.Object3D | null;
}
const actors: Actor[] = [];
const factory = new CharacterFactory();
const library = new CharacterLibrary();
const bindOnly = q.has('bind');
const weaponModels = new WeaponModels();
const weaponId = q.get('weapon') ? (q.get('weapon')!.startsWith('weapon:') ? q.get('weapon')! : `weapon:${q.get('weapon')}`) : null;
const weapon = weaponId ? weaponDef(weaponId) : undefined;
const hold: HoldInput | null = weapon && weapon.hold !== 'melee'
  ? {
      style: weapon.hold === 'pistol' ? 'pistol' : 'rifle', weight: num('weight', 1), raise: num('raise', 1), yaw: num('aimYaw', 0), pitch: num('aimPitch', 0),
      kick: num('kick', 0), grip: weapon.grip, support: weapon.support, supportGrip: weapon.supportGrip, stock: weapon.stock,
    }
  : null;
const punch = q.has('punch') ? num('punch', 0.35) : null;
const down: DownInput | null = q.has('down') ? { time: num('down', 0.72), supine: q.get('supine') !== '0' } : null;
const curl = q.has('curl') ? num('curl', 0) : null;
const hud = document.getElementById('hud')!;
const DT = 1 / 60;

function step(a: Actor, dt: number, speed: number, turn: number, crouch: number): void {
  a.heading += turn * dt;
  const v = new THREE.Vector3(Math.sin(a.heading), 0, -Math.cos(a.heading)).multiplyScalar(speed);
  a.pos.addScaledVector(v, dt);
  const pose = a.anim.update({ dt, position: a.pos, heading: a.heading, velocity: v, grounded: true, swimming: false, crouch, lookYaw: 0, lookPitch: 0, hold: down ? null : hold, punch: down ? null : punch, down });
  if (bindOnly) {
    // The pose as modelled: no rotations, hips where the asset has them.
    for (const r of pose.rot) r.identity();
    pose.hips.set(...a.model.rig.joints.hips);
    pose.curl[0] = pose.curl[1] = 0;
  }
  if (curl !== null) pose.curl[0] = pose.curl[1] = curl;
  a.model.applyPose(pose);
  if (a.weapon) a.weapon.visible = a.anim.weaponInHand(a.weapon.matrix);
  a.model.root.position.set(a.pos.x + a.offset.x, a.anim.rootY + a.offset.y, a.pos.z + a.offset.z);
  a.model.root.rotation.y = -a.heading;
}

async function makeBody(which: number | string): Promise<Body> {
  if (typeof which === 'string') {
    const c = await library.create(which);
    return { root: c.root, rig: c.rig, triangles: c.template.triangles, applyPose: (p) => c.applyPose(p) };
  }
  const m = await factory.create(PRESETS[which % PRESETS.length]!, quality);
  const triangles = (m.geometry.body.index!.count + (m.geometry.head?.index!.count ?? 0)) / 3;
  return { root: m.root, rig: m.geometry.rig, triangles, applyPose: (p) => m.applyPose(p) };
}

async function addActor(which: number | string, offset: THREE.Vector3, heading: number): Promise<Actor> {
  const model = await makeBody(which);
  const anim = new Animator(model.rig);
  const a: Actor = { model, anim, pos: new THREE.Vector3(), heading, offset, weapon: null };
  if (weaponId && hold) {
    await weaponModels.load(weaponId);
    const obj = weaponModels.instance(weaponId);
    if (obj) {
      obj.matrixAutoUpdate = false;
      model.root.add(obj);
      a.weapon = obj;
    }
  }
  scene.add(model.root);
  actors.push(a);
  return a;
}

function frameCamera(target: THREE.Vector3, height: number): void {
  const dist = camMode === 'face' ? 0.95 : camMode === 'feet' ? 1.6 : Math.max(3.4, height * 2.1);
  const look = target.clone();
  look.y = camMode === 'face' ? height * 0.93 : camMode === 'feet' ? 0.25 : height * 0.52;
  const dir = {
    front: new THREE.Vector3(0, 0.08, -1),
    back: new THREE.Vector3(0, 0.1, 1),
    side: new THREE.Vector3(1, 0.05, 0),
    threequarter: new THREE.Vector3(0.75, 0.18, -0.85),
    face: new THREE.Vector3(0.35, 0.05, -1),
    feet: new THREE.Vector3(0.9, 0.3, -0.5),
    top: new THREE.Vector3(0.2, 2.2, -0.6),
  }[camMode] ?? new THREE.Vector3(0.75, 0.18, -0.85);
  camera.position.copy(look).addScaledVector(dir.normalize(), dist);
  controls.target.copy(look);
  controls.update();
}

/** Look closely at one hand of an actor, from a direction given in the hand's own frame. */
function frameHand(a: Actor): void {
  const side = q.get('hand') === 'L' ? 0 : 1;
  const rig = a.model.rig;
  const pose = a.anim.pose;
  const joints = solveJoints(new BindData(rig), pose, makeJointArray());
  const bone = side === 0 ? BONE_INDEX.handL : BONE_INDEX.handR;
  const rot = pose.rot[bone]!;
  const frame = rig.hands?.[side];
  const v = (x: readonly number[] | undefined, d: [number, number, number]) => new THREE.Vector3(...((x as [number, number, number] | undefined) ?? d)).applyQuaternion(rot);
  const dir = v(frame?.dir, [side === 0 ? -1 : 1, 0, 0]), palm = v(frame?.palm, [0, -1, 0]), thumb = v(frame?.thumb, [0, 0, -1]);
  const length = frame?.length ?? rig.dims.hand;
  a.model.root.updateMatrixWorld(true);
  const world = (p: THREE.Vector3) => p.transformDirection(a.model.root.matrixWorld);
  const centre = a.model.root.localToWorld(joints[bone]!.clone().addScaledVector(dir, length * 0.55));
  const from = {
    back: palm.clone().negate(),
    palm: palm.clone(),
    thumb: thumb.clone().addScaledVector(palm, -0.25),
    little: thumb.clone().negate().addScaledVector(palm, -0.25),
    tip: dir.clone().addScaledVector(palm, -0.3),
    iso: thumb.clone().addScaledVector(palm, -0.8).addScaledVector(dir, 0.6),
  }[q.get('view') ?? 'iso'] ?? palm.clone().negate();
  camera.fov = 30;
  camera.near = 0.02;
  camera.updateProjectionMatrix();
  // Views from the character's side keep the world upright (character space: x right, facing -z).
  const body = {
    right: new THREE.Vector3(1, 0.1, 0),
    left: new THREE.Vector3(-1, 0.1, 0),
    front: new THREE.Vector3(0, 0.1, -1),
    rear: new THREE.Vector3(0.45, 0.35, 1),
    above: new THREE.Vector3(0.05, 1, 0.25),
  }[q.get('view') ?? ''];
  if (body) {
    camera.position.copy(centre).addScaledVector(world(body).normalize(), num('dist', 0.42));
    controls.target.copy(centre);
    controls.update();
    return;
  }
  // Fingers point up the picture where the view allows it.
  camera.up.copy(world(dir.clone())).normalize();
  if (Math.abs(camera.up.dot(world(from.clone()).normalize())) > 0.9) camera.up.copy(world(palm.clone().negate()));
  camera.position.copy(centre).addScaledVector(world(from).normalize(), num('dist', 0.42));
  controls.target.copy(centre);
  controls.update();
}

async function main(): Promise<void> {
  const preset: number | string = src === 'meshy' ? (q.get('model') ?? 'protag-m') : num('preset', 0);
  const cast: (number | string)[] = src === 'meshy' ? CHARACTER_ASSETS.map((c) => c.id) : PRESETS.map((_, i) => i);
  const speed = num('speed', 0), turn = num('turn', 0), crouch = num('crouch', 0), heading = num('heading', 0);
  const t = num('t', 2.5);
  const t0 = performance.now();
  if (mode === 'lineup') {
    const n = cast.length;
    for (let i = 0; i < n; i++) await addActor(cast[i]!, new THREE.Vector3((i - (n - 1) / 2) * 0.85, 0, 0), heading);
    for (let f = 0; f < t / DT; f++) for (const a of actors) step(a, DT, 0, 0, 0);
    frameCamera(new THREE.Vector3(0, 0, 0), 1.8);
    if (camMode !== 'face') camera.position.multiplyScalar(1.35);
  } else if (mode === 'strip') {
    // Copies of one character, each showing a later moment of the same gait cycle.
    const frames = num('frames', 6);
    const sim = await addActor(preset, new THREE.Vector3(), heading);
    for (let f = 0; f < t / DT; f++) step(sim, DT, speed, 0, crouch);
    const spacing = 0.8;
    const snaps: { pose: Pose; rootY: number; pos: THREE.Vector3 }[] = [];
    // Follow the animator's own gait clock, so the strip spans exactly one cycle whatever
    // the cadence (it differs per leg length).
    let travelled = 0;
    let prev = sim.anim.phase;
    for (let i = 0; i < frames; i++) {
      for (let guard = 0; travelled < i / frames && guard < 600; guard++) {
        step(sim, DT, speed, 0, crouch);
        travelled += (sim.anim.phase - prev + 1) % 1;
        prev = sim.anim.phase;
      }
      snaps.push({ pose: new Pose().copy(sim.anim.pose), rootY: sim.anim.rootY, pos: sim.pos.clone() });
    }
    scene.remove(sim.model.root);
    for (let i = 0; i < frames; i++) {
      const a = await addActor(preset, new THREE.Vector3(), heading);
      a.model.applyPose(snaps[i]!.pose);
      a.model.root.position.set(0, snaps[i]!.rootY, -(i - (frames - 1) / 2) * spacing);
      a.model.root.rotation.y = -heading;
    }
    frameCamera(new THREE.Vector3(0, 0, 0), 1.8);
    camera.position.x *= 1.9;
  } else {
    const a = await addActor(preset, new THREE.Vector3(), heading);
    for (let f = 0; f < Math.max(1, t / DT); f++) step(a, DT, speed, turn, crouch);
    if (camMode === 'hand') frameHand(a);
    else frameCamera(a.model.root.position, a.model.rig.dims.height);
  }
  const buildMs = performance.now() - t0;
  sun.target.position.copy(controls.target);
  sun.position.copy(controls.target).add(new THREE.Vector3(-4, 7, 3));
  const tris = actors.reduce((n, a) => n + a.model.triangles, 0);
  hud.textContent = `${src} · ${mode} · ${actors.length} character(s) · ${Math.round(tris)} tris · built in ${buildMs.toFixed(0)} ms`;
  registerDebug('stats', () => ({ actors: actors.length, triangles: Math.round(tris), buildMs: Math.round(buildMs), meshMs: Math.round(factory.buildMs), meshes: factory.builds }));
  registerDebug('rig', () => actors.map((a) => {
    const d = a.model.rig.dims;
    const r3 = (x: number) => +x.toFixed(3);
    return { height: r3(d.height), leg: r3(d.thigh + d.shin), arm: r3(d.upperArm + d.forearm), ankle: r3(d.ankleHeight), hipHalf: r3(d.hipHalfWidth), shoulderHalf: r3(d.shoulderHalfWidth), handClear: d.handClear?.map(r3) };
  }));
  registerDebug('feet', () => actors.map((a) => a.anim.feet().map((f) => ({ side: f.side, planted: f.planted, x: +f.ankle.x.toFixed(3), y: +f.ankle.y.toFixed(3), z: +f.ankle.z.toFixed(3) }))));

  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (live && mode === 'single') {
      const a = actors[0]!;
      step(a, dt, speed, turn, crouch);
      controls.target.set(a.model.root.position.x, controls.target.y, a.model.root.position.z);
      sun.target.position.copy(controls.target);
      sun.position.copy(controls.target).add(new THREE.Vector3(-4, 7, 3));
    }
    controls.update();
    renderer.render(scene, camera);
    if (!debugApi.ready) debugApi.ready = true;
    requestAnimationFrame(tick);
  };
  tick();
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

main().catch((e: unknown) => {
  console.error(e);
  debugApi.error = String((e as Error)?.stack ?? e);
});
