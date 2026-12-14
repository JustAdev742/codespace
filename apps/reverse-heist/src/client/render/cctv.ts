// CCTV feed renderer.
//
// Each feed is a real perspective view of the simulated building from that
// camera's position, height, pan and field of view: the same walls, doors,
// props, light levels and people the simulation uses. Nothing is staged for
// the camera. Geometry is built once per camera, then every frame it is
// projected, near-clipped and painted back to front on a small canvas, and
// the picture is finished with the camera's own artefacts (night vision gain,
// thermal palette, interference, compression noise, scanlines, OSD).
//
// Light comes from the simulation too: every lighting group has ceiling
// fixtures that glow and throw a pool on the floor only while the group is
// powered and on, and flicker in a brownout. Screens, server LEDs and exit
// signs are emissive, so a blacked-out room still shows a few points of light
// and the silhouettes that pass in front of them.

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, T_WALL, type GameMap, type MapProp, type MapRoom } from "../../sim/map/build";
import { GRID_W, type RoomDef } from "../../sim/map/defs";
import type { CameraMode, FloorId } from "../../sim/types";
import type { DoorView } from "../../sim/views";
import { buildFigure, type Figure, type FigurePart } from "./figures";
import { centroid, hash, type Deco, type Face, type Model, type RGB, type V3 } from "./mesh";
import { buildDoor, doorFixtures, shownOpen, type WallSide } from "./doors";
import { buildPropModel, counterModel, type PropOut } from "./props";

export interface FeedActor {
  id: string;
  kind: "person" | "robot" | "police";
  look: string;
  f: FloorId;
  x: number;
  y: number;
  facing: number;
  moving: boolean;
  running: boolean;
  flashlight: boolean;
  tagged: boolean;
  label: string;
  busy: string | null;
  /** bags carried (drawn on the person) */
  loot?: number;
  /** keeping low: sneaking or hiding */
  crouch?: boolean;
}

export interface FeedInput {
  /** camera id, or a robot id for a robot's onboard camera */
  id: string;
  cam: { f: FloorId; x: number; y: number; yaw: number; fov: number; range: number; height: number; pitch: number };
  mode: CameraMode;
  status: "ok" | "interference" | "obscured" | "rebooting" | "offline";
  lights: ArrayLike<number>;
  doors: DoorView[];
  actors: FeedActor[];
  title: string;
  clock: string;
  motion: boolean;
  /** 0..1 picture quality (bandwidth, weak signal) */
  quality: number;
  /** larger OSD for the main monitor */
  large: boolean;
  time: number;
  crt: boolean;
  /** temporarily highlighted actor (hover) */
  hover: string | null;
  /** performance picture: no soft shadows, wall-base shading, reflections, weather or fine detail */
  lite?: boolean;
  /** it is raining outside: outdoor cameras show it */
  rain?: boolean;
  /** digital zoom shown in the corner of the picture (the rig is already narrowed by the caller) */
  zoom?: number;
}

export interface HitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Fixture {
  x: number;
  y: number;
  light: number;
  outdoor: boolean;
  /** ceiling panel (indoors) */
  panel: V3[] | null;
  phase: number;
}

export interface Scene {
  floor: Face[];
  ceil: Face[];
  fixtures: Fixture[];
  /** floor joints: x1,y1,x2,y2 per segment, at floor level */
  seams: number[];
  /** painted lines (parking bays, stair nosings) */
  paint: number[];
  items: Face[];
  /** furniture, machines and vehicles, each sorted as one object */
  models: Model[];
  /** soft shadows under props: x0, y0, x1, y1, darkness, light group, then how far the light throws them (dx, dy) */
  shadows: number[];
  /** where a wall meets the floor: x0, y0, x1, y1 along the wall, then the way into the room (nx, ny) */
  ao: number[];
}

export const WALL_H = 3.0;
export const FACADE_H = 6.5;
export const NEAR = 0.18;

export const MATERIAL: Record<string, RGB> = {
  marble: [186, 178, 162],
  carpet: [78, 84, 102],
  vinyl: [118, 122, 116],
  raised: [128, 132, 136],
  concrete: [108, 108, 104],
  steel: [124, 128, 130],
  asphalt: [74, 76, 80],
  street: [62, 63, 67],
  plaster: [150, 146, 136],
  service: [112, 113, 108],
  facade: [78, 80, 86],
  counter: [96, 74, 58],
  ceiling: [92, 94, 96],
};

const ROOM_FLOOR: Record<string, string> = {
  hall: "marble",
  vestibule: "marble",
  reception: "marble",
  teller: "marble",
  lift_lobby: "marble",
  loans: "carpet",
  accounts: "carpet",
  manager: "carpet",
  records: "carpet",
  security: "vinyl",
  staff: "vinyl",
  corridor: "vinyl",
  server: "raised",
  vault_entry: "steel",
  vault: "steel",
  parking: "asphalt",
};

/** wall finish per room; anything unlisted is painted blockwork */
const ROOM_WALL: Record<string, RGB> = {
  hall: [170, 160, 140],
  vestibule: [170, 160, 140],
  reception: [166, 158, 140],
  teller: [160, 152, 136],
  lift_lobby: [150, 146, 138],
  loans: [152, 148, 134],
  accounts: [152, 148, 134],
  manager: [140, 128, 112],
  records: [148, 146, 136],
  corridor: [142, 142, 134],
  staff: [136, 138, 132],
  security: [122, 128, 130],
  server: [98, 106, 118],
  vault_entry: [120, 126, 130],
  vault: [116, 122, 126],
};
/** rooms finished with a dado rail and a suspended tile ceiling */
const FINISHED = new Set(["hall", "vestibule", "reception", "teller", "lift_lobby", "loans", "accounts", "manager", "records", "corridor", "staff", "security"]);
/** rooms whose floor shows joints */
const JOINTED = new Set(["marble", "vinyl", "raised", "steel", "concrete"]);

const NEIGHBOURS: [number, number][] = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, 1], [1, -1], [-1, 1]];

/** A room's floor material: by its id where the renderer knows it, else the map's style hint for it, else bare concrete. */
export function roomFloorMaterial(roomId: string | null, outdoor: boolean, style?: RoomDef["style"]): string {
  if (outdoor) return "street";
  if (!roomId) return "concrete";
  const known = ROOM_FLOOR[roomId];
  if (known) return known;
  return style?.floor && style.floor in MATERIAL ? style.floor : "concrete";
}

/** A room's wall colour: by its id where the renderer knows it, else the map's style hint, else painted blockwork. */
function roomWall(room: MapRoom | null): RGB {
  if (!room) return MATERIAL.service;
  return ROOM_WALL[room.id] ?? room.def.style?.wall ?? MATERIAL.service;
}

/** Static camera parameters derived from the map definition. */
export function cameraRig(map: GameMap, id: string, yaw: number): FeedInput["cam"] | null {
  const c = map.cameraById.get(id);
  if (!c) return null;
  const height = c.def.outdoor ? 4.2 : 2.65;
  const pitch = Math.atan2(height, Math.max(4, c.def.range * 0.42));
  return { f: c.floor, x: c.x, y: c.y, yaw, fov: (c.def.fov * Math.PI) / 180, range: c.def.range, height, pitch };
}

export function robotRig(r: { f: FloorId; x: number; y: number; facing: number }): FeedInput["cam"] {
  return { f: r.f, x: r.x, y: r.y, yaw: r.facing, fov: (70 * Math.PI) / 180, range: 7, height: 0.5, pitch: 0.05 };
}

// ------------------------------------------------------------------ geometry
// Everything baked from a map is cached per building: several can be drawn in one page
// (the title screen's random building, then the night being played).
const fixtureCache = new WeakMap<GameMap, Fixture[][]>();

/** Ceiling fixtures for every lighting group, spread evenly over its tiles. */
function fixturesOn(map: GameMap, f: FloorId): Fixture[] {
  let perFloor = fixtureCache.get(map);
  if (!perFloor) fixtureCache.set(map, (perFloor = []));
  if (perFloor[f]) return perFloor[f];
  const fl = map.floors[f];
  const out: Fixture[] = [];
  for (const L of map.lights) {
    if (L.floor !== f || !L.tiles.length) continue;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const t of L.tiles) {
      const x = t % GRID_W;
      const y = Math.floor(t / GRID_W);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const mine = (x: number, y: number) => {
      const i = idx(Math.floor(x), Math.floor(y));
      return fl.light[i] === L.index;
    };
    if (L.fixedLevel !== null) {
      // street lighting: lamp posts along the far edge from the building
      const alongX = w >= h;
      const n = Math.max(1, Math.round((alongX ? w : h) / 8));
      for (let i = 0; i < n; i++) {
        const x = alongX ? x0 + ((i + 0.5) * w) / n : x1 + 0.6;
        const y = alongX ? y1 + 0.6 : y0 + ((i + 0.5) * h) / n;
        const px = Math.min(x, x1 + 0.6);
        const py = Math.min(y, y1 + 0.6);
        if (!mine(Math.min(px, x1 + 0.4), Math.min(py, y1 + 0.4))) continue;
        out.push({ x: px, y: py, light: L.index, outdoor: true, panel: null, phase: hash(px, py) });
      }
      continue;
    }
    const kx = Math.max(1, Math.round(w / 3.2));
    const ky = Math.max(1, Math.round(h / 3.2));
    for (let i = 0; i < kx; i++)
      for (let j = 0; j < ky; j++) {
        const x = x0 + ((i + 0.5) * w) / kx;
        const y = y0 + ((j + 0.5) * h) / ky;
        if (!mine(x, y)) continue;
        const z = WALL_H - 0.02;
        const long = w >= h;
        const hx = long ? 0.6 : 0.25;
        const hy = long ? 0.25 : 0.6;
        out.push({
          x,
          y,
          light: L.index,
          outdoor: false,
          panel: [
            [x - hx, y - hy, z],
            [x + hx, y - hy, z],
            [x + hx, y + hy, z],
            [x - hx, y + hy, z],
          ],
          phase: hash(x, y),
        });
      }
  }
  perFloor[f] = out;
  return out;
}

const isOpen = (t: number) => t === T_FLOOR || t === T_DOOR || t === T_OUTDOOR || t === T_COUNTER;

/** A tile's lighting group; door openings and counters belong to none and take a neighbour's. */
export function tileLight(map: GameMap, f: FloorId, i: number): number {
  const fl = map.floors[f];
  const l = fl.light[i];
  if (l >= 0) return l;
  const x = i % GRID_W;
  const y = Math.floor(i / GRID_W);
  for (const [dx, dy] of NEIGHBOURS) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
    const nl = fl.light[idx(nx, ny)];
    if (nl >= 0) return nl;
  }
  return -1;
}

const illumCache = new WeakMap<GameMap, Float32Array[]>();

/**
 * How much of its group's light each tile really gets, about 0.7 to 1.15:
 * brightest under a fixture, falling off between them, and duller still in
 * corners where two walls close in. Baked once per floor from the fixture
 * layout; the group's level (on, off, brownout) multiplies it every frame.
 */
export function illumOn(map: GameMap, f: FloorId): Float32Array {
  let perFloor = illumCache.get(map);
  if (!perFloor) illumCache.set(map, (perFloor = []));
  if (perFloor[f]) return perFloor[f];
  const fl = map.floors[f];
  const byLight = new Map<number, Fixture[]>();
  for (const fx of fixturesOn(map, f)) {
    const list = byLight.get(fx.light);
    if (list) list.push(fx);
    else byLight.set(fx.light, [fx]);
  }
  const raw = new Float32Array(map.W * map.H);
  const peak = new Map<number, number>();
  const lightAt = new Int16Array(map.W * map.H).fill(-1);
  for (let y = 0; y < map.H; y++)
    for (let x = 0; x < map.W; x++) {
      const i = idx(x, y);
      if (!isOpen(fl.tile[i])) continue;
      const l = tileLight(map, f, i);
      lightAt[i] = l;
      const list = byLight.get(l);
      if (!list) continue;
      let e = 0;
      for (const fx of list) {
        const r0 = fx.outdoor ? 3.6 : 1.5;
        e += 1 / (1 + ((x + 0.5 - fx.x) ** 2 + (y + 0.5 - fx.y) ** 2) / (r0 * r0));
      }
      raw[i] = e;
      if (e > (peak.get(l) ?? 0)) peak.set(l, e);
    }
  const out = new Float32Array(map.W * map.H).fill(1);
  const wall = (x: number, y: number) => x < 0 || y < 0 || x >= map.W || y >= map.H || !isOpen(fl.tile[idx(x, y)]);
  for (let y = 0; y < map.H; y++)
    for (let x = 0; x < map.W; x++) {
      const i = idx(x, y);
      if (!isOpen(fl.tile[i])) continue;
      const top = peak.get(lightAt[i]);
      let k = top ? 0.5 + 0.62 * (raw[i] / top) ** 0.9 : 0.8;
      // corners gather less light than open floor
      const closed = (wall(x - 1, y) ? 1 : 0) + (wall(x + 1, y) ? 1 : 0) + (wall(x, y - 1) ? 1 : 0) + (wall(x, y + 1) ? 1 : 0);
      if (closed >= 2 && fl.tile[i] !== T_DOOR) k *= 0.93;
      out[i] = k;
    }
  perFloor[f] = out;
  return out;
}

/** The field between tile centres, so a person walking through a pool of light brightens smoothly. */
function illumAt(map: GameMap, f: FloorId, x: number, y: number): number {
  const g = illumOn(map, f);
  const fl = map.floors[f];
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const here = g[idx(Math.min(map.W - 1, Math.max(0, Math.floor(x))), Math.min(map.H - 1, Math.max(0, Math.floor(y))))];
  let sum = 0;
  let wsum = 0;
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 2; i++) {
      const tx = x0 + i;
      const ty = y0 + j;
      if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H || !isOpen(fl.tile[idx(tx, ty)])) continue;
      const w = (i ? fx - x0 : 1 - (fx - x0)) * (j ? fy - y0 : 1 - (fy - y0));
      sum += g[idx(tx, ty)] * w;
      wsum += w;
    }
  return wsum > 0.01 ? sum / wsum : here;
}

const NEUTRAL: RGB = [1, 1, 1];
const WARM_ROOMS = new Set(["hall", "vestibule", "reception", "teller", "lift_lobby", "loans", "accounts", "manager", "records"]);
const COOL_ROOMS = new Set(["server", "vault", "vault_entry", "security"]);
const tintCache = new WeakMap<GameMap, RGB[]>();

/** The colour of each lighting group's lamps: warm in the public rooms, cold white in the secure ones, sodium on the street. */
export function lightTints(map: GameMap): RGB[] {
  const hit = tintCache.get(map);
  if (hit) return hit;
  const out: RGB[] = map.lights.map((L) => {
    if (L.fixedLevel !== null) return [1.14, 0.94, 0.7] as RGB;
    const fl = map.floors[L.floor];
    let warm = 0;
    let cool = 0;
    for (const t of L.tiles) {
      const r = fl.room[t] >= 0 ? map.rooms[fl.room[t]].id : "";
      if (WARM_ROOMS.has(r)) warm++;
      else if (COOL_ROOMS.has(r)) cool++;
    }
    if (warm > L.tiles.length / 2) return [1.06, 1.0, 0.9] as RGB;
    if (cool > L.tiles.length / 2) return [0.92, 0.99, 1.08] as RGB;
    return [0.98, 1.0, 0.96] as RGB;
  });
  tintCache.set(map, out);
  return out;
}

function buildScene(map: GameMap, f: FloorId, cx: number, cy: number, range: number, raw = false): Scene {
  const fl = map.floors[f];
  const R = range + 3;
  const x0 = Math.max(0, Math.floor(cx - R));
  const x1 = Math.min(map.W - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R));
  const y1 = Math.min(map.H - 1, Math.ceil(cy + R));
  const floor: Face[] = [];
  const ceil: Face[] = [];
  const items: Face[] = [];
  const seams: number[] = [];
  const paint: number[] = [];
  const out: PropOut = { models: [], shadows: [], paint };
  const open = isOpen;
  const illum = illumOn(map, f);
  const inRange = (x: number, y: number) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= R * R;
  const roomAt = (i: number) => (fl.room[i] >= 0 ? map.rooms[fl.room[i]] : null);
  const lightOf = (i: number) => tileLight(map, f, i);
  /** light a whole object by where it stands */
  const dress = (models: Model[], from: number) => {
    for (let k = from; k < models.length; k++) {
      const m = models[k];
      const g = raw ? 1 : illum[idx(Math.min(map.W - 1, Math.max(0, Math.floor(m.x))), Math.min(map.H - 1, Math.max(0, Math.floor(m.y))))];
      for (const face of m.faces) {
        face.shade *= g;
        if (face.decals) for (const dc of face.decals) dc.shade *= g;
      }
    }
  };

  // floor and ceiling runs: consecutive tiles in a row with the same material, light and brightness
  for (let y = y0; y <= y1; y++) {
    let runStart = -1;
    let key = "";
    let rgb: RGB = MATERIAL.concrete;
    let light = -1;
    let jointed = false;
    let indoor = false;
    let glow = 1;
    let matName = "concrete";
    const flush = (endX: number) => {
      if (runStart < 0) return;
      const shade = (y % 2 === 0 ? 1 : 0.965) * glow;
      floor.push({
        pts: [
          [runStart, y, 0],
          [endX, y, 0],
          [endX, y + 1, 0],
          [runStart, y + 1, 0],
        ],
        rgb,
        light,
        shade,
        mat: matName,
      });
      if (indoor)
        ceil.push({
          pts: [
            [runStart, y, WALL_H],
            [endX, y, WALL_H],
            [endX, y + 1, WALL_H],
            [runStart, y + 1, WALL_H],
          ],
          rgb: MATERIAL.ceiling,
          mat: "ceiling",
          light,
          // the ceiling is lit by what bounces off the floor: it follows the pools, more gently
          shade: raw ? 0.62 : 0.62 * (0.55 + 0.45 * glow),
        });
      if (jointed) {
        seams.push(runStart, y, endX, y);
        for (let x = runStart + 1; x < endX; x++) seams.push(x, y, x, y + 1);
      }
      runStart = -1;
    };
    for (let x = x0; x <= x1 + 1; x++) {
      const i = idx(x, y);
      const t = x <= x1 ? fl.tile[i] : 0;
      if (x > x1 || !open(t) || !inRange(x, y)) {
        flush(x);
        key = "";
        continue;
      }
      const here = roomAt(i);
      const mat = roomFloorMaterial(here?.id ?? null, t === T_OUTDOOR, here?.def.style);
      const l = lightOf(i);
      // brightness in steps of 3 %: finer than the eye separates under sensor noise
      const q = raw ? 33 : Math.round(illum[i] / 0.03);
      const k = `${mat}:${l}:${t === T_OUTDOOR}:${q}`;
      if (k !== key) {
        flush(x);
        runStart = x;
        key = k;
        rgb = MATERIAL[mat];
        light = l;
        glow = raw ? 1 : q * 0.03;
        matName = mat;
        jointed = JOINTED.has(mat);
        indoor = t !== T_OUTDOOR;
      }
    }
  }

  // card readers and call buttons ride on the wall beside each door
  const fixtures = new Map<string, Face[]>();
  const nearDoors = map.doors.filter((d) => d.floor === f && (d.cx - cx) ** 2 + (d.cy - cy) ** 2 <= (R + 1) ** 2);
  for (const d of nearDoors) doorFixtures(map, d, lightOf, fixtures);

  // walls: a face on every edge between a solid tile and an open one (door
  // openings line their own reveals)
  const dirs: [number, number, number][] = [
    [0, -1, 0.86],
    [0, 1, 1.0],
    [-1, 0, 0.78],
    [1, 0, 0.92],
  ];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = idx(x, y);
      const t = fl.tile[i];
      if (!open(t) || t === T_DOOR || !inRange(x, y)) continue;
      for (const [dx, dy, shade] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
        const nt = fl.tile[idx(nx, ny)];
        if (nt !== T_WALL && nt !== 0) continue;
        const outdoorSide = t === T_OUTDOOR;
        const h = outdoorSide ? FACADE_H : WALL_H;
        const room = roomAt(i);
        const rgb = outdoorSide ? MATERIAL.facade : roomWall(room);
        let a: [number, number];
        let b: [number, number];
        if (dx === 0) {
          const ey = dy < 0 ? y : y + 1;
          a = [x, ey];
          b = [x + 1, ey];
        } else {
          const ex = dx < 0 ? x : x + 1;
          a = [ex, y];
          b = [ex, y + 1];
        }
        // keep a/b in the order that makes pts[0..1] the bottom edge left to right as seen from the room
        const pts: V3[] = [
          [a[0], a[1], 0],
          [b[0], b[1], 0],
          [b[0], b[1], h],
          [a[0], a[1], h],
        ];
        let deco: Deco | undefined;
        if (outdoorSide) {
          // facade: a row of dark windows above the ground floor
          deco = hash(x, y) > 0.35 ? { h: [0.42, 0.47, 0.68, 0.73], col: "rgba(0,0,0,0.35)" } : { h: [0.45], col: "rgba(0,0,0,0.3)" };
        } else if (room && FINISHED.has(room.id))
          // a dado below the rail, and the ceiling's shadow at the top of the wall
          deco = { h: [0.33, 0.95], col: "rgba(0,0,0,0.16)", fills: [[0, 0.33, "rgba(0,0,0,0.09)"], [0.8, 1, "rgba(0,0,0,0.13)"]] };
        else if (room && (room.id === "parking" || room.id === "generator")) deco = { h: [0.18], col: "rgba(255,200,60,0.35)", fills: [[0.78, 1, "rgba(0,0,0,0.16)"]] };
        else deco = { fills: [[0.8, 1, "rgba(0,0,0,0.14)"]] };
        const li = lightOf(i);
        // walls stand a little further from the lamps than the floor under them
        const wshade = raw ? shade : shade * (outdoorSide ? 0.75 + 0.3 * illum[i] : 0.16 + 0.84 * illum[i]);
        const face: Face = { pts, rgb, light: li, shade: wshade, n: [-dx, -dy], deco, mat: outdoorSide ? "facade" : room && FINISHED.has(room.id) ? "plaster" : "block" };
        const fx = fixtures.get(`${i}:${dx},${dy}`);
        if (fx) face.decals = fx;
        items.push(face);
        // a skirting line reads as depth on dark footage
        items.push({
          pts: [
            [a[0], a[1], 0],
            [b[0], b[1], 0],
            [b[0], b[1], 0.12],
            [a[0], a[1], 0.12],
          ],
          rgb: [rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.55],
          light: li,
          shade: wshade,
          n: [-dx, -dy],
        });
      }
    }

  // where walls meet the floor, merged into runs along each wall line
  const ao: number[] = [];
  const solid = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= map.W || y >= map.H) return true;
    const t = fl.tile[idx(x, y)];
    return t === T_WALL || t === 0;
  };
  const stands = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && open(fl.tile[idx(x, y)]) && fl.tile[idx(x, y)] !== T_DOOR && inRange(x, y);
  for (let y = y0; y <= y1; y++)
    for (const dy of [-1, 1]) {
      let start = -1;
      for (let x = x0; x <= x1 + 1; x++) {
        const edge = x <= x1 && stands(x, y) && solid(x, y + dy);
        if (edge && start < 0) start = x;
        if (!edge && start >= 0) {
          const ey = dy < 0 ? y : y + 1;
          ao.push(start, ey, x, ey, 0, -dy);
          start = -1;
        }
      }
    }
  for (let x = x0; x <= x1; x++)
    for (const dx of [-1, 1]) {
      let start = -1;
      for (let y = y0; y <= y1 + 1; y++) {
        const edge = y <= y1 && stands(x, y) && solid(x + dx, y);
        if (edge && start < 0) start = y;
        if (!edge && start >= 0) {
          const ex = dx < 0 ? x : x + 1;
          ao.push(ex, start, ex, y, -dx, 0);
          start = -1;
        }
      }
    }

  // counters
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = idx(x, y);
      if (fl.tile[i] !== T_COUNTER || !inRange(x, y)) continue;
      const counter = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < map.W && cy < map.H && fl.tile[idx(cx, cy)] === T_COUNTER;
      // the glass screen runs along the counter
      const alongY = counter(x, y - 1) || counter(x, y + 1);
      const prev = alongY ? counter(x, y - 1) : counter(x - 1, y);
      const next = alongY ? counter(x, y + 1) : counter(x + 1, y);
      const from = out.models.length;
      counterModel(x, y, alongY, prev, next, lightOf(i), out);
      dress(out.models, from);
    }

  // props
  for (const p of map.props) {
    if (p.floor !== f) continue;
    const d = p.def;
    if ((d.x + d.w / 2 - cx) ** 2 + (d.y + d.h / 2 - cy) ** 2 > (R + 2) ** 2) continue;
    const li = lightOf(idx(Math.min(map.W - 1, Math.floor(d.x + d.w / 2)), Math.min(map.H - 1, Math.floor(d.y + d.h / 2))));
    if (d.type === "stairs" || d.type === "pull") fixtureProp(map, f, p, li, items, paint);
    else {
      const from = out.models.length;
      buildPropModel(map, f, p, li, out);
      dress(out.models, from);
    }
  }

  // vent grilles in the ceiling
  for (const v of map.vents)
    for (const end of [v.a, v.b]) {
      if (end.f !== f || !inRange(end.x, end.y)) continue;
      const t = fl.tile[idx(end.x, end.y)];
      if (t === T_OUTDOOR) continue;
      const z = WALL_H - 0.015;
      items.push({
        pts: [
          [end.x + 0.2, end.y + 0.2, z],
          [end.x + 0.8, end.y + 0.2, z],
          [end.x + 0.8, end.y + 0.8, z],
          [end.x + 0.2, end.y + 0.8, z],
        ],
        rgb: [40, 42, 44],
        light: lightOf(idx(end.x, end.y)),
        shade: 1,
        deco: { v: 5, col: "rgba(120,124,128,0.5)" },
      });
    }

  // doors: each opening shut and open, and what stands out of it when open
  const wallSide = (i: number, n: [number, number]): WallSide => {
    const outdoorSide = fl.tile[i] === T_OUTDOOR;
    const room = roomAt(i);
    return {
      rgb: outdoorSide ? MATERIAL.facade : roomWall(room),
      h: outdoorSide ? FACADE_H : WALL_H,
      // the walls' fixed shading by the way they face
      shade: n[1] > 0 ? 0.86 : n[1] < 0 ? 1.0 : n[0] > 0 ? 0.78 : 0.92,
      light: lightOf(i),
    };
  };
  const doorsFrom = out.models.length;
  for (const d of nearDoors) buildDoor(map, d, wallSide, lightOf(d.tiles[0]), out.models);
  dress(out.models, doorsFrom);
  const near = fixturesOn(map, f).filter((fx) => inRange(Math.floor(fx.x), Math.floor(fx.y)));
  // each prop's shadow leans away from the nearest lamp of its own group
  const shadows: number[] = [];
  for (let i = 0; i < out.shadows.length; i += 6) {
    const mx = (out.shadows[i] + out.shadows[i + 2]) / 2;
    const my = (out.shadows[i + 1] + out.shadows[i + 3]) / 2;
    const [tx, ty] = throwFrom(near, out.shadows[i + 5], mx, my, 0.3);
    shadows.push(out.shadows[i], out.shadows[i + 1], out.shadows[i + 2], out.shadows[i + 3], out.shadows[i + 4], out.shadows[i + 5], tx, ty);
  }
  return {
    floor,
    ceil,
    fixtures: near,
    seams,
    paint,
    items,
    models: out.models,
    shadows,
    ao,
  };
}

/** Which way, and how far, the nearest lamp of a group throws a shadow from a point on the floor. */
function throwFrom(fixtures: Fixture[], light: number, x: number, y: number, reach: number): [number, number] {
  let best: Fixture | null = null;
  let bd = Infinity;
  for (const fx of fixtures) {
    if (fx.light !== light) continue;
    const d = (fx.x - x) ** 2 + (fx.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = fx;
    }
  }
  if (!best || bd < 1e-4) return [0, 0];
  const d = Math.sqrt(bd);
  // straight under a lamp nothing is thrown; a few metres off, the full reach
  const k = (reach * Math.min(1, d / (best.outdoor ? 6 : 2.5))) / d;
  return [(x - best.x) * k, (y - best.y) * k];
}

/** Props that are not objects of their own: stair nosings painted on the floor, fire pull stations on a wall. */
function fixtureProp(map: GameMap, f: FloorId, p: MapProp, li: number, items: Face[], paint: number[]) {
  const d = p.def;
  if (d.type === "stairs") {
    // nosings across the flight
    const alongY = d.h >= d.w;
    const len = alongY ? d.h : d.w;
    for (let s = 0.35; s < len; s += 0.35)
      if (alongY) paint.push(d.x + 0.1, d.y + s, d.x + d.w - 0.1, d.y + s);
      else paint.push(d.x + s, d.y + 0.1, d.x + s, d.y + d.h - 0.1);
    return;
  }
  // fire pull station on the nearest wall
  const fl = map.floors[f];
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
    if (fl.tile[idx(d.x + dx, d.y + dy)] !== T_WALL) continue;
    const wx = dx < 0 ? d.x + 0.02 : dx > 0 ? d.x + 0.86 : d.x + 0.4;
    const wy = dy < 0 ? d.y + 0.02 : dy > 0 ? d.y + 0.86 : d.y + 0.4;
    pushBox(items, wx, wy, dx ? 0.12 : 0.2, dy ? 0.12 : 0.2, 1.4, [200, 40, 36], li, 1.15);
    break;
  }
}

function pushBox(items: Face[], x: number, y: number, w: number, h: number, z: number, rgb: RGB, light: number, z0 = 0, deco?: Deco) {
  const x2 = x + w;
  const y2 = y + h;
  items.push({ pts: [[x, y, z0], [x2, y, z0], [x2, y, z], [x, y, z]], rgb, light, shade: 0.86, n: [0, -1], deco });
  items.push({ pts: [[x2, y2, z0], [x, y2, z0], [x, y2, z], [x2, y2, z]], rgb, light, shade: 1, n: [0, 1], deco });
  items.push({ pts: [[x, y2, z0], [x, y, z0], [x, y, z], [x, y2, z]], rgb, light, shade: 0.78, n: [-1, 0], deco });
  items.push({ pts: [[x2, y, z0], [x2, y2, z0], [x2, y2, z], [x2, y, z]], rgb, light, shade: 0.92, n: [1, 0], deco });
  items.push({ pts: [[x, y, z], [x2, y, z], [x2, y2, z], [x, y2, z]], rgb, light, shade: 1.12, top: z });
}

// ------------------------------------------------------------------ renderer
export interface Proj {
  cx: number;
  cy: number;
  cz: number;
  cosY: number;
  sinY: number;
  cosP: number;
  sinP: number;
  F: number;
  W: number;
  H: number;
}

export function toCam(p: Proj, x: number, y: number, z: number): [number, number, number] {
  const dx = x - p.cx;
  const dy = y - p.cy;
  const dz = z - p.cz;
  const fw = dx * p.cosY + dy * p.sinY;
  const rt = -dx * p.sinY + dy * p.cosY;
  return [rt, fw * p.sinP + dz * p.cosP, fw * p.cosP - dz * p.sinP];
}

// scratch space for projection: camera-space vertices of the polygon being drawn
const camX = new Float64Array(40);
const camY = new Float64Array(40);
const camZ = new Float64Array(40);

/** Project a polygon: camera-space near clip, then perspective divide. No allocation: this runs for every face, every frame. */
export function projectPoly(p: Proj, pts: V3[], out: number[]): number {
  const n0 = Math.min(pts.length, 31);
  let anyFront = false;
  for (let i = 0; i < n0; i++) {
    const q = pts[i];
    const dx = q[0] - p.cx;
    const dy = q[1] - p.cy;
    const dz = q[2] - p.cz;
    const fw = dx * p.cosY + dy * p.sinY;
    camX[i] = -dx * p.sinY + dy * p.cosY;
    camY[i] = fw * p.sinP + dz * p.cosP;
    const z = fw * p.cosP - dz * p.sinP;
    camZ[i] = z;
    if (z > NEAR) anyFront = true;
  }
  if (!anyFront) return 0;
  const hw = p.W / 2;
  const hh = p.H / 2;
  let n = 0;
  let depth = 0;
  for (let i = 0; i < n0; i++) {
    const j = i + 1 === n0 ? 0 : i + 1;
    const za = camZ[i];
    const zb = camZ[j];
    const ina = za > NEAR;
    if (ina) {
      out[n * 2] = hw + (camX[i] / za) * p.F;
      out[n * 2 + 1] = hh - (camY[i] / za) * p.F;
      depth += za;
      n++;
    }
    if (ina !== zb > NEAR) {
      const t = (NEAR - za) / (zb - za);
      out[n * 2] = hw + ((camX[i] + (camX[j] - camX[i]) * t) / NEAR) * p.F;
      out[n * 2 + 1] = hh - ((camY[i] + (camY[j] - camY[i]) * t) / NEAR) * p.F;
      depth += NEAR;
      n++;
    }
  }
  out[64] = depth / Math.max(1, n);
  return n;
}

/** Project a floor-level segment with near clipping; false if wholly behind the camera. */
function projectSeg(p: Proj, x1: number, y1: number, x2: number, y2: number, z: number, out: number[]): boolean {
  let a = toCam(p, x1, y1, z);
  let b = toCam(p, x2, y2, z);
  if (a[2] <= NEAR && b[2] <= NEAR) return false;
  if (a[2] <= NEAR) {
    const t = (NEAR - a[2]) / (b[2] - a[2]);
    a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR];
  } else if (b[2] <= NEAR) {
    const t = (NEAR - b[2]) / (a[2] - b[2]);
    b = [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, NEAR];
  }
  out[0] = p.W / 2 + (a[0] / a[2]) * p.F;
  out[1] = p.H / 2 - (a[1] / a[2]) * p.F;
  out[2] = p.W / 2 + (b[0] / b[2]) * p.F;
  out[3] = p.H / 2 - (b[1] / b[2]) * p.F;
  return true;
}

function faceDepth(p: Proj, f: Face): number {
  let s = 0;
  for (const q of f.pts) {
    const dx = q[0] - p.cx;
    const dy = q[1] - p.cy;
    s += Math.sqrt(dx * dx + dy * dy);
  }
  return s / f.pts.length;
}

const sceneCache = new Map<string, Scene>();

export function sceneFor(map: GameMap, id: string, cam: FeedInput["cam"], raw = false): Scene {
  // robots move, so their scenes are keyed by a coarse position
  const key = `${raw ? "raw/" : ""}${map.id}/` + (map.cameraById.has(id) ? id : `${id}:${cam.f}:${Math.round(cam.x / 3)}:${Math.round(cam.y / 3)}`);
  let s = sceneCache.get(key);
  if (!s) {
    s = buildScene(map, cam.f, cam.x, cam.y, cam.range + (map.cameraById.has(id) ? 0 : 4), raw);
    if (sceneCache.size > 80) sceneCache.clear();
    sceneCache.set(key, s);
  }
  return s;
}

// ------------------------------------------------------------------ noise
let noiseFrames: HTMLCanvasElement[] | null = null;
function noise(): HTMLCanvasElement[] {
  if (noiseFrames) return noiseFrames;
  noiseFrames = [];
  for (let k = 0; k < 6; k++) {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 180;
    const g = c.getContext("2d")!;
    const img = g.createImageData(c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      // fine sensor grain with the odd hot pixel
      const r = Math.random();
      const v = r > 0.998 ? 255 : 128 + (Math.random() + Math.random() - 1) * 110;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    noiseFrames.push(c);
  }
  return noiseFrames;
}

let scanPattern: CanvasPattern | null = null;
function scanlines(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (scanPattern) return scanPattern;
  const c = document.createElement("canvas");
  c.width = 2;
  c.height = 3;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(0,0,0,0.28)";
  g.fillRect(0, 2, 2, 1);
  scanPattern = ctx.createPattern(c, "repeat");
  return scanPattern;
}

// ------------------------------------------------------------------ colour
/** Every surface catches a little stray light: exit signs, screens, the street through the glass. */
const AMBIENT = 0.065;
/** That stray light is cold: the dark of a building at night reads blue against its lamps. */
const AMB_R = AMBIENT * 0.7;
const AMB_G = AMBIENT * 0.92;
const AMB_B = AMBIENT * 1.32;

function shadeColor(rgb: RGB, level: number, shade: number, fog: number, mode: CameraMode, tint: RGB = NEUTRAL): string {
  if (mode === "nv") {
    const lum = (0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255;
    const v = Math.min(1, (0.2 + Math.min(1, level) * 0.9) * lum * shade * fog * 1.8 + 0.03);
    return `rgb(${(v * 110) | 0},${(v * 255) | 0},${(v * 130) | 0})`;
  }
  if (mode === "thermal") {
    const v = (0.16 + 0.06 * shade) * fog;
    return `rgb(${(v * 120) | 0},${(v * 70) | 0},${(v * 210) | 0})`;
  }
  const k = Math.min(1.25, level);
  const s = shade * fog;
  return `rgb(${Math.min(255, rgb[0] * (k * tint[0] + AMB_R) * s) | 0},${Math.min(255, rgb[1] * (k * tint[1] + AMB_G) * s) | 0},${Math.min(255, rgb[2] * (k * tint[2] + AMB_B) * s) | 0})`;
}

function emitColor(rgb: RGB, mode: CameraMode, k: number): string {
  if (mode === "nv") {
    const lum = Math.min(1, ((0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255) * 1.4) * k;
    return `rgb(${(lum * 190) | 0},${(lum * 255) | 0},${(lum * 200) | 0})`;
  }
  if (mode === "thermal") return `rgb(${(70 * k) | 0},${(40 * k) | 0},${(140 * k) | 0})`;
  return `rgb(${(rgb[0] * k) | 0},${(rgb[1] * k) | 0},${(rgb[2] * k) | 0})`;
}

export function lightLevel(map: GameMap, lights: ArrayLike<number>, li: number): number {
  if (li < 0) return 0.03;
  const L = map.lights[li];
  if (L && L.fixedLevel !== null) return L.fixedLevel;
  return lights[li] ?? 0;
}

/** Brownouts make fixtures stutter; full power is steady. */
export function flicker(level: number, phase: number, time: number): number {
  if (level <= 0.02 || level >= 0.75) return level;
  const s = Math.sin(time * (23 + phase * 17) + phase * 40) + Math.sin(time * (7 + phase * 5));
  return s > 1.3 ? level * 0.25 : level;
}

// ------------------------------------------------------------------ main entry
/** lamp colours by lighting group, for the frame being drawn */
let tints: RGB[] = [];
const tintOf = (li: number): RGB => tints[li] ?? NEUTRAL;
const polyBuf = new Array<number>(80).fill(0);
const segBuf = [0, 0, 0, 0];

export function renderFeed(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput): HitBox[] {
  const map = getMap();
  const hits: HitBox[] = [];
  ctx.save();
  ctx.clearRect(0, 0, W, H);

  if (input.status === "offline" || input.status === "rebooting" || input.status === "obscured") {
    drawDead(ctx, W, H, input);
    ctx.restore();
    return hits;
  }

  const c = input.cam;
  const p: Proj = {
    cx: c.x,
    cy: c.y,
    cz: c.height,
    cosY: Math.cos(c.yaw),
    sinY: Math.sin(c.yaw),
    cosP: Math.cos(c.pitch),
    sinP: Math.sin(c.pitch),
    F: W / 2 / Math.tan(c.fov / 2),
    W,
    H,
  };
  const mode = input.mode;
  const scene = sceneFor(map, input.id, c);
  tints = lightTints(map);
  const fogOf = (d: number) => Math.max(0.35, 1 - (d / (c.range + 4)) * 0.6);
  const outdoorCam = !!map.cameraById.get(input.id)?.def.outdoor;
  const lite = !!input.lite;
  const detail = !lite && (input.large || W >= 260);

  // background: night sky over outdoor cameras, the dark above the ceiling grid indoors
  if (outdoorCam && mode === "normal") {
    const horizon = H / 2 - Math.tan(c.pitch) * p.F;
    const g = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizon + H * 0.1));
    g.addColorStop(0, "#05070b");
    g.addColorStop(1, "#1d1a1c");
    ctx.fillStyle = g;
  } else ctx.fillStyle = mode === "nv" ? "#061208" : mode === "thermal" ? "#0b0818" : "#0b0c0d";
  ctx.fillRect(0, 0, W, H);

  // floor
  for (const f of scene.floor) fillFace(ctx, p, map, f, input, fogOf(faceDepth(p, f)));

  // floor joints and painted lines
  if (mode !== "thermal" && detail) {
    strokeSegs(ctx, p, scene.seams, 0, mode === "nv" ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.2)", 1);
    strokeSegs(ctx, p, scene.paint, 0.005, mode === "nv" ? "rgba(200,255,210,0.25)" : "rgba(225,220,200,0.32)", input.large ? 1.5 : 1);
  }

  // pools of light under every fixture that is on, then the shade under the furniture
  if (mode !== "thermal") {
    drawLightPools(ctx, p, map, input, scene);
    if (!lite) drawWallBase(ctx, p, scene.ao, input, detail);
    drawShadows(ctx, p, map, input, scene.shadows, fogOf, detail);
  }

  // ceiling, then the fixtures in it (an outdoor camera mounted higher sees neither)
  if (p.cz < WALL_H) for (const f of scene.ceil) fillFace(ctx, p, map, f, input, fogOf(faceDepth(p, f)));
  drawFixtures(ctx, p, map, input, scene);

  // collect drawables
  type Drawable = { d: number; face?: Face; actor?: FeedActor; model?: Model };
  const list: Drawable[] = [];
  for (const f of scene.items) {
    // back-face culling for one-sided faces
    if (f.n) {
      const q = f.pts[0];
      const mx = (q[0] + f.pts[1][0]) / 2;
      const my = (q[1] + f.pts[1][1]) / 2;
      if ((p.cx - mx) * f.n[0] + (p.cy - my) * f.n[1] <= 0) continue;
    } else if (f.top !== undefined && p.cz <= f.top) continue;
    list.push({ d: faceDepth(p, f), face: f });
  }
  // whole objects, skipping any wholly outside the view
  const tanX = W / 2 / p.F;
  const tanY = H / 2 / p.F;
  for (const m of scene.models) {
    if (m.door !== undefined) {
      // a door draws its shut build or its open one
      const dv = input.doors[m.door];
      if (!dv || (m.when === 1) !== shownOpen(map, m.door, dv)) continue;
    }
    const cc = toCam(p, m.x, m.y, m.zc);
    if (cc[2] + m.r < NEAR) continue;
    if (Math.abs(cc[0]) - m.r > (cc[2] + m.r) * tanX || Math.abs(cc[1]) - m.r > (cc[2] + m.r) * tanY) continue;
    const mx = m.x - c.x;
    const my = m.y - c.y;
    list.push({ d: Math.sqrt(mx * mx + my * my), model: m });
  }
  for (const a of input.actors) {
    if (a.f !== c.f) continue;
    const dd = Math.hypot(a.x - c.x, a.y - c.y);
    list.push({ d: dd - 0.05, actor: a });
  }
  list.sort((a, b) => b.d - a.d);

  for (const it of list) {
    if (it.face) {
      const fog = fogOf(it.d);
      drawFace(ctx, p, map, it.face, input, fog, it.d, detail);
      // fixtures on a wall (card readers) straight after it
      if (it.face.decals) for (const dc of it.face.decals) drawFace(ctx, p, map, dc, input, fog, it.d, detail);
    } else if (it.model) drawModel(ctx, p, map, it.model, input, fogOf(it.d), it.d, detail);
    else if (it.actor) {
      const box = drawActor(ctx, p, map, it.actor, input, fogOf(it.d));
      if (box) hits.push(box);
    }
  }

  // camera artefacts
  post(ctx, W, H, input);
  // tags drawn above the noise so they stay legible
  const taken: Rect[] = [];
  for (const h of hits) {
    const a = input.actors.find((x) => x.id === h.id)!;
    if (a.tagged || input.hover === a.id) drawTag(ctx, h, a, input, taken);
  }
  osd(ctx, W, H, input);
  ctx.restore();
  return hits;
}

function tracePoly(ctx: CanvasRenderingContext2D, n: number) {
  ctx.beginPath();
  ctx.moveTo(polyBuf[0], polyBuf[1]);
  for (let i = 1; i < n; i++) ctx.lineTo(polyBuf[i * 2], polyBuf[i * 2 + 1]);
  ctx.closePath();
}

function fillFace(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, f: Face, input: FeedInput, fog: number) {
  const n = projectPoly(p, f.pts, polyBuf);
  if (n < 3) return;
  ctx.fillStyle = shadeColor(f.rgb, lightLevel(map, input.lights, f.light), f.shade, fog, input.mode, tintOf(f.light));
  tracePoly(ctx, n);
  ctx.fill();
}

function strokeSegs(ctx: CanvasRenderingContext2D, p: Proj, segs: number[], z: number, style: string, width: number) {
  if (!segs.length) return;
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 0; i < segs.length; i += 4) {
    // joints far from the camera turn to mush; skip them
    const mx = (segs[i] + segs[i + 2]) / 2 - p.cx;
    const my = (segs[i + 1] + segs[i + 3]) / 2 - p.cy;
    if (mx * mx + my * my > 196) continue;
    if (!projectSeg(p, segs[i], segs[i + 1], segs[i + 2], segs[i + 3], z, segBuf)) continue;
    ctx.moveTo(segBuf[0], segBuf[1]);
    ctx.lineTo(segBuf[2], segBuf[3]);
  }
  ctx.stroke();
}

const visFaces: { f: Face; g: number; d: number }[] = [];

/**
 * One object: its faces that look at the camera, painted by support level
 * (what rests on a desk after the desk, while the camera looks down on it),
 * then far to near; each face's decals straight after it.
 */
function drawModel(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, m: Model, input: FeedInput, fog: number, depth: number, detail: boolean) {
  const vis = visFaces;
  vis.length = 0;
  for (const f of m.faces) {
    if (f.fine && !detail) continue;
    const c = f.c ?? (f.c = centroid(f.pts));
    const vx = p.cx - c[0];
    const vy = p.cy - c[1];
    const vz = p.cz - c[2];
    if (f.nrm && f.nrm[0] * vx + f.nrm[1] * vy + f.nrm[2] * vz <= 0) continue;
    vis.push({ f, g: f.lay !== undefined && p.cz > f.lay ? f.lay : 0, d: vx * vx + vy * vy + vz * vz });
  }
  vis.sort((u, v) => u.g - v.g || v.d - u.d);
  for (const { f } of vis) {
    drawFace(ctx, p, map, f, input, fog, depth, detail);
    if (f.decals)
      for (const dc of f.decals) {
        if (dc.fine && !detail) continue;
        drawFace(ctx, p, map, dc, input, fog, depth, detail);
      }
  }
}

/** grow, strength, and how much of the lamp's throw each layer takes: the fringe leans, the core stays under the prop */
const SHADOW_SOFT = [
  [0.14, 0.4, 1],
  [0.02, 0.6, 0.35],
];
const SHADOW_HARD = [[0.05, 0.8, 0.6]];

const aoPts: V3[] = [
  [0, 0, 0.003],
  [0, 0, 0.003],
  [0, 0, 0.003],
  [0, 0, 0.003],
];

/** The floor darkens where it meets a wall: light does not reach into the angle. */
function drawWallBase(ctx: CanvasRenderingContext2D, p: Proj, ao: number[], input: FeedInput, detail: boolean) {
  const range2 = (input.cam.range + 3) ** 2;
  const layers = detail ? [[0.55, 0.07], [0.22, 0.09]] : [[0.4, 0.12]];
  for (const [w, a] of layers) {
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    ctx.beginPath();
    for (let i = 0; i < ao.length; i += 6) {
      // the nearest point of the run decides whether it is worth drawing
      const qx = Math.min(Math.max(p.cx, Math.min(ao[i], ao[i + 2])), Math.max(ao[i], ao[i + 2])) - p.cx;
      const qy = Math.min(Math.max(p.cy, Math.min(ao[i + 1], ao[i + 3])), Math.max(ao[i + 1], ao[i + 3])) - p.cy;
      if (qx * qx + qy * qy > range2) continue;
      const nx = ao[i + 4] * w;
      const ny = ao[i + 5] * w;
      aoPts[0][0] = ao[i];
      aoPts[0][1] = ao[i + 1];
      aoPts[1][0] = ao[i + 2];
      aoPts[1][1] = ao[i + 3];
      aoPts[2][0] = ao[i + 2] + nx;
      aoPts[2][1] = ao[i + 3] + ny;
      aoPts[3][0] = ao[i] + nx;
      aoPts[3][1] = ao[i + 1] + ny;
      const n = projectPoly(p, aoPts, polyBuf);
      if (n < 3) continue;
      ctx.moveTo(polyBuf[0], polyBuf[1]);
      for (let k = 1; k < n; k++) ctx.lineTo(polyBuf[k * 2], polyBuf[k * 2 + 1]);
      ctx.closePath();
    }
    ctx.fill();
  }
}

/** Soft contact shadows: a darker core inside a fainter fringe, deeper in a lit room. */
function drawShadows(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, input: FeedInput, s: number[], fogOf: (d: number) => number, detail: boolean) {
  const pts: V3[] = [
    [0, 0, 0.004],
    [0, 0, 0.004],
    [0, 0, 0.004],
    [0, 0, 0.004],
  ];
  const range2 = (input.cam.range + 2) ** 2;
  for (let i = 0; i < s.length; i += 8) {
    const mx = (s[i] + s[i + 2]) / 2 - p.cx;
    const my = (s[i + 1] + s[i + 3]) / 2 - p.cy;
    if (mx * mx + my * my > range2) continue;
    const L = Math.min(1, lightLevel(map, input.lights, s[i + 5]));
    const a = s[i + 4] * (0.14 + 0.26 * L) * fogOf(Math.sqrt(mx * mx + my * my));
    if (a < 0.02) continue;
    for (const [grow, k, lean] of detail ? SHADOW_SOFT : SHADOW_HARD) {
      const ox = s[i + 6] * lean;
      const oy = s[i + 7] * lean;
      pts[0][0] = s[i] - grow + ox;
      pts[0][1] = s[i + 1] - grow + oy;
      pts[1][0] = s[i + 2] + grow + ox;
      pts[1][1] = s[i + 1] - grow + oy;
      pts[2][0] = s[i + 2] + grow + ox;
      pts[2][1] = s[i + 3] + grow + oy;
      pts[3][0] = s[i] - grow + ox;
      pts[3][1] = s[i + 3] + grow + oy;
      const n = projectPoly(p, pts, polyBuf);
      if (n < 3) continue;
      ctx.fillStyle = `rgba(0,0,0,${(a * k).toFixed(3)})`;
      tracePoly(ctx, n);
      ctx.fill();
    }
  }
}

function drawFace(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, f: Face, input: FeedInput, fog: number, depth: number, detail: boolean) {
  if (f.ball) {
    drawBall(ctx, p, map, f, input, fog);
    return;
  }
  const n = projectPoly(p, f.pts, polyBuf);
  if (n < 3) return;
  let level = lightLevel(map, input.lights, f.light);
  if (f.light2 !== undefined) level = Math.max(level, lightLevel(map, input.lights, f.light2));
  const mode = input.mode;
  if (f.emit) {
    let k = 1;
    if (f.blink !== undefined) k = (input.time * 1.7 + f.blink) % 1 < 0.55 ? 1 : 0.25;
    ctx.fillStyle = emitColor(f.emit, mode, k * Math.max(0.55, fog));
    tracePoly(ctx, n);
    ctx.fill();
    if (f.glow && mode !== "thermal") glowAt(ctx, n, f.emit, f.glow * k, mode);
    return;
  }
  if (f.part === "led") {
    const dv = input.doors[f.door!];
    if (mode === "thermal") return;
    ctx.fillStyle = dv.locked ? (dv.mode === "lockdown" ? "#ff4a3d" : "#ffb547") : "#7cf09a";
  } else if (f.glass) {
    const dv = f.door !== undefined ? input.doors[f.door] : null;
    ctx.fillStyle = mode === "normal" ? `rgba(150,200,215,${0.14 + 0.1 * level})` : mode === "nv" ? "rgba(90,220,120,0.16)" : "rgba(70,50,140,0.25)";
    tracePoly(ctx, n);
    ctx.fill();
    ctx.strokeStyle = mode === "normal" ? `rgba(200,220,225,${0.25 + 0.3 * level})` : "rgba(160,255,180,0.3)";
    ctx.lineWidth = 1;
    ctx.stroke();
    // a diagonal reflection streak
    if (n === 4 && detail) {
      ctx.strokeStyle = `rgba(255,255,255,${0.05 + 0.08 * Math.min(1, level)})`;
      ctx.beginPath();
      ctx.moveTo(lerp(polyBuf[0], polyBuf[2], 0.25), lerp(polyBuf[1], polyBuf[3], 0.25));
      ctx.lineTo(lerp(polyBuf[6], polyBuf[4], 0.55), lerp(polyBuf[7], polyBuf[5], 0.55));
      ctx.stroke();
    }
    if (dv?.forced) crack(ctx, n);
    return;
  } else if (mode === "thermal" && f.heat) {
    // running machines read warm against the cold building
    const v = Math.min(1, f.heat * (0.82 + 0.18 * f.shade)) * Math.max(0.6, fog);
    ctx.fillStyle = `rgb(${(255 * v) | 0},${(200 * v * v) | 0},${(90 * v * v * v) | 0})`;
  } else {
    if (f.part === "shutter") level *= 0.95;
    ctx.fillStyle = shadeColor(f.rgb, level, f.shade, fog, mode, tintOf(f.light));
  }
  tracePoly(ctx, n);
  ctx.fill();
  if (f.gloss && mode !== "thermal" && n >= 4 && (detail || depth < 8)) {
    // a soft reflection across glass and polished panels
    const lit = Math.min(1, AMBIENT + level);
    ctx.strokeStyle = mode === "nv" ? `rgba(200,255,210,${0.06 + 0.1 * lit})` : `rgba(235,242,250,${0.06 + 0.14 * lit})`;
    ctx.lineWidth = Math.max(1, Math.min(3, Math.hypot(polyBuf[2] - polyBuf[0], polyBuf[3] - polyBuf[1]) * 0.06));
    ctx.beginPath();
    ctx.moveTo(lerp(polyBuf[0], polyBuf[2], 0.3), lerp(polyBuf[1], polyBuf[3], 0.3));
    ctx.lineTo(lerp(polyBuf[6], polyBuf[4], 0.55), lerp(polyBuf[7], polyBuf[5], 0.55));
    ctx.stroke();
  }
  if (f.deco && n === 4 && mode !== "thermal" && (detail || depth < 6)) drawDeco(ctx, f.deco, input, level);
  if (f.part === "shutter" && depth < 18) {
    // corrugation
    ctx.strokeStyle = "rgba(0,0,0,0.25)";
    ctx.lineWidth = 1;
    const ys = [polyBuf[1], polyBuf[5]];
    const top = Math.min(...ys);
    const bottom = Math.max(polyBuf[1], polyBuf[3]);
    for (let y = top; y < bottom; y += 4) {
      ctx.beginPath();
      ctx.moveTo(Math.min(polyBuf[0], polyBuf[6]), y);
      ctx.lineTo(Math.max(polyBuf[2], polyBuf[4]), y);
      ctx.stroke();
    }
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A point on the projected quad: u across (0 = pts[0]), v up (0 = bottom edge). */
function quadPt(u: number, v: number): [number, number] {
  const bx = lerp(polyBuf[0], polyBuf[2], u);
  const by = lerp(polyBuf[1], polyBuf[3], u);
  const tx = lerp(polyBuf[6], polyBuf[4], u);
  const ty = lerp(polyBuf[7], polyBuf[5], u);
  return [lerp(bx, tx, v), lerp(by, ty, v)];
}

function drawDeco(ctx: CanvasRenderingContext2D, d: Deco, input: FeedInput, level: number) {
  const mode = input.mode;
  const width = Math.hypot(polyBuf[2] - polyBuf[0], polyBuf[3] - polyBuf[1]);
  if (width < 4) return;
  if (d.fills && mode === "normal")
    for (const [v0, v1, col] of d.fills) {
      const a = quadPt(0, v0);
      const b = quadPt(1, v0);
      const c2 = quadPt(1, v1);
      const e = quadPt(0, v1);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c2[0], c2[1]);
      ctx.lineTo(e[0], e[1]);
      ctx.closePath();
      ctx.fill();
    }
  if (d.h || d.v) {
    ctx.strokeStyle = d.col ?? "rgba(0,0,0,0.3)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const v of d.h ?? []) {
      const a = quadPt(0, v);
      const b = quadPt(1, v);
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
    }
    if (d.v && width > d.v * 2.5)
      for (let i = 1; i < d.v; i++) {
        const a = quadPt(i / d.v, 0);
        const b = quadPt(i / d.v, 1);
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
      }
    ctx.stroke();
  }
  if (d.knobs) {
    // a handle in every cell of the grid
    const rows = [0, ...(d.h ?? []), 1];
    const cols = d.v ?? 1;
    const s = Math.max(1, Math.min(2.5, width * 0.012));
    ctx.fillStyle = mode === "nv" ? "rgba(200,255,210,0.55)" : d.knobs === "key" ? "rgba(40,30,10,0.75)" : "rgba(210,212,214,0.7)";
    for (let r = 0; r + 1 < rows.length; r++)
      for (let k = 0; k < cols; k++) {
        const v0 = rows[r];
        const v1 = rows[r + 1];
        if (d.knobs === "bar") {
          const a = quadPt((k + 0.82) / cols, v0 + (v1 - v0) * 0.42);
          const b = quadPt((k + 0.82) / cols, v0 + (v1 - v0) * 0.6);
          ctx.fillRect(a[0] - s / 2, Math.min(a[1], b[1]), s, Math.max(s, Math.abs(b[1] - a[1])));
        } else if (d.knobs === "pull") {
          const a = quadPt((k + 0.38) / cols, v0 + (v1 - v0) * 0.72);
          const b = quadPt((k + 0.62) / cols, v0 + (v1 - v0) * 0.72);
          ctx.fillRect(Math.min(a[0], b[0]), a[1] - s / 2, Math.max(s, Math.abs(b[0] - a[0])), s);
        } else {
          const a = quadPt((k + 0.5) / cols, v0 + (v1 - v0) * 0.5);
          ctx.fillRect(a[0] - s / 2, a[1] - s / 2, s, s);
        }
      }
  }
  if (d.stripes) {
    // hazard tape: diagonal bands across the quad
    ctx.fillStyle = d.col ?? "rgba(0,0,0,0.8)";
    const k = 6;
    for (let i = -1; i < k; i++) {
      const u0 = i / k;
      const a = quadPt(Math.max(0, u0), 0);
      const b = quadPt(Math.max(0, Math.min(1, u0 + 0.5 / k)), 0);
      const c2 = quadPt(Math.max(0, Math.min(1, u0 + 1 / k)), 1);
      const e = quadPt(Math.max(0, Math.min(1, u0 + 0.5 / k)), 1);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c2[0], c2[1]);
      ctx.lineTo(e[0], e[1]);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (d.leds) {
    const s = Math.max(1, Math.min(3, width * 0.04));
    for (let r = 0; r < d.leds; r++)
      for (let k = 0; k < 3; k++) {
        const ph = hash(r * 3.1 + k, width);
        const on = (input.time * (0.6 + ph * 2.4) + ph) % 1 < 0.6;
        if (!on) continue;
        const [x, y] = quadPt(0.12 + k * 0.1, (r + 0.5) / d.leds);
        ctx.fillStyle = mode === "nv" ? "#d8ffe0" : k === 2 && ph > 0.7 ? "#ffb547" : "#6cf08c";
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
  }
  if (d.dial) {
    const [x, y] = quadPt(0.5, 0.55);
    const r = width * 0.14;
    ctx.strokeStyle = d.col ?? "rgba(200,200,190,0.5)";
    ctx.lineWidth = Math.max(1, r * 0.18);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x + r * 1.6, y);
    ctx.lineTo(x + r * 2.4, y);
    ctx.stroke();
  }
  void level;
}

function glowAt(ctx: CanvasRenderingContext2D, n: number, rgb: RGB, size: number, mode: CameraMode) {
  let sx = 0;
  let sy = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < n; i++) {
    sx += polyBuf[i * 2];
    sy += polyBuf[i * 2 + 1];
    minX = Math.min(minX, polyBuf[i * 2]);
    maxX = Math.max(maxX, polyBuf[i * 2]);
  }
  sx /= n;
  sy /= n;
  // a fixture just behind the lens projects enormous: its halo must not wash the whole picture
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const r = Math.min(Math.max(cw, ch) * 0.3, Math.max(3, (maxX - minX) * size));
  if (sx + r < 0 || sx - r > cw || sy + r < 0 || sy - r > ch) return;
  const col = mode === "nv" ? "200,255,210" : `${rgb[0]},${rgb[1]},${rgb[2]}`;
  const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
  g.addColorStop(0, `rgba(${col},0.32)`);
  g.addColorStop(1, `rgba(${col},0)`);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = g;
  ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, f: Face, input: FeedInput, fog: number) {
  const b = f.ball!;
  const cc = toCam(p, b.c[0], b.c[1], b.c[2]);
  if (cc[2] <= NEAR + 0.2) return;
  const x = p.W / 2 + (cc[0] / cc[2]) * p.F;
  const y = p.H / 2 - (cc[1] / cc[2]) * p.F;
  const r = (b.r / cc[2]) * p.F;
  if (r < 1) return;
  const level = lightLevel(map, input.lights, f.light);
  ctx.fillStyle = shadeColor(f.rgb, level, 0.85, fog, input.mode, tintOf(f.light));
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.9, 0, 0, Math.PI * 2);
  ctx.fill();
  if (input.mode === "normal" && r > 4) {
    // leaf clumps
    ctx.fillStyle = shadeColor(f.rgb, level, 1.15, fog, input.mode, tintOf(f.light));
    for (let k = 0; k < 5; k++) {
      const a = k * 1.3 + b.c[0];
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.4 - r * 0.15, r * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function crack(ctx: CanvasRenderingContext2D, n: number) {
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(polyBuf[0], polyBuf[1]);
  ctx.lineTo(polyBuf[(n - 2) * 2], polyBuf[(n - 2) * 2 + 1]);
  const mx = (polyBuf[0] + polyBuf[4]) / 2;
  const my = (polyBuf[1] + polyBuf[5]) / 2;
  ctx.moveTo(mx, my);
  ctx.lineTo(polyBuf[2], polyBuf[3]);
  ctx.stroke();
}

const circle12: [number, number][] = Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2), Math.sin((i / 12) * Math.PI * 2)]);
const shadowPts: V3[] = circle12.map(() => [0, 0, 0.012]);
/** scratch polygons for mirrored figure faces, by vertex count */
const reflPts: V3[][] = [];
const GLOSSY = new Set(["marble", "steel", "vinyl"]);

/** Is the floor under a point polished enough to show a reflection? */
function glossyAt(map: GameMap, f: FloorId, x: number, y: number): boolean {
  const fl = map.floors[f];
  const i = idx(Math.min(map.W - 1, Math.max(0, Math.floor(x))), Math.min(map.H - 1, Math.max(0, Math.floor(y))));
  if (fl.tile[i] === T_OUTDOOR) return false;
  const room = fl.room[i] >= 0 ? map.rooms[fl.room[i]] : null;
  return !!room && GLOSSY.has(roomFloorMaterial(room.id, false, room.def.style));
}

/** An elliptical glow over the projected footprint of a disc on the floor. */
function floorGlow(ctx: CanvasRenderingContext2D, p: Proj, x: number, y: number, r: number, color: string, alpha: number) {
  const pts: V3[] = circle12.map(([cx, cy]) => [x + cx * r, y + cy * r, 0.01]);
  const n = projectPoly(p, pts, polyBuf);
  if (n < 3) return;
  if (n !== 12) {
    // the disc runs behind the lens, so its outline is no ellipse: lay it down
    // as three nested discs, clipped like any floor polygon
    ctx.fillStyle = `rgba(${color},${(alpha * 0.3).toFixed(3)})`;
    tracePoly(ctx, n);
    ctx.fill();
    for (const k of [0.62, 0.32]) {
      for (let i = 0; i < 12; i++) {
        pts[i][0] = x + circle12[i][0] * r * k;
        pts[i][1] = y + circle12[i][1] * r * k;
      }
      const m = projectPoly(p, pts, polyBuf);
      if (m < 3) continue;
      tracePoly(ctx, m);
      ctx.fill();
    }
    return;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, polyBuf[i * 2]);
    maxX = Math.max(maxX, polyBuf[i * 2]);
    minY = Math.min(minY, polyBuf[i * 2 + 1]);
    maxY = Math.max(maxY, polyBuf[i * 2 + 1]);
  }
  const hw = (maxX - minX) / 2;
  const hh = (maxY - minY) / 2;
  if (hw < 1 || hh < 0.5 || maxY < 0 || minY > p.H || maxX < 0 || minX > p.W) return;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, hh / hw);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, hw);
  g.addColorStop(0, `rgba(${color},${alpha})`);
  g.addColorStop(0.55, `rgba(${color},${alpha * 0.45})`);
  g.addColorStop(1, `rgba(${color},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(-hw, -hw, hw * 2, hw * 2);
  ctx.restore();
}

function drawLightPools(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, input: FeedInput, scene: Scene) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const nv = input.mode === "nv";
  for (const fx of scene.fixtures) {
    const level = flicker(lightLevel(map, input.lights, fx.light), fx.phase, input.time);
    if (level < 0.05) continue;
    const col = nv ? "120,255,150" : fx.outdoor ? "255,178,92" : "255,240,205";
    // the floor's own shading carries the falloff; this is the sheen on top of it
    floorGlow(ctx, p, fx.x, fx.y, fx.outdoor ? 5.5 : 2.0, col, Math.min(0.32, level * (fx.outdoor ? 0.5 : 0.11)) * (nv ? 0.6 : 1));
  }
  for (const a of input.actors) {
    if (!a.flashlight || a.f !== input.cam.f) continue;
    // a beam lands as a pool a few metres ahead of the holder
    const pts: V3[] = [];
    for (let k = -3; k <= 3; k++) {
      const ang = a.facing + (k / 3) * 0.32;
      pts.push([a.x + Math.cos(ang) * 4.5, a.y + Math.sin(ang) * 4.5, 0.01]);
    }
    pts.push([a.x + Math.cos(a.facing) * 0.4, a.y + Math.sin(a.facing) * 0.4, 0.01]);
    const n = projectPoly(p, pts, polyBuf);
    if (n < 3) continue;
    ctx.fillStyle = nv ? "rgba(200,255,210,0.14)" : "rgba(255,240,200,0.16)";
    tracePoly(ctx, n);
    ctx.fill();
  }
  ctx.restore();
}

function drawFixtures(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, input: FeedInput, scene: Scene) {
  const mode = input.mode;
  if (mode === "thermal") return;
  for (const fx of scene.fixtures) {
    const level = flicker(lightLevel(map, input.lights, fx.light), fx.phase, input.time);
    if (fx.panel) {
      if (p.cz >= WALL_H) continue;
      // a panel right over the lens would smear across the top of the picture
      if ((fx.x - p.cx) ** 2 + (fx.y - p.cy) ** 2 < 1.7) continue;
      const n = projectPoly(p, fx.panel, polyBuf);
      if (n < 3) continue;
      const on = level >= 0.05;
      ctx.fillStyle = on ? emitColor([255, 250, 232], mode, Math.min(1, 0.45 + level * 0.6)) : mode === "nv" ? "#1d3a22" : "#2a2c2e";
      tracePoly(ctx, n);
      ctx.fill();
      // halos of a far row of panels pile up into a white band along the ceiling: fade them with distance
      const far = Math.hypot(fx.x - p.cx, fx.y - p.cy);
      if (on && far < 13) glowAt(ctx, n, [255, 246, 220], 1.1 * Math.min(1, level) * (far < 6 ? 1 : 1 - (far - 6) / 9), mode);
    } else if (fx.outdoor) {
      // lamp post: a pole and a sodium head
      const base = toCam(p, fx.x, fx.y, 0);
      const head = toCam(p, fx.x, fx.y, 5.2);
      if (base[2] <= NEAR || head[2] <= NEAR) continue;
      const bx = p.W / 2 + (base[0] / base[2]) * p.F;
      const by = p.H / 2 - (base[1] / base[2]) * p.F;
      const hx = p.W / 2 + (head[0] / head[2]) * p.F;
      const hy = p.H / 2 - (head[1] / head[2]) * p.F;
      ctx.strokeStyle = mode === "nv" ? "rgba(60,120,70,0.9)" : "rgba(40,42,46,0.95)";
      ctx.lineWidth = Math.max(1, (0.14 / base[2]) * p.F);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      const r = Math.max(1.5, (0.22 / head[2]) * p.F);
      ctx.fillStyle = emitColor([255, 196, 120], mode, 1);
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, Math.PI * 2);
      ctx.fill();
      const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 7);
      g.addColorStop(0, mode === "nv" ? "rgba(200,255,210,0.35)" : "rgba(255,190,110,0.35)");
      g.addColorStop(1, "rgba(255,190,110,0)");
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = g;
      ctx.fillRect(hx - r * 7, hy - r * 7, r * 14, r * 14);
      ctx.restore();
    }
  }
}

/** Key light for figures: mostly from above, a little from one side, so limbs read as solid. */
const KEY: V3 = (() => {
  const k: V3 = [0.42, 0.3, 0.86];
  const l = Math.hypot(k[0], k[1], k[2]);
  return [k[0] / l, k[1] / l, k[2] / l];
})();

function drawActor(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, a: FeedActor, input: FeedInput, fog: number): HitBox | null {
  const foot = toCam(p, a.x, a.y, 0);
  if (foot[2] < NEAR + 0.2) return null;
  const head = toCam(p, a.x, a.y, a.kind === "robot" ? 0.5 : 1.75);
  const hpx = p.H / 2 - (foot[1] / foot[2]) * p.F - (p.H / 2 - (head[1] / head[2]) * p.F);
  if (hpx < 2) return null;
  const mode = input.mode;
  const fig = buildFigure(a, input.time, hpx > 34 ? 1 : 0);
  const tile = tileLight(map, a.f, idx(Math.floor(a.x), Math.floor(a.y)));
  const L = lightLevel(map, input.lights, tile) * illumAt(map, a.f, a.x, a.y);
  const tint = tintOf(tile);

  // the shadow the nearest lamp throws, and a darker one where the feet are
  if (mode !== "thermal") {
    const r = a.kind === "robot" ? 0.4 : 0.3;
    const [tx, ty] = throwFrom(sceneFor(map, input.id, input.cam).fixtures, tile, a.x, a.y, a.kind === "robot" ? 0.35 : 1.15);
    const len = Math.hypot(tx, ty);
    const lit = Math.min(1, lightLevel(map, input.lights, tile));
    if (len > 0.12 && lit > 0.08) {
      const ux = tx / len;
      const uy = ty / len;
      for (let i = 0; i < 12; i++) {
        // an ellipse from the feet out along the throw
        const along = (circle12[i][0] * 0.5 + 0.5) * (len + r) - r * 0.6;
        const across = circle12[i][1] * r * (0.95 - 0.25 * (circle12[i][0] * 0.5 + 0.5));
        shadowPts[i][0] = a.x + ux * along - uy * across;
        shadowPts[i][1] = a.y + uy * along + ux * across;
      }
      const n = projectPoly(p, shadowPts, polyBuf);
      if (n >= 3) {
        ctx.fillStyle = `rgba(0,0,0,${(0.2 * lit * fog).toFixed(3)})`;
        tracePoly(ctx, n);
        ctx.fill();
      }
    }
    for (let i = 0; i < 12; i++) {
      shadowPts[i][0] = a.x + circle12[i][0] * r;
      shadowPts[i][1] = a.y + circle12[i][1] * r;
    }
    const n = projectPoly(p, shadowPts, polyBuf);
    if (n >= 3) {
      ctx.fillStyle = `rgba(0,0,0,${((0.22 + lit * 0.2) * fog).toFixed(3)})`;
      tracePoly(ctx, n);
      ctx.fill();
    }
  }

  // a torch pointed away from the camera lights the floor beyond the figure
  let towards = 0;
  if (fig.torch && mode !== "thermal") {
    const vx = p.cx - fig.torch.at[0];
    const vy = p.cy - fig.torch.at[1];
    const vl = Math.hypot(vx, vy) || 1;
    towards = (fig.torch.dir[0] * vx + fig.torch.dir[1] * vy) / vl;
    if (towards <= 0) drawBeam(ctx, p, fig.torch, mode);
  }

  // faces that look at the camera, far to near
  const vis: { f: FigurePart; d: number }[] = [];
  const depthOf = (f: FigurePart) => {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const q of f.pts) {
      x += q[0];
      y += q[1];
      z += q[2];
    }
    const k = 1 / f.pts.length;
    return { x: x * k, y: y * k, z: z * k };
  };
  for (const f of fig.parts) {
    const c = depthOf(f);
    const vx = p.cx - c.x;
    const vy = p.cy - c.y;
    const vz = p.cz - c.z;
    if (f.n[0] * vx + f.n[1] * vy + f.n[2] * vz <= 0) continue;
    let d = Math.hypot(vx, vy, vz);
    if (f.on) {
      const pc = depthOf(f.on);
      d = Math.hypot(p.cx - pc.x, p.cy - pc.y, p.cz - pc.z) - 1e-4;
    }
    vis.push({ f, d });
  }
  vis.sort((u, v) => v.d - u.d);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const lit = Math.min(1.2, L) * fog;
  const seal = hpx > 26 && !input.lite;
  ctx.lineWidth = 0.8;
  ctx.lineJoin = "round";
  // a polished floor shows whoever stands on it, upside down and faint, strongest at the feet
  if (!input.lite && input.large && mode === "normal" && hpx > 40 && L > 0.12 && glossyAt(map, a.f, a.x, a.y)) {
    for (const { f } of vis) {
      if (f.emit) continue;
      const n0 = f.pts.length;
      const m = (reflPts[n0] ??= Array.from({ length: n0 }, () => [0, 0, 0] as V3));
      let zc = 0;
      for (let i = 0; i < n0; i++) {
        m[i][0] = f.pts[i][0];
        m[i][1] = f.pts[i][1];
        m[i][2] = -f.pts[i][2];
        zc += f.pts[i][2];
      }
      const fade = 1 - Math.min(1, zc / n0 / 1.5);
      if (fade < 0.08) continue;
      const n = projectPoly(p, m, polyBuf);
      if (n < 3) continue;
      const k = lit * 0.8;
      ctx.fillStyle = `rgba(${Math.min(255, f.rgb[0] * k) | 0},${Math.min(255, f.rgb[1] * k) | 0},${Math.min(255, f.rgb[2] * k) | 0},${(0.2 * fade * fog).toFixed(3)})`;
      tracePoly(ctx, n);
      ctx.fill();
    }
  }
  for (const { f } of vis) {
    const n = projectPoly(p, f.pts, polyBuf);
    if (n < 3) continue;
    if (f.emit) {
      const k = f.blink === undefined ? 1 : (input.time * 2 + f.blink) % 1 < 0.5 ? 1 : 0.3;
      ctx.fillStyle = emitColor(f.emit, mode, k * Math.max(0.6, fog));
    } else {
      const nz = f.n[2];
      const key = f.n[0] * KEY[0] + f.n[1] * KEY[1] + f.n[2] * KEY[2];
      const shade = 0.5 + 0.34 * Math.max(0, nz) + 0.26 * Math.max(0, key) - 0.14 * Math.max(0, -nz);
      ctx.fillStyle = figureColor(f.rgb, shade, lit, L, fog, f.heat, mode, tint);
    }
    tracePoly(ctx, n);
    ctx.fill();
    if (seal) {
      // facets meet edge to edge: a hairline in the facet's own colour closes the gap anti-aliasing leaves
      ctx.strokeStyle = ctx.fillStyle;
      ctx.stroke();
    }
    for (let i = 0; i < n; i++) {
      const x = polyBuf[i * 2];
      const y = polyBuf[i * 2 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  // a torch pointed at the camera glares
  if (fig.torch && towards > 0) {
    drawBeam(ctx, p, fig.torch, mode);
    const n = projectPoly(p, [fig.torch.at], polyBuf);
    if (n >= 1) {
      const r = Math.max(3, hpx * 0.22 * towards);
      const g = ctx.createRadialGradient(polyBuf[0], polyBuf[1], 0, polyBuf[0], polyBuf[1], r);
      const col = mode === "nv" ? "220,255,225" : "255,250,226";
      g.addColorStop(0, `rgba(${col},${0.9 * towards})`);
      g.addColorStop(0.3, `rgba(${col},${0.35 * towards})`);
      g.addColorStop(1, `rgba(${col},0)`);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = g;
      ctx.fillRect(polyBuf[0] - r, polyBuf[1] - r, r * 2, r * 2);
      ctx.restore();
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { id: a.id, x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function figureColor(rgb: RGB, shade: number, lit: number, L: number, fog: number, heat: number, mode: CameraMode, tint: RGB): string {
  if (mode === "thermal") {
    // bodies glow: skin hottest, clothing warm, kit and machines cooler; faces turned away read a touch cooler
    const v = Math.min(1, heat * (0.82 + 0.18 * shade));
    return `rgb(${(255 * v) | 0},${(200 * v * v) | 0},${(90 * v * v * v) | 0})`;
  }
  if (mode === "nv") {
    const lum = (0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255;
    const v = Math.min(1, (0.25 + Math.min(1, L) * 0.85) * (lum * 1.6 + 0.12) * fog * shade);
    return `rgb(${(v * 110) | 0},${(v * 255) | 0},${(v * 130) | 0})`;
  }
  const a = shade * fog;
  return `rgb(${Math.min(255, rgb[0] * (lit * shade * tint[0] + AMB_R * a)) | 0},${Math.min(255, rgb[1] * (lit * shade * tint[1] + AMB_G * a)) | 0},${Math.min(255, rgb[2] * (lit * shade * tint[2] + AMB_B * a)) | 0})`;
}

/** A torch beam: a soft cone from the lens to a spot on the floor ahead. */
function drawBeam(ctx: CanvasRenderingContext2D, p: Proj, torch: NonNullable<Figure["torch"]>, mode: CameraMode) {
  const [dx, dy] = torch.dir;
  const o = torch.at;
  const reach = 2.9;
  const sx = o[0] + dx * reach;
  const sy = o[1] + dy * reach;
  const spread = 0.8;
  const col = mode === "nv" ? "200,255,210" : "255,244,212";
  floorGlow(ctx, p, sx, sy, 1.0, col, mode === "nv" ? 0.5 : 0.36);
  const n = projectPoly(p, [o, [sx - dy * spread, sy + dx * spread, 0.02], [sx + dy * spread, sy - dx * spread, 0.02]], polyBuf);
  if (n < 3) return;
  const ax = polyBuf[0];
  const ay = polyBuf[1];
  const bx = (polyBuf[2] + polyBuf[4]) / 2;
  const by = (polyBuf[3] + polyBuf[5]) / 2;
  if (!Number.isFinite(ax + ay + bx + by)) return;
  const g = ctx.createLinearGradient(ax, ay, bx, by);
  g.addColorStop(0, `rgba(${col},0.3)`);
  g.addColorStop(1, `rgba(${col},0.02)`);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = g;
  tracePoly(ctx, n);
  ctx.fill();
  ctx.restore();
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** `taken` holds the labels already drawn this frame, so two people side by side don't print over each other. */
export function drawTag(ctx: CanvasRenderingContext2D, h: HitBox, a: FeedActor, input: FeedInput, taken: Rect[]) {
  const pad = Math.max(2, h.w * 0.25);
  const x = h.x - pad;
  const y = h.y - pad;
  const w = h.w + pad * 2;
  const hh = h.h + pad * 2;
  const col = a.tagged ? "#ff5a4e" : "#ffd27a";
  const k = Math.min(8, w * 0.3);
  ctx.strokeStyle = col;
  ctx.lineWidth = input.large ? 2 : 1.25;
  ctx.beginPath();
  ctx.moveTo(x, y + k);
  ctx.lineTo(x, y);
  ctx.lineTo(x + k, y);
  ctx.moveTo(x + w - k, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + k);
  ctx.moveTo(x + w, y + hh - k);
  ctx.lineTo(x + w, y + hh);
  ctx.lineTo(x + w - k, y + hh);
  ctx.moveTo(x + k, y + hh);
  ctx.lineTo(x, y + hh);
  ctx.lineTo(x, y + hh - k);
  ctx.stroke();
  const label = a.tagged ? a.label || "TARGET" : "TAG?";
  ctx.font = `${input.large ? 12 : 9}px "IBM Plex Mono", monospace`;
  const tw = ctx.measureText(label).width + 6;
  const lh = input.large ? 15 : 11;
  const base = input.large ? 11 : 9;
  const lx = Math.max(0, x);
  const free = (ry: number, rw: number) => !taken.some((r) => lx < r.x + r.w && r.x < lx + rw && ry < r.y + r.h && r.y < ry + lh);
  // first free slot from `ry`, stepping a line at a time
  const slot = (ry: number, rw: number, dir: number) => {
    for (let k = 0; k < 6 && !free(ry, rw); k++) ry += dir * (lh + 2);
    return ry;
  };
  // above the box, unless that is under the camera title: then below it
  const osdBottom = input.large ? 28 : 16;
  let ly = y - lh - 1 >= osdBottom ? slot(y - lh - 1, tw, -1) : -1;
  const above = ly >= osdBottom;
  if (!above) ly = slot(y + hh + 2, tw, 1);
  taken.push({ x: lx, y: ly, w: tw, h: lh });
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(lx, ly, tw, lh);
  ctx.fillStyle = col;
  ctx.fillText(label, lx + 3, ly + base);
  if (a.busy && a.tagged) {
    const t = a.busy.toUpperCase();
    const bw = ctx.measureText(t).width + 6;
    const by = slot(above ? y + hh + 2 : ly + lh + 2, bw, 1);
    taken.push({ x: lx, y: by, w: bw, h: lh });
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(lx, by, bw, lh);
    ctx.fillStyle = "#ffb547";
    ctx.fillText(t, lx + 3, by + base);
  }
}

/** Rain across an outdoor picture: slanted streaks that fall with time, and now and then a sheet of lightning. */
export function drawRain(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
  const t = input.time;
  const n = input.large ? 110 : 36;
  ctx.save();
  ctx.strokeStyle = input.mode === "nv" ? "rgba(190,255,205,0.22)" : "rgba(205,215,230,0.2)";
  ctx.lineWidth = input.large ? 1 : 0.75;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    // each streak has its own column, speed and phase; it wraps from the bottom back to the top
    const a = hash(i * 1.7, 3.1);
    const b = hash(i * 0.9, 7.7);
    const len = H * (0.05 + 0.07 * b);
    const y = ((t * (1.1 + a * 0.9) + b) % 1) * (H + len) - len;
    const x = ((a + t * 0.05) % 1) * (W + H * 0.2) - H * 0.1;
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * 0.22, y + len);
  }
  ctx.stroke();
  // lightning: a short double flash every several seconds, at a time fixed by the clock so every feed agrees
  const beat = Math.floor(t / 9);
  const at = (hash(beat, 5.5) * 0.7 + 0.1) * 9;
  const since = t - beat * 9 - at;
  if (since >= 0 && since < 0.32) {
    const k = since < 0.08 ? 1 : since < 0.16 ? 0.25 : since < 0.22 ? 0.7 : 0.7 * (1 - (since - 0.22) / 0.1);
    ctx.fillStyle = input.mode === "nv" ? `rgba(200,255,215,${(0.3 * k).toFixed(3)})` : `rgba(215,225,255,${(0.28 * k).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

function post(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
  if (input.rain && !input.lite && input.mode !== "thermal") drawRain(ctx, W, H, input);
  const nf = noise();
  const frame = nf[Math.floor(input.time * 24) % nf.length];
  const bad = input.status === "interference";
  const q = input.quality;
  // sensor grain: crisp, not smeared, and heavier when the picture is starved
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = (input.mode === "nv" ? 0.3 : 0.13) + (1 - q) * 0.35 + (bad ? 0.3 : 0);
  const pat = W > 360 ? ctx.createPattern(frame, "repeat") : null;
  if (pat) {
    // the main monitor gets grain at its own resolution, shifted every frame
    const ox = Math.floor((input.time * 977) % 320);
    const oy = Math.floor((input.time * 631) % 180);
    ctx.translate(-ox, -oy);
    ctx.fillStyle = pat;
    ctx.fillRect(ox, oy, W, H);
  } else ctx.drawImage(frame, 0, 0, W, H);
  ctx.restore();
  if (q < 0.7) {
    // starved bandwidth: blocky compression bands
    ctx.fillStyle = `rgba(0,0,0,${(0.7 - q) * 0.25})`;
    const by = Math.floor((input.time * 3) % 6) * (H / 6);
    ctx.fillRect(0, by, W, H / 12);
  }
  if (bad) {
    // tearing bands and a rolling bar
    const roll = ((input.time * 0.35) % 1) * H;
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(0, roll, W, H * 0.12);
    for (let k = 0; k < 3; k++) {
      const by = ((Math.sin(input.time * 7 + k * 2.1) + 1) / 2) * H;
      const bh = 2 + ((k * 7) % 5);
      try {
        ctx.drawImage(ctx.canvas, 0, by, W, bh, (Math.sin(input.time * 31 + k) * W) / 20, by, W, bh);
      } catch {
        /* canvas readback unavailable */
      }
    }
  }
  if (input.mode === "thermal") {
    ctx.fillStyle = "rgba(40,0,80,0.08)";
    ctx.fillRect(0, 0, W, H);
  }
  if (input.crt) {
    const pat = scanlines(ctx);
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
    }
  }
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
}

export function osd(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
  const s = input.large ? 13 : 9;
  const pad = input.large ? 10 : 5;
  ctx.font = `500 ${s}px "IBM Plex Mono", monospace`;
  ctx.textBaseline = "top";
  const txt = input.mode === "nv" ? "#c8ffd2" : "#f2f0e6";
  shadowText(ctx, input.title, pad, pad, txt);
  const clock = input.clock;
  const cw = ctx.measureText(clock).width;
  shadowText(ctx, clock, W - pad - cw, pad, txt);
  // REC
  if (Math.floor(input.time * 1.2) % 2 === 0) {
    ctx.fillStyle = "#ff4a3d";
    ctx.beginPath();
    ctx.arc(W - pad - cw - s * 0.9, pad + s * 0.5, s * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textBaseline = "bottom";
  const zoomed = input.zoom && input.zoom > 1.01 ? `  ZOOM ${input.zoom.toFixed(1)}x` : "";
  const modeLabel = (input.mode === "nv" ? "IR" : input.mode === "thermal" ? "THERM" : "DAY/NIGHT") + zoomed;
  shadowText(ctx, modeLabel, pad, H - pad, input.mode === "thermal" ? "#ffcf7a" : txt);
  // signal bars
  const bars = input.status === "interference" ? 1 : input.quality > 0.85 ? 4 : input.quality > 0.6 ? 3 : 2;
  const bx = W - pad - s * 2.4;
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i < bars ? (bars <= 1 ? "#ff5a4e" : bars === 2 ? "#ffb547" : "#8cf0a0") : "rgba(255,255,255,0.18)";
    const bh = (s * (i + 1)) / 4;
    ctx.fillRect(bx + i * s * 0.6, H - pad - bh, s * 0.4, bh);
  }
  if (input.motion) {
    const label = "MOTION";
    ctx.textBaseline = "bottom";
    const mw = ctx.measureText(label).width + 8;
    const mx = W / 2 - mw / 2;
    ctx.fillStyle = "rgba(255,90,78,0.85)";
    ctx.fillRect(mx, H - pad - s - 4, mw, s + 4);
    ctx.fillStyle = "#1a0b0a";
    ctx.fillText(label, mx + 4, H - pad - 1);
  }
}

function shadowText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  ctx.fillText(text, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function drawDead(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
  const nf = noise();
  if (input.status === "obscured") {
    ctx.fillStyle = "#0d0d0d";
    ctx.fillRect(0, 0, W, H);
    // paint smears across the lens
    ctx.fillStyle = "rgba(30,30,32,0.9)";
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.ellipse((W * (i + 0.5)) / 6, H * 0.45, W * 0.16, H * 0.6, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.12;
    ctx.drawImage(nf[0], 0, 0, W, H);
    ctx.globalAlpha = 1;
  } else {
    ctx.drawImage(nf[Math.floor(input.time * 24) % nf.length], 0, 0, W, H);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, W, H);
  }
  const s = input.large ? 18 : 11;
  ctx.font = `600 ${s}px "IBM Plex Mono", monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const label = input.status === "rebooting" ? "REBOOTING…" : input.status === "obscured" ? "LENS OBSCURED" : "NO SIGNAL";
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  const tw = ctx.measureText(label).width + 16;
  ctx.fillRect(W / 2 - tw / 2, H / 2 - s, tw, s * 2);
  ctx.fillStyle = input.status === "rebooting" ? "#ffb547" : "#ff5a4e";
  ctx.fillText(label, W / 2, H / 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `500 ${input.large ? 13 : 9}px "IBM Plex Mono", monospace`;
  shadowText(ctx, input.title, input.large ? 10 : 5, input.large ? 10 : 5, "#f2f0e6");
}


/** Floor index lookups for the schematic and HUD share these. */
export function lightAtTile(map: GameMap, lights: ArrayLike<number>, f: FloorId, x: number, y: number): number {
  return lightLevel(map, lights, map.floors[f].light[Math.floor(y) * GRID_W + Math.floor(x)]);
}
