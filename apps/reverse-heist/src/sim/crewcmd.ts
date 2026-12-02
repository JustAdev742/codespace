// Commands from a human crew player (multiplayer). Validated server-side
// against the same action rules the AI uses.

import { startAction } from "./actions";
import type { Sim } from "./sim";
import type { ActType } from "./state";
import type { FloorId, MoveMode } from "./types";

export type CrewCommand =
  | { type: "move"; f: FloorId; x: number; y: number; mode?: MoveMode }
  | { type: "stop" }
  | { type: "mode"; mode: MoveMode }
  | { type: "act"; act: ActType; ref: string; arg?: string }
  | { type: "cancel" }
  | { type: "flashlight"; on: boolean }
  | { type: "nv"; on: boolean }
  | { type: "chat"; text: string }
  | { type: "ping"; f: FloorId; x: number; y: number; label: string }
  | { type: "leave" };

export type CrewResult = { ok: true } | { ok: false; error: string };

const PINGS = new Set(["Go here", "Wait", "Camera", "Danger", "Need help", "Door"]);

export function applyCrew(sim: Sim, actorId: string, cmd: CrewCommand): CrewResult {
  const a = sim.actorById.get(actorId);
  if (!a || a.kind !== "criminal") return { ok: false, error: "No character." };
  if (sim.outcome) return { ok: false, error: "Match over." };
  if (cmd.type === "chat") {
    const text = String(cmd.text ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    if (!text) return { ok: false, error: "Empty message." };
    sim.radio(a.name, text, "chat");
    return { ok: true };
  }
  if (cmd.type === "ping") {
    const label = PINGS.has(cmd.label) ? cmd.label : "Go here";
    if (![cmd.x, cmd.y].every(Number.isFinite) || (cmd.f !== 0 && cmd.f !== 1)) return { ok: false, error: "Bad ping." };
    sim.radio(a.name, `${label}: ${sim.place({ f: cmd.f, x: cmd.x, y: cmd.y })}`, "ping", { f: cmd.f, x: cmd.x, y: cmd.y });
    return { ok: true };
  }
  if (a.status !== "active") return { ok: false, error: a.status === "staging" ? "Wait for the go signal." : "You are out of play." };
  switch (cmd.type) {
    case "move": {
      if (a.action) return { ok: false, error: "Finish or cancel your action first." };
      if (a.transit) return { ok: false, error: "In transit." };
      const x = Math.floor(cmd.x);
      const y = Math.floor(cmd.y);
      if (!sim.nav.walkable(cmd.f, x, y)) return { ok: false, error: "Can't stand there." };
      const team = sim.crew;
      const costs = team.costsFor(a);
      const p = sim.nav.find(a.f, a.x, a.y, cmd.f, x, y, {
        door: (i) => {
          const c = costs.door(i);
          return isFinite(c) ? Math.min(c, 6) : sim.map.doors[i].def.kind === "shutter" ? Infinity : 30;
        },
        portal: costs.portal,
        vent: (v) => (team.k.ventClosed.has(v) ? Infinity : 5),
      });
      if (!p) return { ok: false, error: "No known route." };
      a.path = p;
      a.pathI = 0;
      a.goal = { f: cmd.f, x, y };
      a.blocked = null;
      if (cmd.mode) a.move = cmd.mode;
      return { ok: true };
    }
    case "stop":
      sim.stop(a);
      return { ok: true };
    case "mode":
      if (!["sneak", "walk", "run"].includes(cmd.mode)) return { ok: false, error: "Bad mode." };
      a.move = cmd.mode;
      return { ok: true };
    case "act": {
      const r = startAction(sim, a, { type: cmd.act, ref: String(cmd.ref), arg: cmd.arg ? String(cmd.arg) : undefined });
      return r.ok ? { ok: true } : { ok: false, error: r.reason };
    }
    case "cancel":
      a.action = null;
      a.noise = 0;
      return { ok: true };
    case "flashlight":
      a.flashlight = !!cmd.on;
      return { ok: true };
    case "nv":
      if (!a.nv) return { ok: false, error: "No goggles." };
      a.nvOn = !!cmd.on && sim.t >= a.blindUntil;
      return { ok: true };
    case "leave": {
      if (!sim.crew.outdoors(a)) return { ok: false, error: "Get outside first." };
      (a.mind as { leave?: boolean }).leave = true;
      return { ok: true };
    }
  }
}
