// The multiplayer wire protocol, shared by the match server and the browser.
// Every message is a small JSON object with a `t` tag. Anything that arrives
// from the network is untrusted: the sanitizers below rebuild commands from
// scratch with checked types before they reach the simulation.

import type { OpCommand, OpResult } from "../sim/operator";
import type { CrewCommand, CrewResult } from "../sim/crewcmd";
import type { RoomSettings } from "../sim/missions";
import { hasMap } from "../sim/map/build";
import type { MatchResult } from "../sim/scoring";
import type { CrewRole, Difficulty } from "../sim/types";

export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 8 * 1024;

export type Seat = "operator" | CrewRole;
export const SEATS: Seat[] = ["operator", "leader", "technician", "scout", "distractor", "infiltrator"];

export interface PlayerInfo {
  id: string;
  name: string;
  seat: Seat | null;
  ready: boolean;
  connected: boolean;
  host: boolean;
}

export interface RoomInfo {
  code: string;
  phase: "lobby" | "countdown" | "playing" | "ended";
  settings: RoomSettings;
  players: PlayerInfo[];
  /** crew seats open for this crew size, leader first */
  crewSeats: CrewRole[];
  /** ms until the match starts (countdown phase) */
  startsIn: number | null;
  /** seats the server's AI fills when nobody takes them */
  aiSeats: Seat[];
}

export type ClientMsg =
  | { t: "hello"; v: number; token?: string }
  | { t: "create"; name: string; settings?: Partial<RoomSettings> }
  | { t: "join"; code: string; name: string }
  | { t: "seat"; seat: Seat | null }
  | { t: "settings"; settings: Partial<RoomSettings> }
  | { t: "ready"; ready: boolean }
  | { t: "start" }
  | { t: "lobby" }
  | { t: "leave" }
  | { t: "op"; id: number; cmd: OpCommand | null }
  | { t: "crew"; id: number; cmd: CrewCommand | null }
  | { t: "ping"; at: number };

export type ServerMsg =
  | { t: "welcome"; you: string; token: string }
  | { t: "room"; room: RoomInfo | null }
  | { t: "start"; role: "operator" | "crew"; me: string | null; title: string; duration: number; /** the building the match is played in */ map: string }
  | { t: "snap"; seq: number; full: boolean; view: Record<string, unknown> }
  | { t: "ack"; id: number; result: OpResult | CrewResult }
  | { t: "result"; result: MatchResult; role: "operator" | "crew" }
  | { t: "error"; message: string }
  | { t: "pong"; at: number };

// ------------------------------------------------------------------ helpers
const str = (v: unknown, max = 64): string | null => (typeof v === "string" && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const floor01 = (v: unknown): 0 | 1 | null => (v === 0 || v === 1 ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const oneOf = <T extends string>(v: unknown, opts: readonly T[]): T | null => (typeof v === "string" && (opts as readonly string[]).includes(v) ? (v as T) : null);

export function cleanName(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  // printable characters only, collapsed whitespace
  const clean = s.replace(/[^\p{L}\p{N} ._'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 18);
  return clean || "Player";
}

export function cleanCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const c = v.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length >= 4 && c.length <= 6 ? c : null;
}

const DIFFS: readonly Difficulty[] = ["recruit", "operator", "veteran", "elite"];

export function cleanSettings(v: unknown, base: RoomSettings): RoomSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const crew = num(o.crewSize);
  const dur = num(o.duration);
  return {
    difficulty: oneOf(o.difficulty, DIFFS) ?? base.difficulty,
    crewSize: crew === null ? base.crewSize : Math.max(2, Math.min(5, Math.round(crew))),
    objective: oneOf(o.objective, ["vault", "datacore"] as const) ?? base.objective,
    duration: dur === null ? base.duration : Math.max(300, Math.min(900, Math.round(dur / 30) * 30)),
    // only a building the game has; anything else keeps the room's current one
    mapId: typeof o.mapId === "string" && o.mapId.length <= 24 && hasMap(o.mapId) ? o.mapId : hasMap(base.mapId) ? base.mapId : "meridian",
  };
}

const CAM_MODES = ["normal", "nv", "thermal"] as const;
const DOOR_MODES = ["open", "secure", "lockdown"] as const;
const ALARM_ZONES = ["lobby", "offices", "service_l0", "staff", "core", "service_b1", "parking", "vault"] as const;
const POWER_ZONES = ["L0W", "L0E", "B1C", "B1S"] as const;
const ROBOT_ORDERS = ["goto", "block", "dock", "patrol", "horn"] as const;

/** Rebuild an operator command from untrusted input, or null if it is malformed. */
export function sanitizeOp(raw: unknown): OpCommand | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  switch (c.type) {
    case "view": {
      if (!Array.isArray(c.cams) || c.cams.length > 9) return null;
      const cams = c.cams.map((x) => str(x, 24)).filter((x): x is string => !!x);
      const focus = c.focus === null ? null : str(c.focus, 24);
      return { type: "view", cams, focus };
    }
    case "camMode": {
      const cam = str(c.cam, 24);
      const mode = oneOf(c.mode, CAM_MODES);
      return cam && mode ? { type: "camMode", cam, mode } : null;
    }
    case "pan": {
      const cam = str(c.cam, 24);
      const yaw = num(c.yaw);
      return cam && yaw !== null && Math.abs(yaw) < 3600 ? { type: "pan", cam, yaw } : null;
    }
    case "reboot": {
      const cam = str(c.cam, 24);
      return cam ? { type: "reboot", cam } : null;
    }
    case "tag": {
      const feed = str(c.feed, 24);
      const actor = str(c.actor, 32);
      return feed && actor ? { type: "tag", feed, actor } : null;
    }
    case "untag": {
      const actor = str(c.actor, 32);
      return actor ? { type: "untag", actor } : null;
    }
    case "door": {
      const door = str(c.door, 32);
      const mode = oneOf(c.mode, DOOR_MODES);
      return door && mode ? { type: "door", door, mode } : null;
    }
    case "shutter": {
      const door = str(c.door, 32);
      const down = bool(c.down);
      return door && down !== null ? { type: "shutter", door, down } : null;
    }
    case "light": {
      const light = str(c.light, 32);
      const on = bool(c.on);
      return light && on !== null ? { type: "light", light, on } : null;
    }
    case "flicker": {
      const light = str(c.light, 32);
      return light ? { type: "flicker", light } : null;
    }
    case "emergencyLights": {
      const on = bool(c.on);
      return on === null ? null : { type: "emergencyLights", on };
    }
    case "alarm": {
      const zone = oneOf(c.zone, ALARM_ZONES);
      return zone ? { type: "alarm", zone } : null;
    }
    case "robot": {
      const robot = str(c.robot, 32);
      const order = oneOf(c.order, ROBOT_ORDERS);
      if (!robot || !order) return null;
      if (order === "goto" || order === "block") {
        const f = floor01(c.f);
        const x = num(c.x);
        const y = num(c.y);
        if (f === null || x === null || y === null || x < 0 || y < 0 || x > 100 || y > 100) return null;
        return { type: "robot", robot, order, f, x, y };
      }
      return { type: "robot", robot, order };
    }
    case "power": {
      const zone = oneOf(c.zone, POWER_ZONES);
      const on = bool(c.on);
      return zone && on !== null ? { type: "power", zone, on } : null;
    }
    case "generator": {
      const on = bool(c.on);
      return on === null ? null : { type: "generator", on };
    }
    case "sensor": {
      const sensor = str(c.sensor, 32);
      const armed = bool(c.armed);
      return sensor && armed !== null ? { type: "sensor", sensor, armed } : null;
    }
    case "vent": {
      const vent = str(c.vent, 32);
      const open = bool(c.open);
      return vent && open !== null ? { type: "vent", vent, open } : null;
    }
    case "elevator": {
      const locked = c.locked === undefined ? undefined : bool(c.locked);
      const halted = c.halted === undefined ? undefined : bool(c.halted);
      if (locked === null || halted === null || (locked === undefined && halted === undefined)) return null;
      return { type: "elevator", ...(locked !== undefined ? { locked } : {}), ...(halted !== undefined ? { halted } : {}) };
    }
    case "radio":
    case "jam":
    case "police":
    case "nvrReboot":
    case "fireOverride":
    case "vaultLock":
      return { type: c.type };
    case "policeTarget": {
      const f = floor01(c.f);
      const x = num(c.x);
      const y = num(c.y);
      if (f === null || x === null || y === null || x < 0 || y < 0 || x > 100 || y > 100) return null;
      return { type: "policeTarget", f, x, y };
    }
    case "badge": {
      const badge = str(c.badge, 16);
      const revoked = bool(c.revoked);
      return badge && revoked !== null ? { type: "badge", badge, revoked } : null;
    }
  }
  return null;
}

const MOVE_MODES = ["sneak", "walk", "run"] as const;
const ACTS = [
  "hack",
  "breach",
  "badge",
  "crackVault",
  "grabLoot",
  "cutPower",
  "sabotagePanel",
  "tap",
  "cutPhone",
  "crackSafe",
  "download",
  "pullFire",
  "loopCam",
  "sprayCam",
  "disableRobot",
  "sabotageGen",
  "noise",
  "forceHatch",
  "hide",
] as const;

/** Rebuild a crew command from untrusted input, or null if it is malformed. */
export function sanitizeCrew(raw: unknown): CrewCommand | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  switch (c.type) {
    case "move": {
      const f = floor01(c.f);
      const x = num(c.x);
      const y = num(c.y);
      if (f === null || x === null || y === null || x < 0 || y < 0 || x > 100 || y > 100) return null;
      const mode = c.mode === undefined ? undefined : oneOf(c.mode, MOVE_MODES);
      if (mode === null) return null;
      return { type: "move", f, x, y, ...(mode ? { mode } : {}) };
    }
    case "stop":
    case "cancel":
    case "leave":
      return { type: c.type };
    case "mode": {
      const mode = oneOf(c.mode, MOVE_MODES);
      return mode ? { type: "mode", mode } : null;
    }
    case "act": {
      const act = oneOf(c.act, ACTS);
      const ref = str(c.ref, 32);
      const arg = c.arg === undefined ? undefined : str(c.arg, 40);
      if (!act || !ref || arg === null) return null;
      return { type: "act", act, ref, ...(arg !== undefined ? { arg } : {}) };
    }
    case "flashlight":
    case "nv": {
      const on = bool(c.on);
      return on === null ? null : { type: c.type, on };
    }
    case "chat": {
      const text = str(c.text, 400);
      return text ? { type: "chat", text } : null;
    }
    case "ping": {
      const f = floor01(c.f);
      const x = num(c.x);
      const y = num(c.y);
      const label = str(c.label, 24);
      if (f === null || x === null || y === null || !label || x < 0 || y < 0 || x > 100 || y > 100) return null;
      return { type: "ping", f, x, y, label };
    }
  }
  return null;
}

/** Parse and shape-check one client message. */
export function parseClientMsg(data: string): ClientMsg | null {
  if (data.length > MAX_MESSAGE_BYTES) return null;
  let o: unknown;
  try {
    o = JSON.parse(data);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const m = o as Record<string, unknown>;
  switch (m.t) {
    case "hello":
      return { t: "hello", v: num(m.v) ?? 0, ...(str(m.token, 64) ? { token: m.token as string } : {}) };
    case "create":
      return { t: "create", name: cleanName(m.name), settings: (m.settings && typeof m.settings === "object" ? m.settings : {}) as Partial<RoomSettings> };
    case "join": {
      const code = cleanCode(m.code);
      return code ? { t: "join", code, name: cleanName(m.name) } : null;
    }
    case "seat": {
      if (m.seat === null) return { t: "seat", seat: null };
      const seat = oneOf(m.seat, SEATS);
      return seat ? { t: "seat", seat } : null;
    }
    case "settings":
      return { t: "settings", settings: (m.settings && typeof m.settings === "object" ? m.settings : {}) as Partial<RoomSettings> };
    case "ready": {
      const ready = bool(m.ready);
      return ready === null ? null : { t: "ready", ready };
    }
    case "start":
    case "lobby":
    case "leave":
      return { t: m.t };
    case "op": {
      const id = num(m.id);
      return id === null ? null : { t: "op", id, cmd: sanitizeOp(m.cmd) };
    }
    case "crew": {
      const id = num(m.id);
      return id === null ? null : { t: "crew", id, cmd: sanitizeCrew(m.cmd) };
    }
    case "ping": {
      const at = num(m.at);
      return at === null ? null : { t: "ping", at };
    }
  }
  return null;
}
