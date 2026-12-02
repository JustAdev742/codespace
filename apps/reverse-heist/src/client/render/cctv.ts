// CCTV feed renderer.
//
// Each feed is a real perspective view of the simulated building from that
// camera's position, height, pan and field of view: the same walls, doors,
// props, light levels and people the simulation uses. Nothing is staged for
// the camera. Geometry is built once per camera, then every frame it is
// projected, near-clipped and painted back to front on a small canvas, and
// the picture is finished with the camera's own artefacts (night vision gain,
// thermal palette, interference, compression noise, scanlines, OSD).

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, T_WALL, type GameMap } from "../../sim/map/build";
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
  /** cached depth for sorting */
  d?: number;
}

interface Scene {
  floor: Face[];
  items: Face[];
}

const WALL_H = 3.0;
const FACADE_H = 6.5;
const DOOR_H = 2.2;
const NEAR = 0.18;

const MATERIAL: Record<string, RGB> = {
  marble: [186, 178, 162],
  carpet: [78, 84, 102],
  vinyl: [112, 118, 112],
  concrete: [108, 108, 104],
  steel: [124, 128, 130],
  asphalt: [74, 76, 80],
  street: [62, 63, 67],
  plaster: [150, 146, 136],
  service: [112, 113, 108],
  facade: [78, 80, 86],
  counter: [96, 74, 58],
};

const ROOM_FLOOR: Record<string, string> = {
  hall: "marble",
  vestibule: "marble",
  reception: "marble",
  teller: "marble",
  loans: "carpet",
  accounts: "carpet",
  manager: "carpet",
  records: "carpet",
  security: "vinyl",
  staff: "vinyl",
  vault_entry: "steel",
  vault: "steel",
  parking: "asphalt",
};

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

const LOOK_RGB: Record<string, { body: RGB; legs: RGB; head: RGB; accent?: RGB }> = {
  crew: { body: [34, 36, 40], legs: [26, 27, 30], head: [30, 30, 33] },
  staff_cleaner: { body: [52, 112, 128], legs: [44, 54, 70], head: [168, 128, 104], accent: [220, 220, 210] },
  staff_it: { body: [140, 146, 150], legs: [52, 58, 74], head: [150, 112, 90], accent: [60, 120, 200] },
  staff_manager: { body: [44, 52, 80], legs: [36, 40, 56], head: [176, 136, 112], accent: [220, 220, 220] },
  police: { body: [30, 42, 78], legs: [26, 30, 46], head: [164, 124, 100], accent: [214, 226, 60] },
};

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

// ------------------------------------------------------------------ geometry
function buildScene(map: GameMap, f: FloorId, cx: number, cy: number, range: number): Scene {
  const fl = map.floors[f];
  const R = range + 3;
  const x0 = Math.max(0, Math.floor(cx - R));
  const x1 = Math.min(map.W - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R));
  const y1 = Math.min(map.H - 1, Math.ceil(cy + R));
  const floor: Face[] = [];
  const items: Face[] = [];
  const open = (t: number) => t === T_FLOOR || t === T_DOOR || t === T_OUTDOOR || t === T_COUNTER;
  const inRange = (x: number, y: number) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= R * R;

  // floor runs: consecutive tiles in a row with the same material and light
  for (let y = y0; y <= y1; y++) {
    let runStart = -1;
    let key = "";
    let rgb: RGB = MATERIAL.concrete;
    let light = -1;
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
      const room = fl.room[i] >= 0 ? map.rooms[fl.room[i]].id : null;
      const mat = roomFloorMaterial(room, t === T_OUTDOOR);
      const l = fl.light[i];
      const k = `${mat}:${l}`;
      if (k !== key) {
        flush(x);
        runStart = x;
        key = k;
        rgb = MATERIAL[mat];
        light = l;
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
        const room = fl.room[i] >= 0 ? map.rooms[fl.room[i]] : null;
        const rgb = outdoorSide ? MATERIAL.facade : room && ROOM_FLOOR[room.id] ? MATERIAL.plaster : MATERIAL.service;
        // the face sits on the shared edge, facing into the open tile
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
        items.push({
          pts: [
            [a[0], a[1], 0],
            [b[0], b[1], 0],
            [b[0], b[1], h],
            [a[0], a[1], h],
          ],
          rgb,
          light: fl.light[i],
          shade,
          n: [-dx, -dy],
        });
        // a skirting line reads as depth on dark footage
        items.push({
          pts: [
            [a[0], a[1], 0],
            [b[0], b[1], 0],
            [b[0], b[1], 0.12],
            [a[0], a[1], 0.12],
          ],
          rgb: [rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.55],
          light: fl.light[i],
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
      pushBox(items, x + 0.1, y + 0.05, 0.8, 0.9, 1.05, MATERIAL.counter, fl.light[i]);
    }

  // props
  for (const p of map.props) {
    if (p.floor !== f || p.spec.height <= 0) continue;
    const d = p.def;
    if ((d.x + d.w / 2 - cx) ** 2 + (d.y + d.h / 2 - cy) ** 2 > (R + 2) ** 2) continue;
    const li = fl.light[idx(Math.min(map.W - 1, Math.floor(d.x + d.w / 2)), Math.min(map.H - 1, Math.floor(d.y + d.h / 2)))];
    const rgb = PROP_RGB[d.type] ?? [100, 100, 100];
    const inset = d.type === "pillar" ? 0.15 : 0.06;
    if (d.type === "car" || d.type === "van") {
      pushBox(items, d.x + 0.1, d.y + 0.1, d.w - 0.2, d.h - 0.2, d.type === "van" ? 1.0 : 0.75, rgb, li);
      pushBox(items, d.x + 0.25, d.y + 0.35, d.w - 0.5, d.h - 0.7, p.spec.height, [rgb[0] * 0.6, rgb[1] * 0.65, rgb[2] * 0.75], li, 0.75);
    } else pushBox(items, d.x + inset, d.y + inset, d.w - inset * 2, d.h - inset * 2, p.spec.height, rgb, li);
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
    const li = fl.light[idx(xs[0], ys[0])];
    const kind = door.def.kind;
    const lintelH = kind === "shutter" ? WALL_H - 0.35 : kind === "garage" ? 2.6 : DOOR_H;
    const mid = door.horizontal ? (minY + maxY) / 2 : (minX + maxX) / 2;
    const quad = (z0: number, z1: number, off = 0): V3[] =>
      door.horizontal
        ? [
            [minX, mid + off, z0],
            [maxX, mid + off, z0],
            [maxX, mid + off, z1],
            [minX, mid + off, z1],
          ]
        : [
            [mid + off, minY, z0],
            [mid + off, maxY, z0],
            [mid + off, maxY, z1],
            [mid + off, minY, z1],
          ];
    const wallRgb = MATERIAL.service;
    const h = kind === "exterior" || kind === "garage" ? FACADE_H : WALL_H;
    items.push({ pts: quad(lintelH, h), rgb: wallRgb, light: li, shade: 0.9 });
    if (kind === "shutter") items.push({ pts: quad(0, lintelH), rgb: [118, 122, 124], light: li, shade: 1, door: door.index, part: "shutter" });
    else if (kind === "vault") items.push({ pts: quad(0, lintelH), rgb: [150, 154, 150], light: li, shade: 1, door: door.index, part: "vault" });
    else {
      items.push({
        pts: quad(0, lintelH),
        rgb: door.def.glass ? [150, 190, 200] : kind === "garage" ? [104, 108, 110] : [92, 98, 104],
        light: li,
        shade: 1,
        door: door.index,
        part: "panel",
        glass: !!door.def.glass,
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
  }
  return { floor, items };
}

function pushBox(items: Face[], x: number, y: number, w: number, h: number, z: number, rgb: RGB, light: number, z0 = 0) {
  const x2 = x + w;
  const y2 = y + h;
  items.push({ pts: [[x, y, z0], [x2, y, z0], [x2, y, z], [x, y, z]], rgb, light, shade: 0.86, n: [0, -1] });
  items.push({ pts: [[x2, y2, z0], [x, y2, z0], [x, y2, z], [x2, y2, z]], rgb, light, shade: 1, n: [0, 1] });
  items.push({ pts: [[x, y2, z0], [x, y, z0], [x, y, z], [x, y2, z]], rgb, light, shade: 0.78, n: [-1, 0] });
  items.push({ pts: [[x2, y, z0], [x2, y2, z0], [x2, y2, z], [x2, y, z]], rgb, light, shade: 0.92, n: [1, 0] });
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
    c.width = 192;
    c.height = 108;
    const g = c.getContext("2d")!;
    const img = g.createImageData(c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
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
function shadeColor(rgb: RGB, level: number, shade: number, fog: number, mode: CameraMode): string {
  const lit = Math.min(1.25, 0.035 + level) * shade * fog;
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

function lightLevel(map: GameMap, lights: ArrayLike<number>, li: number): number {
  if (li < 0) return 0.03;
  const L = map.lights[li];
  if (L && L.fixedLevel !== null) return L.fixedLevel;
  return lights[li] ?? 0;
}

// ------------------------------------------------------------------ main entry
const polyBuf = new Array<number>(80).fill(0);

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

  // sky/ceiling: the top of the frame is the ceiling void
  ctx.fillStyle = mode === "nv" ? "#061208" : mode === "thermal" ? "#0b0818" : "#0b0c0d";
  ctx.fillRect(0, 0, W, H);

  // floor
  for (const f of scene.floor) {
    const n = projectPoly(p, f.pts, polyBuf);
    if (n < 3) continue;
    const d = faceDepth(p, f);
    ctx.fillStyle = shadeColor(f.rgb, lightLevel(map, input.lights, f.light), f.shade, fogOf(d), mode);
    ctx.beginPath();
    ctx.moveTo(polyBuf[0], polyBuf[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(polyBuf[i * 2], polyBuf[i * 2 + 1]);
    ctx.closePath();
    ctx.fill();
  }

  // light pools under fixtures and flashlight beams (normal mode only)
  if (mode === "normal") drawLightPools(ctx, p, map, input);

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
    if (it.face) drawFace(ctx, p, map, it.face, input, fogOf(it.d), it.d);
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

function drawFace(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, f: Face, input: FeedInput, fog: number, depth: number) {
  const n = projectPoly(p, f.pts, polyBuf);
  if (n < 3) return;
  let level = lightLevel(map, input.lights, f.light);
  const mode = input.mode;
  if (f.part === "led") {
    const dv = input.doors[f.door!];
    if (mode === "thermal") return;
    ctx.fillStyle = dv.locked ? (dv.mode === "lockdown" ? "#ff4a3d" : "#ffb547") : "#7cf09a";
  } else if (f.part === "panel" && f.glass) {
    const dv = input.doors[f.door!];
    ctx.fillStyle = mode === "normal" ? `rgba(150,200,215,${0.18 + 0.12 * level})` : mode === "nv" ? "rgba(90,220,120,0.2)" : "rgba(70,50,140,0.3)";
    ctx.beginPath();
    ctx.moveTo(polyBuf[0], polyBuf[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(polyBuf[i * 2], polyBuf[i * 2 + 1]);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = mode === "normal" ? `rgba(200,220,225,${0.25 + 0.3 * level})` : "rgba(160,255,180,0.3)";
    ctx.lineWidth = 1;
    ctx.stroke();
    if (dv.forced) crack(ctx, n);
    return;
  } else {
    if (f.part === "shutter") level *= 0.95;
    ctx.fillStyle = shadeColor(f.rgb, level, f.shade, fog, mode);
  }
  ctx.beginPath();
  ctx.moveTo(polyBuf[0], polyBuf[1]);
  for (let i = 1; i < n; i++) ctx.lineTo(polyBuf[i * 2], polyBuf[i * 2 + 1]);
  ctx.closePath();
  ctx.fill();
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
  }
  if (f.part === "panel" && input.doors[f.door!]?.forced) crack(ctx, n);
}

function crack(ctx: CanvasRenderingContext2D, n: number) {
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(polyBuf[0], polyBuf[1]);
  ctx.lineTo(polyBuf[(n - 2) * 2], polyBuf[(n - 2) * 2 + 1]);
  ctx.stroke();
}

function drawLightPools(ctx: CanvasRenderingContext2D, p: Proj, map: GameMap, input: FeedInput) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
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
    ctx.fillStyle = "rgba(255,240,200,0.16)";
    ctx.beginPath();
    ctx.moveTo(polyBuf[0], polyBuf[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(polyBuf[i * 2], polyBuf[i * 2 + 1]);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  void map;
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
  const bob = a.moving ? Math.sin(input.time * (a.running ? 14 : 8) + a.x * 3) * hpx * 0.012 : 0;
  const y = hy + bob;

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
    const lit = Math.min(1.2, 0.04 + L) * fog * extra;
    return `rgb(${Math.min(255, rgb[0] * lit) | 0},${Math.min(255, rgb[1] * lit) | 0},${Math.min(255, rgb[2] * lit) | 0})`;
  };

  if (isRobot) {
    ctx.fillStyle = paint([210, 206, 190]);
    roundRect(ctx, x, y + hpx * 0.25, wpx, hpx * 0.75, wpx * 0.18);
    ctx.fill();
    ctx.fillStyle = paint([60, 64, 70]);
    ctx.fillRect(x + wpx * 0.12, y + hpx * 0.4, wpx * 0.76, hpx * 0.14);
    ctx.fillStyle = mode === "thermal" ? paint([0, 0, 0], 0.8) : "#ffb547";
    ctx.beginPath();
    ctx.arc(sx, y + hpx * 0.22, Math.max(1, wpx * 0.08), 0, Math.PI * 2);
    ctx.fill();
  } else {
    const look = LOOK_RGB[a.look] ?? LOOK_RGB.crew;
    // legs
    const stride = a.moving ? Math.sin(input.time * (a.running ? 14 : 8) + a.y * 3) * wpx * 0.12 : 0;
    ctx.fillStyle = paint(look.legs);
    ctx.fillRect(x + wpx * 0.18 + stride, y + hpx * 0.55, wpx * 0.26, hpx * 0.45);
    ctx.fillRect(x + wpx * 0.56 - stride, y + hpx * 0.55, wpx * 0.26, hpx * 0.45);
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
    if (a.flashlight && mode !== "thermal") {
      const fx = sx + Math.cos(a.facing - input.cam.yaw + Math.PI / 2) * 0 + rel * wpx * 0.4;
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
  // compression/noise grain
  ctx.save();
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = (input.mode === "nv" ? 0.32 : 0.16) + (1 - q) * 0.35 + (bad ? 0.3 : 0);
  ctx.drawImage(frame, 0, 0, W, H);
  ctx.restore();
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
  const rr = Math.min(r, w / 2, h / 2);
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
