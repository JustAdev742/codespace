/**
 * Vehicle lab (dev tool, /lab/vehicle.html): renders the cars for visual review and screenshots.
 *
 * Query parameters:
 *   model=halden_civica      vehicle id (src/shared/content/vehicles.ts); mode=lineup shows every body
 *   cam=threequarter|front|rear|side|top|wheel|low   camera preset (orbit with the mouse)
 *   steer=0.4 (rad)  spin=0 (rad)  lift=0 (m)  lean=0 (m/s² sideways)   pose
 *   night  lights  brake  siren  engine=0   lamps and time of day
 *   detail=far   low-poly body and wheels      capture   keep the drawing buffer for screenshots
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { registerDebug } from '../../core/debug';
import { BODIES, VEHICLES, vehicleDef } from '../../../shared/content/vehicles';
import { LampGlow } from './glow';
import { VehicleLibrary } from './library';
import { VehicleVisual, type VehicleLook } from './visual';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const mode = q.get('mode') ?? 'single';
const camMode = q.get('cam') ?? 'threequarter';
const night = q.has('night');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: q.has('capture') });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = night ? 1.3 : 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const sky = night ? 0x10151f : 0x9fb0c2;
const scene = new THREE.Scene();
scene.background = new THREE.Color(sky);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = night ? 0.06 : 0.55;
scene.fog = new THREE.Fog(sky, 30, 120);

const sun = new THREE.DirectionalLight(night ? 0x8fa6d6 : 0xfff1df, night ? 0.25 : 2.8);
sun.position.set(-6, 9, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 });
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(night ? 0x334466 : 0xc9dcff, night ? 0x111111 : 0x6b5a48, night ? 0.15 : 0.6));

// Ground: asphalt with a painted line.
{
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3d3e40';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    const v = 40 + Math.floor(Math.random() * 40);
    g.fillStyle = `rgba(${v},${v},${v + 2},0.5)`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(40, 40);
  tex.anisotropy = 8;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 200), new THREE.MeshStandardMaterial({ color: 0xd8d2c0, roughness: 0.7 }));
  line.rotation.x = -Math.PI / 2;
  line.position.set(-3.2, 0.002, 0);
  scene.add(line);
}

const camera = new THREE.PerspectiveCamera(camMode === 'wheel' ? 30 : 38, innerWidth / innerHeight, 0.05, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const library = new VehicleLibrary();
const glow = new LampGlow();
scene.add(glow.points);
const hud = document.getElementById('hud')!;

const look: VehicleLook = {
  wheels: Array.from({ length: 4 }, () => ({ steer: 0, spin: num('spin', 0), lift: num('lift', 0) })),
  engine: num('engine', 1) > 0,
  headlights: q.has('lights') || night,
  brake: q.has('brake') ? 1 : 0,
  siren: q.has('siren'),
  accelX: num('lean', 0),
  accelZ: 0,
};
const steer = num('steer', 0);
look.wheels[0]!.steer = steer;
look.wheels[1]!.steer = steer;

const ids = mode === 'lineup'
  ? Object.keys(BODIES).map((file) => Object.values(VEHICLES).find((v) => v.body.file === BODIES[file as keyof typeof BODIES].file)!.id)
  : [q.get('model') ?? 'halden_civica'];

const visuals: VehicleVisual[] = [];
let ready = false;

async function build(): Promise<void> {
  await Promise.all(ids.map(async (id, i) => {
    const def = vehicleDef(id);
    if (!def) throw new Error(`unknown vehicle ${id}`);
    const v = new VehicleVisual(def);
    v.setTemplate(await library.load(def));
    if (q.get('detail') === 'far') v.setDetail('far');
    // The lineup runs nose to tail, two rows, so a side view shows every profile.
    if (mode === 'lineup') {
      const row = i % 2, col = Math.floor(i / 2), cols = Math.ceil(ids.length / 2);
      v.root.position.set(row * 7, 0, (col - (cols - 1) / 2) * 6.2);
    }
    scene.add(v.root);
    visuals.push(v);
    if (q.has('markers')) {
      // Lamp centres from the body table: yellow head, red tail, blue bar.
      const dot = (p: readonly number[], color: number) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
        m.position.set(p[0]!, p[1]!, p[2]!);
        m.renderOrder = 10;
        v.root.add(m);
      };
      for (const h of def.body.lights.head) dot(h, 0xffd400);
      for (const t of def.body.lights.tail) dot(t, 0xff2020);
      const bar = def.body.lights.bar;
      if (bar) dot([bar.x, bar.y, bar.z], 0x2060ff);
    }
  }));
  const def = vehicleDef(ids[0]!)!;
  const L = mode === 'lineup' ? 13 : def.body.length;
  const H = def.body.height;
  const target = new THREE.Vector3(mode === 'lineup' ? 3.5 : 0, H * 0.45, 0);
  const presets: Record<string, [number, number, number]> = {
    threequarter: [-L * 0.85, H * 0.95, -L * 0.95],
    front: [0, H * 0.7, -L * 1.25],
    rear: [0, H * 0.75, L * 1.25],
    side: [-L * 1.35, H * 0.6, 0],
    top: [0.01, L * 2.2, 0],
    low: [-L * 0.75, 0.35, -L * 0.7],
    wheel: [-(def.body.front.halfTrack + 1.6), def.body.front.y + 0.1, def.body.front.z - 0.6],
  };
  if (camMode === 'wheel') target.set(-def.body.front.halfTrack, def.body.front.y, def.body.front.z);
  const p = presets[camMode] ?? presets.threequarter!;
  camera.position.set(p[0], p[1], p[2]);
  controls.target.copy(target);
  controls.update();
  ready = true;
}

registerDebug('lab', () => ({ ready, ids, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }));

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  glow.setView(renderer.domElement.height, camera.fov);
  glow.begin();
  for (const v of visuals) v.update(q.has('live') ? dt : 1, look, glow, camera.position);
  glow.end();
  controls.update();
  renderer.render(scene, camera);
  hud.textContent = `${ids.join(', ')}  ·  ${renderer.info.render.triangles.toLocaleString()} tris  ·  ${renderer.info.render.calls} calls${ready ? '' : '  ·  loading'}`;
  requestAnimationFrame(frame);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

build().then(() => document.body.dataset.ready = '1').catch((e: unknown) => {
  hud.textContent = `failed: ${String(e)}`;
  console.error(e);
});
requestAnimationFrame(frame);
