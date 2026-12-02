// Schematic floor plan for the operator: a blueprint of one floor drawn from
// the map, overlaid with the live state the security system knows: door locks,
// camera coverage, light and power, alarms, sensors, robots, police and the
// last known positions of tagged intruders.

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, type GameMap } from "../../sim/map/build";
import { GRID_W } from "../../sim/map/defs";
import type { FloorId } from "../../sim/types";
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

const wallCache = new Map<FloorId, Seg[]>();

export function wallSegments(map: GameMap, f: FloorId): Seg[] {
  const hit = wallCache.get(f);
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
  wallCache.set(f, segs);
  return segs;
}

export const DOOR_COLORS = {
  open: "#8cf0a0",
  secure: "#ffb547",
  lockdown: "#ff5a4e",
  released: "#c58cff",
  dead: "#6c7378",
};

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
      ctx.strokeStyle = p.kind === "elevator" && (v.elevator.locked || v.elevator.halted) ? "#ff5a4e" : "rgba(232,226,208,0.55)";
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
