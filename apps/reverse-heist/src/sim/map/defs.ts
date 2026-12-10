// The Meridian Trust building, 1180 Halverson Avenue.
// Two floors on identical 52x31 grids (1 tile = 1 metre). Building shell spans
// x0..47, y0..26; everything outside it is street, alley, ramp or solid ground.
// Rooms are listed by interior rectangle [x1, y1, x2, y2] (inclusive); every
// tile not carved by a room, door or outdoor area is wall or earth.

import type { AlarmZoneId, DoorKind, DoorMode, FloorId, PowerZoneId } from "../types";

export const GRID_W = 52;
export const GRID_H = 31;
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

// ---------------------------------------------------------------- rooms
export const ROOMS: RoomDef[] = [
  // Ground floor
  { id: "storage_a", name: "Storage A", floor: 0, rect: [1, 1, 8, 8], zone: "L0W", alarm: "service_l0", level: 1 },
  {
    id: "maint_l0",
    name: "Maintenance Corridor",
    floor: 0,
    rect: [10, 1, 46, 2],
    zone: "L0W",
    alarm: "service_l0",
    level: 1,
    lights: [
      { id: "maint_w", name: "Maintenance West", rect: [10, 1, 27, 2] },
      { id: "maint_e", name: "Maintenance East", rect: [28, 1, 46, 2] },
    ],
  },
  { id: "loans", name: "Loans Office", floor: 0, rect: [10, 4, 15, 8], zone: "L0W", alarm: "offices", level: 1 },
  { id: "accounts", name: "Accounts Office", floor: 0, rect: [17, 4, 21, 8], zone: "L0W", alarm: "offices", level: 1 },
  { id: "stairs_l0", name: "Stairwell (Ground)", floor: 0, rect: [23, 4, 27, 8], zone: "L0E", alarm: "core", level: 1 },
  { id: "elev_l0", name: "Elevator (Ground)", floor: 0, rect: [29, 6, 31, 8], zone: "L0E", alarm: "core", level: 1 },
  { id: "records", name: "Records Office", floor: 0, rect: [33, 4, 38, 8], zone: "L0E", alarm: "offices", level: 1 },
  { id: "manager", name: "Manager's Office", floor: 0, rect: [40, 4, 46, 8], zone: "L0E", alarm: "offices", level: 2 },
  { id: "corridor", name: "Office Corridor", floor: 0, rect: [10, 10, 38, 11], zone: "L0W", alarm: "offices", level: 1 },
  {
    id: "security",
    name: "Security Control",
    floor: 0,
    rect: [40, 10, 46, 15],
    zone: "L0E",
    alarm: "staff",
    level: 2,
    ups: true,
  },
  { id: "reception", name: "Reception", floor: 0, rect: [1, 10, 8, 21], zone: "L0W", alarm: "lobby", level: 0 },
  {
    id: "hall",
    name: "Banking Hall",
    floor: 0,
    rect: [10, 13, 29, 21],
    zone: "L0W",
    alarm: "lobby",
    level: 0,
    lights: [
      { id: "hall_w", name: "Banking Hall West", rect: [10, 13, 19, 21] },
      { id: "hall_e", name: "Banking Hall East", rect: [20, 13, 29, 21] },
    ],
  },
  { id: "teller", name: "Teller Line", floor: 0, rect: [31, 13, 38, 21], zone: "L0E", alarm: "staff", level: 1 },
  { id: "staff", name: "Staff Corridor", floor: 0, rect: [40, 17, 46, 25], zone: "L0E", alarm: "staff", level: 1 },
  { id: "vestibule", name: "Main Entrance", floor: 0, rect: [14, 23, 25, 25], zone: "L0W", alarm: "lobby", level: 0 },

  // Basement
  {
    id: "tunnel",
    name: "Service Tunnel",
    floor: 1,
    rect: [1, 1, 46, 2],
    zone: "B1S",
    alarm: "service_b1",
    level: 1,
    lights: [
      { id: "tunnel_w", name: "Service Tunnel West", rect: [1, 1, 24, 2] },
      { id: "tunnel_e", name: "Service Tunnel East", rect: [25, 1, 46, 2] },
    ],
  },
  { id: "electrical", name: "Electrical Room", floor: 1, rect: [1, 4, 7, 8], zone: "B1S", alarm: "service_b1", level: 2 },
  { id: "server", name: "Server Room", floor: 1, rect: [9, 4, 15, 8], zone: "B1S", alarm: "service_b1", level: 2 },
  { id: "storage_b", name: "Storage B", floor: 1, rect: [17, 4, 21, 8], zone: "B1S", alarm: "service_b1", level: 1 },
  { id: "stairs_b1", name: "Stairwell (Basement)", floor: 1, rect: [23, 4, 27, 8], zone: "B1C", alarm: "core", level: 1 },
  { id: "elev_b1", name: "Elevator (Basement)", floor: 1, rect: [29, 6, 31, 8], zone: "B1C", alarm: "core", level: 1 },
  { id: "vault_entry", name: "Vault Entrance", floor: 1, rect: [33, 4, 46, 11], zone: "B1C", alarm: "vault", level: 3 },
  { id: "lift_lobby", name: "Lift Lobby", floor: 1, rect: [23, 10, 31, 12], zone: "B1C", alarm: "core", level: 1 },
  {
    id: "parking",
    name: "Underground Parking",
    floor: 1,
    rect: [1, 10, 21, 25],
    zone: "B1S",
    alarm: "parking",
    level: 0,
    lights: [
      { id: "parking_n", name: "Parking North", rect: [1, 10, 21, 17] },
      { id: "parking_s", name: "Parking South", rect: [1, 18, 21, 25] },
    ],
  },
  { id: "generator", name: "Generator Room", floor: 1, rect: [23, 14, 31, 25], zone: "B1S", alarm: "service_b1", level: 2 },
  { id: "vault", name: "Main Vault", floor: 1, rect: [33, 13, 46, 25], zone: "B1C", alarm: "vault", level: 3 },
];

export const OUTDOORS: OutdoorDef[] = [
  { id: "street", name: "Halverson Avenue", floor: 0, rect: [0, 27, 51, 30], light: 0.55 },
  { id: "alley", name: "East Alley", floor: 0, rect: [48, 0, 51, 26], light: 0.28 },
  { id: "ramp", name: "Garage Ramp", floor: 1, rect: [8, 27, 12, 30], light: 0.35 },
  { id: "exterior_stair", name: "Exterior Stair", floor: 1, rect: [48, 0, 51, 3], light: 0.22 },
];

// ---------------------------------------------------------------- doors
export const DOORS: DoorDef[] = [
  // Ground floor
  { id: "d_storage_maint", name: "Storage A / Maintenance", floor: 0, tiles: [[9, 2]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_storage_recep", name: "Storage A / Reception", floor: 0, tiles: [[4, 9]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_recep_hall", name: "Reception / Hall", floor: 0, tiles: [[9, 17]], kind: "mag", mode: "open", glass: true, zone: "L0W" },
  { id: "d_recep_corr", name: "Reception / Office Corridor", floor: 0, tiles: [[9, 11]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_loans", name: "Loans Office", floor: 0, tiles: [[12, 9]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_accounts", name: "Accounts Office", floor: 0, tiles: [[19, 9]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_stairs_l0_n", name: "Stairwell North (L0)", floor: 0, tiles: [[25, 3]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_stairs_l0_s", name: "Stairwell South (L0)", floor: 0, tiles: [[25, 9]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_elev_l0", name: "Elevator Doors (L0)", floor: 0, tiles: [[30, 9]], kind: "mag", mode: "open", zone: "L0E" },
  { id: "d_records", name: "Records Office", floor: 0, tiles: [[35, 9]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_manager_maint", name: "Manager / Maintenance", floor: 0, tiles: [[43, 3]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_manager_records", name: "Manager / Records", floor: 0, tiles: [[39, 6]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_sec_corr", name: "Security Control", floor: 0, tiles: [[39, 11]], kind: "mag", mode: "lockdown", zone: "L0E" },
  { id: "d_sec_staff", name: "Security / Staff Corridor", floor: 0, tiles: [[43, 16]], kind: "mag", mode: "lockdown", zone: "L0E" },
  { id: "d_teller_staff", name: "Teller / Staff Corridor", floor: 0, tiles: [[39, 18]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_teller_corr", name: "Teller Back Door", floor: 0, tiles: [[34, 12]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_teller_gate", name: "Teller Gate", floor: 0, tiles: [[30, 20]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "s_hall", name: "Hall Shutter", floor: 0, tiles: [[19, 12], [20, 12]], kind: "shutter", mode: "open", zone: "L0W" },
  { id: "d_inner_lobby", name: "Inner Lobby Doors", floor: 0, tiles: [[19, 22], [20, 22]], kind: "mag", mode: "secure", glass: true, zone: "L0W" },
  { id: "d_main", name: "Main Entrance", floor: 0, tiles: [[19, 26], [20, 26]], kind: "exterior", mode: "secure", glass: true, zone: "L0W" },
  { id: "d_exit_east", name: "East Emergency Exit", floor: 0, tiles: [[47, 24]], kind: "exterior", mode: "secure", zone: "L0E" },
  { id: "d_exit_service", name: "Service Exit", floor: 0, tiles: [[47, 1]], kind: "exterior", mode: "secure", zone: "L0E" },
  // Basement
  { id: "d_electrical", name: "Electrical Room", floor: 1, tiles: [[4, 3]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_server", name: "Server Room", floor: 1, tiles: [[12, 3]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_storage_b_tunnel", name: "Storage B / Tunnel", floor: 1, tiles: [[19, 3]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_storage_b_parking", name: "Storage B / Parking", floor: 1, tiles: [[19, 9]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_stairs_b1_n", name: "Stairwell North (B1)", floor: 1, tiles: [[25, 3]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_stairs_b1_s", name: "Stairwell South (B1)", floor: 1, tiles: [[25, 9]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_elev_b1", name: "Elevator Doors (B1)", floor: 1, tiles: [[30, 9]], kind: "mag", mode: "open", zone: "B1C" },
  { id: "d_vault_service", name: "Vault Service Door", floor: 1, tiles: [[40, 3]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_exit_b1", name: "Basement Emergency Exit", floor: 1, tiles: [[47, 1]], kind: "exterior", mode: "secure", zone: "B1S" },
  { id: "s_tunnel", name: "Tunnel Shutter", floor: 1, tiles: [[32, 1], [32, 2]], kind: "shutter", mode: "open", zone: "B1S" },
  { id: "s_parking", name: "Parking Shutter", floor: 1, tiles: [[22, 11]], kind: "shutter", mode: "open", zone: "B1C" },
  { id: "d_vault_entry", name: "Vault Entrance Door", floor: 1, tiles: [[32, 10]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_generator", name: "Generator Room", floor: 1, tiles: [[27, 13]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_generator_side", name: "Generator Side Door", floor: 1, tiles: [[22, 20]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "v_vault", name: "Vault Door", floor: 1, tiles: [[39, 12], [40, 12]], kind: "vault", mode: "lockdown", zone: "B1C" },
  { id: "d_garage", name: "Garage Door", floor: 1, tiles: [[9, 26], [10, 26], [11, 26]], kind: "garage", mode: "secure", zone: "B1S" },
];

// ---------------------------------------------------------------- cameras
export const CAMERAS: CameraDef[] = [
  { id: "C01", name: "Main Entrance", floor: 0, x: 23, y: 23, yaw: 165, fov: 85, range: 12 },
  { id: "C02", name: "Banking Hall West", floor: 0, x: 10, y: 21, yaw: -40, fov: 80, range: 15 },
  { id: "C03", name: "Banking Hall East", floor: 0, x: 29, y: 13, yaw: 140, fov: 75, range: 15, ptz: true },
  { id: "C04", name: "Reception", floor: 0, x: 8, y: 21, yaw: 240, fov: 80, range: 13 },
  { id: "C05", name: "Office Corridor West", floor: 0, x: 10, y: 10, yaw: 4, fov: 50, range: 18 },
  { id: "C06", name: "Office Corridor East", floor: 0, x: 38, y: 11, yaw: 184, fov: 50, range: 18 },
  { id: "C07", name: "Maintenance West", floor: 0, x: 10, y: 1, yaw: 4, fov: 45, range: 20 },
  { id: "C08", name: "Maintenance East", floor: 0, x: 46, y: 2, yaw: 184, fov: 45, range: 20 },
  { id: "C09", name: "Stairwell (Ground)", floor: 0, x: 23, y: 8, yaw: -45, fov: 85, range: 7 },
  { id: "C10", name: "Teller Line", floor: 0, x: 38, y: 13, yaw: 130, fov: 80, range: 11, ptz: true },
  { id: "C11", name: "Staff Corridor", floor: 0, x: 46, y: 17, yaw: 110, fov: 65, range: 11 },
  { id: "C12", name: "Manager's Office", floor: 0, x: 46, y: 8, yaw: 215, fov: 85, range: 8 },
  { id: "C13", name: "Street Front", floor: 0, x: 27, y: 27, yaw: 180, fov: 70, range: 22, outdoor: true },
  { id: "C14", name: "East Alley", floor: 0, x: 49, y: 26, yaw: 270, fov: 45, range: 27, outdoor: true },
  { id: "C15", name: "Parking North", floor: 1, x: 1, y: 10, yaw: 40, fov: 80, range: 19, ptz: true },
  { id: "C16", name: "Parking South", floor: 1, x: 21, y: 25, yaw: 220, fov: 80, range: 19 },
  { id: "C17", name: "Lift Lobby", floor: 1, x: 31, y: 12, yaw: 195, fov: 80, range: 10 },
  { id: "C18", name: "Tunnel West", floor: 1, x: 1, y: 2, yaw: 2, fov: 45, range: 22 },
  { id: "C19", name: "Tunnel East", floor: 1, x: 46, y: 1, yaw: 182, fov: 45, range: 22 },
  { id: "C20", name: "Vault Entrance", floor: 1, x: 46, y: 4, yaw: 150, fov: 80, range: 15, ptz: true },
  { id: "C21", name: "Vault Interior", floor: 1, x: 33, y: 25, yaw: -40, fov: 90, range: 17 },
  { id: "C22", name: "Server Room", floor: 1, x: 15, y: 8, yaw: 220, fov: 85, range: 8 },
  { id: "C23", name: "Electrical Room", floor: 1, x: 7, y: 4, yaw: 135, fov: 85, range: 8 },
  { id: "C24", name: "Generator Room", floor: 1, x: 23, y: 14, yaw: 50, fov: 80, range: 13 },
  { id: "C25", name: "Stairwell (Basement)", floor: 1, x: 27, y: 4, yaw: 135, fov: 85, range: 7 },
  { id: "C26", name: "Garage Ramp", floor: 1, x: 12, y: 30, yaw: 255, fov: 70, range: 9, outdoor: true },
];

// ---------------------------------------------------------------- props
const P = (type: PropType, floor: FloorId, x: number, y: number, w = 1, h = 1): PropDef => ({ type, floor, x, y, w, h });

export const PROPS: PropDef[] = [
  // Storage A
  P("shelf", 0, 3, 2, 1, 4),
  P("shelf", 0, 6, 2, 1, 4),
  P("cabinet", 0, 1, 8),
  // Loans / Accounts
  P("desk", 0, 11, 5, 2, 1),
  P("desk", 0, 13, 7, 2, 1),
  P("cabinet", 0, 15, 4),
  P("desk", 0, 18, 5, 2, 1),
  P("desk", 0, 18, 7, 2, 1),
  P("cabinet", 0, 21, 4, 1, 2),
  // Stairwells (visual only)
  P("stairs", 0, 26, 4, 2, 5),
  P("stairs", 1, 26, 4, 2, 5),
  // Records
  P("shelf", 0, 34, 5, 1, 3),
  P("shelf", 0, 36, 5, 1, 3),
  // Manager
  P("desk", 0, 42, 6, 2, 1),
  P("safe", 0, 46, 5),
  P("sofa", 0, 40, 8, 2, 1),
  P("plant", 0, 46, 7),
  // Security control
  P("console", 0, 41, 11, 4, 1),
  P("cabinet", 0, 46, 15),
  // Reception
  P("reception", 0, 2, 13, 4, 1),
  P("sofa", 0, 2, 18, 2, 1),
  P("sofa", 0, 5, 18, 2, 1),
  P("plant", 0, 8, 10),
  // Banking hall
  P("pillar", 0, 15, 16),
  P("pillar", 0, 24, 16),
  P("kiosk", 0, 18, 15, 2, 1),
  P("kiosk", 0, 21, 18, 2, 1),
  P("bench", 0, 12, 19, 2, 1),
  P("bench", 0, 26, 19, 2, 1),
  P("atm", 0, 11, 13),
  P("plant", 0, 29, 21),
  P("pull", 0, 10, 15),
  // Teller line
  P("desk", 0, 32, 14, 1, 2),
  P("desk", 0, 32, 17, 1, 2),
  P("cabinet", 0, 36, 13, 2, 1),
  P("cabinet", 0, 38, 20),
  // Staff corridor
  P("lockers", 0, 46, 19, 1, 3),
  // Vestibule
  P("atm", 0, 15, 23),
  P("atm", 0, 16, 23),
  P("plant", 0, 14, 25),
  // Street
  P("van", 0, 3, 29, 3, 2),

  // Basement — electrical, server, storage
  P("panel", 1, 1, 5, 1, 3),
  P("cabinet", 1, 5, 8, 2, 1),
  P("rack", 1, 10, 5, 1, 3),
  P("rack", 1, 12, 5, 1, 2),
  P("nvr", 1, 14, 4, 1, 2),
  P("telecom", 1, 9, 4),
  P("datacore", 1, 14, 7),
  P("shelf", 1, 20, 5, 1, 3),
  // Vault entrance
  P("checkpoint", 1, 36, 6, 3, 1),
  P("bench", 1, 43, 9, 2, 1),
  // Lift lobby
  P("bench", 1, 24, 12, 2, 1),
  // Parking
  P("car", 1, 3, 11, 1, 2),
  P("car", 1, 5, 11, 1, 2),
  P("car", 1, 9, 11, 1, 2),
  P("car", 1, 11, 11, 1, 2),
  P("car", 1, 15, 11, 1, 2),
  P("car", 1, 3, 23, 1, 2),
  P("car", 1, 7, 23, 1, 2),
  P("car", 1, 15, 23, 1, 2),
  P("car", 1, 17, 23, 1, 2),
  P("pillar", 1, 6, 17),
  P("pillar", 1, 12, 17),
  P("pillar", 1, 18, 17),
  P("pull", 1, 1, 16),
  // Generator room
  P("generator", 1, 26, 18, 3, 3),
  P("tank", 1, 30, 23, 1, 2),
  // Tunnel
  P("pull", 1, 20, 1),
  // Vault
  P("deposit", 1, 46, 14, 1, 11),
  P("deposit", 1, 33, 15, 1, 9),
  P("loot", 1, 37, 18),
  P("loot", 1, 39, 18),
  P("loot", 1, 41, 18),
  P("loot", 1, 37, 21),
  P("loot", 1, 39, 21),
  P("loot", 1, 41, 21),
  // Ramp
  P("van", 1, 8, 29, 2, 2),
];

// ---------------------------------------------------------------- misc
export const PORTALS: PortalDef[] = [
  { id: "stairs", kind: "stairs", name: "Main Stairwell", x: 25, y: 6 },
  { id: "elevator", kind: "elevator", name: "Elevator", x: 30, y: 7 },
];

export const VENTS: VentDef[] = [
  { id: "V1", name: "Shaft A (Storage A ↔ Storage B)", a: { f: 0, x: 2, y: 7 }, b: { f: 1, x: 18, y: 7 } },
  { id: "V2", name: "Duct B (Storage B ↔ Server)", a: { f: 1, x: 17, y: 5 }, b: { f: 1, x: 15, y: 5 } },
  { id: "V3", name: "Duct C (Server ↔ Electrical)", a: { f: 1, x: 9, y: 7 }, b: { f: 1, x: 6, y: 7 } },
  { id: "V4", name: "Duct D (Generator ↔ Vault Entrance)", a: { f: 1, x: 30, y: 15 }, b: { f: 1, x: 34, y: 10 } },
];

export const SENSORS: SensorDef[] = [
  { id: "M1", room: "vault_entry", armed: true },
  { id: "M2", room: "vault", armed: true },
  { id: "M3", room: "electrical", armed: true },
  { id: "M4", room: "generator", armed: true },
  { id: "M5", room: "server", armed: false },
  { id: "M6", room: "manager", armed: false },
  { id: "M7", room: "records", armed: false },
  { id: "M8", room: "storage_b", armed: false },
];

export const ENTRIES: EntryDef[] = [
  { id: "main", name: "Main Entrance", floor: 0, spawn: [19, 29], door: "d_main" },
  { id: "east", name: "East Emergency Exit", floor: 0, spawn: [50, 23], door: "d_exit_east" },
  { id: "service", name: "Service Exit", floor: 0, spawn: [50, 3], door: "d_exit_service" },
  { id: "garage", name: "Garage Ramp", floor: 1, spawn: [10, 29], door: "d_garage" },
  { id: "b1exit", name: "Basement Emergency Exit", floor: 1, spawn: [50, 2], door: "d_exit_b1" },
];

export const DOCKS: DockDef[] = [
  {
    id: "R1",
    name: "Unit 1 (Ground)",
    floor: 0,
    x: 5,
    y: 7,
    route: [
      [8, 15],
      [20, 17],
      [28, 14],
      [20, 11],
      [12, 11],
      [8, 15],
    ],
  },
  {
    id: "R2",
    name: "Unit 2 (Parking)",
    floor: 1,
    x: 20,
    y: 14,
    route: [
      [20, 20],
      [10, 21],
      [3, 15],
      [10, 14],
      [20, 14],
    ],
  },
  {
    id: "R3",
    name: "Unit 3 (Tunnel)",
    floor: 1,
    x: 6,
    y: 1,
    route: [
      [20, 2],
      [44, 2],
      [20, 1],
      [6, 2],
    ],
  },
];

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
