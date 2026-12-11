// Schematic floor plan for the operator: a blueprint of one floor drawn from
// the map, overlaid with the live state the security system knows: door locks,
// camera coverage, light and power, alarms, sensors, robots, police and the
// last known positions of tagged intruders.

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, type GameMap, type MapDoor } from "../../sim/map/build";
import { GRID_W } from "../../sim/map/defs";
import type { DeployKind } from "../../sim/prep";
import type { DoorMode, FloorId } from "../../sim/types";
import type { OpView } from "../../sim/views";

export type Pick =
  | { kind: "door"; id: string }
  | { kind: "cam"; id: string }
  | { kind: "robot"; id: string }
  | { kind: "light"; id: string }
  | { kind: "track"; id: string }
  | { kind: "sensor"; id: string }
  | { kind: "vent"; id: string }
  | { kind: "tile"; f: FloorId; x: number; y: number };

export interface SchematicOpts {
  floor: FloorId;
  selected: Pick | null;
  hover: Pick | null;
  /** robot awaiting a destination */
  targeting: string | null;
  time: number;
  reducedMotion: boolean;
}

interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// per building: the map ids differ in their walls, so the cache is keyed by the map itself
const wallCache = new WeakMap<GameMap, Map<FloorId, Seg[]>>();

export function wallSegments(map: GameMap, f: FloorId): Seg[] {
  let perFloor = wallCache.get(map);
  if (!perFloor) wallCache.set(map, (perFloor = new Map()));
  const hit = perFloor.get(f);
  if (hit) return hit;
  const fl = map.floors[f];
  const open = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= map.W || y >= map.H) return false;
    const t = fl.tile[idx(x, y)];
    return t === T_FLOOR || t === T_DOOR || t === T_COUNTER || t === T_OUTDOOR;
  };
  const segs: Seg[] = [];
  // horizontal edges
  for (let y = 0; y <= map.H; y++) {
    let start = -1;
    for (let x = 0; x <= map.W; x++) {
      const edge = x < map.W && open(x, y - 1) !== open(x, y);
      if (edge && start < 0) start = x;
      if (!edge && start >= 0) {
        segs.push({ x0: start, y0: y, x1: x, y1: y });
        start = -1;
      }
    }
  }
  for (let x = 0; x <= map.W; x++) {
    let start = -1;
    for (let y = 0; y <= map.H; y++) {
      const edge = y < map.H && open(x - 1, y) !== open(x, y);
      if (edge && start < 0) start = y;
      if (!edge && start >= 0) {
        segs.push({ x0: x, y0: start, x1: x, y1: y });
        start = -1;
      }
    }
  }
  perFloor.set(f, segs);
  return segs;
}

export const DOOR_COLORS = {
  open: "#8cf0a0",
  secure: "#ffb547",
  lockdown: "#ff5a4e",
  released: "#c58cff",
  dead: "#6c7378",
};


/** One piece of the operator's pre-shift equipment, as the plan and the live view both describe it. */
export interface DeployMark {
  kind: DeployKind;
  f: FloorId;
  x: number;
  y: number;
  door?: string;
  /** when it went off, in match seconds; null while it is waiting */
  firedAt?: number | null;
}

/** The equipment the simulation reports in the operator view. Absent until the simulation provides it. */
export function deploysOf(v: OpView): DeployMark[] {
  const d = (v as unknown as { deploys?: DeployMark[] }).deploys;
  return Array.isArray(d) ? d : [];
}

const PAPER = "#e8e2d0";
const INK = "#101417";
const PLAN_GREEN = "#8cf0a0";
const PLAN_AMBER = "#ffb547";
const PLAN_RED = "#ff5a4e";

const NEIGH4: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Which way a wall-mounted decoy faces: towards the room beside it. */
function wallFacing(map: GameMap, f: FloorId, x: number, y: number): number {
  const fl = map.floors[f];
  let street: number | null = null;
  for (const [dx, dy] of NEIGH4) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
    const i = idx(nx, ny);
    if (fl.tile[i] === T_FLOOR && fl.room[i] >= 0) return Math.atan2(dy, dx);
    if (fl.tile[i] === T_OUTDOOR && street === null) street = Math.atan2(dy, dx);
  }
  return street ?? 0;
}

export type PlanLayer = "cameras" | "doors" | "equipment" | "intel";
export type PlanPick =
  | { kind: "cam"; id: string }
  | { kind: "door"; id: string }
  | { kind: "deploy"; i: number }
  | { kind: "entry"; id: string }
  | { kind: "tile"; f: FloorId; x: number; y: number };

export interface PlanSite {
  f: FloorId;
  x: number;
  y: number;
  door?: string;
}

export interface PlanOpts {
  floor: FloorId;
  layer: PlanLayer;
  /** the cameras on the wall, in slot order */
  wall: string[];
  hoverCam: string | null;
  /** tiles a camera sees (see prepLogic.camTiles) */
  camTiles: (id: string) => number[];
  /** how many wall cameras see each tile, per floor */
  coverage: { tiles: [Map<number, number>, Map<number, number>] };
  /** the mode a door starts in */
  doorMode: (d: MapDoor) => DoorMode;
  /** can the planner change this door? */
  canSet: (d: MapDoor) => boolean;
  hoverDoor: string | null;
  deploys: DeployMark[];
  hoverDeploy: number | null;
  /** equipment being placed, and whether a site is valid for it */
  tool: DeployKind | null;
  siteOk: ((s: PlanSite) => boolean) | null;
  ghost: { kind: DeployKind; site: PlanSite; ok: boolean } | null;
  entries: { id: string; name: string; floor: FloorId; spawn: [number, number]; door: string; likely: boolean }[];
  hoverEntry: string | null;
  target: { f: FloorId; x: number; y: number; kind: "vault" | "datacore" } | null;
  time: number;
  reducedMotion: boolean;
}

export class Schematic {
  map: GameMap = getMap();
  scale = 10;
  ox = 0;
  oy = 0;
  zoom = 1;
  panX = 0;
  panY = 0;
  private W = 0;
  private H = 0;

  layout(W: number, H: number) {
    this.W = W;
    this.H = H;
    const pad = 12;
    const base = Math.min((W - pad * 2) / this.map.W, (H - pad * 2) / this.map.H);
    this.scale = base * this.zoom;
    const cw = this.map.W * this.scale;
    const ch = this.map.H * this.scale;
    // clamp the pan so the plan never leaves the panel
    const maxX = Math.max(0, (cw - W) / 2 + pad);
    const maxY = Math.max(0, (ch - H) / 2 + pad);
    this.panX = Math.max(-maxX, Math.min(maxX, this.panX));
    this.panY = Math.max(-maxY, Math.min(maxY, this.panY));
    this.ox = (W - cw) / 2 + this.panX;
    this.oy = (H - ch) / 2 + this.panY;
  }

  setZoom(z: number, anchorX?: number, anchorY?: number) {
    const nz = Math.max(1, Math.min(3.5, z));
    if (anchorX !== undefined && anchorY !== undefined) {
      const wx = (anchorX - this.ox) / this.scale;
      const wy = (anchorY - this.oy) / this.scale;
      this.zoom = nz;
      this.layout(this.W, this.H);
      this.panX += anchorX - (this.ox + wx * this.scale);
      this.panY += anchorY - (this.oy + wy * this.scale);
      this.layout(this.W, this.H);
    } else {
      this.zoom = nz;
      this.layout(this.W, this.H);
    }
  }

  toScreen(x: number, y: number): [number, number] {
    return [this.ox + x * this.scale, this.oy + y * this.scale];
  }

  toWorld(px: number, py: number): [number, number] {
    return [(px - this.ox) / this.scale, (py - this.oy) / this.scale];
  }

  render(ctx: CanvasRenderingContext2D, v: OpView, o: SchematicOpts) {
    const map = this.map;
    const S = this.scale;
    const f = o.floor;
    const fl = map.floors[f];
    ctx.save();
    ctx.fillStyle = "#101417";
    ctx.fillRect(0, 0, this.W, this.H);

    // blueprint grid
    ctx.strokeStyle = "rgba(232,226,208,0.035)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= map.W; x += 2) {
      const [sx] = this.toScreen(x, 0);
      ctx.moveTo(sx, this.oy);
      ctx.lineTo(sx, this.oy + map.H * S);
    }
    for (let y = 0; y <= map.H; y += 2) {
      const [, sy] = this.toScreen(0, y);
      ctx.moveTo(this.ox, sy);
      ctx.lineTo(this.ox + map.W * S, sy);
    }
    ctx.stroke();

    const pulse = o.reducedMotion ? 0.6 : 0.5 + 0.5 * Math.sin(o.time * 5);
    const activeAlarms = new Set(v.alarms.filter((a) => a.active).map((a) => a.id));
    const zonePowered = new Map(v.zones.map((z) => [z.id, z.powered]));

    // rooms: tinted by light, hatched when unpowered, flashing when alarmed
    for (const r of map.rooms) {
      if (r.floor !== f) continue;
      const [x0, y0, x1, y1] = r.def.rect;
      const [sx, sy] = this.toScreen(x0, y0);
      const w = (x1 - x0 + 1) * S;
      const h = (y1 - y0 + 1) * S;
      const lightLevels = map.lights.filter((l) => l.room === r.index).map((l) => v.lights[l.index] ?? 0);
      const lvl = lightLevels.length ? Math.max(...lightLevels) : 0;
      ctx.fillStyle = `rgba(232,226,208,${0.025 + lvl * 0.075})`;
      ctx.fillRect(sx, sy, w, h);
      if (!zonePowered.get(r.def.zone)) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(sx, sy, w, h);
        ctx.clip();
        ctx.strokeStyle = "rgba(255,90,78,0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = -h; k < w; k += 7) {
          ctx.moveTo(sx + k, sy + h);
          ctx.lineTo(sx + k + h, sy);
        }
        ctx.stroke();
        ctx.restore();
      }
      if (activeAlarms.has(r.def.alarm)) {
        ctx.fillStyle = `rgba(255,90,78,${0.08 + 0.14 * pulse})`;
        ctx.fillRect(sx, sy, w, h);
      }
    }
    // outdoor ground
    for (let i = 0; i < fl.tile.length; i++) {
      if (fl.tile[i] !== T_OUTDOOR) continue;
      const [sx, sy] = this.toScreen(i % GRID_W, Math.floor(i / GRID_W));
      ctx.fillStyle = "rgba(120,140,160,0.05)";
      ctx.fillRect(sx, sy, S + 0.5, S + 0.5);
    }

    // light selection highlight
    if (o.selected?.kind === "light" || o.hover?.kind === "light") {
      for (const pk of [o.selected, o.hover]) {
        if (pk?.kind !== "light") continue;
        const l = map.lightById.get(pk.id);
        if (!l || l.floor !== f) continue;
        ctx.fillStyle = pk === o.selected ? "rgba(255,181,71,0.16)" : "rgba(255,181,71,0.08)";
        for (const t of l.tiles) {
          const [sx, sy] = this.toScreen(t % GRID_W, Math.floor(t / GRID_W));
          ctx.fillRect(sx, sy, S + 0.5, S + 0.5);
        }
      }
    }

    this.fabric(ctx, f, v.elevator.locked || v.elevator.halted);

    // camera cones
    const viewing = new Set(v.op.viewing);
    for (const c of map.cameras) {
      if (c.floor !== f) continue;
      const cv = v.cams[c.index];
      const [sx, sy] = this.toScreen(c.x, c.y);
      const half = (c.def.fov / 2) * (Math.PI / 180);
      const r = c.def.range * S;
      const watched = viewing.has(c.id);
      const focus = v.op.focus === c.id;
      const dead = cv.status !== "ok" && cv.status !== "interference";
      const motion = v.t - cv.motionAt < 3;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, r, cv.yaw - half, cv.yaw + half);
      ctx.closePath();
      ctx.fillStyle = dead ? "rgba(255,90,78,0.04)" : focus ? "rgba(140,240,160,0.16)" : watched ? "rgba(140,240,160,0.09)" : "rgba(232,226,208,0.035)";
      ctx.fill();
      if (watched || this.isPick(o.hover, "cam", c.id) || this.isPick(o.selected, "cam", c.id)) {
        ctx.strokeStyle = focus ? "rgba(140,240,160,0.7)" : "rgba(140,240,160,0.35)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      // camera body
      ctx.fillStyle = dead ? "#ff5a4e" : cv.status === "interference" ? "#ffb547" : watched ? "#8cf0a0" : "#b8b2a0";
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(2.5, S * 0.32), 0, Math.PI * 2);
      ctx.fill();
      if (motion) {
        ctx.strokeStyle = `rgba(255,90,78,${0.4 + 0.6 * pulse})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(5, S * 0.7), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (S >= 9) {
        ctx.font = `500 ${Math.max(8, S * 0.62)}px "IBM Plex Mono", monospace`;
        ctx.fillStyle = watched ? "#8cf0a0" : "rgba(232,226,208,0.55)";
        ctx.fillText(c.id, sx + S * 0.45, sy - S * 0.4);
      }
      if (this.isPick(o.selected, "cam", c.id)) this.ring(ctx, sx, sy, S * 0.9, "#ffd27a");
    }

    // doors
    for (const d of map.doors) {
      if (d.floor !== f) continue;
      const dv = v.doors[d.index];
      const xs = d.def.tiles.map((t) => t[0]);
      const ys = d.def.tiles.map((t) => t[1]);
      const [ax, ay] = this.toScreen(Math.min(...xs), Math.min(...ys));
      const [bx, by] = this.toScreen(Math.max(...xs) + 1, Math.max(...ys) + 1);
      let col = dv.released ? DOOR_COLORS.released : !dv.powered ? DOOR_COLORS.dead : dv.locked ? (dv.mode === "lockdown" ? DOOR_COLORS.lockdown : DOOR_COLORS.secure) : DOOR_COLORS.open;
      if (d.def.kind === "shutter") col = dv.down ? "#c9ced2" : "rgba(201,206,210,0.35)";
      if (d.def.kind === "vault") col = dv.vaultOpen ? "#ff5a4e" : "#c9ced2";
      if (dv.forced) col = "#ff5a4e";
      ctx.fillStyle = "#101417";
      ctx.fillRect(ax, ay, bx - ax, by - ay);
      ctx.strokeStyle = col;
      ctx.lineWidth = d.def.kind === "shutter" && dv.down ? Math.max(2, S * 0.35) : Math.max(1.5, S * 0.22);
      ctx.beginPath();
      if (d.horizontal) {
        ctx.moveTo(ax + 1, (ay + by) / 2);
        ctx.lineTo(bx - 1, (ay + by) / 2);
      } else {
        ctx.moveTo((ax + bx) / 2, ay + 1);
        ctx.lineTo((ax + bx) / 2, by - 1);
      }
      if (d.def.kind === "shutter" && !dv.down) ctx.setLineDash([2, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (dv.forced) {
        ctx.strokeStyle = "#ff5a4e";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.moveTo(bx, ay);
        ctx.lineTo(ax, by);
        ctx.stroke();
      }
      if (d.def.kind === "vault") {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc((ax + bx) / 2, (ay + by) / 2 + S * 0.9, S * 0.8, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (dv.moving || dv.closing) this.ring(ctx, (ax + bx) / 2, (ay + by) / 2, S * (0.8 + 0.4 * pulse), "#ffb547");
      const sel = this.isPick(o.selected, "door", d.id);
      const hov = this.isPick(o.hover, "door", d.id);
      if (sel || hov) {
        ctx.strokeStyle = sel ? "#ffd27a" : "rgba(255,210,122,0.6)";
        ctx.lineWidth = 1;
        ctx.strokeRect(ax - 3, ay - 3, bx - ax + 6, by - ay + 6);
      }
    }

    // vents
    for (const vent of map.vents) {
      const vi = v.vents.find((x) => x.id === vent.id);
      const ends = [vent.a, vent.b].filter((e) => e.f === f);
      if (!ends.length) continue;
      ctx.strokeStyle = vi?.open ? "rgba(108,182,255,0.55)" : "rgba(255,90,78,0.8)";
      ctx.lineWidth = 1.2;
      if (ends.length === 2) {
        const [ax, ay] = this.toScreen(vent.a.x + 0.5, vent.a.y + 0.5);
        const [bx, by] = this.toScreen(vent.b.x + 0.5, vent.b.y + 0.5);
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const e of ends) {
        const [sx, sy] = this.toScreen(e.x + 0.5, e.y + 0.5);
        ctx.strokeRect(sx - S * 0.32, sy - S * 0.32, S * 0.64, S * 0.64);
        if (ends.length === 1) {
          ctx.font = `500 ${Math.max(8, S * 0.55)}px "IBM Plex Mono", monospace`;
          ctx.fillStyle = ctx.strokeStyle;
          ctx.fillText(`${vent.id}↕`, sx + S * 0.45, sy + S * 0.2);
        }
        if (this.isPick(o.selected, "vent", vent.id)) this.ring(ctx, sx, sy, S * 0.8, "#ffd27a");
      }
    }

    // motion sensors
    for (const s of v.sensors) {
      const def = map.sensors.find((x) => x.id === s.id)!;
      const room = map.roomById.get(def.room)!;
      if (room.floor !== f) continue;
      const [sx, sy] = this.toScreen(room.def.rect[0] + 0.7, room.def.rect[1] + 0.7);
      ctx.fillStyle = s.armed ? "#ffb547" : "rgba(232,226,208,0.3)";
      ctx.beginPath();
      ctx.moveTo(sx, sy - S * 0.35);
      ctx.lineTo(sx + S * 0.35, sy);
      ctx.lineTo(sx, sy + S * 0.35);
      ctx.lineTo(sx - S * 0.35, sy);
      ctx.closePath();
      ctx.fill();
      if (this.isPick(o.selected, "sensor", s.id)) this.ring(ctx, sx, sy, S * 0.7, "#ffd27a");
    }

    // the operator's own equipment from the pre-shift plan
    for (const m of deploysOf(v)) {
      if (m.f !== f) continue;
      this.drawDeploy(ctx, m, { fired: m.firedAt != null, pulse });
    }

    // interactables of interest
    for (const it of map.interacts) {
      if (it.floor !== f) continue;
      const [sx, sy] = this.toScreen(it.cx, it.cy);
      const glyph = it.kind === "loot" ? "$" : it.kind === "panel" ? "⚡" : it.kind === "generator" ? "G" : it.kind === "nvr" ? "R" : it.kind === "datacore" ? "D" : it.kind === "telecom" ? "T" : it.kind === "safe" ? "S" : "F";
      ctx.font = `600 ${Math.max(8, S * 0.7)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = "rgba(232,226,208,0.45)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(glyph, sx, sy);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    // room labels
    if (S >= 8) {
      ctx.font = `600 ${Math.max(8, Math.min(12, S * 0.7))}px "Barlow Condensed", sans-serif`;
      ctx.fillStyle = "rgba(232,226,208,0.42)";
      ctx.textAlign = "center";
      for (const r of map.rooms) {
        if (r.floor !== f) continue;
        const w = (r.def.rect[2] - r.def.rect[0] + 1) * S;
        if (w < 44) continue;
        const [sx, sy] = this.toScreen(r.def.rect[0] + (r.def.rect[2] - r.def.rect[0] + 1) / 2, r.def.rect[3] + 0.6);
        ctx.fillText(r.name.toUpperCase(), sx, sy);
      }
      ctx.textAlign = "left";
    }

    // contacts (unverified): pulsing question rings
    for (const c of v.contacts) {
      if (c.f !== f) continue;
      const [sx, sy] = this.toScreen(c.x, c.y);
      const a = Math.max(0.15, 1 - (v.t - c.at) / 30);
      ctx.strokeStyle = `rgba(255,181,71,${a})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, S * (0.6 + 0.5 * pulse), 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = `600 ${Math.max(8, S * 0.7)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = `rgba(255,181,71,${a})`;
      ctx.fillText("?", sx - S * 0.2, sy + S * 0.25);
    }

    // tracks: last known positions of tagged intruders
    for (const t of v.tracks) {
      if (t.f !== f) continue;
      const [sx, sy] = this.toScreen(t.x, t.y);
      const fade = t.live ? 1 : Math.max(0.25, 1 - (v.t - t.at) / 60);
      ctx.strokeStyle = `rgba(255,90,78,${fade})`;
      ctx.fillStyle = t.live ? "#ff5a4e" : "rgba(0,0,0,0)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(3.5, S * 0.42), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = `500 ${Math.max(8, S * 0.58)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = `rgba(255,140,130,${fade})`;
      ctx.fillText(t.live ? t.label : `${t.label} · ${Math.round(v.t - t.at)}s`, sx + S * 0.6, sy - S * 0.5);
      if (this.isPick(o.selected, "track", t.id)) this.ring(ctx, sx, sy, S * 0.9, "#ffd27a");
    }

    // people seen on feeds right now
    for (const a of v.actors) {
      if (a.f !== f || a.kind === "robot") continue;
      if (a.kind === "person" && a.tagged) continue; // drawn as tracks
      const [sx, sy] = this.toScreen(a.x, a.y);
      ctx.fillStyle = a.kind === "police" ? "#6cb6ff" : a.look.startsWith("staff") ? "#d8f0ff" : "#ffb547";
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(2.5, S * 0.3), 0, Math.PI * 2);
      ctx.fill();
    }

    // robots
    for (const r of v.robots) {
      if (r.f !== f) continue;
      const [sx, sy] = this.toScreen(r.x, r.y);
      const rr = Math.max(4, S * 0.5);
      ctx.fillStyle = r.status !== "active" ? "#6c7378" : r.battery < 15 ? "#ff5a4e" : "#e8e2d0";
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + Math.PI / 6;
        const px = sx + Math.cos(ang) * rr;
        const py = sy + Math.sin(ang) * rr;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#101417";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(r.facing) * rr, sy + Math.sin(r.facing) * rr);
      ctx.stroke();
      ctx.font = `600 ${Math.max(8, S * 0.6)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = "#e8e2d0";
      ctx.fillText(r.id, sx + rr + 2, sy + rr);
      if (this.isPick(o.selected, "robot", r.id) || o.targeting === r.id) this.ring(ctx, sx, sy, rr + 4, "#ffd27a");
    }

    // police target marker
    if (v.police.target && v.police.target.f === f) {
      const [sx, sy] = this.toScreen(v.police.target.x, v.police.target.y);
      ctx.strokeStyle = "#6cb6ff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx - S * 0.7, sy);
      ctx.lineTo(sx + S * 0.7, sy);
      ctx.moveTo(sx, sy - S * 0.7);
      ctx.lineTo(sx, sy + S * 0.7);
      ctx.stroke();
      this.ring(ctx, sx, sy, S * 0.9, "#6cb6ff");
    }
    ctx.restore();
  }

  /** props, counters, walls, stairs and the lift: the fixed fabric of a floor */
  private fabric(ctx: CanvasRenderingContext2D, f: FloorId, liftBad: boolean) {
    const map = this.map;
    const S = this.scale;
    const fl = map.floors[f];
    // props (faint)
    ctx.strokeStyle = "rgba(232,226,208,0.18)";
    ctx.lineWidth = 1;
    for (const p of map.props) {
      if (p.floor !== f || p.def.type === "pull" || p.def.type === "stairs") continue;
      const [sx, sy] = this.toScreen(p.def.x, p.def.y);
      ctx.strokeRect(sx + 1.5, sy + 1.5, p.def.w * S - 3, p.def.h * S - 3);
    }
    for (let i = 0; i < fl.tile.length; i++) {
      if (fl.tile[i] !== T_COUNTER) continue;
      const [sx, sy] = this.toScreen(i % GRID_W, Math.floor(i / GRID_W));
      ctx.fillStyle = "rgba(232,226,208,0.12)";
      ctx.fillRect(sx + 2, sy, S - 4, S);
    }

    // walls
    ctx.strokeStyle = "#d8d0b8";
    ctx.lineWidth = Math.max(1.5, S * 0.16);
    ctx.lineCap = "square";
    ctx.beginPath();
    for (const s of wallSegments(map, f)) {
      const [ax, ay] = this.toScreen(s.x0, s.y0);
      const [bx, by] = this.toScreen(s.x1, s.y1);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();

    // stairs and lift
    for (const p of map.portals) {
      const [sx, sy] = this.toScreen(p.x + 0.5, p.y + 0.5);
      ctx.strokeStyle = p.kind === "elevator" && liftBad ? "#ff5a4e" : "rgba(232,226,208,0.55)";
      ctx.lineWidth = 1.2;
      if (p.kind === "stairs") {
        for (let k = -2; k <= 2; k++) {
          ctx.beginPath();
          ctx.moveTo(sx - S * 1.4, sy + k * S * 0.35);
          ctx.lineTo(sx + S * 1.4, sy + k * S * 0.35);
          ctx.stroke();
        }
      } else {
        ctx.strokeRect(sx - S * 0.9, sy - S * 0.9, S * 1.8, S * 1.8);
        ctx.beginPath();
        ctx.moveTo(sx - S * 0.9, sy - S * 0.9);
        ctx.lineTo(sx + S * 0.9, sy + S * 0.9);
        ctx.moveTo(sx + S * 0.9, sy - S * 0.9);
        ctx.lineTo(sx - S * 0.9, sy + S * 0.9);
        ctx.stroke();
      }
    }

  }

  private doorBox(d: MapDoor): [number, number, number, number] {
    const xs = d.def.tiles.map((t) => t[0]);
    const ys = d.def.tiles.map((t) => t[1]);
    const [ax, ay] = this.toScreen(Math.min(...xs), Math.min(...ys));
    const [bx, by] = this.toScreen(Math.max(...xs) + 1, Math.max(...ys) + 1);
    return [ax, ay, bx, by];
  }

  /** One piece of equipment: a diamond (sensor), a hatched square (mat), a dashed camera (decoy) or a plate on a door (reinforcement). */
  drawDeploy(ctx: CanvasRenderingContext2D, m: DeployMark, o: { alpha?: number; fired?: boolean; pulse?: number; ghost?: boolean; ok?: boolean; ring?: boolean } = {}) {
    const S = this.scale;
    const col = o.fired || (o.ghost && o.ok === false) ? PLAN_RED : PAPER;
    ctx.save();
    ctx.globalAlpha = o.alpha ?? 1;
    ctx.lineWidth = Math.max(1.4, S * 0.12);
    ctx.strokeStyle = col;
    let cx = 0;
    let cy = 0;
    if (m.kind === "reinforce") {
      const d = m.door ? this.map.doorById.get(m.door) : undefined;
      if (!d) {
        ctx.restore();
        return;
      }
      const [ax, ay, bx, by] = this.doorBox(d);
      cx = (ax + bx) / 2;
      cy = (ay + by) / 2;
      ctx.globalAlpha = (o.alpha ?? 1) * 0.5;
      ctx.lineWidth = Math.max(3, S * 0.55);
      ctx.beginPath();
      if (d.horizontal) {
        ctx.moveTo(ax, cy);
        ctx.lineTo(bx, cy);
      } else {
        ctx.moveTo(cx, ay);
        ctx.lineTo(cx, by);
      }
      ctx.stroke();
      ctx.globalAlpha = o.alpha ?? 1;
      ctx.lineWidth = Math.max(1.4, S * 0.14);
      ctx.strokeRect(ax - 2, ay - 2, bx - ax + 4, by - ay + 4);
      const r = Math.max(3.5, S * 0.34);
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.rect(cx - r, cy - r, r * 2, r * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.55, cy);
      ctx.lineTo(cx + r * 0.55, cy);
      ctx.moveTo(cx, cy - r * 0.55);
      ctx.lineTo(cx, cy + r * 0.55);
      ctx.stroke();
    } else {
      [cx, cy] = this.toScreen(m.x + 0.5, m.y + 0.5);
      if (m.kind === "sensor") {
        const r = Math.max(4, S * 0.46);
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx + r, cy);
        ctx.lineTo(cx, cy + r);
        ctx.lineTo(cx - r, cy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.3, r * 0.22), 0, Math.PI * 2);
        ctx.fill();
      } else if (m.kind === "mat") {
        const r = Math.max(4, S * 0.42);
        ctx.fillStyle = o.fired ? "rgba(255,90,78,0.35)" : "rgba(232,226,208,0.16)";
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const k of [-0.5, 0.5]) {
          ctx.moveTo(cx - r, cy + k * r * 2 - r);
          ctx.lineTo(cx + r, cy + k * r * 2 + r);
        }
        ctx.stroke();
      } else {
        // decoy: a camera housing drawn dashed, with the cone it pretends to have
        const face = wallFacing(this.map, m.f, m.x, m.y);
        const r = Math.max(3.5, S * 0.34);
        ctx.fillStyle = "rgba(255,181,71,0.07)";
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, S * 3, face - 0.45, face + 0.45);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.lineWidth = Math.max(1.4, S * 0.12);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(face) * r * 1.5, cy + Math.sin(face) * r * 1.5);
        ctx.stroke();
      }
    }
    if (o.fired) this.ring(ctx, cx, cy, S * (0.9 + 0.4 * (o.pulse ?? 0)), PLAN_RED);
    if (o.ring) this.ring(ctx, cx, cy, S * 0.95, "#ffd27a");
    ctx.restore();
  }

  /**
   * The planner's drawing of a floor: the blueprint with what the operator is setting up
   * (camera coverage, planned door modes, equipment, the ways in) on top. `layer` decides
   * which of those is in front.
   */
  renderPlan(ctx: CanvasRenderingContext2D, o: PlanOpts) {
    const map = this.map;
    const S = this.scale;
    const f = o.floor;
    const fl = map.floors[f];
    const front = o.layer;
    const pulse = o.reducedMotion ? 0.6 : 0.5 + 0.5 * Math.sin(o.time * 4);
    ctx.save();
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, this.W, this.H);

    // blueprint grid
    ctx.strokeStyle = "rgba(232,226,208,0.04)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= map.W; x += 2) {
      const [sx] = this.toScreen(x, 0);
      ctx.moveTo(sx, this.oy);
      ctx.lineTo(sx, this.oy + map.H * S);
    }
    for (let y = 0; y <= map.H; y += 2) {
      const [, sy] = this.toScreen(0, y);
      ctx.moveTo(this.ox, sy);
      ctx.lineTo(this.ox + map.W * S, sy);
    }
    ctx.stroke();

    // rooms, tinted warmer the more they matter
    for (const r of map.rooms) {
      if (r.floor !== f) continue;
      const [x0, y0, x1, y1] = r.def.rect;
      const [sx, sy] = this.toScreen(x0, y0);
      const lv = r.def.level;
      ctx.fillStyle = lv >= 3 ? "rgba(255,181,71,0.085)" : lv === 2 ? "rgba(255,181,71,0.05)" : `rgba(232,226,208,${0.02 + lv * 0.012})`;
      ctx.fillRect(sx, sy, (x1 - x0 + 1) * S, (y1 - y0 + 1) * S);
    }
    for (let i = 0; i < fl.tile.length; i++) {
      if (fl.tile[i] !== T_OUTDOOR) continue;
      const [sx, sy] = this.toScreen(i % GRID_W, Math.floor(i / GRID_W));
      ctx.fillStyle = "rgba(120,140,160,0.05)";
      ctx.fillRect(sx, sy, S + 0.5, S + 0.5);
    }

    // what the wall sees: tinted tiles, brighter where cameras overlap
    const seen = o.coverage.tiles[f];
    const base = front === "cameras" ? 0.13 : 0.06;
    for (const [i, n] of seen) {
      const [sx, sy] = this.toScreen(i % GRID_W, Math.floor(i / GRID_W));
      ctx.fillStyle = `rgba(140,240,160,${base + (front === "cameras" ? 0.05 : 0.02) * Math.min(n - 1, 2)})`;
      ctx.fillRect(sx, sy, S + 0.5, S + 0.5);
    }
    // the camera under the pointer: what it would add
    if (o.hoverCam) {
      const cam = map.cameraById.get(o.hoverCam);
      if (cam && cam.floor === f) {
        ctx.fillStyle = "rgba(255,181,71,0.2)";
        for (const i of o.camTiles(o.hoverCam)) {
          const [sx, sy] = this.toScreen(i % GRID_W, Math.floor(i / GRID_W));
          ctx.fillRect(sx, sy, S + 0.5, S + 0.5);
        }
      }
    }
    // valid places for the tool in hand
    if (front === "equipment" && o.tool && o.siteOk) {
      const kind = o.tool;
      ctx.fillStyle = `rgba(255,181,71,${0.1 + 0.06 * pulse})`;
      if (kind === "reinforce") {
        for (const d of map.doors) {
          if (d.floor !== f) continue;
          if (!o.siteOk({ f, x: d.def.tiles[0][0], y: d.def.tiles[0][1], door: d.id })) continue;
          const [ax, ay, bx, by] = this.doorBox(d);
          ctx.fillRect(ax - 3, ay - 3, bx - ax + 6, by - ay + 6);
        }
      } else {
        for (let y = 0; y < map.H; y++)
          for (let x = 0; x < map.W; x++) {
            if (!o.siteOk({ f, x, y })) continue;
            const [sx, sy] = this.toScreen(x, y);
            ctx.fillRect(sx + 1, sy + 1, S - 2, S - 2);
          }
      }
    }

    this.fabric(ctx, f, false);

    // doors with the mode they will start in
    for (const d of map.doors) {
      if (d.floor !== f) continue;
      const mode = o.doorMode(d);
      const [ax, ay, bx, by] = this.doorBox(d);
      let col = mode === "lockdown" ? PLAN_RED : mode === "secure" ? PLAN_AMBER : PLAN_GREEN;
      if (d.def.kind === "shutter" || d.def.kind === "vault") col = "#c9ced2";
      const main = front === "doors";
      ctx.globalAlpha = main || d.def.kind === "shutter" || d.def.kind === "vault" ? 1 : 0.62;
      ctx.fillStyle = INK;
      ctx.fillRect(ax, ay, bx - ax, by - ay);
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.5, S * (main ? 0.3 : 0.2));
      ctx.beginPath();
      if (d.horizontal) {
        ctx.moveTo(ax + 1, (ay + by) / 2);
        ctx.lineTo(bx - 1, (ay + by) / 2);
      } else {
        ctx.moveTo((ax + bx) / 2, ay + 1);
        ctx.lineTo((ax + bx) / 2, by - 1);
      }
      if (d.def.kind === "shutter") ctx.setLineDash([2, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (d.def.kind === "vault") {
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc((ax + bx) / 2, (ay + by) / 2 + S * 0.9, S * 0.8, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (main && o.canSet(d) && S >= 8) {
        ctx.font = `700 ${Math.max(9, S * 0.62)}px "IBM Plex Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const [cx, cy] = [(ax + bx) / 2, (ay + by) / 2];
        const lx = cx + (d.horizontal ? 0 : S * 1.05);
        const ly = cy + (d.horizontal ? -S * 1.05 : 0);
        // a small disc behind the letter so it reads over room labels and walls
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.arc(lx, ly, Math.max(6, S * 0.62), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.fillText(mode === "lockdown" ? "L" : mode === "secure" ? "B" : "O", lx, ly + 0.5);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      }
      ctx.globalAlpha = 1;
      if (o.hoverDoor === d.id) {
        ctx.strokeStyle = "#ffd27a";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(ax - 3, ay - 3, bx - ax + 6, by - ay + 6);
      }
    }

    // equipment
    o.deploys.forEach((m, i) => {
      if (m.f !== f) return;
      this.drawDeploy(ctx, m, { alpha: front === "equipment" ? 1 : 0.6, ring: o.hoverDeploy === i });
    });

    // cameras: the wall in green with its slot number, the rest hollow
    const chosen = new Map(o.wall.map((id, i) => [id, i + 1]));
    for (const c of map.cameras) {
      if (c.floor !== f) continue;
      const [sx, sy] = this.toScreen(c.x, c.y);
      const slot = chosen.get(c.id);
      const half = (c.def.fov / 2) * (Math.PI / 180);
      const yaw = (c.def.yaw * Math.PI) / 180;
      const main = front === "cameras";
      const hot = o.hoverCam === c.id;
      if (slot || (main && hot)) {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.arc(sx, sy, c.def.range * S, yaw - half, yaw + half);
        ctx.closePath();
        ctx.strokeStyle = hot ? "rgba(255,210,122,0.8)" : "rgba(140,240,160,0.4)";
        ctx.lineWidth = 1;
        if (!hot) ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const r = Math.max(3, S * (slot ? 0.38 : 0.3));
      ctx.globalAlpha = main || slot ? 1 : 0.5;
      ctx.fillStyle = slot ? PLAN_GREEN : INK;
      ctx.strokeStyle = slot ? PLAN_GREEN : PAPER;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // a short tick for the direction it faces
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(yaw) * r * 1.9, sy + Math.sin(yaw) * r * 1.9);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (slot && S >= 7) {
        ctx.font = `700 ${Math.max(9, S * 0.6)}px "IBM Plex Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = INK;
        ctx.fillText(String(slot), sx, sy + 0.5);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      }
      if (main && S >= 9) {
        ctx.font = `500 ${Math.max(8, S * 0.55)}px "IBM Plex Mono", monospace`;
        ctx.fillStyle = slot ? PLAN_GREEN : "rgba(232,226,208,0.6)";
        ctx.fillText(c.id, sx + r + 3, sy - r);
      }
      if (hot) this.ring(ctx, sx, sy, r + 4, "#ffd27a");
    }

    // what is worth protecting
    if (o.target && o.target.f === f) {
      const [sx, sy] = this.toScreen(o.target.x, o.target.y);
      ctx.strokeStyle = PLAN_AMBER;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(sx, sy, S * (1.1 + 0.15 * pulse), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `700 ${Math.max(9, S * 0.7)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = PLAN_AMBER;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(o.target.kind === "datacore" ? "D" : "$", sx, sy);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    // room labels
    if (S >= 8) {
      ctx.font = `600 ${Math.max(8, Math.min(12, S * 0.7))}px "Barlow Condensed", sans-serif`;
      ctx.fillStyle = "rgba(232,226,208,0.5)";
      ctx.textAlign = "center";
      for (const r of map.rooms) {
        if (r.floor !== f) continue;
        const w = (r.def.rect[2] - r.def.rect[0] + 1) * S;
        const text = r.name.toUpperCase();
        // a label that does not fit its room is left off rather than printed over the next one
        if (w < 44 || ctx.measureText(text).width > w - 4) continue;
        const [sx, sy] = this.toScreen(r.def.rect[0] + (r.def.rect[2] - r.def.rect[0] + 1) / 2, r.def.rect[3] + 0.6);
        ctx.fillText(text, sx, sy);
      }
      ctx.textAlign = "left";
    }

    // the ways in: an arrow from the street to the door, solid when the crew may come that way tonight
    for (const e of o.entries) {
      if (e.floor !== f) continue;
      const door = map.doorById.get(e.door);
      if (!door) continue;
      const [dx, dy] = this.toScreen(door.cx, door.cy);
      const [px, py] = this.toScreen(e.spawn[0] + 0.5, e.spawn[1] + 0.5);
      const ang = Math.atan2(dy - py, dx - px);
      const emph = front === "intel";
      const a = e.likely ? (emph ? 1 : 0.75) : emph ? 0.4 : 0.22;
      const hot = o.hoverEntry === e.id;
      ctx.globalAlpha = hot ? 1 : a;
      ctx.strokeStyle = e.likely ? PLAN_AMBER : PAPER;
      ctx.fillStyle = e.likely ? PLAN_AMBER : PAPER;
      ctx.lineWidth = Math.max(1.5, S * 0.18) * (hot ? 1.4 : 1);
      const len = Math.min(S * 4.2, Math.hypot(dx - px, dy - py));
      const tx = dx - Math.cos(ang) * S * 0.9;
      const ty = dy - Math.sin(ang) * S * 0.9;
      const bx = tx - Math.cos(ang) * len;
      const by = ty - Math.sin(ang) * len;
      ctx.setLineDash(e.likely ? [] : [3, 4]);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - Math.cos(ang - 0.5) * S * 0.9, ty - Math.sin(ang - 0.5) * S * 0.9);
      ctx.lineTo(tx - Math.cos(ang + 0.5) * S * 0.9, ty - Math.sin(ang + 0.5) * S * 0.9);
      ctx.closePath();
      ctx.fill();
      if (e.likely && emph) this.ring(ctx, dx, dy, S * (1.1 + 0.35 * pulse), PLAN_AMBER);
      if ((emph || hot) && S >= 7) {
        ctx.font = `600 ${Math.max(9, Math.min(13, S * 0.75))}px "Barlow Condensed", sans-serif`;
        ctx.textAlign = "center";
        const tw = ctx.measureText(e.name.toUpperCase()).width;
        const lx = Math.max(tw / 2 + 6, Math.min(this.W - tw / 2 - 6, bx - Math.cos(ang) * S * 0.2));
        const ly = Math.max(S * 1.1, Math.min(this.H - 6, by - Math.sin(ang) * S * 0.2 - S * 0.5));
        ctx.fillStyle = INK;
        ctx.globalAlpha = 0.75;
        ctx.fillRect(lx - tw / 2 - 3, ly - S * 0.75, tw + 6, S * 1.05);
        ctx.globalAlpha = hot ? 1 : a;
        ctx.fillStyle = e.likely ? PLAN_AMBER : PAPER;
        ctx.fillText(e.name.toUpperCase(), lx, ly);
        ctx.textAlign = "left";
      }
      ctx.globalAlpha = 1;
    }

    // the equipment about to be placed
    if (o.ghost && o.ghost.site.f === f) {
      this.drawDeploy(ctx, { kind: o.ghost.kind, ...o.ghost.site }, { alpha: 0.75, ghost: true, ok: o.ghost.ok });
    }
    ctx.restore();
  }

  /** What is under the pointer on the planner's plan. */
  planHit(layer: PlanLayer, f: FloorId, px: number, py: number, o: { wall: string[]; deploys: DeployMark[]; entries: { id: string; floor: FloorId; spawn: [number, number]; door: string }[] }): PlanPick {
    const map = this.map;
    const S = this.scale;
    const [wx, wy] = this.toWorld(px, py);
    const tol = Math.max(0.8, 10 / S);
    const cam = () => {
      let best: string | null = null;
      let bd = tol;
      for (const c of map.cameras) {
        if (c.floor !== f) continue;
        const d = Math.hypot(c.x - wx, c.y - wy);
        if (d < bd) {
          bd = d;
          best = c.id;
        }
      }
      return best ? ({ kind: "cam", id: best } as const) : null;
    };
    const door = () => {
      let best: string | null = null;
      let bd = Infinity;
      for (const d of map.doors) {
        if (d.floor !== f) continue;
        const dd = Math.hypot(d.cx - wx, d.cy - wy);
        if (dd < bd && dd <= tol + (d.def.tiles.length > 1 ? 0.7 : 0.2)) {
          bd = dd;
          best = d.id;
        }
      }
      return best ? ({ kind: "door", id: best } as const) : null;
    };
    const deploy = () => {
      for (let i = o.deploys.length - 1; i >= 0; i--) {
        const m = o.deploys[i];
        if (m.f !== f) continue;
        if (m.kind === "reinforce") {
          const d = m.door ? map.doorById.get(m.door) : undefined;
          if (d && Math.hypot(d.cx - wx, d.cy - wy) <= tol + 0.6) return { kind: "deploy", i } as const;
        } else if (Math.hypot(m.x + 0.5 - wx, m.y + 0.5 - wy) <= tol) return { kind: "deploy", i } as const;
      }
      return null;
    };
    const entry = () => {
      for (const e of o.entries) {
        if (e.floor !== f) continue;
        const d = map.doorById.get(e.door);
        if (!d) continue;
        // anywhere along the arrow from the street to the door
        const x0 = e.spawn[0] + 0.5;
        const y0 = e.spawn[1] + 0.5;
        const dx = d.cx - x0;
        const dy = d.cy - y0;
        const len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((wx - x0) * dx + (wy - y0) * dy) / len2));
        if (Math.hypot(x0 + dx * t - wx, y0 + dy * t - wy) <= tol + 0.4) return { kind: "entry", id: e.id } as const;
      }
      return null;
    };
    const order = layer === "cameras" ? [cam, deploy, door, entry] : layer === "doors" ? [door, cam, deploy, entry] : layer === "equipment" ? [deploy, door, cam, entry] : [entry, door, cam, deploy];
    for (const fn of order) {
      const hit = fn();
      if (hit) return hit;
    }
    return { kind: "tile", f, x: wx, y: wy };
  }

  private isPick(p: Pick | null, kind: Pick["kind"], id: string): boolean {
    return !!p && p.kind === kind && "id" in p && p.id === id;
  }

  private ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, col: string) {
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** What is under the pointer, in priority order. */
  hitTest(v: OpView, floor: FloorId, px: number, py: number): Pick {
    const map = this.map;
    const S = this.scale;
    const [wx, wy] = this.toWorld(px, py);
    const near = (x: number, y: number, r: number) => Math.hypot(x - wx, y - wy) <= r;
    const tol = Math.max(0.7, 9 / S);
    for (const r of v.robots) if (r.f === floor && near(r.x, r.y, tol)) return { kind: "robot", id: r.id };
    for (const t of v.tracks) if (t.f === floor && near(t.x, t.y, tol)) return { kind: "track", id: t.id };
    for (const c of map.cameras) if (c.floor === floor && near(c.x, c.y, tol)) return { kind: "cam", id: c.id };
    let bestDoor: string | null = null;
    let bd = Infinity;
    for (const d of map.doors) {
      if (d.floor !== floor) continue;
      const dd = Math.hypot(d.cx - wx, d.cy - wy);
      if (dd < bd && dd <= tol + (d.def.tiles.length > 1 ? 0.6 : 0)) {
        bd = dd;
        bestDoor = d.id;
      }
    }
    if (bestDoor) return { kind: "door", id: bestDoor };
    for (const vent of map.vents)
      for (const e of [vent.a, vent.b]) if (e.f === floor && near(e.x + 0.5, e.y + 0.5, tol * 0.8)) return { kind: "vent", id: vent.id };
    for (const s of map.sensors) {
      const room = map.roomById.get(s.room)!;
      if (room.floor === floor && near(room.def.rect[0] + 0.7, room.def.rect[1] + 0.7, tol * 0.8)) return { kind: "sensor", id: s.id };
    }
    const tx = Math.floor(wx);
    const ty = Math.floor(wy);
    if (tx >= 0 && ty >= 0 && tx < map.W && ty < map.H) {
      const li = map.floors[floor].light[idx(tx, ty)];
      if (li >= 0 && map.lights[li].fixedLevel === null) return { kind: "light", id: map.lights[li].id };
    }
    return { kind: "tile", f: floor, x: wx, y: wy };
  }
}
