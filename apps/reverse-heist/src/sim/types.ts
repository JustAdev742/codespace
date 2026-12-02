// Core shared types for the REVERSE-HEIST simulation.
// Everything in src/sim is pure TypeScript with no DOM or Node APIs, so the
// exact same code runs in the browser (single-player) and on the match server.

export const TICK_HZ = 10;
export const DT = 1 / TICK_HZ;

export type FloorId = 0 | 1;
export const FLOOR_NAMES: Record<FloorId, string> = { 0: "Ground", 1: "Basement" };
export const FLOOR_CODES: Record<FloorId, string> = { 0: "L0", 1: "B1" };

export interface Pos {
  f: FloorId;
  x: number;
  y: number;
}

export interface TilePos {
  f: FloorId;
  x: number;
  y: number;
}

export type PowerZoneId = "L0W" | "L0E" | "B1C" | "B1S";
export type AlarmZoneId =
  | "lobby"
  | "offices"
  | "service_l0"
  | "staff"
  | "core"
  | "service_b1"
  | "parking"
  | "vault";

export type DoorKind = "mag" | "exterior" | "shutter" | "vault" | "garage";
/** open: free passage · secure: staff badge required · lockdown: no badge accepted */
export type DoorMode = "open" | "secure" | "lockdown";

export type CameraMode = "normal" | "nv" | "thermal";
export type CameraStatus = "ok" | "interference" | "obscured" | "rebooting";

export type CrewRole = "leader" | "technician" | "scout" | "infiltrator" | "distractor";
export const CREW_ROLES: CrewRole[] = ["leader", "technician", "scout", "infiltrator", "distractor"];

export type ActorKind = "criminal" | "employee" | "police" | "robot";
export type ActorStatus = "staging" | "active" | "apprehended" | "escaped" | "offline";
export type MoveMode = "sneak" | "walk" | "run" | "crawl";

export type Difficulty = "recruit" | "operator" | "veteran" | "elite";
export const DIFFICULTIES: Difficulty[] = ["recruit", "operator", "veteran", "elite"];

export type Severity = "info" | "notice" | "warn" | "alert" | "critical";

export type Outcome =
  | { winner: "security"; reason: "intercepted" | "abandoned" | "held" | "contained"; summary: string }
  | { winner: "crew"; reason: "extracted"; summary: string };

export type EquipmentId =
  | "nv"
  | "flashlight"
  | "drill"
  | "loop"
  | "tap"
  | "noisemaker"
  | "badge"
  | "detector"
  | "scanner";

export type UnlockId =
  | "nightvision"
  | "thermal"
  | "robot3"
  | "jammer"
  | "analytics"
  | "lockcap"
  | "liaison"
  | "override";

export type SystemId =
  | "cameras"
  | "ptz"
  | "doors"
  | "lights"
  | "alarms"
  | "police"
  | "robots"
  | "power"
  | "generator"
  | "sensors"
  | "vents"
  | "elevator"
  | "shutters"
  | "comms"
  | "fire"
  | "network"
  | "badges"
  | "vaultlock";

export interface Vec2 {
  x: number;
  y: number;
}
