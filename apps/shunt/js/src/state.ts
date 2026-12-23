// The state of a vehicle as a game sees it: filled in from the core's memory, or from what a worker has sent.
import { State, Wheel } from './layout';
import { q4, surfaces, v3, type Assists, type Controls, type Frame, type Vec3, type VehicleInfo, type WheelState } from './types';

/** @internal Views of the memory that holds the states. */
export interface Heaps { HEAPF32: Float32Array; HEAPF64: Float64Array; HEAP32: Int32Array }

export class VehicleState {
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
  /** What the driver has to hold at the steering wheel, positive to the left [N m]. A force feedback wheel pushes back with as much. */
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
  towing: this | null = null; towedBy: this | null = null;
  /** Force of the towing vehicle on this trailer [N], in the world. */
  readonly hitchForce = v3();
  /** Landing legs of a trailer: 0 raised, 1 down. */
  landingGear = 0;
  readonly wheels: WheelState[] = [];

  /** @internal */ constructor(/** @internal */ readonly id: number, readonly info: VehicleInfo) {
    for (let i = 0; i < info.wheels; ++i) this.wheels.push({ position: v3(), rotation: q4(), mount: q4(), load: 0, forceLong: 0, forceLat: 0, aligningTorque: 0, slipRatio: 0, slipAngle: 0, slideSpeed: 0, slidePower: 0, spin: 0, suspension: 0, contact: v3(), normal: v3(), treadTemp: 0, coreTemp: 0, pressure: 0, wear: 0, brakeTemp: 0, onGround: false, surface: 'asphalt', flat: false });
  }
  /** @internal */ read(m: Heaps, p: number, fr: Frame, all: readonly this[]): void {
    const D = m.HEAPF64, F = m.HEAPF32, I = m.HEAP32, S = State, f = (o: number) => F[(p + o) >> 2], n = (o: number) => I[(p + o) >> 2];
    const d = (p + S.pose) >> 3, q = (p + S.pose + 24) >> 2, vec = (o: Vec3, b: number) => fr.fromCore(o, F[b >> 2], F[(b >> 2) + 1], F[(b >> 2) + 2]);
    fr.fromCore(this.position, D[d], D[d + 1], D[d + 2]); fr.quatFromCore(this.rotation, F[q], F[q + 1], F[q + 2], F[q + 3]);
    vec(this.velocity, p + S.velocity); vec(this.angularVelocity, p + S.angular_velocity); if (fr.axes === 'y-up-left') { const a = this.angularVelocity; a.x = -a.x; a.y = -a.y; a.z = -a.z; }
    this.speed = f(S.speed); this.acceleration.x = f(S.acceleration); this.acceleration.y = f(S.acceleration + 4); this.acceleration.z = f(S.acceleration + 8);
    this.steer = f(S.steer); this.steeringTorque = f(S.steering_torque); this.engineSpeed = f(S.engine_speed); this.engineTorque = f(S.engine_torque); this.enginePower = f(S.engine_power);
    this.throttle = f(S.throttle); this.brake = f(S.brake); this.clutch = f(S.clutch); this.boost = f(S.boost); this.coolantTemp = f(S.coolant_temp); this.engineHealth = f(S.engine_health); this.battery = f(S.battery);
    this.gear = n(S.gear); this.absActive = !!n(S.abs_active); this.tractionActive = !!n(S.traction_active); this.stabilityActive = !!n(S.stability_active); this.engineRunning = !!n(S.engine_running);
    this.contactForce = f(S.contact_force); vec(this.contactPoint, p + S.contact_point); this.contactPoint.x += this.position.x; this.contactPoint.y += this.position.y; this.contactPoint.z += this.position.z; this.shape = n(S.shape) >>> 0; this.movingParts = !!n(S.moving_parts); this.asleep = !!n(S.asleep);
    const other = (id: number) => (id < 0 ? null : (all.find(v => v.id === id) ?? null)); this.towing = other(n(S.towing)); this.towedBy = other(n(S.towed_by)); vec(this.hitchForce, p + S.hitch_force); this.landingGear = f(S.landing_gear);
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
