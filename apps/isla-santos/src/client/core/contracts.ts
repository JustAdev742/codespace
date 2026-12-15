import { token } from './context';

/**
 * Cross-team contracts (owner: principal). The World & Gameplay team implements the
 * providers; the Online team consumes them (and vice versa for services). Changing a
 * contract is a principal decision because both teams build against it in parallel.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type PlayerMode = 'onfoot' | 'vehicle' | 'swimming' | 'falling' | 'ragdoll' | 'dead';

/**
 * Everything another client needs to draw a player convincingly. Kept small: it is
 * replicated at up to 20–30 Hz for every relevant player.
 */
export interface PlayerSnapshot {
  position: Vec3Like;
  /** Facing, radians; 0 = north (−z), clockwise positive. */
  heading: number;
  velocity: Vec3Like;
  mode: PlayerMode;
  /** Locomotion hint for remote animation: 0 idle .. 1 walk .. 2 run .. 3 sprint. */
  gait: number;
  crouched: boolean;
  aiming: boolean;
  /** Weapon catalogue id or null. */
  weapon: string | null;
  health: number;
  armor: number;
  /** When mode === 'vehicle'. */
  vehicle: VehicleSnapshot | null;
}

export interface VehicleSnapshot {
  /** Stable network id of the vehicle entity. */
  netId: string;
  /** Vehicle catalogue id (src/shared/content). */
  modelId: string;
  seat: number;
  position: Vec3Like;
  /** Quaternion x, y, z, w. */
  rotation: [number, number, number, number];
  velocity: Vec3Like;
  steer: number;
  throttle: number;
  brake: number;
  /** Engine RPM, for remote engine audio. */
  rpm: number;
  lights: boolean;
  siren: boolean;
  /** 0 = pristine .. 1 = wrecked; drives remote damage visuals. */
  damage: number;
  /** Customisation blob (paint, wheels...) as the garage service stores it. */
  tuning: Record<string, unknown> | null;
}

/** Provided by gameplay. */
export interface LocalPlayerApi {
  snapshot(): PlayerSnapshot;
  /** Server corrections and spawns. */
  teleport(position: Vec3Like, heading?: number): void;
  setHealth(health: number, armor?: number): void;
}
export const LocalPlayerToken = token<LocalPlayerApi>('local-player');

/** Character appearance as persisted by the profile service and rendered by gameplay. */
export interface CharacterAppearance {
  bodyType: 'masculine' | 'feminine';
  /** 0..1 */
  height: number;
  build: number;
  skinTone: number;
  hairStyle: number;
  hairColor: number;
  facialHair: number;
  outfit: { top: number; topColor: string; legs: number; legsColor: string; shoes: number; shoesColor: string; hat: number; glasses: number };
}

export const DEFAULT_APPEARANCE: CharacterAppearance = {
  bodyType: 'masculine', height: 0.5, build: 0.5, skinTone: 0.45, hairStyle: 1, hairColor: 0.15, facialHair: 0,
  outfit: { top: 1, topColor: '#2f3b4c', legs: 1, legsColor: '#1f2329', shoes: 1, shoesColor: '#d8d4cc', hat: 0, glasses: 0 },
};

/** A visual stand-in for another player, driven by interpolated snapshots. */
export interface RemoteAvatar {
  apply(snapshot: PlayerSnapshot): void;
  setDisplayName(name: string): void;
  dispose(): void;
}

/** Provided by gameplay; the online client uses it to visualise other players. */
export interface RemoteAvatarFactory {
  create(id: string, appearance: CharacterAppearance): RemoteAvatar;
}
export const RemoteAvatarFactoryToken = token<RemoteAvatarFactory>('remote-avatar-factory');

/** Provided by the world team: ground/world queries for any system. */
export interface WorldQueryApi {
  /** Terrain/road surface height (m) at (x, z), ignoring buildings. */
  groundHeight(x: number, z: number): number;
  /** Highest walkable surface below (x, y, z), including streamed buildings/bridges, or null. */
  surfaceBelow(x: number, y: number, z: number): number | null;
  /** Water surface elevation at (x, z) if over water, else null. */
  waterLevel(x: number, z: number): number | null;
  /** Human-readable place name (district, park, beach...). */
  locationName(x: number, z: number): string;
}
export const WorldQueryToken = token<WorldQueryApi>('world-query');
