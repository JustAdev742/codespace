import type { Vec3 } from '../core/math.ts';
import type { Rarity, WeaponId } from '../config/balance.ts';

/** Bits of `InputCommand.buttons`. */
export const Button = {
  Fire: 1 << 0,
  Aim: 1 << 1,
  Jump: 1 << 2,
  Sprint: 1 << 3,
  Crouch: 1 << 4,
  Reload: 1 << 5,
  Interact: 1 << 6,
  Shoulder: 1 << 7,
  Next: 1 << 8,
  Prev: 1 << 9,
} as const;

/**
 * Everything a player or a bot can tell the simulation in one tick. The simulation has no other
 * input, so a list of these plus the seed replays a match exactly.
 */
export interface InputCommand {
  /** Right is +1. */
  moveX: number;
  /** Forward is +1. */
  moveY: number;
  /** View change this tick in radians. */
  lookYaw: number;
  lookPitch: number;
  buttons: number;
  /** 0-4 selects a weapon, -1 leaves the choice alone. */
  slot: number;
}

export const emptyCommand = (): InputCommand => ({
  moveX: 0, moveY: 0, lookYaw: 0, lookPitch: 0, buttons: 0, slot: -1,
});

export type Surface = 'paper' | 'card' | 'grass' | 'foil' | 'vellum' | 'ink';

export type PieceLook =
  | 'panel' | 'card' | 'stack' | 'envelope' | 'ruler' | 'foil' | 'vellum' | 'post' | 'crate'
  | 'counter' | 'roof' | 'base' | 'hidden';

/** A solid piece of level geometry. Position is the centre. Rotation is applied Y, X, Z. */
export interface StaticPiece {
  shape: 'box' | 'wedge' | 'cylinder';
  look: PieceLook;
  surface: Surface;
  x: number; y: number; z: number;
  rx: number; ry: number; rz: number;
  sx: number; sy: number; sz: number;
  tint: number;
  collide: boolean;
}

export interface Terrain {
  /** Triangle soup vertices shared by the collider and the mesh, so feet match what is drawn. */
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface Level {
  name: string;
  inkLevel: number;
  terrain: Terrain;
  pieces: StaticPiece[];
  spawn: { x: number; y: number; z: number; yaw: number };
  surfaceAt(x: number, z: number): Surface;
  heightAt(x: number, z: number): number;
}

export type DamageCause = WeaponId | 'fall' | 'ink';

export type SimEvent =
  | {
      type: 'shot'; fighter: number; weapon: WeaponId; rarity: Rarity;
      origin: Vec3; dir: Vec3; ends: Vec3[]; last: boolean;
    }
  | { type: 'dry'; fighter: number }
  | { type: 'impact'; weapon: WeaponId; point: Vec3; normal: Vec3; surface: Surface }
  | {
      type: 'damage'; target: number; source: number; cause: DamageCause; amount: number;
      toLaminate: number; toHealth: number; headshot: boolean; brokeLaminate: boolean;
      defeated: boolean; point: Vec3; dir: Vec3; distance: number;
    }
  | { type: 'explosion'; point: Vec3; normal: Vec3; radius: number; ignites: boolean; source: number }
  | { type: 'disc'; disc: number; points: number; bull: boolean; point: Vec3; fighter: number }
  | { type: 'step'; fighter: number; surface: Surface; loud: number; left: boolean }
  | { type: 'jump'; fighter: number }
  | { type: 'land'; fighter: number; speed: number; surface: Surface }
  | { type: 'slide'; fighter: number }
  | { type: 'mantle'; fighter: number; height: number; duration: number }
  | { type: 'glide'; fighter: number; open: boolean }
  | { type: 'reload'; fighter: number; weapon: WeaponId; phase: 'start' | 'round' | 'end' | 'cancel'; duration: number }
  | { type: 'equip'; fighter: number; weapon: WeaponId; duration: number }
  | { type: 'refold'; fighter: number }
  | { type: 'splash'; fighter: number }
  | { type: 'interact'; fighter: number; target: string }
  | { type: 'drill'; phase: 'start' | 'end'; score: number; hits: number; shots: number }
  | { type: 'course'; phase: 'start' | 'gate' | 'end' | 'cancel'; gate: number; time: number }
  | { type: 'stock'; rarity: Rarity };
