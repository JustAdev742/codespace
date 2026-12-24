# Quick start: a crashable car in a three.js page

Ten minutes, from an empty folder to a car that you can drive into a wall. You need [Node.js](https://nodejs.org) 20 or newer.
The commands and files on this page are what `node js/test/quickstart.mjs` runs in an empty folder, so they work as written.

## 1. Make a project

The package is not on npm yet. This repository carries it ready to install, so you do not need a C++ compiler. Put the path of your copy of
the repository in the third line.

<!-- run -->
```bash
mkdir my-game && cd my-game && npm init -y
npm install three@0.180 vite@6
npm install ../codespace/apps/shunt/release/shunt-physics-0.1.0.tgz
cp node_modules/shunt-physics/vehicles/hatch.json car.json
```

The package finds its WebAssembly file next to its own code, so Vite must not copy the code elsewhere while you develop, and its workers are ES modules. Save
this as `vite.config.js`:

<!-- file: vite.config.js -->
```js
export default {
  optimizeDeps: { exclude: ['shunt-physics'] },
  worker: { format: 'es' },
  build: { target: 'es2022' },                 // for the await in main.js
};
```

## 2. A scene with a wall

This is plain three.js. Save it as `index.html`:

<!-- file: index.html -->
```html
<!doctype html>
<meta charset="utf-8">
<title>My game</title>
<style>body { margin: 0; overflow: hidden }</style>
<script type="module" src="./main.js"></script>
```

and start `main.js` with this:

<!-- file: main.js -->
```js
import * as THREE from 'three';

const renderer = new THREE.WebGLRenderer({ antialias: true }), scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 1000);
renderer.setSize(innerWidth, innerHeight); document.body.append(renderer.domElement);
scene.background = new THREE.Color('#b9c7d3');
const sun = new THREE.DirectionalLight('#fff', 3); sun.position.set(-30, 50, 20);
scene.add(sun, new THREE.HemisphereLight('#dfeaf5', '#6d675c', 2), new THREE.GridHelper(1000, 200));
const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 2.4, 12), new THREE.MeshStandardMaterial({ color: '#c96f3a' }));
wall.position.set(60, 1.2, 0); scene.add(wall);
```

## 3. The physics

The engine keeps its own copy of the level, so tell it about the ground and the wall, then add the car. Go on in `main.js`:

<!-- file: main.js -->
```js
import { loadShunt } from 'shunt-physics';
import { CarView } from 'shunt-physics/three';
import { PlayerInput } from 'shunt-physics/input';
import carFile from './car.json';

const shunt = await loadShunt(), world = shunt.createWorld();
world.addGround('asphalt');

wall.updateMatrixWorld();
const solid = wall.geometry.clone().applyMatrix4(wall.matrixWorld);
world.addMesh({ positions: solid.getAttribute('position').array, indices: solid.index.array, surface: 'concrete' });

const car = world.addVehicle(carFile, { position: { x: 0, y: 0, z: 0 } });
const view = new CarView(car, { paint: '#1c6fb8' });
scene.add(view);
```

`CarView` draws a body that was made from the vehicle file. To use your own model, see [below](#your-own-car-model).

## 4. Drive

<!-- file: main.js -->
```js
const input = new PlayerInput();                                  // arrows or WASD, gamepad, steering wheel
input.onPress('KeyR', () => car.place({ x: 0, y: 0, z: 0 }));      // back to the start, repaired

const clock = new THREE.Clock(), behind = new THREE.Vector3();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  input.poll(car.controls);
  world.step(dt);
  view.update();

  behind.set(-7, 0, 0).applyQuaternion(car.rotation).setY(2.8).add(car.position);
  camera.position.lerp(behind, 1 - Math.exp(-5 * dt)); camera.lookAt(car.position.x, 1, car.position.z);
  renderer.render(scene, camera);
});
globalThis.car = car;                                             // to play with in the browser's console
```

Start it and open the address that it prints:

```bash
npx vite
```

`npx vite build` makes the version for your web server.

Hold **W** until you hit the wall, then **R** to try again. Nothing in the crash is scripted: hit it at an angle, or slower, and the wreck is another one.

## What to try next

**Change the car.** `car.json` is short: dimensions, mass, suspension, tires, engine, gearbox. Change `"mass"` or `"drive"` and reload.
Put `"$schema": "./node_modules/shunt-physics/schema/vehicle.schema.json"` on its first line and your editor completes and checks the fields. A mistake
throws a `VehicleFileError` that names the field and what to do. The other files in `node_modules/shunt-physics/vehicles` include
a truck with a trailer, a bus, a buggy, a kart, a motorcycle and a tracked carrier.

**Change what was generated.** `world.describe(carFile)` returns your file with everything that was made from it, by name, under `"overrides"`: suspension
joints, springs, bushings, driveline, brakes, tires, air, and every node and member of the frame. Copy the lines you want to change into your file and leave out the rest:

```json
"overrides": {
  "suspension": { "front": { "lowerArmFront": { "inner": [0.05, 0.40, 0.21] }, "spring": { "bumpTravel": 0.05 } } },
  "brakes": { "rear": { "torque": 900 } },
  "frame": { "strength": 1.2, "nodes": { "engine": { "mass": 190 } } }
}
```

Values are in SI units there, positions are `[forward, left, up]` from the ground under the middle of the front axle, and the right side mirrors the left unless you
add `"name:right"`. Two things are not in the file: the look of the body, for which you bring [your own model](#your-own-car-model), and the driver's aids, which you set on the car.

**Read what the car does.** After `world.step()` the car has its `position`, `rotation`, `speed` [m/s], `engineSpeed` [rad/s], `gear`,
`contactForce` and `contactPoint` (for sparks and sound), and for each of `car.wheels` the `load`, `slipRatio`, `slipAngle`, `slidePower` (for
smoke), `treadTemp`, `flat` and more. `car.damage()` lists what is loose, broken or torn off.

**Set the aids.** `car.assists.stability = 0`, `car.assists.abs = 0` and so on, from 0 to 1. They act on brakes, throttle and steering, never on the tires.

**Push things around.** Bodies of your game's own physics can be hit by a car. Give the engine their pose, take the impulses, once per frame:

```js
const crate = world.addBody({ shape: 'box', halfExtents: { x: 0.5, y: 0.5, z: 0.5 }, mass: 60 });
crate.set(position, rotation, velocity, angularVelocity);       // before world.step()
const { impulse, angularImpulse } = crate.takeImpulse();         // after it: add these to your body
```

`examples/three/main.js` does this with a crate.

**Hills and other ground.** `world.addMesh()` takes any triangles, and `world.addHeightfield()` a grid of heights. Both take a `surface`, or one for each triangle or
cell: asphalt, asphalt-wet, concrete, gravel, dirt, mud, sand, grass, snow, ice, metal, rumble. The front of a triangle is where its corners
run counter-clockwise, as in three.js. `world.setSurface('clay', { cohesion: 9000 }, 'mud')` makes a surface of your own from another one.

**Mud, sand and snow.** Tires sink in, push the soil ahead and leave ruts that the next wheel follows. To draw them, keep a texture up to date and lower your ground by it, or darken it:

<!-- check: ruts -->
```js
const ruts = world.rutMap({ corner: { x: 0, y: 0, z: 40 }, nx: 60, ny: 40 });                // 60 m x 40 m
const texture = new THREE.DataTexture(ruts.depth, ruts.width, ruts.height, THREE.RedFormat, THREE.FloatType);
function afterStep() { if (ruts.update()) texture.needsUpdate = true; }
```

`world.rutDepth(point)` is the depth at a place and `world.clearRuts()` makes all even again. A car on soft ground costs three to four times as much as on asphalt.

**And more.** `car.cutTire(0)` for spike strips, `world.setAir(wind)`, `car.tow(trailer)` and `uncouple()` on either of the two, `world.save()` and `world.restore()`.

## Your own car model

<!-- check: model -->
```js
const view = new CarView(car, { model: gltf.scene, wheels: [frontLeft, frontRight, rearLeft, rearRight] });
```

The model must have its nose along +x, its tires on y = 0, the middle of the front axle at x = 0 and be in metres. The wheels are separate objects, each centred on its axle.
Every mesh then bends, dents and tears with the car, with correct normals. `vehicle.deform(mesh)` in the core API also gives you `wear` for each vertex, from 0 (as built)
to 1 (crushed), should you want to scratch the paint. If the shape of your model is far from the one in the vehicle file, set `dimensions` in the file to
match your model: that is what gets hit.

## In a worker

A pile-up of ten cars can take longer than a frame. In a worker it does not hold up the page. Two lines change:

<!-- check: worker -->
```js
import { createWorkerWorld } from 'shunt-physics/worker';
const world = await createWorkerWorld();
const car = await world.addVehicle(carFile);                      // now a promise
```

What you see is then one frame old.

## More cars: threads

`loadShunt({ threads: 'auto' })` and `createWorkerWorld({ threads: 'auto' })` spread the cars over the processor's cores. Browsers allow that only on pages that are cross-origin isolated.
Elsewhere the engine runs on one thread and gives the same results. Your server has to send two headers; for Vite add this to the configuration:

<!-- check: headers -->
```js
  server: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
```

One car uses one thread, so this pays from about four cars on.

## Without a bundler

The package is plain ES modules. Copy it to your server and name the parts in an import map, as `examples/three/index.html` does:

```html
<script type="importmap">{ "imports": {
  "three": "./lib/three/build/three.module.js", "three/addons/": "./lib/three/examples/jsm/",
  "shunt-physics": "./lib/shunt-physics/dist/index.js", "shunt-physics/three": "./lib/shunt-physics/dist/three.js", "shunt-physics/input": "./lib/shunt-physics/dist/input.js"
} }</script>
```

If the `.wasm` files are not next to `index.js`, say where they are: `loadShunt({ wasmFolder: '/assets/' })`.

## Babylon.js

`import { CarView } from 'shunt-physics/babylon'` and `shunt.createWorld({ axes: 'y-up-left' })`, since Babylon.js is left-handed. The rest is the same:
`examples/babylon/main.js`.

## Changing the engine itself

`./dev.sh web` builds the WebAssembly modules and the package from the C++ code and needs [Emscripten](https://emscripten.org/docs/getting_started/downloads.html).
`./dev.sh pack` does the same and writes `release/shunt-physics-0.1.0.tgz`.
