// A scene that exercises most of the engine and says how it went. Runs in Node.js, on a page and in a worker: the hashes have to agree.
export const files = ['sedan', 'pickup', 'hatch', 'coupe', 'bus', 'bike'];
/** `hashes`: of the world, once per simulated second. `world` may be a World or a RemoteWorld. */
export async function crashes(world, vehicles, seconds = 4) {
  world.addGround('asphalt'); const w = 0.5; world.addMesh({ origin: { x: 60, y: 0, z: 0 }, positions: [-w, 0, -40, w, 0, -40, w, 3, -40, -w, 3, -40, -w, 0, 40, w, 0, 40, w, 3, 40, -w, 3, 40], indices: [0, 4, 7, 0, 7, 3, 3, 7, 6, 3, 6, 2], surface: 'concrete' });
  const cars = []; for (let i = 0; i < vehicles.length; ++i) { const c = await world.addVehicle(vehicles[i], { position: { x: 0, y: 0, z: i * 6 - 15 } }); cars.push(c); c.place({ x: 0, y: 0, z: i * 6 - 15 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 14 + i, y: 0, z: 0 }); c.controls.throttle = 1; c.controls.steer = 0.1 * (i % 3 - 1); }
  const hashes = []; for (let t = 0; t < seconds; ++t) { for (let k = 0; k < 50; ++k) await world.stepFixed(8); hashes.push(await world.hash()); } return { hashes, cars };
}
