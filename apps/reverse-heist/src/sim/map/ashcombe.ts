// Ashcombe Auction House, 14 Pelham Row.
//
// A glass-fronted saleroom with viewing galleries, offices and a loading dock on
// the ground floor, over a basement of lot stores, plant, a receiving bay and the
// strongroom where consigned jewels wait for the next sale. Building shell spans
// x0..47, y3..26; the mews runs along the north, the alley down the east side
// and Pelham Row along the front.
//
// What sets it apart from the bank: one very large open saleroom with the stair
// and lift core opening straight onto it, glass between most public rooms, a
// loading dock with its own garage door, and a strongroom in the far corner of
// the basement behind a long service corridor.

import type { FloorId } from "../types";
import type { EmployeeSpec } from "../config";
import type { CameraDef, DockDef, DoorDef, EntryDef, MapSource, OutdoorDef, PortalDef, PropDef, PropType, RoomDef, SensorDef, VentDef } from "./defs";

// ---------------------------------------------------------------- rooms
const ROOMS: RoomDef[] = [
  // Ground floor, north band
  { id: "view_1", name: "Viewing Room I", floor: 0, rect: [1, 4, 8, 9], zone: "L0W", alarm: "lobby", level: 0, style: { floor: "carpet", wall: [168, 158, 142] } },
  { id: "manager", name: "Auctioneer's Office", floor: 0, rect: [10, 4, 15, 9], zone: "L0W", alarm: "offices", level: 2 },
  { id: "accounts", name: "Accounts Office", floor: 0, rect: [17, 4, 22, 9], zone: "L0W", alarm: "offices", level: 1 },
  { id: "stairs_l0", name: "Stairwell (Ground)", floor: 0, rect: [24, 4, 28, 9], zone: "L0E", alarm: "core", level: 1 },
  { id: "elev_l0", name: "Lift (Ground)", floor: 0, rect: [30, 7, 32, 9], zone: "L0E", alarm: "core", level: 1 },
  { id: "packing", name: "Packing Room", floor: 0, rect: [34, 4, 38, 9], zone: "L0E", alarm: "service_l0", level: 1, style: { floor: "concrete", wall: [128, 124, 114] } },
  { id: "dock", name: "Loading Dock", floor: 0, rect: [40, 4, 46, 9], zone: "L0E", alarm: "service_l0", level: 1, style: { floor: "concrete", wall: [124, 124, 118] } },
  // Ground floor, middle and south
  { id: "view_2", name: "Viewing Room II", floor: 0, rect: [1, 11, 8, 16], zone: "L0W", alarm: "lobby", level: 0, style: { floor: "carpet", wall: [168, 158, 142] } },
  { id: "reception", name: "Registration", floor: 0, rect: [1, 18, 8, 25], zone: "L0W", alarm: "lobby", level: 0 },
  {
    id: "hall",
    name: "Main Saleroom",
    floor: 0,
    rect: [10, 11, 36, 21],
    zone: "L0W",
    alarm: "lobby",
    level: 0,
    lights: [
      { id: "hall_w", name: "Saleroom West", rect: [10, 11, 18, 21] },
      { id: "hall_c", name: "Saleroom Centre", rect: [19, 11, 27, 21] },
      { id: "hall_e", name: "Saleroom East", rect: [28, 11, 36, 21] },
    ],
  },
  { id: "vestibule", name: "Entrance Vestibule", floor: 0, rect: [17, 23, 28, 25], zone: "L0W", alarm: "lobby", level: 0 },
  { id: "security", name: "Security Lodge", floor: 0, rect: [10, 23, 15, 25], zone: "L0W", alarm: "staff", level: 2, ups: true },
  // Ground floor, east wing
  { id: "corridor", name: "Service Corridor", floor: 0, rect: [38, 11, 46, 12], zone: "L0E", alarm: "staff", level: 1 },
  { id: "teller", name: "Cashiers' Desk", floor: 0, rect: [38, 14, 46, 17], zone: "L0E", alarm: "staff", level: 1 },
  { id: "staff", name: "Staff Room", floor: 0, rect: [38, 19, 46, 25], zone: "L0E", alarm: "staff", level: 1 },

  // Basement, north band
  { id: "storage_b", name: "Lot Store", floor: 1, rect: [1, 4, 9, 9], zone: "B1S", alarm: "service_b1", level: 1 },
  { id: "electrical", name: "Electrical Room", floor: 1, rect: [11, 4, 15, 9], zone: "B1S", alarm: "service_b1", level: 2 },
  { id: "server", name: "Sale Systems Room", floor: 1, rect: [17, 4, 22, 9], zone: "B1S", alarm: "service_b1", level: 2 },
  { id: "stairs_b1", name: "Stairwell (Basement)", floor: 1, rect: [24, 4, 28, 9], zone: "B1C", alarm: "core", level: 1 },
  { id: "elev_b1", name: "Lift (Basement)", floor: 1, rect: [30, 7, 32, 9], zone: "B1C", alarm: "core", level: 1 },
  { id: "studio", name: "Photography Studio", floor: 1, rect: [34, 4, 40, 9], zone: "B1S", alarm: "service_b1", level: 1, style: { floor: "vinyl", wall: [150, 150, 146] } },
  { id: "despatch", name: "Despatch Store", floor: 1, rect: [42, 4, 46, 9], zone: "B1S", alarm: "service_b1", level: 1, style: { floor: "concrete", wall: [120, 120, 114] } },
  // Basement, the long way round
  {
    id: "tunnel",
    name: "Lot Corridor",
    floor: 1,
    rect: [1, 11, 21, 12],
    zone: "B1S",
    alarm: "service_b1",
    level: 1,
    lights: [
      { id: "tunnel_w", name: "Lot Corridor West", rect: [1, 11, 10, 12] },
      { id: "tunnel_m", name: "Lot Corridor East", rect: [11, 11, 21, 12] },
    ],
  },
  { id: "lift_lobby", name: "Lift Lobby", floor: 1, rect: [23, 11, 33, 13], zone: "B1C", alarm: "core", level: 1 },
  { id: "dcorridor", name: "Despatch Corridor", floor: 1, rect: [35, 11, 46, 13], zone: "B1S", alarm: "service_b1", level: 1, style: { floor: "concrete", wall: [116, 118, 114] } },
  // Basement, south wing
  { id: "vault_entry", name: "Strongroom Vestibule", floor: 1, rect: [1, 14, 12, 17], zone: "B1C", alarm: "vault", level: 3 },
  { id: "vault", name: "Strongroom", floor: 1, rect: [1, 19, 12, 25], zone: "B1C", alarm: "vault", level: 3 },
  { id: "generator", name: "Plant Room", floor: 1, rect: [14, 14, 22, 19], zone: "B1S", alarm: "service_b1", level: 2 },
  { id: "crating", name: "Crating Workshop", floor: 1, rect: [14, 21, 22, 25], zone: "B1S", alarm: "service_b1", level: 1, style: { floor: "concrete", wall: [126, 120, 108] } },
  {
    id: "parking",
    name: "Receiving Bay",
    floor: 1,
    rect: [24, 15, 46, 25],
    zone: "B1S",
    alarm: "parking",
    level: 0,
    lights: [
      { id: "parking_n", name: "Receiving Bay North", rect: [24, 15, 46, 19] },
      { id: "parking_s", name: "Receiving Bay South", rect: [24, 20, 46, 25] },
    ],
  },
];

const OUTDOORS: OutdoorDef[] = [
  { id: "street", name: "Pelham Row", floor: 0, rect: [0, 27, 51, 30], light: 0.55 },
  { id: "mews", name: "Cranmer Mews", floor: 0, rect: [0, 0, 47, 2], light: 0.26 },
  { id: "alley", name: "Dray Passage", floor: 0, rect: [48, 0, 51, 26], light: 0.28 },
  { id: "ramp", name: "Receiving Ramp", floor: 1, rect: [36, 27, 40, 30], light: 0.35 },
  { id: "exterior_stair", name: "Fire Escape", floor: 1, rect: [48, 3, 51, 8], light: 0.22 },
];

// ---------------------------------------------------------------- doors
const DOORS: DoorDef[] = [
  // Ground floor
  { id: "d_view12", name: "Viewing Rooms I / II", floor: 0, tiles: [[4, 10]], kind: "mag", mode: "open", glass: true, zone: "L0W" },
  { id: "d_view2_hall", name: "Viewing Room II / Saleroom", floor: 0, tiles: [[9, 13]], kind: "mag", mode: "open", glass: true, zone: "L0W" },
  { id: "d_recep_view2", name: "Registration / Viewing Room II", floor: 0, tiles: [[4, 17]], kind: "mag", mode: "open", glass: true, zone: "L0W" },
  { id: "d_recep_hall", name: "Registration / Saleroom", floor: 0, tiles: [[9, 19]], kind: "mag", mode: "open", glass: true, zone: "L0W" },
  { id: "d_sec_recep", name: "Security Lodge / Registration", floor: 0, tiles: [[9, 24]], kind: "mag", mode: "lockdown", zone: "L0W", desk: true },
  { id: "d_sec_hall", name: "Security Lodge / Saleroom", floor: 0, tiles: [[12, 22]], kind: "mag", mode: "lockdown", zone: "L0W", desk: true },
  { id: "d_sec_vest", name: "Security Lodge / Vestibule", floor: 0, tiles: [[16, 24]], kind: "mag", mode: "lockdown", zone: "L0W", desk: true },
  { id: "d_inner_lobby", name: "Inner Lobby Doors", floor: 0, tiles: [[22, 22], [23, 22]], kind: "mag", mode: "secure", glass: true, zone: "L0W" },
  { id: "s_hall", name: "Saleroom Grille", floor: 0, tiles: [[25, 22], [26, 22]], kind: "shutter", mode: "open", zone: "L0W" },
  { id: "d_main", name: "Main Entrance", floor: 0, tiles: [[22, 26], [23, 26]], kind: "exterior", mode: "secure", glass: true, zone: "L0W" },
  { id: "d_view1_manager", name: "Viewing Room I / Auctioneer", floor: 0, tiles: [[9, 6]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_manager_hall", name: "Auctioneer's Office", floor: 0, tiles: [[12, 10]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_manager_accounts", name: "Auctioneer / Accounts", floor: 0, tiles: [[16, 7]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_accounts", name: "Accounts Office", floor: 0, tiles: [[19, 10]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_stairs_l0_n", name: "Stairwell West (L0)", floor: 0, tiles: [[23, 7]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_stairs_l0_s", name: "Stairwell South (L0)", floor: 0, tiles: [[25, 10]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_elev_l0", name: "Lift Doors (L0)", floor: 0, tiles: [[31, 10]], kind: "mag", mode: "open", zone: "L0E" },
  { id: "d_packing_hall", name: "Packing Room / Saleroom", floor: 0, tiles: [[36, 10]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_packing_dock", name: "Packing Room / Dock", floor: 0, tiles: [[39, 6]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_dock_garage", name: "Dock Roller Door", floor: 0, tiles: [[42, 3], [43, 3], [44, 3]], kind: "garage", mode: "secure", zone: "L0E" },
  { id: "d_dock_alley", name: "Dock Side Door", floor: 0, tiles: [[47, 7]], kind: "exterior", mode: "secure", zone: "L0E" },
  { id: "d_dock_corr", name: "Dock / Service Corridor", floor: 0, tiles: [[43, 10]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_corr_hall", name: "Service Corridor / Saleroom", floor: 0, tiles: [[37, 11]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_corr_teller", name: "Service Corridor / Cashiers", floor: 0, tiles: [[40, 13]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_teller_gate", name: "Cashiers' Gate", floor: 0, tiles: [[37, 17]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_teller_staff", name: "Cashiers / Staff Room", floor: 0, tiles: [[42, 18]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_exit_east", name: "East Emergency Exit", floor: 0, tiles: [[47, 24]], kind: "exterior", mode: "secure", zone: "L0E" },
  // Basement
  { id: "d_storage", name: "Lot Store", floor: 1, tiles: [[5, 10]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_electrical", name: "Electrical Room", floor: 1, tiles: [[13, 10]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_server", name: "Sale Systems Room", floor: 1, tiles: [[19, 10]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_stairs_b1_s", name: "Stairwell South (B1)", floor: 1, tiles: [[25, 10]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_elev_b1", name: "Lift Doors (B1)", floor: 1, tiles: [[31, 10]], kind: "mag", mode: "open", zone: "B1C" },
  { id: "d_studio", name: "Photography Studio", floor: 1, tiles: [[37, 10]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_despatch", name: "Despatch Store", floor: 1, tiles: [[44, 10]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_studio_despatch", name: "Studio / Despatch Store", floor: 1, tiles: [[41, 6]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_exit_b1", name: "Fire Escape Door", floor: 1, tiles: [[47, 6]], kind: "exterior", mode: "secure", zone: "B1S" },
  { id: "s_parking", name: "Lot Corridor Shutter", floor: 1, tiles: [[22, 11], [22, 12]], kind: "shutter", mode: "open", zone: "B1C" },
  { id: "s_tunnel", name: "Despatch Corridor Shutter", floor: 1, tiles: [[34, 11], [34, 12]], kind: "shutter", mode: "open", zone: "B1S" },
  { id: "d_vault_entry", name: "Strongroom Vestibule Door", floor: 1, tiles: [[4, 13]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_generator", name: "Plant Room", floor: 1, tiles: [[18, 13]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_vault_service", name: "Vestibule Service Door", floor: 1, tiles: [[13, 16]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "v_vault", name: "Strongroom Door", floor: 1, tiles: [[6, 18], [7, 18]], kind: "vault", mode: "lockdown", zone: "B1C" },
  { id: "d_crating", name: "Crating Workshop", floor: 1, tiles: [[18, 20]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_bay_lobby", name: "Receiving Bay / Lift Lobby", floor: 1, tiles: [[28, 14]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_bay_corr", name: "Receiving Bay / Despatch Corridor", floor: 1, tiles: [[40, 14]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_garage", name: "Receiving Bay Door", floor: 1, tiles: [[36, 26], [37, 26], [38, 26]], kind: "garage", mode: "secure", zone: "B1S" },
];

// ---------------------------------------------------------------- cameras
// Numbering follows the other buildings so the desk's habits carry over: C01 the
// entrance, C13 to C14 and C26 the street, C17 the lift lobby, C20 and C21 the strongroom.
const CAMERAS: CameraDef[] = [
  { id: "C01", name: "Main Entrance", floor: 0, x: 28, y: 23, yaw: 155, fov: 85, range: 12 },
  { id: "C02", name: "Saleroom West", floor: 0, x: 10, y: 11, yaw: 28, fov: 80, range: 17 },
  { id: "C03", name: "Saleroom East", floor: 0, x: 36, y: 11, yaw: 158, fov: 75, range: 18, ptz: true },
  { id: "C04", name: "Registration", floor: 0, x: 1, y: 25, yaw: -45, fov: 85, range: 12 },
  { id: "C05", name: "Viewing Room II", floor: 0, x: 1, y: 11, yaw: 32, fov: 85, range: 11 },
  { id: "C06", name: "Viewing Room I", floor: 0, x: 8, y: 4, yaw: 148, fov: 85, range: 11 },
  { id: "C07", name: "Loading Dock", floor: 0, x: 40, y: 9, yaw: -32, fov: 90, range: 10 },
  { id: "C08", name: "Packing Room", floor: 0, x: 34, y: 8, yaw: 15, fov: 85, range: 9 },
  { id: "C09", name: "Stairwell (Ground)", floor: 0, x: 24, y: 4, yaw: 50, fov: 85, range: 7 },
  { id: "C10", name: "Cashiers' Desk", floor: 0, x: 46, y: 14, yaw: 168, fov: 80, range: 11, ptz: true },
  { id: "C11", name: "Service Corridor", floor: 0, x: 46, y: 11, yaw: 182, fov: 50, range: 10 },
  { id: "C12", name: "Staff Room", floor: 0, x: 38, y: 25, yaw: -20, fov: 85, range: 11 },
  { id: "C13", name: "Pelham Row", floor: 0, x: 30, y: 27, yaw: 180, fov: 70, range: 22, outdoor: true },
  { id: "C14", name: "Dray Passage", floor: 0, x: 49, y: 26, yaw: 270, fov: 45, range: 27, outdoor: true },
  { id: "C15", name: "Receiving Bay North", floor: 1, x: 46, y: 15, yaw: 172, fov: 80, range: 22, ptz: true },
  { id: "C16", name: "Receiving Bay South", floor: 1, x: 24, y: 25, yaw: -12, fov: 80, range: 20 },
  { id: "C17", name: "Lift Lobby", floor: 1, x: 33, y: 13, yaw: 192, fov: 85, range: 11 },
  { id: "C18", name: "Lot Corridor", floor: 1, x: 1, y: 11, yaw: 2, fov: 45, range: 22 },
  { id: "C19", name: "Despatch Corridor", floor: 1, x: 46, y: 11, yaw: 182, fov: 45, range: 13 },
  { id: "C20", name: "Strongroom Vestibule", floor: 1, x: 9, y: 14, yaw: 150, fov: 100, range: 13, ptz: true },
  { id: "C21", name: "Strongroom Interior", floor: 1, x: 12, y: 19, yaw: 148, fov: 90, range: 14 },
  { id: "C22", name: "Sale Systems Room", floor: 1, x: 22, y: 9, yaw: 225, fov: 85, range: 8 },
  { id: "C23", name: "Electrical Room", floor: 1, x: 15, y: 4, yaw: 135, fov: 85, range: 8 },
  { id: "C24", name: "Plant Room", floor: 1, x: 22, y: 14, yaw: 150, fov: 80, range: 13 },
  { id: "C25", name: "Stairwell (Basement)", floor: 1, x: 24, y: 4, yaw: 50, fov: 85, range: 7 },
  { id: "C26", name: "Receiving Ramp", floor: 1, x: 36, y: 30, yaw: 292, fov: 80, range: 9, outdoor: true },
  { id: "C27", name: "Cranmer Mews", floor: 0, x: 36, y: 1, yaw: 0, fov: 60, range: 14, outdoor: true },
  { id: "C28", name: "Auctioneer's Office", floor: 0, x: 15, y: 9, yaw: -125, fov: 85, range: 8 },
  { id: "C29", name: "Lot Store", floor: 1, x: 9, y: 9, yaw: 225, fov: 85, range: 11 },
  { id: "C30", name: "Strongroom Door", floor: 1, x: 2, y: 17, yaw: -8, fov: 75, range: 11 },
];

// ---------------------------------------------------------------- props
const P = (type: PropType, floor: FloorId, x: number, y: number, w = 1, h = 1): PropDef => ({ type, floor, x, y, w, h });

const PROPS: PropDef[] = [
  // Viewing Room I
  P("cabinet", 0, 2, 4, 2, 1),
  P("cabinet", 0, 5, 4, 2, 1),
  P("kiosk", 0, 3, 7),
  P("kiosk", 0, 6, 7),
  P("plant", 0, 1, 9),
  // Auctioneer's office
  P("desk", 0, 12, 6, 2, 1),
  P("safe", 0, 15, 5),
  P("sofa", 0, 10, 8, 2, 1),
  P("plant", 0, 10, 4),
  // Accounts
  P("desk", 0, 18, 5, 2, 1),
  P("desk", 0, 18, 7, 2, 1),
  P("cabinet", 0, 22, 4, 1, 2),
  // Stairwell
  P("stairs", 0, 27, 4, 2, 6),
  P("stairs", 1, 27, 4, 2, 6),
  // Packing room
  P("shelf", 0, 34, 4, 4, 1),
  P("shelf", 0, 34, 6, 3, 1),
  P("desk", 0, 34, 9, 2, 1),
  // Loading dock
  P("van", 0, 41, 5, 3, 2),
  P("shelf", 0, 45, 5, 1, 3),
  // Viewing Room II
  P("cabinet", 0, 1, 12, 1, 3),
  P("kiosk", 0, 4, 13),
  P("kiosk", 0, 6, 14),
  P("sofa", 0, 2, 16, 2, 1),
  // Registration
  P("reception", 0, 2, 20, 4, 1),
  P("lockers", 0, 1, 22, 1, 3),
  P("sofa", 0, 3, 23, 2, 1),
  P("sofa", 0, 6, 23, 2, 1),
  P("plant", 0, 8, 18),
  // Main saleroom
  P("reception", 0, 21, 12, 4, 1),
  P("kiosk", 0, 11, 12),
  P("kiosk", 0, 14, 12),
  P("kiosk", 0, 31, 12),
  P("kiosk", 0, 34, 12),
  P("bench", 0, 13, 15, 2, 1),
  P("bench", 0, 15, 15, 2, 1),
  P("bench", 0, 13, 17, 2, 1),
  P("bench", 0, 15, 17, 2, 1),
  P("bench", 0, 13, 19, 2, 1),
  P("bench", 0, 15, 19, 2, 1),
  P("bench", 0, 27, 15, 2, 1),
  P("bench", 0, 29, 15, 2, 1),
  P("bench", 0, 27, 17, 2, 1),
  P("bench", 0, 29, 17, 2, 1),
  P("bench", 0, 27, 19, 2, 1),
  P("bench", 0, 29, 19, 2, 1),
  P("pillar", 0, 18, 14),
  P("pillar", 0, 25, 14),
  P("plant", 0, 10, 21),
  P("plant", 0, 36, 21),
  P("pull", 0, 10, 18),
  // Vestibule
  P("bench", 0, 19, 24, 2, 1),
  P("bench", 0, 25, 24, 2, 1),
  P("plant", 0, 17, 25),
  P("plant", 0, 28, 25),
  // Security lodge
  P("console", 0, 11, 25, 3, 1),
  P("cabinet", 0, 15, 25),
  // Cashiers
  P("desk", 0, 38, 15, 1, 2),
  P("cabinet", 0, 43, 14, 2, 1),
  P("plant", 0, 46, 17),
  // Staff room
  P("lockers", 0, 38, 22, 1, 3),
  P("sofa", 0, 41, 24, 2, 1),
  P("desk", 0, 43, 21, 2, 1),
  P("plant", 0, 46, 19),
  // Outside
  P("van", 0, 8, 28, 3, 2),
  P("van", 0, 8, 0, 3, 2),

  // Lot store
  P("shelf", 1, 3, 4, 6, 1),
  P("shelf", 1, 2, 6, 1, 3),
  P("cabinet", 1, 3, 9, 2, 1),
  // Electrical room
  P("panel", 1, 11, 5, 1, 3),
  P("cabinet", 1, 13, 8, 2, 1),
  // Sale systems room
  P("rack", 1, 17, 6, 1, 3),
  P("rack", 1, 19, 4, 3, 1),
  P("nvr", 1, 22, 4, 1, 2),
  P("telecom", 1, 17, 4),
  P("datacore", 1, 21, 8),
  // Stairwell prop above; studio
  P("desk", 1, 36, 5, 2, 1),
  P("cabinet", 1, 34, 4, 1, 2),
  P("plant", 1, 40, 9),
  // Despatch store
  P("shelf", 1, 43, 4, 1, 3),
  P("shelf", 1, 45, 4, 1, 3),
  P("cabinet", 1, 42, 8, 2, 1),
  // Lot corridor and despatch corridor
  P("pull", 1, 20, 11),
  P("pull", 1, 44, 13),
  // Lift lobby
  P("bench", 1, 24, 13, 2, 1),
  // Strongroom vestibule
  P("checkpoint", 1, 8, 15, 3, 1),
  P("bench", 1, 2, 15, 2, 1),
  // Strongroom
  P("deposit", 1, 1, 20, 1, 6),
  P("deposit", 1, 2, 25, 9, 1),
  P("loot", 1, 4, 21),
  P("loot", 1, 6, 21),
  P("loot", 1, 8, 21),
  P("loot", 1, 4, 23),
  P("loot", 1, 6, 23),
  P("loot", 1, 8, 23),
  // Plant room
  P("generator", 1, 16, 16, 3, 3),
  P("tank", 1, 21, 17, 1, 2),
  // Crating workshop
  P("shelf", 1, 15, 22, 1, 3),
  P("shelf", 1, 20, 22, 1, 3),
  P("desk", 1, 17, 24, 2, 1),
  // Receiving bay
  P("van", 1, 28, 22, 3, 2),
  P("van", 1, 42, 21, 3, 2),
  P("car", 1, 26, 16, 1, 2),
  P("car", 1, 31, 16, 1, 2),
  P("car", 1, 34, 16, 1, 2),
  P("car", 1, 32, 22, 1, 2),
  P("pillar", 1, 30, 20),
  P("pillar", 1, 36, 20),
  P("pillar", 1, 38, 19),
  P("pull", 1, 24, 18),
  // Ramp
  P("van", 1, 39, 29, 2, 2),
];

// ---------------------------------------------------------------- misc
const PORTALS: PortalDef[] = [
  { id: "stairs", kind: "stairs", name: "Main Stairwell", x: 25, y: 7 },
  { id: "elevator", kind: "elevator", name: "Lift", x: 31, y: 8 },
];

const VENTS: VentDef[] = [
  { id: "V1", name: "Shaft A (Packing Room ↔ Photography Studio)", a: { f: 0, x: 35, y: 8 }, b: { f: 1, x: 35, y: 8 } },
  { id: "V2", name: "Duct B (Lot Store ↔ Electrical Room)", a: { f: 1, x: 9, y: 7 }, b: { f: 1, x: 11, y: 8 } },
  { id: "V3", name: "Duct C (Electrical Room ↔ Sale Systems)", a: { f: 1, x: 15, y: 8 }, b: { f: 1, x: 17, y: 5 } },
  { id: "V4", name: "Duct D (Plant Room ↔ Strongroom Vestibule)", a: { f: 1, x: 14, y: 17 }, b: { f: 1, x: 12, y: 15 } },
];

const SENSORS: SensorDef[] = [
  { id: "M1", room: "vault_entry", armed: true },
  { id: "M2", room: "vault", armed: true },
  { id: "M3", room: "electrical", armed: true },
  { id: "M4", room: "generator", armed: true },
  { id: "M5", room: "server", armed: false },
  { id: "M6", room: "manager", armed: false },
  { id: "M7", room: "dock", armed: false },
  { id: "M8", room: "despatch", armed: false },
];

const ENTRIES: EntryDef[] = [
  { id: "main", name: "Main Entrance", floor: 0, spawn: [22, 29], door: "d_main" },
  { id: "east", name: "East Emergency Exit", floor: 0, spawn: [50, 23], door: "d_exit_east" },
  { id: "service", name: "Dock Roller Door", floor: 0, spawn: [43, 1], door: "d_dock_garage" },
  { id: "garage", name: "Receiving Ramp", floor: 1, spawn: [37, 29], door: "d_garage" },
  { id: "b1exit", name: "Fire Escape", floor: 1, spawn: [50, 5], door: "d_exit_b1" },
];

const DOCKS: DockDef[] = [
  {
    id: "R1",
    name: "Unit 1 (Saleroom)",
    floor: 0,
    x: 2,
    y: 24,
    route: [
      [8, 21],
      [11, 16],
      [20, 17],
      [33, 14],
      [33, 20],
      [20, 20],
      [8, 21],
    ],
  },
  {
    id: "R2",
    name: "Unit 2 (Receiving Bay)",
    floor: 1,
    x: 25,
    y: 24,
    route: [
      [30, 24],
      [44, 24],
      [45, 18],
      [38, 17],
      [28, 18],
      [25, 16],
    ],
  },
  {
    id: "R3",
    name: "Unit 3 (Corridors)",
    floor: 1,
    x: 2,
    y: 12,
    route: [
      [10, 12],
      [20, 11],
      [10, 11],
      [2, 12],
    ],
  },
];

const STAFF: EmployeeSpec[] = [
  {
    id: "emp_brandt",
    name: "L. Brandt",
    title: "Night porter",
    badge: "B-1184",
    uniform: "cleaner",
    route: [
      { room: "hall", dwell: 20 },
      { room: "reception", dwell: 12 },
      { room: "view_2", dwell: 14 },
      { room: "view_1", dwell: 14 },
      { room: "packing", dwell: 10 },
      { room: "corridor", dwell: 6 },
      { room: "teller", dwell: 10 },
      { room: "accounts", dwell: 12 },
    ],
  },
  {
    id: "emp_okafor",
    name: "S. Okafor",
    title: "Systems contractor",
    badge: "B-2207",
    uniform: "it",
    route: [
      { room: "server", dwell: 40 },
      { room: "tunnel", dwell: 5 },
      { room: "storage_b", dwell: 15 },
      { room: "electrical", dwell: 20 },
      { room: "server", dwell: 30 },
      { room: "lift_lobby", dwell: 6 },
      { room: "manager", dwell: 22 },
    ],
  },
];

export const ASHCOMBE: MapSource = {
  id: "ashcombe",
  shell: [0, 3, 47, 26],
  rooms: ROOMS,
  outdoors: OUTDOORS,
  doors: DOORS,
  cameras: CAMERAS,
  props: PROPS,
  portals: PORTALS,
  vents: VENTS,
  sensors: SENSORS,
  entries: ENTRIES,
  docks: DOCKS,
  // the glass cashiers' counter along the east side of the saleroom
  counters: [14, 15, 16].map((y) => [37, y] as [number, number]),
  // viewing rooms, offices and the back of house are dark at night; the saleroom keeps its security lighting
  dark: ["view_1", "view_2", "manager", "accounts", "packing", "dock", "storage_b", "studio", "despatch", "crating", "generator", "electrical"],
  staff: STAFF,
  police: { spawn: [[22, 28], [23, 28], [24, 29]], at: "the main entrance" },
  vault: { door: "v_vault", room: "vault" },
  choke: ["C17", "C20", "C09", "C25", "C01", "C03", "C02", "C21"],
  rotation: ["C13", "C14", "C26", "C27", "C15", "C16", "C18", "C19", "C07", "C08", "C10", "C11", "C04", "C05", "C06", "C12", "C22", "C23", "C24", "C28", "C29", "C30"],
  showcase: ["C03", "C01", "C02", "C10", "C17", "C20", "C15", "C22", "C04", "C21", "C13"],
  deskFeeds: ["C01", "C02", "C03", "C09", "C17", "C20", "C21", "C13", "C25"],
  zoneNames: {
    power: { L0W: "Saleroom and Offices", L0E: "Dock and Core", B1C: "Strongroom and Core", B1S: "Basement Service" },
    alarm: {
      lobby: "Saleroom and Galleries",
      offices: "Offices",
      service_l0: "Dock and Packing",
      staff: "Staff Area",
      core: "Stair and Lift Core",
      service_b1: "Basement Service",
      parking: "Receiving Bay",
      vault: "Strongroom",
    },
  },
};
