/**
 * Vehicle content: body geometry measured from the models, and handling data.
 *
 * Body frame (every position below): x right, y up, z backward; the front of the car points
 * to -z, as a heading-0 vehicle does in the world. The origin is on the ground plane, under the
 * middle of the body's length and width, with the car at rest on its wheels.
 *
 * BODIES are measured by tools/assets/process-vehicle.mjs from the shipped models: axles and
 * wheel size from circles fitted to the wheel arches, the collision hull from the body's
 * cross-sections, lamp centres from the lamps it finds in the texture (the van's and the police
 * car's headlamps, which do not stand out from their paint, are searched for around a centre read
 * off a front elevation: --head). Seats follow from the cabin. Handling lives in VEHICLES;
 * several catalogue entries can share a body (the used Civica, the Sereno LX, the Vela R).
 *
 * Content ids match the economy catalogue (src/shared/services/catalogVehicles.ts) without the
 * "vehicle:" prefix. Brands and models are invented for Isla Santos.
 */
import type { VehicleClass } from '../services/catalogVehicles';

export type Drivetrain = 'fwd' | 'rwd' | 'awd';
export type RimStyle = 'spoke5' | 'spoke10' | 'twin5' | 'mesh' | 'steel' | 'turbine';
export type EngineSound = 'petrol' | 'diesel' | 'electric';

export interface BodyAxle {
  /** Wheel centre along the body, at rest. */
  z: number;
  /** Wheel centre height above the ground, at rest. */
  y: number;
  /** Distance from the centre line to each wheel's centre plane. */
  halfTrack: number;
  /** Tyre outer radius. */
  radius: number;
  /** Radius of the wheel arch's opening around the wheel centre (the dark liner sits inside). */
  arch: number;
}

export interface Seat {
  /** Hip point. */
  x: number;
  y: number;
  z: number;
}

export interface BodyDef {
  /** File under /models/vehicles/. */
  file: string;
  /** Meshy image-to-3D task the model came from (provenance, docs/ASSETS.md). */
  meshyTask: string;
  length: number;
  /** Body width without the mirrors. */
  width: number;
  height: number;
  /** Lowest point of the sills above the ground. */
  clearance: number;
  front: BodyAxle;
  rear: BodyAxle;
  /** Collision hull: belt-line height, and the cabin box above it (length, centre z, width). */
  hull: { belt: number; cabinLength: number; cabinZ: number; cabinWidth: number; roof: number };
  seats: readonly Seat[];
  lights: {
    /** Headlight centres (left first). */
    head: readonly (readonly [number, number, number])[];
    /** Tail/brake light centres (left first). */
    tail: readonly (readonly [number, number, number])[];
    /** Roof light bar, police and emergency vehicles. */
    bar?: { x: number; y: number; z: number; width: number };
  };
}

export interface AxleHandling {
  /** Suspension natural frequency (Hz): the spring rate follows from the corner mass. */
  frequency: number;
  /** Damping ratio in bump (compression) and rebound (extension). */
  bump: number;
  rebound: number;
  /** Wheel travel above the rest position before the bump stop (m). */
  bumpTravel: number;
  /** Anti-roll bar stiffness as a share of one wheel's spring rate. */
  antiRoll: number;
  /** Tyre grip multiplier on this axle (1 = the car's base grip). */
  grip: number;
  /** Tyre width (m), for the wheels' look. */
  tyreWidth: number;
}

export interface VehicleDef {
  id: string;
  brand: string;
  model: string;
  class: VehicleClass;
  /** 'police' cars carry a light bar and siren. */
  role?: 'police';
  body: BodyDef;
  mass: number;
  /** Share of the weight on the front axle. */
  frontWeight: number;
  /** Centre of mass above the ground. */
  comHeight: number;
  front: AxleHandling;
  rear: AxleHandling;
  steering: {
    /** Lock at a standstill (rad). */
    maxAngle: number;
    /** Speed (m/s) at which the available lock has halved. */
    speedRef: number;
    /** How fast the wheels turn towards the driver's input (rad/s). */
    rate: number;
  };
  engine: {
    idleRpm: number;
    redlineRpm: number;
    /** Peak torque at the crank (N·m). */
    peakTorque: number;
    /** Torque curve: [rpm, share of peak torque], ascending rpm. */
    curve: readonly (readonly [number, number])[];
    /** Engine braking torque at the redline with the throttle shut, as a share of peak torque. */
    engineBrake: number;
    sound: EngineSound;
    cylinders: number;
    volume: number;
  };
  gearbox: {
    ratios: readonly number[];
    reverse: number;
    finalDrive: number;
    /** Seconds without drive during an automatic shift. */
    shiftTime: number;
    /** Drivetrain efficiency, crank to wheels. */
    efficiency: number;
  };
  drivetrain: Drivetrain;
  /** AWD: share of drive torque to the front axle. */
  awdFront?: number;
  /**
   * Traction control, 0..1. At 1 the driven wheels never spin and keep their cornering grip
   * under power; lower lets them spin at a launch and step out under power in corners.
   */
  traction: number;
  /**
   * Stability control, 0..1: how firmly a slide is caught (yaw pulled back, engine cut).
   * 0 leaves it all to the driver.
   */
  stability: number;
  brakes: {
    /** Total brake torque at full pedal (N·m, all wheels). */
    torque: number;
    /** Share of brake torque on the front axle. */
    frontBias: number;
    /** Handbrake torque on the rear axle (N·m). */
    handbrake: number;
  };
  tyres: {
    /** Peak friction coefficient on dry asphalt. */
    grip: number;
    /** Slip angle (rad) at peak lateral grip. */
    peakSlip: number;
    /** Grip left when sliding well past the peak, as a share of the peak. */
    slide: number;
    rollingResistance: number;
  };
  aero: {
    /** Flat-out speed on level ground (m/s): air drag is derived from it and the engine. */
    topSpeed: number;
    /** Downforce at 50 m/s (N), and the share of it on the front axle. */
    downforce: number;
    downforceFront: number;
  };
  wheels: { rim: RimStyle; rimRadius: number; rimColor: string; caliperColor: string };
  /** Paint colour as a CSS hex, for the map blip and UI (the model's texture has its own). */
  paint: string;
}

// ---------------------------------------------------------------------------------------------
// Bodies (measured)
// ---------------------------------------------------------------------------------------------

export const BODIES = {
  halden_civica: {
    file: 'halden_civica.glb', meshyTask: '01a27c92-885a-771c-a6f4-6eb20167713b',
    length: 4.05, width: 1.628, height: 1.49, clearance: 0.199,
    front: { z: -1.262, y: 0.352, halfTrack: 0.704, radius: 0.33, arch: 0.37 },
    rear: { z: 1.251, y: 0.307, halfTrack: 0.702, radius: 0.33, arch: 0.382 },
    hull: { belt: 1.033, cabinLength: 2.11, cabinZ: 0.55, cabinWidth: 1.227, roof: 1.435 },
    seats: [{ x: -0.33, y: 0.57, z: 0.25 }, { x: 0.33, y: 0.57, z: 0.25 }, { x: -0.33, y: 0.61, z: 1.1 }, { x: 0.33, y: 0.61, z: 1.1 }],
    lights: { head: [[-0.6, 0.75, -1.77], [0.6, 0.75, -1.77]], tail: [[-0.61, 0.94, 1.78], [0.61, 0.94, 1.78]] },
  },
  brisa_sereno: {
    file: 'brisa_sereno.glb', meshyTask: '01a27c95-ba51-7485-968d-cbc5bb3fceb6',
    length: 4.85, width: 1.831, height: 1.46, clearance: 0.16,
    front: { z: -1.551, y: 0.33, halfTrack: 0.796, radius: 0.334, arch: 0.394 },
    rear: { z: 1.282, y: 0.338, halfTrack: 0.798, radius: 0.334, arch: 0.375 },
    hull: { belt: 0.996, cabinLength: 2.04, cabinZ: 0.475, cabinWidth: 1.401, roof: 1.384 },
    seats: [{ x: -0.37, y: 0.54, z: 0.19 }, { x: 0.37, y: 0.54, z: 0.19 }, { x: -0.37, y: 0.58, z: 1.04 }, { x: 0.37, y: 0.58, z: 1.04 }],
    lights: { head: [[-0.57, 0.59, -2.22], [0.57, 0.59, -2.22]], tail: [[-0.51, 0.86, 2.26], [0.51, 0.86, 2.26]] },
  },
  vantor_ridgeback: {
    file: 'vantor_ridgeback.glb', meshyTask: '01a27c95-c7be-7660-b6c6-790207d95937',
    length: 4.78, width: 1.847, height: 1.751, clearance: 0.186,
    front: { z: -1.53, y: 0.384, halfTrack: 0.781, radius: 0.362, arch: 0.406 },
    rear: { z: 1.277, y: 0.339, halfTrack: 0.791, radius: 0.362, arch: 0.449 },
    hull: { belt: 1.23, cabinLength: 2.62, cabinZ: 0.78, cabinWidth: 1.384, roof: 1.709 },
    seats: [{ x: -0.37, y: 0.77, z: 0.41 }, { x: 0.37, y: 0.77, z: 0.41 }, { x: -0.37, y: 0.81, z: 1.26 }, { x: 0.37, y: 0.81, z: 1.26 }],
    lights: { head: [[-0.7, 0.91, -2.12], [0.7, 0.91, -2.12]], tail: [[-0.77, 1.05, 2.17], [0.77, 1.05, 2.17]] },
  },
  marlow_stallion_gt: {
    file: 'marlow_stallion_gt.glb', meshyTask: '01a27c95-d939-7559-8dd1-2b3e49dacd0a',
    length: 4.9, width: 2.056, height: 1.411, clearance: 0.181,
    front: { z: -1.499, y: 0.381, halfTrack: 0.886, radius: 0.38, arch: 0.43 },
    rear: { z: 1.26, y: 0.379, halfTrack: 0.902, radius: 0.38, arch: 0.427 },
    hull: { belt: 0.976, cabinLength: 1.8, cabinZ: 0.49, cabinWidth: 1.465, roof: 1.356 },
    seats: [{ x: -0.41, y: 0.52, z: 0.24 }, { x: 0.41, y: 0.52, z: 0.24 }, { x: -0.41, y: 0.56, z: 1.09 }, { x: 0.41, y: 0.56, z: 1.09 }],
    lights: { head: [[-0.71, 0.71, -2.19], [0.71, 0.71, -2.19]], tail: [[-0.61, 0.83, 2.26], [0.61, 0.83, 2.26]] },
  },
  solano_vela: {
    file: 'solano_vela.glb', meshyTask: '01a27c95-ec38-77c4-8397-df380e11d54c',
    length: 4.5, width: 1.906, height: 1.217, clearance: 0.047,
    front: { z: -1.319, y: 0.323, halfTrack: 0.795, radius: 0.329, arch: 0.37 },
    rear: { z: 1.275, y: 0.336, halfTrack: 0.821, radius: 0.329, arch: 0.38 },
    hull: { belt: 0.821, cabinLength: 1.74, cabinZ: 0.52, cabinWidth: 1.306, roof: 1.14 },
    seats: [{ x: -0.38, y: 0.36, z: 0.28 }, { x: 0.38, y: 0.36, z: 0.28 }],
    lights: { head: [[-0.72, 0.52, -1.91], [0.72, 0.52, -1.91]], tail: [[-0.58, 0.78, 2.03], [0.58, 0.78, 2.03]] },
  },
  atlas_courier: {
    file: 'atlas_courier.glb', meshyTask: '01a27c95-fcaf-72d7-b45b-e6467de81638',
    length: 5.4, width: 1.839, height: 2.317, clearance: 0.255,
    front: { z: -1.887, y: 0.391, halfTrack: 0.807, radius: 0.373, arch: 0.419 },
    rear: { z: 1.584, y: 0.355, halfTrack: 0.778, radius: 0.373, arch: 0.427 },
    hull: { belt: 1.651, cabinLength: 3.64, cabinZ: 0.7, cabinWidth: 1.552, roof: 2.293 },
    seats: [{ x: -0.37, y: 1, z: 0.19 }, { x: 0.37, y: 1, z: 0.19 }],
    lights: { head: [[-0.68, 0.96, -2.36], [0.68, 0.96, -2.36]], tail: [[-0.8, 1.03, 2.56], [0.8, 1.03, 2.56]] },
  },
  police_cruiser: {
    file: 'police_cruiser.glb', meshyTask: '01a27c96-0b08-729c-974e-3de4fef5715a',
    length: 5.05, width: 1.853, height: 1.504, clearance: 0.115,
    front: { z: -1.622, y: 0.372, halfTrack: 0.791, radius: 0.333, arch: 0.375 },
    rear: { z: 1.316, y: 0.295, halfTrack: 0.791, radius: 0.333, arch: 0.408 },
    hull: { belt: 1.017, cabinLength: 1.76, cabinZ: 0.395, cabinWidth: 1.417, roof: 1.413 },
    seats: [{ x: -0.37, y: 0.56, z: 0.15 }, { x: 0.37, y: 0.56, z: 0.15 }, { x: -0.37, y: 0.6, z: 1 }, { x: 0.37, y: 0.6, z: 1 }],
    lights: { head: [[-0.74, 0.64, -2.18], [0.74, 0.64, -2.18]], tail: [[-0.65, 0.85, 2.29], [0.65, 0.85, 2.29]], bar: { x: 0, y: 1.48, z: 0.06, width: 1.13 } },
  },
} satisfies Record<string, BodyDef>;

// ---------------------------------------------------------------------------------------------
// Handling
// ---------------------------------------------------------------------------------------------

// Torque curves: [rpm, share of peak torque].
const NA_PETROL: VehicleDef['engine']['curve'] = [[0, 0.55], [2000, 0.78], [3200, 0.9], [4500, 1], [5600, 0.96], [6500, 0.86], [7000, 0.8]];
const TURBO_FOUR: VehicleDef['engine']['curve'] = [[0, 0.5], [1400, 0.8], [1800, 1], [4500, 1], [5500, 0.9], [6500, 0.76]];
const NA_SIX: VehicleDef['engine']['curve'] = [[0, 0.55], [2000, 0.78], [3500, 0.92], [4800, 1], [6000, 0.94], [6800, 0.85]];
const TURBO_SIX: VehicleDef['engine']['curve'] = [[0, 0.55], [1500, 0.85], [2000, 1], [4500, 1], [5800, 0.88], [6300, 0.8]];
const BIG_V8: VehicleDef['engine']['curve'] = [[0, 0.6], [1500, 0.8], [2500, 0.92], [3800, 1], [5200, 0.97], [6200, 0.88], [6700, 0.82]];
const FLAT_SIX: VehicleDef['engine']['curve'] = [[0, 0.5], [2500, 0.75], [4000, 0.9], [5500, 1], [7000, 0.95], [8200, 0.85], [8600, 0.8]];
const DIESEL: VehicleDef['engine']['curve'] = [[0, 0.55], [1200, 0.8], [1700, 1], [2800, 1], [3600, 0.82], [4400, 0.62]];

const civica: VehicleDef = {
  id: 'halden_civica', brand: 'Halden', model: 'Civica', class: 'compact',
  body: BODIES.halden_civica,
  mass: 1180, frontWeight: 0.61, comHeight: 0.52,
  front: { frequency: 1.55, bump: 0.32, rebound: 0.5, bumpTravel: 0.1, antiRoll: 0.12, grip: 1, tyreWidth: 0.195 },
  rear: { frequency: 1.7, bump: 0.32, rebound: 0.5, bumpTravel: 0.1, antiRoll: 0.18, grip: 1, tyreWidth: 0.195 },
  steering: { maxAngle: 0.62, speedRef: 11, rate: 3.2 },
  engine: { idleRpm: 850, redlineRpm: 6800, peakTorque: 172, curve: NA_PETROL, engineBrake: 0.18, sound: 'petrol', cylinders: 4, volume: 0.8 },
  gearbox: { ratios: [3.42, 1.95, 1.33, 1.03, 0.82], reverse: 3.3, finalDrive: 4.2, shiftTime: 0.28, efficiency: 0.9 },
  drivetrain: 'fwd',
  traction: 1,
  stability: 0.8,
  brakes: { torque: 3900, frontBias: 0.68, handbrake: 1800 },
  tyres: { grip: 0.96, peakSlip: 0.13, slide: 0.78, rollingResistance: 0.013 },
  aero: { topSpeed: 44, downforce: 0, downforceFront: 0.5 },
  wheels: { rim: 'spoke5', rimRadius: 0.2, rimColor: '#c9ccd1', caliperColor: '#3a3d42' },
  paint: '#2c7fc4',
};

const sereno: VehicleDef = {
  id: 'brisa_sereno', brand: 'Brisa', model: 'Sereno', class: 'sedan',
  body: BODIES.brisa_sereno,
  mass: 1480, frontWeight: 0.6, comHeight: 0.54,
  front: { frequency: 1.45, bump: 0.3, rebound: 0.5, bumpTravel: 0.11, antiRoll: 0.14, grip: 1, tyreWidth: 0.215 },
  rear: { frequency: 1.6, bump: 0.3, rebound: 0.5, bumpTravel: 0.11, antiRoll: 0.16, grip: 1, tyreWidth: 0.215 },
  steering: { maxAngle: 0.6, speedRef: 12, rate: 3 },
  engine: { idleRpm: 800, redlineRpm: 6500, peakTorque: 250, curve: TURBO_FOUR, engineBrake: 0.16, sound: 'petrol', cylinders: 4, volume: 0.8 },
  gearbox: { ratios: [3.6, 2.08, 1.42, 1.06, 0.84, 0.68], reverse: 3.4, finalDrive: 3.65, shiftTime: 0.25, efficiency: 0.9 },
  drivetrain: 'fwd',
  traction: 1,
  stability: 0.9,
  brakes: { torque: 4800, frontBias: 0.66, handbrake: 2000 },
  tyres: { grip: 1.02, peakSlip: 0.12, slide: 0.78, rollingResistance: 0.012 },
  aero: { topSpeed: 50, downforce: 0, downforceFront: 0.5 },
  wheels: { rim: 'twin5', rimRadius: 0.229, rimColor: '#b9bec5', caliperColor: '#3a3d42' },
  paint: '#3a3f46',
};

const ridgeback: VehicleDef = {
  id: 'vantor_ridgeback', brand: 'Vantor', model: 'Ridgeback', class: 'suv',
  body: BODIES.vantor_ridgeback,
  mass: 1980, frontWeight: 0.54, comHeight: 0.72,
  front: { frequency: 1.3, bump: 0.28, rebound: 0.48, bumpTravel: 0.14, antiRoll: 0.2, grip: 1, tyreWidth: 0.245 },
  rear: { frequency: 1.45, bump: 0.28, rebound: 0.48, bumpTravel: 0.14, antiRoll: 0.18, grip: 1, tyreWidth: 0.245 },
  steering: { maxAngle: 0.58, speedRef: 12, rate: 2.8 },
  engine: { idleRpm: 750, redlineRpm: 6200, peakTorque: 400, curve: TURBO_SIX, engineBrake: 0.16, sound: 'petrol', cylinders: 6, volume: 0.85 },
  gearbox: { ratios: [4.7, 3.13, 2.1, 1.67, 1.29, 1, 0.84, 0.67], reverse: 3.3, finalDrive: 3.3, shiftTime: 0.22, efficiency: 0.86 },
  drivetrain: 'awd', awdFront: 0.4,
  traction: 1,
  stability: 1,
  brakes: { torque: 6200, frontBias: 0.64, handbrake: 2400 },
  tyres: { grip: 0.9, peakSlip: 0.14, slide: 0.75, rollingResistance: 0.014 },
  aero: { topSpeed: 48, downforce: 0, downforceFront: 0.5 },
  wheels: { rim: 'spoke5', rimRadius: 0.241, rimColor: '#3b3e44', caliperColor: '#2b2d31' },
  paint: '#2f4a3c',
};

const stallion: VehicleDef = {
  id: 'marlow_stallion_gt', brand: 'Marlow', model: 'Stallion GT', class: 'muscle',
  body: BODIES.marlow_stallion_gt,
  mass: 1720, frontWeight: 0.55, comHeight: 0.5,
  front: { frequency: 1.5, bump: 0.3, rebound: 0.5, bumpTravel: 0.1, antiRoll: 0.2, grip: 1, tyreWidth: 0.255 },
  rear: { frequency: 1.6, bump: 0.3, rebound: 0.5, bumpTravel: 0.1, antiRoll: 0.14, grip: 1, tyreWidth: 0.275 },
  steering: { maxAngle: 0.58, speedRef: 13, rate: 3 },
  engine: { idleRpm: 700, redlineRpm: 6600, peakTorque: 570, curve: BIG_V8, engineBrake: 0.2, sound: 'petrol', cylinders: 8, volume: 1 },
  gearbox: { ratios: [2.97, 2.07, 1.43, 1, 0.84, 0.56], reverse: 3.28, finalDrive: 3.55, shiftTime: 0.24, efficiency: 0.88 },
  drivetrain: 'rwd',
  traction: 0.6,
  stability: 0.35,
  brakes: { torque: 6500, frontBias: 0.62, handbrake: 2400 },
  tyres: { grip: 1.05, peakSlip: 0.11, slide: 0.72, rollingResistance: 0.013 },
  aero: { topSpeed: 62, downforce: 0, downforceFront: 0.5 },
  wheels: { rim: 'spoke5', rimRadius: 0.254, rimColor: '#2a2c30', caliperColor: '#a3141a' },
  paint: '#99121a',
};

const vela: VehicleDef = {
  id: 'solano_vela', brand: 'Solano', model: 'Vela', class: 'sports',
  body: BODIES.solano_vela,
  mass: 1420, frontWeight: 0.43, comHeight: 0.42,
  front: { frequency: 2, bump: 0.35, rebound: 0.55, bumpTravel: 0.07, antiRoll: 0.35, grip: 1, tyreWidth: 0.245 },
  rear: { frequency: 2.2, bump: 0.35, rebound: 0.55, bumpTravel: 0.07, antiRoll: 0.26, grip: 1, tyreWidth: 0.305 },
  steering: { maxAngle: 0.55, speedRef: 15, rate: 3.6 },
  engine: { idleRpm: 900, redlineRpm: 8400, peakTorque: 470, curve: FLAT_SIX, engineBrake: 0.2, sound: 'petrol', cylinders: 6, volume: 0.95 },
  gearbox: { ratios: [3.9, 2.6, 1.95, 1.55, 1.27, 1.06, 0.88], reverse: 3.5, finalDrive: 3.45, shiftTime: 0.12, efficiency: 0.9 },
  drivetrain: 'rwd',
  traction: 0.8,
  stability: 0.55,
  brakes: { torque: 8000, frontBias: 0.6, handbrake: 2600 },
  tyres: { grip: 1.18, peakSlip: 0.1, slide: 0.75, rollingResistance: 0.012 },
  aero: { topSpeed: 70, downforce: 900, downforceFront: 0.42 },
  wheels: { rim: 'turbine', rimRadius: 0.254, rimColor: '#1b1d21', caliperColor: '#e3b300' },
  paint: '#f26a0d',
};

const courier: VehicleDef = {
  id: 'atlas_courier', brand: 'Atlas', model: 'Courier', class: 'van',
  body: BODIES.atlas_courier,
  mass: 2150, frontWeight: 0.52, comHeight: 0.85,
  front: { frequency: 1.4, bump: 0.3, rebound: 0.5, bumpTravel: 0.12, antiRoll: 0.22, grip: 1, tyreWidth: 0.215 },
  rear: { frequency: 1.7, bump: 0.3, rebound: 0.5, bumpTravel: 0.12, antiRoll: 0.15, grip: 1, tyreWidth: 0.215 },
  steering: { maxAngle: 0.62, speedRef: 10, rate: 2.6 },
  engine: { idleRpm: 750, redlineRpm: 4400, peakTorque: 360, curve: DIESEL, engineBrake: 0.22, sound: 'diesel', cylinders: 4, volume: 0.9 },
  gearbox: { ratios: [4.71, 2.53, 1.53, 1, 0.76, 0.62], reverse: 4.2, finalDrive: 3.92, shiftTime: 0.3, efficiency: 0.88 },
  drivetrain: 'rwd',
  traction: 1,
  stability: 1,
  brakes: { torque: 6000, frontBias: 0.68, handbrake: 2200 },
  tyres: { grip: 0.86, peakSlip: 0.14, slide: 0.78, rollingResistance: 0.016 },
  aero: { topSpeed: 40, downforce: 0, downforceFront: 0.5 },
  wheels: { rim: 'steel', rimRadius: 0.203, rimColor: '#3a3d42', caliperColor: '#2b2d31' },
  paint: '#eef0f2',
};

const police: VehicleDef = {
  id: 'police_cruiser', brand: 'Marlow', model: 'Interceptor', class: 'muscle', role: 'police',
  body: BODIES.police_cruiser,
  mass: 1850, frontWeight: 0.55, comHeight: 0.53,
  front: { frequency: 1.55, bump: 0.32, rebound: 0.52, bumpTravel: 0.1, antiRoll: 0.22, grip: 1, tyreWidth: 0.245 },
  rear: { frequency: 1.65, bump: 0.32, rebound: 0.52, bumpTravel: 0.1, antiRoll: 0.18, grip: 1, tyreWidth: 0.245 },
  steering: { maxAngle: 0.6, speedRef: 13, rate: 3.2 },
  engine: { idleRpm: 700, redlineRpm: 6200, peakTorque: 530, curve: BIG_V8, engineBrake: 0.2, sound: 'petrol', cylinders: 8, volume: 1 },
  gearbox: { ratios: [4.7, 3.13, 2.1, 1.67, 1.29, 1, 0.84, 0.67], reverse: 3.3, finalDrive: 3.07, shiftTime: 0.2, efficiency: 0.88 },
  drivetrain: 'rwd',
  traction: 0.85,
  stability: 0.7,
  brakes: { torque: 6800, frontBias: 0.64, handbrake: 2600 },
  tyres: { grip: 1, peakSlip: 0.12, slide: 0.76, rollingResistance: 0.013 },
  aero: { topSpeed: 62, downforce: 0, downforceFront: 0.5 },
  wheels: { rim: 'steel', rimRadius: 0.229, rimColor: '#1d1f22', caliperColor: '#2b2d31' },
  paint: '#f4f5f6',
};

const ALL: VehicleDef[] = [
  civica,
  {
    ...civica, id: 'halden_civica_starter', model: 'Civica (used)',
    engine: { ...civica.engine, peakTorque: 150 },
    tyres: { ...civica.tyres, grip: 0.92 },
    aero: { ...civica.aero, topSpeed: 41 },
    wheels: { ...civica.wheels, rim: 'steel', rimColor: '#2b2d31' },
  },
  sereno,
  {
    ...sereno, id: 'brisa_sereno_lx', model: 'Sereno LX', mass: 1560,
    engine: { ...sereno.engine, peakTorque: 350, redlineRpm: 6800, curve: NA_SIX, cylinders: 6, volume: 0.9 },
    tyres: { ...sereno.tyres, grip: 1.05 },
    aero: { ...sereno.aero, topSpeed: 53 },
    wheels: { ...sereno.wheels, rim: 'spoke10', rimColor: '#d5d8dc' },
  },
  ridgeback,
  stallion,
  vela,
  {
    ...vela, id: 'solano_vela_r', model: 'Vela R', mass: 1390, traction: 0.65, stability: 0.4,
    engine: { ...vela.engine, peakTorque: 560, redlineRpm: 8600 },
    tyres: { ...vela.tyres, grip: 1.24 },
    aero: { ...vela.aero, topSpeed: 72, downforce: 1600 },
    wheels: { ...vela.wheels, rim: 'mesh', caliperColor: '#c8161d' },
  },
  courier,
  police,
];

export const VEHICLES: Readonly<Record<string, VehicleDef>> = Object.fromEntries(ALL.map((v) => [v.id, v]));

export function vehicleDef(id: string): VehicleDef | undefined {
  return VEHICLES[id.startsWith('vehicle:') ? id.slice(8) : id];
}

/** Engine torque share at an rpm (linear between curve points, clamped at the ends). */
export function torqueShare(curve: VehicleDef['engine']['curve'], rpm: number): number {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i];
    if (rpm <= r1) {
      const [r0, t0] = curve[i - 1];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return curve[curve.length - 1][1];
}
