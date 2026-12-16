/**
 * Measures every car's handling headlessly (real Rapier, 60 Hz, flat ground) and prints the
 * table in docs/VEHICLES.md:  npx tsx tools/vehicle-handling.ts
 * The same scenarios, with pass bounds, are in src/client/gameplay/vehicles/sim.test.ts.
 */
import { PhysicsWorld, RAPIER, interactionGroups, Layer } from '../src/client/physics/physics';
import { VehicleSim, NO_DRIVE, type DriveInput } from '../src/client/gameplay/vehicles/sim';
import { VEHICLES, type VehicleDef } from '../src/shared/content/vehicles';
const DT = 1 / 60;
await PhysicsWorld.initRapier();
function rig(def: VehicleDef) {
  const physics = new PhysicsWorld(-9.81);
  physics.world.createCollider(RAPIER.ColliderDesc.cuboid(10000, 0.5, 10000).setTranslation(0, -0.5, 0).setCollisionGroups(interactionGroups(Layer.Terrain)));
  const sim = new VehicleSim(physics.world, def, { x: 0, y: 0.05, z: 0, heading: 0 });
  const step = (i: Partial<DriveInput> = {}, occ = true) => { sim.step({ ...NO_DRIVE, ...i }, DT, occ); physics.fixedUpdate(DT); };
  for (let i = 0; i < 120; i++) step({}, false);
  const reach = (v: number) => { for (let i = 0; i < 3600 && sim.speed < v; i++) step({ throttle: 1 }); };
  const side = () => { const v = sim.body.linvel(), h = sim.heading; return v.x * Math.cos(h) + v.z * Math.sin(h); };
  return { sim, step, reach, side };
}
const rows: string[] = [];
for (const def of Object.values(VEHICLES)) {
  // launch
  let r = rig(def); let t100 = NaN, top = 0;
  for (let i = 1; i <= 60 * 90; i++) { r.step({ throttle: 1 }); top = Math.max(top, r.sim.speed); if (isNaN(t100) && r.sim.speed >= 100 / 3.6) t100 = i * DT; }
  // brake
  r = rig(def); r.reach(100 / 3.6); let p0 = r.sim.body.translation(); let n = 0;
  while (r.sim.speed > 0.3 && n < 600) { r.step({ brake: 1 }); n++; }
  let p = r.sim.body.translation(); const brake = Math.hypot(p.x - p0.x, p.z - p0.z);
  // circle
  r = rig(def); r.reach(20); let g = 0;
  for (let i = 0; i < 360; i++) { r.step({ throttle: r.sim.speed < 20 ? 0.6 : 0.15, steer: 1 }); const v = r.sim.body.linvel(), w = r.sim.body.angvel(); if (i > 120) g = Math.max(g, Math.abs(w.y) * Math.hypot(v.x, v.z) / 9.81); }
  // power turn
  r = rig(def); r.reach(12); let slip = 0;
  for (let i = 0; i < 240; i++) { r.step({ throttle: 1, steer: 0.6 }); slip = Math.max(slip, Math.atan2(Math.abs(r.side()), Math.max(1, Math.abs(r.sim.speed)))); }
  // handbrake
  r = rig(def); r.reach(18); const h0 = r.sim.heading;
  for (let i = 0; i < 90; i++) r.step({ steer: 1, handbrake: i < 50 });
  let turned = r.sim.heading - h0; if (turned < -Math.PI) turned += 2 * Math.PI;
  rows.push(`| ${def.brand} ${def.model} | ${def.class} | ${def.drivetrain.toUpperCase()} | ${def.mass} | ${t100.toFixed(1)} s | ${(top * 3.6).toFixed(0)} km/h | ${brake.toFixed(1)} m | ${g.toFixed(2)} g | ${(slip * 57.3).toFixed(0)}° | ${(turned * 57.3).toFixed(0)}° | ${def.traction} / ${def.stability} |`);
}
console.log('| Car | Class | Drive | Mass (kg) | 0–100 km/h | Top speed | 100–0 km/h | Cornering (20 m/s) | Power-on slide | Handbrake turn | Traction / stability |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) console.log(r);
