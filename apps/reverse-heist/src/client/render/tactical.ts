// The crew's tactical map. The floor plan is public (crews do their homework),
// but everything live on it comes from the crew view: what teammates can see
// right now, cameras the crew has spotted, door states they have observed and
// sightings of staff, robots and police.
//
// Drawn as an architect's plan at night: solid walls with a drop shadow, floors
// tinted by how secure the room is and lit by what the crew believes about the
// lights, furniture as soft outlines, camera cones clipped by the walls. What
// nobody on the crew can see right now sits under a soft-edged fog. Labels go
// through one layout pass so nothing prints over anything else.

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, T_WALL, type GameMap } from "../../sim/map/build";
import { GRID_W, type PropType } from "../../sim/map/defs";
import type { CrewRole, FloorId } from "../../sim/types";
import type { CrewMemberView, CrewView } from "../../sim/views";
import { wallSegments } from "./schematic";

export const ROLE_COLOR: Record<CrewRole, string> = {
  leader: "#ffb547",
  technician: "#6cb6ff",
  scout: "#8cf0a0",
  infiltrator: "#c58cff",
  distractor: "#ff8f6b",
};

const ROLE_LETTER: Record<CrewRole, string> = { leader: "L", technician: "T", scout: "S", infiltrator: "I", distractor: "D" };

const INTERACT_NAME: Record<string, string> = {
  panel: "POWER PANEL",
  generator: "GENERATOR",
  nvr: "RECORDER",
  telecom: "PHONE LINE",
  safe: "SAFE",
  loot: "CASH",
  datacore: "DATA CORE",
  pull: "FIRE PULL",
};

/** what a teammate is busy with, as it prints next to their name */
const ACT_SHORT: Record<string, string> = {
  hack: "HACK",
  breach: "BREACH",
  badge: "BADGE",
  crackVault: "DRILL",
  grabLoot: "BAGGING",
  cutPower: "POWER",
  sabotagePanel: "SABOTAGE",
  tap: "TAP",
  cutPhone: "PHONE",
  crackSafe: "SAFE",
  download: "COPY",
  pullFire: "ALARM",
  loopCam: "LOOP",
  sprayCam: "SPRAY",
  disableRobot: "ROBOT",
  sabotageGen: "GEN",
  noise: "THROW",
  forceHatch: "HATCH",
  hide: "HIDDEN",
};

const PAPER = "#e6e3d8";
const FONT_LABEL = '"Barlow Condensed", "Arial Narrow", sans-serif';
const FONT_MONO = '"IBM Plex Mono", ui-monospace, monospace';

export interface TacticalOpts {
  floor: FloorId;
  time: number;
  target: { f: FloorId; x: number; y: number } | null;
  throwing: boolean;
  pings: { f: FloorId; x: number; y: number; label: string; age: number }[];
  reducedMotion: boolean;
  /** pixels at the bottom of the canvas hidden under other UI (the phone's sheet handle) */
  bottomInset?: number;
}

// ---------------------------------------------------------------- label layout

export interface LabelBox {
  /** centre */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Keeps labels and markers off each other. Boxes are centred on (x, y). Higher
 * priority things are placed first; later ones take the first free candidate
 * position or are dropped.
 */
export class LabelLayout {
  boxes: LabelBox[] = [];

  constructor(private pad = 2) {}

  fits(b: LabelBox): boolean {
    for (const o of this.boxes) {
      if (Math.abs(o.x - b.x) < (o.w + b.w) / 2 + this.pad && Math.abs(o.y - b.y) < (o.h + b.h) / 2 + this.pad) return false;
    }
    return true;
  }

  /** Something that is drawn regardless (a marker) and that labels must avoid. */
  reserve(x: number, y: number, w: number, h: number) {
    this.boxes.push({ x, y, w, h });
  }

  /** The first candidate centre that is free, or null. */
  place(w: number, h: number, candidates: [number, number][]): LabelBox | null {
    for (const [x, y] of candidates) {
      const b = { x, y, w, h };
      if (this.fits(b)) {
        this.boxes.push(b);
        return b;
      }
    }
    return null;
  }

  /** Always placed: steps away from (x, y) in direction `dir` (-1 up, 1 down) until it is free. */
  force(w: number, h: number, x: number, y: number, dir: -1 | 1 = -1): LabelBox {
    const b = { x, y, w, h };
    for (let k = 0; k < 24 && !this.fits(b); k++) b.y += dir * (h + this.pad);
    this.boxes.push(b);
    return b;
  }
}

// ---------------------------------------------------------------- camera cones

/**
 * The part of a camera's cone that walls do not block, as a polygon in world
 * coordinates starting at the camera: [x, y, x1, y1, …].
 */
export function conePolygon(map: GameMap, x: number, y: number, yaw: number, fovDeg: number, range: number, blocked: (tile: number) => boolean): number[] {
  const half = (fovDeg * Math.PI) / 360;
  const n = Math.max(6, Math.ceil(fovDeg / 4));
  const own = idx(Math.floor(x), Math.floor(y));
  const out = [x, y];
  const STEP = 0.2;
  for (let k = 0; k <= n; k++) {
    const a = yaw - half + (2 * half * k) / n;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let d = 0;
    while (d < range) {
      const nd = Math.min(range, d + STEP);
      const px = Math.floor(x + dx * nd);
      const py = Math.floor(y + dy * nd);
      if (px < 0 || py < 0 || px >= map.W || py >= map.H) break;
      const ti = idx(px, py);
      if (ti !== own && blocked(ti)) {
        // reach a little into the wall so the cone meets its face
        d = Math.min(range, d + STEP * 0.6);
        break;
      }
      d = nd;
    }
    out.push(x + dx * d, y + dy * d);
  }
  return out;
}

// ---------------------------------------------------------------- static plan

// floor kinds: 0 outdoors, then a room's security level + 1 (public, staff, secure, vault), doorway, counter
const K_OUT = 0;
const K_STAFF = 2;
const K_DOOR = 5;
const K_COUNTER = 6;

/** floor colour at full light, by how secure the room is */
const FLOOR_RGB: [number, number, number][] = [
  [50, 58, 66], // outdoors: asphalt
  [112, 104, 84], // public: warm stone
  [84, 92, 94], // staff: slate
  [70, 88, 108], // secure: steel blue
  [104, 94, 68], // vault: brass
  [96, 94, 86], // door threshold
  [70, 62, 50], // counter top
];

interface Run {
  y: number;
  x0: number;
  x1: number;
  kind: number;
  light: number;
}

interface Plan {
  floor: Run[];
  walls: Run[];
}

// per building and floor: several buildings can be drawn in one page
const planCache = new WeakMap<GameMap, Map<FloorId, Plan>>();

function plan(map: GameMap, f: FloorId): Plan {
  let perFloor = planCache.get(map);
  if (!perFloor) planCache.set(map, (perFloor = new Map()));
  const hit = perFloor.get(f);
  if (hit) return hit;
  const fl = map.floors[f];
  const kindOf = (i: number): number => {
    const t = fl.tile[i];
    if (t === T_OUTDOOR) return K_OUT;
    if (t === T_COUNTER) return K_COUNTER;
    if (t === T_DOOR) return K_DOOR;
    if (t !== T_FLOOR) return -1;
    const r = fl.room[i];
    return r >= 0 ? map.rooms[r].def.level + 1 : K_STAFF;
  };
  // a doorway has no light of its own: it takes the brighter side's
  const lightOf = (x: number, y: number): number => {
    const li = fl.light[idx(x, y)];
    if (li >= 0) return li;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
      const n = fl.light[idx(nx, ny)];
      if (n >= 0) return n;
    }
    return -1;
  };
  const floor: Run[] = [];
  const walls: Run[] = [];
  for (let y = 0; y < map.H; y++) {
    let cur: Run | null = null;
    let wall: Run | null = null;
    for (let x = 0; x < map.W; x++) {
      const i = idx(x, y);
      const kind = kindOf(i);
      const light = kind >= 0 ? lightOf(x, y) : -1;
      if (kind >= 0 && cur && cur.kind === kind && cur.light === light) cur.x1 = x + 1;
      else {
        cur = kind >= 0 ? { y, x0: x, x1: x + 1, kind, light } : null;
        if (cur) floor.push(cur);
      }
      if (fl.tile[i] === T_WALL) {
        if (wall) wall.x1 = x + 1;
        else walls.push((wall = { y, x0: x, x1: x + 1, kind: 0, light: 0 }));
      } else wall = null;
    }
  }
  const out = { floor, walls };
  perFloor.set(f, out);
  return out;
}

const shadeCache = new Map<number, string>();
function floorShade(kind: number, lvl: number): string {
  const q = Math.max(0, Math.min(12, Math.round(lvl * 12)));
  const key = kind * 16 + q;
  let s = shadeCache.get(key);
  if (!s) {
    const k = 0.3 + 0.7 * (q / 12);
    const c = FLOOR_RGB[kind];
    s = `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`;
    shadeCache.set(key, s);
  }
  return s;
}

/** Furniture that hides a person standing behind it reads heavier than a desk. */
const COVER = new Set<PropType>(["shelf", "rack", "pillar", "car", "van", "generator", "deposit", "nvr"]);
const STRIPED = new Set<PropType>(["shelf", "rack", "lockers", "deposit", "cabinet", "nvr", "telecom", "panel"]);

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + q, y);
  ctx.lineTo(x + w - q, y);
  ctx.arcTo(x + w, y, x + w, y + q, q);
  ctx.lineTo(x + w, y + h - q);
  ctx.arcTo(x + w, y + h, x + w - q, y + h, q);
  ctx.lineTo(x + q, y + h);
  ctx.arcTo(x, y + h, x, y + h - q, q);
  ctx.lineTo(x, y + q);
  ctx.arcTo(x, y, x + q, y, q);
  ctx.closePath();
}

interface PendingLabel {
  text: string;
  font: string;
  box: LabelBox;
  color: string;
  /** a dark plate behind the text, with this border colour */
  plate?: string;
  /** priority: higher is placed first; 70 and up is always shown */
  pr: number;
  /** other centres to try before giving up */
  alt?: [number, number][];
}

export class Tactical {
  map: GameMap = getMap();
  scale = 24;
  /** world coordinate at the centre of the view */
  cx = 26;
  cy = 15;
  span = 20;
  W = 0;
  H = 0;
  private fogKey = "";
  private fog: Uint8Array = new Uint8Array(0);
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogDrawn = "";
  private cones = new Map<string, { key: string; pts: number[] }>();
  private widths = new Map<string, number>();

  layout(W: number, H: number) {
    this.W = W;
    this.H = H;
    this.scale = Math.min(W, H) / this.span;
  }

  setSpan(s: number) {
    this.span = Math.max(9, Math.min(44, s));
    this.layout(this.W, this.H);
  }

  toScreen(x: number, y: number): [number, number] {
    return [this.W / 2 + (x - this.cx) * this.scale, this.H / 2 + (y - this.cy) * this.scale];
  }

  toWorld(px: number, py: number): [number, number] {
    return [this.cx + (px - this.W / 2) / this.scale, this.cy + (py - this.H / 2) / this.scale];
  }

  /** Does this tile stop sight, as far as the crew knows? */
  private sightBlocked(v: CrewView, f: FloorId, i: number): boolean {
    const fl = this.map.floors[f];
    if (fl.opaque[i]) return true;
    const d = fl.door[i];
    if (d >= 0) {
      const dv = v.doors[d];
      if (!this.map.doors[d].def.glass && !(dv && dv.open)) return true;
    }
    return false;
  }

  /** Tiles the crew can see right now on this floor: line of sight from each active member. */
  private visible(v: CrewView, f: FloorId): Uint8Array {
    const eyes = v.team.filter((m) => m.f === f && m.status === "active");
    const key = f + "|" + eyes.map((m) => `${Math.round(m.x * 2)},${Math.round(m.y * 2)}`).join(";") + "|" + v.doors.map((d) => (d.open ? 1 : 0)).join("");
    if (key === this.fogKey) return this.fog;
    const map = this.map;
    const out = new Uint8Array(map.W * map.H);
    const R = 10;
    for (const m of eyes) {
      const x0 = m.x;
      const y0 = m.y;
      for (let ty = Math.max(0, Math.floor(y0 - R)); ty <= Math.min(map.H - 1, Math.ceil(y0 + R)); ty++) {
        for (let tx = Math.max(0, Math.floor(x0 - R)); tx <= Math.min(map.W - 1, Math.ceil(x0 + R)); tx++) {
          const i = idx(tx, ty);
          if (out[i]) continue;
          const dx = tx + 0.5 - x0;
          const dy = ty + 0.5 - y0;
          if (dx * dx + dy * dy > R * R) continue;
          // march the ray; the target tile itself may be a wall (we see its face)
          const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2);
          let clear = true;
          for (let s = 1; s < steps; s++) {
            const px = Math.floor(x0 + (dx * s) / steps);
            const py = Math.floor(y0 + (dy * s) / steps);
            if ((px === tx && py === ty) || (px === Math.floor(x0) && py === Math.floor(y0))) continue;
            if (this.sightBlocked(v, f, idx(px, py))) {
              clear = false;
              break;
            }
          }
          if (clear) out[i] = 1;
        }
      }
    }
    this.fogKey = key;
    this.fog = out;
    return out;
  }

  /** The fog as a one-pixel-per-tile mask; scaled up with smoothing it has soft edges. */
  private fogMask(vis: Uint8Array): HTMLCanvasElement | null {
    if (typeof document === "undefined") return null;
    const map = this.map;
    if (!this.fogCanvas) {
      this.fogCanvas = document.createElement("canvas");
      this.fogCanvas.width = map.W;
      this.fogCanvas.height = map.H;
    }
    if (this.fogDrawn !== this.fogKey) {
      const g = this.fogCanvas.getContext("2d")!;
      const img = g.createImageData(map.W, map.H);
      for (let i = 0; i < vis.length; i++) {
        img.data[i * 4] = 5;
        img.data[i * 4 + 1] = 8;
        img.data[i * 4 + 2] = 13;
        img.data[i * 4 + 3] = vis[i] ? 0 : 255;
      }
      g.putImageData(img, 0, 0);
      this.fogDrawn = this.fogKey;
    }
    return this.fogCanvas;
  }

  private measure(ctx: CanvasRenderingContext2D, font: string, text: string): number {
    const key = font + "|" + text;
    let w = this.widths.get(key);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(text).width;
      if (this.widths.size > 600) this.widths.clear();
      this.widths.set(key, w);
    }
    return w;
  }

  private cone(v: CrewView, c: CrewView["cams"][number], doorsKey: string): number[] {
    const key = `${c.yaw}|${doorsKey}`;
    const hit = this.cones.get(c.id);
    if (hit && hit.key === key) return hit.pts;
    const pts = conePolygon(this.map, c.x, c.y, c.yaw, c.fov, c.range, (i) => this.map.floors[c.f].tile[i] === 0 || this.sightBlocked(v, c.f, i));
    this.cones.set(c.id, { key, pts });
    return pts;
  }

  render(ctx: CanvasRenderingContext2D, v: CrewView, o: TacticalOpts) {
    const map = this.map;
    const S = this.scale;
    const f = o.floor;
    const vis = this.visible(v, f);
    const W = this.W;
    const H = this.H;
    const still = o.reducedMotion;
    // a canvas with no room (collapsed, or being replaced by the debrief) has nothing to show,
    // and sizes derived from a near-zero scale turn negative
    if (W < 16 || H < 16 || !(S >= 2)) {
      ctx.fillStyle = "#07090a";
      ctx.fillRect(0, 0, Math.max(0, W), Math.max(0, H));
      return;
    }
    const pulse = still ? 0.6 : 0.5 + 0.5 * Math.sin(o.time * 4);
    const labels: PendingLabel[] = [];
    const layout = new LabelLayout(2);
    const onScreen = (sx: number, sy: number, m: number) => sx > -m && sy > -m && sx < W + m && sy < H + m;
    const fontL = (px: number, weight = 600) => `${weight} ${px}px ${FONT_LABEL}`;
    const fontM = (px: number, weight = 500) => `${weight} ${px}px ${FONT_MONO}`;

    ctx.save();
    ctx.lineJoin = "round";
    ctx.fillStyle = "#07090a";
    ctx.fillRect(0, 0, W, H);

    const [wx0, wy0] = this.toWorld(0, 0);
    const [wx1, wy1] = this.toWorld(W, H);
    const minX = Math.max(0, Math.floor(wx0));
    const minY = Math.max(0, Math.floor(wy0));
    const maxX = Math.min(map.W - 1, Math.ceil(wx1));
    const maxY = Math.min(map.H - 1, Math.ceil(wy1));
    const [ox, oy] = this.toScreen(0, 0);

    // drafting grid behind everything
    ctx.strokeStyle = "rgba(150,170,180,0.045)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const gstep = S < 12 ? 4 : S < 22 ? 2 : 1;
    for (let gx = Math.floor(wx0 / gstep) * gstep; gx <= wx1; gx += gstep) {
      const sx = Math.round(ox + gx * S) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, H);
    }
    for (let gy = Math.floor(wy0 / gstep) * gstep; gy <= wy1; gy += gstep) {
      const sy = Math.round(oy + gy * S) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(W, sy);
    }
    ctx.stroke();

    // ------------------------------------------------------------ floors
    const P = plan(map, f);
    for (const r of P.floor) {
      if (r.y < minY || r.y > maxY || r.x1 < minX || r.x0 > maxX) continue;
      const lvl = r.light >= 0 ? (v.lights[r.light] ?? 0.1) : r.kind === K_OUT ? 0.35 : 0.1;
      ctx.fillStyle = floorShade(r.kind === K_COUNTER ? K_STAFF : r.kind, lvl);
      ctx.fillRect(ox + r.x0 * S, oy + r.y * S, (r.x1 - r.x0) * S + 0.6, S + 0.6);
      if (r.kind === K_COUNTER) {
        // the teller counter: a raised top with a lit edge
        ctx.fillStyle = floorShade(K_COUNTER, lvl * 0.7);
        ctx.fillRect(ox + r.x0 * S + S * 0.14, oy + r.y * S, (r.x1 - r.x0) * S - S * 0.28, S + 0.6);
        ctx.fillStyle = "rgba(232,226,208,0.14)";
        ctx.fillRect(ox + r.x0 * S + S * 0.14, oy + r.y * S, Math.max(1, S * 0.05), S + 0.6);
      }
    }
    // paving joints, once there is room for them
    if (S >= 24) {
      ctx.strokeStyle = "rgba(0,0,0,0.13)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const r of P.floor) {
        if (r.kind === K_OUT || r.y < minY || r.y > maxY || r.x1 < minX || r.x0 > maxX) continue;
        const sy = Math.round(oy + r.y * S) + 0.5;
        ctx.moveTo(ox + r.x0 * S, sy);
        ctx.lineTo(ox + r.x1 * S, sy);
        for (let x = r.x0; x < r.x1; x++) {
          const sx = Math.round(ox + x * S) + 0.5;
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx, sy + S);
        }
      }
      ctx.stroke();
    }

    // ------------------------------------------------------------ furniture
    this.drawProps(ctx, f, S, minX, minY, maxX, maxY);

    // ------------------------------------------------------------ walls
    const wallPath = (dx: number, dy: number) => {
      ctx.beginPath();
      for (const r of P.walls) {
        if (r.y < minY - 1 || r.y > maxY || r.x1 < minX - 1 || r.x0 > maxX) continue;
        ctx.rect(ox + r.x0 * S + dx, oy + r.y * S + dy, (r.x1 - r.x0) * S + 0.6, S + 0.6);
      }
    };
    // the shadow walls throw across the floor
    ctx.fillStyle = "rgba(0,0,0,0.34)";
    wallPath(S * 0.11, S * 0.15);
    ctx.fill();
    ctx.fillStyle = "#272e33";
    wallPath(0, 0);
    ctx.fill();
    // their lit top edge
    ctx.strokeStyle = "rgba(207,199,174,0.92)";
    ctx.lineWidth = Math.max(1.25, S * 0.07);
    ctx.lineCap = "square";
    ctx.beginPath();
    for (const s of wallSegments(map, f)) {
      if (s.x1 < minX - 1 || s.x0 > maxX + 1 || s.y1 < minY - 1 || s.y0 > maxY + 1) continue;
      ctx.moveTo(ox + s.x0 * S, oy + s.y0 * S);
      ctx.lineTo(ox + s.x1 * S, oy + s.y1 * S);
    }
    ctx.stroke();
    ctx.lineCap = "butt";

    // ------------------------------------------------------------ doors as the crew last saw them
    this.drawDoors(ctx, v, f, S);

    // ------------------------------------------------------------ fog: what nobody can see right now
    const mask = this.fogMask(vis);
    if (mask) {
      ctx.save();
      ctx.globalAlpha = 0.56;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(mask, ox, oy, map.W * S, map.H * S);
      ctx.restore();
    } else {
      ctx.fillStyle = "rgba(5,8,13,0.5)";
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          if (vis[idx(tx, ty)]) continue;
          ctx.fillRect(ox + tx * S, oy + ty * S, S + 0.6, S + 0.6);
        }
      }
    }

    // ------------------------------------------------------------ camera cones
    const doorsKey = v.doors.map((d) => (d.open ? 1 : 0)).join("");
    for (const c of v.cams) {
      if (c.f !== f) continue;
      const [sx, sy] = this.toScreen(c.x, c.y);
      if (!onScreen(sx, sy, c.range * S)) continue;
      const pts = this.cone(v, c, doorsKey);
      const live = c.status === "ok";
      const rgb = !live ? (c.status === "looped" ? "140,240,160" : "150,156,160") : c.watched === false ? "255,181,71" : "255,90,78";
      const a0 = !live ? 0.09 : c.watched === true ? 0.26 + 0.1 * pulse : c.watched === false ? 0.14 : 0.2;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, c.range * S);
      g.addColorStop(0, `rgba(${rgb},${a0})`);
      g.addColorStop(0.7, `rgba(${rgb},${a0 * 0.5})`);
      g.addColorStop(1, `rgba(${rgb},${a0 * 0.12})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let k = 0; k < pts.length; k += 2) {
        const px = ox + pts[k] * S;
        const py = oy + pts[k + 1] * S;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = `rgba(${rgb},${!live ? 0.4 : c.watched === true ? 0.75 : 0.4})`;
      ctx.lineWidth = c.watched === true ? 1.5 : 1;
      if (!live || c.watched === false) ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // ------------------------------------------------------------ fixed markers
    // stairs and lift
    for (const p of map.portals) {
      const [sx, sy] = this.toScreen(p.x + 0.5, p.y + 0.5);
      if (!onScreen(sx, sy, S * 2)) continue;
      const h = Math.max(8, S * 0.62);
      ctx.fillStyle = "rgba(11,13,14,0.78)";
      ctx.strokeStyle = "rgba(230,227,216,0.75)";
      ctx.lineWidth = 1.5;
      rr(ctx, sx - h, sy - h, h * 2, h * 2, S * 0.16);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = PAPER;
      ctx.fillStyle = PAPER;
      ctx.lineWidth = Math.max(1.25, S * 0.06);
      if (p.kind === "stairs") {
        // a flight of steps
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const yy = sy - h * 0.55 + (k * h * 1.1) / 3;
          ctx.moveTo(sx - h * 0.55, yy);
          ctx.lineTo(sx + h * 0.15 + k * h * 0.13, yy);
        }
        ctx.stroke();
      } else {
        // a lift car: up and down
        ctx.beginPath();
        ctx.moveTo(sx, sy - h * 0.6);
        ctx.lineTo(sx + h * 0.38, sy - h * 0.12);
        ctx.lineTo(sx - h * 0.38, sy - h * 0.12);
        ctx.closePath();
        ctx.moveTo(sx, sy + h * 0.6);
        ctx.lineTo(sx + h * 0.38, sy + h * 0.12);
        ctx.lineTo(sx - h * 0.38, sy + h * 0.12);
        ctx.closePath();
        ctx.fill();
      }
      layout.reserve(sx, sy, h * 2, h * 2);
      if (S >= 15) {
        const text = `${p.kind === "stairs" ? "STAIRS" : "LIFT"} · ${f === 0 ? "B1" : "L0"}`;
        const font = fontL(Math.max(10, Math.min(13, S * 0.4)));
        const w = this.measure(ctx, font, text);
        const lh = Math.max(10, Math.min(13, S * 0.4)) + 4;
        labels.push({ text, font, color: "rgba(230,227,216,0.85)", box: { x: sx, y: sy + h + lh / 2 + 2, w, h: lh }, pr: -30 });
      }
    }
    // vents: a grille, green if it can be crawled, red if it is shut
    map.vents.forEach((vt, i) => {
      for (const e of [vt.a, vt.b]) {
        if (e.f !== f) continue;
        const [sx, sy] = this.toScreen(e.x + 0.5, e.y + 0.5);
        if (!onScreen(sx, sy, S)) continue;
        const open = v.vents[i];
        const h = S * 0.34;
        ctx.fillStyle = "rgba(11,13,14,0.8)";
        ctx.strokeStyle = open ? "rgba(140,240,160,0.9)" : "rgba(255,90,78,0.95)";
        ctx.lineWidth = 1.5;
        rr(ctx, sx - h, sy - h, h * 2, h * 2, S * 0.08);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = -1; k <= 1; k++) {
          ctx.moveTo(sx - h * 0.62, sy + k * h * 0.45);
          ctx.lineTo(sx + h * 0.62, sy + k * h * 0.45);
        }
        if (!open) {
          ctx.moveTo(sx - h, sy - h);
          ctx.lineTo(sx + h, sy + h);
        }
        ctx.stroke();
        layout.reserve(sx, sy, h * 2, h * 2);
        if (S >= 26) {
          const font = fontL(11);
          const text = open ? "VENT" : "VENT SHUT";
          labels.push({ text, font, color: open ? "rgba(140,240,160,0.85)" : "rgba(255,150,140,0.9)", box: { x: sx, y: sy - h - 9, w: this.measure(ctx, font, text), h: 14 }, pr: -10 });
        }
      }
    });
    // objectives and useful equipment
    for (const it of map.interacts) {
      if (it.floor !== f) continue;
      const [sx, sy] = this.toScreen(it.cx, it.cy);
      if (!onScreen(sx, sy, S * 2)) continue;
      const hot = it.kind === "loot" || it.kind === "datacore";
      const r = Math.max(5, S * 0.36);
      if (hot) {
        const gl = ctx.createRadialGradient(sx, sy, r * 0.4, sx, sy, r * (2 + 0.5 * pulse));
        gl.addColorStop(0, "rgba(255,181,71,0.32)");
        gl.addColorStop(1, "rgba(255,181,71,0)");
        ctx.fillStyle = gl;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = hot ? "rgba(58,40,10,0.94)" : "rgba(16,28,42,0.94)";
      ctx.strokeStyle = hot ? "#ffb547" : "rgba(108,182,255,0.85)";
      ctx.lineWidth = 1.5;
      rr(ctx, sx - r, sy - r, r * 2, r * 2, r * 0.3);
      ctx.fill();
      ctx.stroke();
      this.interactIcon(ctx, it.kind, sx, sy, r, hot ? "#ffe1ad" : "#cfe5ff");
      layout.reserve(sx, sy, r * 2, r * 2);
      if (S >= 28 && it.kind !== "loot") {
        const font = fontL(11);
        const text = INTERACT_NAME[it.kind] ?? it.kind.toUpperCase();
        labels.push({ text, font, color: hot ? "#ffd590" : "rgba(190,215,245,0.9)", box: { x: sx, y: sy + r + 9, w: this.measure(ctx, font, text), h: 14 }, pr: -5 });
      }
    }
    // ways out
    for (const e of this.map.entries) {
      if (e.floor !== f) continue;
      const [sx, sy] = this.toScreen(e.spawn[0] + 0.5, e.spawn[1] + 0.5);
      if (!onScreen(sx, sy, S * 6)) continue;
      const r = Math.max(6, S * 0.46);
      ctx.fillStyle = "rgba(20,46,30,0.85)";
      ctx.strokeStyle = "rgba(140,240,160,0.85)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // a running-man arrow would be too small: two chevrons pointing out
      const door = map.doorById.get(e.door);
      const ang = door ? Math.atan2(e.spawn[1] + 0.5 - door.cy, e.spawn[0] + 0.5 - door.cx) : 0;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(ang);
      ctx.strokeStyle = "#8cf0a0";
      ctx.lineWidth = Math.max(1.5, r * 0.18);
      ctx.lineCap = "round";
      ctx.beginPath();
      for (const k of [-0.28, 0.18]) {
        ctx.moveTo(r * (k - 0.18), -r * 0.38);
        ctx.lineTo(r * (k + 0.18), 0);
        ctx.lineTo(r * (k - 0.18), r * 0.38);
      }
      ctx.stroke();
      ctx.restore();
      layout.reserve(sx, sy, r * 2, r * 2);
      const px = Math.max(10, Math.min(13, S * 0.42));
      const font = fontL(px, 700);
      const long = `EXIT · ${e.name.toUpperCase().replace(" EXIT", "").replace(" ENTRANCE", "")}`;
      // labelled in the layout pass: full name where it fits, else just EXIT
      labels.push({ text: S >= 17 ? long : "EXIT", font, color: "#8cf0a0", box: { x: sx, y: sy - r - px / 2 - 5, w: this.measure(ctx, font, S >= 17 ? long : "EXIT"), h: px + 4 }, pr: -20 });
    }
    // cameras the crew knows about
    for (const c of v.cams) {
      if (c.f !== f) continue;
      const [sx, sy] = this.toScreen(c.x, c.y);
      if (!onScreen(sx, sy, S * 2)) continue;
      const live = c.status === "ok";
      const col = !live ? (c.status === "looped" ? "#8cf0a0" : "#9aa0a3") : c.watched === false ? "#ffb547" : "#ff5a4e";
      const r = Math.max(3.5, S * 0.2);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(c.yaw);
      // body and lens
      ctx.fillStyle = "#0b0d0e";
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      rr(ctx, -r * 1.1, -r * 0.8, r * 1.8, r * 1.6, r * 0.35);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(r * 0.7, -r * 0.5);
      ctx.lineTo(r * 1.5, -r * 0.85);
      ctx.lineTo(r * 1.5, r * 0.85);
      ctx.lineTo(r * 0.7, r * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      if (live && c.watched === true) {
        ctx.strokeStyle = `rgba(255,90,78,${0.25 + 0.5 * pulse})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 2.3, 0, Math.PI * 2);
        ctx.stroke();
      }
      layout.reserve(sx, sy, r * 3, r * 3);
      if (S >= 11) {
        const px = Math.max(9, Math.min(12, S * 0.36));
        const tag = c.status === "looped" ? " LOOP" : c.status === "obscured" ? " BLIND" : c.watched === true ? " WATCHED" : c.watched === false ? " IDLE" : "";
        const text = c.id + (S >= 15 ? tag : "");
        const font = fontM(px);
        labels.push({ text, font, color: !live ? (c.status === "looped" ? "#b7f5c3" : "#c3c8ca") : c.watched === false ? "#ffd590" : "#ffc2bc", box: { x: sx, y: sy - r * 1.6 - px / 2 - 2, w: this.measure(ctx, font, text), h: px + 4 }, pr: -40 });
      }
    }

    // ------------------------------------------------------------ other people the crew has seen recently
    for (const p of v.others) {
      if (p.f !== f) continue;
      const [sx, sy] = this.toScreen(p.x, p.y);
      if (!onScreen(sx, sy, S * 2)) continue;
      const age = v.t - p.at;
      const fresh = age < 1.5;
      const a = fresh ? 1 : Math.max(0.35, 1 - age / 20);
      const r = Math.max(5, S * 0.34);
      const col = p.kind === "police" ? "#6cb6ff" : p.kind === "robot" ? "#d9d5c8" : "#f4efe2";
      ctx.globalAlpha = a;
      if (p.kind === "police" && fresh) {
        ctx.strokeStyle = `rgba(108,182,255,${0.3 + 0.5 * pulse})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, r * (1.7 + 0.3 * pulse), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = fresh ? col : "rgba(11,13,14,0.7)";
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      if (!fresh) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      if (p.kind === "robot") {
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          ctx[k ? "lineTo" : "moveTo"](sx + Math.cos(ang) * r, sy + Math.sin(ang) * r);
        }
        ctx.closePath();
      } else if (p.kind === "police") {
        // a badge
        ctx.moveTo(sx, sy - r * 1.05);
        ctx.lineTo(sx + r * 0.95, sy - r * 0.5);
        ctx.lineTo(sx + r * 0.75, sy + r * 0.55);
        ctx.lineTo(sx, sy + r * 1.1);
        ctx.lineTo(sx - r * 0.75, sy + r * 0.55);
        ctx.lineTo(sx - r * 0.95, sy - r * 0.5);
        ctx.closePath();
      } else ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      layout.reserve(sx, sy, r * 2.2, r * 2.2);
      const px = Math.max(10, Math.min(12, S * 0.36));
      const font = fontL(px, 700);
      const text = (p.kind === "police" ? "POLICE" : p.kind === "robot" ? "ROBOT" : "STAFF") + (fresh ? "" : ` · ${Math.round(age)}s`);
      labels.push({ text, font, color: col, plate: p.kind === "police" ? "rgba(108,182,255,0.6)" : "rgba(230,227,216,0.3)", box: { x: sx, y: sy + r + px / 2 + 6, w: this.measure(ctx, font, text) + 8, h: px + 5 }, pr: 80 + a });
    }

    // ------------------------------------------------------------ pings
    for (const p of o.pings) {
      if (p.f !== f) continue;
      const [sx, sy] = this.toScreen(p.x, p.y);
      const k = still ? 0.5 : (o.time * 1.2) % 1;
      ctx.strokeStyle = `rgba(255,181,71,${1 - k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, S * (0.4 + k * 1.2), 0, Math.PI * 2);
      ctx.stroke();
      // a pin
      ctx.fillStyle = "#ffb547";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 5, sy - 11);
      ctx.arc(sx, sy - 13, 5.4, Math.PI * 0.9, Math.PI * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#3a280a";
      ctx.beginPath();
      ctx.arc(sx, sy - 13, 2, 0, Math.PI * 2);
      ctx.fill();
      const px = Math.max(11, Math.min(13, S * 0.42));
      const font = fontL(px, 700);
      const text = p.label.toUpperCase();
      labels.push({ text, font, color: "#ffd590", plate: "rgba(255,181,71,0.6)", box: { x: sx, y: sy - 26 - px / 2, w: this.measure(ctx, font, text) + 8, h: px + 5 }, pr: 75 });
    }

    // ------------------------------------------------------------ my route and destination
    const me = v.team.find((m) => m.id === v.me);
    const route = v.route ? v.route.slice(v.routeAt) : [];
    if (me && route.length) {
      // every stretch of the route that runs on this floor
      const legs: { pts: [number, number][]; onward: boolean }[] = [];
      let leg: [number, number][] | null = me.f === f ? [this.toScreen(me.x, me.y)] : null;
      for (const s of route) {
        if (s.f === f) {
          if (!leg) leg = [];
          leg.push(this.toScreen(s.x + 0.5, s.y + 0.5));
        } else if (leg) {
          legs.push({ pts: leg, onward: true });
          leg = null;
        }
      }
      if (leg) legs.push({ pts: leg, onward: false });
      for (const l of legs) {
        if (l.pts.length < 2) continue;
        const path = () => {
          ctx.beginPath();
          l.pts.forEach(([px, py], k) => (k ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        };
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(255,181,71,0.16)";
        ctx.lineWidth = Math.max(5, S * 0.3);
        path();
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,196,110,0.95)";
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 6]);
        ctx.lineDashOffset = still ? 0 : -((o.time * 26) % 13);
        path();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
        ctx.lineCap = "butt";
        if (l.onward) {
          // the route carries on up or down from here
          const [ex, ey] = l.pts[l.pts.length - 1];
          const font = fontL(11, 700);
          const text = `ROUTE ${f === 0 ? "DOWN TO B1" : "UP TO L0"}`;
          labels.push({ text, font, color: "#ffd590", plate: "rgba(255,181,71,0.6)", box: { x: ex, y: ey - S * 0.9 - 12, w: this.measure(ctx, font, text) + 8, h: 16 }, pr: 70 });
        }
      }
    }
    if (o.target && o.target.f === f) {
      const [tx, ty] = this.toScreen(o.target.x, o.target.y);
      const k = still ? 0.5 : (o.time * 0.9) % 1;
      ctx.strokeStyle = `rgba(255,181,71,${0.8 * (1 - k)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 6 + k * S * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      // a survey mark
      ctx.strokeStyle = "#ffb547";
      ctx.fillStyle = "rgba(11,13,14,0.75)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx, ty - 7);
      ctx.lineTo(tx + 7, ty);
      ctx.lineTo(tx, ty + 7);
      ctx.lineTo(tx - 7, ty);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffb547";
      ctx.beginPath();
      ctx.arc(tx, ty, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (o.throwing && me && me.f === f) {
      const [mx, my] = this.toScreen(me.x, me.y);
      ctx.fillStyle = "rgba(255,143,107,0.07)";
      ctx.strokeStyle = "rgba(255,143,107,0.85)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(mx, my, 7.5 * S, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // ------------------------------------------------------------ the crew
    // draw me last (on top), but label me first (closest to the marker)
    const team = [...v.team].sort((a, b) => (a.id === v.me ? 1 : b.id === v.me ? -1 : 0));
    const R = Math.max(6, Math.min(15, S * 0.38));
    const names: { m: CrewMemberView; sx: number; sy: number }[] = [];
    for (const m of team) {
      if (m.f !== f || m.status === "escaped") continue;
      const [sx, sy] = this.toScreen(m.x, m.y);
      if (!onScreen(sx, sy, S * 8)) continue;
      const mine = m.id === v.me;
      if (mine && m.status === "active") {
        // the cameras that have me, and how far my noise carries
        if (v.exposure.exposed) {
          for (const id of v.exposure.cams) {
            const c = v.cams.find((x) => x.id === id);
            if (!c || c.f !== f) continue;
            const [cx, cy] = this.toScreen(c.x, c.y);
            ctx.strokeStyle = `rgba(255,90,78,${0.45 + 0.4 * pulse})`;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([3, 4]);
            ctx.lineDashOffset = still ? 0 : -((o.time * 30) % 7);
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(sx, sy);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
          }
          ctx.strokeStyle = `rgba(255,90,78,${0.5 + 0.5 * pulse})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, R + 9 + 3 * pulse, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (v.exposure.noise > 0.08 && m.moving) {
          const reach = (1.2 + v.exposure.noise * 7) * S;
          const loud = v.exposure.noise > 0.35;
          for (let k = 0; k < 2; k++) {
            const ph = still ? 0.5 + k * 0.4 : (o.time * 0.9 + k * 0.5) % 1;
            ctx.strokeStyle = `rgba(${loud ? "255,143,107" : "230,227,216"},${(loud ? 0.5 : 0.28) * (1 - ph)})`;
            ctx.lineWidth = loud ? 2 : 1.25;
            ctx.beginPath();
            ctx.arc(sx, sy, R + ph * reach, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      this.drawMember(ctx, m, sx, sy, R, mine, pulse, S);
      layout.reserve(sx, sy, R * 2 + 2, R * 2 + 2);
      names.push({ m, sx, sy });
    }
    // crew names always win: placed before any other label, me first
    names.sort((a, b) => Number(b.m.id === v.me) - Number(a.m.id === v.me));
    const npx = Math.max(11, Math.min(14, S * 0.42));
    for (const { m, sx, sy } of names) {
      const mine = m.id === v.me;
      const down = m.status === "apprehended";
      const busy = m.action && S >= 16 ? ` · ${ACT_SHORT[m.action.type] ?? m.action.type.toUpperCase()}${m.action.type === "hide" ? "" : ` ${Math.round(m.action.progress * 100)}%`}` : "";
      const text = (down ? `${m.name} · CAUGHT` : m.name) + busy;
      const font = fontL(npx, 700);
      const w = this.measure(ctx, font, text) + 10;
      const box = layout.force(w, npx + 6, sx, sy - R - (m.action ? 9 : 5) - (npx + 6) / 2, -1);
      labels.push({ text, font, color: down ? "#a9adaa" : mine ? "#ffffff" : "#f0ece0", plate: down ? "rgba(140,140,140,0.5)" : mine ? "#ffffff" : ROLE_COLOR[m.role], box, pr: 1000 });
    }

    // ------------------------------------------------------------ room names, where they fit
    if (S > 13) {
      const px = Math.max(10, Math.min(15, S * 0.46));
      const font = fontL(px, 600);
      for (const r of map.rooms) {
        if (r.floor !== f) continue;
        const [x0, y0, x1, y1] = r.def.rect;
        const [sx, sy] = this.toScreen((x0 + x1 + 1) / 2, y0 + 0.5);
        if (!onScreen(sx, sy, (x1 - x0) * S)) continue;
        const roomW = (x1 - x0 + 1) * S;
        let text = r.name.toUpperCase();
        let w = this.measure(ctx, font, text);
        if (w > roomW - 6) {
          text = text.replace(" OFFICE", "").replace(" CORRIDOR", "").replace(/ \(.*\)/, "").replace("MANAGER'S", "MANAGER");
          w = this.measure(ctx, font, text);
        }
        if (w > roomW - 4) continue;
        const mid = oy + ((y0 + y1 + 1) / 2) * S;
        labels.push({ text, font, color: "rgba(230,227,216,0.5)", box: { x: sx, y: sy + px * 0.35, w, h: px + 2 }, pr: -100, alt: [[sx, mid], [sx, oy + (y1 + 0.5) * S]] });
      }
    }

    // ------------------------------------------------------------ labels, most important first
    // crew names are already placed
    const queue = labels.filter((l) => l.pr < 1000).sort((a, b) => b.pr - a.pr);
    const drawn: PendingLabel[] = labels.filter((l) => l.pr >= 1000);
    for (const l of queue) {
      const b = l.box;
      if (l.pr >= 70) {
        // people, pings, route notes: always shown, nudged clear
        l.box = layout.force(b.w, b.h, b.x, b.y, l.pr >= 80 ? 1 : -1);
        drawn.push(l);
        continue;
      }
      // fixed labels try around their anchor, then give way
      const dy = b.h + 4;
      const cands: [number, number][] = l.alt
        ? [[b.x, b.y], ...l.alt]
        : [[b.x, b.y], [b.x, b.y + dy + S * 0.6], [b.x + b.w / 2 + S * 0.45, b.y + dy * 0.7], [b.x - b.w / 2 - S * 0.45, b.y + dy * 0.7], [b.x, b.y - dy]];
      let got = layout.place(b.w, b.h, cands);
      if (!got && l.text.startsWith("EXIT · ")) {
        l.text = "EXIT";
        const w = this.measure(ctx, l.font, "EXIT");
        got = layout.place(w, b.h, [[b.x, b.y], [b.x, b.y + dy + S * 0.6], [b.x + w / 2 + S * 0.6, b.y + dy * 0.7], [b.x - w / 2 - S * 0.6, b.y + dy * 0.7]]);
      }
      if (got) {
        l.box = got;
        drawn.push(l);
      }
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const l of drawn.reverse()) {
      const b = l.box;
      if (!onScreen(b.x, b.y, b.w)) continue;
      ctx.font = l.font;
      if (l.plate) {
        ctx.fillStyle = "rgba(9,11,12,0.86)";
        rr(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 3);
        ctx.fill();
        ctx.strokeStyle = l.plate;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.strokeStyle = "rgba(7,9,10,0.82)";
        ctx.lineWidth = 3;
        ctx.strokeText(l.text, b.x, b.y + 0.5);
      }
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, b.x, b.y + 0.5);
    }

    // ------------------------------------------------------------ the frame: trouble at the edges, a scale
    const alarm = v.alarms.length > 0 || v.fire;
    const law = v.sirens || v.policeOnSite;
    if (alarm || law) {
      const k = still ? 0.6 : 0.45 + 0.55 * Math.sin(o.time * (law ? 5 : 3.4)) ** 2;
      const rgb = law && (!alarm || Math.sin(o.time * 2.5) > 0 || still) ? "80,150,255" : "255,70,58";
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.hypot(W, H) * 0.56);
      g.addColorStop(0, `rgba(${rgb},0)`);
      g.addColorStop(1, `rgba(${rgb},${0.2 * k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.hypot(W, H) * 0.6);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0.3)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    const metres = 5 * S > 150 ? 2 : 5 * S < 40 ? 10 : 5;
    const bx = 12;
    const by = H - 14 - (o.bottomInset ?? 0);
    ctx.strokeStyle = "rgba(230,227,216,0.6)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + metres * S, by);
    ctx.lineTo(bx + metres * S, by - 4);
    ctx.stroke();
    ctx.font = fontM(10);
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "rgba(230,227,216,0.7)";
    ctx.fillText(`${metres} m`, bx + 4, by - 3);
    ctx.restore();
  }

  private drawProps(ctx: CanvasRenderingContext2D, f: FloorId, S: number, minX: number, minY: number, maxX: number, maxY: number) {
    const [ox, oy] = this.toScreen(0, 0);
    ctx.lineWidth = 1;
    for (const p of this.map.props) {
      const d = p.def;
      if (p.floor !== f || d.type === "pull" || d.type === "loot") continue;
      if (d.x + d.w < minX || d.x > maxX + 1 || d.y + d.h < minY || d.y > maxY + 1) continue;
      const x = ox + d.x * S;
      const y = oy + d.y * S;
      const w = d.w * S;
      const h = d.h * S;
      const cover = COVER.has(d.type);
      const inset = Math.max(1, S * (d.type === "pillar" ? 0.12 : 0.1));
      ctx.fillStyle = cover ? "rgba(18,22,25,0.72)" : "rgba(18,22,25,0.42)";
      ctx.strokeStyle = cover ? "rgba(230,227,216,0.42)" : "rgba(230,227,216,0.24)";
      if (d.type === "stairs") {
        // treads across the flight
        ctx.strokeStyle = "rgba(230,227,216,0.22)";
        ctx.beginPath();
        const along = w >= h;
        const n = Math.max(3, Math.round((along ? d.w : d.h) * 3));
        for (let k = 1; k < n; k++) {
          if (along) {
            ctx.moveTo(x + (w * k) / n, y + 2);
            ctx.lineTo(x + (w * k) / n, y + h - 2);
          } else {
            ctx.moveTo(x + 2, y + (h * k) / n);
            ctx.lineTo(x + w - 2, y + (h * k) / n);
          }
        }
        ctx.stroke();
        continue;
      }
      if (d.type === "plant") {
        ctx.fillStyle = "rgba(60,110,70,0.5)";
        ctx.strokeStyle = "rgba(140,220,150,0.45)";
        ctx.beginPath();
        ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.36, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        continue;
      }
      if (d.type === "pillar") {
        ctx.fillStyle = "rgba(52,60,65,0.95)";
        ctx.strokeStyle = "rgba(207,199,174,0.7)";
        rr(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, S * 0.06);
        ctx.fill();
        ctx.stroke();
        continue;
      }
      const round = d.type === "car" || d.type === "van" ? S * 0.3 : d.type === "sofa" || d.type === "bench" ? S * 0.2 : S * 0.08;
      rr(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, round);
      ctx.fill();
      ctx.stroke();
      if (S < 14) continue;
      if (d.type === "car" || d.type === "van") {
        // windscreen and rear window
        const along = w >= h;
        ctx.strokeStyle = "rgba(150,190,220,0.35)";
        ctx.beginPath();
        for (const k of [0.28, 0.74]) {
          if (along) {
            ctx.moveTo(x + w * k, y + inset * 2.2);
            ctx.lineTo(x + w * k, y + h - inset * 2.2);
          } else {
            ctx.moveTo(x + inset * 2.2, y + h * k);
            ctx.lineTo(x + w - inset * 2.2, y + h * k);
          }
        }
        ctx.stroke();
      } else if (STRIPED.has(d.type)) {
        // shelves and racks: bays along their length
        const along = w >= h;
        const n = Math.max(2, Math.round((along ? d.w : d.h) * 2));
        ctx.strokeStyle = "rgba(230,227,216,0.16)";
        ctx.beginPath();
        for (let k = 1; k < n; k++) {
          if (along) {
            ctx.moveTo(x + (w * k) / n, y + inset);
            ctx.lineTo(x + (w * k) / n, y + h - inset);
          } else {
            ctx.moveTo(x + inset, y + (h * k) / n);
            ctx.lineTo(x + w - inset, y + (h * k) / n);
          }
        }
        ctx.stroke();
      } else if (d.type === "generator" || d.type === "tank") {
        ctx.strokeStyle = "rgba(230,227,216,0.2)";
        ctx.beginPath();
        ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.24, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  private drawDoors(ctx: CanvasRenderingContext2D, v: CrewView, f: FloorId, S: number) {
    for (const d of this.map.doors) {
      if (d.floor !== f) continue;
      const b = v.doors[d.index];
      const [sx, sy] = this.toScreen(d.cx, d.cy);
      if (sx < -S * 3 || sy < -S * 3 || sx > this.W + S * 3 || sy > this.H + S * 3) continue;
      const len = d.def.tiles.length * S;
      const kind = d.def.kind;
      const known = !!b?.known;
      let col = "#8f9698";
      let shut = true;
      let locked = false;
      if (known) {
        if (kind === "shutter") {
          shut = b.down;
          col = b.down ? "#ff5a4e" : "#8cf0a0";
        } else if (kind === "vault") {
          shut = !b.vaultOpen;
          col = b.vaultOpen ? "#8cf0a0" : "#ff5a4e";
        } else {
          shut = !b.open;
          locked = b.locked;
          col = !b.locked ? "#8cf0a0" : b.mode === "lockdown" ? "#ff5a4e" : "#ffb547";
        }
      }
      const th = Math.max(3, S * (kind === "vault" ? 0.42 : 0.26));
      ctx.save();
      ctx.translate(sx, sy);
      if (!d.horizontal) ctx.rotate(Math.PI / 2);
      // now the wall runs along x
      const half = Math.max(1, len / 2 - Math.max(1, S * 0.06));
      // the threshold under the leaf
      ctx.fillStyle = "rgba(9,11,12,0.55)";
      ctx.fillRect(-len / 2, -S * 0.5, len, S);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineCap = "butt";
      if (!known) {
        // nobody has tried it: an empty outline
        ctx.lineWidth = 1.5;
        ctx.fillStyle = "rgba(9,11,12,0.7)";
        ctx.fillRect(-half, -th / 2, half * 2, th);
        ctx.strokeRect(-half + 0.75, -th / 2 + 0.75, half * 2 - 1.5, th - 1.5);
      } else if (kind === "shutter") {
        if (shut) {
          ctx.fillRect(-half, -th / 2, half * 2, th);
          // slats
          ctx.strokeStyle = "rgba(9,11,12,0.6)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let x = -half + th * 0.6; x < half; x += Math.max(3, th * 0.7)) {
            ctx.moveTo(x, -th / 2);
            ctx.lineTo(x, th / 2);
          }
          ctx.stroke();
        } else {
          // rolled up: just the housings at each jamb
          ctx.fillRect(-half, -th / 2, th * 0.7, th);
          ctx.fillRect(half - th * 0.7, -th / 2, th * 0.7, th);
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.moveTo(-half, 0);
          ctx.lineTo(half, 0);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      } else if (shut) {
        ctx.fillRect(-half, -th / 2, half * 2, th);
        if (d.def.glass) {
          // glazing: a pale core
          ctx.fillStyle = "rgba(200,230,245,0.55)";
          ctx.fillRect(-half + 1.5, -th * 0.16, half * 2 - 3, th * 0.32);
        }
        if (kind === "vault") {
          ctx.fillStyle = "#0b0d0e";
          ctx.beginPath();
          ctx.arc(0, 0, th * 0.62, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.beginPath();
          for (let k = 0; k < 3; k++) {
            const a = (k / 3) * Math.PI * 2 + 0.5;
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a) * th * 0.6, Math.sin(a) * th * 0.6);
          }
          ctx.stroke();
        }
      } else {
        // standing open: leaves swung back from each jamb, as on a plan
        const leaves = d.def.tiles.length > 1 || kind === "vault" ? 2 : 1;
        const leaf = leaves === 2 ? half : half * 2;
        ctx.lineWidth = Math.max(2, th * 0.5);
        ctx.beginPath();
        ctx.moveTo(-half, 0);
        ctx.lineTo(-half, -leaf);
        if (leaves === 2) {
          ctx.moveTo(half, 0);
          ctx.lineTo(half, -leaf);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.arc(-half, 0, leaf, -Math.PI / 2, 0);
        if (leaves === 2) {
          ctx.moveTo(half - leaf, 0);
          ctx.arc(half, 0, leaf, Math.PI, Math.PI * 1.5);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      // a lock on what is locked, once there is room to draw it
      if (known && locked && shut && S >= 22) {
        const r = Math.max(5, S * 0.2);
        ctx.fillStyle = "#0b0d0e";
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = col;
        if (b.mode === "lockdown") {
          // padlock
          ctx.fillRect(sx - r * 0.42, sy - r * 0.08, r * 0.84, r * 0.6);
          ctx.beginPath();
          ctx.arc(sx, sy - r * 0.1, r * 0.28, Math.PI, 0);
          ctx.stroke();
        } else {
          // badge reader: a card
          ctx.fillRect(sx - r * 0.5, sy - r * 0.32, r, r * 0.64);
          ctx.fillStyle = "#0b0d0e";
          ctx.fillRect(sx - r * 0.5, sy - r * 0.12, r, r * 0.14);
        }
      }
    }
  }

  private interactIcon(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, r: number, col: string) {
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = Math.max(1.25, r * 0.16);
    ctx.lineCap = "round";
    const u = r * 0.56;
    ctx.beginPath();
    if (kind === "loot") {
      // a banded stack of notes
      ctx.rect(x - u, y - u * 0.62, u * 2, u * 1.24);
      ctx.moveTo(x - u * 0.3, y - u * 0.62);
      ctx.lineTo(x - u * 0.3, y + u * 0.62);
      ctx.moveTo(x + u * 0.3, y - u * 0.62);
      ctx.lineTo(x + u * 0.3, y + u * 0.62);
      ctx.stroke();
    } else if (kind === "panel") {
      // a bolt
      ctx.moveTo(x + u * 0.25, y - u);
      ctx.lineTo(x - u * 0.5, y + u * 0.12);
      ctx.lineTo(x + u * 0.05, y + u * 0.12);
      ctx.lineTo(x - u * 0.25, y + u);
      ctx.lineTo(x + u * 0.5, y - u * 0.12);
      ctx.lineTo(x - u * 0.05, y - u * 0.12);
      ctx.closePath();
      ctx.fill();
    } else if (kind === "generator") {
      ctx.arc(x, y, u * 0.85, 0, Math.PI * 2);
      ctx.moveTo(x - u * 0.4, y + u * 0.1);
      ctx.quadraticCurveTo(x - u * 0.2, y - u * 0.5, x, y);
      ctx.quadraticCurveTo(x + u * 0.2, y + u * 0.5, x + u * 0.4, y - u * 0.1);
      ctx.stroke();
    } else if (kind === "nvr") {
      // tape reels
      ctx.arc(x - u * 0.5, y, u * 0.38, 0, Math.PI * 2);
      ctx.moveTo(x + u * 0.88, y);
      ctx.arc(x + u * 0.5, y, u * 0.38, 0, Math.PI * 2);
      ctx.moveTo(x - u * 0.5, y + u * 0.38);
      ctx.lineTo(x + u * 0.5, y + u * 0.38);
      ctx.stroke();
    } else if (kind === "telecom") {
      // a handset
      ctx.moveTo(x - u * 0.8, y + u * 0.3);
      ctx.quadraticCurveTo(x, y - u * 1.1, x + u * 0.8, y + u * 0.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - u * 0.72, y + u * 0.38, u * 0.26, 0, Math.PI * 2);
      ctx.arc(x + u * 0.72, y + u * 0.38, u * 0.26, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === "safe") {
      ctx.rect(x - u * 0.85, y - u * 0.85, u * 1.7, u * 1.7);
      ctx.moveTo(x + u * 0.42, y);
      ctx.arc(x, y, u * 0.42, 0, Math.PI * 2);
      ctx.stroke();
    } else if (kind === "datacore") {
      // a drive platter stack
      ctx.ellipse(x, y - u * 0.5, u * 0.8, u * 0.3, 0, 0, Math.PI * 2);
      ctx.moveTo(x - u * 0.8, y - u * 0.5);
      ctx.lineTo(x - u * 0.8, y + u * 0.5);
      ctx.ellipse(x, y + u * 0.5, u * 0.8, u * 0.3, 0, Math.PI, 0, true);
      ctx.lineTo(x + u * 0.8, y - u * 0.5);
      ctx.stroke();
    } else {
      // fire pull: a bell
      ctx.moveTo(x - u * 0.7, y + u * 0.45);
      ctx.quadraticCurveTo(x - u * 0.6, y - u * 0.9, x, y - u * 0.9);
      ctx.quadraticCurveTo(x + u * 0.6, y - u * 0.9, x + u * 0.7, y + u * 0.45);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y + u * 0.72, u * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineCap = "butt";
  }

  private drawMember(ctx: CanvasRenderingContext2D, m: CrewMemberView, sx: number, sy: number, r: number, mine: boolean, pulse: number, S: number) {
    const col = ROLE_COLOR[m.role];
    const down = m.status === "apprehended";
    const hidden = m.action?.type === "hide";
    const transit = !!m.transit;
    if (m.flashlight && !down) {
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, S * 5);
      g.addColorStop(0, "rgba(255,240,200,0.24)");
      g.addColorStop(1, "rgba(255,240,200,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, S * 5, m.facing - 0.4, m.facing + 0.4);
      ctx.closePath();
      ctx.fill();
    }
    if (mine && !down) {
      // you: a halo the eye finds first
      const g = ctx.createRadialGradient(sx, sy, r, sx, sy, r * (2.3 + 0.3 * pulse));
      g.addColorStop(0, "rgba(255,255,255,0.22)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // contact shadow
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.arc(sx + r * 0.12, sy + r * 0.2, r * 1.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = hidden ? 0.6 : 1;
    if (!down && !transit) {
      // which way they face
      ctx.fillStyle = col;
      ctx.beginPath();
      const fx = Math.cos(m.facing);
      const fy = Math.sin(m.facing);
      ctx.moveTo(sx + fx * r * 1.62, sy + fy * r * 1.62);
      ctx.lineTo(sx + fx * r * 0.8 - fy * r * 0.62, sy + fy * r * 0.8 + fx * r * 0.62);
      ctx.lineTo(sx + fx * r * 0.8 + fy * r * 0.62, sy + fy * r * 0.8 - fx * r * 0.62);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    if (transit) {
      // in a vent, on the stairs: out of sight
      ctx.fillStyle = "rgba(11,13,14,0.8)";
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.fillStyle = down ? "#5a5f61" : col;
      ctx.fill();
      ctx.strokeStyle = "#0b0d0e";
      ctx.lineWidth = Math.max(1.5, r * 0.16);
      ctx.stroke();
    }
    if (r >= 8) {
      ctx.font = `700 ${Math.round(r * 1.15)}px ${FONT_LABEL}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = transit ? col : "#0b0d0e";
      ctx.fillText(down ? "×" : ROLE_LETTER[m.role], sx, sy + r * 0.06);
    }
    ctx.globalAlpha = 1;
    if (hidden) {
      ctx.strokeStyle = "rgba(230,227,216,0.7)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (mine && !down) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, r + 3.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (m.action && !hidden) {
      // progress on what they are doing
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,225,173,0.22)";
      ctx.beginPath();
      ctx.arc(sx, sy, r + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#ffe1ad";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(sx, sy, r + 8, -Math.PI / 2, -Math.PI / 2 + m.action.progress * Math.PI * 2);
      ctx.stroke();
      ctx.lineCap = "butt";
    }
    if ((m.loot > 0 || m.drive) && !down) {
      // what they are carrying
      const text = m.drive ? "DRIVE" : `$${m.loot}`;
      ctx.font = `700 ${Math.max(9, Math.round(r * 0.95))}px ${FONT_MONO}`;
      const w = ctx.measureText(text).width + 7;
      const h = Math.max(12, r * 1.15);
      const bx = sx + r * 0.75;
      const by = sy + r * 0.55;
      ctx.fillStyle = "#ffb547";
      ctx.strokeStyle = "#0b0d0e";
      ctx.lineWidth = 1.5;
      rr(ctx, bx, by, w, h, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#2a1c05";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, bx + w / 2, by + h / 2 + 0.5);
    }
  }
}

export function tileAt(map: GameMap, f: FloorId, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= map.W || y >= map.H) return 0;
  return map.floors[f].tile[Math.floor(y) * GRID_W + Math.floor(x)];
}
