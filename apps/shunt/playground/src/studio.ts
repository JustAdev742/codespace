// Development page: cars on a plain floor, for checking shapes and materials. ?car=coupe&view=0..5
import * as THREE from 'three';
import { loadShunt } from 'shunt-physics';
import { Stage } from './gfx/stage';
import { CarView } from './gfx/car';
const q = new URLSearchParams(location.search), stage = new Stage(document.getElementById('c') as HTMLCanvasElement, { quality: 'high' });
const files = import.meta.glob('../../vehicles/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const shunt = await loadShunt(), world = shunt.createWorld(); world.addGround();
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4a4a4c, roughness: 0.85 })); floor.receiveShadow = true; stage.scene.add(floor);
const names = (q.get('car') ?? 'sedan').split(','), paints: Record<string, number> = { sedan: 0x7d8790, hatch: 0xc21a12, coupe: 0x1746b8, pickup: 0x20382c, kart: 0xe8a200 };
const cars = names.map((n, i) => { const v = world.addVehicle(files[`../../vehicles/${n}.json`], { position: { x: 0, y: 0, z: i * 3.2 } }); return new CarView(v, { paint: paints[n] ?? 0x888888 }).addTo(stage.scene); });
for (let i = 0; i < 400; ++i) world.stepFixed(1); cars.forEach(c => c.update());
const views: [number, number, number, number, number, number][] = [[3.3, 1.35, -3.6, -1.1, 0.55, 0], [-1.35, 1.0, -5.6, -1.35, 0.6, 0], [-5.9, 1.55, -3.5, -1.7, 0.6, 0], [5.0, 1.0, 0, 0, 0.6, 0], [-1.35, 7.2, -0.01, -1.35, 0, 0], [2.4, 0.8, -2.2, 0.4, 0.55, -0.5]];
const w = views[+(q.get('view') ?? 0)], k = names.length > 1 ? 1.7 : (cars[0].vehicle.info.length / 4.6), mz = ((names.length - 1) * 3.2) / 2;
stage.camera.fov = 38; stage.camera.position.set(w[0] * k, w[1] * k, w[2] * k + mz); stage.camera.lookAt(w[3] * k, w[4] * k, w[5] + mz); stage.resize(); stage.follow(new THREE.Vector3(0, 0, mz)); stage.render(); stage.render();
(window as unknown as { ready: boolean }).ready = true;
