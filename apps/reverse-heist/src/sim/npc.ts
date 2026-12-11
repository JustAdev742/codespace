// Non-crew actors: night staff, responding police and the cleaning robots.

import { GRID_W } from "./map/defs";
import { idx, T_OUTDOOR } from "./map/build";
import { dist } from "./geom";
import type { Sim } from "./sim";
import type { Actor } from "./state";
import type { EmployeeSpec } from "./config";
import type { FloorId, Pos } from "./types";

// ------------------------------------------------------------------ staff
interface EmpMind {
  routeI: number;
  dwellUntil: number;
  intercomAt: number;
  reported: string[];
  fleeing: boolean;
  evacuating: boolean;
  trappedSince: number;
  spec: EmployeeSpec;
  safe?: boolean;
}

function nearestExitTile(sim: Sim, a: Actor): { f: FloorId; x: number; y: number } | null {
  let best: { f: FloorId; x: number; y: number } | null = null;
  let bestD = Infinity;
  for (const e of sim.map.entries) {
    const d = (e.floor === a.f ? 0 : 30) + dist(a.x, a.y, e.spawn[0], e.spawn[1]);
    if (d < bestD) {
      bestD = d;
      best = { f: e.floor, x: e.spawn[0], y: e.spawn[1] };
    }
  }
  return best;
}

export function updateEmployees(sim: Sim, dt: number) {
  const t = sim.t;
  for (const a of sim.actors) {
    if (a.kind !== "employee" || a.status !== "active") continue;
    const m = a.mind as unknown as EmpMind;

    // reached the street while leaving: safely out of the building
    if ((m.fleeing || m.evacuating) && sim.map.floors[a.f].tile[idx(Math.floor(a.x), Math.floor(a.y))] === T_OUTDOOR) {
      a.status = "escaped";
      sim.stop(a);
      sim.emit("info", "staff", `${a.name} has left the building.`);
      continue;
    }

    if (sim.fire.active && !m.evacuating && !m.fleeing) {
      m.evacuating = true;
      a.move = "walk";
      const ex = nearestExitTile(sim, a);
      if (ex) sim.pathTo(a, ex.f, ex.x, ex.y);
    }

    // spotting an intruder
    if (!m.fleeing) {
      for (const c of sim.actors) {
        if (c.kind !== "criminal" || c.status !== "active" || c.f !== a.f || c.transit) continue;
        if (c.look !== "crew" && !c.revealed) continue;
        if (m.reported.includes(c.id)) continue;
        const d = dist(a.x, a.y, c.x, c.y);
        if (d > (c.action?.type === "hide" ? 3.5 : 7)) continue;
        const L = sim.lightAt(c.f, c.x, c.y);
        if (L < 0.22 && !c.flashlight && d > 2.5) continue;
        if (!sim.los(a.f, a.x, a.y, c.x, c.y)) continue;
        m.reported.push(c.id);
        m.fleeing = true;
        a.move = "run";
        const at = { f: c.f, x: c.x, y: c.y };
        sim.addContact(at, `Staff: ${a.name}`, c.id);
        sim.emit("alert", "staff", `Intercom, ${a.name}: "There's someone in the ${sim.place(c)}! I'm getting out."`, { at });
        sim.crew.onSpottedByStaff(c, a);
        const ex = nearestExitTile(sim, a);
        if (ex) sim.pathTo(a, ex.f, ex.x, ex.y);
        break;
      }
    }

    // visitors run by the night's events (sim/events.ts) move themselves, but they still raise the alarm
    if ((a.mind as { scripted?: boolean }).scripted && !m.fleeing) continue;

    // blocked at a door: ask the operator, then give up on that destination
    if (a.blocked && a.blocked.kind === "door") {
      const waited = t - a.blocked.since;
      const door = sim.map.doors[a.blocked.ref];
      if (waited > 3 && t - m.intercomAt > 18) {
        m.intercomAt = t;
        sim.emit("notice", "staff", `Intercom, ${a.name} at ${door.def.name}: "Can you buzz me through?"`, {
          at: { f: door.floor, x: door.cx, y: door.cy },
          door: door.id,
        });
      }
      if (waited > 8 && m.trappedSince < 0 && !canReachAnyRoute(sim, a, m)) m.trappedSince = t;
      if (waited > 25) {
        sim.stop(a);
        m.routeI = (m.routeI + 1) % m.spec.route.length;
        m.dwellUntil = t + 2;
      }
      continue;
    }
    if (a.speed > 0.1) m.trappedSince = -1;

    if (m.fleeing || m.evacuating) {
      if (!a.path) {
        const ex = nearestExitTile(sim, a);
        if (ex) sim.pathTo(a, ex.f, ex.x, ex.y);
      }
      continue;
    }

    // routine
    const arrived = !a.path || a.pathI >= a.path.length - 1;
    if (arrived && a.path) {
      sim.stop(a);
      m.dwellUntil = t + m.spec.route[m.routeI].dwell * sim.rng.range(0.7, 1.3);
    }
    if (!a.path && t >= m.dwellUntil) {
      m.routeI = (m.routeI + 1) % m.spec.route.length;
      const room = sim.map.roomById.get(m.spec.route[m.routeI].room)!;
      const tile = sim.freeTileIn(room);
      // walk as if doors open; the badge decides at the door itself
      const p = sim.nav.find(a.f, a.x, a.y, room.floor, tile % GRID_W, Math.floor(tile / GRID_W), {
        door: (i) => (sim.map.doors[i].def.kind === "vault" ? Infinity : sim.map.doors[i].def.kind === "shutter" && sim.doorLocked(i) ? Infinity : 1),
        portal: (p) => (sim.map.portals[p].kind === "elevator" ? (sim.elevatorUsable() ? 2 : Infinity) : 0),
        vent: () => Infinity,
      });
      if (p) {
        a.path = p;
        a.pathI = 0;
        a.goal = { f: room.floor, x: tile % GRID_W, y: Math.floor(tile / GRID_W) };
      } else m.dwellUntil = t + 5;
    }
    a.move = "walk";
  }
  void dt;
}

function canReachAnyRoute(sim: Sim, a: Actor, m: EmpMind): boolean {
  const costs = sim.trueCosts(a);
  for (const step of m.spec.route) {
    const room = sim.map.roomById.get(step.room)!;
    const tile = room.tiles.find((i) => !sim.map.floors[room.floor].solid[i])!;
    if (sim.nav.find(a.f, a.x, a.y, room.floor, tile % GRID_W, Math.floor(tile / GRID_W), costs, 200)) return true;
  }
  return false;
}

// ------------------------------------------------------------------ police
interface CopMind {
  chase: string | null;
  target: Pos | null;
  repathAt: number;
  searches: number;
  lastTargetKey: string;
  blockedNoticeAt: number;
}

export function spawnPolice(sim: Sim) {
  const spots = sim.map.police.spawn;
  spots.forEach(([x, y], i) => {
    sim.newActor({
      id: `police_${i + 1}`,
      kind: "police",
      name: `Officer ${["Hale", "Ibarra", "Novak"][i]}`,
      f: 0,
      x: x + 0.5,
      y: y + 0.5,
      look: "police",
      flashlight: true,
      move: "run",
      badge: "MASTER",
      mind: { chase: null, target: null, repathAt: 0, searches: 0, lastTargetKey: "", blockedNoticeAt: -99 } as unknown as Record<string, unknown>,
    });
  });
}

function copSees(sim: Sim, cop: Actor, c: Actor): boolean {
  if (c.f !== cop.f || c.transit || c.status !== "active") return false;
  const d = dist(cop.x, cop.y, c.x, c.y);
  if (d > 11) return false;
  const L = sim.lightAt(c.f, c.x, c.y);
  if (L < 0.15 && d > 4) return false;
  return sim.los(cop.f, cop.x, cop.y, c.x, c.y);
}

export function updatePolice(sim: Sim, dt: number) {
  const cops = sim.actors.filter((a) => a.kind === "police" && a.status === "active");
  if (!cops.length) return;
  const crooks = sim.actors.filter((a) => a.kind === "criminal" && a.status === "active");
  const t = sim.t;

  // targets: operator-designated point, then freshest tracked intruders
  const tracked = crooks
    .filter((c) => c.tagged && c.seen && t - c.seenAt < 45)
    .sort((a, b) => b.seenAt - a.seenAt)
    .map((c) => c.seen!);
  const recentContacts = sim.contacts.filter((c) => t - c.t < 15).map((c) => c.at);
  const targets: Pos[] = [];
  if (sim.police.target) targets.push(sim.police.target);
  targets.push(...tracked, ...recentContacts);

  cops.forEach((cop, i) => {
    const m = cop.mind as unknown as CopMind;
    // spot & chase
    let chasing = m.chase ? sim.actorById.get(m.chase) : undefined;
    if (chasing && (chasing.status !== "active" || !copSees(sim, cop, chasing))) {
      if (chasing.status === "active") m.target = { f: chasing.f, x: chasing.x, y: chasing.y };
      m.chase = null;
      chasing = undefined;
    }
    if (!chasing) {
      for (const c of crooks) {
        if (copSees(sim, cop, c)) {
          m.chase = c.id;
          chasing = c;
          if (!c.tagged) {
            c.tagged = true;
            c.revealed = true;
            sim.stats.detections++;
          }
          sim.emit("alert", "police", `${cop.name}: "Eyes on a suspect in ${sim.place(c)}, pursuing."`, { at: { f: c.f, x: c.x, y: c.y } });
          // radio the others
          for (const o of cops) if (o !== cop) (o.mind as unknown as CopMind).target = { f: c.f, x: c.x, y: c.y };
          break;
        }
      }
    }
    if (chasing) {
      cop.move = "run";
      if (dist(cop.x, cop.y, chasing.x, chasing.y) < 0.95 && cop.f === chasing.f) {
        sim.apprehend(chasing, cop.name);
        m.chase = null;
        return;
      }
      if (t >= m.repathAt) {
        m.repathAt = t + 0.4;
        sim.pathTo(cop, chasing.f, Math.floor(chasing.x), Math.floor(chasing.y));
      }
      return;
    }

    // move to targets
    const tgt = m.target ?? targets[i % Math.max(1, targets.length)] ?? targets[0] ?? null;
    if (!tgt) return;
    const key = `${tgt.f}:${Math.floor(tgt.x)}:${Math.floor(tgt.y)}`;
    if (key !== m.lastTargetKey || (!cop.path && t >= m.repathAt)) {
      m.lastTargetKey = key;
      m.repathAt = t + 2;
      const tile = nearestWalkable(sim, tgt.f, Math.floor(tgt.x), Math.floor(tgt.y));
      const p = tile ? sim.pathTo(cop, tgt.f, tile[0], tile[1]) : null;
      cop.move = "run";
      if (!p) {
        if (t - m.blockedNoticeAt > 20) {
          m.blockedNoticeAt = t;
          sim.emit("warn", "police", `${cop.name}: "No way through to ${sim.place(tgt)}. Open a route for us."`);
        }
        m.target = null;
      }
    }
    if (cop.blocked && cop.blocked.kind === "door" && t - cop.blocked.since > 3 && t - m.blockedNoticeAt > 15) {
      m.blockedNoticeAt = t;
      sim.emit("warn", "police", `${cop.name}: "We're held at ${sim.map.doors[cop.blocked.ref].def.name}."`);
    }
    if (cop.path && cop.pathI >= cop.path.length - 1) {
      // arrived: sweep a neighbouring room
      sim.stop(cop);
      m.target = null;
      m.searches++;
      const room = sim.roomOf(cop);
      if (room && room.doors.length) {
        const d = sim.map.doors[sim.rng.pick(room.doors)];
        const other = d.sides[0] === room.index ? d.sides[1] : d.sides[0];
        if (other >= 0) {
          const r2 = sim.map.rooms[other];
          const tile = sim.freeTileIn(r2);
          m.target = { f: r2.floor, x: (tile % GRID_W) + 0.5, y: Math.floor(tile / GRID_W) + 0.5 };
          cop.move = "walk";
        }
      }
    }
  });
  void dt;
}

export function nearestWalkable(sim: Sim, f: FloorId, x: number, y: number): [number, number] | null {
  for (let r = 0; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (sim.nav.walkable(f, x + dx, y + dy)) return [x + dx, y + dy];
      }
  }
  return null;
}

// ------------------------------------------------------------------ robots
export interface RobotMind {
  order: "patrol" | "goto" | "block" | "dock" | "idle";
  battery: number;
  routeI: number;
  hornUntil: number;
  sensorReadyAt: number;
  dock: { f: FloorId; x: number; y: number };
  dest?: { f: FloorId; x: number; y: number };
  lowNoticed?: boolean;
}

export function updateRobots(sim: Sim, dt: number) {
  for (const r of sim.actors) {
    if (r.kind !== "robot" || r.status !== "active") continue;
    const m = r.mind as unknown as RobotMind;
    const moving = r.speed > 0.05;
    m.battery = Math.max(0, m.battery - dt * (moving ? 0.45 : 0.02));
    const atDock = r.f === m.dock.f && Math.floor(r.x) === m.dock.x && Math.floor(r.y) === m.dock.y;
    if (atDock && !r.path && (m.order === "dock" || m.order === "idle")) m.battery = Math.min(100, m.battery + dt * 3);
    if (m.battery <= 0) {
      if (r.path) {
        sim.stop(r);
        sim.emit("warn", "robot", `${r.name} battery depleted in ${sim.place(r)}.`);
      }
      continue;
    }
    if (m.battery < 12 && m.order === "patrol" && !m.lowNoticed) {
      m.lowNoticed = true;
      m.order = "dock";
      sim.emit("info", "robot", `${r.name} returning to dock (battery low).`);
      sim.pathTo(r, m.dock.f, m.dock.x, m.dock.y);
    }
    if (m.battery > 40) m.lowNoticed = false;
    if (sim.t < m.hornUntil) r.noise = 0.7;

    const done = !r.path || r.pathI >= r.path.length - 1;
    if (m.order === "patrol" && done) {
      const dock = sim.map.docks.find((d) => d.id === r.id)!;
      m.routeI = (m.routeI + 1) % dock.route.length;
      const [x, y] = dock.route[m.routeI];
      sim.pathTo(r, dock.floor, x, y);
    } else if ((m.order === "goto" || m.order === "block") && done && r.path) {
      sim.stop(r);
      if (m.order === "goto") m.order = "idle";
    } else if (m.order === "dock" && done && r.path) {
      sim.stop(r);
      m.order = "idle";
    }
  }
}

export function commandRobot(sim: Sim, r: Actor, order: RobotMind["order"], dest?: { f: FloorId; x: number; y: number }): boolean {
  const m = r.mind as unknown as RobotMind;
  if (order === "goto" || order === "block") {
    if (!dest || dest.f !== r.f) return false;
    const tile = nearestWalkable(sim, dest.f, dest.x, dest.y);
    if (!tile) return false;
    // robots may stop on a door tile to wedge it
    const p = sim.pathTo(r, dest.f, tile[0], tile[1]);
    if (!p) return false;
    m.order = order;
    m.dest = { f: dest.f, x: tile[0], y: tile[1] };
    return true;
  }
  if (order === "dock") {
    m.order = "dock";
    return !!sim.pathTo(r, m.dock.f, m.dock.x, m.dock.y);
  }
  if (order === "patrol") {
    m.order = "patrol";
    sim.stop(r);
    return true;
  }
  m.order = "idle";
  sim.stop(r);
  return true;
}
