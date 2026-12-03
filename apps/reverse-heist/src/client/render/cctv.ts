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

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, T_WALL, type GameMap, type MapProp } from "../../sim/map/build";
import { GRID_W } from "../../sim/map/defs";
import type { CameraMode, FloorId } from "../../sim/types";
import type { DoorView } from "../../sim/views";

type V3 = [number, number, number];
type RGB = [number, number, number];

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
}

export interface HitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Deco {
  /** horizontal lines at these height fractions */
  h?: number[];
  /** vertical divisions */
  v?: number;
  /** rows of blinking status LEDs */
  leds?: number;
  /** a combination dial in the middle */
  dial?: boolean;
  /** line colour */
  col?: string;
}

interface Face {
  pts: V3[];
  rgb: RGB;
  light: number;
  shade: number;
  /** outward normal of a one-sided vertical face (walls, box sides) */
  n?: [number, number];
  /** horizontal top face at this height (culled when the camera is below it) */
  top?: number;
  /** dynamic door part */
  door?: number;
  part?: "panel" | "shutter" | "vault" | "led";
  glass?: boolean;
  /** self-lit (screens, LEDs, exit signs): ignores the room's light level */
  emit?: RGB;
  /** blinking emissive, phase 0..1 */
  blink?: number;
  /** additive halo around an emissive face, as a multiple of its size */
  glow?: number;
  deco?: Deco;
  /** a round shape (foliage, lamp head): drawn as a shaded disc */
  ball?: { c: V3; r: number };
}

interface Fixture {
  x: number;
  y: number;
  light: number;
  outdoor: boolean;
  /** ceiling panel (indoors) */
  panel: V3[] | null;
  phase: number;
}

interface Scene {
  floor: Face[];
  ceil: Face[];
  fixtures: Fixture[];
  /** floor joints: x1,y1,x2,y2 per segment, at floor level */
  seams: number[];
  /** painted lines (parking bays, stair nosings) */
  paint: number[];
  items: Face[];
}

const WALL_H = 3.0;
const FACADE_H = 6.5;
const DOOR_H = 2.2;
const NEAR = 0.18;

const MATERIAL: Record<string, RGB> = {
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

const PROP_RGB: Record<string, RGB> = {
  desk: [104, 84, 66],
  reception: [92, 70, 56],
  shelf: [88, 92, 96],
  rack: [40, 44, 50],
  panel: [120, 124, 110],
  car: [70, 86, 110],
  pillar: [160, 156, 146],
  plant: [56, 96, 62],
  bench: [90, 70, 52],
  atm: [70, 78, 86],
  kiosk: [80, 84, 90],
  console: [52, 56, 60],
  generator: [150, 132, 48],
  tank: [120, 112, 96],
  safe: [70, 74, 78],
  deposit: [150, 140, 110],
  loot: [96, 120, 88],
  cabinet: [96, 100, 104],
  sofa: [96, 60, 56],
  telecom: [60, 64, 72],
  nvr: [44, 48, 56],
  datacore: [44, 60, 72],
  lockers: [92, 102, 110],
  van: [210, 210, 204],
  checkpoint: [90, 94, 98],
};

const CAR_PAINT: RGB[] = [
  [70, 86, 110],
  [120, 40, 38],
  [180, 180, 176],
  [40, 42, 46],
  [86, 96, 80],
];

const LOOK_RGB: Record<string, { body: RGB; legs: RGB; head: RGB; accent?: RGB }> = {
  crew: { body: [34, 36, 40], legs: [26, 27, 30], head: [30, 30, 33] },
  staff_cleaner: { body: [52, 112, 128], legs: [44, 54, 70], head: [168, 128, 104], accent: [220, 220, 210] },
  staff_it: { body: [140, 146, 150], legs: [52, 58, 74], head: [150, 112, 90], accent: [60, 120, 200] },
  staff_manager: { body: [44, 52, 80], legs: [36, 40, 56], head: [176, 136, 112], accent: [220, 220, 220] },
  police: { body: [30, 42, 78], legs: [26, 30, 46], head: [164, 124, 100], accent: [214, 226, 60] },
};

const SCREEN: RGB = [110, 160, 205];
const NEIGHBOURS: [number, number][] = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, 1], [1, -1], [-1, 1]];
const EXIT_GREEN: RGB = [70, 235, 125];

export function roomFloorMaterial(roomId: string | null, outdoor: boolean): string {
  if (outdoor) return "street";
  if (!roomId) return "concrete";
  return ROOM_FLOOR[roomId] ?? "concrete";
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

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// ------------------------------------------------------------------ geometry
const fixtureCache: Fixture[][] = [];

/** Ceiling fixtures for every lighting group, spread evenly over its tiles. */
function fixturesOn(map: GameMap, f: FloorId): Fixture[] {
  if (fixtureCache[f]) return fixtureCache[f];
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
  fixtureCache[f] = out;
  return out;
}

function buildScene(map: GameMap, f: FloorId, cx: number, cy: number, range: number): Scene {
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
  const open = (t: number) => t === T_FLOOR || t === T_DOOR || t === T_OUTDOOR || t === T_COUNTER;
  const inRange = (x: number, y: number) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= R * R;
  const roomAt = (i: number) => (fl.room[i] >= 0 ? map.rooms[fl.room[i]] : null);
  // door openings and counters belong to no lighting group: they take a neighbour's light
  const lightOf = (i: number) => {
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
  };

  // floor and ceiling runs: consecutive tiles in a row with the same material and light
  for (let y = y0; y <= y1; y++) {
    let runStart = -1;
    let key = "";
    let rgb: RGB = MATERIAL.concrete;
    let light = -1;
    let jointed = false;
    let indoor = false;
    const flush = (endX: number) => {
      if (runStart < 0) return;
      const shade = y % 2 === 0 ? 1 : 0.955;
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
          light,
          shade: 0.62,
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
      const room = roomAt(i)?.id ?? null;
      const mat = roomFloorMaterial(room, t === T_OUTDOOR);
      const l = lightOf(i);
      const k = `${mat}:${l}:${t === T_OUTDOOR}`;
      if (k !== key) {
        flush(x);
        runStart = x;
        key = k;
        rgb = MATERIAL[mat];
        light = l;
        jointed = JOINTED.has(mat);
        indoor = t !== T_OUTDOOR;
      }
    }
  }

  // walls: a face on every edge between a solid tile and an open one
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
      if (!open(t) || !inRange(x, y)) continue;
      for (const [dx, dy, shade] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
        const nt = fl.tile[idx(nx, ny)];
        if (nt !== T_WALL && nt !== 0) continue;
        const outdoorSide = t === T_OUTDOOR;
        const h = outdoorSide ? FACADE_H : WALL_H;
        const room = roomAt(i);
        const rgb = outdoorSide ? MATERIAL.facade : (room && ROOM_WALL[room.id]) || MATERIAL.service;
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
        } else if (room && FINISHED.has(room.id)) deco = { h: [0.33, 0.95], col: "rgba(0,0,0,0.16)" };
        else if (room && (room.id === "parking" || room.id === "generator")) deco = { h: [0.18], col: "rgba(255,200,60,0.35)" };
        const li = lightOf(i);
        items.push({ pts, rgb, light: li, shade, n: [-dx, -dy], deco });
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
          shade,
          n: [-dx, -dy],
        });
      }
    }

  // counters
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = idx(x, y);
      if (fl.tile[i] !== T_COUNTER || !inRange(x, y)) continue;
      const li = lightOf(i);
      pushBox(items, x + 0.1, y + 0.05, 0.8, 0.9, 1.05, MATERIAL.counter, li);
      // glass screen above the teller counter, along the counter's run
      const alongY = fl.tile[idx(x, y - 1)] === T_COUNTER || fl.tile[idx(x, y + 1)] === T_COUNTER;
      const g: V3[] = alongY
        ? [[x + 0.5, y, 1.05], [x + 0.5, y + 1, 1.05], [x + 0.5, y + 1, 2.0], [x + 0.5, y, 2.0]]
        : [[x, y + 0.5, 1.05], [x + 1, y + 0.5, 1.05], [x + 1, y + 0.5, 2.0], [x, y + 0.5, 2.0]];
      items.push({ pts: g, rgb: [150, 190, 200], light: li, shade: 1, glass: true });
    }

  // props
  for (const p of map.props) {
    if (p.floor !== f) continue;
    const d = p.def;
    if ((d.x + d.w / 2 - cx) ** 2 + (d.y + d.h / 2 - cy) ** 2 > (R + 2) ** 2) continue;
    const li = lightOf(idx(Math.min(map.W - 1, Math.floor(d.x + d.w / 2)), Math.min(map.H - 1, Math.floor(d.y + d.h / 2))));
    buildProp(map, f, p, li, items, paint);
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

  // doors: lintel above the opening is static, the panel is dynamic
  for (const door of map.doors) {
    if (door.floor !== f) continue;
    if ((door.cx - cx) ** 2 + (door.cy - cy) ** 2 > (R + 1) ** 2) continue;
    const xs = door.def.tiles.map((t) => t[0]);
    const ys = door.def.tiles.map((t) => t[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) + 1;
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys) + 1;
    const li = lightOf(idx(xs[0], ys[0]));
    const kind = door.def.kind;
    const lintelH = kind === "shutter" ? WALL_H - 0.35 : kind === "garage" ? 2.6 : DOOR_H;
    const mid = door.horizontal ? (minY + maxY) / 2 : (minX + maxX) / 2;
    const quad = (z0: number, z1: number, off = 0, a = 0, b = 1): V3[] => {
      const lo = door.horizontal ? minX + (maxX - minX) * a : minY + (maxY - minY) * a;
      const hi = door.horizontal ? minX + (maxX - minX) * b : minY + (maxY - minY) * b;
      return door.horizontal
        ? [
            [lo, mid + off, z0],
            [hi, mid + off, z0],
            [hi, mid + off, z1],
            [lo, mid + off, z1],
          ]
        : [
            [mid + off, lo, z0],
            [mid + off, hi, z0],
            [mid + off, hi, z1],
            [mid + off, lo, z1],
          ];
    };
    const wallRgb = MATERIAL.service;
    const h = kind === "exterior" || kind === "garage" ? FACADE_H : WALL_H;
    items.push({ pts: quad(lintelH, h), rgb: wallRgb, light: li, shade: 0.9 });
    if (kind === "shutter") items.push({ pts: quad(0, lintelH), rgb: [118, 122, 124], light: li, shade: 1, door: door.index, part: "shutter" });
    else if (kind === "vault") items.push({ pts: quad(0, lintelH), rgb: [150, 154, 150], light: li, shade: 1, door: door.index, part: "vault" });
    else {
      const elevator = door.id.includes("elev");
      items.push({
        pts: quad(0, lintelH),
        rgb: door.def.glass ? [150, 190, 200] : elevator ? [150, 154, 156] : kind === "garage" ? [104, 108, 110] : [92, 98, 104],
        light: li,
        shade: 1,
        door: door.index,
        part: "panel",
        glass: !!door.def.glass,
        deco: elevator ? { v: 2, col: "rgba(0,0,0,0.4)" } : kind === "garage" ? { h: [0.2, 0.4, 0.6, 0.8], col: "rgba(0,0,0,0.25)" } : undefined,
      });
      // reader LED beside the door (lock state at a glance)
      if (kind !== "garage") {
        const led: V3[] = door.horizontal
          ? [
              [maxX + 0.05, mid - 0.06, 1.25],
              [maxX + 0.2, mid - 0.06, 1.25],
              [maxX + 0.2, mid - 0.06, 1.4],
              [maxX + 0.05, mid - 0.06, 1.4],
            ]
          : [
              [mid - 0.06, maxY + 0.05, 1.25],
              [mid - 0.06, maxY + 0.2, 1.25],
              [mid - 0.06, maxY + 0.2, 1.4],
              [mid - 0.06, maxY + 0.05, 1.4],
            ];
        items.push({ pts: led, rgb: [255, 80, 70], light: li, shade: 1, door: door.index, part: "led" });
      }
    }
    // emergency exit signs over exits and stair doors stay lit on battery
    if (kind === "exterior" || door.id.includes("stairs")) {
      for (const side of [-1, 1]) {
        const off = side * 0.06;
        const n: [number, number] = door.horizontal ? [0, side] : [side, 0];
        items.push({ pts: quad(2.28, 2.5, off, 0.22, 0.78), rgb: EXIT_GREEN, emit: EXIT_GREEN, glow: 1.6, light: li, shade: 1, n });
      }
    }
  }
  return { floor, ceil, fixtures: fixturesOn(map, f).filter((fx) => inRange(Math.floor(fx.x), Math.floor(fx.y))), seams, paint, items };
}

/** Which side of a prop faces into its room (for screens, chairs, fronts). */
function frontOf(map: GameMap, p: MapProp): [number, number] {
  const d = p.def;
  const room = p.room >= 0 ? map.rooms[p.room] : null;
  const px = d.x + d.w / 2;
  const py = d.y + d.h / 2;
  const tx = room ? room.cx - px : 0;
  const ty = room ? room.cy - py : 1;
  return Math.abs(tx) > Math.abs(ty) ? [Math.sign(tx) || 1, 0] : [0, Math.sign(ty) || 1];
}

/**
 * A quad on the face of box (x, y, w, h) that looks along `dir`, just proud of it,
 * spanning [a0, a1] of the face's width and [z0, z1] in height.
 */
function onFace(x: number, y: number, w: number, h: number, dir: [number, number], a0: number, a1: number, z0: number, z1: number, out = 0.012): V3[] {
  if (dir[1] < 0) {
    const yy = y - out;
    return [[x + w * a0, yy, z0], [x + w * a1, yy, z0], [x + w * a1, yy, z1], [x + w * a0, yy, z1]];
  }
  if (dir[1] > 0) {
    const yy = y + h + out;
    return [[x + w * (1 - a0), yy, z0], [x + w * (1 - a1), yy, z0], [x + w * (1 - a1), yy, z1], [x + w * (1 - a0), yy, z1]];
  }
  if (dir[0] < 0) {
    const xx = x - out;
    return [[xx, y + h * (1 - a0), z0], [xx, y + h * (1 - a1), z0], [xx, y + h * (1 - a1), z1], [xx, y + h * (1 - a0), z1]];
  }
  const xx = x + w + out;
  return [[xx, y + h * a0, z0], [xx, y + h * a1, z0], [xx, y + h * a1, z1], [xx, y + h * a0, z1]];
}

function buildProp(map: GameMap, f: FloorId, p: MapProp, li: number, items: Face[], paint: number[]) {
  const d = p.def;
  const rgb = PROP_RGB[d.type] ?? [100, 100, 100];
  const H = p.spec.height;
  const fr = frontOf(map, p);
  const panel = (pts: V3[], emit: RGB, glow = 0, blink?: number) => items.push({ pts, rgb: emit, emit, glow, blink, light: li, shade: 1, n: [fr[0], fr[1]] });
  switch (d.type) {
    case "stairs": {
      // nosings across the flight
      const alongY = d.h >= d.w;
      const len = alongY ? d.h : d.w;
      for (let s = 0.35; s < len; s += 0.35)
        if (alongY) paint.push(d.x + 0.1, d.y + s, d.x + d.w - 0.1, d.y + s);
        else paint.push(d.x + s, d.y + 0.1, d.x + s, d.y + d.h - 0.1);
      return;
    }
    case "pull": {
      // fire pull station on the nearest wall
      const fl = map.floors[f];
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
        if (fl.tile[idx(d.x + dx, d.y + dy)] !== T_WALL) continue;
        const wx = dx < 0 ? d.x + 0.02 : dx > 0 ? d.x + 0.86 : d.x + 0.4;
        const wy = dy < 0 ? d.y + 0.02 : dy > 0 ? d.y + 0.86 : d.y + 0.4;
        pushBox(items, wx, wy, dx ? 0.12 : 0.2, dy ? 0.12 : 0.2, 1.4, [200, 40, 36], li, 1.15);
        break;
      }
      return;
    }
    case "desk":
    case "reception":
    case "console": {
      pushBox(items, d.x + 0.06, d.y + 0.06, d.w - 0.12, d.h - 0.12, H, rgb, li);
      // monitors at the back, facing the room; a chair in front
      const n = d.type === "console" ? Math.max(2, Math.round(Math.max(d.w, d.h) * 0.9)) : Math.max(1, Math.round(Math.max(d.w, d.h) / 2));
      const alongX = fr[1] !== 0;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const mx = alongX ? d.x + d.w * t - 0.28 : fr[0] > 0 ? d.x + 0.15 : d.x + d.w - 0.27;
        const my = alongX ? (fr[1] > 0 ? d.y + 0.15 : d.y + d.h - 0.27) : d.y + d.h * t - 0.28;
        const mw = alongX ? 0.56 : 0.12;
        const mh = alongX ? 0.12 : 0.56;
        pushBox(items, mx, my, mw, mh, H + 0.42, [30, 32, 36], li, H + 0.05);
        const scr: RGB = d.type === "console" ? [130, 190, 150] : SCREEN;
        panel(onFace(mx, my, mw, mh, fr, 0.08, 0.92, H + 0.1, H + 0.38), scr, 1.4);
      }
      const chairs = d.type === "console" ? 2 : 1;
      for (let k = 0; k < chairs; k++) {
        const t = (k + 0.5) / chairs;
        const ox = fr[1] !== 0 ? d.x + d.w * t - 0.22 : fr[0] > 0 ? d.x + d.w + 0.1 : d.x - 0.55;
        const oy = fr[1] !== 0 ? (fr[1] > 0 ? d.y + d.h + 0.1 : d.y - 0.55) : d.y + d.h * t - 0.22;
        pushBox(items, ox + 0.18, oy + 0.18, 0.09, 0.09, 0.4, [24, 25, 28], li);
        pushBox(items, ox, oy, 0.45, 0.45, 0.5, [40, 42, 50], li, 0.4);
        // backrest on the side away from the desk
        const bx = fr[0] > 0 ? ox + 0.37 : fr[0] < 0 ? ox : ox;
        const by = fr[1] > 0 ? oy + 0.37 : fr[1] < 0 ? oy : oy;
        pushBox(items, bx, by, fr[0] ? 0.08 : 0.45, fr[1] ? 0.08 : 0.45, 1.0, [40, 42, 50], li, 0.5);
      }
      return;
    }
    case "shelf":
      pushBox(items, d.x + 0.06, d.y + 0.06, d.w - 0.12, d.h - 0.12, H, rgb, li, 0, { h: [0.25, 0.5, 0.75], v: Math.max(1, Math.round(Math.max(d.w, d.h))), col: "rgba(0,0,0,0.35)" });
      return;
    case "lockers":
      pushBox(items, d.x + 0.06, d.y + 0.06, d.w - 0.12, d.h - 0.12, H, rgb, li, 0, { v: Math.max(2, Math.round(Math.max(d.w, d.h) / 0.4)), h: [0.55], col: "rgba(0,0,0,0.4)" });
      return;
    case "cabinet":
      pushBox(items, d.x + 0.08, d.y + 0.08, d.w - 0.16, d.h - 0.16, H, rgb, li, 0, { h: [0.33, 0.66], v: Math.max(1, Math.round(Math.max(d.w, d.h))), col: "rgba(0,0,0,0.38)" });
      return;
    case "deposit":
      pushBox(items, d.x + 0.04, d.y + 0.04, d.w - 0.08, d.h - 0.08, H, rgb, li, 0, { h: [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875], v: Math.max(3, Math.round(Math.max(d.w, d.h) * 3)), col: "rgba(40,30,10,0.45)" });
      return;
    case "rack":
    case "nvr":
    case "telecom":
    case "datacore": {
      const rows = d.type === "datacore" ? 4 : 7;
      pushBox(items, d.x + 0.08, d.y + 0.08, d.w - 0.16, d.h - 0.16, H, rgb, li, 0, { h: [0.97], col: "rgba(255,255,255,0.08)" });
      // status lights on both long faces
      const sides: [number, number][] = d.w >= d.h ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]];
      for (const s of sides)
        items.push({ pts: onFace(d.x + 0.08, d.y + 0.08, d.w - 0.16, d.h - 0.16, s, 0.08, 0.92, 0.15, H - 0.15), rgb: [20, 22, 26], light: li, shade: 1, n: [s[0], s[1]], deco: { leds: rows } });
      return;
    }
    case "atm":
    case "kiosk": {
      pushBox(items, d.x + 0.12, d.y + 0.12, d.w - 0.24, d.h - 0.24, H, rgb, li);
      const z0 = d.type === "atm" ? 1.05 : 0.6;
      const z1 = d.type === "atm" ? 1.4 : 0.92;
      panel(onFace(d.x + 0.12, d.y + 0.12, d.w - 0.24, d.h - 0.24, fr, 0.2, 0.8, z0, z1), d.type === "atm" ? [90, 200, 170] : SCREEN, 1.6);
      return;
    }
    case "plant":
      pushBox(items, d.x + 0.3, d.y + 0.3, d.w - 0.6, d.h - 0.6, 0.45, [86, 70, 58], li);
      items.push({ pts: [[d.x + d.w / 2, d.y + d.h / 2, 0.9]], ball: { c: [d.x + d.w / 2, d.y + d.h / 2, 0.92], r: 0.42 }, rgb, light: li, shade: 1 });
      return;
    case "bench":
      pushBox(items, d.x + 0.08, d.y + 0.2, d.w - 0.16, d.h - 0.4, H, rgb, li, 0.3);
      return;
    case "sofa": {
      pushBox(items, d.x + 0.06, d.y + 0.06, d.w - 0.12, d.h - 0.12, 0.42, rgb, li);
      // backrest along the side away from the room
      const back: [number, number] = [-fr[0], -fr[1]];
      const bx = back[0] < 0 ? d.x + 0.06 : back[0] > 0 ? d.x + d.w - 0.3 : d.x + 0.06;
      const by = back[1] < 0 ? d.y + 0.06 : back[1] > 0 ? d.y + d.h - 0.3 : d.y + 0.06;
      pushBox(items, bx, by, back[0] ? 0.24 : d.w - 0.12, back[1] ? 0.24 : d.h - 0.12, H, [rgb[0] * 0.85, rgb[1] * 0.85, rgb[2] * 0.85], li);
      return;
    }
    case "safe":
      pushBox(items, d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, H, rgb, li);
      items.push({ pts: onFace(d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, fr, 0.08, 0.92, 0.08, H - 0.08), rgb: [60, 64, 68], light: li, shade: 1, n: [fr[0], fr[1]], deco: { dial: true, col: "rgba(200,200,190,0.5)" } });
      return;
    case "loot":
      // cash cages: wrapped bundles behind mesh
      pushBox(items, d.x + 0.08, d.y + 0.08, d.w - 0.16, d.h - 0.16, H, rgb, li, 0, { h: [0.2, 0.4, 0.6, 0.8], v: 4, col: "rgba(20,30,20,0.4)" });
      return;
    case "generator":
      pushBox(items, d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, H, rgb, li, 0, { h: [0.12, 0.88], v: Math.max(2, Math.round(Math.max(d.w, d.h) * 1.5)), col: "rgba(0,0,0,0.4)" });
      panel(onFace(d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, fr, 0.4, 0.6, 1.2, 1.45), [255, 180, 60], 0.8, 0.5);
      return;
    case "panel":
      pushBox(items, d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, H, rgb, li, 0, { v: 2, h: [0.1, 0.9], col: "rgba(0,0,0,0.35)" });
      return;
    case "car":
    case "van": {
      const paintRgb = d.type === "van" ? rgb : CAR_PAINT[Math.floor(hash(d.x, d.y) * CAR_PAINT.length)];
      pushBox(items, d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, d.type === "van" ? 1.0 : 0.75, paintRgb, li, 0.18);
      pushBox(items, d.x + 0.18, d.y + 0.35, d.w - 0.36, d.h - 0.7, H, [34, 40, 50], li, d.type === "van" ? 1.0 : 0.75, { h: [0.92], col: "rgba(255,255,255,0.12)" });
      // bay lines either side
      if (d.h >= d.w) paint.push(d.x - 0.15, d.y - 0.1, d.x - 0.15, d.y + d.h + 0.1, d.x + d.w + 0.15, d.y - 0.1, d.x + d.w + 0.15, d.y + d.h + 0.1);
      else paint.push(d.x - 0.1, d.y - 0.15, d.x + d.w + 0.1, d.y - 0.15, d.x - 0.1, d.y + d.h + 0.15, d.x + d.w + 0.1, d.y + d.h + 0.15);
      return;
    }
    default: {
      if (H <= 0) return;
      const inset = d.type === "pillar" ? 0.15 : 0.06;
      pushBox(items, d.x + inset, d.y + inset, d.w - inset * 2, d.h - inset * 2, H, rgb, li, 0, d.type === "pillar" ? { h: [0.04, 0.96], col: "rgba(0,0,0,0.2)" } : undefined);
    }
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
interface Proj {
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

function toCam(p: Proj, x: number, y: number, z: number): [number, number, number] {
  const dx = x - p.cx;
  const dy = y - p.cy;
  const dz = z - p.cz;
  const fw = dx * p.cosY + dy * p.sinY;
  const rt = -dx * p.sinY + dy * p.cosY;
  return [rt, fw * p.sinP + dz * p.cosP, fw * p.cosP - dz * p.sinP];
}

/** Project a polygon: camera-space near clip, then perspective divide. */
function projectPoly(p: Proj, pts: V3[], out: number[]): number {
  const cam: [number, number, number][] = pts.map((q) => toCam(p, q[0], q[1], q[2]));
  let anyFront = false;
  for (const c of cam) if (c[2] > NEAR) anyFront = true;
  if (!anyFront) return 0;
  const clipped: [number, number, number][] = [];
  for (let i = 0; i < cam.length; i++) {
    const a = cam[i];
    const b = cam[(i + 1) % cam.length];
    const ina = a[2] > NEAR;
    const inb = b[2] > NEAR;
    if (ina) clipped.push(a);
    if (ina !== inb) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
    }
  }
  let n = 0;
  let depth = 0;
  for (const c of clipped) {
    out[n * 2] = p.W / 2 + (c[0] / c[2]) * p.F;
    out[n * 2 + 1] = p.H / 2 - (c[1] / c[2]) * p.F;
    depth += c[2];
    n++;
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
    s += Math.hypot(dx, dy);
  }
  return s / f.pts.length;
}

const sceneCache = new Map<string, Scene>();

function sceneFor(map: GameMap, id: string, cam: FeedInput["cam"]): Scene {
  // robots move, so their scenes are keyed by a coarse position
  const key = map.cameraById.has(id) ? id : `${id}:${cam.f}:${Math.round(cam.x / 3)}:${Math.round(cam.y / 3)}`;
  let s = sceneCache.get(key);
  if (!s) {
    s = buildScene(map, cam.f, cam.x, cam.y, cam.range + (map.cameraById.has(id) ? 0 : 4));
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
const AMBIENT = 0.06;

function shadeColor(rgb: RGB, level: number, shade: number, fog: number, mode: CameraMode): string {
  const lit = Math.min(1.25, AMBIENT + level) * shade * fog;
  if (mode === "nv") {
    const lum = (0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255;
    const v = Math.min(1, (0.2 + Math.min(1, level) * 0.9) * lum * shade * fog * 1.8 + 0.03);
    return `rgb(${(v * 110) | 0},${(v * 255) | 0},${(v * 130) | 0})`;
  }
  if (mode === "thermal") {
    const v = (0.16 + 0.06 * shade) * fog;
    return `rgb(${(v * 120) | 0},${(v * 70) | 0},${(v * 210) | 0})`;
  }
  return `rgb(${Math.min(255, rgb[0] * lit) | 0},${Math.min(255, rgb[1] * lit) | 0},${Math.min(255, rgb[2] * lit) | 0})`;
}

function emitColor(rgb: RGB, mode: CameraMode, k: number): string {
  if (mode === "nv") {
    const lum = Math.min(1, ((0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255) * 1.4) * k;
    return `rgb(${(lum * 190) | 0},${(lum * 255) | 0},${(lum * 200) | 0})`;
  }
  if (mode === "thermal") return `rgb(${(70 * k) | 0},${(40 * k) | 0},${(140 * k) | 0})`;
  return `rgb(${(rgb[0] * k) | 0},${(rgb[1] * k) | 0},${(rgb[2] * k) | 0})`;
}

function lightLevel(map: GameMap, lights: ArrayLike<number>, li: number): number {
  if (li < 0) return 0.03;
  const L = map.lights[li];
  if (L && L.fixedLevel !== null) return L.fixedLevel;
  return lights[li] ?? 0;
}

/** Brownouts make fixtures stutter; full power is steady. */
function flicker(level: number, phase: number, time: number): number {
  if (level <= 0.02 || level >= 0.75) return level;
  const s = Math.sin(time * (23 + phase * 17) + phase * 40) + Math.sin(time * (7 + phase * 5));
  return s > 1.3 ? level * 0.25 : level;
}

// ------------------------------------------------------------------ main entry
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
  const fogOf = (d: number) => Math.max(0.35, 1 - (d / (c.range + 4)) * 0.6);
  const outdoorCam = !!map.cameraById.get(input.id)?.def.outdoor;
  const detail = input.large || W >= 260;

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

  // pools of light under every fixture that is on
  if (mode !== "thermal") drawLightPools(ctx, p, map, input, scene);

  // ceiling, then the fixtures in it (an outdoor camera mounted higher sees neither)
  if (p.cz < WALL_H) for (const f of scene.ceil) fillFace(ctx, p, map, f, input, fogOf(faceDepth(p, f)));
  drawFixtures(ctx, p, map, input, scene);

  // collect drawables
  type Drawable = { d: number; face?: Face; actor?: FeedActor };
  const list: Drawable[] = [];
  for (const f of scene.items) {
    // back-face culling for one-sided faces
    if (f.n) {
      const q = f.pts[0];
      const mx = (q[0] + f.pts[1][0]) / 2;
      const my = (q[1] + f.pts[1][1]) / 2;
      if ((p.cx - mx) * f.n[0] + (p.cy - my) * f.n[1] <= 0) continue;
    } else if (f.top !== undefined && p.cz <= f.top) continue;
    if (f.door !== undefined) {
      const dv = input.doors[f.door];
      if (!dv) continue;
      if (f.part === "panel" && dv.open) continue;
      if (f.part === "shutter" && !dv.down && !dv.moving) continue;
      if (f.part === "vault" && dv.vaultOpen) continue;
    }
    list.push({ d: faceDepth(p, f), face: f });
  }
  for (const a of input.actors) {
    if (a.f !== c.f) continue;
    const dd = Math.hypot(a.x - c.x, a.y - c.y);
    list.push({ d: dd - 0.05, actor: a });
  }
  list.sort((a, b) => b.d - a.d);

  for (const it of list) {
    if (it.face) drawFace(ctx, p, map, it.face, input, fogOf(it.d), it.d, detail);
    else if (it.actor) {
      const box = drawActor(ctx, p, map, it.actor, input, fogOf(it.d));
      if (box) hits.push(box);
    }
  }

  // camera artefacts
  post(ctx, W, H, input);
  // tags drawn above the noise so they stay legible
  for (const h of hits) {
    const a = input.actors.find((x) => x.id === h.id)!;
    if (a.tagged || input.hover === a.id) drawTag(ctx, h, a, input);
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
  ctx.fillStyle = shadeColor(f.rgb, lightLevel(map, input.lights, f.light), f.shade, fog, input.mode);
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

function drawFace(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, f: Face, input: FeedInput, fog: number, depth: number, detail: boolean) {
  if (f.ball) {
    drawBall(ctx, p, map, f, input, fog);
    return;
  }
  const n = projectPoly(p, f.pts, polyBuf);
  if (n < 3) return;
  let level = lightLevel(map, input.lights, f.light);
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
  } else {
    if (f.part === "shutter") level *= 0.95;
    ctx.fillStyle = shadeColor(f.rgb, level, f.shade, fog, mode);
  }
  tracePoly(ctx, n);
  ctx.fill();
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
  if (f.part === "vault") {
    const cxs = (polyBuf[0] + polyBuf[2] + polyBuf[4] + polyBuf[6]) / 4;
    const cys = (polyBuf[1] + polyBuf[3] + polyBuf[5] + polyBuf[7]) / 4;
    const r = Math.abs(polyBuf[2] - polyBuf[0]) * 0.22;
    ctx.strokeStyle = mode === "normal" ? "rgba(40,40,40,0.6)" : "rgba(0,0,0,0.4)";
    ctx.lineWidth = Math.max(1, r * 0.15);
    ctx.beginPath();
    ctx.arc(cxs, cys, r, 0, Math.PI * 2);
    ctx.stroke();
    // locking bolts
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cxs + Math.cos(a) * r * 0.35, cys + Math.sin(a) * r * 0.35);
      ctx.lineTo(cxs + Math.cos(a) * r * 0.85, cys + Math.sin(a) * r * 0.85);
      ctx.stroke();
    }
  }
  if (f.part === "panel" && f.door !== undefined && input.doors[f.door]?.forced) crack(ctx, n);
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
  const r = Math.max(3, (maxX - minX) * size);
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
  ctx.fillStyle = shadeColor(f.rgb, level, 0.85, fog, input.mode);
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.9, 0, 0, Math.PI * 2);
  ctx.fill();
  if (input.mode === "normal" && r > 4) {
    // leaf clumps
    ctx.fillStyle = shadeColor(f.rgb, level, 1.15, fog, input.mode);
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

/** An elliptical glow over the projected footprint of a disc on the floor. */
function floorGlow(ctx: CanvasRenderingContext2D, p: Proj, x: number, y: number, r: number, color: string, alpha: number) {
  const pts: V3[] = circle12.map(([cx, cy]) => [x + cx * r, y + cy * r, 0.01]);
  const n = projectPoly(p, pts, polyBuf);
  if (n < 3) return;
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
    floorGlow(ctx, p, fx.x, fx.y, fx.outdoor ? 5.5 : 2.4, col, Math.min(0.32, level * (fx.outdoor ? 0.5 : 0.2)) * (nv ? 0.6 : 1));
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
      const n = projectPoly(p, fx.panel, polyBuf);
      if (n < 3) continue;
      const on = level >= 0.05;
      ctx.fillStyle = on ? emitColor([255, 250, 232], mode, Math.min(1, 0.45 + level * 0.6)) : mode === "nv" ? "#1d3a22" : "#2a2c2e";
      tracePoly(ctx, n);
      ctx.fill();
      if (on) glowAt(ctx, n, [255, 246, 220], 1.1 * Math.min(1, level), mode);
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

function drawActor(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, a: FeedActor, input: FeedInput, fog: number): HitBox | null {
  const foot = toCam(p, a.x, a.y, 0);
  if (foot[2] < NEAR + 0.2) return null;
  const isRobot = a.kind === "robot";
  const crouch = !isRobot && a.look === "crew" && !a.running && a.moving === false ? 0.92 : 1;
  const height = isRobot ? 0.6 : 1.74 * crouch;
  const head = toCam(p, a.x, a.y, height);
  const sx = p.W / 2 + (foot[0] / foot[2]) * p.F;
  const sy = p.H / 2 - (foot[1] / foot[2]) * p.F;
  const hy = p.H / 2 - (head[1] / head[2]) * p.F;
  const hpx = sy - hy;
  if (hpx < 2) return null;
  const wpx = hpx * (isRobot ? 1.0 : 0.3);
  const x = sx - wpx / 2;
  const mode = input.mode;
  const tile = map.floors[a.f].light[idx(Math.floor(a.x), Math.floor(a.y))];
  const L = lightLevel(map, input.lights, tile);
  const t = input.time * (a.running ? 14 : 8) + a.x * 3;
  const bob = a.moving ? Math.sin(t) * hpx * 0.012 : 0;
  const y = hy + bob;

  // contact shadow
  if (mode !== "thermal") {
    const pts: V3[] = circle12.map(([cx, cy]) => [a.x + cx * (isRobot ? 0.4 : 0.3), a.y + cy * (isRobot ? 0.4 : 0.3), 0.01]);
    const n = projectPoly(p, pts, polyBuf);
    if (n >= 3) {
      ctx.fillStyle = `rgba(0,0,0,${(0.22 + Math.min(1, L) * 0.25) * fog})`;
      tracePoly(ctx, n);
      ctx.fill();
    }
  }

  const paint = (rgb: RGB, extra = 1) => {
    if (mode === "thermal") {
      const hot = isRobot ? 0.62 : 1;
      const v = hot * extra;
      return `rgb(${(255 * v) | 0},${(200 * v * v) | 0},${(90 * v * v * v) | 0})`;
    }
    if (mode === "nv") {
      const lum = (0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255;
      const v = Math.min(1, (0.25 + Math.min(1, L) * 0.85) * (lum * 1.6 + 0.12) * fog * extra);
      return `rgb(${(v * 110) | 0},${(v * 255) | 0},${(v * 130) | 0})`;
    }
    const lit = Math.min(1.2, AMBIENT + L) * fog * extra;
    return `rgb(${Math.min(255, rgb[0] * lit) | 0},${Math.min(255, rgb[1] * lit) | 0},${Math.min(255, rgb[2] * lit) | 0})`;
  };

  if (isRobot) {
    ctx.fillStyle = paint([210, 206, 190]);
    roundRect(ctx, x, y + hpx * 0.25, wpx, hpx * 0.75, wpx * 0.18);
    ctx.fill();
    ctx.fillStyle = paint([60, 64, 70]);
    ctx.fillRect(x + wpx * 0.12, y + hpx * 0.4, wpx * 0.76, hpx * 0.14);
    ctx.fillStyle = mode === "thermal" ? paint([0, 0, 0], 0.8) : Math.floor(input.time * 2) % 2 ? "#ffb547" : "#7a5a20";
    ctx.beginPath();
    ctx.arc(sx, y + hpx * 0.22, Math.max(1, wpx * 0.08), 0, Math.PI * 2);
    ctx.fill();
  } else {
    const look = LOOK_RGB[a.look] ?? LOOK_RGB.crew;
    const swing = a.moving ? Math.sin(t) : 0;
    // legs
    const stride = swing * wpx * 0.12;
    ctx.fillStyle = paint(look.legs);
    ctx.fillRect(x + wpx * 0.18 + stride, y + hpx * 0.55, wpx * 0.26, hpx * 0.45);
    ctx.fillRect(x + wpx * 0.56 - stride, y + hpx * 0.55, wpx * 0.26, hpx * 0.45);
    // arms swing against the legs
    ctx.fillStyle = paint(look.body, 0.85);
    ctx.fillRect(x - wpx * 0.04 - stride * 0.6, y + hpx * 0.2, wpx * 0.16, hpx * 0.36);
    ctx.fillRect(x + wpx * 0.88 + stride * 0.6, y + hpx * 0.2, wpx * 0.16, hpx * 0.36);
    // torso
    ctx.fillStyle = paint(look.body);
    roundRect(ctx, x + wpx * 0.06, y + hpx * 0.17, wpx * 0.88, hpx * 0.42, wpx * 0.2);
    ctx.fill();
    if (look.accent && mode === "normal") {
      ctx.fillStyle = paint(look.accent, 1.1);
      if (a.look === "police") ctx.fillRect(x + wpx * 0.06, y + hpx * 0.34, wpx * 0.88, hpx * 0.06);
      else ctx.fillRect(x + wpx * 0.44, y + hpx * 0.2, wpx * 0.12, hpx * 0.18);
    }
    // facing: the lit shoulder turns with the body
    const rel = Math.sin(a.facing - input.cam.yaw);
    ctx.fillStyle = paint(look.body, 1.25);
    ctx.fillRect(x + wpx * (0.5 + rel * 0.3) - wpx * 0.08, y + hpx * 0.2, wpx * 0.16, hpx * 0.3);
    // head
    ctx.fillStyle = paint(look.head);
    ctx.beginPath();
    ctx.arc(sx + rel * wpx * 0.08, y + hpx * 0.09, wpx * 0.26, 0, Math.PI * 2);
    ctx.fill();
    if (a.look === "police") {
      ctx.fillStyle = paint([20, 26, 50]);
      ctx.fillRect(sx - wpx * 0.28 + rel * wpx * 0.08, y - hpx * 0.02, wpx * 0.56, hpx * 0.06);
    }
    // bags: heavy duffels hanging at the hip
    const bags = Math.min(2, a.loot ?? 0);
    for (let k = 0; k < bags; k++) {
      const side = k === 0 ? 1 : -1;
      ctx.fillStyle = paint([58, 60, 52], 0.9);
      roundRect(ctx, sx + side * wpx * 0.42 - wpx * 0.22, y + hpx * 0.42 + Math.abs(swing) * hpx * 0.02, wpx * 0.44, hpx * 0.2, wpx * 0.08);
      ctx.fill();
    }
    if (a.flashlight && mode !== "thermal") {
      const fx = sx + rel * wpx * 0.4;
      const g = ctx.createRadialGradient(fx, y + hpx * 0.4, 0, fx, y + hpx * 0.4, wpx * 0.9);
      g.addColorStop(0, "rgba(255,250,220,0.95)");
      g.addColorStop(1, "rgba(255,250,220,0)");
      ctx.fillStyle = g;
      ctx.fillRect(fx - wpx, y, wpx * 2, hpx * 0.8);
    }
  }
  return { id: a.id, x, y, w: wpx, h: hpx };
}

function drawTag(ctx: CanvasRenderingContext2D, h: HitBox, a: FeedActor, input: FeedInput) {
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
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(x, y - (input.large ? 16 : 12), tw, input.large ? 15 : 11);
  ctx.fillStyle = col;
  ctx.fillText(label, x + 3, y - (input.large ? 5 : 3));
  if (a.busy && a.tagged) {
    const t = a.busy.toUpperCase();
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    const bw = ctx.measureText(t).width + 6;
    ctx.fillRect(x, y + hh + 2, bw, input.large ? 15 : 11);
    ctx.fillStyle = "#ffb547";
    ctx.fillText(t, x + 3, y + hh + (input.large ? 13 : 10));
  }
}

function post(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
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

function osd(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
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
  const modeLabel = input.mode === "nv" ? "IR" : input.mode === "thermal" ? "THERM" : "DAY/NIGHT";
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

function drawDead(ctx: CanvasRenderingContext2D, W: number, H: number, input: FeedInput) {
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

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Floor index lookups for the schematic and HUD share these. */
export function lightAtTile(map: GameMap, lights: ArrayLike<number>, f: FloorId, x: number, y: number): number {
  return lightLevel(map, lights, map.floors[f].light[Math.floor(y) * GRID_W + Math.floor(x)]);
}
