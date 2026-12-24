// Plain data that goes in and out, and the axes it is given in.

export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }
export type Axes = 'y-up' | 'y-up-left' | 'z-up';

const builtIn = ['asphalt', 'asphalt-wet', 'concrete', 'gravel', 'dirt', 'mud', 'sand', 'grass', 'snow', 'ice', 'metal', 'rumble'] as const;
/** One of the built-in surfaces, or one that you have made with `setSurface`. */
export type SurfaceName = (typeof builtIn)[number] | (string & {});
/** The built-in surfaces, in the order of their numbers. */
export const surfaces: readonly SurfaceName[] = builtIn;
/** What the ground is made of. Everything after `water` is for soft ground: Bekker's pressure-sinkage and Mohr-Coulomb's shear strength. */
export interface Surface {
  /** Peak friction, compared with dry asphalt. */ grip: number; /** Sliding friction / peak friction. */ slide: number; /** Extra rolling resistance coefficient. */ rolling: number;
  /** Height and wavelength of the bumps that tires feel [m]. */ roughness: number; roughnessLength: number; /** Depth of the water on it [m]. */ water: number;
  /** Stiffness of the soil [N/m^(n+1)], [N/m^(n+2)]; both 0: hard ground. */ kc: number; kphi: number; n: number;
  /** Shear strength [Pa], and the tangent of the friction angle. */ cohesion: number; tanPhi: number; /** How far soil moves before it is as strong as that [m]. */ shearK: number;
  density: number; /** Of the soft layer, with hard ground below it [m]; 0: no bottom. */ depth: number;
}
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
  onGround: boolean; surface: SurfaceName; /** Without air, so that it runs on its rim. */ flat: boolean; /** And off its seat on the rim, by cornering on it. */ debeaded: boolean;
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
export const memberKinds = ['frame', 'arm', 'spring', 'bar'] as const;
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
export interface BodyOptions { shape: 'box' | 'sphere' | 'cylinder'; halfExtents?: Vec3; radius?: number; halfHeight?: number; mass: number; /** Of bodywork that rubs on it. Left out, it goes by the surface. */ friction?: number; surface?: SurfaceName }

/** A mesh that bends with its car: see `DeformingMesh`, or `RemoteMesh` for a world in a worker. */
export interface Deforming {
  readonly positions: Float32Array; readonly normals: Float32Array; readonly indices: Uint32Array;
  /** How badly each vertex has suffered, 0 as built to 1 crushed: for scratched paint and bare metal. */
  readonly wear: Float32Array;
  /** 'moved': upload positions and normals. 'torn': the indices as well. */
  update(): 'same' | 'moved' | 'torn';
  dispose(): void;
}
/** One belt of a tracked vehicle, made of `shoeMesh()` many times over. */
export interface Belt {
  /** Where each shoe goes, relative to the vehicle's `position`/`rotation`: 16 numbers, column by column, as instanced meshes take them. */
  readonly matrices: Float32Array;
  /** Brings them up to date. Returns how many shoes to draw: 0 once the belt has come off. */
  update(): number;
  dispose(): void;
}
/** Your own car model. Vertices are relative to the vehicle's `position`/`rotation`. `panels` may name the part of the car for each vertex. */
export interface ModelMesh { positions: ArrayLike<number>; indices: ArrayLike<number>; panels?: ArrayLike<PanelName | null> }
/** What it takes to draw a car. `Vehicle` and `RemoteVehicle` both do. */
export interface DrawableVehicle {
  readonly position: Vec3; readonly rotation: Quat; readonly wheels: readonly WheelState[]; readonly info: VehicleInfo; readonly shape: number; readonly brake: number;
  bodyMesh(): MeshData; wheelMesh(wheel: number): MeshData; deformBody(): Deforming; deform(mesh: ModelMesh): Deforming;
  shoeMesh(): MeshData | null; belts(): Belt[];
}

/** Thrown for a bad vehicle file. `problems` has one entry per field to fix. */
export class VehicleFileError extends Error {
  constructor(public readonly problems: string[]) { super('Vehicle file has problems:\n  ' + problems.join('\n  ')); this.name = 'VehicleFileError'; }
}

export const v3 = (): Vec3 => ({ x: 0, y: 0, z: 0 });
export const q4 = (): Quat => ({ x: 0, y: 0, z: 0, w: 1 });

/** @internal Moves vectors and rotations between the host's axes and the core's (z up). */
export class Frame {
  /** Names of the surfaces by their number in the core. */ readonly surfaces: SurfaceName[] = [...surfaces];
  constructor(readonly axes: Axes) {}
  surfaceId(s: SurfaceName): number { const i = this.surfaces.indexOf(s); if (i < 0) throw new Error(`there is no surface "${s}"; the built-in ones are ${surfaces.join(', ')}, and setSurface makes your own`); return i; }
  /** The number of a surface that may be new. */
  surfaceSlot(s: SurfaceName): number { let i = this.surfaces.indexOf(s); if (i < 0) { if (this.surfaces.length >= 32) throw new Error('setSurface: there can be 32 surfaces at most'); i = this.surfaces.push(s) - 1; } return i; }
  toCore(v: Vec3): [number, number, number] { return this.axes === 'z-up' ? [v.x, v.y, v.z] : this.axes === 'y-up' ? [v.x, -v.z, v.y] : [v.x, v.z, v.y]; }
  fromCore(o: Vec3, x: number, y: number, z: number): Vec3 { if (this.axes === 'z-up') { o.x = x; o.y = y; o.z = z; } else if (this.axes === 'y-up') { o.x = x; o.y = z; o.z = -y; } else { o.x = x; o.y = z; o.z = y; } return o; }
  // A mirrored frame reverses the sense of rotation, so the vector part changes sign.
  quatToCore(q: Quat): [number, number, number, number] { const [x, y, z] = this.toCore(q); return this.axes === 'y-up-left' ? [-x, -y, -z, q.w] : [x, y, z, q.w]; }
  quatFromCore(o: Quat, x: number, y: number, z: number, w: number): Quat { this.fromCore(o, x, y, z); if (this.axes === 'y-up-left') { o.x = -o.x; o.y = -o.y; o.z = -o.z; } o.w = w; return o; }
}
