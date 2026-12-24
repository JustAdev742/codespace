// Runs in the worker: an ordinary world, driven by messages from remote.ts.
import { loadShunt, type BeltPoses, type Body, type DeformingMesh, type Vehicle, type World } from './index';
import { VehicleFileError, type BodyOptions, type ModelMesh, type Quat, type Vec3 } from './types';
import type { Added, Answer, Call, Frame, RemoteOptions, StepInput } from './protocol';

const port = globalThis as unknown as { postMessage(m: unknown, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<Call>) => void) | null };
let world: World; const ground = new Map<number, number>(), bodies = new Map<number, Body>(), meshes = new Map<number, { car: Vehicle; mesh: DeformingMesh }>(), belts = new Map<number, { car: Vehicle; belt: BeltPoses }>(), spare: ArrayBuffer[] = [];
const car = (id: number): Vehicle => { const v = world.vehicles.find(x => x.id === id); if (!v) throw new Error('this vehicle has been removed'); return v; };
/** A buffer of exactly this size, used again if one has come back. */
const buffer = (size: number): ArrayBuffer => { const i = spare.findIndex(b => b.byteLength === size); return i < 0 ? new ArrayBuffer(size) : spare.splice(i, 1)[0]; };

function frame(steps: number): void {
  const raw = world.rawStates(), states = buffer(raw.length), out: Frame = { frame: true, steps, time: world.time, ids: world.vehicles.map(v => v.id), states, impulses: [], meshes: [] }, transfer: Transferable[] = [states];
  new Uint8Array(states).set(raw);
  for (const [key, b] of bodies) { const { impulse: p, angularImpulse: a } = b.takeImpulse(); if (p.x || p.y || p.z || a.x || a.y || a.z) out.impulses.push({ key, impulse: { ...p }, angularImpulse: { ...a } }); }
  for (const [key, { mesh }] of meshes) {
    const what = mesh.update(); if (what === 'same') continue; const n = mesh.positions.length, torn = what === 'torn', data = buffer(4 * (2 * n + n / 3 + (torn ? mesh.indices.length : 0))), f = new Float32Array(data, 0, 2 * n + n / 3);
    f.set(mesh.positions); f.set(mesh.normals, n); f.set(mesh.wear, 2 * n); if (torn) new Uint32Array(data, 8 * n + (4 * n) / 3).set(mesh.indices); out.meshes.push({ key, torn, data }); transfer.push(data);
  }
  for (const [key, { belt }] of belts) {
    const n = belt.update(), data = buffer(n ? belt.matrices.byteLength : 0); if (n) new Float32Array(data).set(belt.matrices); out.meshes.push({ key, torn: !n, data }); transfer.push(data);
  }
  spare.length = 0; port.postMessage(out, transfer);
}

const table: Record<string, (...a: never[]) => unknown> = {
  async load(o: RemoteOptions) { const s = await loadShunt(o); world = s.createWorld(o); return s.threads; },
  addGround: (...a: Parameters<World['addGround']>) => world.addGround(...a),
  addMesh: (key: number, ...a: Parameters<World['addMesh']>) => void ground.set(key, world.addMesh(...a)),
  addHeightfield: (key: number, ...a: Parameters<World['addHeightfield']>) => void ground.set(key, world.addHeightfield(...a)),
  removeMesh: (key: number) => { world.removeMesh(ground.get(key) ?? -1); ground.delete(key); },
  removeHeightfield: (key: number) => { world.removeHeightfield(ground.get(key) ?? -1); ground.delete(key); },
  setSurface: (...a: Parameters<World['setSurface']>) => world.setSurface(...a),
  ruts: (since: number, epoch: number) => world.ruts(since, epoch),
  clearRuts: () => world.clearRuts(),
  setGravity: (g: Vec3) => world.setGravity(g),
  setAir: (...a: Parameters<World['setAir']>) => world.setAir(...a),
  raycast: (a: Vec3, b: Vec3) => world.raycast(a, b),
  describe: (file: string) => world.describe(file),
  hash: () => world.hash(),
  save: () => world.save(),
  restore: (s: Uint8Array) => { world.restore(s); frame(0); },
  addBody: (key: number, o: BodyOptions) => void bodies.set(key, world.addBody(o)),
  removeBody: (key: number) => { bodies.get(key)?.remove(); bodies.delete(key); },
  addVehicle(...a: Parameters<World['addVehicle']>): Added { const v = world.addVehicle(...a); return { id: v.id, info: v.info, body: v.bodyMesh(), wheels: v.wheels.map((_, i) => v.wheelMesh(i)), shoe: v.shoeMesh(), belts: v.belts().map(b => b.matrices) }; },
  belt: (id: number, side: number, key: number) => { const v = car(id), belt = v.belts()[side]; if (belt) belts.set(key, { car: v, belt }); },
  remove: (id: number) => { for (const [key, m] of meshes) if (m.car.id === id) { m.mesh.dispose(); meshes.delete(key); } for (const [key, b] of belts) if (b.car.id === id) belts.delete(key); car(id).remove(); },
  place: (id: number, p: Vec3, r: Quat, v: Vec3) => { car(id).place(p, r, v); frame(0); },
  tow: (id: number, trailer: number, bring: boolean) => { const ok = car(id).tow(car(trailer), bring); frame(0); return ok; },
  uncouple: (id: number, now: boolean) => car(id).uncouple(now),
  cutTire: (id: number, wheel: number) => car(id).cutTire(wheel),
  addForce: (id: number, f: Vec3, at: Vec3) => car(id).addForce(f, at),
  setDetail: (id: number, level: 'full' | 'standard' | 'traffic') => car(id).setDetail(level),
  damage: (id: number) => car(id).damage(),
  members: (id: number) => car(id).members(),
  fit: (id: number, key: number, mesh: ModelMesh | null) => { const v = car(id), m = mesh ? v.deform(mesh) : v.deformBody(); meshes.set(key, { car: v, mesh: m }); m.update(-1, true); return { positions: m.positions.slice(), normals: m.normals.slice(), indices: m.indices.slice() }; },
  unfit: (key: number) => { meshes.get(key)?.mesh.dispose(); meshes.delete(key); belts.delete(key); },
  step(s: StepInput) {
    spare.push(...s.spare); for (const d of s.drivers) { const v = world.vehicles.find(x => x.id === d.id); if (v) { Object.assign(v.controls, d.controls); Object.assign(v.assists, d.assists); } }
    for (const b of s.bodies) bodies.get(b.key)?.set(b.position, b.rotation, b.velocity, b.angularVelocity);
    if (s.fixed) world.stepFixed(s.seconds); frame(s.fixed ? s.seconds : world.step(s.seconds));
  },
};
// One message after the other, also while the module is still loading.
let line: Promise<void> = Promise.resolve();
port.onmessage = e => {
  const { call, op, args } = e.data;
  line = line.then(async () => {
    const a: Answer = { call }; try { a.result = await table[op](...(args as never[])); } catch (x) { a.error = (x as Error).message; if (x instanceof VehicleFileError) a.problems = x.problems; }
    if (call || a.error) port.postMessage(a);
  });
};
