/**
 * Shunt vehicle physics for the browser.
 *
 * ```ts
 * const shunt = await loadShunt();
 * const world = shunt.createWorld();
 * world.addGround();
 * const car = world.addVehicle(await fetch('sedan.json').then(r => r.text()));
 * function frame(dt) { car.controls.throttle = 1; world.step(dt); mesh.position.copy(car.position); }
 * ```
 *
 * Positions and rotations are plain `{x,y,z}` / `{x,y,z,w}` objects in the axes
 * you choose with `axes`: three.js (`'y-up'`, the default), Babylon.js
 * (`'y-up-left'`) or the core's own (`'z-up'`). Everything is SI: metres,
 * kilograms, seconds, radians. A vehicle's forward is always +x, its up is the
 * world's up and its left is -z in three.js, +z in Babylon.js.
 */
import { ABI, Info, State, Wheel, Damage as DamageLayout, Member as MemberLayout } from './layout';

export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }
export type Axes = 'y-up' | 'y-up-left' | 'z-up';

export const surfaces = ['asphalt', 'asphalt-wet', 'concrete', 'gravel', 'dirt', 'mud', 'sand', 'grass', 'snow', 'ice', 'metal', 'rumble'] as const;
export type SurfaceName = (typeof surfaces)[number];
export type InputDevice = 'keyboard' | 'gamepad' | 'wheel';

/** What the player is doing. Change the fields at any time; they are read on the next step. */
export interface Controls {
  /** -1 full right .. +1 full left */
  steer: number;
  throttle: number; brake: number; handbrake: number; clutch: number;
  /** Automatic shifting: 1 drive, 0 neutral, -1 reverse. Manual shifting: the gear wanted. */
  gear: number;
  /** How `steer` and the pedals are shaped. A real wheel is passed straight through. */
  device: InputDevice;
  ignition: boolean;
}
/** Electronic and driving aids, 0 (off) to 1 (full). None of them changes the tire physics. */
export interface Assists {
  abs: number; traction: number; stability: number;
  /** Limits key and stick steering to what the front tires can use. */
  steering: number;
  /** Adds steering into a slide for key and stick players. */
  countersteer: number;
  autoGears: boolean; autoClutch: boolean; autoReverse: boolean;
}
export interface WheelState {
  position: Vec3; rotation: Quat;
  /** Rotation without the spin, for what the wheel turns on: parts `fork` and `arm` of a motorcycle's wheel mesh. */
  mount: Quat;
  load: number; forceLong: number; forceLat: number; aligningTorque: number;
  slipRatio: number; slipAngle: number; slideSpeed: number; slidePower: number;
  spin: number; suspension: number;
  /** Contact patch position (world) and ground normal. */
  contact: Vec3; normal: Vec3;
  treadTemp: number; coreTemp: number; pressure: number; wear: number; brakeTemp: number;
  onGround: boolean; surface: SurfaceName; flat: boolean;
}
export interface VehicleInfo {
  name: string; wheels: number; gears: number; mass: number; wheelbase: number; length: number; width: number; height: number;
  /** Bounds and centre of mass relative to the vehicle origin (on the ground under the front axle). */
  boundsMin: Vec3; boundsMax: Vec3; centreOfMass: Vec3;
  redline: number; idle: number; steerLock: number; steeringRatio: number;
  wheel: { radius: number; width: number; rimRadius: number; position: Vec3 }[];
  engine: 'none' | 'petrol' | 'electric'; gearbox: 'manual' | 'automatic' | 'dual-clutch' | 'cvt' | 'direct';
}
/** Triangles ready for a renderer, in your axes. `parts` are separate panels and materials of one index buffer. */
export interface MeshData { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array; parts: MeshPart[] }
export const materials = ['paint', 'trim', 'glass', 'chrome', 'headlight', 'taillight', 'grille', 'interior', 'underbody', 'plate', 'indicator', 'frame', 'structure', 'engine', 'cargo', 'suit'] as const;
export const panels = ['shell', 'bonnet', 'boot', 'door-fl', 'door-fr', 'door-rl', 'door-rr', 'bumper-front', 'bumper-rear', 'fender-l', 'fender-r', 'quarter-l', 'quarter-r', 'roof', 'windscreen', 'rear-glass', 'glass-fl', 'glass-fr', 'glass-rl', 'glass-rr', 'headlight-l', 'headlight-r', 'taillight-l', 'taillight-r', 'mirror-l', 'mirror-r', 'cabin', 'bed'] as const;
export type PanelName = (typeof panels)[number];
export interface MeshPart { name: string; panel: PanelName; material: (typeof materials)[number]; firstVertex: number; vertexCount: number; firstIndex: number; indexCount: number }
/** A part that holds the car together; `load` is the share of what it carries before it bends for good. */
export interface Member { from: Vec3; to: Vec3; width: number; height: number; load: number; kind: 'frame' | 'arm' | 'spring' | 'bar'; wheel: number; broken: boolean }
const memberKinds = ['frame', 'arm', 'spring', 'bar'] as const;
export interface Damage {
  /** Panels that are hanging loose, glass and lamps that are broken, and panels that have been torn off. */
  loose: PanelName[]; broken: PanelName[]; detached: PanelName[];
  /** Energy absorbed by bending and tearing [J]. */
  energy: number;
  /** Hole in the radiator, 0 to 1, and the share of the coolant that is left. */
  radiator: number; coolant: number;
  /** 1 sound, 0 dead. */
  engine: number;
  /** Per wheel. */
  shaftBroken: boolean[]; wheelOff: boolean[]; tirePunctured: boolean[];
  /** Drag area in the present shape [m^2]. */
  dragArea: number;
}
export interface RayHit { fraction: number; point: Vec3; normal: Vec3; surface: SurfaceName }
export interface BodyOptions { shape: 'box' | 'sphere' | 'cylinder'; halfExtents?: Vec3; radius?: number; halfHeight?: number; mass: number; friction?: number; surface?: SurfaceName }

/** Thrown for a bad vehicle file. `problems` has one entry per field to fix. */
export class VehicleFileError extends Error {
  constructor(public readonly problems: string[]) { super('Vehicle file has problems:\n  ' + problems.join('\n  ')); this.name = 'VehicleFileError'; }
}

type Module = Record<string, (...a: number[]) => number> & { HEAPU8: Uint8Array; HEAPF32: Float32Array; HEAPF64: Float64Array; HEAP32: Int32Array; HEAPU32: Uint32Array };

export interface LoadOptions {
  /** Where shunt.wasm is served from, if your bundler does not place it next to the module. */
  wasmUrl?: string | URL;
}
export interface WorldOptions { stepHz?: number; maxStepsPerFrame?: number; maxVehicles?: number; axes?: Axes }

export async function loadShunt(options: LoadOptions = {}): Promise<Shunt> {
  // @ts-ignore built by Emscripten and copied next to this file
  const factory = (await import('./shunt.mjs')).default;
  const m: Module = await factory(options.wasmUrl ? { locateFile: () => String(options.wasmUrl) } : {});
  if (m._sh_abi_version() !== ABI) throw new Error('shunt.wasm does not match this version of the wrapper');
  return new Shunt(m);
}

export class Shunt {
  /** @internal */ constructor(readonly module: Module) {}
  createWorld(options: WorldOptions = {}): World { return new World(this.module, options); }
}

const enc = new TextEncoder(), dec = new TextDecoder();
const v3 = (): Vec3 => ({ x: 0, y: 0, z: 0 });
const q4 = (): Quat => ({ x: 0, y: 0, z: 0, w: 1 });

/** Moves vectors and rotations between the host's axes and the core's (z up). */
class Frame {
  constructor(readonly axes: Axes) {}
  toCore(v: Vec3): [number, number, number] { return this.axes === 'z-up' ? [v.x, v.y, v.z] : this.axes === 'y-up' ? [v.x, -v.z, v.y] : [v.x, v.z, v.y]; }
  fromCore(o: Vec3, x: number, y: number, z: number): Vec3 { if (this.axes === 'z-up') { o.x = x; o.y = y; o.z = z; } else if (this.axes === 'y-up') { o.x = x; o.y = z; o.z = -y; } else { o.x = x; o.y = z; o.z = y; } return o; }
  // A mirrored frame reverses the sense of rotation, so the vector part changes sign.
  quatToCore(q: Quat): [number, number, number, number] { const [x, y, z] = this.toCore(q); return this.axes === 'y-up-left' ? [-x, -y, -z, q.w] : [x, y, z, q.w]; }
  quatFromCore(o: Quat, x: number, y: number, z: number, w: number): Quat { this.fromCore(o, x, y, z); if (this.axes === 'y-up-left') { o.x = -o.x; o.y = -o.y; o.z = -o.z; } o.w = w; return o; }
}

export class World {
  /** @internal */ readonly frame: Frame;
  /** @internal */ readonly ptr: number;
  readonly vehicles: Vehicle[] = [];
  readonly bodies: Body[] = [];
  private readonly scratch: number;
  /** @internal */ get axesId(): number { return this.frame.axes === 'z-up' ? 0 : this.frame.axes === 'y-up' ? 1 : 2; }
  private types = new Map<string, number>();
  private ids = 0; private states = 0; private capacity = 0;

  /** @internal */ constructor(/** @internal */ readonly m: Module, o: WorldOptions) {
    this.frame = new Frame(o.axes ?? 'y-up');
    this.ptr = m._shw_world_create(o.stepHz ?? 400, o.maxStepsPerFrame ?? 0, o.maxVehicles ?? 0);
    this.scratch = m._malloc(8192);
  }
  dispose(): void { for (const v of [...this.vehicles]) v.remove(); for (const t of this.types.values()) this.m._sh_vehicle_type_destroy(this.ptr, t); this.m._sh_world_destroy(this.ptr); this.m._free(this.scratch); if (this.ids) { this.m._free(this.ids); this.m._free(this.states); } }

  // ---- memory helpers
  /** @internal */ d3(v: Vec3, slot = 0): number { const p = this.scratch + slot * 32, a = this.frame.toCore(v); this.m.HEAPF64.set(a, p >> 3); return p; }
  /** @internal */ f3(v: Vec3, slot = 0): number { const p = this.scratch + slot * 32, a = this.frame.toCore(v); this.m.HEAPF32.set(a, p >> 2); return p; }
  /** @internal */ q(v: Quat, slot = 0): number { const p = this.scratch + slot * 32; this.m.HEAPF32.set(this.frame.quatToCore(v), p >> 2); return p; }
  /** @internal */ at(slot: number): number { return this.scratch + slot * 32; }
  /** @internal */ copyIn(a: ArrayLike<number>, kind: 'f' | 'i' | 'b'): number {
    const p = this.m._malloc(a.length * (kind === 'b' ? 1 : 4));
    if (kind === 'f') this.m.HEAPF32.set(a, p >> 2); else if (kind === 'i') this.m.HEAP32.set(a, p >> 2); else this.m.HEAPU8.set(a, p);
    return p;
  }
  private vertices(a: ArrayLike<number>): Float32Array { const out = new Float32Array(a.length); for (let i = 0; i + 2 < a.length; i += 3) out.set(this.frame.toCore({ x: a[i], y: a[i + 1], z: a[i + 2] }), i); return out; }

  // ---- static world
  /** Flat ground at height 0, `size` metres across. */
  addGround(surface: SurfaceName = 'asphalt', size = 2000): void {
    const h = size / 2, corner = (x: number, y: number) => this.frame.fromCore(v3(), x, y, 0), c = [corner(-h, -h), corner(h, -h), corner(h, h), corner(-h, h)];
    this.addMesh({ positions: c.flatMap(p => [p.x, p.y, p.z]), indices: this.frame.axes === 'y-up-left' ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3], surface });
  }
  /**
   * Copies a static triangle mesh into the physics world. Triangles face the side your
   * renderer draws (counter-clockwise in three.js, clockwise in Babylon.js).
   * `surfaces` gives one surface per triangle; otherwise `surface` is used throughout.
   */
  addMesh(o: { positions: ArrayLike<number>; indices?: ArrayLike<number>; surfaces?: ArrayLike<number>; surface?: SurfaceName; origin?: Vec3 }): number {
    const v = this.vertices(o.positions), n = v.length / 3; let idx = o.indices ? Int32Array.from(o.indices) : Int32Array.from({ length: n }, (_, i) => i);
    if (this.frame.axes === 'y-up-left') for (let i = 0; i + 2 < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    const pv = this.copyIn(v, 'f'), pi = this.copyIn(idx, 'i'), ps = o.surfaces ? this.copyIn(o.surfaces, 'b') : 0;
    const id = this.m._sh_world_add_mesh(this.ptr, this.d3(o.origin ?? v3()), pv, n, pi, idx.length / 3, ps, surfaces.indexOf(o.surface ?? 'asphalt'));
    this.m._free(pv); this.m._free(pi); if (ps) this.m._free(ps);
    if (id < 0) throw new Error('addMesh: the mesh is empty or an index is out of range');
    return id;
  }
  /**
   * Terrain in the core's layout: `nx` samples along world x and `ny` along the vehicle's left
   * (-z in three.js), x fastest. `origin` is the corner of sample 0. Much cheaper than a mesh.
   */
  addHeightfield(o: { nx: number; ny: number; cell: number; heights: ArrayLike<number>; surfaces?: ArrayLike<number>; surface?: SurfaceName; origin?: Vec3 }): number {
    if (o.heights.length !== o.nx * o.ny) throw new Error(`addHeightfield: expected ${o.nx * o.ny} heights, got ${o.heights.length}`);
    const ph = this.copyIn(o.heights, 'f'), ps = o.surfaces ? this.copyIn(o.surfaces, 'b') : 0;
    const id = (this.m._sh_world_add_heightfield as (...a: number[]) => number)(this.ptr, this.d3(o.origin ?? v3()), o.nx, o.ny, o.cell, ph, ps, surfaces.indexOf(o.surface ?? 'grass'));
    this.m._free(ph); if (ps) this.m._free(ps); return id;
  }
  setGravity(g: Vec3): void { this.m._sh_world_set_gravity(this.ptr, ...this.frame.toCore(g)); }
  setAir(wind: Vec3, density = 1.204, temperatureC = 20): void { this.m._sh_world_set_air(this.ptr, ...this.frame.toCore(wind), density, temperatureC); }

  // ---- moving bodies from your own physics engine
  addBody(o: BodyOptions): Body { const b = new Body(this, o); this.bodies.push(b); return b; }

  // ---- vehicles
  /** Adds a vehicle from a vehicle file (text or object). Throws VehicleFileError if the file has problems. */
  addVehicle(file: string | object, o: { position?: Vec3; rotation?: Quat; device?: InputDevice } = {}): Vehicle {
    const text = typeof file === 'string' ? file : JSON.stringify(file); let type = this.types.get(text);
    if (!type) {
      const b = enc.encode(text), p = this.m._malloc(b.length + 1); this.m.HEAPU8.set(b, p);
      const err = this.at(8); type = this.m._sh_vehicle_type_create(this.ptr, p, b.length, err, 4096); this.m._free(p);
      if (!type) throw new VehicleFileError(this.cstr(err).trim().split('\n'));
      this.types.set(text, type);
    }
    const id = this.m._sh_vehicle_create(this.ptr, type, this.d3(o.position ?? v3(), 0), this.q(o.rotation ?? q4(), 1));
    if (id < 0) throw new Error('addVehicle: the world is full; raise maxVehicles');
    const v = new Vehicle(this, id, type, this.readInfo(type)); if (o.device) v.controls.device = o.device; this.vehicles.push(v); this.refresh(); return v;
  }
  /**
   * The vehicle file with every value filled in: defaults, and under "overrides" everything the engine generated (hardpoints, bushings,
   * tire and engine parameters, the crash structure). Copy what you want to change into your own file.
   */
  describe(file: string | object): string {
    const b = enc.encode(typeof file === 'string' ? file : JSON.stringify(file)), p = this.m._malloc(b.length + 1), err = this.at(8); this.m.HEAPU8.set(b, p);
    const n = this.m._sh_vehicle_describe(this.ptr, p, b.length, 0, 0, err, 4096); if (!n) { this.m._free(p); throw new VehicleFileError(this.cstr(err).trim().split('\n')); }
    const o = this.m._malloc(n + 1); this.m._sh_vehicle_describe(this.ptr, p, b.length, o, n + 1, err, 4096); const text = this.cstr(o); this.m._free(o); this.m._free(p); return text;
  }
  /** Advances by any frame time and refreshes every vehicle's state. Returns the fixed steps taken. */
  step(seconds: number): number { for (const v of this.vehicles) v.send(); const n = this.m._sh_world_step(this.ptr, seconds); this.refresh(); return n; }
  /** Advances an exact number of fixed steps (for tests and replays). */
  stepFixed(steps: number): void { for (const v of this.vehicles) v.send(); this.m._sh_world_step_fixed(this.ptr, steps); this.refresh(); }
  /** Re-reads vehicle states, e.g. after restore(). */
  refresh(): void {
    const n = this.vehicles.length; if (!n) return;
    if (n > this.capacity) { if (this.ids) { this.m._free(this.ids); this.m._free(this.states); } this.capacity = n * 2; this.ids = this.m._malloc(4 * this.capacity); this.states = this.m._malloc(State.size * this.capacity); }
    for (let i = 0; i < n; ++i) this.m.HEAP32[(this.ids >> 2) + i] = this.vehicles[i].id;
    this.m._shw_get_states(this.ptr, this.ids, n, this.states);
    for (let i = 0; i < n; ++i) this.vehicles[i].read(this.states + i * State.size);
  }
  /** @internal Counts restores and placements, after which a shape number can mean another shape. */ epoch = 0;
  get time(): number { return this.m._sh_world_time(this.ptr); }
  /** State hash: identical inputs give the same value on every platform. */
  hash(): string { const h = (x: number) => (x >>> 0).toString(16).padStart(8, '0'); return h(this.m._shw_hash_hi(this.ptr)) + h(this.m._shw_hash_lo(this.ptr)); }
  /** Copies the whole state, for rollback or replay. Pass the previous array to reuse it. */
  save(into?: Uint8Array): Uint8Array { const n = this.m._sh_world_snapshot_size(this.ptr), p = this.m._malloc(n); this.m._sh_world_save(this.ptr, p); const out = into && into.length === n ? into : new Uint8Array(n); out.set(this.m.HEAPU8.subarray(p, p + n)); this.m._free(p); return out; }
  restore(state: Uint8Array): void { const p = this.m._malloc(state.length); this.m.HEAPU8.set(state, p); const ok = this.m._sh_world_restore(this.ptr, p); ++this.epoch; this.m._free(p); if (!ok) throw new Error('restore: this snapshot was taken with different vehicles or bodies'); this.refresh(); }
  raycast(from: Vec3, to: Vec3): RayHit | null {
    const f = this.d3(from, 0), d = this.f3({ x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }, 1), o = this.at(2);
    if (!this.m._sh_world_raycast(this.ptr, f, d, o, o + 4, o + 16)) return null;
    const F = this.m.HEAPF32, t = F[o >> 2]; return { fraction: t, point: { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t }, normal: this.frame.fromCore(v3(), F[(o >> 2) + 1], F[(o >> 2) + 2], F[(o >> 2) + 3]), surface: surfaces[this.m.HEAP32[(o + 16) >> 2]] };
  }
  /** @internal */ mesh(p: number): MeshData {
    const I = this.m.HEAP32, b = p >> 2, nv = I[b + 5], ni = I[b + 6], np = I[b + 7], uv = I[b + 2] >> 2;
    const vecs = (a: number) => { const s = this.m.HEAPF32.subarray(a >> 2, (a >> 2) + 3 * nv), o = new Float32Array(3 * nv), t = v3(); for (let i = 0; i < 3 * nv; i += 3) { this.frame.fromCore(t, s[i], s[i + 1], s[i + 2]); o[i] = t.x; o[i + 1] = t.y; o[i + 2] = t.z; } return o; };
    const parts: MeshPart[] = []; for (let i = 0; i < np; ++i) { const q = I[b + 4] + i * 44, k = (q + 20) >> 2; parts.push({ name: this.cstr(q), panel: panels[I[k]], material: materials[I[k + 1]], firstVertex: I[k + 2], vertexCount: I[k + 3], firstIndex: I[k + 4], indexCount: I[k + 5] }); }
    return { positions: vecs(I[b]), normals: vecs(I[b + 1]), uvs: this.m.HEAPF32.slice(uv, uv + 2 * nv), indices: Uint32Array.from(I.subarray(I[b + 3] >> 2, (I[b + 3] >> 2) + ni)), parts };
  }
  /** @internal */ cstr(p: number): string { const H = this.m.HEAPU8; let e = p; while (H[e]) ++e; return dec.decode(H.slice(p, e)); }
  private readInfo(type: number): VehicleInfo {
    const p = this.m._malloc(Info.size); this.m._sh_vehicle_type_info(type, p); const F = this.m.HEAPF32, I = this.m.HEAP32, f = (o: number, i = 0) => F[((p + o) >> 2) + i], n = (o: number) => I[(p + o) >> 2];
    const vec = (o: number, i = 0) => this.frame.fromCore(v3(), f(o, i), f(o, i + 1), f(o, i + 2)), lo = vec(Info.bounds_min), hi = vec(Info.bounds_max);
    const info: VehicleInfo = {
      name: this.cstr(p + Info.name), wheels: n(Info.wheels), gears: n(Info.gears), mass: f(Info.mass), wheelbase: f(Info.wheelbase), length: f(Info.length), width: f(Info.width), height: f(Info.height),
      boundsMin: { x: Math.min(lo.x, hi.x), y: Math.min(lo.y, hi.y), z: Math.min(lo.z, hi.z) }, boundsMax: { x: Math.max(lo.x, hi.x), y: Math.max(lo.y, hi.y), z: Math.max(lo.z, hi.z) }, centreOfMass: vec(Info.centre_of_mass),
      redline: f(Info.redline), idle: f(Info.idle), steerLock: f(Info.steer_lock), steeringRatio: f(Info.steering_ratio), wheel: [],
      engine: (['none', 'petrol', 'electric'] as const)[n(Info.engine_kind)], gearbox: (['manual', 'automatic', 'dual-clutch', 'cvt', 'direct'] as const)[n(Info.gearbox_kind)],
    };
    for (let i = 0; i < info.wheels; ++i) info.wheel.push({ radius: f(Info.wheel_radius, i), width: f(Info.wheel_width, i), rimRadius: f(Info.rim_radius, i), position: vec(Info.wheel_position, 3 * i) });
    this.m._free(p); return info;
  }
}

export class Vehicle {
  /** Read on every step: assign to the fields. */
  readonly controls: Controls = { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0, gear: 1, device: 'keyboard', ignition: true };
  readonly assists: Assists = { abs: 1, traction: 0.5, stability: 0.5, steering: 0.7, countersteer: 0.5, autoGears: true, autoClutch: true, autoReverse: true };
  // ---- state, refreshed by world.step()
  /** Interpolated pose. The origin is on the ground under the front axle; put your car model there. */
  readonly position = v3(); readonly rotation = q4();
  readonly velocity = v3(); readonly angularVelocity = v3();
  /** Forward speed [m/s]. */
  speed = 0;
  /** Acceleration felt in the car [m/s^2]: x forward, y left, z up. */
  readonly acceleration = v3();
  steer = 0;
  /** Torque at the steering wheel [N m], for force feedback. */
  steeringTorque = 0;
  engineSpeed = 0; engineTorque = 0; enginePower = 0; throttle = 0; brake = 0; clutch = 0; boost = 0; coolantTemp = 0; engineHealth = 1; battery = 0; gear = 0;
  absActive = false; tractionActive = false; stabilityActive = false; engineRunning = false;
  /** Body contact force [N] and where it acts, for sparks and sound. */
  contactForce = 0; readonly contactPoint = v3();
  /** Changes whenever the car is bent, dented, torn or repaired; 0 while it is as built. */
  shape = 0;
  /** Parts of the body are moving on their own at the moment. */
  movingParts = false;
  /** At rest and not simulated until something touches or drives it. */
  asleep = false;
  /** The trailer behind this vehicle, and the vehicle in front of this trailer. */
  towing: Vehicle | null = null; towedBy: Vehicle | null = null;
  /** Force of the towing vehicle on this trailer [N], in the world. */
  readonly hitchForce = v3();
  /** Landing legs of a trailer: 0 raised, 1 down. */
  landingGear = 0;
  readonly wheels: WheelState[] = [];

  /** @internal */ constructor(private readonly w: World, /** @internal */ readonly id: number, private readonly type: number, readonly info: VehicleInfo) {
    for (let i = 0; i < info.wheels; ++i) this.wheels.push({ position: v3(), rotation: q4(), mount: q4(), load: 0, forceLong: 0, forceLat: 0, aligningTorque: 0, slipRatio: 0, slipAngle: 0, slideSpeed: 0, slidePower: 0, spin: 0, suspension: 0, contact: v3(), normal: v3(), treadTemp: 0, coreTemp: 0, pressure: 0, wear: 0, brakeTemp: 0, onGround: false, surface: 'asphalt', flat: false });
  }
  /** Puts the car somewhere, undamaged, optionally already moving. */
  place(position: Vec3, rotation: Quat = q4(), velocity: Vec3 = v3()): void { const w = this.w; w.m._sh_vehicle_place(w.ptr, this.id, w.d3(position, 0), w.q(rotation, 1), w.f3(velocity, 2)); ++w.epoch; w.refresh(); }
  /** A generated body to render if you have no car model. Vertices are relative to `position`/`rotation`. */
  bodyMesh(): MeshData { const m = this.w.m, p = this.w.at(0); m._sh_vehicle_type_body_mesh(this.type, p); return this.w.mesh(p); }
  /** The generated wheel. Its axle is the car's left-right axis with the outside face to the left. */
  wheelMesh(wheel: number): MeshData { const m = this.w.m, p = this.w.at(0); m._sh_vehicle_type_wheel_mesh(this.type, wheel, p); return this.w.mesh(p); }
  /** What is broken. Cheap, but there is no need to ask unless `shape` has changed. */
  damage(): Damage {
    const w = this.w, m = w.m, p = w.at(0); m._sh_vehicle_get_damage(w.ptr, this.id, p); const D = DamageLayout, f = (o: number) => m.HEAPF32[(p + o) >> 2], bits = (o: number) => { const b = m.HEAPU32[(p + o) >> 2]; return this.wheels.map((_, i) => !!(b >> i & 1)); };
    const d: Damage = { loose: [], broken: [], detached: [], energy: f(D.energy), radiator: f(D.radiator), coolant: f(D.coolant), engine: f(D.engine), shaftBroken: bits(D.shafts), wheelOff: bits(D.wheels), tirePunctured: bits(D.tires), dragArea: f(D.drag_area) };
    panels.forEach((name, i) => { const s = m.HEAPU8[p + D.panel + i]; if (s === 2) d.detached.push(name); else if (s === 1) (/glass|light|windscreen/.test(name) ? d.broken : d.loose).push(name); }); return d;
  }
  /**
   * The frame members, suspension arms, springs and anti-roll bars with the loads they carry, relative to `position`/`rotation`.
   * Pass the array of the last call to have it filled again instead of making a new one.
   */
  members(out: Member[] = []): Member[] {
    const w = this.w, m = w.m, L = MemberLayout, n = m._sh_vehicle_get_members(w.ptr, this.id, 0, 0), p = m._malloc(n * L.size); m._sh_vehicle_get_members(w.ptr, this.id, p, n); const F = m.HEAPF32, I = m.HEAP32;
    for (let i = 0; i < n; ++i) {
      const q = p + i * L.size, a = (q + L.from) >> 2, b = (q + L.to) >> 2, k = (out[i] ??= { from: v3(), to: v3(), width: 0, height: 0, load: 0, kind: 'frame', wheel: -1, broken: false });
      w.frame.fromCore(k.from, F[a], F[a + 1], F[a + 2]); w.frame.fromCore(k.to, F[b], F[b + 1], F[b + 2]); k.width = F[(q + L.width) >> 2]; k.height = F[(q + L.height) >> 2]; k.load = F[(q + L.load) >> 2];
      k.kind = memberKinds[I[(q + L.kind) >> 2]]; k.wheel = I[(q + L.wheel) >> 2]; k.broken = I[(q + L.broken) >> 2] !== 0;
    }
    out.length = n; m._free(p); return out;
  }
  /** The generated body, ready to be bent with the car. */
  deformBody(): DeformingMesh { const w = this.w, b = this.bodyMesh(); return new DeformingMesh(w, this, w.m._sh_fit_body(w.ptr, this.type, w.axesId), b.positions, b.normals, b.indices); }
  /**
   * Your own car model, ready to be bent with the car. Vertices are relative to `position`/`rotation`. `panels` says which part
   * of the car each vertex belongs to; without it that is found from the shape of the generated body.
   */
  deform(mesh: { positions: ArrayLike<number>; indices: ArrayLike<number>; panels?: ArrayLike<PanelName | null> }): DeformingMesh {
    const w = this.w, n = mesh.positions.length / 3, own = Float32Array.from(mesh.positions), idx = Uint32Array.from(mesh.indices), flipped = Int32Array.from(idx);
    if (w.frame.axes === 'y-up-left') for (let i = 0; i + 2 < idx.length; i += 3) { flipped[i + 1] = idx[i + 2]; flipped[i + 2] = idx[i + 1]; }
    const core = new Float32Array(own.length); for (let i = 0; i + 2 < own.length; i += 3) core.set(w.frame.toCore({ x: own[i], y: own[i + 1], z: own[i + 2] }), i);
    const pv = w.copyIn(core, 'f'), pi = w.copyIn(flipped, 'i'), pp = mesh.panels ? w.copyIn(Array.from(mesh.panels, x => (x ? panels.indexOf(x) : -1)), 'i') : 0;
    const f = (w.m._sh_fit_mesh as (...a: number[]) => number)(w.ptr, this.type, w.axesId, pv, n, pi, idx.length / 3, pp); w.m._free(pv); w.m._free(pi); if (pp) w.m._free(pp);
    if (!f) throw new Error('deform: the mesh is empty, or an index or a panel is out of range');
    const d = new DeformingMesh(w, this, f, own, new Float32Array(own.length), idx); d.update(1, true); return d;
  }
  /**
   * Couples a trailer to this vehicle, if their halves fit (`hitch` and `drawbar` in the vehicle files). `bring` puts it in line
   * behind first; without it the two have to be within 0.35 m of each other. A trailer brakes with the vehicle that tows it.
   */
  tow(trailer: Vehicle, bring = true): boolean { const w = this.w, ok = !!w.m._sh_vehicle_hitch(w.ptr, this.id, trailer.id, bring ? 1 : 0); if (ok && bring) ++w.epoch; w.refresh(); return ok; }
  /** Lets go of this trailer: once its legs are down, or right `now`. */
  uncouple(now = false): void { const w = this.w; w.m._sh_vehicle_unhitch(w.ptr, this.id, now ? 1 : 0); w.refresh(); }
  /** Pushes the vehicle with a force [N] at a point in the world, for the time of the next step() or stepFixed(). Forces add up. */
  addForce(force: Vec3, point: Vec3): void { const w = this.w; w.m._sh_vehicle_add_force(w.ptr, this.id, w.f3(force, 0), w.d3(point, 1)); }
  remove(): void { const w = this.w, i = w.vehicles.indexOf(this); if (i < 0) return; w.vehicles.splice(i, 1); w.m._sh_vehicle_destroy(w.ptr, this.id); }
  /** @internal */ send(): void {
    const c = this.controls, a = this.assists, w = this.w, p = w.at(0), F = w.m.HEAPF32, I = w.m.HEAP32, i = p >> 2;
    F[i] = c.steer; F[i + 1] = c.throttle; F[i + 2] = c.brake; F[i + 3] = c.handbrake; F[i + 4] = c.clutch; I[i + 5] = c.gear; I[i + 6] = c.device === 'keyboard' ? 0 : c.device === 'gamepad' ? 1 : 2; I[i + 7] = c.ignition ? 1 : 0;
    w.m._sh_vehicle_set_controls(w.ptr, this.id, p);
    F[i] = a.abs; F[i + 1] = a.traction; F[i + 2] = a.stability; F[i + 3] = a.steering; F[i + 4] = a.countersteer; I[i + 5] = +a.autoGears; I[i + 6] = +a.autoClutch; I[i + 7] = +a.autoReverse;
    w.m._sh_vehicle_set_assists(w.ptr, this.id, p);
  }
  /**
   * How closely the car is simulated: 'full', 'standard' (about half the cost) or 'traffic' (a quarter). Switch at any time, by
   * distance for example. Whatever comes close enough to touch, and every crash, is simulated in full.
   */
  setDetail(level: 'full' | 'standard' | 'traffic'): void { this.w.m._sh_vehicle_set_detail(this.w.ptr, this.id, level === 'full' ? 0 : level === 'standard' ? 1 : 2); }
  /** @internal */ read(p: number): void {
    const m = this.w.m, D = m.HEAPF64, F = m.HEAPF32, I = m.HEAP32, fr = this.w.frame, S = State, f = (o: number) => F[(p + o) >> 2], n = (o: number) => I[(p + o) >> 2];
    const d = (p + S.pose) >> 3, q = (p + S.pose + 24) >> 2, vec = (o: Vec3, b: number) => fr.fromCore(o, F[b >> 2], F[(b >> 2) + 1], F[(b >> 2) + 2]);
    fr.fromCore(this.position, D[d], D[d + 1], D[d + 2]); fr.quatFromCore(this.rotation, F[q], F[q + 1], F[q + 2], F[q + 3]);
    vec(this.velocity, p + S.velocity); vec(this.angularVelocity, p + S.angular_velocity); if (fr.axes === 'y-up-left') { const a = this.angularVelocity; a.x = -a.x; a.y = -a.y; a.z = -a.z; }
    this.speed = f(S.speed); this.acceleration.x = f(S.acceleration); this.acceleration.y = f(S.acceleration + 4); this.acceleration.z = f(S.acceleration + 8);
    this.steer = f(S.steer); this.steeringTorque = f(S.steering_torque); this.engineSpeed = f(S.engine_speed); this.engineTorque = f(S.engine_torque); this.enginePower = f(S.engine_power);
    this.throttle = f(S.throttle); this.brake = f(S.brake); this.clutch = f(S.clutch); this.boost = f(S.boost); this.coolantTemp = f(S.coolant_temp); this.engineHealth = f(S.engine_health); this.battery = f(S.battery);
    this.gear = n(S.gear); this.absActive = !!n(S.abs_active); this.tractionActive = !!n(S.traction_active); this.stabilityActive = !!n(S.stability_active); this.engineRunning = !!n(S.engine_running);
    this.contactForce = f(S.contact_force); vec(this.contactPoint, p + S.contact_point); this.contactPoint.x += this.position.x; this.contactPoint.y += this.position.y; this.contactPoint.z += this.position.z; this.shape = n(S.shape) >>> 0; this.movingParts = !!n(S.moving_parts); this.asleep = !!n(S.asleep);
    const other = (id: number) => (id < 0 ? null : (this.w.vehicles.find(v => v.id === id) ?? null)); this.towing = other(n(S.towing)); this.towedBy = other(n(S.towed_by)); vec(this.hitchForce, p + S.hitch_force); this.landingGear = f(S.landing_gear);
    for (let i = 0; i < this.wheels.length; ++i) {
      const k = this.wheels[i], b = p + S.wheel + i * Wheel.size, g = (o: number) => F[(b + o) >> 2], u = (o: number) => I[(b + o) >> 2], e = (b + Wheel.pose) >> 3, r = (b + Wheel.pose + 24) >> 2;
      const o = (b + Wheel.mount) >> 2; fr.quatFromCore(k.mount, F[o], F[o + 1], F[o + 2], F[o + 3]);
      fr.fromCore(k.position, D[e], D[e + 1], D[e + 2]); fr.quatFromCore(k.rotation, F[r], F[r + 1], F[r + 2], F[r + 3]);
      k.load = g(Wheel.load); k.forceLong = g(Wheel.force_long); k.forceLat = g(Wheel.force_lat); k.aligningTorque = g(Wheel.aligning_torque); k.slipRatio = g(Wheel.slip_ratio); k.slipAngle = g(Wheel.slip_angle);
      k.slideSpeed = g(Wheel.slide_speed); k.slidePower = g(Wheel.slide_power); k.spin = g(Wheel.spin); k.suspension = g(Wheel.suspension);
      vec(k.contact, b + Wheel.contact); k.contact.x += this.position.x; k.contact.y += this.position.y; k.contact.z += this.position.z; vec(k.normal, b + Wheel.normal);
      k.treadTemp = g(Wheel.tread_temp); k.coreTemp = g(Wheel.core_temp); k.pressure = g(Wheel.pressure); k.wear = g(Wheel.wear); k.brakeTemp = g(Wheel.brake_temp);
      k.onGround = !!u(Wheel.on_ground); k.surface = surfaces[u(Wheel.surface)]; k.flat = !!u(Wheel.flat);
    }
  }
}

/**
 * A mesh that follows the structure of its car: dents, creases, hanging doors, torn-off bumpers. Upload `positions` and
 * `normals` whenever `update` returns something but 'same', and `indices` when it returns 'torn': triangles across a tear and
 * those of a shattered window have become empty.
 */
export class DeformingMesh {
  private shape = 0; private epoch = -1; private block = 0; private moving = false;
  /** @internal */ constructor(private readonly w: World, private readonly vehicle: Vehicle, private fit: number, readonly positions: Float32Array, readonly normals: Float32Array, readonly indices: Uint32Array) {}
  /** `blend` 0 to 1 picks the moment between the last two steps, or within the last stepFixed(); by default the one that `position` shows. */
  update(blend = -1, force = false): 'same' | 'moved' | 'torn' {
    const v = this.vehicle, w = this.w, m = w.m; if (!this.fit) return 'same';
    if (!force && this.shape === v.shape && this.epoch === w.epoch && !v.movingParts && !this.moving) return 'same';
    this.moving = v.movingParts || this.shape !== v.shape; this.shape = v.shape; this.epoch = w.epoch;       // once more after it has come to rest
    const nv = this.positions.length, ni = this.indices.length; this.block ||= m._malloc(4 * (2 * nv + ni)); const p = this.block, n = p + 4 * nv, i = n + 4 * nv;
    const torn = m._sh_vehicle_deform(w.ptr, v.id, this.fit, blend, p, n, i); this.positions.set(m.HEAPF32.subarray(p >> 2, (p >> 2) + nv)); this.normals.set(m.HEAPF32.subarray(n >> 2, (n >> 2) + nv));
    if (!torn && !force) return 'moved'; this.indices.set(m.HEAPU32.subarray(i >> 2, (i >> 2) + ni)); return 'torn';
  }
  dispose(): void { if (!this.fit) return; this.w.m._sh_fit_destroy(this.w.ptr, this.fit); if (this.block) this.w.m._free(this.block); this.fit = this.block = 0; }
}

/** A moving object that belongs to your physics engine. Push its pose in, take the car's impulses out. */
export class Body {
  /** @internal */ readonly id: number;
  private readonly impulse = v3(); private readonly angular = v3();
  /** @internal */ constructor(private readonly w: World, o: BodyOptions) {
    const p = w.at(0), F = w.m.HEAPF32, I = w.m.HEAP32, i = p >> 2, h = o.halfExtents ?? v3(), up = w.frame.axes !== 'z-up';
    I[i] = o.shape === 'box' ? 0 : o.shape === 'sphere' ? 1 : 2;
    // Half extents have no sign, only an order.
    F[i + 1] = o.shape === 'box' ? h.x : (o.radius ?? 0.5); F[i + 2] = up ? h.z : h.y; F[i + 3] = o.shape === 'cylinder' ? (o.halfHeight ?? 0.5) : up ? h.y : h.z;
    F[i + 4] = o.mass; F[i + 5] = o.friction ?? 0.6; I[i + 6] = surfaces.indexOf(o.surface ?? 'concrete'); this.id = w.m._sh_world_add_body(w.ptr, p);
  }
  set(position: Vec3, rotation: Quat, velocity: Vec3, angularVelocity: Vec3): void {
    const w = this.w, a = w.frame.axes === 'y-up-left' ? { x: -angularVelocity.x, y: -angularVelocity.y, z: -angularVelocity.z } : angularVelocity;
    (w.m._sh_world_set_body as (...a: number[]) => number)(w.ptr, this.id, w.d3(position, 0), w.q(rotation, 1), w.f3(velocity, 2), w.f3(a, 3));
  }
  /** Impulses [N s, N m s about the centre] the cars gave this body since the last call. */
  takeImpulse(): { impulse: Vec3; angularImpulse: Vec3 } {
    const w = this.w, a = w.at(0), b = w.at(1); w.m._sh_world_take_body_impulse(w.ptr, this.id, a, b); const F = w.m.HEAPF32;
    w.frame.fromCore(this.impulse, F[a >> 2], F[(a >> 2) + 1], F[(a >> 2) + 2]); w.frame.fromCore(this.angular, F[b >> 2], F[(b >> 2) + 1], F[(b >> 2) + 2]);
    if (w.frame.axes === 'y-up-left') { const g = this.angular; g.x = -g.x; g.y = -g.y; g.z = -g.z; }
    return { impulse: this.impulse, angularImpulse: this.angular };
  }
  remove(): void { const i = this.w.bodies.indexOf(this); if (i >= 0) this.w.bodies.splice(i, 1); this.w.m._sh_world_remove_body(this.w.ptr, this.id); }
}
