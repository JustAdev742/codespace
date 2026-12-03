// Draws one moment of a night replay on the floor plan: everyone where they
// really were, doors as they stood, the crew's recent trail, and pings where
// alerts fired and where the operator acted. The plan itself (rooms, walls,
// props) is drawn once per floor and size and reused.

import { T_COUNTER, T_OUTDOOR } from "../../sim/map/build";
import { GRID_W } from "../../sim/map/defs";
import { frameAt, replayPos, RF, type Replay } from "../../sim/replay";
import type { FloorId } from "../../sim/types";
import { DOOR_COLORS, Schematic, wallSegments } from "./schematic";

const TRAIL_S = 40;
const MARK_S = 7;

export const REPLAY_COLORS = {
  crew: "#ff5a4e",
  staff: "#d8d0b8",
  police: "#6cb6ff",
  robot: "#8cf0a0",
  loot: "#ffd27a",
  op: "#6ce0e8",
};

const DOOR_CODE_COLOR: Record<string, string> = {
  o: DOOR_COLORS.open,
  s: DOOR_COLORS.secure,
  l: DOOR_COLORS.lockdown,
  r: DOOR_COLORS.released,
  x: "#ff5a4e",
  d: "#c9ced2",
  u: "rgba(201,206,210,0.35)",
  v: "#ff5a4e",
  c: "#c9ced2",
};

export class ReplayView {
  readonly plan = new Schematic();
  private base: HTMLCanvasElement | null = null;
  private baseKey = "";

  /** The floor most of the crew stood on at time t (ground floor if nobody). */
  busiestFloor(r: Replay, t: number): FloorId {
    const count = [0, 0];
    r.actors.forEach((a, i) => {
      if (a.kind !== "crew") return;
      const p = replayPos(r, i, t);
      if (p && !(p.flags & RF.gone)) count[p.f] += p.flags & RF.caught ? 0.5 : 1;
    });
    return count[1] > count[0] ? 1 : 0;
  }

  render(ctx: CanvasRenderingContext2D, W: number, H: number, dpr: number, r: Replay, t: number, floor: FloorId) {
    const plan = this.plan;
    plan.layout(W, H);
    const S = plan.scale;
    this.drawBase(ctx, W, H, dpr, floor);

    const k = frameAt(r, t);
    const frame = r.frames[k];
    const map = plan.map;

    // doors as they stood
    if (frame) {
      for (const d of map.doors) {
        if (d.floor !== floor) continue;
        const code = frame.d[d.index] ?? "o";
        const xs = d.def.tiles.map((p) => p[0]);
        const ys = d.def.tiles.map((p) => p[1]);
        const [ax, ay] = plan.toScreen(Math.min(...xs), Math.min(...ys));
        const [bx, by] = plan.toScreen(Math.max(...xs) + 1, Math.max(...ys) + 1);
        ctx.fillStyle = "#101417";
        ctx.fillRect(ax, ay, bx - ax, by - ay);
        ctx.strokeStyle = DOOR_CODE_COLOR[code] ?? DOOR_COLORS.open;
        ctx.lineWidth = code === "d" ? Math.max(2, S * 0.35) : Math.max(1.5, S * 0.22);
        if (code === "u") ctx.setLineDash([2, 3]);
        ctx.beginPath();
        if (d.horizontal) {
          ctx.moveTo(ax + 1, (ay + by) / 2);
          ctx.lineTo(bx - 1, (ay + by) / 2);
        } else {
          ctx.moveTo((ax + bx) / 2, ay + 1);
          ctx.lineTo((ax + bx) / 2, by - 1);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        if (code === "x") {
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.moveTo(bx, ay);
          ctx.lineTo(ax, by);
          ctx.stroke();
        }
      }
    }

    // the crew's recent trail, fading with age
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    r.actors.forEach((a, i) => {
      if (a.kind !== "crew") return;
      const from = frameAt(r, t - TRAIL_S);
      let prev: [number, number] | null = null;
      for (let j = Math.max(0, from); j <= k; j++) {
        const fr = r.frames[j];
        if (fr.a.length <= i * 4 || fr.a[i * 4] !== floor || fr.a[i * 4 + 3] & RF.gone) {
          prev = null;
          continue;
        }
        const p = plan.toScreen(fr.a[i * 4 + 1] / 10, fr.a[i * 4 + 2] / 10);
        if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < S * 4) {
          const age = (t - fr.t) / TRAIL_S;
          ctx.strokeStyle = `rgba(255,90,78,${Math.max(0.05, 0.55 * (1 - age))})`;
          ctx.lineWidth = Math.max(1.5, S * 0.22);
          ctx.beginPath();
          ctx.moveTo(prev[0], prev[1]);
          ctx.lineTo(p[0], p[1]);
          ctx.stroke();
        }
        prev = p;
      }
    });

    // pings where things happened in the last few seconds
    for (const m of r.marks) {
      if (m.t > t) break;
      if (t - m.t > MARK_S || !m.at || m.at.f !== floor) continue;
      const age = (t - m.t) / MARK_S;
      const [sx, sy] = plan.toScreen(m.at.x + 0.5, m.at.y + 0.5);
      const col = m.kind === "op" ? "108,224,232" : m.kind === "critical" ? "255,90,78" : "255,181,71";
      ctx.strokeStyle = `rgba(${col},${0.9 * (1 - age)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, S * (0.8 + age * 2.2), 0, Math.PI * 2);
      ctx.stroke();
    }

    // people, robots and police
    const labels: { x: number; y: number; text: string }[] = [];
    r.actors.forEach((a, i) => {
      const p = replayPos(r, i, t);
      if (!p || p.f !== floor || p.flags & RF.gone) return;
      const [sx, sy] = plan.toScreen(p.x + 0.5, p.y + 0.5);
      const caught = !!(p.flags & RF.caught);
      if (a.kind === "robot") {
        const s = Math.max(5, S * 0.7);
        ctx.fillStyle = REPLAY_COLORS.robot;
        ctx.fillRect(sx - s / 2, sy - s / 2, s, s);
        return;
      }
      const rad = a.kind === "crew" ? Math.max(4, S * 0.48) : Math.max(3, S * 0.36);
      ctx.fillStyle = caught ? "#6c7378" : REPLAY_COLORS[a.kind];
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
      if (a.kind !== "crew") return;
      if (p.flags & RF.loot) {
        ctx.strokeStyle = REPLAY_COLORS.loot;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, rad + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (p.flags & RF.tagged && !caught) {
        ctx.strokeStyle = "#ffb547";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(sx, sy, rad + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (caught) {
        ctx.strokeStyle = "#101417";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx - rad * 0.6, sy - rad * 0.6);
        ctx.lineTo(sx + rad * 0.6, sy + rad * 0.6);
        ctx.moveTo(sx + rad * 0.6, sy - rad * 0.6);
        ctx.lineTo(sx - rad * 0.6, sy + rad * 0.6);
        ctx.stroke();
      }
      labels.push({ x: sx, y: sy - rad - 4, text: a.name.split(" ")[0] });
    });

    // crew names on plates, nudged apart when people bunch up
    ctx.font = `600 ${Math.max(10, Math.min(13, S * 0.9))}px "IBM Plex Sans", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const l of labels) {
      const w = ctx.measureText(l.text).width + 8;
      const h = 15;
      let y = l.y;
      for (let tries = 0; tries < 6; tries++) {
        const box = { x0: l.x - w / 2, x1: l.x + w / 2, y0: y - h, y1: y };
        if (!placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) break;
        y -= h + 1;
      }
      placed.push({ x0: l.x - w / 2, x1: l.x + w / 2, y0: y - h, y1: y });
      ctx.fillStyle = "rgba(16,20,23,0.85)";
      ctx.fillRect(l.x - w / 2, y - h, w, h);
      ctx.fillStyle = "#ffd9d4";
      ctx.fillText(l.text, l.x, y - 1);
    }
  }

  /** Rooms, ground, props, counters and walls: static, so cached per floor and size. */
  private drawBase(ctx: CanvasRenderingContext2D, W: number, H: number, dpr: number, floor: FloorId) {
    const key = `${floor}|${W}|${H}|${dpr}`;
    if (key !== this.baseKey || !this.base) {
      const c = this.base ?? document.createElement("canvas");
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      const b = c.getContext("2d")!;
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.paintBase(b, W, H, floor);
      this.base = c;
      this.baseKey = key;
    }
    ctx.drawImage(this.base, 0, 0, W, H);
  }

  private paintBase(ctx: CanvasRenderingContext2D, W: number, H: number, f: FloorId) {
    const plan = this.plan;
    const map = plan.map;
    const S = plan.scale;
    const fl = map.floors[f];
    ctx.fillStyle = "#101417";
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < fl.tile.length; i++) {
      if (fl.tile[i] !== T_OUTDOOR) continue;
      const [sx, sy] = plan.toScreen(i % GRID_W, Math.floor(i / GRID_W));
      ctx.fillStyle = "rgba(120,140,160,0.06)";
      ctx.fillRect(sx, sy, S + 0.5, S + 0.5);
    }
    ctx.font = `500 ${Math.max(9, Math.min(11, S * 0.7))}px "IBM Plex Sans", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const r of map.rooms) {
      if (r.floor !== f) continue;
      const [x0, y0, x1, y1] = r.def.rect;
      const [sx, sy] = plan.toScreen(x0, y0);
      const w = (x1 - x0 + 1) * S;
      const h = (y1 - y0 + 1) * S;
      ctx.fillStyle = r.def.id === "vault" ? "rgba(255,210,122,0.07)" : "rgba(232,226,208,0.045)";
      ctx.fillRect(sx, sy, w, h);
    }
    ctx.strokeStyle = "rgba(232,226,208,0.14)";
    ctx.lineWidth = 1;
    for (const p of map.props) {
      if (p.floor !== f || p.def.type === "pull" || p.def.type === "stairs") continue;
      const [sx, sy] = plan.toScreen(p.def.x, p.def.y);
      ctx.strokeRect(sx + 1.5, sy + 1.5, p.def.w * S - 3, p.def.h * S - 3);
    }
    for (let i = 0; i < fl.tile.length; i++) {
      if (fl.tile[i] !== T_COUNTER) continue;
      const [sx, sy] = plan.toScreen(i % GRID_W, Math.floor(i / GRID_W));
      ctx.fillStyle = "rgba(232,226,208,0.1)";
      ctx.fillRect(sx + 2, sy, S - 4, S);
    }
    ctx.strokeStyle = "#cfc7af";
    ctx.lineWidth = Math.max(1.5, S * 0.16);
    ctx.lineCap = "square";
    ctx.beginPath();
    for (const s of wallSegments(map, f)) {
      const [ax, ay] = plan.toScreen(s.x0, s.y0);
      const [bx, by] = plan.toScreen(s.x1, s.y1);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    // room names, faint, where they fit
    ctx.fillStyle = "rgba(232,226,208,0.32)";
    for (const r of map.rooms) {
      if (r.floor !== f) continue;
      const [x0, y0, x1] = r.def.rect;
      const w = (x1 - x0 + 1) * S;
      const name = r.def.name;
      if (ctx.measureText(name).width > w - 6) continue;
      const [cx, cy] = plan.toScreen((x0 + x1 + 1) / 2, y0 + 0.9);
      ctx.fillText(name, cx, cy);
    }
  }
}
