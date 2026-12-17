/**
 * The cars the traffic system looks after, and what it needs to know about each model.
 *
 * A car is in one of three tiers:
 *   rail     moved along its lane by the traffic simulation (shared/sim/traffic), drawn instanced;
 *            near the player it carries a kinematic collider so people and cars cannot pass
 *            through it
 *   parked   standing in a parking bay, drawn instanced; near the player a fixed collider
 *   physics  a full Vehicle (vehicles/system.ts): something disturbed it, or the player reached
 *            for its door. A traffic car keeps its driver (the same agent, now steering through
 *            DriveInput: pilot.ts) and goes back to the rail tier when things have calmed down.
 */
import type { LoopHandle } from '../../core/contracts';
import type { RAPIER } from '../../physics/physics';
import { TRAFFIC_MODELS, type TrafficModelId } from '../../../shared/content/traffic';
import { vehicleDef, type VehicleDef } from '../../../shared/content/vehicles';
import type { Agent, CarShape } from '../../../shared/sim/traffic/agent';
import type { Vehicle } from '../vehicles/system';

export const TIER = { rail: 0, parked: 1, physics: 2 } as const;
export const TIER_NAMES = ['rail', 'parked', 'physics'] as const;

export interface TrafficModel {
  id: TrafficModelId;
  def: VehicleDef;
  /** The car as the traffic simulation sees it. */
  shape: CarShape;
  halfL: number;
  halfW: number;
  /** Front axle ahead of the body origin, rear axle behind it (m). */
  frontAxle: number;
  rearAxle: number;
  /** Linear rgb of the colour the model is textured in (for the distant hull). */
  stock: readonly [number, number, number];
  /** Colour of its headlamps: 0 warm halogen .. 1 cool white LED. */
  beam: number;
}

/** Factory colours as they look from afar (sRGB hex). */
const STOCK: Record<TrafficModelId, number> = {
  halden_civica: 0x1e8fb4, brisa_sereno: 0xb4b8bd, vantor_ridgeback: 0x20452f, marlow_stallion_gt: 0xa8161c, solano_vela: 0xee6a12, atlas_courier: 0xe6e7e9,
};

/**
 * Headlamp colour by model: the work van and the small hatchback have halogen bulbs, the newer
 * and dearer cars LED units, so a street at night mixes warm and cold beams as a real one does.
 */
const BEAM: Record<TrafficModelId, number> = {
  halden_civica: 0.15, brisa_sereno: 0.55, vantor_ridgeback: 0.8, marlow_stallion_gt: 0.9, solano_vela: 1, atlas_courier: 0,
};

const srgb = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function model(id: TrafficModelId): TrafficModel {
  const def = vehicleDef(id);
  if (!def) throw new Error(`traffic model ${id} is not in the vehicle catalogue`);
  const b = def.body;
  const wheelbase = b.rear.z - b.front.z;
  // What the car can do in traffic, against an ordinary saloon: from torque to weight.
  const pull = (def.engine.peakTorque * def.gearbox.ratios[0]! * def.gearbox.finalDrive) / def.mass;
  const shape: CarShape = {
    length: b.length, width: b.width, wheelbase,
    front: b.length / 2 + b.front.z, rear: b.length / 2 - b.rear.z, origin: b.rear.z,
    power: Math.max(0.8, Math.min(1.4, 0.45 + pull / 4)),
  };
  const hex = STOCK[id];
  return {
    id, def, shape, halfL: b.length / 2, halfW: b.width / 2, frontAxle: -b.front.z, rearAxle: b.rear.z,
    stock: [srgb(((hex >> 16) & 255) / 255), srgb(((hex >> 8) & 255) / 255), srgb((hex & 255) / 255)],
    beam: BEAM[id],
  };
}

/** Indexed like TRAFFIC_MODELS. */
export const MODELS: readonly TrafficModel[] = TRAFFIC_MODELS.map(model);

/** Widest car that parks at the kerb (bays are laid out for it). */
export const WIDEST = Math.max(...MODELS.map((m) => m.def.body.width));

export class Car {
  id = 0;
  alive = false;
  tier: number = TIER.rail;
  model = 0;
  /** CSS colour, or null for the factory paint. */
  paint: string | null = null;
  /** Linear rgb + 1, or zeros for the factory paint (per-instance attribute). */
  readonly rgba = new Float32Array(4);
  /** The driver (traffic cars in either moving tier). */
  agent: Agent | null = null;
  /** The physics car (tier physics). */
  vehicle: Vehicle | null = null;
  /** Collider body near the player (rail: kinematic, parked: fixed). */
  proxy: RAPIER.RigidBody | null = null;
  /** Parking bay key (edge * BAY_KEY + bay, see parking.ts), or -1. */
  slot = -1;
  slotEdge = -1;

  // Pose of the body origin after the latest fixed step, and the one before (for interpolation).
  x = 0;
  y = 0;
  z = 0;
  heading = 0;
  pitch = 0;
  px = 0;
  py = 0;
  pz = 0;
  pheading = 0;
  ppitch = 0;
  /** Road surface minus lane-path height here (the path follows the centreline's profile). */
  lift = 0;
  liftTarget = 0;
  speed = 0;
  accel = 0;
  steer = 0;
  curvature = 0;
  /** Rolling angle of the wheels. */
  spin = 0;
  // Cosmetic lean of the body on its wheels: angle and rate, for a damped spring.
  roll = 0;
  rollV = 0;
  dive = 0;
  diveV = 0;
  braking = false;
  blink = 0;

  // Physics tier.
  /** Seconds without anything to worry about (back to rails when long enough). */
  calm = 0;
  /** engine.simTime of the last knock. */
  hitT = -1e9;
  /** Seconds left standing after a crash. */
  haltT = 0;
  /** Seconds a driverless physics car has been at rest. */
  restT = 0;
  /** Not seen for this many seconds (for tidying away). */
  unseenT = 0;
  horn: LoopHandle | null = null;
  /** Engine speed and throttle for the engine voice (rail tier). */
  rpm = 900;
  throttle = 0;
  gear = 1;
  /** Position handed to the audio engine. */
  readonly sound = { x: 0, y: 0, z: 0 };
  /** Index in the system's list of living cars. */
  index = -1;
}

/** Engine speed of a car rolling at `speed` (m/s): the lowest gear that keeps the revs modest. */
export function engineRpm(def: VehicleDef, speed: number, throttle: number, car: Car): number {
  const e = def.engine, g = def.gearbox;
  const wheel = (Math.abs(speed) / def.body.rear.radius) * 9.5493 * g.finalDrive;
  const up = e.redlineRpm * (0.42 + 0.3 * throttle), down = e.redlineRpm * (0.2 + 0.12 * throttle);
  let gear = Math.max(1, Math.min(g.ratios.length, car.gear));
  // Hysteresis between the shift points, as a gearbox has.
  while (gear < g.ratios.length && wheel * g.ratios[gear - 1]! > up) gear++;
  while (gear > 1 && wheel * g.ratios[gear - 1]! < down) gear--;
  car.gear = gear;
  // Pulling away, the clutch slips: the revs rise with the throttle.
  return Math.max(e.idleRpm + (e.redlineRpm * 0.3 - e.idleRpm) * throttle * Math.max(0, 1 - Math.abs(speed) / 4), wheel * g.ratios[gear - 1]!);
}
