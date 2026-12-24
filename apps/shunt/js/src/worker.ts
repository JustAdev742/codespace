/**
 * The same world, run in a Web Worker: the page only draws, and a pile-up cannot make it stutter.
 *
 * ```ts
 * const world = await createWorkerWorld();
 * world.addGround();
 * const car = await world.addVehicle(await fetch('sedan.json').then(r => r.text()));
 * function frame(dt) { car.controls.throttle = 1; world.step(dt); mesh.position.copy(car.position); }
 * ```
 *
 * `step()` returns at once. The new states appear on their own when the worker is done, normally before the next frame, so what
 * you see is one frame older than in a world on the page. Whatever asks a question returns a promise.
 */
import { State } from './layout';
import { VehicleState, type Heaps } from './state';
import type { World } from './index';
import { RutMap, type RutTiles } from './ruts';
import { Frame as AxesFrame, VehicleFileError, q4, v3, type Axes, type Belt, type BodyOptions, type Damage, type Deforming, type InputDevice, type Member, type MeshData, type ModelMesh, type Quat, type RayHit, type Surface, type SurfaceName, type Vec3 } from './types';
import type { Added, Answer, Call, Frame, RemoteOptions, StepInput } from './protocol';
export type { RemoteOptions } from './protocol';

/** Starts the worker and loads the physics in it. Takes the options of `loadShunt` and `createWorld`. Pass your own `worker` if your bundler needs to see its URL. */
export async function createWorkerWorld(options: RemoteOptions & { worker?: Worker } = {}): Promise<RemoteWorld> {
  const { worker, ...rest } = options, w = new RemoteWorld(worker ?? new Worker(new URL('./worker-entry.js', import.meta.url), { type: 'module', name: 'shunt' }), rest.axes ?? 'y-up');
  if (rest.wasmFolder) rest.wasmFolder = new URL(rest.wasmFolder, globalThis.location?.href).href;
  try { (w as { threads: number }).threads = await w.ask<number>('load', rest); } catch (e) { w.dispose(); throw e; } return w;
}

export class RemoteWorld {
  readonly vehicles: RemoteVehicle[] = []; readonly bodies: RemoteBody[] = [];
  /** Threads that step the cars. */
  readonly threads: number = 1;
  /** Simulated time of the states you see [s]. */
  time = 0;
  /** Called whenever new states have arrived. */
  onUpdate: (() => void) | null = null;
  /** Problems with calls that have no answer, such as addMesh with a bad index. By default they are thrown where the browser reports uncaught errors. */
  onError: (e: Error) => void = e => { setTimeout(() => { throw e; }); };
  /** @internal */ readonly axes: AxesFrame; /** @internal */ readonly meshes = new Map<number, { take(data: ArrayBuffer, torn: boolean): void }>();
  private calls = new Map<number, { done(x: unknown): void; fail(e: Error): void }>(); private last = 0; private keys = 0; private busy = false; private owed = 0; private spare: ArrayBuffer[] = [];

  /** @internal */ constructor(private readonly worker: Worker, axes: Axes) {
    this.axes = new AxesFrame(axes); worker.onmessage = e => ('frame' in e.data ? this.take(e.data) : this.answer(e.data));
    worker.onerror = e => { const x = new Error('The physics worker did not start: ' + (e.message || 'its script could not be loaded')); for (const c of this.calls.values()) c.fail(x); this.calls.clear(); };
  }
  /** Stops the worker. */
  dispose(): void { this.worker.terminate(); const x = new Error('this world has been disposed of'); for (const c of this.calls.values()) c.fail(x); this.calls.clear(); }

  /** @internal */ tell(op: string, ...args: unknown[]): void { this.worker.postMessage({ call: 0, op, args } satisfies Call); }
  /** @internal */ ask<T>(op: string, ...args: unknown[]): Promise<T> { const call = ++this.last; return new Promise<T>((done, fail) => { this.calls.set(call, { done: done as (x: unknown) => void, fail }); this.worker.postMessage({ call, op, args } satisfies Call); }); }
  private answer(a: Answer): void {
    const error = a.problems ? new VehicleFileError(a.problems) : a.error ? new Error(a.error) : null, c = this.calls.get(a.call); this.calls.delete(a.call);
    if (!c) { if (error) this.onError(error); } else if (error) c.fail(error); else c.done(a.result);
  }
  private take(f: Frame): void {
    const m: Heaps = { HEAPF32: new Float32Array(f.states), HEAPF64: new Float64Array(f.states), HEAP32: new Int32Array(f.states) }; this.time = f.time;
    f.ids.forEach((id, i) => this.vehicles.find(v => v.id === id)?.read(m, i * State.size, this.axes, this.vehicles)); this.spare.push(f.states);
    for (const p of f.impulses) this.bodies.find(b => b.key === p.key)?.add(p.impulse, p.angularImpulse);
    for (const d of f.meshes) { this.meshes.get(d.key)?.take(d.data, d.torn); this.spare.push(d.data); }
    this.busy = false; this.onUpdate?.(); if (this.owed > 0) this.send();
  }
  private send(fixed = 0): void {
    const s: StepInput = { seconds: fixed || this.owed, fixed: fixed > 0, spare: this.spare, bodies: [], drivers: this.vehicles.map(v => ({ id: v.id, controls: { ...v.controls }, assists: { ...v.assists } })) };
    for (const b of this.bodies) if (b.pose) { s.bodies.push({ key: b.key, ...b.pose }); b.pose = null; }
    this.worker.postMessage({ call: 0, op: 'step', args: [s] } satisfies Call, this.spare); this.spare = []; this.busy = true; if (!fixed) this.owed = 0;
  }

  /** Goes forward by a frame of any length. If the worker is still at the last one, the time is added to the next. */
  step(seconds: number): void { if (!(seconds > 0)) return; this.owed += seconds; if (!this.busy) this.send(); }
  /** Goes forward by an exact number of fixed steps, whatever else is still under way (for tests and replays). Resolves when the states are there. */
  async stepFixed(steps: number): Promise<void> { this.send(steps); await this.ask('hash'); }

  addGround(...a: Parameters<World['addGround']>): void { this.tell('addGround', ...a); }
  /** See `World.addMesh`. The arrays are copied. */
  addMesh(...a: Parameters<World['addMesh']>): number { this.tell('addMesh', ++this.keys, ...a); return this.keys; }
  addHeightfield(...a: Parameters<World['addHeightfield']>): number { this.tell('addHeightfield', ++this.keys, ...a); return this.keys; }
  removeMesh(id: number): void { this.tell('removeMesh', id); }
  removeHeightfield(id: number): void { this.tell('removeHeightfield', id); }
  /** See `World.setSurface`. */
  setSurface(name: SurfaceName, values: Partial<Surface>, like: SurfaceName = 'asphalt'): number { this.tell('setSurface', name, values, like); return this.axes.surfaceSlot(name); }
  /** See `World.rutMap`. The depths arrive a frame or two after the wheel. */
  rutMap(o: { corner: Vec3; nx: number; ny: number }): RutMap {
    let news: RutTiles | null = null, asked = false;
    return new RutMap(this.axes, o.corner, o.nx, o.ny, (since, epoch) => { const r = news; news = null; if (!r && !asked) { asked = true; this.ask<RutTiles>('ruts', since, epoch).then(x => { news = x; asked = false; }, () => { asked = false; }); } return r; });
  }
  clearRuts(): void { this.tell('clearRuts'); }
  setGravity(g: Vec3): void { this.tell('setGravity', plain(g)); }
  setAir(wind: Vec3, density?: number, temperatureC?: number): void { this.tell('setAir', plain(wind), density, temperatureC); }
  addBody(o: BodyOptions): RemoteBody { const b = new RemoteBody(this, ++this.keys); this.bodies.push(b); this.tell('addBody', b.key, o.halfExtents ? { ...o, halfExtents: plain(o.halfExtents) } : o); return b; }
  /** Rejects with VehicleFileError if the file has problems. */
  async addVehicle(file: string | object, o: { position?: Vec3; rotation?: Quat; device?: InputDevice } = {}): Promise<RemoteVehicle> {
    const a = await this.ask<Added>('addVehicle', typeof file === 'string' ? file : JSON.stringify(file), { position: o.position && plain(o.position), rotation: o.rotation && turn(o.rotation), device: o.device });
    const v = new RemoteVehicle(this, a); if (o.position) Object.assign(v.position, plain(o.position)); if (o.rotation) Object.assign(v.rotation, turn(o.rotation)); if (o.device) v.controls.device = o.device; this.vehicles.push(v); return v;
  }
  describe(file: string | object): Promise<string> { return this.ask('describe', typeof file === 'string' ? file : JSON.stringify(file)); }
  raycast(from: Vec3, to: Vec3): Promise<RayHit | null> { return this.ask('raycast', plain(from), plain(to)); }
  hash(): Promise<string> { return this.ask('hash'); }
  save(): Promise<Uint8Array> { return this.ask('save'); }
  restore(state: Uint8Array): Promise<void> { return this.ask('restore', state); }
  /** @internal */ key(): number { return ++this.keys; }
}
// Vectors of a game engine are full of things that cannot be sent.
const plain = (v: Vec3): Vec3 => ({ x: v.x, y: v.y, z: v.z }), turn = (q: Quat): Quat => ({ x: q.x, y: q.y, z: q.z, w: q.w });

export class RemoteVehicle extends VehicleState {
  /** @internal */ constructor(private readonly w: RemoteWorld, private readonly a: Added) { super(a.id, a.info); }
  /** A generated body to render if you have no car model. Vertices are relative to `position`/`rotation`. */
  bodyMesh(): MeshData { return this.a.body; }
  /** The generated wheel. Its axle is the car's left-right axis with the outside face to the left. */
  wheelMesh(wheel: number): MeshData { return this.a.wheels[wheel]; }
  shoeMesh(): MeshData | null { return this.a.shoe; }
  belts(): Belt[] { return this.a.belts.map((m, side) => new RemoteBelt(this.w, this.id, side, m)); }
  /** The generated body, bent with the car. */
  deformBody(): RemoteMesh { return new RemoteMesh(this.w, this.id, this.a.body, null); }
  /** Your own car model, bent with the car. The normals follow with the first answer of the worker. */
  deform(mesh: ModelMesh): RemoteMesh { const own = { positions: Float32Array.from(mesh.positions), indices: Uint32Array.from(mesh.indices), panels: mesh.panels ? Array.from(mesh.panels) : undefined }; return new RemoteMesh(this.w, this.id, own, own); }
  /** Puts the car somewhere, undamaged, optionally already moving. */
  place(position: Vec3, rotation: Quat = q4(), velocity: Vec3 = v3()): void { this.w.tell('place', this.id, plain(position), turn(rotation), plain(velocity)); }
  damage(): Promise<Damage> { return this.w.ask('damage', this.id); }
  members(): Promise<Member[]> { return this.w.ask('members', this.id); }
  tow(trailer: RemoteVehicle, bring = true): Promise<boolean> { return this.w.ask('tow', this.id, trailer.id, bring); }
  uncouple(now = false): void { this.w.tell('uncouple', this.id, now); }
  cutTire(wheel: number): void { this.w.tell('cutTire', this.id, wheel); }
  addForce(force: Vec3, point: Vec3): void { this.w.tell('addForce', this.id, plain(force), plain(point)); }
  setDetail(level: 'full' | 'standard' | 'traffic'): void { this.w.tell('setDetail', this.id, level); }
  remove(): void { const i = this.w.vehicles.indexOf(this); if (i < 0) return; this.w.vehicles.splice(i, 1); this.w.tell('remove', this.id); }
}

/** A mesh that follows its car. The arrays are refilled whenever the worker has sent a new shape. */
export class RemoteMesh implements Deforming {
  readonly positions: Float32Array; readonly normals: Float32Array; readonly indices: Uint32Array; readonly wear: Float32Array; private readonly key: number; private news: 'same' | 'moved' | 'torn' = 'same';
  /** @internal */ constructor(private readonly w: RemoteWorld, id: number, from: { positions: Float32Array; normals?: Float32Array; indices: Uint32Array }, mesh: ModelMesh | null) {
    this.positions = from.positions.slice(); this.normals = from.normals?.slice() ?? new Float32Array(this.positions.length); this.indices = from.indices.slice(); this.wear = new Float32Array(this.positions.length / 3); this.key = w.key(); w.meshes.set(this.key, this);
    w.ask<{ positions: Float32Array; normals: Float32Array; indices: Uint32Array }>('fit', id, this.key, mesh).then(m => { if (this.news !== 'same') return; this.positions.set(m.positions); this.normals.set(m.normals); this.indices.set(m.indices); this.news = 'torn'; }, w.onError);
  }
  /** @internal */ take(data: ArrayBuffer, torn: boolean): void {
    const n = this.positions.length; this.positions.set(new Float32Array(data, 0, n)); this.normals.set(new Float32Array(data, 4 * n, n)); this.wear.set(new Float32Array(data, 8 * n, n / 3)); if (torn) this.indices.set(new Uint32Array(data, 8 * n + (4 * n) / 3));
    if (torn || this.news === 'same') this.news = torn ? 'torn' : 'moved';
  }
  update(): 'same' | 'moved' | 'torn' { const n = this.news; this.news = 'same'; return n; }
  dispose(): void { if (this.w.meshes.delete(this.key)) this.w.tell('unfit', this.key); }
}

/** One belt of a tracked vehicle, with the shoes where the last states had them. */
export class RemoteBelt implements Belt {
  readonly matrices: Float32Array; private readonly key: number; private count: number;
  /** @internal */ constructor(private readonly w: RemoteWorld, id: number, side: number, matrices: Float32Array) { this.matrices = matrices.slice(); this.count = matrices.length / 16; this.key = w.key(); w.meshes.set(this.key, this); w.tell('belt', id, side, this.key); }
  /** @internal */ take(data: ArrayBuffer, gone: boolean): void { this.count = gone ? 0 : this.matrices.length / 16; if (!gone) this.matrices.set(new Float32Array(data)); }
  update(): number { return this.count; }
  dispose(): void { if (this.w.meshes.delete(this.key)) this.w.tell('unfit', this.key); }
}

/** A moving object of your physics engine. Its pose goes out with the next step(), the cars' impulses come back with the states. */
export class RemoteBody {
  /** @internal */ pose: Omit<StepInput['bodies'][number], 'key'> | null = null; private p = v3(); private a = v3();
  /** @internal */ constructor(private readonly w: RemoteWorld, /** @internal */ readonly key: number) {}
  set(position: Vec3, rotation: Quat, velocity: Vec3, angularVelocity: Vec3): void { this.pose = { position: plain(position), rotation: turn(rotation), velocity: plain(velocity), angularVelocity: plain(angularVelocity) }; }
  /** @internal */ add(p: Vec3, a: Vec3): void { this.p.x += p.x; this.p.y += p.y; this.p.z += p.z; this.a.x += a.x; this.a.y += a.y; this.a.z += a.z; }
  /** Impulses [N s, N m s about the centre] the cars gave this body since the last call. */
  takeImpulse(): { impulse: Vec3; angularImpulse: Vec3 } { const r = { impulse: this.p, angularImpulse: this.a }; this.p = v3(); this.a = v3(); return r; }
  remove(): void { const i = this.w.bodies.indexOf(this); if (i < 0) return; this.w.bodies.splice(i, 1); this.w.tell('removeBody', this.key); }
}
