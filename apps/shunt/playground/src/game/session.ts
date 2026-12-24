// Runs the physics in fixed ticks and remembers enough to replay the last half minute.
// A replay is not a recording of poses: it restores a snapshot and feeds the same inputs
// back in. The core is deterministic, so the same crash happens again, bit for bit, and
// can be watched from any camera at any speed.
import * as THREE from 'three';
import type { Controls, Shunt, Vehicle, World } from 'shunt-physics';
import { CarView } from '../gfx/car';
import type { Ground } from '../world/ground';
import type { NodeBeamCar } from './versus';
import { Props, type PropFrame } from '../world/props';
import { cars, trailers, type CarChoice, type Spawn } from './places';

export const STEP_HZ = 400, STEPS_PER_TICK = 2, TICK = STEPS_PER_TICK / STEP_HZ;
const SNAPSHOT_EVERY = 100, HISTORY = Math.round(30 / TICK);

interface Tick { controls: Controls[]; props: PropFrame | null }
interface Mark { tick: number; state: Uint8Array; props: Float32Array; versus: number }
export interface Entry { choice: CarChoice; vehicle: Vehicle; view: CarView; home: Spawn }

const files = import.meta.glob('../../../vehicles/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
export const vehicleFile = (id: string): string => files[`../../../vehicles/${id}.json`];

export class Session {
  readonly world: World; readonly entries: Entry[] = [];
  private props!: Props;
  private acc = 0;
  private log: Tick[] = []; private marks: Mark[] = []; private first = 0;      // `first` is the tick number of log[0]
  private tick = 0; private endState: Uint8Array | null = null; private endVersus = 0; private endTick = 0;
  replaying = false;
  /** Milliseconds of CPU the physics used in the last frame, and simulated seconds in it. */
  cost = 0; simulated = 0;
  /** The same car in the other solver, and what the two solvers alone took in the last frame [ms]. */
  versus: NodeBeamCar | null = null; solver = 0; versusCost = 0;
  onTick: (() => void) | null = null;
  /** A window or lamp of a car has just broken. */
  onBreak: ((e: Entry, at: THREE.Vector3, panel: string, size: number) => void) | null = null;

  constructor(shunt: Shunt, readonly scene: THREE.Scene, readonly ground: Ground) { this.world = shunt.createWorld({ stepHz: STEP_HZ, maxVehicles: 32, rutArea: 1024 }); ground.addTo(this.world); }
  async init(): Promise<void> { this.props = await Props.create(this.world, this.ground, TICK); this.scene.add(this.props.group); }

  addCar(id: string, spawn: Spawn, paint?: number): Entry {
    const choice = [...cars, ...trailers].find(c => c.id === id)!, vehicle = this.world.addVehicle(vehicleFile(id));
    const view = new CarView(vehicle, { paint: paint ?? choice.paint, metal: choice.metal, rim: choice.rim, matte: choice.matte }).addTo(this.scene), e = { choice, vehicle, view, home: spawn };
    this.entries.push(e); this.watch(e); this.place(e, spawn); this.forget(); return e;
  }
  removeCar(e: Entry): void { this.entries.splice(this.entries.indexOf(e), 1); e.view.remove(); e.vehicle.remove(); this.forget(); }
  /** Gives an entry another vehicle, e.g. the same car with a changed file. */
  swap(e: Entry, v: Vehicle): void { const paint = e.view.livery; e.view.remove(); e.vehicle.remove(); e.vehicle = v; e.view = new CarView(v, paint).addTo(this.scene); this.watch(e); this.forget(); }
  private watch(e: Entry): void { e.view.groundAt = (x, y, z) => this.world.raycast({ x, y, z }, { x, y: y - 30, z })?.point.y ?? y - 30; e.view.onBreak = (at, panel, size) => this.onBreak?.(e, at, panel, size); }
  /** Puts a car on the ground at a spawn point, undamaged and rolling at the spawn speed. */
  place(e: Entry, s: Spawn): void {
    const from = 60, hit = this.world.raycast({ x: s.x, y: from, z: s.z }, { x: s.x, y: -40, z: s.z }), y = hit ? hit.point.y : 0;
    const up = hit ? new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) : new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(Math.cos(s.heading), 0, -Math.sin(s.heading)); fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, up, new THREE.Vector3().crossVectors(fwd, up))), v = fwd.clone().multiplyScalar(s.speed ?? 0);
    e.vehicle.place({ x: s.x, y: y + 0.01, z: s.z }, q, v); Object.assign(e.vehicle.controls, { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0 }); e.home = s; e.view.snap();
  }
  /** Puts the trailer in line behind the car that tows it, if there is one. */
  trailer: Entry | null = null;
  private join(): void { const t = this.trailer; if (t && this.entries[0].vehicle.tow(t.vehicle)) for (const e of this.entries) e.view.snap(); }
  setVersus(v: NodeBeamCar | null): void { this.forget(); this.versus?.remove(); this.versus = v; if (v) this.scene.add(v.group); }
  reset(): void { this.replaying = false; this.versus?.reset(); for (const e of this.entries) this.place(e, e.home); this.join(); this.props.reset(); this.forget(); }
  private drop(m: Mark | undefined): void { if (m?.versus) this.versus?.forget(m.versus); }
  private forget(): void { this.marks.forEach(m => this.drop(m)); if (this.endVersus) this.versus?.forget(this.endVersus); this.endVersus = 0; this.log.length = 0; this.marks.length = 0; this.first = this.tick = 0; this.acc = 0; this.replaying = false; this.endState = null; }

  /** Advances by `dt` simulated seconds and poses everything for drawing. */
  advance(dt: number): void {
    this.solver = this.versusCost = 0; const t0 = performance.now(); this.acc = Math.min(this.acc + dt, 0.12); let n = 0;
    while (this.acc >= TICK) { this.acc -= TICK; if (this.replaying) this.replayTick(); else this.liveTick(); ++n; this.onTick?.(); }
    this.cost = performance.now() - t0; this.simulated = n * TICK;
    const a = this.acc / TICK; for (const e of this.entries) e.view.update(a, dt); this.props.render(a); this.versus?.draw(a);
  }
  private step(): void {
    const t0 = performance.now(); this.world.stepFixed(STEPS_PER_TICK); const t1 = performance.now(); this.solver += t1 - t0; if (!this.versus) return;
    const v = this.entries[0].vehicle; this.versus.remember(); const t2 = performance.now(); this.versus.step(TICK, v.throttle, v.brake, v.steer); this.versusCost += performance.now() - t2;
  }
  private liveTick(): void {
    if (this.tick % SNAPSHOT_EVERY === 0) this.marks.push({ tick: this.tick, state: this.world.save(), props: this.props.savePoses(), versus: this.versus?.save() ?? 0 });
    const props = this.props.push(); this.log.push({ controls: this.entries.map(e => ({ ...e.vehicle.controls })), props });
    for (const e of this.entries) e.view.remember(); this.step(); this.props.step(); ++this.tick;
    if (this.log.length > HISTORY + SNAPSHOT_EVERY) { this.log.splice(0, SNAPSHOT_EVERY); this.first += SNAPSHOT_EVERY; while (this.marks.length && this.marks[0].tick < this.first) this.drop(this.marks.shift()); }
  }
  private replayTick(): void {
    if (this.tick >= this.endTick) { this.seek(0); return; }
    const t = this.log[this.tick - this.first]; this.entries.forEach((e, i) => Object.assign(e.vehicle.controls, t.controls[i]));
    for (const e of this.entries) e.view.remember(); this.props.replay(t.props); this.step(); ++this.tick;
  }

  // ---- replay controls -------------------------------------------------------------------
  /** Seconds of history that can be replayed. */
  get length(): number { return (this.replaying ? this.endTick - this.first : this.log.length) * TICK; }
  get position(): number { return (this.tick - this.first) * TICK; }
  startReplay(from = Math.max(0, this.length - 12)): boolean {
    if (this.replaying || this.log.length < 40) return false;
    this.endState = this.world.save(); this.endVersus = this.versus?.save() ?? 0; this.endTick = this.tick; this.replaying = true; this.seek(from); return true;
  }
  seek(seconds: number): void {
    const want = this.first + Math.max(0, Math.min(this.endTick - this.first - 1, Math.round(seconds / TICK))); let m = this.marks[0]; for (const k of this.marks) if (k.tick <= want) m = k;
    this.world.restore(m.state); if (m.versus) this.versus?.restore(m.versus); this.props.loadPoses(m.props); this.tick = m.tick; for (const e of this.entries) e.view.snap();
    while (this.tick < want) this.replayTick(); for (const e of this.entries) e.view.snap();
  }
  stopReplay(): void { if (!this.replaying || !this.endState) return; this.world.restore(this.endState); if (this.endVersus) { this.versus?.restore(this.endVersus); this.versus?.forget(this.endVersus); this.endVersus = 0; } this.tick = this.endTick; this.replaying = false; this.endState = null; this.props.resync(); this.acc = 0; for (const e of this.entries) e.view.snap(); }
}
