// Turns the authored definitions into indexed tile grids and lookup tables.
// The built map is immutable and shared by every simulation instance.

import type { AlarmZoneId, FloorId, PowerZoneId } from "../types";
import {
  ALARM_ZONES,
  GRID_H,
  GRID_W,
  POWER_ZONES,
  PROP_SPECS,
  type CameraDef,
  type DockDef,
  type DoorDef,
  type EntryDef,
  type InteractKind,
  type MapSource,
  type PortalDef,
  type PropDef,
  type PropSpec,
  type RoomDef,
  type SensorDef,
  type VentDef,
} from "./defs";
import type { EmployeeSpec } from "../config";
import { MERIDIAN } from "./meridian";
import { ASHCOMBE } from "./ashcombe";
import { NORTHGATE } from "./northgate";

export const T_VOID = 0;
export const T_WALL = 1;
export const T_FLOOR = 2;
export const T_DOOR = 3;
export const T_COUNTER = 4;
export const T_OUTDOOR = 5;

export interface FloorGrid {
  tile: Uint8Array;
  room: Int16Array;
  door: Int16Array;
  prop: Int16Array;
  light: Int16Array;
  /** static movement blocker (walls, void, counters, solid props) */
  solid: Uint8Array;
  /** static sight blocker (walls, void, tall props) */
  opaque: Uint8Array;
}

export interface MapRoom {
  index: number;
  def: RoomDef;
  id: string;
  name: string;
  floor: FloorId;
  tiles: number[];
  cx: number;
  cy: number;
  doors: number[];
}

export interface MapLight {
  index: number;
  id: string;
  name: string;
  floor: FloorId;
  room: number; // -1 for outdoor
  zone: PowerZoneId | null;
  tiles: number[];
  fixedLevel: number | null; // outdoor lights are not controllable
  cx: number;
  cy: number;
}

export interface MapDoor {
  index: number;
  def: DoorDef;
  id: string;
  floor: FloorId;
  tiles: number[];
  /** room index on each side (-1 = outdoors) */
  sides: [number, number];
  cx: number;
  cy: number;
  /** door runs along the x axis (wall is horizontal) */
  horizontal: boolean;
  /** a door of the security office: it never counts against the lockdown limit */
  desk: boolean;
}

export interface MapProp {
  index: number;
  def: PropDef;
  spec: PropSpec;
  floor: FloorId;
  tiles: number[];
  room: number;
}

export interface MapInteract {
  id: string;
  kind: InteractKind;
  prop: number;
  floor: FloorId;
  room: number;
  cx: number;
  cy: number;
  /** walkable tiles from which the object can be used */
  access: number[];
}

export interface MapCamera {
  index: number;
  def: CameraDef;
  id: string;
  floor: FloorId;
  x: number;
  y: number;
  room: number;
  zone: PowerZoneId;
}

export interface GameMap {
  W: number;
  H: number;
  floors: [FloorGrid, FloorGrid];
  rooms: MapRoom[];
  roomById: Map<string, MapRoom>;
  lights: MapLight[];
  lightById: Map<string, MapLight>;
  doors: MapDoor[];
  doorById: Map<string, MapDoor>;
  props: MapProp[];
  interacts: MapInteract[];
  interactById: Map<string, MapInteract>;
  cameras: MapCamera[];
  cameraById: Map<string, MapCamera>;
  portals: PortalDef[];
  vents: VentDef[];
  sensors: SensorDef[];
  entries: EntryDef[];
  docks: DockDef[];
  outdoorTiles: [number[], number[]];
  /** which building this is (sim/maps.ts) */
  id: string;
  /** the building's footprint [x1, y1, x2, y2] */
  shell: [number, number, number, number];
  /** cameras over the ways through the building, most important first: what a careful operator keeps on the wall */
  choke: string[];
  /** every other camera, in the order a patrol of the wall would cycle them */
  rotation: string[];
  /** cameras that make good pictures when nothing is happening (the title screen's tour) */
  showcase: string[];
  /** the nine feeds on the wall when a shift starts */
  deskFeeds: string[];
  /** room ids whose lights are off on a night shift */
  dark: string[];
  /** the night staff */
  staff: EmployeeSpec[];
  /** where the police step out (tile positions) and what the log calls the place ("the main entrance") */
  police: { spawn: [number, number][]; at: string };
  /** the vault: its door id (kind "vault"), the room behind it and the power zone its lock runs on */
  vault: { door: string; room: string; zone: PowerZoneId };
  /** power zones the lift needs (the zones of its two landings) */
  liftZones: PowerZoneId[];
  /** the power zone the CCTV recorder sits in */
  nvrZone: PowerZoneId;
  /** this building's name for each power and alarm zone */
  zoneName: { power: Record<PowerZoneId, string>; alarm: Record<AlarmZoneId, string> };
}

export const idx = (x: number, y: number) => y * GRID_W + x;
export const tx = (i: number) => i % GRID_W;
export const ty = (i: number) => Math.floor(i / GRID_W);

function makeFloor(): FloorGrid {
  const n = GRID_W * GRID_H;
  return {
    tile: new Uint8Array(n),
    room: new Int16Array(n).fill(-1),
    door: new Int16Array(n).fill(-1),
    prop: new Int16Array(n).fill(-1),
    light: new Int16Array(n).fill(-1),
    solid: new Uint8Array(n),
    opaque: new Uint8Array(n),
  };
}

function eachRect(r: [number, number, number, number], fn: (x: number, y: number) => void) {
  for (let y = r[1]; y <= r[3]; y++) for (let x = r[0]; x <= r[2]; x++) fn(x, y);
}

// Several buildings can be played. Each registers a builder under its id; maps
// are built once, on first use. The simulation always holds its own map
// (Sim.map), so server rooms on different buildings never share one. The
// browser plays one match at a time, and its renderers read the *active* map,
// which a match sets when it starts (or the planner, lobby or title screen
// sets before drawing a building).
const builders = new Map<string, () => GameMap>();
const built = new Map<string, GameMap>();
let active = "meridian";

/** Add a building. The sources below are registered when this module loads. */
export function registerMap(id: string, build: () => GameMap) {
  builders.set(id, build);
  built.delete(id);
}

export function hasMap(id: string | undefined): boolean {
  return !!id && builders.has(id);
}

/** Make a building the one the client's renderers draw. Unknown ids fall back to the bank. */
export function setActiveMap(id: string | undefined) {
  active = hasMap(id) ? id! : "meridian";
}

export function activeMapId(): string {
  return active;
}

/** A building by id, or the active one when no id is given. */
export function getMap(id?: string): GameMap {
  const key = id === undefined ? active : hasMap(id) ? id : "meridian";
  let m = built.get(key);
  if (!m) {
    m = builders.get(key)!();
    built.set(key, m);
  }
  return m;
}

/** The original bank, built fresh (getMap("meridian") is the shared copy). */
export function buildMap(): GameMap {
  return buildFrom(MERIDIAN);
}

/** Turn one authored building into tile grids and lookup tables. */
export function buildFrom(src: MapSource): GameMap {
  const floors: [FloorGrid, FloorGrid] = [makeFloor(), makeFloor()];

  // building shell is wall; everything else void until carved
  for (const fl of floors) {
    eachRect(src.shell, (x, y) => (fl.tile[idx(x, y)] = T_WALL));
  }

  const lights: MapLight[] = [];
  const outdoorTiles: [number[], number[]] = [[], []];
  for (const od of src.outdoors) {
    const fl = floors[od.floor];
    const light: MapLight = {
      index: lights.length,
      id: od.id,
      name: od.name,
      floor: od.floor,
      room: -1,
      zone: null,
      tiles: [],
      fixedLevel: od.light,
      cx: (od.rect[0] + od.rect[2] + 1) / 2,
      cy: (od.rect[1] + od.rect[3] + 1) / 2,
    };
    lights.push(light);
    eachRect(od.rect, (x, y) => {
      const i = idx(x, y);
      fl.tile[i] = T_OUTDOOR;
      fl.light[i] = light.index;
      light.tiles.push(i);
      outdoorTiles[od.floor].push(i);
    });
  }

  const rooms: MapRoom[] = src.rooms.map((def, index) => {
    const fl = floors[def.floor];
    const tiles: number[] = [];
    eachRect(def.rect, (x, y) => {
      const i = idx(x, y);
      fl.tile[i] = T_FLOOR;
      fl.room[i] = index;
      tiles.push(i);
    });
    const groups = def.lights ?? [{ id: def.id, name: def.name, rect: def.rect }];
    for (const g of groups) {
      const light: MapLight = {
        index: lights.length,
        id: g.id,
        name: g.name,
        floor: def.floor,
        room: index,
        zone: def.zone,
        tiles: [],
        fixedLevel: null,
        cx: (g.rect[0] + g.rect[2] + 1) / 2,
        cy: (g.rect[1] + g.rect[3] + 1) / 2,
      };
      lights.push(light);
      eachRect(g.rect, (x, y) => {
        const i = idx(x, y);
        fl.light[i] = light.index;
        light.tiles.push(i);
      });
    }
    return {
      index,
      def,
      id: def.id,
      name: def.name,
      floor: def.floor,
      tiles,
      cx: (def.rect[0] + def.rect[2] + 1) / 2,
      cy: (def.rect[1] + def.rect[3] + 1) / 2,
      doors: [],
    };
  });

  // low glass counters between public rooms and the staff behind them
  for (const [x, y] of src.counters ?? []) floors[0].tile[idx(x, y)] = T_COUNTER;

  const doors: MapDoor[] = src.doors.map((def, index) => {
    const fl = floors[def.floor];
    const tiles = def.tiles.map(([x, y]) => idx(x, y));
    for (const i of tiles) {
      fl.tile[i] = T_DOOR;
      fl.door[i] = index;
      fl.room[i] = -1;
    }
    const [x0, y0] = def.tiles[0];
    // a door in a horizontal wall has walkable tiles above and below it
    const up = fl.tile[idx(x0, y0 - 1)];
    const horizontal = up === T_FLOOR || up === T_OUTDOOR || up === T_DOOR;
    const a = horizontal ? idx(x0, y0 - 1) : idx(x0 - 1, y0);
    const b = horizontal ? idx(x0, y0 + 1) : idx(x0 + 1, y0);
    const sides: [number, number] = [fl.room[a], fl.room[b]];
    const cx = def.tiles.reduce((s, t) => s + t[0] + 0.5, 0) / def.tiles.length;
    const cy = def.tiles.reduce((s, t) => s + t[1] + 0.5, 0) / def.tiles.length;
    for (const r of sides) if (r >= 0) rooms[r].doors.push(index);
    return { index, def, id: def.id, floor: def.floor, tiles, sides, cx, cy, horizontal, desk: def.desk ?? def.id.startsWith("d_sec") };
  });

  // door tiles take the brighter neighbouring light group at runtime; give them
  // the first neighbouring group for static lookups
  for (const d of doors) {
    const fl = floors[d.floor];
    for (const i of d.tiles) {
      const x = i % GRID_W;
      const y = Math.floor(i / GRID_W);
      const n = d.horizontal ? [idx(x, y - 1), idx(x, y + 1)] : [idx(x - 1, y), idx(x + 1, y)];
      fl.light[i] = fl.light[n[0]] >= 0 ? fl.light[n[0]] : fl.light[n[1]];
    }
  }

  const props: MapProp[] = src.props.map((def, index) => {
    const fl = floors[def.floor];
    const spec = PROP_SPECS[def.type];
    const tiles: number[] = [];
    eachRect([def.x, def.y, def.x + def.w - 1, def.y + def.h - 1], (x, y) => {
      const i = idx(x, y);
      tiles.push(i);
      if (spec.blocksMove || spec.blocksLOS) fl.prop[i] = index;
    });
    return { index, def, spec, floor: def.floor, tiles, room: fl.room[tiles[0]] };
  });

  for (const fl of floors) {
    for (let i = 0; i < fl.tile.length; i++) {
      const t = fl.tile[i];
      const p = fl.prop[i] >= 0 ? props[fl.prop[i]].spec : null;
      fl.solid[i] = t === T_VOID || t === T_WALL || t === T_COUNTER || (p?.blocksMove ?? false) ? 1 : 0;
      fl.opaque[i] = t === T_VOID || t === T_WALL || (p?.blocksLOS ?? false) ? 1 : 0;
    }
  }

  const interacts: MapInteract[] = [];
  let pullN = 0;
  let lootN = 0;
  for (const p of props) {
    const kind = p.spec.interact;
    if (!kind) continue;
    const fl = floors[p.floor];
    const access: number[] = [];
    const tileSet = new Set(p.tiles);
    if (kind === "pull") {
      access.push(...p.tiles);
    } else {
      for (const i of p.tiles) {
        const x = i % GRID_W;
        const y = Math.floor(i / GRID_W);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const j = idx(x + dx, y + dy);
          if (!tileSet.has(j) && fl.tile[j] === T_FLOOR && !fl.solid[j] && !access.includes(j)) access.push(j);
        }
      }
    }
    const id = kind === "pull" ? `pull${++pullN}` : kind === "loot" ? `loot${++lootN}` : kind;
    interacts.push({
      id,
      kind,
      prop: p.index,
      floor: p.floor,
      room: p.room,
      cx: p.def.x + p.def.w / 2,
      cy: p.def.y + p.def.h / 2,
      access,
    });
  }

  const cameras: MapCamera[] = src.cameras.map((def, index) => {
    const i = idx(def.x, def.y);
    const room = floors[def.floor].room[i];
    const outdoorZone: PowerZoneId = def.floor === 0 ? (def.x > 40 ? "L0E" : "L0W") : "B1S";
    return {
      index,
      def,
      id: def.id,
      floor: def.floor,
      x: def.x + 0.5,
      y: def.y + 0.5,
      room,
      zone: room >= 0 ? rooms[room].def.zone : outdoorZone,
    };
  });

  const vaultDoor = doors.find((d) => d.id === src.vault.door);
  const nvr = interacts.find((it) => it.kind === "nvr");
  const liftZones = [
    ...new Set(
      src.portals
        .filter((p) => p.kind === "elevator")
        .flatMap((p) => [0, 1].map((f) => floors[f].room[idx(p.x, p.y)]))
        .filter((r) => r >= 0)
        .map((r) => rooms[r].def.zone),
    ),
  ];
  const nameOf = <K extends string>(all: { id: K; name: string }[], over?: Partial<Record<K, string>>) =>
    Object.fromEntries(all.map((z) => [z.id, over?.[z.id] ?? z.name])) as Record<K, string>;

  return {
    W: GRID_W,
    H: GRID_H,
    floors,
    rooms,
    roomById: new Map(rooms.map((r) => [r.id, r])),
    lights,
    lightById: new Map(lights.map((l) => [l.id, l])),
    doors,
    doorById: new Map(doors.map((d) => [d.id, d])),
    props,
    interacts,
    interactById: new Map(interacts.map((it) => [it.id, it])),
    cameras,
    cameraById: new Map(cameras.map((c) => [c.id, c])),
    portals: src.portals,
    vents: src.vents,
    sensors: src.sensors,
    entries: src.entries,
    docks: src.docks,
    outdoorTiles,
    id: src.id,
    shell: src.shell,
    choke: src.choke,
    rotation: src.rotation,
    showcase: src.showcase,
    deskFeeds: src.deskFeeds,
    dark: src.dark,
    staff: src.staff,
    police: src.police,
    vault: { ...src.vault, zone: vaultDoor ? vaultDoor.def.zone : "B1C" },
    liftZones,
    nvrZone: nvr ? rooms[nvr.room].def.zone : "B1S",
    zoneName: { power: nameOf(POWER_ZONES, src.zoneNames?.power), alarm: nameOf(ALARM_ZONES, src.zoneNames?.alarm) },
  };
}

/** Every building the game can be played in, as authored. */
export const MAP_SOURCES: MapSource[] = [MERIDIAN, ASHCOMBE, NORTHGATE];

export function mapSource(id: string | undefined): MapSource {
  return MAP_SOURCES.find((m) => m.id === id) ?? MERIDIAN;
}

for (const src of MAP_SOURCES) registerMap(src.id, () => buildFrom(src));

export function roomAt(map: GameMap, f: FloorId, x: number, y: number): MapRoom | null {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  if (xi < 0 || yi < 0 || xi >= GRID_W || yi >= GRID_H) return null;
  const r = map.floors[f].room[idx(xi, yi)];
  return r >= 0 ? map.rooms[r] : null;
}

export function isOutdoor(map: GameMap, f: FloorId, x: number, y: number): boolean {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  if (xi < 0 || yi < 0 || xi >= GRID_W || yi >= GRID_H) return false;
  return map.floors[f].tile[idx(xi, yi)] === T_OUTDOOR;
}

/** Human-readable place name for a position. */
export function placeName(map: GameMap, f: FloorId, x: number, y: number): string {
  const r = roomAt(map, f, x, y);
  if (r) return r.name;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fl = map.floors[f];
  const i = idx(Math.max(0, Math.min(GRID_W - 1, xi)), Math.max(0, Math.min(GRID_H - 1, yi)));
  if (fl.door[i] >= 0) return map.doors[fl.door[i]].def.name;
  if (fl.tile[i] === T_OUTDOOR) {
    const l = fl.light[i];
    return l >= 0 ? map.lights[l].name : "Outside";
  }
  return f === 0 ? "Ground floor" : "Basement";
}
