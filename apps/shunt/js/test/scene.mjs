// A scene that exercises most of the engine and says how it went. Runs in Node.js, on a page and in a worker: the hashes have to agree.
export const files = ['sedan', 'pickup', 'hatch', 'coupe', 'bus', 'bike'];
/** `hashes`: of the world, once per simulated second. `world` may be a World or a RemoteWorld. */
export async function crashes(world, vehicles, seconds = 4) {
  world.addGround('asphalt'); const w = 0.5; world.addMesh({ origin: { x: 60, y: 0, z: 0 }, positions: [-w, 0, -40, w, 0, -40, w, 3, -40, -w, 3, -40, -w, 0, 40, w, 0, 40, w, 3, 40, -w, 3, 40], indices: [0, 4, 7, 0, 7, 3, 3, 7, 6, 3, 6, 2], surface: 'concrete' });
  const cars = []; for (let i = 0; i < vehicles.length; ++i) { const c = await world.addVehicle(vehicles[i], { position: { x: 0, y: 0, z: i * 6 - 15 } }); cars.push(c); c.place({ x: 0, y: 0, z: i * 6 - 15 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 14 + i, y: 0, z: 0 }); c.controls.throttle = 1; c.controls.steer = 0.1 * (i % 3 - 1); }
  const hashes = []; for (let t = 0; t < seconds; ++t) { for (let k = 0; k < 50; ++k) await world.stepFixed(8); hashes.push(await world.hash()); } return { hashes, cars };
}
/** A car drives through mud of our own making; the ruts have to arrive in the map that a renderer would use. */
export async function ruts(world, vehicle) {
  const id = world.setSurface('clay', { cohesion: 12000, depth: 0.2 }, 'mud'); world.addGround('clay', 200); const map = world.rutMap({ corner: { x: -10, y: 0, z: 8 }, nx: 40, ny: 16 });
  const car = await world.addVehicle(vehicle); car.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 9, y: 0, z: 0 }); car.controls.throttle = 0.5; let updates = 0;
  for (let k = 0; k < 60; ++k) { await world.stepFixed(8); updates += map.update(); } for (let k = 0; k < 6; ++k) { await world.hash(); updates += map.update(); }
  let deepest = 0, highest = 0, sum = 0; for (const d of map.depth) { deepest = Math.max(deepest, d); highest = Math.min(highest, d); sum += d; } return { car, map, id, updates, surface: car.wheels[3].surface, deepest, highest, sum, hash: await world.hash() };
}
