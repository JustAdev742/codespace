// The crew's tactical map. The floor plan is public (crews do their homework),
// but everything live on it comes from the crew view: what teammates can see
// right now, cameras the crew has spotted, door states they have observed and
// sightings of staff, robots and police.

import { getMap, idx, T_COUNTER, T_DOOR, T_FLOOR, T_OUTDOOR, type GameMap } from "../../sim/map/build";
import { ENTRIES, GRID_W } from "../../sim/map/defs";
import type { CrewRole, FloorId } from "../../sim/types";
import type { CrewView } from "../../sim/views";
import { wallSegments } from "./schematic";

export const ROLE_COLOR: Record<CrewRole, string> = {
  leader: "#ffb547",
  technician: "#6cb6ff",
  scout: "#8cf0a0",
  infiltrator: "#c58cff",
  distractor: "#ff8f6b",
};

const INTERACT_GLYPH: Record<string, string> = {
  panel: "⚡",
  generator: "G",
  nvr: "NVR",
  telecom: "☎",
  safe: "S",
  loot: "$",
  datacore: "D",
  pull: "F",
};

export interface TacticalOpts {
  floor: FloorId;
  time: number;
  target: { f: FloorId; x: number; y: number } | null;
  throwing: boolean;
  pings: { f: FloorId; x: number; y: number; label: string; age: number }[];
  reducedMotion: boolean;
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

  /** Tiles the crew can see right now on this floor: line of sight from each active member. */
  private visible(v: CrewView, f: FloorId): Uint8Array {
    const eyes = v.team.filter((m) => m.f === f && m.status === "active");
    const key = f + "|" + eyes.map((m) => `${Math.round(m.x * 2)},${Math.round(m.y * 2)}`).join(";") + "|" + v.doors.map((d) => (d.open ? 1 : 0)).join("");
    if (key === this.fogKey) return this.fog;
    const map = this.map;
    const fl = map.floors[f];
    const out = new Uint8Array(map.W * map.H);
    const R = 10;
    const blocks = (x: number, y: number) => {
      const i = idx(x, y);
      if (fl.opaque[i]) return true;
      const d = fl.door[i];
      if (d >= 0) {
        const dv = v.doors[d];
        if (!map.doors[d].def.glass && !(dv && dv.open)) return true;
      }
      return false;
    };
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
            if (blocks(px, py)) {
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

  render(ctx: CanvasRenderingContext2D, v: CrewView, o: TacticalOpts) {
    const map = this.map;
    const S = this.scale;
    const f = o.floor;
    const fl = map.floors[f];
    const vis = this.visible(v, f);
    ctx.save();
    ctx.fillStyle = "#07090a";
    ctx.fillRect(0, 0, this.W, this.H);

    // floor tiles, shaded by what the crew believes the lighting is
    const [minX, minY] = this.toWorld(0, 0).map((n) => Math.max(0, Math.floor(n)));
    const [maxX, maxY] = this.toWorld(this.W, this.H).map((n, i) => Math.min(i === 0 ? map.W - 1 : map.H - 1, Math.ceil(n)));
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        const i = idx(tx, ty);
        const t = fl.tile[i];
        if (t !== T_FLOOR && t !== T_DOOR && t !== T_COUNTER && t !== T_OUTDOOR) continue;
        const li = fl.light[i];
        const lvl = li >= 0 ? (v.lights[li] ?? 0.1) : t === T_OUTDOOR ? 0.35 : 0.05;
        const seen = vis[i] === 1;
        const base = t === T_OUTDOOR ? [34, 38, 44] : [40 + lvl * 70, 42 + lvl * 64, 40 + lvl * 46];
        const k = seen ? 1 : 0.42;
        ctx.fillStyle = `rgb(${base[0] * k},${base[1] * k},${base[2] * k})`;
        const [sx, sy] = this.toScreen(tx, ty);
        ctx.fillRect(sx, sy, S + 0.6, S + 0.6);
        if (t === T_COUNTER) {
          ctx.fillStyle = "rgba(0,0,0,0.35)";
          ctx.fillRect(sx + S * 0.15, sy, S * 0.7, S);
        }
      }
    }

    // props
    ctx.strokeStyle = "rgba(232,226,208,0.16)";
    ctx.lineWidth = 1;
    for (const p of map.props) {
      if (p.floor !== f || p.def.type === "stairs") continue;
      const [sx, sy] = this.toScreen(p.def.x, p.def.y);
      ctx.strokeRect(sx + 2, sy + 2, p.def.w * S - 4, p.def.h * S - 4);
    }

    // walls
    ctx.strokeStyle = "#cfc7ae";
    ctx.lineWidth = Math.max(2, S * 0.18);
    ctx.lineCap = "square";
    ctx.beginPath();
    for (const s of wallSegments(map, f)) {
      const [ax, ay] = this.toScreen(s.x0, s.y0);
      const [bx, by] = this.toScreen(s.x1, s.y1);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();

    // room names
    if (S > 14) {
      ctx.font = `600 ${Math.min(13, S * 0.5)}px "Barlow Condensed", sans-serif`;
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(232,226,208,0.32)";
      for (const r of map.rooms) {
        if (r.floor !== f) continue;
        const [sx, sy] = this.toScreen(r.cx + 0.5, r.def.rect[1] + 0.9);
        ctx.fillText(r.name.toUpperCase(), sx, sy);
      }
    }

    // stairs, lift and vents
    ctx.font = `600 ${Math.max(10, S * 0.42)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const p of map.portals) {
      const [sx, sy] = this.toScreen(p.x + 0.5, p.y + 0.5);
      ctx.strokeStyle = "rgba(232,226,208,0.6)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx - S * 0.9, sy - S * 0.9, S * 1.8, S * 1.8);
      ctx.fillStyle = "rgba(232,226,208,0.8)";
      ctx.fillText(p.kind === "stairs" ? "⇅" : "LIFT", sx, sy);
    }
    map.vents.forEach((vt, i) => {
      for (const e of [vt.a, vt.b]) {
        if (e.f !== f) continue;
        const [sx, sy] = this.toScreen(e.x + 0.5, e.y + 0.5);
        const open = v.vents[i];
        ctx.strokeStyle = open ? "rgba(140,240,160,0.8)" : "rgba(255,90,78,0.9)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sx - S * 0.35, sy - S * 0.35, S * 0.7, S * 0.7);
        if (!open) {
          ctx.beginPath();
          ctx.moveTo(sx - S * 0.35, sy - S * 0.35);
          ctx.lineTo(sx + S * 0.35, sy + S * 0.35);
          ctx.stroke();
        }
      }
    });

    // objectives and useful equipment
    for (const it of map.interacts) {
      if (it.floor !== f) continue;
      const [sx, sy] = this.toScreen(it.cx, it.cy);
      const g = INTERACT_GLYPH[it.kind] ?? "?";
      const hot = it.kind === "loot" || it.kind === "datacore";
      const r = S * 0.42;
      ctx.fillStyle = hot ? "rgba(255,181,71,0.22)" : "rgba(108,182,255,0.16)";
      ctx.strokeStyle = hot ? "#ffb547" : "rgba(108,182,255,0.8)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.rect(sx - r, sy - r, r * 2, r * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = hot ? "#ffe1ad" : "#cfe5ff";
      ctx.font = `600 ${Math.max(9, S * (g.length > 1 ? 0.28 : 0.45))}px "IBM Plex Mono", monospace`;
      ctx.fillText(g, sx, sy + 0.5);
    }

    // doors as the crew last saw them
    for (const d of map.doors) {
      if (d.floor !== f) continue;
      const b = v.doors[d.index];
      const [sx, sy] = this.toScreen(d.cx, d.cy);
      const len = d.def.tiles.length * S;
      const kind = d.def.kind;
      let col = "rgba(170,175,170,0.7)";
      if (b?.known) {
        if (kind === "shutter") col = b.down ? "#ff5a4e" : "#8cf0a0";
        else if (kind === "vault") col = b.vaultOpen ? "#8cf0a0" : "#ff5a4e";
        else col = !b.locked ? "#8cf0a0" : b.mode === "lockdown" ? "#ff5a4e" : "#ffb547";
      }
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(3, S * 0.28);
      if (!b?.known) ctx.setLineDash([S * 0.2, S * 0.15]);
      ctx.beginPath();
      if (d.horizontal) {
        ctx.moveTo(sx - len / 2 + 2, sy);
        ctx.lineTo(sx + len / 2 - 2, sy);
      } else {
        ctx.moveTo(sx, sy - len / 2 + 2);
        ctx.lineTo(sx, sy + len / 2 - 2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // exits
    ctx.font = `600 ${Math.max(10, S * 0.42)}px "Barlow Condensed", sans-serif`;
    for (const e of ENTRIES) {
      if (e.floor !== f) continue;
      const [sx, sy] = this.toScreen(e.spawn[0] + 0.5, e.spawn[1] + 0.5);
      ctx.fillStyle = "rgba(140,240,160,0.85)";
      ctx.fillText(`EXIT · ${e.name.toUpperCase()}`, sx, sy - S * 0.8);
      ctx.strokeStyle = "rgba(140,240,160,0.6)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, S * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // known cameras and their cones
    for (const c of v.cams) {
      if (c.f !== f) continue;
      const [sx, sy] = this.toScreen(c.x + 0.5, c.y + 0.5);
      const live = c.status === "ok";
      const hot = live && c.watched !== false;
      const half = ((c.fov / 2) * Math.PI) / 180;
      ctx.fillStyle = !live ? "rgba(160,160,160,0.07)" : c.watched ? "rgba(255,90,78,0.26)" : hot ? "rgba(255,90,78,0.14)" : "rgba(255,181,71,0.08)";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, c.range * S, c.yaw - half, c.yaw + half);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = live ? "#ff5a4e" : "#8b9093";
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(3, S * 0.22), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f4efe2";
      ctx.font = `500 ${Math.max(9, S * 0.36)}px "IBM Plex Mono", monospace`;
      ctx.fillText(c.id + (c.status === "looped" ? " LOOP" : c.status === "obscured" ? " BLIND" : c.watched ? " WATCHED" : ""), sx, sy - S * 0.55);
    }

    // fog: dim what nobody can see right now
    ctx.fillStyle = "rgba(4,5,6,0.32)";
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        const i = idx(tx, ty);
        if (vis[i] || fl.tile[i] === 0) continue;
        const [sx, sy] = this.toScreen(tx, ty);
        ctx.fillRect(sx, sy, S + 0.6, S + 0.6);
      }
    }

    // other people the crew has seen recently
    for (const p of v.others) {
      if (p.f !== f) continue;
      const [sx, sy] = this.toScreen(p.x, p.y);
      const a = Math.max(0.25, 1 - (v.t - p.at) / 20);
      ctx.globalAlpha = a;
      const r = S * 0.36;
      if (p.kind === "robot") {
        ctx.fillStyle = "#e4e1d6";
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          ctx[k ? "lineTo" : "moveTo"](sx + Math.cos(ang) * r, sy + Math.sin(ang) * r);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = p.kind === "police" ? "#6cb6ff" : "#f4efe2";
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        if (p.kind === "police") {
          ctx.strokeStyle = "#6cb6ff";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx, sy, r * 1.8, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.fillStyle = "#f4efe2";
      ctx.font = `600 ${Math.max(9, S * 0.36)}px "Barlow Condensed", sans-serif`;
      ctx.fillText(p.kind === "police" ? "POLICE" : p.kind === "robot" ? "ROBOT" : "STAFF", sx, sy + r + S * 0.35);
      ctx.globalAlpha = 1;
    }

    // pings
    for (const p of o.pings) {
      if (p.f !== f) continue;
      const [sx, sy] = this.toScreen(p.x, p.y);
      const k = o.reducedMotion ? 0.5 : (o.time * 1.2) % 1;
      ctx.strokeStyle = `rgba(255,181,71,${1 - k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, S * (0.4 + k * 1.2), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#ffb547";
      ctx.font = `600 ${Math.max(10, S * 0.42)}px "Barlow Condensed", sans-serif`;
      ctx.fillText(p.label.toUpperCase(), sx, sy - S * 0.9);
    }

    // my route and destination
    const me = v.team.find((m) => m.id === v.me);
    const route = v.route ? v.route.slice(v.routeAt) : [];
    if (me && route.length && me.f === f) {
      ctx.strokeStyle = "rgba(255,181,71,0.75)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      const [mx, my] = this.toScreen(me.x, me.y);
      ctx.moveTo(mx, my);
      for (const s of route) {
        if (s.f !== f) break;
        const [px, py] = this.toScreen(s.x + 0.5, s.y + 0.5);
        ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (o.target && o.target.f === f) {
      const [tx, ty] = this.toScreen(o.target.x, o.target.y);
      ctx.strokeStyle = "#ffb547";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx - 6, ty - 6);
      ctx.lineTo(tx + 6, ty + 6);
      ctx.moveTo(tx + 6, ty - 6);
      ctx.lineTo(tx - 6, ty + 6);
      ctx.stroke();
    }
    if (o.throwing && me && me.f === f) {
      const [mx, my] = this.toScreen(me.x, me.y);
      ctx.strokeStyle = "rgba(255,143,107,0.8)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(mx, my, 7.5 * S, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // the crew
    // names stack upwards instead of overprinting when the crew bunches up
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const labelAt = (text: string, x: number, y: number, h: number) => {
      const w = ctx.measureText(text).width;
      let ly = y;
      while (placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 2 && Math.abs(p.y - ly) < h)) ly -= h;
      placed.push({ x, y: ly, w, h });
      // a backing plate keeps names readable over room and exit labels
      const fill = ctx.fillStyle;
      ctx.fillStyle = "rgba(11,13,14,0.72)";
      ctx.fillRect(x - w / 2 - 3, ly - h / 2, w + 6, h);
      ctx.fillStyle = fill;
      ctx.fillText(text, x, ly);
    };
    // draw me last (on top), but label me first (closest to the dot)
    const team = [...v.team].sort((a, b) => (a.id === v.me ? 1 : b.id === v.me ? -1 : 0));
    const labels: { text: string; x: number; y: number; h: number; mine: boolean; loot: string | null; ly: number }[] = [];
    for (const m of team) {
      if (m.f !== f || m.status === "escaped") continue;
      const [sx, sy] = this.toScreen(m.x, m.y);
      const r = S * 0.4;
      const col = ROLE_COLOR[m.role];
      const down = m.status === "apprehended";
      if (m.flashlight && !down) {
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, S * 5);
        g.addColorStop(0, "rgba(255,240,200,0.18)");
        g.addColorStop(1, "rgba(255,240,200,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.arc(sx, sy, S * 5, m.facing - 0.4, m.facing + 0.4);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = down ? "#555" : col;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      // facing tick
      ctx.strokeStyle = "#0b0d0e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(m.facing) * r, sy + Math.sin(m.facing) * r);
      ctx.stroke();
      if (m.id === v.me) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, r + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (m.action) {
        ctx.strokeStyle = "#ffe1ad";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(sx, sy, r + 8, -Math.PI / 2, -Math.PI / 2 + m.action.progress * Math.PI * 2);
        ctx.stroke();
      }
      ctx.font = `600 ${Math.max(10, S * 0.42)}px "Barlow Condensed", sans-serif`;
      const fs = Math.max(10, S * 0.42);
      labels.push({
        text: down ? `${m.name} (caught)` : m.name,
        x: sx,
        y: sy - r - S * 0.4,
        h: fs + 2,
        mine: m.id === v.me,
        loot: m.loot || m.drive ? (m.drive ? "DRIVE" : `$×${m.loot}`) : null,
        ly: sy + r + S * 0.4,
      });
    }
    labels.sort((a, b) => Number(b.mine) - Number(a.mine));
    ctx.font = `600 ${Math.max(10, S * 0.42)}px "Barlow Condensed", sans-serif`;
    ctx.textAlign = "center";
    for (const l of labels) {
      ctx.fillStyle = l.mine ? "#ffffff" : "#f4efe2";
      labelAt(l.text, l.x, l.y, l.h);
      if (l.loot) {
        ctx.fillStyle = "#ffb547";
        ctx.fillText(l.loot, l.x, l.ly);
      }
    }
    ctx.restore();
  }
}

export function tileAt(map: GameMap, f: FloorId, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= map.W || y >= map.H) return 0;
  return map.floors[f].tile[Math.floor(y) * GRID_W + Math.floor(x)];
}
