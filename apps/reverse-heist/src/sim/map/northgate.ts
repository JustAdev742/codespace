// Northgate Data Exchange, 2 Halstead Way.
//
// A colocation data centre on a trading estate. Above ground: a security lobby
// with a man-trap, a network operations centre, engineering offices and a
// delivery bay, all hung off a 46-metre spine corridor. Below: two data halls,
// switchgear, generator, cooling plant and an escrow vault, joined by service
// corridors with bulkhead shutters. Building shell spans x0..47, y0..26.
//
// What sets it apart from the bank: almost no glass, doors that are heavy by
// default, corridors long enough that two cameras cover a whole floor, and rack
// aisles that hide people from the cameras that look straight at them. Most of
// the building can be watched from a handful of feeds; the data hall cannot.

import type { FloorId } from "../types";
import type { EmployeeSpec } from "../config";
import type { CameraDef, DockDef, DoorDef, EntryDef, MapSource, OutdoorDef, PortalDef, PropDef, PropType, RoomDef, SensorDef, VentDef } from "./defs";

// ---------------------------------------------------------------- rooms
const ROOMS: RoomDef[] = [
  // Ground floor, north gallery
  { id: "maint_l0", name: "North Gallery West", floor: 0, rect: [1, 1, 23, 2], zone: "L0W", alarm: "service_l0", level: 1 },
  { id: "gallery_e", name: "North Gallery East", floor: 0, rect: [25, 1, 46, 2], zone: "L0E", alarm: "service_l0", level: 1, style: { floor: "vinyl", wall: [130, 132, 128] } },
  // Ground floor, north band
  { id: "noc", name: "Network Operations Centre", floor: 0, rect: [1, 4, 14, 12], zone: "L0W", alarm: "staff", level: 2, ups: true, style: { floor: "raised", wall: [104, 112, 124] } },
  { id: "accounts", name: "Engineering Offices", floor: 0, rect: [16, 4, 23, 12], zone: "L0W", alarm: "offices", level: 1 },
  { id: "manager", name: "Director's Suite", floor: 0, rect: [25, 4, 30, 12], zone: "L0E", alarm: "offices", level: 2 },
  { id: "stairs_l0", name: "Stairwell (Ground)", floor: 0, rect: [32, 4, 36, 12], zone: "L0E", alarm: "core", level: 1 },
  { id: "elev_l0", name: "Lift (Ground)", floor: 0, rect: [38, 10, 40, 12], zone: "L0E", alarm: "core", level: 1 },
  { id: "records", name: "Document Store", floor: 0, rect: [42, 4, 46, 12], zone: "L0E", alarm: "offices", level: 1 },
  // Ground floor, spine and south band
  {
    id: "corridor",
    name: "Spine Corridor",
    floor: 0,
    rect: [1, 14, 46, 15],
    zone: "L0W",
    alarm: "staff",
    level: 1,
    lights: [
      { id: "spine_w", name: "Spine West", rect: [1, 14, 15, 15] },
      { id: "spine_m", name: "Spine Centre", rect: [16, 14, 31, 15] },
      { id: "spine_e", name: "Spine East", rect: [32, 14, 46, 15] },
    ],
  },
  { id: "dock", name: "Delivery Bay", floor: 0, rect: [1, 17, 12, 25], zone: "L0W", alarm: "service_l0", level: 1, style: { floor: "concrete", wall: [122, 124, 120] } },
  { id: "security", name: "Guard Room", floor: 0, rect: [14, 17, 21, 21], zone: "L0W", alarm: "staff", level: 2, ups: true },
  { id: "mantrap", name: "Man-trap", floor: 0, rect: [23, 17, 28, 21], zone: "L0W", alarm: "lobby", level: 1, style: { floor: "steel", wall: [132, 136, 140] } },
  { id: "vestibule", name: "Security Lobby", floor: 0, rect: [21, 23, 29, 25], zone: "L0W", alarm: "lobby", level: 0 },
  { id: "briefing", name: "Visitor Briefing Room", floor: 0, rect: [31, 17, 37, 25], zone: "L0E", alarm: "offices", level: 1, style: { floor: "carpet", wall: [150, 146, 136] } },
  { id: "staff", name: "Staff Room", floor: 0, rect: [39, 17, 46, 25], zone: "L0E", alarm: "staff", level: 1 },

  // Basement, north band
  { id: "storage_b", name: "Comms and Spares Room", floor: 1, rect: [1, 4, 9, 12], zone: "B1S", alarm: "service_b1", level: 1 },
  { id: "electrical", name: "Switchgear Room", floor: 1, rect: [11, 4, 17, 12], zone: "B1S", alarm: "service_b1", level: 2 },
  {
    id: "server",
    name: "Data Hall A",
    floor: 1,
    rect: [19, 4, 30, 12],
    zone: "B1S",
    alarm: "service_b1",
    level: 2,
    lights: [
      { id: "server_w", name: "Data Hall A West", rect: [19, 4, 24, 12] },
      { id: "server_e", name: "Data Hall A East", rect: [25, 4, 30, 12] },
    ],
  },
  { id: "stairs_b1", name: "Stairwell (Basement)", floor: 1, rect: [32, 4, 36, 12], zone: "B1C", alarm: "core", level: 1 },
  { id: "elev_b1", name: "Lift (Basement)", floor: 1, rect: [38, 10, 40, 12], zone: "B1C", alarm: "core", level: 1 },
  { id: "cooling", name: "Cooling Plant", floor: 1, rect: [42, 4, 46, 12], zone: "B1S", alarm: "service_b1", level: 1, style: { floor: "concrete", wall: [112, 118, 120] } },
  // Basement, spine
  {
    id: "tunnel",
    name: "Service Spine",
    floor: 1,
    rect: [1, 14, 28, 15],
    zone: "B1S",
    alarm: "service_b1",
    level: 1,
    lights: [
      { id: "tunnel_w", name: "Service Spine West", rect: [1, 14, 14, 15] },
      { id: "tunnel_m", name: "Service Spine East", rect: [15, 14, 28, 15] },
    ],
  },
  { id: "lift_lobby", name: "Core Lobby", floor: 1, rect: [30, 14, 40, 15], zone: "B1C", alarm: "core", level: 1 },
  { id: "dcorridor", name: "East Stub", floor: 1, rect: [42, 14, 46, 15], zone: "B1S", alarm: "service_b1", level: 1, style: { floor: "concrete", wall: [114, 116, 112] } },
  // Basement, south band
  { id: "vault_entry", name: "Escrow Anteroom", floor: 1, rect: [1, 17, 11, 19], zone: "B1C", alarm: "vault", level: 3 },
  { id: "vault", name: "Escrow Vault", floor: 1, rect: [1, 21, 11, 25], zone: "B1C", alarm: "vault", level: 3 },
  { id: "hall_b", name: "Data Hall B", floor: 1, rect: [13, 17, 25, 25], zone: "B1S", alarm: "service_b1", level: 2, style: { floor: "raised", wall: [98, 106, 118] } },
  { id: "generator", name: "Generator Hall", floor: 1, rect: [27, 17, 36, 25], zone: "B1S", alarm: "service_b1", level: 2 },
  {
    id: "parking",
    name: "Delivery Bay (Lower)",
    floor: 1,
    rect: [38, 17, 46, 25],
    zone: "B1S",
    alarm: "parking",
    level: 0,
    lights: [
      { id: "parking_n", name: "Lower Bay North", rect: [38, 17, 46, 21] },
      { id: "parking_s", name: "Lower Bay South", rect: [38, 22, 46, 25] },
    ],
  },
];

const OUTDOORS: OutdoorDef[] = [
  { id: "street", name: "Halstead Way", floor: 0, rect: [0, 27, 51, 30], light: 0.5 },
  { id: "alley", name: "Service Road", floor: 0, rect: [48, 0, 51, 26], light: 0.24 },
  { id: "ramp", name: "Delivery Ramp", floor: 1, rect: [40, 27, 44, 30], light: 0.32 },
  { id: "exterior_stair", name: "Fire Stair", floor: 1, rect: [48, 12, 51, 17], light: 0.2 },
];

// ---------------------------------------------------------------- doors
// Heavy by default: nothing here is glass, and most inner doors are on the lock system.
const DOORS: DoorDef[] = [
  // Ground floor, north gallery
  { id: "s_gallery", name: "Gallery Bulkhead", floor: 0, tiles: [[24, 1], [24, 2]], kind: "shutter", mode: "open", zone: "L0W" },
  { id: "d_noc_gal", name: "Operations Centre / Gallery", floor: 0, tiles: [[7, 3]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_accounts_gal", name: "Engineering / Gallery", floor: 0, tiles: [[19, 3]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_manager_gal", name: "Director's Suite / Gallery", floor: 0, tiles: [[27, 3]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_stairs_l0_n", name: "Stairwell North (L0)", floor: 0, tiles: [[34, 3]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_records_gal", name: "Document Store / Gallery", floor: 0, tiles: [[44, 3]], kind: "mag", mode: "secure", zone: "L0E" },
  // Ground floor, north band onto the spine
  { id: "d_noc_a", name: "Operations Centre West Door", floor: 0, tiles: [[4, 13]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_noc_b", name: "Operations Centre East Door", floor: 0, tiles: [[11, 13]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_accounts", name: "Engineering Offices", floor: 0, tiles: [[19, 13]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_manager", name: "Director's Suite", floor: 0, tiles: [[27, 13]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_stairs_l0_s", name: "Stairwell South (L0)", floor: 0, tiles: [[34, 13]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_elev_l0", name: "Lift Doors (L0)", floor: 0, tiles: [[39, 13]], kind: "mag", mode: "open", zone: "L0E" },
  { id: "d_records", name: "Document Store", floor: 0, tiles: [[44, 13]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_exit_east", name: "East Emergency Exit", floor: 0, tiles: [[47, 14]], kind: "exterior", mode: "secure", zone: "L0E" },
  // Ground floor, south band onto the spine
  { id: "d_dock_spine", name: "Delivery Bay / Spine", floor: 0, tiles: [[8, 16]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_dock_garage", name: "Delivery Bay Roller Door", floor: 0, tiles: [[4, 26], [5, 26], [6, 26]], kind: "garage", mode: "secure", zone: "L0W" },
  { id: "d_sec_spine", name: "Guard Room / Spine", floor: 0, tiles: [[16, 16]], kind: "mag", mode: "lockdown", zone: "L0W", desk: true },
  { id: "d_sec_mantrap", name: "Guard Room / Man-trap", floor: 0, tiles: [[22, 19]], kind: "mag", mode: "lockdown", zone: "L0W", desk: true },
  { id: "d_mantrap_spine", name: "Man-trap Inner Door", floor: 0, tiles: [[25, 16]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_inner_lobby", name: "Man-trap Outer Door", floor: 0, tiles: [[25, 22]], kind: "mag", mode: "secure", zone: "L0W" },
  { id: "d_main", name: "Main Entrance", floor: 0, tiles: [[25, 26], [26, 26]], kind: "exterior", mode: "secure", zone: "L0W" },
  { id: "d_briefing", name: "Briefing Room", floor: 0, tiles: [[33, 16]], kind: "mag", mode: "secure", zone: "L0E" },
  { id: "d_staff", name: "Staff Room", floor: 0, tiles: [[42, 16]], kind: "mag", mode: "secure", zone: "L0E" },
  // Basement, north band onto the spine
  { id: "d_storage", name: "Comms and Spares Room", floor: 1, tiles: [[5, 13]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_electrical", name: "Switchgear Room", floor: 1, tiles: [[14, 13]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_server", name: "Data Hall A", floor: 1, tiles: [[24, 13]], kind: "mag", mode: "lockdown", zone: "B1S" },
  { id: "d_stairs_b1_s", name: "Stairwell South (B1)", floor: 1, tiles: [[34, 13]], kind: "mag", mode: "secure", zone: "B1C" },
  { id: "d_elev_b1", name: "Lift Doors (B1)", floor: 1, tiles: [[39, 13]], kind: "mag", mode: "open", zone: "B1C" },
  { id: "d_cooling", name: "Cooling Plant", floor: 1, tiles: [[44, 13]], kind: "mag", mode: "secure", zone: "B1S" },
  // Basement, bulkheads
  { id: "s_parking", name: "Spine Bulkhead", floor: 1, tiles: [[29, 14], [29, 15]], kind: "shutter", mode: "open", zone: "B1C" },
  { id: "s_tunnel", name: "East Bulkhead", floor: 1, tiles: [[41, 14], [41, 15]], kind: "shutter", mode: "open", zone: "B1S" },
  { id: "d_exit_b1", name: "Fire Stair Door", floor: 1, tiles: [[47, 15]], kind: "exterior", mode: "secure", zone: "B1S" },
  // Basement, south band
  { id: "d_vault_entry", name: "Escrow Anteroom Door", floor: 1, tiles: [[6, 16]], kind: "mag", mode: "lockdown", zone: "B1C" },
  { id: "d_vault_service", name: "Anteroom / Data Hall B", floor: 1, tiles: [[12, 18]], kind: "mag", mode: "lockdown", zone: "B1C" },
  { id: "v_vault", name: "Escrow Vault Door", floor: 1, tiles: [[5, 20], [6, 20]], kind: "vault", mode: "lockdown", zone: "B1C" },
  { id: "d_hall_b", name: "Data Hall B", floor: 1, tiles: [[19, 16]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_hall_gen", name: "Data Hall B / Generator Hall", floor: 1, tiles: [[26, 20]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_generator", name: "Generator Hall", floor: 1, tiles: [[31, 16]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_gen_bay", name: "Generator Hall / Lower Bay", floor: 1, tiles: [[37, 22]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_bay", name: "Lower Bay / East Stub", floor: 1, tiles: [[44, 16]], kind: "mag", mode: "secure", zone: "B1S" },
  { id: "d_garage", name: "Lower Bay Roller Door", floor: 1, tiles: [[41, 26], [42, 26], [43, 26]], kind: "garage", mode: "secure", zone: "B1S" },
];

// ---------------------------------------------------------------- cameras
const CAMERAS: CameraDef[] = [
  { id: "C01", name: "Security Lobby", floor: 0, x: 29, y: 23, yaw: 165, fov: 85, range: 11 },
  { id: "C02", name: "Man-trap", floor: 0, x: 28, y: 17, yaw: 122, fov: 85, range: 7 },
  { id: "C03", name: "Spine West", floor: 0, x: 1, y: 14, yaw: 0, fov: 45, range: 26 },
  { id: "C04", name: "Spine East", floor: 0, x: 46, y: 15, yaw: 180, fov: 45, range: 26 },
  { id: "C05", name: "Operations Centre", floor: 0, x: 14, y: 4, yaw: 135, fov: 90, range: 14, ptz: true },
  { id: "C06", name: "Engineering Offices", floor: 0, x: 23, y: 4, yaw: 130, fov: 85, range: 11 },
  { id: "C07", name: "Delivery Bay", floor: 0, x: 12, y: 25, yaw: 215, fov: 90, range: 14 },
  { id: "C08", name: "Guard Room", floor: 0, x: 14, y: 21, yaw: 330, fov: 85, range: 9 },
  { id: "C09", name: "Stairwell (Ground)", floor: 0, x: 32, y: 4, yaw: 55, fov: 85, range: 9 },
  { id: "C10", name: "North Gallery West", floor: 0, x: 1, y: 1, yaw: 2, fov: 45, range: 24 },
  { id: "C11", name: "North Gallery East", floor: 0, x: 46, y: 2, yaw: 182, fov: 45, range: 22 },
  { id: "C12", name: "Staff Room", floor: 0, x: 46, y: 17, yaw: 135, fov: 90, range: 11 },
  { id: "C13", name: "Halstead Way", floor: 0, x: 33, y: 27, yaw: 180, fov: 70, range: 24, outdoor: true },
  { id: "C14", name: "Service Road", floor: 0, x: 49, y: 26, yaw: 270, fov: 45, range: 27, outdoor: true },
  { id: "C15", name: "Lower Delivery Bay", floor: 1, x: 46, y: 17, yaw: 160, fov: 85, range: 14, ptz: true },
  { id: "C16", name: "Generator Hall", floor: 1, x: 36, y: 17, yaw: 135, fov: 85, range: 13 },
  { id: "C17", name: "Core Lobby", floor: 1, x: 40, y: 15, yaw: 180, fov: 60, range: 13 },
  { id: "C18", name: "Service Spine West", floor: 1, x: 1, y: 14, yaw: 0, fov: 45, range: 27 },
  { id: "C19", name: "East Stub", floor: 1, x: 46, y: 14, yaw: 180, fov: 60, range: 8 },
  { id: "C20", name: "Escrow Anteroom", floor: 1, x: 11, y: 17, yaw: 168, fov: 85, range: 11, ptz: true },
  { id: "C21", name: "Escrow Vault", floor: 1, x: 11, y: 21, yaw: 150, fov: 90, range: 13 },
  { id: "C22", name: "Data Hall A", floor: 1, x: 19, y: 12, yaw: 330, fov: 70, range: 14, ptz: true },
  { id: "C23", name: "Switchgear Room", floor: 1, x: 17, y: 4, yaw: 130, fov: 85, range: 9 },
  { id: "C24", name: "Data Hall B", floor: 1, x: 25, y: 25, yaw: 215, fov: 85, range: 14 },
  { id: "C25", name: "Stairwell (Basement)", floor: 1, x: 32, y: 4, yaw: 55, fov: 85, range: 9 },
  { id: "C26", name: "Delivery Ramp", floor: 1, x: 40, y: 30, yaw: 292, fov: 80, range: 9, outdoor: true },
  { id: "C27", name: "Cooling Plant", floor: 1, x: 46, y: 4, yaw: 135, fov: 85, range: 10 },
  { id: "C28", name: "Comms and Spares Room", floor: 1, x: 9, y: 12, yaw: 225, fov: 85, range: 11 },
  { id: "C29", name: "Director's Suite", floor: 0, x: 30, y: 4, yaw: 120, fov: 85, range: 10 },
  { id: "C30", name: "Escrow Door", floor: 1, x: 3, y: 17, yaw: 20, fov: 90, range: 8 },
  { id: "C31", name: "Data Hall A Core", floor: 1, x: 30, y: 12, yaw: 225, fov: 100, range: 13, ptz: true },
  { id: "C32", name: "Data Hall A Door", floor: 1, x: 25, y: 15, yaw: 210, fov: 100, range: 10 },
];

// ---------------------------------------------------------------- props
const P = (type: PropType, floor: FloorId, x: number, y: number, w = 1, h = 1): PropDef => ({ type, floor, x, y, w, h });

const PROPS: PropDef[] = [
  // Operations centre: rows of desks facing the video wall on the north side
  P("console", 0, 4, 5, 6, 1),
  P("console", 0, 2, 7, 4, 1),
  P("console", 0, 8, 7, 4, 1),
  P("console", 0, 2, 9, 4, 1),
  P("console", 0, 8, 9, 4, 1),
  P("sofa", 0, 12, 11, 2, 1),
  P("plant", 0, 1, 12),
  // Engineering offices
  P("desk", 0, 17, 6, 2, 1),
  P("desk", 0, 21, 6, 2, 1),
  P("desk", 0, 17, 9, 2, 1),
  P("desk", 0, 21, 9, 2, 1),
  P("cabinet", 0, 23, 11, 1, 1),
  // Director's suite
  P("desk", 0, 27, 6, 2, 1),
  P("safe", 0, 30, 5),
  P("sofa", 0, 25, 10, 2, 1),
  P("plant", 0, 30, 12),
  // Stairwell
  P("stairs", 0, 35, 4, 2, 9),
  P("stairs", 1, 35, 4, 2, 9),
  // Document store
  P("shelf", 0, 43, 5, 1, 3),
  P("shelf", 0, 45, 5, 1, 3),
  P("shelf", 0, 43, 9, 1, 3),
  P("shelf", 0, 45, 9, 1, 3),
  // Spine and galleries
  P("pull", 0, 2, 15),
  P("pull", 0, 45, 14),
  P("pull", 0, 12, 1),
  // Delivery bay
  P("van", 0, 7, 21, 3, 2),
  P("shelf", 0, 1, 18, 1, 4),
  P("shelf", 0, 1, 22, 1, 3),
  P("cabinet", 0, 11, 25),
  // Guard room
  P("console", 0, 15, 20, 4, 1),
  P("cabinet", 0, 14, 17),
  // Man-trap
  P("checkpoint", 0, 24, 19, 3, 1),
  // Security lobby
  P("bench", 0, 22, 24, 2, 1),
  P("bench", 0, 28, 24, 2, 1),
  P("plant", 0, 21, 25),
  P("plant", 0, 29, 25),
  // Briefing room
  P("desk", 0, 33, 19, 2, 1),
  P("desk", 0, 33, 22, 2, 1),
  P("sofa", 0, 35, 24, 2, 1),
  P("plant", 0, 37, 17),
  // Staff room
  P("lockers", 0, 46, 19, 1, 3),
  P("sofa", 0, 40, 24, 2, 1),
  P("kiosk", 0, 45, 24),
  P("desk", 0, 42, 20, 2, 1),
  // Street
  P("van", 0, 12, 28, 3, 2),

  // Comms and spares: the recorder and the phone line live here
  P("nvr", 1, 2, 4, 1, 2),
  P("telecom", 1, 4, 4),
  P("shelf", 1, 4, 7, 1, 4),
  P("shelf", 1, 7, 6, 1, 4),
  // Switchgear
  P("panel", 1, 11, 5, 1, 3),
  P("cabinet", 1, 15, 11, 2, 1),
  // Data hall A: rack rows with aisles between, the core at the far end
  P("rack", 1, 21, 5, 1, 6),
  P("rack", 1, 23, 5, 1, 6),
  P("rack", 1, 26, 5, 1, 6),
  P("rack", 1, 28, 5, 1, 6),
  P("datacore", 1, 30, 4),
  // Cooling plant
  P("tank", 1, 43, 5, 1, 3),
  P("tank", 1, 45, 5, 1, 3),
  P("tank", 1, 43, 9, 1, 3),
  P("tank", 1, 45, 9, 1, 3),
  // Spine
  P("pull", 1, 2, 15),
  // Core lobby
  P("bench", 1, 36, 14, 2, 1),
  // Escrow anteroom
  P("checkpoint", 1, 8, 18, 3, 1),
  P("bench", 1, 1, 17, 2, 1),
  // Escrow vault
  P("deposit", 1, 1, 21, 1, 5),
  P("deposit", 1, 2, 25, 9, 1),
  P("loot", 1, 4, 22),
  P("loot", 1, 6, 22),
  P("loot", 1, 8, 22),
  P("loot", 1, 4, 24),
  P("loot", 1, 6, 24),
  P("loot", 1, 8, 24),
  // Data hall B
  P("rack", 1, 15, 19, 1, 5),
  P("rack", 1, 17, 19, 1, 5),
  P("rack", 1, 21, 19, 1, 5),
  P("rack", 1, 23, 19, 1, 5),
  // Generator hall
  P("generator", 1, 29, 19, 3, 3),
  P("tank", 1, 34, 19, 1, 2),
  // Lower delivery bay
  P("van", 1, 39, 22, 3, 2),
  P("car", 1, 44, 22, 1, 2),
  P("pillar", 1, 42, 20),
  P("pillar", 1, 42, 23),
  P("pull", 1, 38, 18),
  // Ramp
  P("van", 1, 43, 29, 2, 2),
];

// ---------------------------------------------------------------- misc
const PORTALS: PortalDef[] = [
  { id: "stairs", kind: "stairs", name: "Main Stairwell", x: 33, y: 8 },
  { id: "elevator", kind: "elevator", name: "Lift", x: 39, y: 11 },
];

const VENTS: VentDef[] = [
  { id: "V1", name: "Shaft A (Document Store ↔ Cooling Plant)", a: { f: 0, x: 44, y: 8 }, b: { f: 1, x: 44, y: 8 } },
  { id: "V2", name: "Duct B (Spares Room ↔ Switchgear)", a: { f: 1, x: 9, y: 8 }, b: { f: 1, x: 11, y: 9 } },
  { id: "V3", name: "Duct C (Switchgear ↔ Data Hall A)", a: { f: 1, x: 17, y: 9 }, b: { f: 1, x: 19, y: 9 } },
  { id: "V4", name: "Duct D (Data Hall B ↔ Escrow Anteroom)", a: { f: 1, x: 13, y: 18 }, b: { f: 1, x: 11, y: 17 } },
];

const SENSORS: SensorDef[] = [
  { id: "M1", room: "vault_entry", armed: true },
  { id: "M2", room: "vault", armed: true },
  { id: "M3", room: "electrical", armed: true },
  { id: "M4", room: "generator", armed: true },
  { id: "M5", room: "server", armed: true },
  { id: "M6", room: "manager", armed: false },
  { id: "M7", room: "records", armed: false },
  { id: "M8", room: "storage_b", armed: false },
];

const ENTRIES: EntryDef[] = [
  { id: "main", name: "Main Entrance", floor: 0, spawn: [25, 29], door: "d_main" },
  { id: "east", name: "East Emergency Exit", floor: 0, spawn: [50, 14], door: "d_exit_east" },
  { id: "service", name: "Delivery Bay Roller Door", floor: 0, spawn: [5, 29], door: "d_dock_garage" },
  { id: "garage", name: "Delivery Ramp", floor: 1, spawn: [42, 29], door: "d_garage" },
  { id: "b1exit", name: "Fire Stair", floor: 1, spawn: [50, 14], door: "d_exit_b1" },
];

const DOCKS: DockDef[] = [
  {
    id: "R1",
    name: "Unit 1 (Spine)",
    floor: 0,
    x: 2,
    y: 14,
    route: [
      [14, 14],
      [30, 15],
      [44, 14],
      [30, 14],
      [14, 15],
    ],
  },
  {
    id: "R2",
    name: "Unit 2 (Data Halls)",
    floor: 1,
    x: 14,
    y: 25,
    route: [
      [14, 18],
      [20, 18],
      [20, 25],
      [24, 25],
    ],
  },
  {
    id: "R3",
    name: "Unit 3 (Spine)",
    floor: 1,
    x: 2,
    y: 14,
    route: [
      [14, 15],
      [27, 14],
      [14, 14],
      [4, 15],
    ],
  },
];

const STAFF: EmployeeSpec[] = [
  {
    id: "emp_varga",
    name: "J. Varga",
    title: "Facilities technician",
    badge: "B-1184",
    uniform: "cleaner",
    route: [
      { room: "corridor", dwell: 10 },
      { room: "staff", dwell: 20 },
      { room: "dock", dwell: 12 },
      { room: "accounts", dwell: 14 },
      { room: "gallery_e", dwell: 6 },
      { room: "records", dwell: 14 },
      { room: "briefing", dwell: 12 },
    ],
  },
  {
    id: "emp_idowu",
    name: "R. Idowu",
    title: "Data-centre engineer",
    badge: "B-2207",
    uniform: "it",
    // data hall A is locked to every badge tonight, so the engineer works the spare hall and the plant
    route: [
      { room: "hall_b", dwell: 40 },
      { room: "tunnel", dwell: 5 },
      { room: "electrical", dwell: 20 },
      { room: "storage_b", dwell: 15 },
      { room: "hall_b", dwell: 30 },
      { room: "lift_lobby", dwell: 6 },
      { room: "noc", dwell: 25 },
    ],
  },
];

export const NORTHGATE: MapSource = {
  id: "northgate",
  shell: [0, 0, 47, 26],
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
  // offices and the plant are dark at night; the operations centre, guard room and halls stay lit
  dark: ["accounts", "manager", "records", "briefing", "staff", "dock", "storage_b", "electrical", "generator", "cooling", "hall_b"],
  staff: STAFF,
  police: { spawn: [[24, 28], [25, 28], [26, 29]], at: "the main entrance" },
  vault: { door: "v_vault", room: "vault" },
  choke: ["C17", "C20", "C09", "C25", "C03", "C04", "C01", "C22"],
  rotation: ["C13", "C14", "C26", "C02", "C18", "C19", "C31", "C32", "C10", "C11", "C15", "C16", "C21", "C24", "C05", "C06", "C07", "C08", "C12", "C23", "C27", "C28", "C29", "C30"],
  showcase: ["C03", "C01", "C05", "C04", "C17", "C20", "C22", "C15", "C24", "C21", "C13"],
  deskFeeds: ["C01", "C02", "C03", "C09", "C17", "C20", "C21", "C13", "C25"],
  zoneNames: {
    power: { L0W: "West Block", L0E: "East Block", B1C: "Core and Escrow", B1S: "Plant and Halls" },
    alarm: {
      lobby: "Entrance and Man-trap",
      offices: "Offices",
      service_l0: "Galleries and Delivery Bay",
      staff: "Control and Staff",
      core: "Stair and Lift Core",
      service_b1: "Plant and Data Halls",
      parking: "Lower Delivery Bay",
      vault: "Escrow Vault",
    },
  },
};
