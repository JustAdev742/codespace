// The planner's pure logic: what a camera wall covers, where each piece of
// equipment may go, an "auto-plan" that builds a sensible plan for a night,
// and the remembered plan per mission. No DOM except localStorage, so the
// rules can be tested without a browser.

import type { MatchConfig } from "../../sim/config";
import { DEG, inCone, losClear } from "../../sim/geom";
import { getMap, idx, roomAt, T_COUNTER, T_FLOOR, T_OUTDOOR, T_WALL, type GameMap, type MapDoor, type MapRoom } from "../../sim/map/build";
import { GRID_H, GRID_W } from "../../sim/map/defs";
import { DEPLOY_CATALOG, checkPrep, placementError, type DeployKind, type PrepDeploy, type PrepLimits, type PrepPlan } from "../../sim/prep";
import type { DoorMode, FloorId } from "../../sim/types";

export const WALL_SIZES = [4, 6, 9] as const;
export type WallSize = (typeof WALL_SIZES)[number];

/** The planner's working copy: a plan plus how many slots the wall has (the wall may be part filled). */
export interface Draft {
  size: WallSize;
  /** cameras picked so far, in slot order; at most `size` */
  wall: string[];
  /** only the doors the player changed from the building's own setting */
  doors: Record<string, DoorMode>;
  deploy: PrepDeploy[];
}

/** The cameras a careful operator keeps up when nothing has been planned. */
export function defaultFeeds(map: GameMap = getMap()): string[] {
  if (map.id === "meridian") return ["C01", "C02", "C03", "C09", "C17", "C20", "C21", "C13", "C25"];
  const ids = [...map.choke, ...map.rotation].filter((id) => map.cameraById.has(id));
  const seen = new Set(ids);
  for (const c of map.cameras) if (!seen.has(c.id)) ids.push(c.id);
  return ids;
}

export function sizeFor(bandwidth: number): WallSize {
  return bandwidth >= 8 ? 9 : bandwidth >= 5 ? 6 : 4;
}

export function emptyDraft(map: GameMap, cfg: MatchConfig): Draft {
  const size = sizeFor(cfg.operator.bandwidth);
  return { size, wall: defaultFeeds(map).slice(0, size), doors: {}, deploy: [] };
}

/** The finished plan the simulation receives: the wall filled to its size from the usual rounds. */
export function toPlan(d: Draft, map: GameMap): PrepPlan {
  const wall = [...d.wall];
  for (const id of defaultFeeds(map)) {
    if (wall.length >= d.size) break;
    if (!wall.includes(id)) wall.push(id);
  }
  return { wall: wall.slice(0, d.size), doors: { ...d.doors }, deploy: d.deploy.map((x) => ({ ...x })) };
}

// ---------------------------------------------------------------- doors

/** Doors the operator may set at the start: not shutters (an override), the vault (time lock) or security-desk doors. */
export function controllableDoors(map: GameMap): MapDoor[] {
  return map.doors.filter((d) => (d.def.kind === "mag" || d.def.kind === "exterior" || d.def.kind === "garage") && d.def.mode !== "lockdown" && !d.id.startsWith("d_sec"));
}

export function isWayIn(d: MapDoor): boolean {
  return d.def.kind === "exterior" || d.def.kind === "garage";
}

export function modeOf(d: Draft, door: MapDoor): DoorMode {
  return d.doors[door.id] ?? door.def.mode;
}

export function lockdownCount(d: Draft): number {
  return Object.values(d.doors).filter((m) => m === "lockdown").length;
}

/** Rooms staff walk through on their rounds: locking those doors can trap them. */
export function staffRooms(cfg: MatchConfig): Set<string> {
  const s = new Set<string>();
  for (const e of cfg.employees) for (const r of e.route) s.add(r.room);
  return s;
}

// ---------------------------------------------------------------- coverage

const tileCache = new WeakMap<GameMap, Map<string, number[]>>();
const indoorCache = new WeakMap<GameMap, { total: number; perRoom: number[] }>();

/** Tiles a camera sees at its starting angle: inside its cone and range with a clear line of sight. */
export function camTiles(map: GameMap, id: string): number[] {
  let m = tileCache.get(map);
  if (!m) tileCache.set(map, (m = new Map()));
  const hit = m.get(id);
  if (hit) return hit;
  const c = map.cameraById.get(id);
  const out: number[] = [];
  if (c) {
    const fl = map.floors[c.floor];
    const yaw = c.def.yaw * DEG;
    const fov = c.def.fov * DEG;
    const r = c.def.range;
    const opaque = (d: number) => !map.doors[d].def.glass;
    for (let y = Math.max(0, Math.floor(c.y - r)); y <= Math.min(GRID_H - 1, Math.ceil(c.y + r)); y++) {
      for (let x = Math.max(0, Math.floor(c.x - r)); x <= Math.min(GRID_W - 1, Math.ceil(c.x + r)); x++) {
        const i = idx(x, y);
        const t = fl.tile[i];
        if (t !== T_FLOOR && t !== T_COUNTER && t !== T_OUTDOOR) continue;
        if (!inCone(c.x, c.y, yaw, fov, r, x + 0.5, y + 0.5)) continue;
        if (!losClear(map, c.floor, c.x, c.y, x + 0.5, y + 0.5, opaque)) continue;
        out.push(i);
      }
    }
  }
  m.set(id, out);
  return out;
}

function indoor(map: GameMap) {
  let v = indoorCache.get(map);
  if (v) return v;
  const perRoom = new Array<number>(map.rooms.length).fill(0);
  let total = 0;
  for (const f of [0, 1] as const) {
    const fl = map.floors[f];
    for (let i = 0; i < fl.tile.length; i++) {
      const t = fl.tile[i];
      if ((t === T_FLOOR || t === T_COUNTER) && fl.room[i] >= 0) {
        total++;
        perRoom[fl.room[i]]++;
      }
    }
  }
  v = { total, perRoom };
  indoorCache.set(map, v);
  return v;
}

/** Does this camera see the middle of a door? */
export function camSeesDoor(map: GameMap, camId: string, door: MapDoor): boolean {
  const c = map.cameraById.get(camId);
  if (!c || c.floor !== door.floor) return false;
  if (!inCone(c.x, c.y, c.def.yaw * DEG, c.def.fov * DEG, c.def.range, door.cx, door.cy)) return false;
  return losClear(map, c.floor, c.x, c.y, door.cx, door.cy, () => false);
}

export interface EntryInfo {
  id: string;
  name: string;
  floor: FloorId;
  spawn: [number, number];
  door: string;
  /** the camera on the wall that sees this way in, if any */
  watchedBy: string | null;
  /** the crew may come this way tonight (cfg.entries) */
  likely: boolean;
}

export interface Coverage {
  /** share of indoor floor space a wall camera sees (0..1) */
  pct: number;
  /** tile index → number of wall cameras seeing it, per floor */
  tiles: [Map<number, number>, Map<number, number>];
  /** rooms of security level 2 or higher that no wall camera sees */
  blind: MapRoom[];
  entries: EntryInfo[];
  /** are the vault or the data core in view? */
  targetSeen: boolean;
}

export function targetRoom(map: GameMap, cfg: MatchConfig): number {
  const kind = cfg.objective.kind === "datacore" ? "datacore" : "loot";
  const it = map.interacts.find((x) => x.kind === kind);
  return it ? it.room : -1;
}

export function entryList(map: GameMap, cfg: MatchConfig, wall: string[]): EntryInfo[] {
  return map.entries.map((e) => {
    const door = map.doorById.get(e.door);
    const watchedBy = door ? (wall.find((id) => camSeesDoor(map, id, door)) ?? null) : null;
    return { id: e.id, name: e.name, floor: e.floor, spawn: e.spawn, door: e.door, watchedBy, likely: cfg.entries.includes(e.id) };
  });
}

export function coverage(map: GameMap, cfg: MatchConfig, wall: string[]): Coverage {
  const tiles: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];
  const seenInRoom = new Array<number>(map.rooms.length).fill(0);
  let seen = 0;
  for (const id of wall) {
    const cam = map.cameraById.get(id);
    if (!cam) continue;
    const m = tiles[cam.floor];
    const fl = map.floors[cam.floor];
    for (const i of camTiles(map, id)) {
      const n = m.get(i) ?? 0;
      m.set(i, n + 1);
      if (n === 0 && fl.room[i] >= 0 && fl.tile[i] !== T_OUTDOOR) {
        seen++;
        seenInRoom[fl.room[i]]++;
      }
    }
  }
  const ind = indoor(map);
  const blind = map.rooms.filter((r) => r.def.level >= 2 && ind.perRoom[r.index] > 0 && seenInRoom[r.index] / ind.perRoom[r.index] < 0.06);
  const tr = targetRoom(map, cfg);
  const targetSeen = tr < 0 ? false : ind.perRoom[tr] > 0 && seenInRoom[tr] / ind.perRoom[tr] >= 0.06;
  return { pct: ind.total ? seen / ind.total : 0, tiles, blind, entries: entryList(map, cfg, wall), targetSeen };
}

// ---------------------------------------------------------------- placement

const NEIGH: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function inGrid(x: number, y: number) {
  return x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;
}

/** A free floor tile inside a room, clear of props: where a sensor or a mat can go. */
export function floorOk(map: GameMap, f: FloorId, x: number, y: number): boolean {
  if (!inGrid(x, y)) return false;
  const fl = map.floors[f];
  const i = idx(x, y);
  return fl.tile[i] === T_FLOOR && fl.room[i] >= 0 && fl.prop[i] < 0 && fl.door[i] < 0 && placementError(map, { kind: "sensor", f, x, y }) === null;
}

/** A wall tile beside a room or the street, with no camera already on it: where a decoy housing can be fixed. */
export function wallOk(map: GameMap, f: FloorId, x: number, y: number): boolean {
  if (!inGrid(x, y)) return false;
  const fl = map.floors[f];
  if (fl.tile[idx(x, y)] !== T_WALL) return false;
  if (map.cameras.some((c) => c.floor === f && Math.floor(c.x) === x && Math.floor(c.y) === y)) return false;
  return placementError(map, { kind: "decoy", f, x, y }) === null;
}

/** Doors that may be reinforced. */
export function reinforceable(map: GameMap): MapDoor[] {
  return map.doors.filter((d) => d.def.kind === "mag" || d.def.kind === "exterior" || d.def.kind === "garage");
}

function taken(deploy: PrepDeploy[], kind: DeployKind, f: FloorId, x: number, y: number, door?: string): boolean {
  if (kind === "reinforce") return deploy.some((d) => d.kind === "reinforce" && d.door === door);
  const wallLike = kind === "decoy";
  return deploy.some((d) => d.f === f && d.x === x && d.y === y && (d.kind === "decoy") === wallLike);
}

export interface Site {
  f: FloorId;
  x: number;
  y: number;
  door?: string;
}

/** Can this kind of equipment go here? */
export function siteOk(map: GameMap, deploy: PrepDeploy[], kind: DeployKind, s: Site): boolean {
  const item = DEPLOY_CATALOG.find((c) => c.kind === kind);
  if (!item) return false;
  if (item.place === "door") {
    const d = s.door ? map.doorById.get(s.door) : undefined;
    return !!d && reinforceable(map).includes(d) && !taken(deploy, kind, s.f, s.x, s.y, s.door);
  }
  if (item.place === "wall") return wallOk(map, s.f, s.x, s.y) && !taken(deploy, kind, s.f, s.x, s.y);
  return floorOk(map, s.f, s.x, s.y) && !taken(deploy, kind, s.f, s.x, s.y);
}

/** The nearest valid site to a point on the plan (in tiles), within `reach` tiles; null when there is none. */
export function nearestSite(map: GameMap, deploy: PrepDeploy[], kind: DeployKind, f: FloorId, wx: number, wy: number, reach = 1.6): Site | null {
  const item = DEPLOY_CATALOG.find((c) => c.kind === kind);
  if (!item) return null;
  let best: Site | null = null;
  let bd = reach;
  if (item.place === "door") {
    for (const d of reinforceable(map)) {
      if (d.floor !== f) continue;
      const dd = Math.hypot(d.cx - wx, d.cy - wy);
      if (dd > bd + (d.def.tiles.length > 1 ? 0.8 : 0)) continue;
      const first = d.def.tiles[0];
      const s: Site = { f, x: first[0], y: first[1], door: d.id };
      if (dd < bd && siteOk(map, deploy, kind, s)) {
        bd = dd;
        best = s;
      }
    }
    return best;
  }
  const x0 = Math.floor(wx);
  const y0 = Math.floor(wy);
  for (let y = y0 - 2; y <= y0 + 2; y++)
    for (let x = x0 - 2; x <= x0 + 2; x++) {
      const dd = Math.hypot(x + 0.5 - wx, y + 0.5 - wy);
      if (dd >= bd) continue;
      const s: Site = { f, x, y };
      if (siteOk(map, deploy, kind, s)) {
        bd = dd;
        best = s;
      }
    }
  return best;
}

/** The nicest free site in or beside a room: used by the room picker and the auto-plan. */
export function siteInRoom(map: GameMap, deploy: PrepDeploy[], kind: DeployKind, room: MapRoom): Site | null {
  const item = DEPLOY_CATALOG.find((c) => c.kind === kind);
  if (!item || item.place === "door") return null;
  const [x0, y0, x1, y1] = room.def.rect;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let best: Site | null = null;
  let bs = Infinity;
  const margin = item.place === "wall" ? 1 : 0;
  for (let y = y0 - margin; y <= y1 + margin; y++)
    for (let x = x0 - margin; x <= x1 + margin; x++) {
      const s: Site = { f: room.floor, x, y };
      if (!siteOk(map, deploy, kind, s)) continue;
      // floor kit sits near the middle; a decoy goes on the wall facing the middle, away from corners
      const corner = item.place === "wall" ? (x <= x0 && y <= y0) || (x >= x1 && y <= y0) || (x <= x0 && y >= y1) || (x >= x1 && y >= y1) : false;
      const score = Math.hypot(x - cx, y - cy) + (corner ? 50 : 0);
      if (score < bs) {
        bs = score;
        best = s;
      }
    }
  return best;
}

/** A short place name for a piece of equipment. */
export function whereIs(map: GameMap, d: PrepDeploy): string {
  if (d.kind === "reinforce" && d.door) return map.doorById.get(d.door)?.def.name ?? d.door;
  const floorName = d.f === 0 ? "ground floor" : "basement";
  const here = roomAt(map, d.f, d.x, d.y);
  if (here) return here.name;
  for (const [dx, dy] of NEIGH) {
    const r = roomAt(map, d.f, d.x + dx, d.y + dy);
    if (r) return `${r.name} wall`;
  }
  return floorName;
}

// ---------------------------------------------------------------- auto-plan

const LEVEL_WEIGHT = [1, 1.4, 2.4, 3.4];

/** Build a sensible plan for this night: cameras on the ways in and the approach to the target, locks near the target, kit on the approach. */
export function autoPlan(map: GameMap, cfg: MatchConfig, limits: PrepLimits): Draft {
  const size = sizeFor(cfg.operator.bandwidth);
  const tr = targetRoom(map, cfg);
  const entries = map.entries.filter((e) => cfg.entries.includes(e.id));

  // what each tile is worth watching
  const weight = (f: FloorId, i: number): number => {
    const fl = map.floors[f];
    const room = fl.room[i];
    if (fl.tile[i] === T_OUTDOOR) return 0.2;
    if (room < 0) return 0;
    let w = LEVEL_WEIGHT[map.rooms[room].def.level] ?? 1;
    if (room === tr) w *= 1.6;
    const x = i % GRID_W;
    const y = Math.floor(i / GRID_W);
    for (const e of entries) if (e.floor === f) {
      const door = map.doorById.get(e.door);
      if (door && Math.hypot(door.cx - x, door.cy - y) < 5) w *= 1.8;
    }
    return w;
  };

  const covered = new Set<string>();
  const wall: string[] = [];
  const pool = map.cameras.map((c) => c.id);
  for (let k = 0; k < size; k++) {
    let best: string | null = null;
    let bv = 0;
    for (const id of pool) {
      if (wall.includes(id)) continue;
      const cam = map.cameraById.get(id)!;
      let v = 0;
      for (const i of camTiles(map, id)) if (!covered.has(`${cam.floor}:${i}`)) v += weight(cam.floor, i);
      // a camera that sees a likely way in earns a bonus: that is where the crew shows up first
      for (const e of entries) {
        const door = map.doorById.get(e.door);
        if (door && !wall.some((w) => camSeesDoor(map, w, door)) && camSeesDoor(map, id, door)) v += 14;
      }
      if (map.choke.includes(id)) v *= 1.08;
      if (v > bv) {
        bv = v;
        best = id;
      }
    }
    if (!best) break;
    wall.push(best);
    const cam = map.cameraById.get(best)!;
    for (const i of camTiles(map, best)) covered.add(`${cam.floor}:${i}`);
  }

  const draft: Draft = { size, wall, doors: {}, deploy: [] };

  // doors: lock down the deepest doors, the ones into rooms no staff round enters
  const staff = staffRooms(cfg);
  const level = (r: number) => (r >= 0 ? map.rooms[r].def.level : 0);
  const deepSide = (d: MapDoor): number => (level(d.sides[0]) >= level(d.sides[1]) ? d.sides[0] : d.sides[1]);
  const cands = controllableDoors(map)
    .filter((d) => d.def.kind === "mag")
    .map((d) => ({ d, deep: deepSide(d) }))
    .filter((x) => x.deep >= 0 && map.rooms[x.deep].def.level >= 2 && !staff.has(map.rooms[x.deep].id))
    .map((x) => ({ ...x, lv: level(x.deep), toTarget: x.deep === tr || x.d.sides.includes(tr) ? 0 : 1 }))
    .sort((a, b) => b.lv - a.lv || a.toTarget - b.toTarget);
  const lockN = Math.min(2, limits.lockdowns);
  for (const c of cands.slice(0, lockN)) draft.doors[c.d.id] = "lockdown";

  // equipment, in order of what it buys: a plate on the deepest door, a mat just inside it, a decoy by the
  // way in, then sensors. Kit goes inside the secure side, where no staff round walks and nothing false-alarms.
  const gate = cands[0] ?? null;
  const inner = gate ? map.rooms[gate.deep] : undefined;
  let budget = limits.budget;
  const buy = (kind: DeployKind, s: Site | null) => {
    const item = DEPLOY_CATALOG.find((c) => c.kind === kind)!;
    if (!s || item.cost > budget) return false;
    const have = draft.deploy.filter((d) => d.kind === kind).length;
    if (have >= item.max || !siteOk(map, draft.deploy, kind, s)) return false;
    draft.deploy.push({ kind, f: s.f, x: s.x, y: s.y, ...(s.door ? { door: s.door } : {}) });
    budget -= item.cost;
    return true;
  };
  if (gate) buy("reinforce", { f: gate.d.floor, x: gate.d.def.tiles[0][0], y: gate.d.def.tiles[0][1], door: gate.d.id });
  if (gate && inner) {
    // the tile just inside the door
    for (const [dx, dy] of NEIGH) {
      const x = Math.floor(gate.d.cx) + dx;
      const y = Math.floor(gate.d.cy) + dy;
      if (roomAt(map, gate.d.floor, x, y) === inner && buy("mat", { f: gate.d.floor, x, y })) break;
    }
  }
  const mainEntry = entries[0];
  if (mainEntry) {
    const door = map.doorById.get(mainEntry.door);
    const near = door ? map.rooms.find((r) => r.floor === door.floor && Math.hypot(r.cx - door.cx, r.cy - door.cy) < 12 && r.def.level <= 1) : undefined;
    if (near) buy("decoy", siteInRoom(map, draft.deploy, "decoy", near));
  }
  if (inner) buy("sensor", siteInRoom(map, draft.deploy, "sensor", inner));
  // anything left goes to sensors in the other quiet secure rooms
  for (const r of map.rooms.filter((x) => x.def.level >= 2 && x !== inner && !staff.has(x.id) && (tr < 0 || x.floor === map.rooms[tr].floor))) {
    if (budget < 2) break;
    buy("sensor", siteInRoom(map, draft.deploy, "sensor", r));
  }
  // the main monitor shows a way in the crew may use
  const first = draft.wall.findIndex((id) => entries.some((e) => { const door = map.doorById.get(e.door); return !!door && camSeesDoor(map, id, door); }));
  if (first > 0) draft.wall.unshift(...draft.wall.splice(first, 1));
  return draft;
}

// ---------------------------------------------------------------- memory

const KEY = "reverse-heist/prep/v1";

type Store = Record<string, { size: number; wall: string[]; doors: Record<string, string>; deploy: PrepDeploy[] }>;

function readStore(): Store {
  try {
    const raw = window.localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Store) : {};
  } catch {
    return {};
  }
}

export function savePlan(key: string, d: Draft) {
  try {
    const s = readStore();
    s[key] = { size: d.size, wall: d.wall, doors: d.doors, deploy: d.deploy };
    // keep the memory small: the most recently written 24 plans
    const keys = Object.keys(s);
    if (keys.length > 24) delete s[keys[0]];
    window.localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the plan simply is not remembered */
  }
}

const MODES: DoorMode[] = ["open", "secure", "lockdown"];

/** The last plan for this key, cleaned against the building and tonight's limits; null when there is none. */
export function loadPlan(key: string, map: GameMap, cfg: MatchConfig, limits: PrepLimits): Draft | null {
  const raw = readStore()[key];
  if (!raw || typeof raw !== "object") return null;
  const size: WallSize = (WALL_SIZES as readonly number[]).includes(raw.size) ? (raw.size as WallSize) : sizeFor(cfg.operator.bandwidth);
  const wall: string[] = [];
  for (const id of Array.isArray(raw.wall) ? raw.wall : []) if (typeof id === "string" && map.cameraById.has(id) && !wall.includes(id) && wall.length < size) wall.push(id);
  const doors: Record<string, DoorMode> = {};
  const ok = new Set(controllableDoors(map).map((d) => d.id));
  let locks = 0;
  for (const [id, m] of Object.entries(raw.doors && typeof raw.doors === "object" ? raw.doors : {})) {
    if (!ok.has(id) || !MODES.includes(m as DoorMode)) continue;
    if (m === "lockdown") {
      if (locks >= limits.lockdowns) continue;
      locks++;
    }
    if (m !== map.doorById.get(id)!.def.mode) doors[id] = m as DoorMode;
  }
  const deploy: PrepDeploy[] = [];
  const counts = new Map<DeployKind, number>();
  let spent = 0;
  for (const d of Array.isArray(raw.deploy) ? raw.deploy : []) {
    if (!d || typeof d !== "object") continue;
    const item = DEPLOY_CATALOG.find((c) => c.kind === d.kind);
    if (!item || (d.f !== 0 && d.f !== 1) || !Number.isFinite(d.x) || !Number.isFinite(d.y)) continue;
    if ((counts.get(item.kind) ?? 0) >= item.max || spent + item.cost > limits.budget) continue;
    const site: Site = { f: d.f, x: d.x, y: d.y, door: typeof d.door === "string" ? d.door : undefined };
    if (!siteOk(map, deploy, item.kind, site)) continue;
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
    spent += item.cost;
    deploy.push({ kind: item.kind, f: d.f, x: d.x, y: d.y, ...(site.door ? { door: site.door } : {}) });
  }
  const draft: Draft = { size, wall, doors, deploy };
  return checkPrep(toPlan(draft, map), limits).ok ? draft : null;
}

/** Points spent by a draft. */
export function spent(d: Draft): number {
  let n = 0;
  for (const x of d.deploy) n += DEPLOY_CATALOG.find((c) => c.kind === x.kind)?.cost ?? 0;
  return n;
}
