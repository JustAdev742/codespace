// The crew's brain: a team-level director that plans and sequences the job,
// and per-member behaviour that executes it against what each member can see.
//
// Planning is utility based. The leader scores every entry point by the
// believed risk of the route (camera coverage weighted by how watched each
// camera is thought to be, lit vs dark, sensors, robots, staff) plus the time
// lost at locked doors, then scores optional preparation steps (cutting power,
// tapping the CCTV network, cracking the manager's safe, looping cameras,
// cutting the phone line, a diversion) by their marginal value given the
// operator profile. A softmax over the scores picks the plan, so a careful
// operator who changes habits changes the plan.

import { GRID_W } from "../map/defs";
import { idx, isOutdoor, T_OUTDOOR } from "../map/build";
import { dist } from "../geom";
import { pathLength, type NavCosts, type PathStep } from "../nav";
import type { EntryDef } from "../map/defs";
import type { Sim } from "../sim";
import type { Actor, ActType } from "../state";
import { startAction, type ActSpec, actionCheck } from "../actions";
import type { CrewRole, FloorId, MoveMode, Pos, PowerZoneId, TilePos } from "../types";
import { CrewKnowledge } from "./knowledge";
import { alarmCredibility, bump, ema, type OperatorProfile } from "./memory";

export type Phase = "staging" | "prep" | "objective" | "extract" | "abort";

export type PrepKind = "cutPower" | "sabotageGen" | "tap" | "cutPhone" | "keycard" | "loop" | "spray";

export interface PrepOp {
  id: string;
  kind: PrepKind;
  act: ActSpec;
  dest: TilePos;
  role: CrewRole;
  assignee: string | null;
  status: "pending" | "active" | "done" | "failed";
  why: string;
}

export interface Diversion {
  kind: "fire" | "noise" | "show";
  dest: TilePos;
  act: ActSpec | null;
  done: boolean;
  why: string;
}

export interface Plan {
  entry: EntryDef;
  exit: EntryDef;
  preps: PrepOp[];
  diversion: Diversion | null;
  rally: TilePos;
  objective: TilePos;
  reasons: string[];
  entryScores: { entry: string; score: number }[];
}

interface MemberMind {
  robotTries?: number;
  robotTriedAt?: number;
  taskKey: string;
  taskLabel: string;
  dest: TilePos | null;
  pathAt: number;
  riskV: number;
  lastPos: { x: number; y: number; t: number };
  exposedAt: Record<string, number>;
  flee: boolean;
  leave: boolean;
  lootClaim: string | null;
  badgeFailed?: boolean;
  doorWaitSince: number;
  lastLight: number;
  showUntil: number;
  perceiveAt: number;
  robotDist: Record<string, number>;
  holdLabel: string;
  breachOk: boolean;
}

interface Task {
  key: string;
  label: string;
  dest: TilePos | null;
  act?: ActSpec;
  mode?: MoveMode;
  leave?: boolean;
  hold?: boolean;
}

const GLOBAL_RESPONSES = new Set(["police", "jam", "power", "fire"]);

export class CrewTeam {
  k: CrewKnowledge;
  phase: Phase = "staging";
  phaseAt = 0;
  plan: Plan | null = null;
  heat = 0;
  private exposureHeat = 0;
  abortReason = "";
  private robotNoticedAt = new Map<string, number>();
  private robotSpotAt = new Map<string, number>();
  doorRequest: { door: number; by: string; t: number; helper: string | null } | null = null;
  lootClaims = new Map<string, string>();
  signals = new Set<string>();
  log: string[] = [];
  lost = 0;
  leaderDown = false;
  private directorAt = 0;
  private alarmSeenAt: Record<string, number> = {};
  private alarmChecks: { zone: string; t: number; at: Pos | null }[] = [];
  private lightSeen: number[];
  private jamWas = false;
  private sirensNoticed = false;
  /** every camera exposure this night, for after-the-fact reasoning */
  private exposureLog: { cam: string; t: number }[] = [];
  private riskAt = 0;
  private watchedRefreshAt = 0;
  private firstExposureAt = -1;
  private ended = false;

  constructor(private sim: Sim) {
    this.k = new CrewKnowledge(sim.map, sim.lightLevel);
    this.lightSeen = sim.lights.map(() => -99);
  }

  get mem(): OperatorProfile {
    return this.sim.memory;
  }

  members(): Actor[] {
    return this.sim.actors.filter((a) => a.kind === "criminal");
  }

  active(): Actor[] {
    return this.members().filter((a) => a.status === "active");
  }

  mind(a: Actor): MemberMind {
    return a.mind as unknown as MemberMind;
  }

  // ======================================================================== setup
  init() {
    const sim = this.sim;
    const cfg = sim.cfg;
    // pre-heist reconnaissance: the street-facing and entrance cameras are
    // obvious from outside; a fraction of the interior ones were scouted.
    const cams = sim.map.cameras;
    const always = new Set(["C01", "C13", "C14", "C26"]);
    const interior = cams.filter((c) => !always.has(c.id)).map((c) => c.id);
    sim.rng.shuffle(interior);
    const n = Math.round(interior.length * cfg.ai.intel);
    for (const id of [...always, ...interior.slice(0, n)]) {
      const c = sim.map.cameraById.get(id)!;
      this.k.knownCams.set(id, { yaw: c.def.yaw * (Math.PI / 180), status: "ok", seenAt: -1, intel: true });
    }
    for (const d of sim.map.doors) {
      this.k.doors.set(d.index, {
        locked: d.def.kind === "vault" || (d.def.kind !== "shutter" && d.def.mode !== "open"),
        mode: d.def.mode,
        down: false,
        seenAt: -1,
      });
    }

    this.rebuildRisk();
    this.plan = this.makePlan();

    // spawn the crew
    const entry = this.plan.entry;
    let k = 0;
    for (const spec of cfg.crew) {
      let a: Actor;
      if (spec.startInside) {
        const room = sim.map.roomById.get(spec.startInside.room)!;
        const tile = sim.freeTileIn(room);
        a = sim.spawnCrewMember(spec.role, spec.name, room.floor, (tile % GRID_W) + 0.5, Math.floor(tile / GRID_W) + 0.5, true);
        a.badge = spec.startInside.badge;
        a.enteredAt = 0;
      } else {
        const off = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
          [-1, 0],
        ][k++ % 5];
        let sx = entry.spawn[0] + off[0];
        let sy = entry.spawn[1] + off[1];
        if (!sim.nav.walkable(entry.floor, sx, sy)) {
          sx = entry.spawn[0];
          sy = entry.spawn[1];
        }
        a = sim.spawnCrewMember(spec.role, spec.name, entry.floor, sx + 0.5, sy + 0.5, false);
        if (spec.role === "infiltrator") {
          a.look = "staff_it";
          a.badge = (spec.equipment.badge ?? 0) > 0 ? "B-2207" : null;
        }
      }
      a.equipment = { ...spec.equipment };
      a.nv = (spec.equipment.nv ?? 0) > 0;
      if (spec.player) {
        a.controller = "human";
        a.seat = spec.player;
      }
      a.mind = {
        taskKey: "",
        taskLabel: "Waiting",
        dest: null,
        pathAt: -99,
        riskV: -1,
        lastPos: { x: a.x, y: a.y, t: 0 },
        exposedAt: {},
        flee: false,
        leave: false,
        lootClaim: null,
        doorWaitSince: -1,
        lastLight: 1,
        showUntil: 0,
        perceiveAt: 0,
        robotDist: {},
        holdLabel: "",
        breachOk: false,
      } satisfies MemberMind as unknown as Record<string, unknown>;
    }
    this.assignPreps();
    const p = this.plan;
    const leader = this.members().find((m) => m.role === "leader") ?? this.members()[0];
    this.say(leader, `Plan: in through the ${p.entry.name}${p.preps.length ? `, ${p.preps.map((o) => o.why.split(":")[0]).join(", ")}` : ""}, out via ${p.exit.name}.`);
    for (const r of p.reasons) this.log.push(r);
  }

  private say(a: Actor | undefined, text: string) {
    if (!a) return;
    this.sim.radio(a.name, text);
  }

  // ======================================================================== risk
  private camWeight(id: string): number {
    const adapt = this.sim.cfg.ai.adaptivity;
    const w = (this.mem.camWatch[id] ?? 0.35) * adapt + 0.35 * (1 - adapt);
    let cost = this.sim.cfg.ai.caution * (3 + 10 * w);
    if (this.k.watchedAt >= 0 && this.sim.t - this.k.watchedAt < 6) {
      cost = this.k.watchedNow.has(id) ? cost + 25 : cost * 0.25;
    }
    return cost;
  }

  rebuildRisk() {
    const sim = this.sim;
    const k = this.k;
    const t = sim.t;
    const caution = sim.cfg.ai.caution;
    k.risk[0].fill(0);
    k.risk[1].fill(0);
    for (const [id, b] of k.knownCams) {
      if (b.status !== "ok") continue;
      const cam = sim.map.cameraById.get(id)!;
      const w = this.camWeight(id);
      const grid = k.risk[cam.floor];
      const lights = sim.map.floors[cam.floor].light;
      for (const i of k.coverage(cam.index, b.yaw)) {
        const g = lights[i];
        const lit = g >= 0 ? k.lightBelief[g] : 0.3;
        grid[i] += w * (lit > 0.3 ? 1 : 0.55);
      }
    }
    sim.map.sensors.forEach((s, si) => {
      const room = sim.map.roomById.get(s.room)!;
      const armedBelief = s.armed ? 1 : 0.4;
      void si;
      for (const i of room.tiles) k.risk[room.floor][i] += 1.5 * caution * armedBelief;
    });
    const addRadius = (p: Pos, r: number, v: number) => {
      const grid = k.risk[p.f];
      for (let y = Math.floor(p.y - r); y <= Math.ceil(p.y + r); y++)
        for (let x = Math.floor(p.x - r); x <= Math.ceil(p.x + r); x++) {
          if (x < 0 || y < 0 || x >= GRID_W || y >= sim.map.H) continue;
          const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
          if (d <= r) grid[y * GRID_W + x] += v * (1 - d / (r + 1));
        }
    };
    for (const [, s] of k.robots)
      if (t - s.t < 25) {
        addRadius(s, 2.8, 4 * caution);
        // a parked unit physically blocks its tile: plan around it if there is a way
        if (s.stationary) addRadius(s, 1.1, 60);
      }
    for (const [, s] of k.police) if (t - s.t < 12) addRadius(s, 7, 20);
    for (const [, s] of k.staff) if (t - s.t < 15) addRadius(s, 3.5, 2.5 * caution);
    for (const [zone, until] of Object.entries(k.alarmUntil)) {
      if ((until ?? 0) <= t) continue;
      const cred = alarmCredibility(this.mem) * sim.cfg.ai.adaptivity + 0.85 * (1 - sim.cfg.ai.adaptivity);
      for (const r of sim.map.rooms) if (r.def.alarm === zone) for (const i of r.tiles) k.risk[r.floor][i] += 5 * cred;
    }
    // remembered robot blockades
    for (const [roomId, v] of Object.entries(this.mem.robotBlock)) {
      const room = sim.map.roomById.get(roomId);
      if (!room || v < 0.4) continue;
      for (const i of room.tiles) k.risk[room.floor][i] += 2 * v * sim.cfg.ai.adaptivity;
    }
    k.riskVersion++;
    k.riskDirty = false;
    this.riskAt = t;
  }

  // ======================================================================== navigation
  private hasAlive(role: CrewRole): Actor | undefined {
    return this.members().find((m) => m.role === role && (m.status === "active" || m.status === "staging"));
  }

  /** Path costs for a member, based on what the crew believes. */
  costsFor(a: Actor | null, opts: { avoidDoor?: number; urgent?: boolean } = {}): NavCosts {
    const sim = this.sim;
    const k = this.k;
    const tech = this.hasAlive("technician");
    const infil = this.hasAlive("infiltrator");
    const adapt = sim.cfg.ai.adaptivity;
    const powerPlanned = new Set<PowerZoneId>(
      (this.plan?.preps ?? []).filter((p) => p.kind === "cutPower" && p.status !== "failed").map((p) => p.act.arg as PowerZoneId),
    );
    const isTech = a?.role === "technician";
    const hasBadge = !!a?.badge && !this.mind(a!).badgeFailed;
    return {
      door: (i) => {
        if (i === opts.avoidDoor) return Infinity;
        const d = sim.map.doors[i];
        const b = k.doors.get(i)!;
        if (d.def.kind === "shutter") return b.down ? (opts.urgent ? 45 : Infinity) : 0.3;
        if (d.def.kind === "vault") return sim.doors[i].vaultOpen ? 0.3 : Infinity;
        const lockMem = (this.mem.doorLock[d.id] ?? 0) * adapt;
        if (!b.locked) return 0.3 + lockMem * 6;
        if (powerPlanned.has(d.def.zone) && d.def.kind !== "garage") return 6 + lockMem * 2;
        let c = opts.urgent ? 18 : 24; // breach
        if (hasBadge && b.mode === "secure") c = Math.min(c, 2);
        if (isTech) c = Math.min(c, b.mode === "lockdown" ? 12 : 8);
        else if (tech && tech.controller === "ai") c = Math.min(c, 16);
        if (!hasBadge && infil && infil.controller === "ai" && infil.badge && b.mode === "secure") c = Math.min(c, 12);
        return c + lockMem * 4;
      },
      portal: (p) => {
        if (sim.map.portals[p].kind === "elevator") return k.elevatorOut ? Infinity : 3 + sim.cfg.ai.caution * 6;
        return 1;
      },
      vent: (v) => (k.ventClosed.has(v) ? Infinity : a?.role === "scout" || a?.role === "infiltrator" ? 1 : 4),
      tile: (f, i) => k.risk[f][i] * (opts.urgent ? 0.3 : 1),
    };
  }

  private planPath(from: { f: FloorId; x: number; y: number }, to: TilePos, a: Actor | null, opts = {}): PathStep[] | null {
    return this.sim.nav.find(from.f, from.x, from.y, to.f, to.x, to.y, this.costsFor(a, opts));
  }

  private pathCost(from: { f: FloorId; x: number; y: number }, to: TilePos, a: Actor | null): number {
    const p = this.planPath(from, to, a);
    if (!p) return Infinity;
    return this.sim.nav.lastCost(to.f, to.x, to.y);
  }

  private entryInside(e: EntryDef): TilePos {
    const d = this.sim.map.doorById.get(e.door)!;
    const [x, y] = d.def.tiles[0];
    const cands = d.horizontal ? [[x, y - 1], [x, y + 1]] : [[x - 1, y], [x + 1, y]];
    for (const [cx, cy] of cands) {
      if (!isOutdoor(this.sim.map, d.floor, cx, cy) && this.sim.nav.walkable(d.floor, cx, cy)) return { f: d.floor, x: cx, y: cy };
    }
    return { f: d.floor, x, y };
  }

  private interactTile(id: string, from: { f: FloorId; x: number; y: number }): TilePos {
    const it = this.sim.map.interactById.get(id)!;
    let best = it.access[0];
    let bd = Infinity;
    for (const i of it.access) {
      const d = dist(from.x, from.y, (i % GRID_W) + 0.5, Math.floor(i / GRID_W) + 0.5) + (from.f === it.floor ? 0 : 20);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return { f: it.floor, x: best % GRID_W, y: Math.floor(best / GRID_W) };
  }

  private objectiveTile(): TilePos {
    if (this.sim.cfg.objective.kind === "datacore") return this.interactTile("datacore", { f: 1, x: 12, y: 3 });
    return { f: 1, x: 39, y: 11 };
  }

  private camTile(id: string): TilePos | null {
    const cam = this.sim.map.cameraById.get(id)!;
    for (let r = 0; r <= 1; r++)
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        const x = Math.floor(cam.x) + dx * r;
        const y = Math.floor(cam.y) + dy * r;
        if (this.sim.nav.walkable(cam.floor, x, y)) return { f: cam.floor, x, y };
      }
    return null;
  }

  // ======================================================================== planning
  makePlan(): Plan {
    const sim = this.sim;
    const cfg = sim.cfg;
    const mem = this.mem;
    const adapt = cfg.ai.adaptivity;
    const roles = new Set(cfg.crew.map((c) => c.role));
    const has = (r: CrewRole) => roles.has(r);
    const objective = this.objectiveTile();
    const reasons: string[] = [];
    const entries = sim.map.entries.filter((e) => cfg.entries.includes(e.id));
    const exits = sim.map.entries;
    const tooFar = 1e6;

    // route costs per entry: in to the objective, then out the cheapest exit
    const routes = entries.map((e) => {
      const start = { f: e.floor, x: e.spawn[0] + 0.5, y: e.spawn[1] + 0.5 };
      const cin = this.pathCost(start, objective, null);
      let bestExit = exits[0];
      let cout = Infinity;
      for (const x of exits) {
        const c = this.pathCost({ f: objective.f, x: objective.x + 0.5, y: objective.y + 0.5 }, { f: x.floor, x: x.spawn[0], y: x.spawn[1] }, null);
        if (c < cout) {
          cout = c;
          bestExit = x;
        }
      }
      const path = this.planPath(start, objective, null);
      return { e, cin: isFinite(cin) ? cin : tooFar, cout: isFinite(cout) ? cout : tooFar, exit: bestExit, path };
    });

    // risk carried along a route, and which zones/doors it crosses
    const routeInfo = (path: PathStep[] | null) => {
      let camRisk = 0;
      const doors: number[] = [];
      const zones = new Set<PowerZoneId>();
      if (!path) return { camRisk: 99, doors, zones };
      for (const s of path) {
        camRisk += this.k.risk[s.f][s.y * GRID_W + s.x];
        if (s.kind === "door") doors.push(s.ref);
        const r = sim.map.floors[s.f].room[s.y * GRID_W + s.x];
        if (r >= 0) zones.add(sim.map.rooms[r].def.zone);
      }
      return { camRisk, doors, zones };
    };

    const urgency = 0.6 + mem.responsiveness * 0.8 * adapt;
    const preps: { op: Omit<PrepOp, "assignee" | "status">; value: number }[] = [];
    const best = [...routes].sort((a, b) => a.cin - b.cin)[0];
    const info = routeInfo(best.path);
    const tripFrom = (id: string) => {
      const tile = this.interactTile(id, objective);
      const a = this.pathCost({ f: objective.f, x: objective.x + 0.5, y: objective.y + 0.5 }, tile, null);
      return isFinite(a) ? a : 999;
    };

    if (has("technician")) {
      // cutting the vault-side power releases fail-safe mag-locks
      const lockedInZone = info.doors.filter((d) => {
        const def = sim.map.doors[d].def;
        return def.zone === "B1C" && def.kind === "mag" && this.k.doors.get(d)!.locked;
      }).length;
      const camsInZone = [...this.k.knownCams.keys()].filter((id) => sim.map.cameraById.get(id)!.zone === "B1C").length;
      const genFear = mem.generatorUse * adapt;
      const valuePower =
        lockedInZone * 8 + camsInZone * 3 * (1 - genFear) + mem.lockdownTendency * adapt * 14 - tripFrom("panel") * 0.5 - 6 * mem.responsiveness;
      if (cfg.objective.kind === "vault" && cfg.systems.includes("power"))
        preps.push({
          value: valuePower,
          op: {
            id: "power",
            kind: "cutPower",
            act: { type: "cutPower", ref: "panel", arg: "B1C" },
            dest: this.interactTile("panel", objective),
            role: "technician",
            why: `cut Basement Core power: releases ${lockedInZone} mag-lock${lockedInZone === 1 ? "" : "s"} on the route`,
          },
        });
      if (genFear > 0.35 && valuePower > 0)
        preps.push({
          value: 6 + genFear * 12 - tripFrom("generator") * 0.4,
          op: {
            id: "gen",
            kind: "sabotageGen",
            act: { type: "sabotageGen", ref: "generator" },
            dest: this.interactTile("generator", objective),
            role: "technician",
            why: `kill the generator: they lean on backup power (${Math.round(mem.generatorUse * 100)}%)`,
          },
        });
      const tapTile = this.interactTile("nvr", objective);
      const watchUncertain = Object.values(mem.camWatch).filter((v) => v > 0.25 && v < 0.75).length;
      const valueTap = info.camRisk * 0.3 + watchUncertain * 1.2 + 4 - tripFrom("nvr") * 0.45;
      if (cfg.objective.kind === "vault" && (cfg.crew.find((c) => c.role === "technician")?.equipment.tap ?? 0) > 0)
        preps.push({
          value: valueTap,
          op: {
            id: "tap",
            kind: "tap",
            act: { type: "tap", ref: "nvr" },
            dest: tapTile,
            role: "technician",
            why: "tap the CCTV recorder: see which feeds they are watching",
          },
        });
      const policeFast = Math.max(0, 75 - mem.policeLatency) / 3;
      preps.push({
        value: policeFast + (mem.nights > 0 ? 3 : 0) - tripFrom("telecom") * 0.35,
        op: {
          id: "phone",
          kind: "cutPhone",
          act: { type: "cutPhone", ref: "telecom" },
          dest: this.interactTile("telecom", objective),
          role: "technician",
          why: `cut the phone line: they called police after ≈${Math.round(mem.policeLatency)} s last time`,
        },
      });
      const loops = cfg.crew.find((c) => c.role === "technician")?.equipment.loop ?? 0;
      if (loops > 0 && cfg.objective.kind === "vault") {
        const candidates = ["C20", "C21", "C17"].filter((id) => this.k.knownCams.has(id));
        candidates
          .map((id) => ({ id, w: this.camWeight(id) }))
          .sort((a, b) => b.w - a.w)
          .slice(0, loops)
          .forEach(({ id, w }) => {
            const tile = this.camTile(id);
            if (!tile) return;
            preps.push({
              value: w * 1.6 - 5,
              op: {
                id: `loop_${id}`,
                kind: "loop",
                act: { type: "loopCam", ref: id },
                dest: tile,
                role: "technician",
                why: `loop ${id} ${sim.map.cameraById.get(id)!.def.name}: it covers the approach`,
              },
            });
          });
      }
    }
    if (cfg.objective.kind === "vault") {
      const crackSaved = has("technician") ? 40 * cfg.ai.skill - 10 : 65;
      const opener = has("infiltrator") ? "infiltrator" : has("scout") ? "scout" : has("distractor") ? "distractor" : "leader";
      preps.push({
        value: crackSaved * 0.35 * urgency - tripFrom("safe") * 0.35,
        op: {
          id: "keycard",
          kind: "keycard",
          act: { type: "crackSafe", ref: "safe" },
          dest: this.interactTile("safe", objective),
          role: opener,
          why: `crack the manager's safe for the vault keycard: saves ≈${Math.round(crackSaved)} s at the vault`,
        },
      });
    }

    const chosen = preps
      .filter((p) => p.value > 0)
      .sort((a, b) => b.value - a.value)
      .reduce<typeof preps>((acc, p) => {
        const sameRole = acc.filter((x) => x.op.role === p.op.role).length;
        if (sameRole < (p.op.role === "technician" ? 3 : 1)) acc.push(p);
        return acc;
      }, []);
    // generator sabotage only makes sense alongside the power cut
    const finalPreps = chosen.filter((p) => p.op.kind !== "sabotageGen" || chosen.some((q) => q.op.kind === "cutPower"));
    for (const p of finalPreps) {
      const [what, because] = p.op.why.split(":");
      reasons.push(`Planned to ${what.trim()}${because ? ` (${because.trim()})` : ""}.`);
    }

    // entry choice: softmax over route scores
    const scores = routes.map((r) => -(r.cin + r.cout * 0.5) / 6);
    const pick = sim.rng.softmax(scores, cfg.ai.temperature * 3);
    const chosenRoute = routes[pick];
    const entryScores = routes.map((r, i) => ({ entry: r.e.name, score: Math.round(scores[i] * 10) / 10 }));
    const sorted = [...entryScores].sort((a, b) => b.score - a.score);
    const others = sorted.filter((x) => x.entry !== chosenRoute.e.name);
    reasons.unshift(
      others.length
        ? `Picked the ${chosenRoute.e.name} as the least exposed way in${others[0].score > scores[pick] ? " (with some luck of the draw)" : ""}, over the ${others
            .slice(0, 2)
            .map((x) => x.entry)
            .join(" and the ")}.`
        : `The ${chosenRoute.e.name} was the only way in they would consider.`,
    );
    const watched = Object.entries(mem.camWatch)
      .filter(([, v]) => v > 0.6)
      .map(([k]) => k);
    if (watched.length && adapt > 0.3) reasons.push(`Routed around cameras they believed you watch: ${watched.slice(0, 4).join(", ")}.`);

    // diversion
    let diversion: Diversion | null = null;
    if (has("distractor")) {
      const opts: { d: Diversion; v: number }[] = [];
      const pulls = sim.map.interacts.filter((i) => i.kind === "pull");
      const farPull = pulls
        .map((p) => ({ p, d: dist(p.cx, p.cy, objective.x, objective.y) + (p.floor === objective.f ? 0 : 25) }))
        .sort((a, b) => b.d - a.d)[0];
      if (farPull && cfg.systems.includes("fire"))
        opts.push({
          v: 8 + mem.lockdownTendency * adapt * 14 + mem.responsiveness * 6,
          d: {
            kind: "fire",
            dest: this.interactTile(farPull.p.id, { f: farPull.p.floor, x: farPull.p.cx, y: farPull.p.cy }),
            act: { type: "pullFire", ref: farPull.p.id },
            done: false,
            why: "pull a fire alarm far from the vault: fire code releases every mag-lock",
          },
        });
      const watchedCam = [...this.k.knownCams.keys()]
        .map((id) => ({ id, w: this.mem.camWatch[id] ?? 0.35, cam: sim.map.cameraById.get(id)! }))
        .filter((c) => !c.cam.def.outdoor && dist(c.cam.x, c.cam.y, objective.x, objective.y) + (c.cam.floor === objective.f ? 0 : 25) > 18)
        .sort((a, b) => b.w - a.w)[0];
      if (watchedCam) {
        const cov = this.k.coverage(watchedCam.cam.index, watchedCam.cam.def.yaw * (Math.PI / 180));
        const mid = cov[Math.floor(cov.length * 0.6)] ?? cov[0];
        if (mid !== undefined)
          opts.push({
            v: 5 + watchedCam.w * 12 * adapt + (1 - mem.responsiveness) * 3,
            d: {
              kind: "show",
              dest: { f: watchedCam.cam.floor, x: mid % GRID_W, y: Math.floor(mid / GRID_W) },
              act: null,
              done: false,
              why: `make a scene on ${watchedCam.id}: they watch it (${Math.round(watchedCam.w * 100)}%)`,
            },
          });
      }
      const sensorRoom = sim.map.sensors
        .map((s) => sim.map.roomById.get(s.room)!)
        .filter((r) => dist(r.cx, r.cy, objective.x, objective.y) + (r.floor === objective.f ? 0 : 25) > 15)[0];
      if (sensorRoom)
        opts.push({
          v: 5 + mem.responsiveness * 5,
          d: {
            kind: "noise",
            dest: { f: sensorRoom.floor, x: Math.floor(sensorRoom.cx), y: Math.floor(sensorRoom.cy) },
            act: { type: "noise", ref: "noise", arg: `${sensorRoom.floor},${sensorRoom.cx},${sensorRoom.cy}` },
            done: false,
            why: `throw a noisemaker into ${sensorRoom.name}`,
          },
        });
      if (opts.length) {
        const i = sim.rng.softmax(
          opts.map((o) => o.v),
          cfg.ai.temperature * 4,
        );
        diversion = opts[i].d;
        reasons.push(`Diversion: ${diversion.why}.`);
      }
    }

    // rally point: the least exposed tile a short walk from the objective
    const rallyRooms = cfg.objective.kind === "vault" ? ["vault_entry", "lift_lobby", "stairs_b1", "generator", "tunnel"] : ["storage_b", "tunnel", "electrical", "server"];
    let rally: TilePos = objective;
    let rbest = Infinity;
    for (const rid of rallyRooms) {
      const room = sim.map.roomById.get(rid)!;
      for (const i of room.tiles) {
        if (sim.map.floors[room.floor].solid[i]) continue;
        const x = i % GRID_W;
        const y = Math.floor(i / GRID_W);
        const v = this.k.risk[room.floor][i] * 2 + dist(x, y, objective.x, objective.y) * 0.4 + (room.floor === objective.f ? 0 : 20);
        if (v < rbest) {
          rbest = v;
          rally = { f: room.floor, x, y };
        }
      }
    }

    return {
      entry: chosenRoute.e,
      exit: chosenRoute.exit,
      preps: finalPreps.map((p) => ({ ...p.op, assignee: null, status: "pending" as const })),
      diversion,
      rally,
      objective,
      reasons,
      entryScores,
    };
  }

  private assignPreps() {
    if (!this.plan) return;
    for (const op of this.plan.preps) {
      if (op.status === "done") continue;
      const cand =
        this.members().find((m) => m.role === op.role && m.status !== "apprehended" && m.status !== "escaped") ??
        (op.kind === "keycard" || op.kind === "cutPhone" || op.kind === "sabotageGen"
          ? this.members().find((m) => m.status !== "apprehended" && m.status !== "escaped" && m.role !== "technician" && m.controller === "ai")
          : undefined);
      op.assignee = cand?.id ?? null;
      if (!cand) op.status = "failed";
    }
  }

  // ======================================================================== main update
  update(dt: number) {
    const sim = this.sim;
    const t = sim.t;
    if (this.ended) return;
    this.heat = Math.max(0, this.heat - 0.45 * dt);
    this.exposureHeat = Math.max(0, this.exposureHeat - 0.3 * dt);

    // staging: the crew waits outside until the job starts
    if (this.phase === "staging") {
      if (t >= sim.cfg.crewDelay) {
        this.setPhase("prep");
        this.members().forEach((m, i) => {
          if (m.status === "staging") m.thinkAt = t + i * 0.8;
        });
      }
    }
    for (const m of this.members()) {
      if (m.status === "staging" && this.phase !== "staging" && t >= m.thinkAt) m.status = "active";
    }

    const jammed = t < sim.comms.jamUntil;
    if (jammed && !this.jamWas) this.noticeResponse("jam", null, "radio");
    this.jamWas = jammed;

    // perception (every member reports over the radio)
    for (const a of this.active()) {
      const m = this.mind(a);
      if (t >= m.perceiveAt) {
        m.perceiveAt = t + 0.3;
        this.perceive(a, jammed);
      }
      this.equipmentReflex(a);
    }
    this.globalPerception(jammed);

    // unanswered exposures teach the crew a camera is not being watched
    const keep: typeof this.k.exposures = [];
    for (const e of this.k.exposures) {
      if (t - e.t > 18) {
        bump(this.mem.camWatch, e.cam, 0, 0.1 * sim.cfg.ai.adaptivity + 0.04);
        this.mem.responsiveness = ema(this.mem.responsiveness, 0, 0.05);
        this.mem.samples++;
      } else keep.push(e);
    }
    this.k.exposures = keep;
    for (const c of this.alarmChecks) {
      if (t - c.t > 20) {
        const followed = sim.opActions.some((o) => o.t > c.t && o.t < c.t + 20 && o.kind !== "alarm");
        if (!followed && !sim.police.called) this.mem.alarmBluffs += 1;
      }
    }
    this.alarmChecks = this.alarmChecks.filter((c) => t - c.t <= 20);

    if (this.k.riskDirty && t - this.riskAt > 1) this.rebuildRisk();

    if (t >= this.directorAt && !jammed) {
      this.directorAt = t + 0.5;
      this.direct();
    }
    for (const a of this.active()) {
      if (a.controller !== "ai") continue;
      if (t >= a.thinkAt) {
        a.thinkAt = t + sim.cfg.ai.reaction * sim.rng.range(0.8, 1.2);
        this.think(a);
      }
    }
    void dt;
  }

  private setPhase(p: Phase) {
    if (this.phase === p) return;
    this.phase = p;
    this.phaseAt = this.sim.t;
    const leader = this.active().find((m) => m.role === "leader") ?? this.active()[0];
    const lines: Record<Phase, string> = {
      staging: "",
      prep: "Go. Stick to the plan.",
      objective: "Prep's done. Hit the objective.",
      extract: "We have what we came for. Out, now.",
      abort: `Abort! ${ABORT_LINES[this.abortReason.split(" ")[0]] ?? "Everyone out, any exit."}`,
    };
    if (lines[p]) this.say(leader, lines[p]);
    this.log.push(`${this.sim.clock()} phase → ${p}`);
    if (p === "objective") this.signals.add("divert");
  }

  // ======================================================================== director
  private direct() {
    const sim = this.sim;
    const t = sim.t;
    const plan = this.plan!;
    const crew = this.members();
    const live = crew.filter((m) => m.status === "active" || m.status === "staging");
    if (!live.length) return;
    const carried = live.reduce((s, m) => s + m.loot + (m.drive ? sim.cfg.objective.lootTarget : 0), 0) + sim.stats.lootExtracted;
    const target = sim.cfg.objective.lootTarget;
    const vaultOpen = sim.doors[sim.map.doorById.get("v_vault")!.index].vaultOpen;
    const lootLeft = Object.values(sim.loot).reduce((s, v) => s + v, 0);
    // bigger crews hold their nerve longer; losing the leader shakes them
    const abortHeat = sim.cfg.ai.abortHeat * (1 + 0.08 * Math.max(0, crew.length - 3)) * (this.leaderDown ? 0.85 : 1);
    const crackAct = live.find((m) => m.action?.type === "crackVault")?.action;
    const crackingWell = !!crackAct && (t - crackAct.t0) / crackAct.dur > 0.25;

    if (this.phase === "prep") {
      const pending = plan.preps.filter((p) => p.status === "pending" || p.status === "active");
      if (pending.length === 0 || t - this.phaseAt > 65) this.setPhase("objective");
    }
    if (this.phase === "objective" || this.phase === "prep") {
      const enough = sim.cfg.objective.kind === "datacore" ? live.some((m) => m.drive) : carried >= target;
      const dry = vaultOpen && lootLeft === 0;
      if (enough || (dry && carried > 0)) this.setPhase("extract");
    }
    if (this.phase !== "abort" && this.phase !== "extract") {
      const reasonsToQuit: string[] = [];
      if (this.heat >= abortHeat && carried === 0 && !vaultOpen && !crackingWell) reasonsToQuit.push(`heat ${Math.round(this.heat)}`);
      // race the police: push on while the job can still be done before they arrive
      const policeIn = this.policeKnownIn();
      if (policeIn !== null && carried < target) {
        // what matters is whether at least one more bag can still get out
        const need = this.timeToFinish(vaultOpen, carried, Math.min(target, carried + 1));
        const budget = policeIn * (0.75 + 0.7 * sim.cfg.ai.aggression);
        if (need > budget) {
          if (carried === 0) reasonsToQuit.push(`police race ${Math.round(need)}>${Math.round(budget)}`);
          else this.setPhase("extract");
        } else if (!this.signals.has("race")) {
          this.signals.add("race");
          const leader = this.active().find((m) => m.role === "leader") ?? this.active()[0];
          if (leader) this.say(leader, `Cops in ${Math.round(policeIn)}. We need ${Math.round(need)}. Move fast.`);
        }
      }
      if (this.k.policeOnSite && carried === 0 && !(vaultOpen && sim.cfg.ai.aggression > 0.55)) reasonsToQuit.push("police inside");
      if (this.lost >= Math.ceil(crew.length / 2) && carried === 0) reasonsToQuit.push("half the crew is down");
      if (sim.timeLeft() < 45 && carried === 0) reasonsToQuit.push("out of time");
      if (reasonsToQuit.length) {
        this.log.push(`Aborted: ${reasonsToQuit.join(", ")}.`);
        this.abortReason = reasonsToQuit[0];
        this.setPhase("abort");
      } else if ((this.k.sirens || this.k.policeOnSite || sim.timeLeft() < 40) && carried > 0) this.setPhase("extract");
    }

    // keep the door request alive only while it matters
    if (this.doorRequest) {
      const dr = this.doorRequest;
      const by = sim.actorById.get(dr.by);
      if (!by || by.status !== "active" || sim.doorPassable(dr.door) || t - dr.t > 40 || by.blocked?.ref !== dr.door)
        this.doorRequest = null;
    }
  }

  // ======================================================================== perception
  private perceive(a: Actor, jammed: boolean) {
    const sim = this.sim;
    const k = this.k;
    const t = sim.t;
    const m = this.mind(a);
    const L = sim.lightAt(a.f, a.x, a.y);
    const sight = a.nvOn || L > 0.25 ? 9 : a.flashlight ? 6.5 : 4.5;
    // members on the radio share everything; jammed members keep it to themselves
    const share = !jammed || a.controller === "human";
    void share;

    // cameras
    for (const cam of sim.map.cameras) {
      if (cam.floor !== a.f) continue;
      const d = dist(a.x, a.y, cam.x, cam.y);
      const detector = (a.equipment.detector ?? 0) > 0 && d <= 7;
      if (!detector && (d > sight + 2 || !sim.los(a.f, a.x, a.y, cam.x, cam.y))) continue;
      const cs = sim.cams[cam.index];
      const prev = k.knownCams.get(cam.id);
      const status = cs.status === "obscured" ? "obscured" : cs.looped ? (prev?.status === "looped" ? "looped" : "ok") : "ok";
      if (!prev) {
        k.markDirty();
        if (a.role === "scout" || sim.rng.chance(0.4)) this.say(a, `New camera: ${cam.id} over ${sim.place({ f: cam.floor, x: cam.x, y: cam.y })}.`);
      } else if (Math.abs(prev.yaw - cs.yaw) > 0.08) {
        k.markDirty();
        if (cs.panChangedAt > prev.seenAt && t - cs.panChangedAt < 6) this.noticeResponse("ptz", { f: cam.floor, x: cam.x, y: cam.y }, cam.id);
      }
      k.knownCams.set(cam.id, { yaw: cs.yaw, status: prev?.status === "looped" ? "looped" : status, seenAt: t, intel: false });
    }

    // doors (reader LEDs and shutters are visible)
    for (const d of sim.map.doors) {
      if (d.floor !== a.f) continue;
      const dd = dist(a.x, a.y, d.cx, d.cy);
      if (dd > sight || !sim.los(a.f, a.x, a.y, d.cx, d.cy)) continue;
      const ds = sim.doors[d.index];
      const obs = { locked: !sim.doorPassable(d.index), mode: ds.mode, down: ds.down };
      const prev = k.doors.get(d.index)!;
      const tightened =
        (obs.locked && !prev.locked) || (obs.mode === "lockdown" && prev.mode !== "lockdown") || (obs.down && !prev.down);
      if (tightened && ds.changedAt > prev.seenAt && t - ds.changedAt < 25) {
        this.noticeResponse(d.def.kind === "shutter" ? "shutter" : "lock", { f: d.floor, x: d.cx, y: d.cy }, d.id);
      }
      if (obs.locked !== prev.locked || obs.mode !== prev.mode || obs.down !== prev.down) k.markDirty();
      k.doors.set(d.index, { ...obs, seenAt: t });
    }

    // other people and machines
    for (const o of sim.actors) {
      if (o === a || o.kind === "criminal" || o.status !== "active" || o.f !== a.f || o.transit) continue;
      const d = dist(a.x, a.y, o.x, o.y);
      const lit = sim.lightAt(o.f, o.x, o.y) > 0.2 || o.flashlight || o.kind === "robot";
      if (d > (lit ? sight + 2 : 3.5) || !sim.los(a.f, a.x, a.y, o.x, o.y)) continue;
      const s = { f: o.f, x: o.x, y: o.y, t, stationary: o.speed < 0.05 };
      if (o.kind === "robot") {
        const before = k.robots.get(o.id);
        if (!before || dist(before.x, before.y, o.x, o.y) > 1.5) k.markDirty();
        k.robots.set(o.id, s);
        const prevD = m.robotDist[o.id] ?? 99;
        m.robotDist[o.id] = d;
        const order = (o.mind as { order?: string }).order;
        // a unit driving straight at us is a response; noticed once per approach
        if ((order === "goto" || order === "block") && d < 8 && d < prevD - 0.4 && t - (this.robotNoticedAt.get(o.id) ?? -99) > 25) {
          this.robotNoticedAt.set(o.id, t);
          this.noticeResponse("robot", { f: o.f, x: o.x, y: o.y }, o.id);
          const room = sim.roomOf(o);
          if (room) bump(this.mem.robotBlock, room.id, 1, 0.3);
        }
      } else if (o.kind === "police") {
        if (!k.police.has(o.id)) this.say(a, `Police! ${sim.place(o)}.`);
        k.police.set(o.id, s);
        k.policeOnSite = true;
        k.markDirty();
      } else {
        if (!k.staff.has(o.id) || t - k.staff.get(o.id)!.t > 10) k.markDirty();
        k.staff.set(o.id, s);
      }
    }

    // lights over our heads
    const g = sim.lightGroupAt(a.f, a.x, a.y);
    if (g >= 0 && sim.map.lights[g].fixedLevel === null) {
      const lc = sim.lights[g].changedAt;
      if (lc > this.lightSeen[g]) {
        if (t - lc < 4 && this.lightSeen[g] > -99) this.noticeResponse("lights", { f: a.f, x: a.x, y: a.y }, sim.map.lights[g].id);
        this.lightSeen[g] = lc;
      }
      if (Math.abs(k.lightBelief[g] - sim.lightLevel[g]) > 0.2) k.markDirty();
      k.lightBelief[g] = sim.lightLevel[g];
    }

    // alarms in our zone
    const zone = sim.alarmZoneOf(a);
    if (zone) {
      const al = sim.alarms[zone];
      if (al.activeUntil > t && al.triggeredAt > (this.alarmSeenAt[zone] ?? -99)) {
        this.alarmSeenAt[zone] = al.triggeredAt;
        k.alarmUntil[zone] = al.activeUntil;
        k.markDirty();
        this.mem.alarmsSeen += 1;
        this.alarmChecks.push({ zone, t, at: { f: a.f, x: a.x, y: a.y } });
        if (al.byOperator) this.noticeResponse("alarm", { f: a.f, x: a.x, y: a.y }, zone);
        this.say(a, alarmCredibility(this.mem) < 0.45 ? "Alarm here. Probably a bluff again, keep moving." : "Alarm in our zone, move!");
      }
    }

    // am I on a camera I know about?
    if (!isOutdoor(sim.map, a.f, a.x, a.y)) {
      for (const camId of k.camsCovering(a.f, a.x, a.y)) {
        if ((m.exposedAt[camId] ?? -99) > t - 4) continue;
        m.exposedAt[camId] = t;
        k.exposures.push({ cam: camId, t, at: { f: a.f, x: a.x, y: a.y }, member: a.id });
        this.exposureLog.push({ cam: camId, t });
        if (this.exposureLog.length > 80) this.exposureLog.shift();
        if (this.firstExposureAt < 0) this.firstExposureAt = t;
        const w = this.mem.camWatch[camId] ?? 0.35;
        // exposure alone is a risk, not proof: it weighs by how responsive the
        // operator has proved to be, and it can only build so much heat by itself
        const resp = 0.25 + 0.75 * this.mem.responsiveness;
        const add = 1.2 * (0.4 + 1.6 * w) * resp * (L > 0.3 ? 1 : 0.5);
        const room = Math.max(0, 25 - this.exposureHeat);
        const used = Math.min(add, room);
        this.exposureHeat += used;
        this.heat += used;
      }
    }
  }

  private globalPerception(jammed: boolean) {
    const sim = this.sim;
    const t = sim.t;
    const k = this.k;
    if (sim.police.sirensAt && !this.sirensNoticed) {
      this.sirensNoticed = true;
      k.sirens = true;
      this.heat += 15;
      this.noticeResponse("police", null, "sirens");
      if (this.firstExposureAt >= 0) {
        const callLatency = Math.max(3, sim.police.sirensAt + 14 - sim.police.eta - this.firstExposureAt);
        this.mem.policeLatency = ema(this.mem.policeLatency, callLatency, 0.4);
        // work back from the sirens to roughly when the call went out: the
        // cameras that had us on them just before then were being watched
        const callAt = sim.police.sirensAt + 14 - sim.police.eta;
        const credited = new Set<string>();
        for (const e of this.exposureLog) if (e.t >= callAt - 25 && e.t <= callAt + 2) credited.add(e.cam);
        const lr = 0.15 + 0.25 * sim.cfg.ai.adaptivity;
        for (const cam of credited) bump(this.mem.camWatch, cam, 1, lr);
      }
      const leader = this.active().find((m) => m.role === "leader") ?? this.active()[0];
      this.say(leader, "Sirens. We have maybe fifteen seconds.");
    }
    const scanner = this.active().some((m) => (m.equipment.scanner ?? 0) > 0);
    if (scanner && sim.police.called && !this.signals.has("scanner")) {
      this.signals.add("scanner");
      this.heat += 6;
      const leader = this.active().find((m) => (m.equipment.scanner ?? 0) > 0);
      this.say(leader, `Scanner: dispatch is sending units. ETA about ${Math.round(sim.police.eta)} s.`);
    }
    if (sim.fire.active && !this.signals.has("fireSeen")) {
      this.signals.add("fireSeen");
      k.markDirty();
    }
    if (!sim.fire.active) this.signals.delete("fireSeen");
    // network tap: the recorder tells us which feeds are being pulled
    if (sim.network.tapped && !jammed && t >= this.watchedRefreshAt) {
      this.watchedRefreshAt = t + 1;
      const now = new Set(sim.op.viewing.filter((id) => sim.map.cameraById.has(id)));
      const changed = now.size !== k.watchedNow.size || [...now].some((id) => !k.watchedNow.has(id));
      k.watchedNow = now;
      k.watchedAt = t;
      if (changed) k.markDirty();
      for (const id of now) bump(this.mem.camWatch, id, 1, 0.05);
    }
    // old sightings fade
    for (const map of [k.robots, k.staff, k.police]) for (const [id, s] of map) if (t - s.t > 40) map.delete(id);
  }

  /** The crew saw the building react. Attribute it to recent exposures. */
  noticeResponse(kind: string, at: Pos | null, ref: string) {
    const sim = this.sim;
    const t = sim.t;
    const mem = this.mem;
    const lr = 0.15 + 0.25 * sim.cfg.ai.adaptivity;
    const global = GLOBAL_RESPONSES.has(kind);
    const remaining: typeof this.k.exposures = [];
    let attributed = 0;
    for (const e of this.k.exposures) {
      const relevant = global || !at || (e.at.f === at.f && dist(e.at.x, e.at.y, at.x, at.y) <= 20);
      if (relevant && t - e.t <= 20) {
        bump(mem.camWatch, e.cam, 1, lr);
        mem.responseLatency = ema(mem.responseLatency, Math.max(0.5, t - e.t), 0.25);
        attributed++;
      } else remaining.push(e);
    }
    this.k.exposures = remaining;
    if (attributed) {
      mem.responsiveness = ema(mem.responsiveness, 1, 0.15);
      mem.samples++;
    }
    const heatAdd = RESPONSE_HEAT[kind] ?? 4;
    this.heat += kind === "alarm" ? heatAdd * (0.4 + 0.6 * alarmCredibility(mem)) : heatAdd;
    if (kind === "lock" || kind === "shutter") {
      mem.lockdownTendency = ema(mem.lockdownTendency, 1, 0.15);
      bump(mem.doorLock, ref, 1, 0.35);
    } else if (kind === "alarm") {
      mem.lockdownTendency = ema(mem.lockdownTendency, 0, 0.08);
    } else if (kind === "generator") {
      mem.generatorUse = ema(mem.generatorUse, 1, 0.3);
    }
    this.k.markDirty();
    this.log.push(`${sim.clock()} noticed ${kind}${ref ? ` (${ref})` : ""}${attributed ? `, blamed ${attributed} camera exposure${attributed > 1 ? "s" : ""}` : ""}`);
  }

  // ======================================================================== member behaviour
  private equipmentReflex(a: Actor) {
    const sim = this.sim;
    const m = this.mind(a);
    const L = sim.lightAt(a.f, a.x, a.y, a);
    // light snapping on while goggles are down whites them out
    if (a.nvOn && L > 0.5 && m.lastLight < 0.25) {
      a.blindUntil = sim.t + 2.5;
      a.nvOn = false;
      if (a.controller === "ai") this.say(a, "Lights! I'm blind for a second.");
    }
    m.lastLight = L;
    if (a.controller !== "ai") return;
    if (a.nv) {
      if (!a.nvOn && L < 0.2 && sim.t >= a.blindUntil) a.nvOn = true;
      else if (a.nvOn && L > 0.45) a.nvOn = false;
    } else {
      const onCam = this.k.camsCovering(a.f, a.x, a.y).length > 0;
      a.flashlight = L < 0.12 && !onCam && a.speed > 0.05 && sim.cfg.ai.caution < 0.85;
    }
  }

  isLeaving(a: Actor): boolean {
    return this.mind(a).leave || this.phase === "abort";
  }

  private taskFor(a: Actor): Task {
    const sim = this.sim;
    const plan = this.plan!;
    const m = this.mind(a);
    const t = sim.t;
    const police = this.k.policeOnSite || this.k.sirens;

    const leave = (label: string): Task => {
      const exit = this.bestExit(a);
      return { key: `leave:${exit.id}`, label, dest: { f: exit.floor, x: exit.spawn[0], y: exit.spawn[1] }, leave: true, mode: police || a.loot > 0 ? "run" : "walk" };
    };

    if (m.flee || this.phase === "abort") return leave("Getting out");
    if (this.phase === "extract" && (a.loot > 0 || a.drive || this.phase === "extract")) return leave(a.loot > 0 ? "Extracting the loot" : "Extracting");
    if ((a.loot > 0 && a.loot >= a.capacity) || a.drive) return leave("Carrying out");

    // help a teammate at a locked door
    const dr = this.doorRequest;
    if (dr && (dr.helper === a.id || (!dr.helper && this.canOpen(a, dr.door)))) {
      dr.helper = a.id;
      const tile = this.doorSideTile(dr.door, sim.actorById.get(dr.by)!);
      const ds = sim.doors[dr.door];
      const act: ActSpec =
        a.badge && !m.badgeFailed && ds.mode === "secure" ? { type: "badge", ref: sim.map.doors[dr.door].id } : { type: "hack", ref: sim.map.doors[dr.door].id };
      return { key: `help:${dr.door}`, label: `Opening ${sim.map.doors[dr.door].def.name} for the team`, dest: tile, act };
    }

    if (a.enteredAt < 0) return { key: "enter", label: `Entering via ${plan.entry.name}`, dest: this.entryInside(plan.entry), mode: "walk" };

    // diversion
    const div = plan.diversion;
    if (a.role === "distractor" && div && !div.done) {
      if (this.signals.has("divert")) {
        if (div.kind === "show") {
          if (m.showUntil === 0 && dist(a.x, a.y, div.dest.x + 0.5, div.dest.y + 0.5) < 1 && a.f === div.dest.f) m.showUntil = t + 5;
          if (m.showUntil && t > m.showUntil) {
            div.done = true;
            this.say(a, "They've seen me. Pulling their eyes away from you.");
          }
          return { key: "show", label: "Drawing the operator's attention", dest: div.dest, mode: "walk" };
        }
        return { key: "divert", label: `Diversion: ${div.why.split(":")[0]}`, dest: div.dest, act: div.act ?? undefined, mode: "walk" };
      }
      const stage = this.stagingNear(div.dest);
      return { key: "stage", label: "In position for the diversion", dest: stage, hold: true };
    }
    if (a.role === "distractor" && div?.done) return leave("Slipping away");

    if (this.phase === "prep") {
      const op = plan.preps.find((p) => p.assignee === a.id && (p.status === "pending" || p.status === "active"));
      if (op) return { key: `prep:${op.id}`, label: capital(op.why.split(":")[0]), dest: op.dest, act: op.act };
      if (a.role === "scout") return { key: "scout", label: "Scouting ahead", dest: plan.rally, hold: true };
      return { key: "rally", label: "Holding at the rally point", dest: this.rallySpot(a), hold: true };
    }

    if (this.phase === "objective") {
      if (sim.cfg.objective.kind === "datacore") {
        const cracker = this.cracker();
        if (cracker === a) return { key: "download", label: "Copying the database", dest: this.interactTile("datacore", a), act: { type: "download", ref: "datacore" } };
        return { key: "rally", label: "Covering the server room", dest: this.rallySpot(a), hold: true };
      }
      const vaultOpen = sim.doors[sim.map.doorById.get("v_vault")!.index].vaultOpen;
      if (!vaultOpen) {
        if (this.cracker() === a) {
          const label = a.keycard ? "Opening the vault with the keycard" : a.role === "technician" ? "Cracking the vault" : "Drilling the vault";
          return { key: "crack", label, dest: plan.objective, act: { type: "crackVault", ref: "v_vault" } };
        }
        return { key: "rally", label: "Waiting on the vault", dest: this.rallySpot(a), hold: true };
      }
      if (a.loot < a.capacity && !a.drive) {
        const claim = this.claimLoot(a);
        if (claim) return { key: `loot:${claim}`, label: "Bagging cash", dest: this.interactTile(claim, a), act: { type: "grabLoot", ref: claim } };
      }
      if (a.loot > 0) return leave("Carrying out");
      return { key: "rally", label: "Covering the vault", dest: this.rallySpot(a), hold: true };
    }
    return leave("Leaving");
  }

  /** Seconds until police arrive, as far as the crew can know it. */
  private policeKnownIn(): number | null {
    const sim = this.sim;
    if (this.k.policeOnSite) return 0;
    if (this.k.sirens) return Math.max(0, sim.police.calledAt + sim.police.eta - sim.t);
    if (this.signals.has("scanner")) return Math.max(0, sim.police.calledAt + sim.police.eta - sim.t);
    return null;
  }

  /** Rough estimate of the seconds needed to finish the job and get out. */
  private timeToFinish(vaultOpen: boolean, carried: number, target: number): number {
    const sim = this.sim;
    const exitT = 30;
    const sk = sim.cfg.ai.skill;
    if (sim.cfg.objective.kind === "datacore") {
      const dl = this.active().find((m) => m.action?.type === "download");
      if (dl?.action) return (1 - Math.min(1, (sim.t - dl.action.t0) / dl.action.dur)) * dl.action.dur + exitT;
      const tech = this.active().some((m) => m.role === "technician");
      return (tech ? 22 : 45) * sk + 25 + exitT;
    }
    const lootT = Math.max(0, target - carried) * 7 + 10;
    if (vaultOpen) return lootT + exitT;
    const cr = this.active().find((m) => m.action?.type === "crackVault");
    if (cr?.action) return (1 - Math.min(1, (sim.t - cr.action.t0) / cr.action.dur)) * cr.action.dur + lootT + exitT;
    const c = this.cracker();
    if (!c) return Infinity;
    const crack = c.keycard ? 10 : c.role === "technician" ? 40 * sk : (c.equipment.drill ?? 0) > 0 ? 75 * (0.7 + 0.3 * sk) : Infinity;
    const travel = c.f === 1 && c.x > 30 && c.y < 13 ? 3 : c.f === 1 ? 15 : 35;
    return crack + travel + lootT + exitT;
  }

  private cracker(): Actor | undefined {
    const live = this.active().filter((m) => m.controller === "ai");
    return (
      live.find((m) => m.keycard) ??
      live.find((m) => m.role === "technician") ??
      live.find((m) => (m.equipment.drill ?? 0) > 0) ??
      live.find((m) => m.role === "leader")
    );
  }

  private claimLoot(a: Actor): string | null {
    const m = this.mind(a);
    if (m.lootClaim && (this.sim.loot[m.lootClaim] ?? 0) > 0) return m.lootClaim;
    m.lootClaim = null;
    let best: string | null = null;
    let bd = Infinity;
    for (const [id, n] of Object.entries(this.sim.loot)) {
      if (n <= 0) continue;
      const owner = this.lootClaims.get(id);
      if (owner && owner !== a.id && this.sim.actorById.get(owner)?.status === "active") continue;
      const it = this.sim.map.interactById.get(id)!;
      const d = dist(a.x, a.y, it.cx, it.cy);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    if (best) {
      this.lootClaims.set(best, a.id);
      m.lootClaim = best;
    }
    return best;
  }

  private rallySpot(a: Actor): TilePos {
    const plan = this.plan!;
    const i = this.members().indexOf(a);
    const offs = [
      [0, 0],
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ];
    const [dx, dy] = offs[i % offs.length];
    const x = plan.rally.x + dx;
    const y = plan.rally.y + dy;
    return this.sim.nav.walkable(plan.rally.f, x, y) ? { f: plan.rally.f, x, y } : plan.rally;
  }

  private stagingNear(dest: TilePos): TilePos {
    // wait a few tiles back from the diversion spot, out of camera coverage
    let best = dest;
    let bv = Infinity;
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = dest.x + dx;
        const y = dest.y + dy;
        if (!this.sim.nav.walkable(dest.f, x, y)) continue;
        const r = this.k.risk[dest.f][y * GRID_W + x];
        const v = r * 3 + Math.abs(Math.hypot(dx, dy) - 3);
        if (v < bv) {
          bv = v;
          best = { f: dest.f, x, y };
        }
      }
    return best;
  }

  private bestExit(a: Actor): EntryDef {
    const sim = this.sim;
    let best = this.plan!.exit;
    let bc = Infinity;
    for (const e of sim.map.entries) {
      const c = this.pathCost(a, { f: e.floor, x: e.spawn[0], y: e.spawn[1] }, a);
      if (c < bc) {
        bc = c;
        best = e;
      }
    }
    return best;
  }

  private canOpen(a: Actor, door: number): boolean {
    if (a.controller !== "ai" || a.status !== "active" || a.action) return false;
    const ds = this.sim.doors[door];
    const def = this.sim.map.doors[door].def;
    if (def.kind === "shutter" || def.kind === "vault") return false;
    if (a.role === "technician") {
      // don't pull the technician off the vault
      return !(this.phase === "objective" && this.cracker() === a);
    }
    return !!a.badge && !this.mind(a).badgeFailed && ds.mode === "secure";
  }

  private doorSideTile(door: number, near: Actor): TilePos {
    const d = this.sim.map.doors[door];
    const [x, y] = d.def.tiles[0];
    const cands = d.horizontal ? [[x, y - 1], [x, y + 1]] : [[x - 1, y], [x + 1, y]];
    let best = { f: d.floor, x: cands[0][0], y: cands[0][1] };
    let bd = Infinity;
    for (const [cx, cy] of cands) {
      if (!this.sim.nav.walkable(d.floor, cx, cy)) continue;
      const dd = dist(near.x, near.y, cx + 0.5, cy + 0.5);
      if (dd < bd) {
        bd = dd;
        best = { f: d.floor, x: cx, y: cy };
      }
    }
    return best;
  }

  private think(a: Actor) {
    const sim = this.sim;
    const m = this.mind(a);
    const t = sim.t;

    // police right on top of us: drop everything and run
    const cop = sim.actors.find(
      (o) => o.kind === "police" && o.status === "active" && o.f === a.f && dist(o.x, o.y, a.x, a.y) < 6 && sim.los(a.f, a.x, a.y, o.x, o.y),
    );
    if (cop && !m.flee) {
      m.flee = true;
      a.action = null;
      this.say(a, "Cops on me, I'm running!");
    }

    if (a.transit) {
      if (a.transit.kind === "elevator" && sim.elevator.halted && t - a.transit.t0 > a.transit.dur + 3 && !a.action) {
        startAction(sim, a, { type: "forceHatch", ref: "elevator" });
        this.say(a, "Lift's dead between floors. Forcing the hatch.");
        this.noticeResponse("elevator", null, "elevator");
      }
      return;
    }
    // on abort, drop work that no longer pays (a nearly open vault is worth finishing)
    if (a.action && this.phase === "abort") {
      const act = a.action;
      const progress = (t - act.t0) / act.dur;
      const keep = act.type === "hack" || act.type === "breach" || act.type === "forceHatch" || (act.type === "crackVault" && progress > 0.8);
      if (!keep) {
        a.action = null;
        a.noise = 0;
      }
    }
    if (a.action) return;

    const task = this.taskFor(a);
    m.leave = !!task.leave;
    if (task.key !== m.taskKey) {
      m.taskKey = task.key;
      m.taskLabel = task.label;
      m.dest = task.dest;
      m.pathAt = -99;
      m.doorWaitSince = -1;
      m.showUntil = task.key === "show" ? m.showUntil : 0;
    }
    m.taskLabel = task.label;
    if (!task.dest) return;

    // at destination?
    const atDest = a.f === task.dest.f && dist(a.x, a.y, task.dest.x + 0.5, task.dest.y + 0.5) < 0.75;
    if (task.act) {
      const chk = actionCheck(sim, a, task.act);
      if (chk.ok && (atDest || task.act.type === "crackVault" || task.act.type === "noise" || task.act.type === "hack" || task.act.type === "badge")) {
        if (task.act.type === "noise" || atDest || task.act.type === "crackVault" || task.act.type === "hack" || task.act.type === "badge") {
          startAction(sim, a, task.act);
          this.onActionStart(a, task.act.type);
          return;
        }
      } else if (!chk.ok && atDest) {
        this.actionFailed(a, task, chk.reason);
        return;
      }
    }
    if (atDest) {
      sim.stop(a);
      a.move = "sneak";
      return;
    }

    // movement mode
    a.move = this.chooseMode(a, task);

    // blocked?
    if (a.blocked) {
      this.handleBlocked(a, task);
      return;
    }

    // stuck?
    if (a.path && a.speed < 0.05 && t - m.lastPos.t > 3) {
      m.pathAt = -99;
    }
    if (a.speed > 0.05 || !a.path) m.lastPos = { x: a.x, y: a.y, t };

    const stale = !a.path || !a.goal || a.goal.x !== task.dest.x || a.goal.y !== task.dest.y || a.goal.f !== task.dest.f;
    const riskChanged = m.riskV !== this.k.riskVersion && t - m.pathAt > 2;
    if (stale || riskChanged || t - m.pathAt > 6) {
      const p = this.planPath(a, task.dest, a, { urgent: m.flee || this.phase === "abort" || this.k.policeOnSite });
      m.pathAt = t;
      m.riskV = this.k.riskVersion;
      if (p) {
        a.path = p;
        a.pathI = 0;
        a.goal = { ...task.dest };
        a.blocked = null;
      } else {
        sim.stop(a);
        if (t - (m.doorWaitSince < 0 ? t : m.doorWaitSince) > 25 && task.leave) m.flee = true;
      }
    }
  }

  private chooseMode(a: Actor, task: Task): MoveMode {
    const sim = this.sim;
    const m = this.mind(a);
    if (m.flee || (task.leave && (this.k.policeOnSite || this.k.sirens))) return "run";
    if (a.role === "infiltrator" && a.look !== "crew" && !a.revealed) return "walk";
    if (task.mode === "run") return "run";
    const caution = sim.cfg.ai.caution;
    const room = sim.roomOf(a);
    const sensorRoom = room && sim.map.sensors.some((s) => s.room === room.id);
    const onCam = this.k.risk[a.f][idx(Math.floor(a.x), Math.floor(a.y))] > 2;
    if ((sensorRoom || onCam) && caution >= 0.6) return "sneak";
    if (this.phase === "objective" && caution >= 0.8) return "sneak";
    return "walk";
  }

  private handleBlocked(a: Actor, task: Task) {
    const sim = this.sim;
    const m = this.mind(a);
    const b = a.blocked!;
    const t = sim.t;
    const urgent = m.flee || this.phase === "abort" || this.k.policeOnSite || (task.leave ?? false);
    if (b.kind === "vent") {
      this.k.ventClosed.add(b.ref);
      this.noticeResponse("vent", { f: a.f, x: a.x, y: a.y }, sim.map.vents[b.ref].id);
      m.pathAt = -99;
      a.blocked = null;
      sim.stop(a);
      return;
    }
    if (b.kind === "portal") {
      this.k.elevatorOut = true;
      this.noticeResponse("elevator", null, "elevator");
      m.pathAt = -99;
      sim.stop(a);
      return;
    }
    if (b.kind === "robot") {
      const robot = sim.actors.find((r) => r.kind === "robot" && r.status === "active" && r.f === a.f && dist(r.x, r.y, a.x, a.y) < 1.8);
      const room = robot ? sim.roomOf(robot) : null;
      if (room) bump(this.mem.robotBlock, room.id, 1, 0.3);
      if (robot) this.k.robots.set(robot.id, { f: robot.f, x: robot.x, y: robot.y, t, stationary: true });
      this.rebuildRisk();
      // one detour attempt; if the unit is still in the way, tip it over
      const tries = t - (m.robotTriedAt ?? -99) < 15 ? (m.robotTries ?? 0) + 1 : 1;
      m.robotTries = tries;
      m.robotTriedAt = t;
      if (tries <= 1 && !urgent && this.reroute(a, task, -1)) return;
      if (robot) {
        startAction(sim, a, { type: "disableRobot", ref: robot.id });
        this.say(a, "Robot in the way. Tipping it.");
      }
      return;
    }
    // door
    const di = b.ref;
    const door = sim.map.doors[di];
    const ds = sim.doors[di];
    if (m.doorWaitSince < 0) m.doorWaitSince = t;
    const waited = t - m.doorWaitSince;
    if (a.badge && !m.badgeFailed && ds.mode === "secure" && door.def.kind !== "shutter") {
      if (startAction(sim, a, { type: "badge", ref: door.id }).ok) return;
    }
    if (a.role === "technician" && door.def.kind !== "shutter") {
      if (startAction(sim, a, { type: "hack", ref: door.id }).ok) {
        if (waited < 1) this.say(a, `Working the reader on ${door.def.name}.`);
        return;
      }
    }
    // a teammate is already on this door: wait for them instead of doubling up
    const working = this.members().some(
      (o) => o !== a && o.status === "active" && o.action && o.action.ref === door.id && ["hack", "breach", "badge"].includes(o.action.type),
    );
    if (working) return;
    // a cheaper way round?
    if (waited < 2 && this.reroute(a, task, di)) return;
    // ask a teammate who can open it
    const helper = this.members().find((o) => o !== a && this.canOpen(o, di));
    if (helper && waited < 35 && !urgent) {
      if (!this.doorRequest) {
        this.doorRequest = { door: di, by: a.id, t, helper: null };
        this.say(a, `${door.def.name} is locked. ${helper.role === "technician" ? "Tech" : helper.name}, I need it open.`);
      }
      return;
    }
    // wait for the planned power cut to drop the mag-lock
    const powerCut = this.plan!.preps.find((p) => p.kind === "cutPower" && p.act.arg === door.def.zone && p.status !== "failed" && p.status !== "done");
    if (powerCut && door.def.kind === "mag" && waited < 40 && !urgent) return;
    if (door.def.kind === "vault") return;
    if (door.def.kind === "shutter" && !urgent && waited < 15) {
      if (this.reroute(a, task, di)) return;
      return;
    }
    if (waited > 6 || urgent) {
      if (startAction(sim, a, { type: "breach", ref: door.id }).ok) {
        this.say(a, `Breaching ${door.def.name}. It'll be loud.`);
        this.heat += 3;
      }
    }
  }

  private reroute(a: Actor, task: Task, avoidDoor: number): boolean {
    if (!task.dest) return false;
    const sim = this.sim;
    const cur = a.path ? pathLength(a.path.slice(a.pathI)) : 0;
    const p = this.planPath(a, task.dest, a, { avoidDoor });
    if (!p) return false;
    const len = pathLength(p);
    if (len - cur > 22) return false;
    a.path = p;
    a.pathI = 0;
    a.goal = { ...task.dest };
    a.blocked = null;
    this.mind(a).pathAt = sim.t;
    return true;
  }

  private onActionStart(a: Actor, type: ActType) {
    const op = this.plan!.preps.find((p) => p.assignee === a.id && p.act.type === type);
    if (op) op.status = "active";
    if (type === "crackVault") this.say(a, a.keycard ? "Keycard in. Ten seconds." : "On the vault. Keep them off me.");
  }

  private actionFailed(a: Actor, task: Task, reason: string) {
    const op = this.plan!.preps.find((p) => p.assignee === a.id && p.act.type === task.act?.type && p.act.ref === task.act?.ref);
    if (op) {
      op.status = reason.includes("Already") || reason.includes("already") ? "done" : "failed";
      this.log.push(`${this.sim.clock()} ${a.name}: ${op.why.split(":")[0]} → ${op.status} (${reason})`);
    }
    if (task.key.startsWith("loot")) this.mind(a).lootClaim = null;
    if (this.plan!.diversion && task.key === "divert") this.plan!.diversion.done = true;
    if (task.key.startsWith("help")) this.doorRequest = null;
  }

  onActionDone(a: Actor, type: ActType, ref: string) {
    if (!this.plan) return;
    for (const op of this.plan.preps) if (op.assignee === a.id && op.act.type === type && op.act.ref === ref) op.status = "done";
    if (type === "badge" && (a.mind as { badgeFailed?: boolean }).badgeFailed) this.k.markDirty();
    if (this.plan.diversion && !this.plan.diversion.done && a.role === "distractor" && (type === "pullFire" || type === "noise")) {
      this.plan.diversion.done = true;
      this.say(a, "Diversion's live. Go!");
    }
    if (type === "hack" || type === "badge") this.doorRequest = null;
    if (type === "cutPower") this.k.markDirty();
    if (type === "grabLoot") this.mind(a).lootClaim = null;
  }

  onCameraHandled(camId: string, how: "looped" | "obscured") {
    const b = this.k.knownCams.get(camId);
    const cam = this.sim.map.cameraById.get(camId)!;
    this.k.knownCams.set(camId, { yaw: b?.yaw ?? cam.def.yaw * (Math.PI / 180), status: how, seenAt: this.sim.t, intel: false });
    this.k.markDirty();
  }

  onSpottedByRobot(c: Actor, r: Actor) {
    // the first ping from a unit is news; standing next to it again is not
    if (this.sim.t - (this.robotSpotAt.get(r.id) ?? -99) > 30) this.heat += 4;
    this.robotSpotAt.set(r.id, this.sim.t);
    this.k.robots.set(r.id, { f: r.f, x: r.x, y: r.y, t: this.sim.t, stationary: r.speed < 0.05 });
    this.k.markDirty();
    void c;
  }

  onSpottedByStaff(c: Actor, e: Actor) {
    this.heat += 10;
    this.say(c, `Staff saw me in ${this.sim.place(c)}. ${e.name} is running.`);
  }

  onMemberLost(a: Actor) {
    this.heat += 25;
    this.lost++;
    if (a.role === "leader") {
      this.leaderDown = true;
      this.log.push(`${this.sim.clock()} leader lost; coordination degraded`);
    }
    for (const [id, owner] of this.lootClaims) if (owner === a.id) this.lootClaims.delete(id);
    this.assignPreps();
  }

  isContained(a: Actor): boolean {
    const sim = this.sim;
    if (a.transit?.kind === "elevator" && sim.elevator.halted) return true;
    const costs: NavCosts = {
      door: (i) => {
        const k = sim.map.doors[i].def.kind;
        if (k === "vault") return sim.doors[i].vaultOpen ? 0 : Infinity;
        if (k === "shutter") return sim.doors[i].down ? Infinity : 0;
        return 0;
      },
      portal: (p) => (sim.map.portals[p].kind === "elevator" ? (sim.elevatorUsable() ? 0 : Infinity) : 0),
      vent: (v) => (sim.vents[v].open ? 0 : Infinity),
    };
    for (const e of sim.map.entries) {
      if (sim.nav.find(a.f, a.x, a.y, e.floor, e.spawn[0], e.spawn[1], costs)) return false;
    }
    return true;
  }

  onMatchEnd() {
    if (this.ended) return;
    this.ended = true;
    const mem = this.mem;
    mem.nights += 1;
    if (this.sim.gen.state === "running" || this.sim.gen.fuel < 100) mem.generatorUse = ema(mem.generatorUse, 1, 0.3);
    else mem.generatorUse = ema(mem.generatorUse, 0, 0.15);
    if (this.sim.police.called && this.firstExposureAt >= 0 && !this.sirensNoticed)
      mem.policeLatency = ema(mem.policeLatency, Math.max(3, this.sim.police.calledAt - this.firstExposureAt), 0.3);
  }

  /** Summary for the crew HUD and the debrief. */
  summary() {
    const plan = this.plan;
    return {
      phase: this.phase,
      heat: Math.round(this.heat),
      entry: plan?.entry.name ?? "",
      exit: plan?.exit.name ?? "",
      preps: (plan?.preps ?? []).map((p) => ({ text: capital(p.why.split(":")[0]), status: p.status, who: p.assignee })),
      diversion: plan?.diversion ? { text: capital(plan.diversion.why.split(":")[0]), done: plan.diversion.done } : null,
      reasons: plan?.reasons ?? [],
    };
  }

  taskLabel(a: Actor): string {
    return this.mind(a).taskLabel ?? "";
  }

  /** Outdoor tile? used by escape logic in views. */
  outdoors(a: Actor): boolean {
    return this.sim.map.floors[a.f].tile[idx(Math.floor(a.x), Math.floor(a.y))] === T_OUTDOOR;
  }
}

const RESPONSE_HEAT: Record<string, number> = {
  lock: 5,
  shutter: 6,
  alarm: 7,
  lights: 3,
  ptz: 2,
  robot: 4,
  vent: 3,
  elevator: 4,
  jam: 6,
  police: 0,
  generator: 2,
};

const ABORT_LINES: Record<string, string> = {
  heat: "They're all over us. Everyone out, any exit.",
  police: "Cops inside. Drop it and get out.",
  half: "We've lost too many. Get out.",
  out: "We're out of time. Leave it.",
};

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
