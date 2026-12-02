// Human names for things the operator can select.

import { getMap } from "../../sim/map/build";
import { FLOOR_CODES, type FloorId } from "../../sim/types";
import type { OpView } from "../../sim/views";
import type { Pick } from "../render/schematic";

export function pickFloor(p: Pick, v: OpView): FloorId | null {
  const map = getMap();
  switch (p.kind) {
    case "door":
      return map.doorById.get(p.id)?.floor ?? null;
    case "cam":
      return map.cameraById.get(p.id)?.floor ?? null;
    case "light":
      return map.lightById.get(p.id)?.floor ?? null;
    case "robot":
      return v.robots.find((r) => r.id === p.id)?.f ?? null;
    case "track":
      return v.tracks.find((t) => t.id === p.id)?.f ?? null;
    case "vent":
      return map.vents.find((x) => x.id === p.id)?.a.f ?? null;
    case "sensor": {
      const s = map.sensors.find((x) => x.id === p.id);
      return s ? (map.roomById.get(s.room)?.floor ?? null) : null;
    }
    case "tile":
      return p.f;
  }
}

export function pickName(p: Pick, v: OpView): string {
  const map = getMap();
  switch (p.kind) {
    case "door":
      return map.doorById.get(p.id)?.def.name ?? p.id;
    case "cam": {
      const c = map.cameraById.get(p.id);
      return c ? `${c.id} ${c.def.name}` : p.id;
    }
    case "light":
      return map.lightById.get(p.id)?.name ?? p.id;
    case "robot":
      return v.robots.find((r) => r.id === p.id)?.name ?? p.id;
    case "track":
      return v.tracks.find((t) => t.id === p.id)?.label ?? "Intruder";
    case "vent":
      return map.vents.find((x) => x.id === p.id)?.name ?? p.id;
    case "sensor": {
      const s = v.sensors.find((x) => x.id === p.id);
      return s ? `Motion sensor: ${s.room}` : p.id;
    }
    case "tile":
      return `${FLOOR_CODES[p.f]} ${Math.floor(p.x)},${Math.floor(p.y)}`;
  }
}

export function samePick(a: Pick | null, b: Pick | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === "tile" && b.kind === "tile") return a.f === b.f && Math.floor(a.x) === Math.floor(b.x) && Math.floor(a.y) === Math.floor(b.y);
  return (a as { id: string }).id === (b as { id: string }).id;
}

export const MODE_LABEL: Record<string, string> = { open: "Open", secure: "Badge", lockdown: "Lockdown" };
