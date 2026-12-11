// What the crew knows. Every field here is filled from things a crew member
// could perceive: cameras they have laid eyes on (or found with the scout's
// detector), doors whose readers they have seen, robots/staff/police in their
// line of sight, alarms they can hear, and — only after the technician taps
// the recorder — which feeds the operator is pulling.

import { GRID_H, GRID_W } from "../map/defs";
import { DEG, inCone, losClear } from "../geom";
import type { GameMap, MapCamera } from "../map/build";
import type { AlarmZoneId, DoorMode, FloorId, Pos } from "../types";

export interface CamBelief {
  yaw: number;
  status: "ok" | "looped" | "obscured";
  seenAt: number;
  /** discovered by pre-heist recon rather than seen tonight */
  intel: boolean;
}

export interface DoorBelief {
  locked: boolean;
  mode: DoorMode;
  down: boolean;
  seenAt: number;
}

export interface Sighting extends Pos {
  t: number;
  stationary: boolean;
  /** who saw it (the lookout's sightings are the ones that raise a warning) */
  by?: string;
}

export interface Exposure {
  cam: string;
  t: number;
  at: Pos;
  member: string;
}

export class CrewKnowledge {
  knownCams = new Map<string, CamBelief>();
  doors = new Map<number, DoorBelief>();
  robots = new Map<string, Sighting>();
  staff = new Map<string, Sighting>();
  police = new Map<string, Sighting>();
  alarmUntil: Partial<Record<AlarmZoneId, number>> = {};
  ventClosed = new Set<number>();
  elevatorOut = false;
  lightBelief: Float32Array;
  /** feeds the operator is pulling right now (requires network tap) */
  watchedNow = new Set<string>();
  watchedAt = -1;
  sirens = false;
  policeOnSite = false;
  risk: [Float32Array, Float32Array] = [new Float32Array(GRID_W * GRID_H), new Float32Array(GRID_W * GRID_H)];
  riskVersion = 0;
  riskDirty = true;
  exposures: Exposure[] = [];
  /** housings the operator fitted that look like cameras; the crew cannot tell until it tries one or reads the recorder */
  decoyCams = new Map<string, MapCamera>();
  /** housings the crew has found out are dummies */
  decoys = new Set<string>();
  /** doors whose steel plate a member has seen: forcing them takes twice as long */
  reinforced = new Set<number>();
  /** rooms where a member has seen a ceiling sensor beyond the building's own */
  sensorRooms = new Set<number>();
  private coverageCache = new Map<string, number[]>();

  constructor(private map: GameMap, lights: Float32Array) {
    this.lightBelief = Float32Array.from(lights);
  }

  /** A camera the crew has a belief about: the building's own or a housing that looks like one. */
  camOf(id: string): MapCamera | undefined {
    return this.map.cameraById.get(id) ?? this.decoyCams.get(id);
  }

  /** Tiles a camera covers at a given yaw, judged from walls and tall furniture. */
  coverage(cam: MapCamera, yaw: number): number[] {
    const key = `${cam.id}:${Math.round(yaw / DEG)}`;
    const hit = this.coverageCache.get(key);
    if (hit) return hit;
    const fov = cam.def.fov * DEG;
    const range = cam.def.range;
    const out: number[] = [];
    const x0 = Math.max(0, Math.floor(cam.x - range));
    const x1 = Math.min(GRID_W - 1, Math.ceil(cam.x + range));
    const y0 = Math.max(0, Math.floor(cam.y - range));
    const y1 = Math.min(GRID_H - 1, Math.ceil(cam.y + range));
    const fl = this.map.floors[cam.floor];
    const doorOpaque = (d: number) => !this.map.doors[d].def.glass;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * GRID_W + x;
        if (fl.solid[i] && fl.door[i] < 0) continue;
        if (!inCone(cam.x, cam.y, yaw, fov, range, x + 0.5, y + 0.5)) continue;
        if (!losClear(this.map, cam.floor, cam.x, cam.y, x + 0.5, y + 0.5, doorOpaque)) continue;
        out.push(i);
      }
    this.coverageCache.set(key, out);
    return out;
  }

  /** Known cameras whose believed coverage includes this tile. */
  camsCovering(f: FloorId, x: number, y: number): string[] {
    const i = Math.floor(y) * GRID_W + Math.floor(x);
    const out: string[] = [];
    for (const [id, b] of this.knownCams) {
      if (b.status !== "ok") continue;
      const cam = this.camOf(id);
      if (!cam || cam.floor !== f) continue;
      if (this.coverage(cam, b.yaw).includes(i)) out.push(id);
    }
    return out;
  }

  markDirty() {
    this.riskDirty = true;
  }
}
