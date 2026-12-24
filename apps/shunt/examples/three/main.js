// A crashable car in three.js: ground, a wall, a loose crate, a chase camera and keyboard or gamepad.
import * as THREE from 'three';
import { loadShunt } from 'shunt-physics';
import { CarView } from 'shunt-physics/three';
import { PlayerInput } from 'shunt-physics/input';

// ---- a scene like any other
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.toneMapping = THREE.ACESFilmicToneMapping; document.body.append(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2000);
scene.background = new THREE.Color('#b9c7d3'); scene.fog = new THREE.Fog('#b9c7d3', 80, 500);
const sun = new THREE.DirectionalLight('#fff3dd', 3.2); sun.position.set(-30, 50, 20); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, far: 150 });
scene.add(sun, sun.target, new THREE.HemisphereLight('#dfeaf5', '#6d675c', 1.6));
const add = (geometry, colour, x, y, z) => { const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9 })); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
const grid = new THREE.GridHelper(1000, 200, '#7d878f', '#8b959d'); grid.position.y = 0.01; scene.add(grid); add(new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2), '#8f979c', 0, 0, 0);
const wall = add(new THREE.BoxGeometry(1, 2.4, 12), '#c96f3a', 70, 1.2, 0), crate = add(new THREE.BoxGeometry(1.2, 1.2, 1.2), '#c9a227', 40, 0.6, -5);

// ---- the physics: the same ground and wall, and the car
const shunt = await loadShunt(), world = shunt.createWorld();
world.addGround('asphalt');
wall.updateMatrixWorld(); const box = wall.geometry.clone().applyMatrix4(wall.matrixWorld);
world.addMesh({ positions: box.getAttribute('position').array, indices: box.index.array, surface: 'concrete' });
const start = { x: 0, y: 0, z: 0 }, car = world.addVehicle(await (await fetch(new URL('../../vehicles/hatch.json', import.meta.url))).text(), { position: start });
const view = new CarView(car, { paint: '#1c6fb8' }); scene.add(view);

// ---- the crate belongs to the game: it pushes its pose in and takes the impulses of the car out
const body = world.addBody({ shape: 'box', halfExtents: { x: 0.6, y: 0.6, z: 0.6 }, mass: 60 }), velocity = new THREE.Vector3(), spin = new THREE.Vector3(), turn = new THREE.Quaternion(), home = crate.position.clone();
function moveCrate(dt) {
  const { impulse, angularImpulse } = body.takeImpulse(); velocity.addScaledVector(impulse, 1 / 60); spin.addScaledVector(angularImpulse, 1 / 14.4); velocity.y -= 9.81 * dt;
  crate.position.addScaledVector(velocity, dt); if (spin.length() > 1e-4) crate.quaternion.premultiply(turn.setFromAxisAngle(spin.clone().normalize(), spin.length() * dt));
  if (crate.position.y < 0.6) { crate.position.y = 0.6; velocity.y = Math.max(velocity.y, -0.3 * velocity.y); velocity.multiplyScalar(Math.exp(-3 * dt)); spin.multiplyScalar(Math.exp(-4 * dt)); }
  body.set(crate.position, crate.quaternion, velocity, spin);
}

const input = new PlayerInput(), speed = document.getElementById('speed');
input.onPress('KeyR', () => { car.place(start); crate.position.copy(home); crate.quaternion.identity(); velocity.set(0, 0, 0); spin.set(0, 0, 0); });
const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }; addEventListener('resize', resize); resize();
const behind = new THREE.Vector3(-7, 3, 0), want = new THREE.Vector3(), clock = new THREE.Clock(); camera.position.copy(behind);
function frame(dt) {
  input.poll(car.controls); moveCrate(dt); world.step(dt); view.update();
  want.set(-6.5, 0, 0).applyQuaternion(car.rotation).setY(0).normalize().multiplyScalar(7).add(car.position); want.y += 2.6; camera.position.lerp(want, 1 - Math.exp(-5 * dt)); camera.lookAt(car.position.x, car.position.y + 0.9, car.position.z);
  sun.position.set(car.position.x - 30, 50, car.position.z + 20); sun.target.position.copy(car.position); speed.textContent = String(Math.round(Math.abs(car.speed) * 3.6)); renderer.render(scene, camera);
}
renderer.setAnimationLoop(() => frame(Math.min(clock.getDelta(), 0.1)));
globalThis.example = { car, world, view, input, frame, stop: () => renderer.setAnimationLoop(null) };      // for the console, and for js/test
