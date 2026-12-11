// What the security system can see. Cameras observe actual actors through
// actual geometry (view cone + line of sight through walls, props and doors),
// light levels decide how readable the picture is, and only feeds the operator
// is watching build identification. Unwatched cameras still run motion
// analytics, which raise alerts but never identify anyone.

import { DEG, dist, inCone } from "./geom";
import type { Sim } from "./sim";
import type { Actor } from "./state";
import type { CameraMode } from "./types";

export const FEED_COST: Record<CameraMode, number> = { normal: 1, nv: 1.5, thermal: 2.5 };
export const ROBOT_CAM = { fov: 70 * DEG, range: 7, height: 0.45 };
const ID_RATE = 0.55;

export function camOperational(sim: Sim, ci: number): boolean {
  const c = sim.cams[ci];
  if (c.status === "obscured" || c.status === "rebooting") return false;
  if (!sim.nvrUp()) return false;
  return sim.powered(sim.map.cameras[ci].zone);
}

function visibleToCam(sim: Sim, ci: number, a: Actor): boolean {
  const cam = sim.map.cameras[ci];
  if (a.f !== cam.floor || a.transit || a.status !== "active") return false;
  const c = sim.cams[ci];
  if (!inCone(cam.x, cam.y, c.yaw, cam.def.fov * DEG, cam.def.range, a.x, a.y)) return false;
  return sim.los(cam.floor, cam.x, cam.y, a.x, a.y);
}

export function robotSees(sim: Sim, r: Actor, a: Actor): boolean {
  if (a === r || a.f !== r.f || a.transit || a.status !== "active") return false;
  if (!inCone(r.x, r.y, r.facing, ROBOT_CAM.fov, ROBOT_CAM.range, a.x, a.y)) return false;
  return sim.los(r.f, r.x, r.y, a.x, a.y);
}

export function robotFeedLive(r: Actor): boolean {
  return r.kind === "robot" && r.status === "active" && ((r.mind as { battery: number }).battery ?? 0) > 0;
}

/** Is this feed source (camera id or robot id) able to stream right now? */
export function feedLive(sim: Sim, id: string): boolean {
  const cam = sim.map.cameraById.get(id);
  if (cam) return camOperational(sim, cam.index);
  const r = sim.actorById.get(id);
  return !!r && robotFeedLive(r) && sim.nvrUp();
}

export function quality(sim: Sim, a: Actor, mode: CameraMode, d: number, range: number, feedId: string): number {
  const L = sim.lightAt(a.f, a.x, a.y);
  let q: number;
  if (mode === "thermal") q = 0.95;
  else if (mode === "nv") {
    q = L < 0.5 ? 0.82 : 0.62;
    if (sim.flickering(a.f, a.x, a.y)) q = 0.3;
  } else {
    q = Math.min(1, L * 1.15);
    if (L < 0.25) q *= 0.55;
    if (a.flashlight) q = Math.max(q, 0.75);
  }
  q *= 1 - 0.5 * Math.min(1, d / range);
  if (a.move === "sneak" && mode !== "thermal") q *= 0.75;
  if (a.speed < 0.1) q *= 0.8;
  // someone holding still behind cover is far harder to read (thermal sees through it)
  if (a.action?.type === "hide" && mode !== "thermal") q *= 0.5;
  const cam = sim.map.cameraById.get(feedId);
  if (cam && sim.cams[cam.index].status === "interference") q *= 0.5;
  if (sim.bandwidthUse > sim.res.bandwidth) q *= 0.6;
  if (sim.op.focus === feedId) q *= 1.5;
  else if (sim.op.viewing.length > 4) q *= 0.75;
  return q;
}

function suspicious(sim: Sim, a: Actor): boolean {
  if (a.look === "crew" || a.revealed) return true;
  if (a.action && a.action.type !== "badge" && a.action.type !== "hide") return true;
  if (a.move === "run" || a.loot > 0) return true;
  const room = sim.roomOf(a);
  return !!room && room.def.level >= 3;
}

export function tagActor(sim: Sim, a: Actor, how: "auto" | "manual", feedId: string) {
  if (a.tagged) return;
  a.tagged = true;
  if (a.look !== "crew") a.revealed = true;
  a.detect = 1;
  sim.stats.detections++;
  if (sim.stats.firstDetectionAt === null) sim.stats.firstDetectionAt = sim.t;
  if (how === "auto") sim.noteDetection();
  const where = sim.place(a);
  const disguise = a.role === "infiltrator" && a.look !== "crew" ? " Disguised as staff." : "";
  sim.emit("alert", "intel", `Intruder ${how === "manual" ? "tagged" : "identified"} on ${feedId}: ${where}.${disguise}`, {
    at: { f: a.f, x: a.x, y: a.y },
    cam: feedId,
    actor: a.id,
  });
  a.seen = { f: a.f, x: a.x, y: a.y };
  a.seenAt = sim.t;
  if (!sim.police.targetManual) sim.police.target = { f: a.f, x: a.x, y: a.y };
}

export function updateDetection(sim: Sim, dt: number) {
  const map = sim.map;
  const t = sim.t;
  const people = sim.actors.filter((a) => a.status === "active" && a.kind !== "robot");
  const robots = sim.actors.filter((a) => a.kind === "robot");

  // bandwidth in use
  let bw = 0;
  for (const id of sim.op.viewing) {
    if (!feedLive(sim, id)) continue;
    bw += map.cameraById.has(id) ? FEED_COST[sim.op.modes[id] ?? "normal"] : 1;
  }
  sim.bandwidthUse = bw;
  if (bw > sim.stats.peakBandwidth) sim.stats.peakBandwidth = bw;
  const viewing = new Set(sim.op.viewing);

  // fixed cameras
  for (let ci = 0; ci < map.cameras.length; ci++) {
    const c = sim.cams[ci];
    const cam = map.cameras[ci];
    c.sees.length = 0;
    if (!camOperational(sim, ci)) continue;
    for (const a of people) if (visibleToCam(sim, ci, a)) c.sees.push(a.id);
    for (const r of robots) if (r.status !== "offline" && visibleToCam(sim, ci, r)) c.sees.push(r.id);
    if (c.looped) continue;
    const watched = viewing.has(cam.id);
    const mode = sim.op.modes[cam.id] ?? "normal";
    for (const id of c.sees) {
      const a = sim.actorById.get(id)!;
      if (a.kind === "criminal") {
        if (sim.stats.firstExposureAt === null) sim.stats.firstExposureAt = t;
        if (!watched && !a.tagged) sim.stats.camerasExploited.add(cam.id);
        if (a.tagged) {
          a.seen = { f: a.f, x: a.x, y: a.y };
          a.seenAt = t;
          if (!sim.police.targetManual) sim.police.target = { f: a.f, x: a.x, y: a.y };
        }
        if (watched) identify(sim, a, mode, dist(cam.x, cam.y, a.x, a.y), cam.def.range, cam.id, dt);
      }
      if (watched && a.kind !== "robot" && a.kind !== "police" && !a.tagged) {
        a.seen = { f: a.f, x: a.x, y: a.y };
        a.seenAt = t;
      }
      // motion analytics
      if (a.kind !== "robot" && a.kind !== "police" && a.speed > 1.0 && t >= c.motionReadyAt) {
        const L = sim.lightAt(a.f, a.x, a.y);
        const d = dist(cam.x, cam.y, a.x, a.y);
        if (L >= 0.2 || a.flashlight || d <= 6) {
          c.motionReadyAt = t + 10;
          c.lastMotionAt = t;
          const jitter = { f: a.f, x: a.x + sim.rng.range(-0.8, 0.8), y: a.y + sim.rng.range(-0.8, 0.8) };
          sim.addContact(jitter, `Motion ${cam.id}`);
          sim.emit("warn", "motion", `Motion: ${cam.id} ${cam.def.name}`, { cam: cam.id, at: jitter });
        }
      }
    }
  }

  // robot cameras (only when watched) and robot proximity sensors
  for (const r of robots) {
    if (!robotFeedLive(r)) continue;
    const m = r.mind as { sensorReadyAt: number };
    const watched = viewing.has(r.id) && sim.nvrUp();
    for (const a of people) {
      if (a.kind === "police" || a.f !== r.f || a.transit) continue;
      const d = dist(a.x, a.y, r.x, r.y);
      if (watched && a.kind === "criminal" && robotSees(sim, r, a)) {
        identify(sim, a, sim.op.modes[r.id] ?? "normal", d, ROBOT_CAM.range, r.id, dt * 0.9);
      }
      if (d <= 2.5 && t >= m.sensorReadyAt && sim.los(r.f, r.x, r.y, a.x, a.y)) {
        m.sensorReadyAt = t + 6;
        sim.addContact({ f: a.f, x: a.x, y: a.y }, r.id, a.kind === "criminal" ? a.id : undefined);
        sim.emit("notice", "robot", `${r.name}: person detected near ${sim.place(a)}.`, { at: { f: a.f, x: a.x, y: a.y } });
        if (a.kind === "criminal") sim.crew.onSpottedByRobot(a, r);
      }
    }
  }

  // PIR motion sensors
  map.sensors.forEach((s, si) => {
    const st = sim.sensors[si];
    if (!st.armed || t < st.readyAt) return;
    const room = map.roomById.get(s.room)!;
    const zonePowered = sim.powered(room.def.zone);
    if (!zonePowered) return;
    for (const a of people) {
      if (a.kind === "police" || a.f !== room.floor || a.transit) continue;
      if (sim.roomOf(a) !== room) continue;
      if (a.speed <= 1.0) continue; // slow, deliberate movement stays under the PIR threshold
      st.readyAt = t + 8;
      const at = { f: room.floor, x: room.cx, y: room.cy };
      sim.addContact(at, `Sensor ${s.id}`);
      sim.emit("warn", "motion", `Motion sensor ${s.id}: ${room.name}`, { at });
      return;
    }
  });

  // identification decays slowly when nobody is watching
  for (const a of people) {
    if (a.kind === "criminal" && !a.tagged && (a.mind as { idTouched?: number }).idTouched !== sim.tick) {
      a.detect = Math.max(0, a.detect - 0.05 * dt);
    }
  }
}

function identify(sim: Sim, a: Actor, mode: CameraMode, d: number, range: number, feedId: string, dt: number) {
  if (a.tagged) return;
  (a.mind as { idTouched?: number }).idTouched = sim.tick;
  const rate = ID_RATE * sim.detectMul();
  const q = quality(sim, a, mode, d, range, feedId);
  const cap = suspicious(sim, a) ? 1 : 0.6;
  a.detect = Math.min(cap, a.detect + q * rate * dt);
  if (a.detect >= 1) tagActor(sim, a, "auto", feedId);
}

/** Which actors can the operator see on this feed right now (for rendering and manual tagging). */
export function feedSees(sim: Sim, feedId: string): string[] {
  const cam = sim.map.cameraById.get(feedId);
  if (cam) return camOperational(sim, cam.index) ? sim.cams[cam.index].sees : [];
  const r = sim.actorById.get(feedId);
  if (!r || !robotFeedLive(r)) return [];
  return sim.actors.filter((a) => a.kind !== "robot" && robotSees(sim, r, a)).map((a) => a.id);
}
