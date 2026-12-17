import type { ComponentType } from 'preact';
import type { WorldData } from '../../shared/world/gen/world';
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
  /** 0..100 (server-authoritative online). */
  health: number;
  /** 0..100. */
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
  /** Redline RPM of this model, so the HUD can scale its gauge. */
  redline?: number;
  /** Current gear: -1 reverse, 0 neutral, 1..n forward. */
  gear?: number;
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
  /** Name of the street at (x, z) from the generated street graph, if any. */
  streetName?(x: number, z: number): string | null;
  /** Ground material at (x, z) for footsteps, tyre grip and particles (roads → asphalt). */
  surfaceType?(x: number, z: number): Surface;
  /** True once static colliders within `radius` m of (x, z) exist, so a spawn there cannot fall through. */
  isReady?(x: number, z: number, radius: number): boolean;
}
export const WorldQueryToken = token<WorldQueryApi>('world-query');

/**
 * The generated island itself: terrain model, road network (edges, lanes, junction approaches,
 * lane connections and control), rail lines and city plans. Provided by the world team once the
 * world exists; traffic, pedestrians, missions and navigation read it. Read-only for consumers.
 * Signal timing for its junctions: src/shared/world/signals.ts.
 */
export const WorldDataToken = token<WorldData>('world-data');

// --- HUD-facing providers (optional: the UI degrades gracefully when absent) ---------------

/** Provided by the environment system (time of day / weather). */
export interface GameClockApi {
  /** Hours 0..24. */
  timeOfDay(): number;
  /** Day counter since the start of the save. */
  day(): number;
  /** Current weather id, e.g. 'clear', 'rain'. */
  weather(): string;
  /** Jump to a time of day (sleeping, missions). */
  setTimeOfDay?(hours: number): void;
  /** Set the clock exactly, day included (loading a save). */
  setClock?(hours: number, day: number): void;
  /** Hold a weather (missions); null returns to the forecast. */
  setWeather?(id: string | null): void;
  /** Game hours that pass per real second of play. */
  hoursPerSecond?(): number;
}
export const GameClockToken = token<GameClockApi>('game-clock');

/**
 * Provided by the atmosphere system: what the light and the weather are doing right now, for
 * anything that reacts to them (headlights and street lamps, how far AI can see, tyre grip,
 * who is out on the street). Consumers use ctx.tryGet and assume a dry clear day without it.
 */
export interface EnvironmentApi {
  /** 0 = full daylight .. 1 = full night; passes smoothly through dusk and dawn. */
  night(): number;
  /** 0 = dry .. 1 = soaked: how wet roads and pavements are. */
  wetness(): number;
  /** 0 = none .. 1 = downpour: rain falling right now. */
  rain(): number;
  /** How far things can be seen through haze, fog or rain, metres. */
  visibility(): number;
  /** Unit vector towards the main light: the sun by day, the moon at night. */
  lightDirection(): Vec3Like;
  /** Wind over the ground, m/s (x east, z south). */
  wind(): { x: number; z: number };
}
export const EnvironmentToken = token<EnvironmentApi>('environment');

/** Provided by the economy service (single-player or online). */
export interface WalletApi {
  cash(): number;
  bank(): number;
}
export const WalletToken = token<WalletApi>('wallet');

/** Provided by the police/wanted system. */
export interface WantedApi {
  /** 0 = clean .. 5 = maximum response. */
  level(): number;
  /** True while police have lost sight and are searching (HUD flashes). */
  searching(): boolean;
}
export const WantedToken = token<WantedApi>('wanted');

export type BlipIcon = 'player' | 'mission' | 'property' | 'business' | 'shop' | 'garage' | 'police' | 'hospital' | 'vehicle' | 'race' | 'activity' | 'friend' | 'target' | 'poi';

export interface Blip {
  id: string;
  x: number;
  z: number;
  icon: BlipIcon;
  label: string;
  /** CSS colour; defaults per icon. */
  color?: string;
  /** Show on the minimap edge when off-screen (mission targets). */
  pinned?: boolean;
}

/** Who set the waypoint: the player (on the map) or a mission (its next stop). */
export type WaypointKind = 'player' | 'mission';

/** A line along the roads for the minimap and the map: points in metres, in driving order. */
export interface RouteLine {
  x: readonly number[];
  z: readonly number[];
}

/** A countdown shown in the HUD's top-right column, e.g. a mission's time limit. */
export interface HudTimer {
  label: string;
  /** Seconds left. */
  seconds: number;
  /** Below this many seconds it turns red (default 30). */
  warnBelowS?: number;
}

/** Provided by the UI (principal). Gameplay and online systems push messages through it. */
export interface HudApi {
  /** Short help/notification toast (top-left). */
  notify(text: string, opts?: { durationS?: number; kind?: 'info' | 'success' | 'warning' | 'money' }): void;
  /** Current objective line (bottom centre); null clears. */
  setObjective(text: string | null): void;
  /** Dialogue subtitle. */
  subtitle(speaker: string, text: string, durationS?: number): void;
  /** Full-width banner, e.g. "MISSION PASSED". */
  banner(title: string, subtitle?: string, durationS?: number): void;
  /** Map/minimap markers. */
  setBlip(blip: Blip): void;
  removeBlip(id: string): void;
  /** Player-placed or mission waypoint (default kind: 'player'). */
  setWaypoint(x: number, z: number, kind?: WaypointKind): void;
  clearWaypoint(): void;
  waypoint(): { x: number; z: number; kind: WaypointKind } | null;
  /** The GPS line from the player to the waypoint (gameplay's GPS); null clears it. */
  setRoute(route: RouteLine | null): void;
  /** The HUD's countdown; null removes it. */
  setTimer(timer: HudTimer | null): void;
}
export const HudToken = token<HudApi>('hud');

/** Props every registered screen receives. */
export interface UiScreenProps {
  /** Close this screen (Back). */
  back(): void;
  /** Close every screen and return to gameplay. */
  closeAll(): void;
}

export interface UiScreenOptions {
  /** Pause single-player while open (default true). Online never pauses. */
  pauses?: boolean;
  /** Keep the HUD (and HUD widgets) visible underneath, e.g. a chat box (default false). */
  showHud?: boolean;
  /** Release the mouse pointer while open (default true). */
  releasePointer?: boolean;
  /** List the screen in the pause menu. `modes` limits the game modes it appears in. */
  menuEntry?: { label: string; detail?: string; modes?: ReadonlyArray<'story' | 'freeroam' | 'online'> };
}

/**
 * Provided by the UI (principal). Other teams add full-screen menus and always-on HUD widgets
 * without editing UI code. Screens share the stack with the built-in ones ('title', 'pause',
 * 'map', 'settings', 'controls'): Esc goes back, gameplay input is disabled while any screen
 * is open, and useMenuNav (src/client/ui/menus/nav.ts) gives keyboard/gamepad navigation.
 */
export interface UiApi {
  registerScreen(id: string, component: ComponentType<UiScreenProps>, opts?: UiScreenOptions): void;
  /** Mounted over gameplay whenever the HUD is visible (chat, player list, connection status). */
  registerHudWidget(id: string, component: ComponentType): void;
  open(id: string): void;
  back(): void;
  closeAll(): void;
  /** Top screen id, or null during gameplay. */
  current(): string | null;
  /** Called with the screen stack whenever it changes; returns an unsubscribe function. */
  onChange(fn: (screens: readonly string[]) => void): () => void;
}
export const UiToken = token<UiApi>('ui');

// --- Audio (provided by the principal's audio system; every method is safe before the
// --- browser allows sound — calls are dropped until the first user gesture) ------------

export type Surface = 'concrete' | 'asphalt' | 'tile' | 'grass' | 'dirt' | 'sand' | 'wood' | 'metal' | 'water';

export type SoundId =
  | 'footstep' | 'land' | 'punch' | 'splash' | 'door' | 'car_door' | 'impact' | 'glass' | 'pickup'
  | 'gunshot_pistol' | 'gunshot_smg' | 'gunshot_rifle' | 'gunshot_shotgun' | 'reload' | 'empty_click' | 'explosion' | 'thunder'
  | 'ui_move' | 'ui_select' | 'ui_back' | 'notify' | 'money' | 'checkpoint' | 'mission_passed' | 'mission_failed' | 'wanted_up';

export interface PlayOptions {
  /** World position; omit for a non-spatial (2D) sound. */
  position?: Vec3Like;
  /** Linear gain multiplier, default 1. */
  volume?: number;
  /** Playback-rate multiplier, default 1 (small random variation is added). */
  pitch?: number;
  /** Footsteps / landings. */
  surface?: Surface;
  /** 0..1 strength for impacts, landings, explosions; for thunder, how close the strike is (1 overhead). */
  intensity?: number;
}

export type LoopId = 'siren_wail' | 'siren_yelp' | 'horn' | 'tyre_squeal' | 'car_alarm' | 'fire';

export interface LoopHandle {
  set(p: { position?: Vec3Like; volume?: number; pitch?: number }): void;
  /** Fade out and release. */
  stop(fadeS?: number): void;
}

export interface EngineProfile {
  kind: 'petrol' | 'diesel' | 'electric' | 'bike' | 'turbine' | 'outboard';
  cylinders: number;
  idleRpm: number;
  redline: number;
  /** Overall loudness, default 1. */
  volume?: number;
}

export interface EngineVoice {
  /** Call every frame while the vehicle is relevant. */
  update(s: { position: Vec3Like; rpm: number; throttle: number; speed: number; slip?: number }): void;
  stop(): void;
}

export type AcousticSpace = 'outdoor' | 'interior' | 'tunnel' | 'underwater';

export interface AudioApi {
  play(sound: SoundId, opts?: PlayOptions): void;
  loop(id: LoopId, opts?: PlayOptions): LoopHandle;
  engine(profile: EngineProfile): EngineVoice;
  /** Where the listener is: reverb and filtering follow (interiors, tunnels, underwater). */
  setSpace(space: AcousticSpace): void;
  /** True once the browser has allowed audio to start. */
  readonly running: boolean;
}
export const AudioToken = token<AudioApi>('audio');
