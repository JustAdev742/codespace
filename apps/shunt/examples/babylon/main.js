// A crashable car in Babylon.js, with the physics in a worker: the page only draws.
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { PBRMetallicRoughnessMaterial } from '@babylonjs/core/Materials/PBR/pbrMetallicRoughnessMaterial.js';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js';
import { createWorkerWorld } from 'shunt-physics/worker';
import { CarView } from 'shunt-physics/babylon';
import { PlayerInput } from 'shunt-physics/input';

// ---- a scene like any other
const engine = new Engine(document.getElementById('view'), true), scene = new Scene(engine); scene.clearColor = Color4.FromHexString('#b9c7d3ff');
scene.fogMode = Scene.FOGMODE_EXP2; scene.fogDensity = 0.004; scene.fogColor = Color3.FromHexString('#b9c7d3');
const camera = new FreeCamera('chase', new Vector3(-7, 3, 0), scene); camera.fov = 0.9; camera.minZ = 0.1; camera.maxZ = 2000; new HemisphericLight('sky', new Vector3(0, 1, 0), scene).intensity = 0.8;
const sun = new DirectionalLight('sun', new Vector3(0.5, -0.8, -0.33), scene); sun.intensity = 2.4; const shadows = new ShadowGenerator(2048, sun); shadows.usePercentageCloserFiltering = true; shadows.bias = 0.002;
const paint = colour => { const m = new PBRMetallicRoughnessMaterial(colour, scene); m.baseColor = Color3.FromHexString(colour).toLinearSpace(); m.metallic = 0; m.roughness = 0.9; return m; };
const ground = CreateGround('ground', { width: 1000, height: 1000 }, scene); ground.material = paint('#8f979c'); ground.receiveShadows = true;
for (let i = 0; i < 40; ++i) { const line = CreateBox('line', { width: 3, height: 0.02, depth: 0.15 }, scene); line.position.set(i * 8 - 40, 0, 3); line.material = paint('#f0f0ea'); }
const wall = CreateBox('wall', { width: 1, height: 2.4, depth: 12 }, scene); wall.position.set(70, 1.2, 0); wall.material = paint('#c96f3a'); shadows.addShadowCaster(wall);

// ---- the physics: Babylon.js is left-handed with y up
const world = await createWorkerWorld({ axes: 'y-up-left' });
world.addGround('asphalt'); wall.bakeCurrentTransformIntoVertices(); world.addMesh({ positions: wall.getVerticesData(VertexBuffer.PositionKind), indices: wall.getIndices(), surface: 'concrete' });
const start = { x: 0, y: 0, z: 0 }, car = await world.addVehicle(await (await fetch(new URL('../../vehicles/pickup.json', import.meta.url))).text(), { position: start });
const view = new CarView(car, scene, { paint: '#2f7d4f' }); for (const m of view.root.getChildMeshes()) shadows.addShadowCaster(m);

const input = new PlayerInput(), speed = document.getElementById('speed'), nose = new Vector3(), want = new Vector3(), at = new Vector3(); input.onPress('KeyR', () => car.place(start));
function frame(dt) {
  input.poll(car.controls); world.step(dt); view.update(); view.body.getDirectionToRef(Vector3.Right(), nose); nose.y = 0; nose.normalize();
  want.set(car.position.x - 8 * nose.x, car.position.y + 3, car.position.z - 8 * nose.z); Vector3.LerpToRef(camera.position, want, 1 - Math.exp(-5 * dt), camera.position); camera.setTarget(at.set(car.position.x, car.position.y + 1, car.position.z));
  sun.position.set(car.position.x - 25, 40, car.position.z + 16); speed.textContent = String(Math.round(Math.abs(car.speed) * 3.6)); scene.render();
}
const loop = () => frame(Math.min(engine.getDeltaTime() / 1000, 0.1)); engine.runRenderLoop(loop); addEventListener('resize', () => engine.resize());
globalThis.example = { car, world, view, input, frame, stop: () => engine.stopRenderLoop(loop) };      // for the console, and for js/test
