# shunt-physics

Vehicle physics for browser games: tires that grip and let go progressively, real suspension and drivelines, and a structure that bends, dents, tears and breaks.
WebAssembly with SIMD, no dependencies, works on any static host, in the page or in a worker, with or without threads.

```js
import { loadShunt } from 'shunt-physics';
import { CarView } from 'shunt-physics/three';
import { PlayerInput } from 'shunt-physics/input';

const shunt = await loadShunt(), world = shunt.createWorld(), input = new PlayerInput();
world.addGround('asphalt');
const car = world.addVehicle(vehicleFile), view = new CarView(car); scene.add(view);

function frame(dt) { input.poll(car.controls); world.step(dt); view.update(); renderer.render(scene, camera); }
```

| Import | What it is |
|---|---|
| `shunt-physics` | the world, vehicles, trailers, bodies, ray casts, meshes that bend, ruts in soft ground |
| `shunt-physics/worker` | the same world in a Web Worker |
| `shunt-physics/three`, `shunt-physics/babylon` | `CarView`: draws a car, generated or your own model |
| `shunt-physics/input` | keyboard, gamepad and steering wheel |
| `shunt-physics/vehicles/*.json` | sample vehicles |
| `shunt-physics/schema/vehicle.schema.json` | schema of the vehicle file |

`docs/quickstart-browser.md` in the repository takes you from an empty folder to a car in a wall in ten minutes. Units are metres, kilograms, seconds and radians.
Axes: `createWorld({ axes })` takes `'y-up'` (three.js, the default), `'y-up-left'` (Babylon.js) or `'z-up'`. MIT license.
