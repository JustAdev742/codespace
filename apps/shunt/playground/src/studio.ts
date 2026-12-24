// Development page: one vehicle on a plain floor, for checking shapes and materials.
// ?car=truck&tow=semitrailer&yaw=-40&pitch=12&zoom=1&look=0.5,0.4&steer=0.5  (yaw 0: from the front, 90: from the left; look: along the length and height)
import * as THREE from 'three';
import { loadShunt } from 'shunt-physics';
import { Stage } from './gfx/stage';
import { CarView } from './gfx/car';
const q = new URLSearchParams(location.search), n = (k: string, d: number) => +(q.get(k) ?? d), stage = new Stage(document.getElementById('c') as HTMLCanvasElement, { quality: 'high' });
const files = import.meta.glob('../../vehicles/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const shunt = await loadShunt(), world = shunt.createWorld(); world.addGround();
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4a4a4c, roughness: 0.85 })); floor.receiveShadow = true; stage.scene.add(floor);
const paints: Record<string, number> = { sedan: 0x7d8790, hatch: 0xc21a12, coupe: 0x1746b8, pickup: 0x20382c, kart: 0xe8a200, truck: 0xa3161c, bus: 0xd9a514, buggy: 0xe05a10, bike: 0x0f4fae, caravan: 0x3b6f8f, semitrailer: 0xa3161c, crawler: 0x5a5f3c };
const add = (name: string, x: number) => world.addVehicle(files[`../../vehicles/${name}.json`], { position: { x, y: 0, z: 0 } });
const name = q.get('car') ?? 'sedan', car = add(name, 0), all = [new CarView(car, { paint: paints[name] ?? 0x888888, matte: name === 'crawler', metal: name === 'crawler' ? 0 : undefined }).addTo(stage.scene)];
if (q.get('tow')) { const t = add(q.get('tow')!, -40); if (!car.tow(t)) throw new Error('does not fit'); all.push(new CarView(t, { paint: paints[name] }).addTo(stage.scene)); }
car.controls.steer = n('steer', 0); car.controls.handbrake = 1; car.controls.gear = 0; car.controls.device = 'wheel'; for (let i = 0; i < 1200; ++i) world.stepFixed(1); all.forEach(c => c.update());
const box = new THREE.Box3(); for (const c of all) { const i = c.vehicle.info, p = c.vehicle.position; box.expandByPoint(new THREE.Vector3(p.x + i.boundsMin.x, 0, p.z + i.boundsMin.z)); box.expandByPoint(new THREE.Vector3(p.x + i.boundsMax.x, i.boundsMax.y, p.z + i.boundsMax.z)); }
const look = (q.get('look') ?? '0.5,0.45').split(',').map(Number), at = new THREE.Vector3(box.min.x + (box.max.x - box.min.x) * look[0], box.max.y * look[1], 0), yaw = (n('yaw', 35) * Math.PI) / 180, pitch = (n('pitch', 10) * Math.PI) / 180;
const size = box.getSize(new THREE.Vector3()), across = Math.abs(Math.sin(yaw)) * size.x + Math.abs(Math.cos(yaw)) * size.z, d = (Math.max(across / 1.6, size.y) * 1.75) / n('zoom', 1) + 0.4 * Math.abs(Math.cos(yaw)) * size.x;
stage.camera.fov = 34; stage.camera.position.set(at.x + d * Math.cos(yaw) * Math.cos(pitch), Math.max(at.y + d * Math.sin(pitch), 0.15), -d * Math.sin(yaw) * Math.cos(pitch)); stage.camera.lookAt(at); stage.resize(); stage.follow(at); stage.render(); stage.render();
(window as unknown as { ready: boolean }).ready = true;
