// The vocabulary every building is written in, and the constants all of them share.
//
// A building is a `MapSource`: plain data (rooms, doors, cameras, props, ...) that
// `buildMap` turns into tile grids and lookup tables. The sources live next to
// this file (meridian.ts, ashcombe.ts, northgate.ts) and are registered in build.ts.
//
// Every building uses the same 52x31 grid (1 tile = 1 metre) on two floors (0 ground,
// 1 basement) and the same four power zones and eight alarm zones, so grid indexing,
// zone tables and the wire protocol stay global. Rooms are listed by interior rectangle
// [x1, y1, x2, y2] (inclusive); every tile inside the shell that is not carved by a room,
// door or outdoor area is wall, and everything outside the shell that is not outdoor is solid ground.

import type { AlarmZoneId, DoorKind, DoorMode, FloorId, PowerZoneId } from "../types";
import type { EmployeeSpec } from "../config";

export const GRID_W = 52;
export const GRID_H = 31;
/** the original bank's shell; every source names its own (`MapSource.shell`) */
export const BUILDING = { x1: 0, y1: 0, x2: 47, y2: 26 };

export type Rect = [number, number, number, number];

export interface RoomDef {
  id: string;
  name: string;
  floor: FloorId;
  rect: Rect;
  zone: PowerZoneId;
  alarm: AlarmZoneId;
  /** 0 public · 1 staff · 2 secure · 3 vault */
  level: 0 | 1 | 2 | 3;
  /** Light groups for this room; omitted means one group named after the room. */
  lights?: { id: string; name: string; rect: Rect }[];
  ups?: boolean;
  /** how the CCTV renderer finishes this room when its id is not one it knows: a floor material name and a wall colour */
  style?: { floor?: string; wall?: [number, number, number] };
}

export interface OutdoorDef {
  id: string;
  name: string;
  floor: FloorId;
  rect: Rect;
  light: number;
}

export interface DoorDef {
  id: string;
  name: string;
  floor: FloorId;
  tiles: [number, number][];
  kind: DoorKind;
  mode: DoorMode;
  glass?: boolean;
  zone: PowerZoneId;
  /** a door of the security office itself: it never counts against the lockdown limit */
  desk?: boolean;
}

export interface CameraDef {
  id: string;
  name: string;
  floor: FloorId;
  x: number;
  y: number;
  /** degrees, 0 = +x (east), 90 = +y (south) */
  yaw: number;
  fov: number;
  range: number;
  ptz?: boolean;
  outdoor?: boolean;
}

export type PropType =
  | "desk"
  | "reception"
  | "shelf"
  | "rack"
  | "panel"
  | "car"
  | "pillar"
  | "plant"
  | "bench"
  | "atm"
  | "kiosk"
  | "console"
  | "generator"
  | "tank"
  | "safe"
  | "deposit"
  | "loot"
  | "cabinet"
  | "sofa"
  | "pull"
  | "telecom"
  | "nvr"
  | "datacore"
  | "stairs"
  | "lockers"
  | "van"
  | "checkpoint";

export type InteractKind = "panel" | "generator" | "nvr" | "telecom" | "safe" | "loot" | "datacore" | "pull";

export interface PropDef {
  type: PropType;
  floor: FloorId;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PropSpec {
  height: number;
  blocksMove: boolean;
  blocksLOS: boolean;
  interact?: InteractKind;
}

export const PROP_SPECS: Record<PropType, PropSpec> = {
  desk: { height: 0.75, blocksMove: true, blocksLOS: false },
  reception: { height: 1.1, blocksMove: true, blocksLOS: false },
  shelf: { height: 2.1, blocksMove: true, blocksLOS: true },
  rack: { height: 2.0, blocksMove: true, blocksLOS: true },
  panel: { height: 2.0, blocksMove: true, blocksLOS: false, interact: "panel" },
  car: { height: 1.45, blocksMove: true, blocksLOS: true },
  pillar: { height: 3.0, blocksMove: true, blocksLOS: true },
  plant: { height: 1.2, blocksMove: true, blocksLOS: false },
  bench: { height: 0.45, blocksMove: true, blocksLOS: false },
  atm: { height: 1.6, blocksMove: true, blocksLOS: false },
  kiosk: { height: 1.0, blocksMove: true, blocksLOS: false },
  console: { height: 0.8, blocksMove: true, blocksLOS: false },
  generator: { height: 1.8, blocksMove: true, blocksLOS: true, interact: "generator" },
  tank: { height: 1.4, blocksMove: true, blocksLOS: false },
  safe: { height: 1.0, blocksMove: true, blocksLOS: false, interact: "safe" },
  deposit: { height: 2.4, blocksMove: true, blocksLOS: true },
  loot: { height: 1.0, blocksMove: true, blocksLOS: false, interact: "loot" },
  cabinet: { height: 1.3, blocksMove: true, blocksLOS: false },
  sofa: { height: 0.7, blocksMove: true, blocksLOS: false },
  pull: { height: 0, blocksMove: false, blocksLOS: false, interact: "pull" },
  telecom: { height: 1.8, blocksMove: true, blocksLOS: false, interact: "telecom" },
  nvr: { height: 2.0, blocksMove: true, blocksLOS: true, interact: "nvr" },
  datacore: { height: 1.2, blocksMove: true, blocksLOS: false, interact: "datacore" },
  stairs: { height: 0, blocksMove: false, blocksLOS: false },
  lockers: { height: 1.9, blocksMove: true, blocksLOS: false },
  van: { height: 2.0, blocksMove: true, blocksLOS: true },
  checkpoint: { height: 1.0, blocksMove: true, blocksLOS: false },
};

export interface VentDef {
  id: string;
  name: string;
  a: { f: FloorId; x: number; y: number };
  b: { f: FloorId; x: number; y: number };
}

export interface PortalDef {
  id: string;
  kind: "stairs" | "elevator";
  name: string;
  x: number;
  y: number;
}

export interface SensorDef {
  id: string;
  room: string;
  armed: boolean;
}

export interface EntryDef {
  id: string;
  name: string;
  floor: FloorId;
  spawn: [number, number];
  door: string;
}

export interface DockDef {
  id: string;
  name: string;
  floor: FloorId;
  x: number;
  y: number;
  route: [number, number][];
}



/** One building, as authored. See build.ts for how it becomes a `GameMap`. */
export interface MapSource {
  id: string;
  /** the building's footprint; everything outside it is street, alley, ramp or ground */
  shell: Rect;
  rooms: RoomDef[];
  outdoors: OutdoorDef[];
  doors: DoorDef[];
  cameras: CameraDef[];
  props: PropDef[];
  /** stairs and lift: one tile, the same on both floors */
  portals: PortalDef[];
  vents: VentDef[];
  sensors: SensorDef[];
  entries: EntryDef[];
  docks: DockDef[];
  /** glass counter tiles: they stop people, not sight */
  counters?: [number, number][];
  /** rooms whose lights are switched off on a night shift */
  dark: string[];
  /** the night staff (two people; badges B-1184 and B-2207 are the ones the crew knows) */
  staff: EmployeeSpec[];
  /** where the police step out, and what the log calls the place */
  police: { spawn: [number, number][]; at: string };
  /** the vault: the door that seals it (kind "vault", 2 tiles) and the room behind it */
  vault: { door: string; room: string };
  /** cameras over the ways through the building, most important first: what a careful operator keeps on the wall */
  choke: string[];
  /** every other camera, in the order a patrol of the wall would cycle them */
  rotation: string[];
  /** cameras that make good pictures when nothing is happening (the title screen's tour) */
  showcase: string[];
  /** the nine feeds on the wall when a shift starts */
  deskFeeds: string[];
  /** this building's names for the shared zones, where they differ from the defaults below */
  zoneNames?: { power?: Partial<Record<PowerZoneId, string>>; alarm?: Partial<Record<AlarmZoneId, string>> };
}

// ---------------------------------------------------------------- shared zones
export const POWER_ZONES: { id: PowerZoneId; name: string }[] = [
  { id: "L0W", name: "Ground West" },
  { id: "L0E", name: "Ground East" },
  { id: "B1C", name: "Basement Core" },
  { id: "B1S", name: "Basement Service" },
];

export const ALARM_ZONES: { id: AlarmZoneId; name: string }[] = [
  { id: "lobby", name: "Public Lobby" },
  { id: "offices", name: "Office Wing" },
  { id: "service_l0", name: "Ground Service" },
  { id: "staff", name: "Staff Area" },
  { id: "core", name: "Stair & Lift Core" },
  { id: "service_b1", name: "Basement Service" },
  { id: "parking", name: "Parking" },
  { id: "vault", name: "Vault" },
];

/** @deprecated the original bank's entries. Read `getMap().entries` for the building being played. */
export { ENTRIES } from "./meridian";
