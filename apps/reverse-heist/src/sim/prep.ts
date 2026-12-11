// The operator's pre-shift plan: what they set up in the minutes before the
// night begins. The planner screen builds a PrepPlan with the catalogue and
// limits below; the simulation applies it when the match starts.
//
// Contract shared by the planner screen (client) and the simulation. The
// simulation side (applyPrep and what each deployable does) lives in this file
// too, below the contract.

import type { MatchConfig } from "./config";
import { DEG, dist, inCone } from "./geom";
import { GRID_H, GRID_W, type CameraDef } from "./map/defs";
import { idx, T_FLOOR, T_OUTDOOR, T_WALL, type GameMap, type MapCamera } from "./map/build";
import { feedLive } from "./detection";
import type { Sim } from "./sim";
import type { DoorMode, FloorId } from "./types";

export type DeployKind = "sensor" | "mat" | "decoy" | "reinforce";

export interface DeployItem {
  kind: DeployKind;
  name: string;
  /** what it does, one sentence, shown in the planner */
  text: string;
  cost: number;
  /** most of this kind in one plan */
  max: number;
  /** where it goes: a floor tile, a wall tile beside a room (decoy camera) or a door */
  place: "floor" | "wall" | "door";
}

export const DEPLOY_CATALOG: DeployItem[] = [
  { kind: "sensor", name: "Motion sensor", text: "A ceiling sensor that raises motion in its room when anyone moves under it.", cost: 2, max: 4, place: "floor" },
  { kind: "mat", name: "Pressure mat", text: "A hidden mat that pinpoints whoever steps on it and puts the nearest camera on them.", cost: 2, max: 3, place: "floor" },
  { kind: "decoy", name: "Decoy camera", text: "An empty camera housing. Crews that spot it plan around it and waste loopers and spray on it.", cost: 2, max: 3, place: "wall" },
  { kind: "reinforce", name: "Door reinforcement", text: "Steel plate and a second strike: forcing, drilling or hacking this door takes much longer.", cost: 3, max: 2, place: "door" },
];

export interface PrepDeploy {
  kind: DeployKind;
  f: FloorId;
  /** tile coordinates; for "reinforce", any tile of the door */
  x: number;
  y: number;
  /** for "reinforce": the door id */
  door?: string;
}

export interface PrepPlan {
  /** cameras on the wall when the shift starts, in slot order (4, 6 or 9 of them) */
  wall: string[];
  /** starting door modes by door id; doors not listed keep their mission default */
  doors: Record<string, DoorMode>;
  deploy: PrepDeploy[];
}

export interface PrepLimits {
  /** prep points to spend on deployables */
  budget: number;
  /** doors that may start in lockdown (the mag-lock capacity) */
  lockdowns: number;
  /** most cameras on the wall at the start */
  wallSlots: number;
}

/** What this match allows: more budget on harder nights, none in the tutorial. */
export function prepLimits(cfg: MatchConfig): PrepLimits {
  const byDiff = { recruit: 10, operator: 8, veteran: 7, elite: 6 } as const;
  return {
    budget: cfg.tutorial ? 0 : byDiff[cfg.difficulty],
    lockdowns: cfg.operator.lockCap,
    wallSlots: 9,
  };
}

export interface PrepCheck {
  ok: boolean;
  cost: number;
  errors: string[];
}

/** Pure validation the planner shows live and the simulation repeats before applying a plan. */
export function checkPrep(plan: PrepPlan, limits: PrepLimits): PrepCheck {
  const errors: string[] = [];
  let cost = 0;
  const counts = new Map<DeployKind, number>();
  for (const d of plan.deploy) {
    const item = DEPLOY_CATALOG.find((c) => c.kind === d.kind);
    if (!item) {
      errors.push(`Unknown equipment: ${String(d.kind)}.`);
      continue;
    }
    cost += item.cost;
    counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
  }
  for (const item of DEPLOY_CATALOG) if ((counts.get(item.kind) ?? 0) > item.max) errors.push(`At most ${item.max} × ${item.name}.`);
  if (cost > limits.budget) errors.push(`Over budget: ${cost} of ${limits.budget} points.`);
  const lockdowns = Object.values(plan.doors).filter((m) => m === "lockdown").length;
  if (lockdowns > limits.lockdowns) errors.push(`Only ${limits.lockdowns} doors can start in lockdown.`);
  if (plan.wall.length > limits.wallSlots) errors.push(`At most ${limits.wallSlots} cameras on the wall.`);
  return { ok: errors.length === 0, cost, errors };
}

export const EMPTY_PREP: PrepPlan = { wall: [], doors: {}, deploy: [] };

// ====================================================================================
// The simulation side: what a plan does once the night starts.
// ====================================================================================

/** One placed item, as the simulation keeps it. */
export interface DeployState {
  /** S1 sensor, P1 mat, X1 decoy, R1 reinforcement */
  id: string;
  kind: DeployKind;
  f: FloorId;
  x: number;
  y: number;
  door?: string;
  /** first time it did its job (sensor, mat, a reinforced door that held, a decoy someone wasted time on) */
  firedAt: number | null;
  /** quiet until this time (sensors and mats re-arm) */
  readyAt: number;
  hits: number;
  /** decoys: the housing the crew believes is a camera */
  cam?: MapCamera;
}

/** What the operator's view carries about each item (contract in the round-6 rules). */
export interface DeployView {
  kind: DeployKind;
  f: FloorId;
  x: number;
  y: number;
  door?: string;
  firedAt: number | null;
}

/** How much longer forcing, drilling or hacking a reinforced door takes. */
export const REINFORCE_FACTOR = 2;
/** ... and on the vault door, where cracking already takes the longest */
export const VAULT_REINFORCE_FACTOR = 1.5;
/** Mats react to anyone within this many tiles of their centre. */
const MAT_RADIUS = 0.9;

function neighbours(x: number, y: number): [number, number][] {
  return [
    [x + 1, y],
    [x - 1, y],
    [x, y + 1],
    [x, y - 1],
  ];
}

function inGrid(x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;
}

/** Why an item cannot go where it was put, or null when it can. Pure, so the planner can use it live. */
export function placementError(map: GameMap, d: PrepDeploy): string | null {
  const item = DEPLOY_CATALOG.find((c) => c.kind === d.kind);
  if (!item) return `Unknown equipment: ${String(d.kind)}.`;
  if (d.f !== 0 && d.f !== 1) return `${item.name}: no such floor.`;
  if (item.place === "door") {
    const door = d.door ? map.doorById.get(d.door) : inGrid(d.x, d.y) && map.floors[d.f].door[idx(d.x, d.y)] >= 0 ? map.doors[map.floors[d.f].door[idx(d.x, d.y)]] : undefined;
    return door ? null : `${item.name}: pick a door.`;
  }
  if (!inGrid(d.x, d.y)) return `${item.name}: off the map.`;
  const fl = map.floors[d.f];
  const i = idx(d.x, d.y);
  const tile = fl.tile[i];
  if (item.place === "floor") {
    if (tile !== T_FLOOR || fl.solid[i] || fl.room[i] < 0) return `${item.name}: needs open floor inside a room.`;
    return null;
  }
  // a decoy: a wall tile beside a room or the street, or a floor tile in a room
  if (tile === T_FLOOR && fl.room[i] >= 0) return null;
  if (tile === T_WALL && neighbours(d.x, d.y).some(([nx, ny]) => inGrid(nx, ny) && (fl.tile[idx(nx, ny)] === T_FLOOR || fl.tile[idx(nx, ny)] === T_OUTDOOR))) return null;
  return `${item.name}: put it on a wall beside a room.`;
}

/** The synthetic camera a decoy shows the crew: it has to look like the real ones in every way a crew can check. */
function decoyCamera(sim: Sim, d: PrepDeploy, n: number): MapCamera {
  const map = sim.map;
  const fl = map.floors[d.f];
  // face the open side of the wall, or the middle of the room it stands in
  let yaw = 0;
  const open = neighbours(d.x, d.y).find(([nx, ny]) => inGrid(nx, ny) && (fl.tile[idx(nx, ny)] === T_FLOOR || fl.tile[idx(nx, ny)] === T_OUTDOOR));
  const room = fl.room[idx(d.x, d.y)] >= 0 ? map.rooms[fl.room[idx(d.x, d.y)]] : null;
  if (fl.tile[idx(d.x, d.y)] === T_WALL && open) yaw = Math.atan2(open[1] - d.y, open[0] - d.x) / DEG;
  else if (room) yaw = Math.atan2(room.cy - d.y, room.cx - d.x) / DEG;
  let num = map.cameras.length + n + 1;
  let id = `C${String(num).padStart(2, "0")}`;
  while (map.cameraById.has(id)) id = `C${String(++num).padStart(2, "0")}`;
  const roomIdx = open && fl.tile[idx(d.x, d.y)] === T_WALL ? fl.room[idx(open[0], open[1])] : fl.room[idx(d.x, d.y)];
  const def: CameraDef = { id, name: roomIdx >= 0 ? map.rooms[roomIdx].name : "Outside", floor: d.f, x: d.x, y: d.y, yaw: Math.round(yaw), fov: 80, range: 11 };
  return {
    index: map.cameras.length + n,
    def,
    id,
    floor: d.f,
    x: d.x + 0.5,
    y: d.y + 0.5,
    room: roomIdx,
    zone: roomIdx >= 0 ? map.rooms[roomIdx].def.zone : d.f === 0 ? "L0W" : "B1S",
  };
}

/** Put an accepted plan into the building. Returns false (and says why in the log) when the plan is refused. */
export function applyPrep(sim: Sim, plan: PrepPlan): boolean {
  const map = sim.map;
  const errors: string[] = [];
  const shaped = plan && Array.isArray(plan.deploy) && Array.isArray(plan.wall) && plan.doors && typeof plan.doors === "object";
  if (!shaped) {
    sim.emit("notice", "system", "Pre-shift plan ignored: it was not readable.");
    return false;
  }
  const check = checkPrep(plan, prepLimits(sim.cfg));
  errors.push(...check.errors);
  const taken = new Set<string>();
  for (const d of plan.deploy) {
    const e = placementError(map, d);
    if (e) errors.push(e);
    const key = `${d.kind}:${d.f}:${d.x}:${d.y}`;
    if (d.kind !== "reinforce" && taken.has(`${d.f}:${d.x}:${d.y}`)) errors.push("Two items on one tile.");
    if (d.kind !== "reinforce") taken.add(`${d.f}:${d.x}:${d.y}`);
    void key;
  }
  for (const id of Object.keys(plan.doors)) if (!map.doorById.has(id)) errors.push(`No such door: ${id}.`);
  if (errors.length) {
    sim.emit("notice", "system", `Pre-shift plan ignored: ${errors[0]}`);
    return false;
  }

  let doorsSet = 0;
  for (const [id, mode] of Object.entries(plan.doors)) {
    const d = map.doorById.get(id)!;
    if (d.def.kind === "shutter" || d.def.kind === "vault") continue;
    if (mode !== "open" && mode !== "secure" && mode !== "lockdown") continue;
    if (sim.doors[d.index].mode !== mode) doorsSet++;
    sim.doors[d.index].mode = mode;
  }

  const counts: Record<DeployKind, number> = { sensor: 0, mat: 0, decoy: 0, reinforce: 0 };
  const prefix: Record<DeployKind, string> = { sensor: "S", mat: "P", decoy: "X", reinforce: "R" };
  for (const d of plan.deploy) {
    const n = counts[d.kind]++;
    const state: DeployState = { id: `${prefix[d.kind]}${n + 1}`, kind: d.kind, f: d.f, x: d.x, y: d.y, firedAt: null, readyAt: 0, hits: 0 };
    if (d.kind === "reinforce") {
      const door = d.door ? map.doorById.get(d.door)! : map.doors[map.floors[d.f].door[idx(d.x, d.y)]];
      if (sim.deploys.some((o) => o.kind === "reinforce" && o.door === door.id)) continue;
      state.door = door.id;
      state.f = door.floor;
      state.x = Math.floor(door.cx);
      state.y = Math.floor(door.cy);
    }
    if (d.kind === "decoy") {
      state.cam = decoyCamera(sim, d, sim.decoyCams.length);
      sim.decoyCams.push(state.cam);
    }
    sim.deploys.push(state);
  }

  // the wall the operator starts with
  const wall = plan.wall.filter((id) => typeof id === "string" && map.cameraById.has(id));
  if (wall.length) {
    sim.op.viewing = [...new Set(wall)].slice(0, 9);
    sim.op.focus = sim.op.viewing[0];
  }
  const parts: string[] = [];
  if (sim.deploys.length) parts.push(`${sim.deploys.length} item${sim.deploys.length === 1 ? "" : "s"} installed`);
  if (doorsSet) parts.push(`${doorsSet} door${doorsSet === 1 ? "" : "s"} set`);
  sim.emit("info", "system", `Pre-shift plan in place${parts.length ? `: ${parts.join(", ")}` : ""}.`);
  return true;
}

/** Nearest working camera that can see a spot, for putting a feed on a mat alert. */
export function camCovering(sim: Sim, f: FloorId, x: number, y: number): string | null {
  let best: string | null = null;
  let bd = Infinity;
  for (const c of sim.map.cameras) {
    if (c.floor !== f || !feedLive(sim, c.id) || sim.cams[c.index].looped) continue;
    const d = dist(c.x, c.y, x, y);
    if (d > c.def.range || d >= bd) continue;
    if (!inCone(c.x, c.y, sim.cams[c.index].yaw, c.def.fov * DEG, c.def.range, x, y)) continue;
    if (!sim.los(f, c.x, c.y, x, y)) continue;
    bd = d;
    best = c.id;
  }
  return best;
}

/** The reinforcement on a door, if any. */
export function reinforcementOn(sim: Sim, doorId: string): DeployState | null {
  for (const d of sim.deploys) if (d.kind === "reinforce" && d.door === doorId) return d;
  return null;
}

/** How much longer forcing, drilling or hacking a door takes: 2 for a reinforced door, 1.5 for a reinforced vault door, else 1. */
export function doorDelayMul(sim: Sim, doorId: string): number {
  if (!reinforcementOn(sim, doorId)) return 1;
  // a vault door already takes the longest to crack; a plate on it adds half again, not double
  return sim.map.doorById.get(doorId)?.def.kind === "vault" ? VAULT_REINFORCE_FACTOR : REINFORCE_FACTOR;
}

/** A reinforced door held against a crew: the first time, tell the operator. */
export function noteReinforcementTested(sim: Sim, doorId: string) {
  const r = reinforcementOn(sim, doorId);
  if (!r) return;
  r.hits++;
  if (r.firedAt === null) {
    r.firedAt = sim.t;
    sim.stats.reinforceHeld++;
    const door = sim.map.doorById.get(doorId)!;
    sim.emit("notice", "door", `Reinforced door under attack: ${door.def.name}. The plate is slowing them.`, {
      door: doorId,
      at: { f: door.floor, x: door.cx, y: door.cy },
    });
    sim.addContact({ f: door.floor, x: door.cx, y: door.cy }, `Reinforced door ${r.id}`);
  }
}

/** Sensors and mats do their jobs. Called once a tick after detection. */
export function updateDeploys(sim: Sim) {
  if (!sim.deploys.length) return;
  const t = sim.t;
  const map = sim.map;
  for (const d of sim.deploys) {
    if (d.kind !== "sensor" && d.kind !== "mat") continue;
    if (t < d.readyAt) continue;
    const room = map.floors[d.f].room[idx(d.x, d.y)];
    const zone = room >= 0 ? map.rooms[room].def.zone : null;
    // like the building's own sensors, these die with their power zone
    if (zone && !sim.powered(zone)) continue;
    for (const a of sim.actors) {
      if ((a.kind !== "criminal" && a.kind !== "employee") || a.status !== "active" || a.f !== d.f || a.transit) continue;
      if (d.kind === "sensor") {
        if (a.speed <= 1.0) continue; // slow, deliberate movement stays under the threshold
        if (map.floors[a.f].room[idx(Math.floor(a.x), Math.floor(a.y))] !== room) continue;
        d.readyAt = t + 8;
        d.hits++;
        if (d.firedAt === null) d.firedAt = t;
        if (a.kind === "criminal") sim.stats.sensorHits++;
        const r = map.rooms[room];
        const at = { f: d.f, x: r.cx, y: r.cy };
        sim.addContact(at, `Sensor ${d.id}`);
        sim.emit("warn", "motion", `Motion sensor ${d.id}: ${r.name}`, { at });
        break;
      }
      if (dist(a.x, a.y, d.x + 0.5, d.y + 0.5) > MAT_RADIUS) continue;
      d.readyAt = t + 10;
      d.hits++;
      if (d.firedAt === null) d.firedAt = t;
      if (a.kind === "criminal") sim.stats.matHits++;
      const at = { f: a.f, x: a.x, y: a.y };
      sim.addContact(at, `Pressure mat ${d.id}`, a.kind === "criminal" ? a.id : undefined);
      const cam = camCovering(sim, a.f, a.x, a.y);
      sim.emit("warn", "motion", `Pressure mat ${d.id}: someone on the floor in ${sim.place(a)}.${cam ? ` ${cam} covers it.` : " No camera covers it."}`, { at, cam: cam ?? undefined });
      break;
    }
  }
}

/** Items for the operator's view. */
export function deployViews(sim: Sim): DeployView[] {
  return sim.deploys.map((d) => ({ kind: d.kind, f: d.f, x: d.x, y: d.y, door: d.door, firedAt: d.firedAt === null ? null : Math.round(d.firedAt * 100) / 100 }));
}

/** A crew member took a decoy for a camera and spent kit or time on it. */
export function decoyTampered(sim: Sim, a: { id: string; f: FloorId; x: number; y: number; equipment: Partial<Record<string, number>> }, cam: MapCamera, how: "loop" | "spray") {
  const d = sim.deploys.find((o) => o.cam === cam);
  if (d) {
    d.hits++;
    if (d.firedAt === null) d.firedAt = sim.t;
  }
  if (how === "loop") a.equipment.loop = Math.max(0, (a.equipment.loop ?? 1) - 1);
  sim.stats.decoysWasted++;
  const at = { f: a.f, x: a.x, y: a.y };
  sim.addContact(at, `Decoy ${d?.id ?? ""} tamper`, a.id);
  sim.emit("alert", "camera", `Decoy housing ${d?.id ?? ""} in ${sim.place({ f: cam.floor, x: cam.x, y: cam.y })} was ${how === "loop" ? "looped" : "sprayed"}. Someone took it for a live camera.`, { at });
  sim.crew.onDecoyFound(cam.id, a.id);
}
