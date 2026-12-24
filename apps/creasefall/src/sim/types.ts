import type { Vec3 } from '../core/math.ts';
import type { Rarity, Stock, WeaponId } from '../config/balance.ts';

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
  /** Folds the chosen piece for as long as it is held. */
  Place: 1 << 10,
  Refold: 1 << 11,
  Stock: 1 << 12,
  /** Uses the chosen gadget. Held, it keeps going. */
  Gadget: 1 << 13,
  GadgetNext: 1 << 14,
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
  /** 0-3 takes a sheet in hand to fold that piece, -2 goes back to the weapon, -1 leaves the choice alone. */
  piece: number;
}

export const emptyCommand = (): InputCommand => ({
  moveX: 0, moveY: 0, lookYaw: 0, lookPitch: 0, buttons: 0, slot: -1, piece: -1,
});

export type Surface = 'paper' | 'card' | 'grass' | 'foil' | 'vellum' | 'ink' | 'pleat';

export type PieceLook =
  | 'panel' | 'card' | 'stack' | 'envelope' | 'ruler' | 'foil' | 'vellum' | 'post' | 'crate'
  | 'counter' | 'roof' | 'base' | 'hidden'
  // The island's own.
  | 'wall' | 'floor' | 'cabinet' | 'drawer' | 'flute' | 'lantern' | 'staple' | 'pad' | 'pencil' | 'eraser' | 'pleat' | 'plank' | 'tower' | 'tape';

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

export type PropKind = 'pine' | 'fan' | 'blossom' | 'rock' | 'reed' | 'boat' | 'crane' | 'smoke' | 'string' | 'sign' | 'nest';
/** Scenery with a fixed place. Whatever can be bumped into also has hidden pieces of its own. */
export interface Prop { kind: PropKind; x: number; y: number; z: number; ry: number; s: number; tint: number }

/** Where something may lie at the start of a match. */
export interface Spot { x: number; y: number; z: number; yaw: number; envelope: boolean }

/** A column of warm air that lifts planes. */
export interface Warm { x: number; y: number; z: number; radius: number; height: number }

/** A house with floors one can stand on, for finding the way inside it. Stair `n` leads from storey n to the next. */
export interface HousePlan {
  x: number; y: number; z: number; ry: number; w: number; d: number;
  /** Beside the foot of the stairs, at the foot, and past the top. */
  stairs: Array<{ side: Vec3; foot: Vec3; top: Vec3 } | null>;
}

export interface Level {
  name: string;
  houses?: HousePlan[];
  /** Both ends of every bridge deck, for bots: between them the way is a straight line. */
  bridges?: ReadonlyArray<{ a: Vec3; b: Vec3 }>;
  props?: Prop[];
  spots?: Spot[];
  warm?: Warm[];
  /** Where the ink stands when a match begins. `Sim.ink` holds where it is now. */
  inkLevel: number;
  /** Height of storey 0 of the folding grid. */
  foldBase: number;
  terrain: Terrain;
  pieces: StaticPiece[];
  spawn: { x: number; y: number; z: number; yaw: number };
  surfaceAt(x: number, z: number): Surface;
  heightAt(x: number, z: number): number;
  /** Ground that fire can run over. */
  dryAt(x: number, z: number): boolean;
  /** Extent of the ground, for the fire grid. */
  bounds: { x0: number; z0: number; x1: number; z1: number };
}

export type DamageCause = WeaponId | 'fall' | 'ink' | 'fire';
export type GadgetId = 'fan' | 'blotter' | 'decoy' | 'ribbon';

export type PieceKind = 0 | 1 | 2 | 3;
/** Why a piece cannot go where it is wanted. */
/** How a piece came to an end. */
export type Gone = 'broken' | 'fell' | 'burnt' | 'cleared';
export type FoldWhy = 'taken' | 'floating' | 'buried' | 'blocked' | 'sheets';

export type SimEvent =
  | {
      type: 'shot'; fighter: number; weapon: WeaponId; rarity: Rarity;
      origin: Vec3; dir: Vec3; ends: Vec3[]; last: boolean;
    }
  | { type: 'dry'; fighter: number }
  | { type: 'impact'; weapon: WeaponId; point: Vec3; normal: Vec3; surface: Surface; piece: number }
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
  | { type: 'panic'; fighter: number; kind: string }
  | { type: 'interact'; fighter: number; target: string }
  | { type: 'drill'; phase: 'start' | 'end'; score: number; hits: number; shots: number }
  | { type: 'course'; phase: 'start' | 'gate' | 'end' | 'cancel'; gate: number; time: number }
  | { type: 'stock'; rarity: Rarity }
  | { type: 'stance'; fighter: number; piece: number }
  | { type: 'sheet'; fighter: number; stock: Stock }
  | { type: 'fold'; piece: number; fighter: number; kind: PieceKind; stock: Stock; at: Vec3 }
  | { type: 'nofold'; fighter: number; why: FoldWhy }
  | { type: 'cut'; piece: number; fighter: number; cut: number; stock: Stock; at: Vec3 }
  | { type: 'pieceHit'; piece: number; fighter: number; weapon: WeaponId; amount: number; left: number; max: number; stock: Stock; point: Vec3; normal: Vec3 }
  | { type: 'pieceGone'; piece: number; fighter: number; why: Gone; kind: PieceKind; stock: Stock; at: Vec3 }
  | { type: 'climb'; phase: 'start' | 'end' | 'cancel'; time: number }
  | { type: 'tower'; phase: 'cut' | 'back' }
  /** Something caught fire or went out. `piece` is -1 for grass. */
  | { type: 'ignite'; piece: number; by: number; at: Vec3 }
  | { type: 'douse'; piece: number; at: Vec3; wet: boolean }
  | { type: 'soaked'; piece: number; stock: Stock; at: Vec3 }
  | { type: 'alight'; fighter: number; on: boolean; how: 'flames' | 'burnt' | 'slide' | 'ink' | 'fan' }
  /** `warn` comes a few seconds before the wind really turns. Yaw is where it will blow. */
  | { type: 'wind'; phase: 'warn' | 'turn' | 'settled'; yaw: number }
  | { type: 'gust'; fighter: number; origin: Vec3; dir: Vec3 }
  | { type: 'blot'; fighter: number; id: number; at: Vec3; radius: number }
  | { type: 'blotGone'; id: number; at: Vec3 }
  | { type: 'gadget'; fighter: number; gadget: GadgetId }
  | { type: 'nogadget'; fighter: number; gadget: GadgetId }
  | { type: 'tide'; phase: 'warn' | 'rise' | 'high' | 'fall' | 'low' }
  | { type: 'match'; at: Vec3 }
  /** Somebody left the lighthouse. */
  | { type: 'launch'; fighter: number }
  | { type: 'spring'; fighter: number; at: Vec3 }
  | { type: 'open'; fighter: number; envelope: number; at: Vec3 }
  | { type: 'pickup'; fighter: number; item: number; kind: ItemKind; rarity: Rarity; amount: number; what: WeaponId | GadgetId | Stock | null; at: Vec3 }
  | { type: 'mend'; fighter: number; what: 'sleeve' | 'paste'; phase: 'start' | 'end' | 'cancel'; duration: number }
  | { type: 'ribbon'; fighter: number; phase: 'throw' | 'hold' | 'miss' | 'end'; at: Vec3 }
  | { type: 'decoy'; fighter: number; decoy: number; phase: 'out' | 'gone'; by: number; at: Vec3 }
  /** The closing ink. `calm`: the next line is known. `rise`: it is on the move. `sink`: the last hill goes too. */
  | { type: 'flood'; phase: number; stage: 'calm' | 'rise' | 'sink'; seconds: number }
  | { type: 'out'; fighter: number; by: number; cause: DamageCause; place: number; left: number }
  | { type: 'over'; winner: number };

export type ItemKind = 'weapon' | 'refill' | 'sheets' | 'sleeve' | 'paste' | 'gadget';
