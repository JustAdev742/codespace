// Where a session can start, and what else is on the road there.
import { GRAVEL, HILL, JUMP, MUD, POLE, ROUGH, SKIDPAD, WALL, WET, CRASH_LANE } from '../world/layout';

export interface Spawn { x: number; z: number; heading: number; speed?: number }
export interface Place {
  id: string; name: string; hint: string; spawn: Spawn;
  /** A second car, rolling freely. */
  other?: Spawn & { car: string };
  /** The same car as nodes and beams drives beside the player's. */
  versus?: boolean;
  /** Something to tow: a semitrailer for the truck, a caravan for everyone else. */
  tow?: boolean;
}

const EAST = 0, WEST = Math.PI, SOUTH = -Math.PI / 2;

export const places: Place[] = [
  { id: 'course', name: 'Handling course', hint: '1.9 km, climbs 15 m', spawn: { x: -172, z: -98, heading: EAST } },
  { id: 'strip', name: 'Launch strip', hint: '0 to 100 km/h, then brake', spawn: { x: -400, z: 0, heading: EAST } },
  { id: 'skidpad', name: 'Skidpad', hint: '61 m circle, hold it at the limit', spawn: { x: SKIDPAD.x + 30.5, z: SKIDPAD.z + 6, heading: -SOUTH } },
  { id: 'jump', name: 'Jump', hint: 'About 80 km/h clears the gap', spawn: { x: JUMP.x0 + 8, z: JUMP.z, heading: EAST } },
  { id: 'rough', name: 'Rough road', hint: 'Washboard, cobbles, potholes, humps', spawn: { x: ROUGH.x0 - 30, z: ROUGH.z, heading: EAST } },
  { id: 'mud', name: 'Mud pit', hint: 'Keep your momentum', spawn: { x: MUD.x - MUD.hx - 14, z: MUD.z, heading: EAST } },
  { id: 'hill', name: 'Test hill', hint: '20, 30 and 45 % grades', spawn: { x: HILL.x - 26, z: HILL.z0 + HILL.lane * 1.5, heading: EAST } },
  { id: 'wet', name: 'Wet and ice', hint: 'Left wheels wet, right wheels on ice', spawn: { x: WET.x0 - 26, z: WET.z + 0.4, heading: EAST } },
  { id: 'gravel', name: 'Gravel yard', hint: 'Slide it on the throttle', spawn: { x: GRAVEL.x + GRAVEL.hx + 8, z: GRAVEL.z + 8, heading: WEST } },
  { id: 'wall', name: 'Crash wall', hint: 'Rolls in at 56 km/h', spawn: { x: WALL.x - 46, z: 0, heading: EAST, speed: 56 / 3.6 } },
  { id: 'pole', name: 'Steel pole', hint: '30 cm wide, met at 50 km/h', spawn: { x: POLE.x - 34, z: POLE.z, heading: EAST, speed: 50 / 3.6 } },
  { id: 'duel', name: 'Car to car', hint: 'Half-overlap at 50 km/h each', spawn: { x: -38, z: CRASH_LANE.z - 0.45, heading: EAST, speed: 50 / 3.6 }, other: { x: 38, z: CRASH_LANE.z + 0.45, heading: WEST, speed: 50 / 3.6, car: 'sedan' } },
  { id: 'versus', name: 'Side by side', hint: 'The same car as nodes and beams, 56 km/h', spawn: { x: WALL.x - 46, z: -2.7, heading: EAST, speed: 56 / 3.6 }, versus: true },
  { id: 'tow', name: 'Trailers', hint: 'Tow, jackknife, uncouple', spawn: { x: -330, z: 0, heading: EAST }, tow: true },
];

/** Which trailer each car tows, and what the trailers look like. */
export const towed: Record<string, string> = { truck: 'semitrailer', sedan: 'caravan', hatch: 'caravan', pickup: 'caravan' };
/** Cars that the baseline can also be made from: four wheels and a body. */
export const twins = ['coupe', 'hatch', 'sedan', 'pickup'];

export interface CarChoice { id: string; name: string; note: string; paint: number; metal: number; rim?: number; matte?: boolean; cylinders: number; firing?: number[]; exhaust: number }
export const cars: CarChoice[] = [
  { id: 'coupe', name: 'Kestrel 330', note: 'Rear-drive coupe', paint: 0x1746b8, metal: 0.4, cylinders: 6, exhaust: 1.9 },
  { id: 'hatch', name: 'Pika GT', note: 'Front-drive hot hatch', paint: 0xc21a12, metal: 0.15, rim: 0x2b2e33, cylinders: 4, exhaust: 1.7 },
  { id: 'sedan', name: 'Meridian 1.5T', note: 'Front-drive family car', paint: 0x5f6d78, metal: 0.55, cylinders: 4, exhaust: 2.4 },
  { id: 'pickup', name: 'Hauler 1500', note: 'Four-wheel-drive truck', paint: 0x1f3a2c, metal: 0.35, cylinders: 8, exhaust: 2.8 },
  { id: 'buggy', name: 'Dune Hopper', note: 'Tube frame, long travel', paint: 0xd7601a, metal: 0, rim: 0x2b2e33, cylinders: 4, exhaust: 1.2 },
  { id: 'kart', name: 'Sprint Kart', note: 'Shifter kart, no suspension', paint: 0xe8a200, metal: 0, cylinders: 1, exhaust: 0.7 },
  { id: 'bike', name: 'Kestrel 1000', note: 'Motorcycle, rider included', paint: 0x8e1116, metal: 0.2, rim: 0x2b2e33, cylinders: 4, exhaust: 0.6 },
  { id: 'truck', name: 'Longhaul 460', note: 'Tractor unit, 12 gears', paint: 0x234a7a, metal: 0.2, cylinders: 6, exhaust: 3.4 },
  { id: 'bus', name: 'Metro 12', note: 'City bus, air springs', paint: 0xc7a23a, metal: 0, cylinders: 6, exhaust: 3.4 },
  { id: 'crawler', name: 'Badger', note: 'Tracked carrier, 12 t', paint: 0x5a5f3c, metal: 0, matte: true, cylinders: 6, exhaust: 2.6 },
];
export const trailers: CarChoice[] = [
  { id: 'semitrailer', name: 'Box Trailer 13.6', note: 'Semitrailer', paint: 0xd9dcdf, metal: 0, cylinders: 0, exhaust: 1 },
  { id: 'caravan', name: 'Wayside 420', note: 'Caravan', paint: 0xe9e4d6, metal: 0, cylinders: 0, exhaust: 1 },
];
