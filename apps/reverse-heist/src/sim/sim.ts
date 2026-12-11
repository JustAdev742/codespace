// The authoritative simulation. One instance per match: the browser runs it
// for single-player, the server runs it for multiplayer rooms.

import { ReplayRecorder } from "./replay";
import { ALARM_ZONES, GRID_W, POWER_ZONES } from "./map/defs";
import { getMap, setActiveMap, idx, isOutdoor, placeName, roomAt, T_OUTDOOR, type GameMap, type MapCamera, type MapRoom } from "./map/build";
import { Navigator, type NavCosts, type PathStep } from "./nav";
import { Rng } from "./rng";
import { clamp, DEG, dist, inCone, losClear } from "./geom";
import type { MatchConfig } from "./config";
import { crewCapacity, DIFFICULTY_TABLE } from "./config";
import type {
  Actor,
  AlarmMap,
  CamState,
  CommsState,
  Contact,
  CrewMsg,
  DoorState,
  ElevatorState,
  FireState,
  GeneratorState,
  LightState,
  MatchStats,
  OperatorViewState,
  PoliceState,
  Resources,
  SimEvent,
  ZoneMap,
} from "./state";
import { newStats } from "./state";
import type { AlarmZoneId, CrewRole, FloorId, MoveMode, Outcome, Pos, PowerZoneId, Severity } from "./types";
import { DT } from "./types";
import { updateDetection } from "./detection";
import { updateEmployees, updatePolice, updateRobots, spawnPolice } from "./npc";
import { updateActions } from "./actions";
import { CrewTeam } from "./crew/team";
import { emptyProfile, type OperatorProfile } from "./crew/memory";
import { applyPrep, updateDeploys, type DeployState } from "./prep";
import { hearNoise, NightEvents } from "./events";

export const SPEED: Record<MoveMode, number> = { sneak: 0.85, walk: 1.45, run: 2.7, crawl: 0.6 };
const STAIRS_TIME = 4.5;
const ELEVATOR_TIME = 7;
export const BADGE_TIME = 1;

export interface VentState {
  open: boolean;
  changedAt: number;
}

export interface SensorState {
  armed: boolean;
  readyAt: number;
}

export interface BadgeState {
  id: string;
  owner: string;
  title: string;
  revoked: boolean;
  lastDoor: string | null;
  lastAt: number;
  lastPos: Pos | null;
}

export class Sim {
  readonly map: GameMap;
  readonly nav: Navigator;
  readonly cfg: MatchConfig;
  readonly rng: Rng;

  t = 0;
  tick = 0;
  paused = false;

  doors: DoorState[];
  lights: LightState[];
  lightLevel: Float32Array;
  cams: CamState[];
  zones: ZoneMap;
  gen: GeneratorState;
  alarms: AlarmMap;
  sensors: SensorState[];
  vents: VentState[];
  elevator: ElevatorState = { locked: false, halted: false };
  comms: CommsState = { phone: true, radio: "standby", radioReadyAt: 0, jamUntil: 0, jamReadyAt: 0 };
  fire: FireState = { active: false, since: 0, until: 0, source: "" };
  police: PoliceState = {
    called: false,
    calledAt: 0,
    verified: false,
    eta: 0,
    arrived: false,
    sirensAt: 0,
    target: null,
    targetManual: false,
  };
  network = { tapped: false, tappedAt: 0, anomalyAt: 0, nvrDownUntil: 0, upsUntil: Infinity };
  res: Resources;
  emergencyLights = false;
  badges: Map<string, BadgeState> = new Map();
  loot: Record<string, number> = {};
  safeOpen = false;
  datacoreTaken = false;

  actors: Actor[] = [];
  actorById = new Map<string, Actor>();

  events: SimEvent[] = [];
  private eventSeq = 0;
  crewMsgs: CrewMsg[] = [];
  private msgSeq = 0;
  contacts: Contact[] = [];
  private contactSeq = 0;

  op: OperatorViewState = { viewing: [], focus: null, modes: {} };
  bandwidthUse = 0;
  pendingDetections: number[] = [];
  stats: MatchStats = newStats();
  outcome: Outcome | null = null;
  endedAt = 0;
  crew: CrewTeam;
  memory: OperatorProfile;
  /** operator actions log for crew attribution: time + where */
  opActions: { t: number; kind: string; at: Pos | null; ref: string }[] = [];
  /** truth, once a second, for the debrief */
  replay = new ReplayRecorder();
  /** the operator's pre-shift equipment (sim/prep.ts) */
  deploys: DeployState[] = [];
  /** decoy housings the crew takes for cameras; indexed after the building's own cameras */
  decoyCams: MapCamera[] = [];
  /** random events of the night (sim/events.ts), when the rules ask for them */
  nightEvents: NightEvents | null = null;

  constructor(cfg: MatchConfig) {
    // no map id means the original bank, never whichever building was drawn last
    this.map = getMap(cfg.mapId ?? "meridian");
    // the browser's renderers draw the building of the match being played
    setActiveMap(this.map.id);
    // a config whose night staff belong to another building works this one's staff instead
    const staffFits = cfg.employees.every((e) => e.route.every((r) => this.map.roomById.has(r.room)));
    this.cfg = staffFits ? cfg : { ...cfg, employees: this.map.staff };
    this.rng = new Rng(cfg.seed);
    this.nav = new Navigator(this.map);
    this.memory = cfg.memory ? JSON.parse(JSON.stringify(cfg.memory)) : emptyProfile();

    this.doors = this.map.doors.map((d) => ({
      mode: d.def.mode,
      forced: false,
      hackedUntil: 0,
      grantUntil: 0,
      openUntil: 0,
      progress: 0,
      down: false,
      movingUntil: 0,
      vaultOpen: false,
      closingAt: 0,
      changedAt: -99,
    }));
    this.lights = this.map.lights.map(() => ({ on: true, flickerUntil: 0, flickerReadyAt: 0, changedAt: -99 }));
    // a bank at night: offices and storage are dark, public areas and corridors lit
    for (const l of this.map.lights) {
      const room = l.room >= 0 ? this.map.rooms[l.room].id : null;
      if (room && this.map.dark.includes(room))
        this.lights[l.index].on = false;
    }
    this.lightLevel = new Float32Array(this.map.lights.length);
    this.cams = this.map.cameras.map((c) => ({
      yaw: c.def.yaw * DEG,
      status: "ok",
      statusUntil: 0,
      looped: false,
      loopedAt: 0,
      frozen: null,
      frozenLights: null,
      motionReadyAt: 0,
      lastMotionAt: -99,
      sees: [],
      panChangedAt: -99,
    }));
    this.zones = Object.fromEntries(
      POWER_ZONES.map((z) => [z.id, { grid: true, sabotaged: false, readyAt: 0, restoreAt: 0, brownoutUntil: 0, changedAt: -99 }]),
    ) as ZoneMap;
    this.gen = { state: "off", sabotaged: false, fuel: 100, readyAt: 0 };
    this.alarms = Object.fromEntries(
      ALARM_ZONES.map((z) => [z.id, { activeUntil: 0, readyAt: 0, triggeredAt: -99, byOperator: false }]),
    ) as AlarmMap;
    this.sensors = this.map.sensors.map((s) => ({ armed: s.armed, readyAt: 0 }));
    this.vents = this.map.vents.map(() => ({ open: true, changedAt: -99 }));
    const lo = cfg.operator;
    this.res = {
      overrides: lo.overrides,
      overrideMax: lo.overrideMax,
      overrideNextAt: 75,
      lockCap: lo.lockCap,
      bandwidth: lo.bandwidth,
      maintenance: lo.maintenance,
    };
    for (const it of this.map.interacts) if (it.kind === "loot") this.loot[it.id] = 1;

    for (const e of this.cfg.employees) {
      this.badges.set(e.badge, {
        id: e.badge,
        owner: e.name,
        title: e.title,
        revoked: false,
        lastDoor: null,
        lastAt: -99,
        lastPos: null,
      });
    }
    for (const c of cfg.crew) {
      if (c.startInside && !this.badges.has(c.startInside.badge)) {
        this.badges.set(c.startInside.badge, {
          id: c.startInside.badge,
          owner: "J. Moreau",
          title: "Agency cleaner (temp)",
          revoked: false,
          lastDoor: null,
          lastAt: -99,
          lastPos: null,
        });
      }
    }

    this.spawnRobots();
    this.spawnEmployees();
    if (cfg.prep) applyPrep(this, cfg.prep);
    if (cfg.randomEvents) this.nightEvents = new NightEvents(this);
    this.crew = new CrewTeam(this);
    this.crew.init();
    this.updateLights();
    this.emit("info", "system", `Shift handover complete. ${this.actors.filter((a) => a.kind === "employee").length} staff on site.`);
    if (cfg.tutorial) this.emit("notice", "system", "Training mode: follow the guidance panel.");
  }

  // ------------------------------------------------------------------ actors
  newActor(partial: Partial<Actor> & Pick<Actor, "id" | "kind" | "name" | "f" | "x" | "y" | "look">): Actor {
    const a: Actor = {
      role: null,
      status: "active",
      facing: 0,
      speed: 0,
      move: "walk",
      path: null,
      pathI: 0,
      goal: null,
      blocked: null,
      transit: null,
      action: null,
      flashlight: false,
      nv: false,
      nvOn: false,
      blindUntil: 0,
      badge: null,
      equipment: {},
      loot: 0,
      drive: false,
      keycard: false,
      capacity: 0,
      noise: 0,
      detect: 0,
      tagged: false,
      revealed: false,
      seenAt: -99,
      seen: null,
      firstSeenAt: -1,
      controller: "ai",
      seat: null,
      thinkAt: 0,
      mind: {},
      spawn: { f: partial.f, x: partial.x, y: partial.y },
      enteredAt: -1,
      idleSince: 0,
      ...partial,
    };
    this.actors.push(a);
    this.actorById.set(a.id, a);
    return a;
  }

  private spawnRobots() {
    const n = Math.min(this.cfg.operator.robots, this.map.docks.length);
    if (!this.cfg.systems.includes("robots")) return;
    for (let i = 0; i < n; i++) {
      const d = this.map.docks[i];
      this.newActor({
        id: d.id,
        kind: "robot",
        name: d.name,
        f: d.floor,
        x: d.x + 0.5,
        y: d.y + 0.5,
        look: "robot",
        mind: { order: "patrol", battery: 100, routeI: 0, hornUntil: 0, sensorReadyAt: 0, dock: { f: d.floor, x: d.x, y: d.y } },
      });
    }
  }

  private spawnEmployees() {
    for (const e of this.cfg.employees) {
      const room = this.map.roomById.get(e.route[0].room)!;
      const tile = this.freeTileIn(room);
      this.newActor({
        id: e.id,
        kind: "employee",
        name: e.name,
        f: room.floor,
        x: (tile % GRID_W) + 0.5,
        y: Math.floor(tile / GRID_W) + 0.5,
        look: e.uniform === "cleaner" ? "staff_cleaner" : e.uniform === "it" ? "staff_it" : "staff_manager",
        badge: e.badge,
        move: "walk",
        mind: { routeI: 0, dwellUntil: this.rng.range(3, 12), waitDoorSince: 0, intercomAt: -99, reported: [], fleeing: false, trappedSince: -1, spec: e },
      });
    }
  }

  spawnCrewMember(role: CrewRole, name: string, f: FloorId, x: number, y: number, inside: boolean): Actor {
    return this.newActor({
      id: `crew_${role}`,
      kind: "criminal",
      name,
      role,
      f,
      x,
      y,
      look: inside ? "staff_cleaner" : "crew",
      status: inside ? "active" : "staging",
      capacity: crewCapacity(role),
      flashlight: false,
    });
  }

  freeTileIn(room: MapRoom): number {
    const fl = this.map.floors[room.floor];
    const free = room.tiles.filter((i) => !fl.solid[i]);
    return free[Math.floor(this.rng.next() * free.length)];
  }

  // ------------------------------------------------------------------ events
  emit(sev: Severity, cat: SimEvent["cat"], text: string, extra: Partial<SimEvent> = {}): SimEvent {
    const ev: SimEvent = { id: ++this.eventSeq, t: this.t, sev, cat, text, ...extra };
    this.events.push(ev);
    this.replay.event(ev);
    if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
    return ev;
  }

  radio(from: string, text: string, kind: CrewMsg["kind"] = "radio", at?: Pos) {
    this.crewMsgs.push({ id: ++this.msgSeq, t: this.t, from, text, kind, at });
    if (this.crewMsgs.length > 200) this.crewMsgs.splice(0, this.crewMsgs.length - 200);
  }

  addContact(at: Pos, source: string, actor?: string) {
    this.contacts.push({ id: ++this.contactSeq, at: { ...at }, t: this.t, source, actor });
    if (this.contacts.length > 40) this.contacts.shift();
  }

  /** Record an operator action the crew might notice (adaptive AI input). */
  noteOpAction(kind: string, at: Pos | null, ref: string) {
    this.opActions.push({ t: this.t, kind, at, ref });
    this.replay.op(this.t, kind, at);
    if (this.opActions.length > 120) this.opActions.shift();
    if (this.stats.firstResponseAt === null && this.stats.firstDetectionAt !== null) this.stats.firstResponseAt = this.t;
    // response time: from each identification to the operator's next action
    for (const at of this.pendingDetections) if (this.t - at <= 60) this.stats.responseSamples.push(this.t - at);
    this.pendingDetections.length = 0;
  }

  /** Called when an intruder is identified; the next operator action closes the sample. */
  noteDetection() {
    this.pendingDetections.push(this.t);
  }

  // ------------------------------------------------------------------ power & lights
  gridOn(z: PowerZoneId): boolean {
    const zs = this.zones[z];
    return zs.grid && this.t >= zs.brownoutUntil;
  }

  /** Critical loads (locks, cameras, readers) have power from grid or generator. */
  powered(z: PowerZoneId): boolean {
    return this.gridOn(z) || this.gen.state === "running";
  }

  nvrUp(): boolean {
    if (this.t < this.network.nvrDownUntil) return false;
    return this.powered(this.map.nvrZone) || this.t < this.network.upsUntil;
  }

  elevatorUsable(): boolean {
    return !this.elevator.locked && !this.elevator.halted && this.map.liftZones.every((z) => this.powered(z));
  }

  private updateLights() {
    const map = this.map;
    for (const l of map.lights) {
      let v: number;
      if (l.fixedLevel !== null) v = l.fixedLevel;
      else {
        const room = map.rooms[l.room];
        const ups = room.def.ups;
        const grid = ups || this.gridOn(l.zone!);
        const st = this.lights[l.index];
        if (grid) {
          v = st.on ? (this.emergencyLights && !ups ? 0.3 : 1) : 0.07;
          if (st.on && this.t < st.flickerUntil) v = 0.55;
        } else v = this.gen.state === "running" ? 0.26 : 0.035;
      }
      this.lightLevel[l.index] = v;
    }
  }

  lightGroupAt(f: FloorId, x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= GRID_W || yi >= this.map.H) return -1;
    return this.map.floors[f].light[idx(xi, yi)];
  }

  flickering(f: FloorId, x: number, y: number): boolean {
    const g = this.lightGroupAt(f, x, y);
    if (g < 0) return false;
    const l = this.map.lights[g];
    return l.fixedLevel === null && this.lights[g].on && this.t < this.lights[g].flickerUntil && this.gridOn(l.zone!);
  }

  /** Ambient light level at a point including carried flashlights. */
  lightAt(f: FloorId, x: number, y: number, exclude?: Actor): number {
    const g = this.lightGroupAt(f, x, y);
    let v = g >= 0 ? this.lightLevel[g] : 0.02;
    for (const a of this.actors) {
      if (!a.flashlight || a === exclude || a.f !== f || a.status !== "active" || a.transit) continue;
      const d = dist(a.x, a.y, x, y);
      if (d < 0.8) v += 0.35;
      else if (d < 7 && inCone(a.x, a.y, a.facing, 50 * DEG, 7, x, y)) v += 0.55 * (1 - d / 7);
    }
    return v > 1 ? 1 : v;
  }

  // ------------------------------------------------------------------ doors
  doorLocked(i: number): boolean {
    const d = this.doors[i];
    const def = this.map.doors[i].def;
    if (def.kind === "shutter") return d.down || this.t < d.movingUntil;
    if (def.kind === "vault") return !d.vaultOpen;
    if (d.forced || d.mode === "open") return false;
    if (this.t < d.hackedUntil) return false;
    if (this.fire.active && def.kind !== "garage") return false;
    if (def.kind !== "garage" && !this.powered(def.zone)) return false; // mag-locks fail safe
    return true;
  }

  doorPassable(i: number): boolean {
    if (!this.doorLocked(i)) return true;
    const kind = this.map.doors[i].def.kind;
    return kind !== "shutter" && kind !== "vault" && this.t < this.doors[i].grantUntil;
  }

  doorOpaque = (i: number): boolean => {
    const d = this.doors[i];
    const def = this.map.doors[i].def;
    if (def.kind === "shutter") return d.down || this.t < d.movingUntil;
    if (def.kind === "vault") return !d.vaultOpen;
    if (def.glass || d.forced) return false;
    return this.t >= d.openUntil;
  };

  /** Would this badge open this door right now? */
  badgeWorks(badge: string | null, i: number, master = false): boolean {
    if (!badge) return false;
    const def = this.map.doors[i].def;
    if (def.kind === "shutter" || def.kind === "vault") return false;
    const d = this.doors[i];
    if (def.kind === "garage" && !this.powered(def.zone)) return false;
    if (master) return true;
    const b = this.badges.get(badge);
    if (!b || b.revoked) return false;
    return d.mode !== "lockdown";
  }

  logBadge(badge: string, i: number, by: Actor) {
    const b = this.badges.get(badge);
    if (!b) return;
    const door = this.map.doors[i];
    const pos = { f: door.floor, x: door.cx, y: door.cy };
    if (this.cfg.operator.analytics && b.lastPos && this.t - b.lastAt < 15) {
      const far = b.lastPos.f !== pos.f || dist(b.lastPos.x, b.lastPos.y, pos.x, pos.y) > 22;
      if (far)
        this.emit("alert", "access", `Badge ${b.id} (${b.owner}) used in two places within ${Math.round(this.t - b.lastAt)} s. Possible clone.`, {
          at: pos,
          door: door.id,
          actor: by.id,
        });
    }
    b.lastDoor = door.id;
    b.lastAt = this.t;
    b.lastPos = pos;
    this.emit("info", "access", `Access granted: ${b.owner} (${b.id}) at ${door.def.name}`, { at: pos, door: door.id });
  }

  lockdownCount(): number {
    let n = 0;
    for (let i = 0; i < this.doors.length; i++) {
      const k = this.map.doors[i].def.kind;
      if ((k === "mag" || k === "exterior") && this.doors[i].mode === "lockdown" && !this.map.doors[i].desk)
        n++;
    }
    return n;
  }

  // ------------------------------------------------------------------ navigation helpers
  /** Navigation costs using the true building state (police, staff, robots). */
  trueCosts(a: Actor): NavCosts {
    const master = a.kind === "police" || a.kind === "robot";
    return {
      door: (i) => {
        if (this.doorPassable(i)) return 0.2;
        if (this.badgeWorks(a.badge, i, master)) return 1.5;
        return Infinity;
      },
      portal: (p) => {
        if (this.map.portals[p].kind === "elevator") return a.kind === "robot" ? Infinity : this.elevatorUsable() ? 2 : Infinity;
        return a.kind === "robot" ? Infinity : 0;
      },
      vent: (v) => (a.kind === "criminal" && this.vents[v].open ? 0 : Infinity),
      tile: a.kind !== "robot" ? undefined : (f, i) => (this.map.floors[f].tile[i] === T_OUTDOOR ? Infinity : 0),
    };
  }

  pathTo(a: Actor, f: FloorId, x: number, y: number, costs?: NavCosts): PathStep[] | null {
    const p = this.nav.find(a.f, a.x, a.y, f, x, y, costs ?? this.trueCosts(a));
    a.path = p;
    a.pathI = 0;
    a.goal = p ? { f, x, y } : null;
    a.blocked = null;
    return p;
  }

  stop(a: Actor) {
    a.path = null;
    a.pathI = 0;
    a.goal = null;
    a.blocked = null;
  }

  robotBlocking(f: FloorId, x: number, y: number, self: Actor): Actor | null {
    for (const r of this.actors) {
      if (r.kind !== "robot" || r === self || r.f !== f) continue;
      if (r.status === "active" && r.speed > 0.05) continue;
      if (Math.floor(r.x) === x && Math.floor(r.y) === y) return r;
    }
    return null;
  }

  // ------------------------------------------------------------------ movement
  private moveActor(a: Actor, dt: number) {
    a.noise = a.action ? a.noise : 0;
    if (a.transit) {
      const tr = a.transit;
      if (tr.kind === "elevator" && (this.elevator.halted || !this.map.liftZones.every((z) => this.powered(z)))) {
        a.speed = 0;
        return;
      }
      tr.progress += dt;
      a.speed = 0;
      if (tr.progress >= tr.dur) {
        a.f = tr.to.f;
        a.x = tr.to.x + 0.5;
        a.y = tr.to.y + 0.5;
        a.transit = null;
        a.pathI++;
      }
      return;
    }
    if (!a.path || a.pathI >= a.path.length - 1 || a.action) {
      a.speed = 0;
      return;
    }
    let speed = this.speedOf(a);
    let budget = speed * dt;
    const x0 = a.x;
    const y0 = a.y;
    let guard = 0;
    while (budget > 1e-6 && a.path && a.pathI < a.path.length - 1 && guard++ < 4) {
      const next = a.path[a.pathI + 1];
      if (next.kind === "portal") {
        const portal = this.map.portals[next.ref];
        const isElev = portal.kind === "elevator";
        if (isElev && !this.elevatorUsable()) {
          a.blocked = { kind: "portal", ref: next.ref, since: a.blocked?.since ?? this.t };
          break;
        }
        a.transit = {
          kind: isElev ? "elevator" : "stairs",
          ref: next.ref,
          from: { f: a.f, x: Math.floor(a.x), y: Math.floor(a.y) },
          to: { f: next.f, x: next.x, y: next.y },
          t0: this.t,
          dur: isElev ? ELEVATOR_TIME : STAIRS_TIME,
          progress: 0,
        };
        a.blocked = null;
        break;
      }
      if (next.kind === "vent") {
        if (!this.vents[next.ref].open) {
          a.blocked = { kind: "vent", ref: next.ref, since: a.blocked?.since ?? this.t };
          break;
        }
        const v = this.map.vents[next.ref];
        const len = v.a.f !== v.b.f ? 10 : Math.hypot(v.a.x - v.b.x, v.a.y - v.b.y) + 2;
        a.transit = {
          kind: "vent",
          ref: next.ref,
          from: { f: a.f, x: Math.floor(a.x), y: Math.floor(a.y) },
          to: { f: next.f, x: next.x, y: next.y },
          t0: this.t,
          dur: len / SPEED.crawl,
          progress: 0,
        };
        a.noise = 0.12;
        a.blocked = null;
        break;
      }
      const fl = this.map.floors[a.f];
      const ni = idx(next.x, next.y);
      const doorI = fl.door[ni];
      const curDoor = fl.door[idx(Math.floor(a.x), Math.floor(a.y))];
      if (doorI >= 0 && doorI !== curDoor && !this.doorPassable(doorI)) {
        if (a.kind !== "criminal" && this.badgeWorks(a.badge, doorI, a.kind === "police" || a.kind === "robot")) {
          // staff, police and robots swipe automatically
          const mind = a.mind as { swipeAt?: number };
          if (mind.swipeAt === undefined) mind.swipeAt = this.t + BADGE_TIME;
          if (this.t >= mind.swipeAt) {
            this.doors[doorI].grantUntil = this.t + 3;
            if (a.kind === "employee" && a.badge) this.logBadge(a.badge, doorI, a);
            mind.swipeAt = undefined;
          } else {
            a.blocked = { kind: "door", ref: doorI, since: a.blocked?.since ?? this.t };
            break;
          }
        } else {
          a.blocked = { kind: "door", ref: doorI, since: a.blocked?.since ?? this.t };
          break;
        }
      }
      if (a.kind !== "robot" && this.robotBlocking(a.f, next.x, next.y, a)) {
        a.blocked = { kind: "robot", ref: 0, since: a.blocked?.since ?? this.t };
        break;
      }
      a.blocked = null;
      const tx = next.x + 0.5;
      const ty = next.y + 0.5;
      const dx = tx - a.x;
      const dy = ty - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6) a.facing = Math.atan2(dy, dx);
      if (d <= budget) {
        a.x = tx;
        a.y = ty;
        budget -= d;
        a.pathI++;
      } else {
        a.x += (dx / d) * budget;
        a.y += (dy / d) * budget;
        budget = 0;
      }
      if (doorI >= 0) this.doors[doorI].openUntil = this.t + 1.2;
    }
    const moved = Math.hypot(a.x - x0, a.y - y0);
    a.speed = moved / dt;
    speed = a.speed;
    if (a.kind === "criminal" && speed > 0.05) {
      a.noise = Math.max(a.noise, a.move === "run" ? 0.6 : a.move === "walk" ? 0.25 : 0.05);
    }
    // standing in a doorway keeps it open
    const here = this.map.floors[a.f].door[idx(Math.floor(a.x), Math.floor(a.y))];
    if (here >= 0) this.doors[here].openUntil = this.t + 1.2;
  }

  speedOf(a: Actor): number {
    let s: number;
    if (a.kind === "robot") s = 1.05;
    else if (a.kind === "police") s = a.move === "run" ? 2.95 : 1.6;
    else if (a.kind === "employee") s = a.move === "run" ? 2.4 : 1.2;
    else s = SPEED[a.move];
    if (a.kind === "criminal") {
      if (a.role === "scout") s *= 1.12;
      if (a.loot > 0) s *= 1 - 0.12 * a.loot;
      const L = this.lightAt(a.f, a.x, a.y);
      if (this.t < a.blindUntil) s *= 0.3;
      else if (a.nvOn && this.flickering(a.f, a.x, a.y)) s *= 0.55;
      else if (!a.nvOn && !a.flashlight && L < 0.12) s *= 0.72;
    }
    return s;
  }

  // ------------------------------------------------------------------ main loop
  step(dt = DT) {
    if (this.outcome || this.paused) return;
    this.t += dt;
    this.tick++;
    this.updateSystems(dt);
    this.nightEvents?.update(dt);
    this.updateLights();
    this.crew.update(dt);
    updateEmployees(this, dt);
    updatePolice(this, dt);
    updateRobots(this, dt);
    updateActions(this, dt);
    for (const a of this.actors) if (a.status === "active") this.moveActor(a, dt);
    this.updateCriminalStatus();
    updateDetection(this, dt);
    updateDeploys(this);
    hearNoise(this);
    this.checkOutcome();
    this.replay.sample(this);
  }

  private updateSystems(dt: number) {
    const t = this.t;
    // override recharge
    if (this.res.overrides < this.res.overrideMax && t >= this.res.overrideNextAt) {
      this.res.overrides++;
      this.res.overrideNextAt = t + 75;
      this.emit("info", "system", "Override charge restored.");
    } else if (this.res.overrides >= this.res.overrideMax) this.res.overrideNextAt = t + 75;

    // power restore in progress
    for (const z of POWER_ZONES) {
      const zs = this.zones[z.id];
      if (zs.restoreAt && t >= zs.restoreAt) {
        zs.restoreAt = 0;
        zs.grid = true;
        zs.changedAt = t;
        this.emit("notice", "power", `Power restored: ${this.map.zoneName.power[z.id]}.`);
      }
      if (zs.brownoutUntil && t >= zs.brownoutUntil) {
        zs.brownoutUntil = 0;
        this.emit("notice", "power", `Supply stabilised: ${this.map.zoneName.power[z.id]}.`);
      }
    }
    // generator
    const g = this.gen;
    if (g.state === "starting" && t >= g.readyAt) {
      g.state = "running";
      this.emit("notice", "power", "Generator online. Critical loads on backup power.");
    }
    if (g.state === "running") {
      const needed = POWER_ZONES.some((z) => !this.gridOn(z.id));
      g.fuel -= dt * (needed ? 0.42 : 0.12);
      if (g.fuel <= 0) {
        g.fuel = 0;
        g.state = "off";
        this.emit("alert", "power", "Generator out of fuel.");
      }
    }
    // NVR UPS
    const nvrPower = this.powered(this.map.nvrZone);
    if (!nvrPower && this.network.upsUntil === Infinity) {
      this.network.upsUntil = t + 60;
      this.emit("warn", "power", "CCTV recorder on UPS battery. About 60 s remaining.");
    } else if (nvrPower && this.network.upsUntil !== Infinity) {
      if (t > this.network.upsUntil) this.emit("notice", "camera", "CCTV recorder back online.");
      this.network.upsUntil = Infinity;
    } else if (!nvrPower && t >= this.network.upsUntil && t - dt < this.network.upsUntil) {
      this.emit("critical", "camera", "CCTV recorder lost power. All camera feeds down.");
    }
    if (this.network.anomalyAt && t >= this.network.anomalyAt) {
      this.network.anomalyAt = 0;
      if (this.network.tapped) this.emit("warn", "network", "Network anomaly: unknown device mirroring CCTV traffic.");
    }

    // cameras: reboots and interference
    this.cams.forEach((c, i) => {
      if ((c.status === "rebooting" || c.status === "interference") && c.statusUntil && t >= c.statusUntil) {
        if (c.status === "rebooting") this.emit("info", "camera", `${this.map.cameras[i].id} back online.`, { cam: this.map.cameras[i].id });
        c.status = "ok";
        c.statusUntil = 0;
      }
    });

    // alarms
    for (const z of ALARM_ZONES) {
      const al = this.alarms[z.id];
      if (al.activeUntil && t >= al.activeUntil) al.activeUntil = 0;
    }

    // fire alarm auto reset
    if (this.fire.active && t >= this.fire.until) {
      this.fire.active = false;
      this.emit("notice", "fire", "Fire panel reset. Door locks re-engaged.");
    }

    // comms
    if (this.comms.radio === "starting" && t >= this.comms.radioReadyAt) {
      this.comms.radio = "online";
      this.emit("notice", "comms", "Backup radio online. Dispatch reachable.");
    }

    // police
    const p = this.police;
    if (p.called && !p.arrived) {
      if (!p.sirensAt && t >= p.calledAt + p.eta - 14) {
        p.sirensAt = t;
        this.emit("warn", "police", "Patrol units approaching. Sirens audible.");
      }
      if (t >= p.calledAt + p.eta) {
        p.arrived = true;
        spawnPolice(this);
        this.emit("alert", "police", `Police on site at ${this.map.police.at}.`);
      }
    }

    // shutters finishing
    this.map.doors.forEach((d, i) => {
      const ds = this.doors[i];
      if (d.def.kind === "vault" && ds.closingAt && t >= ds.closingAt) {
        // safety sensor: cannot close on someone standing in the doorway
        const blocked = this.actors.some(
          (a) => a.status === "active" && a.f === d.floor && d.tiles.includes(idx(Math.floor(a.x), Math.floor(a.y))),
        );
        if (blocked) ds.closingAt = t + 1.5;
        else {
          ds.closingAt = 0;
          ds.vaultOpen = false;
          ds.progress = Math.min(ds.progress, 0.4);
          ds.changedAt = t;
          this.emit("alert", "door", "Vault door closed. Time lock engaged.", { door: d.id, at: { f: d.floor, x: d.cx, y: d.cy } });
        }
      }
    });

    // scripted & random faults
    for (const ev of this.cfg.events) {
      if (ev.t > t - dt && ev.t <= t) this.applyFault(ev.kind, ev.target, ev.duration);
    }
    if (this.cfg.reliability > 0 && this.rng.chance((this.cfg.reliability * dt) / 60)) {
      this.applyFault(this.rng.pick(["brownout", "camFault", "camFault", "robotFault"] as const));
    }

    // staff trapped accounting
    for (const a of this.actors) {
      if (a.kind === "employee" && a.status === "active" && (a.mind as { trappedSince: number }).trappedSince >= 0)
        this.stats.staffTrappedSeconds += dt;
    }
    if (!this.nvrUp()) this.stats.recorderDownSeconds += dt;
    for (const id of this.op.viewing) this.stats.feedsViewedSeconds[id] = (this.stats.feedsViewedSeconds[id] ?? 0) + dt;
    this.contacts = this.contacts.filter((c) => t - c.t < 30);
  }

  applyFault(kind: "brownout" | "camFault" | "robotFault" | "phoneFault", target?: string, duration?: number) {
    if (kind === "brownout") {
      const z = (target as PowerZoneId) ?? this.rng.pick(POWER_ZONES).id;
      const zs = this.zones[z];
      if (!zs.grid) return;
      zs.brownoutUntil = this.t + (duration ?? this.rng.range(10, 22));
      this.emit("alert", "power", `Supply dip: ${this.map.zoneName.power[z]} without mains power.`);
    } else if (kind === "camFault") {
      const ci = target ? this.map.cameraById.get(target)!.index : this.rng.int(0, this.cams.length - 1);
      const c = this.cams[ci];
      if (c.status !== "ok") return;
      c.status = "interference";
      c.statusUntil = this.t + (duration ?? this.rng.range(25, 60));
      this.emit("warn", "camera", `${this.map.cameras[ci].id} signal degraded.`, { cam: this.map.cameras[ci].id });
    } else if (kind === "robotFault") {
      const robots = this.actors.filter((a) => a.kind === "robot" && a.status === "active");
      if (!robots.length) return;
      const r = target ? this.actorById.get(target) : this.rng.pick(robots);
      if (!r) return;
      const m = r.mind as { battery: number };
      m.battery = Math.max(5, m.battery - 40);
      this.emit("warn", "robot", `${r.name}: battery cell fault.`);
    } else if (kind === "phoneFault") {
      this.comms.phone = false;
      this.emit("warn", "comms", "Phone line fault: no dial tone.");
    }
  }

  private updateCriminalStatus() {
    for (const a of this.actors) {
      if (a.kind !== "criminal" || a.status !== "active" || a.transit) continue;
      if (a.enteredAt < 0 && !isOutdoor(this.map, a.f, a.x, a.y)) a.enteredAt = this.t;
      if (!isOutdoor(this.map, a.f, a.x, a.y)) continue;
      const hasGoods = a.loot > 0 || a.drive;
      const leaving = a.controller === "ai" ? this.crew.isLeaving(a) : (a.mind as { leave?: boolean }).leave === true;
      if ((hasGoods && a.enteredAt >= 0) || (leaving && a.enteredAt >= 0)) {
        a.status = "escaped";
        this.stop(a);
        this.stats.escaped++;
        if (a.loot > 0) this.stats.lootExtracted += a.loot;
        if (a.drive) this.stats.lootExtracted += this.cfg.objective.lootTarget;
        this.radio(a.name, hasGoods ? `I'm out with ${a.drive ? "the drive" : `${a.loot} bag${a.loot > 1 ? "s" : ""}`}.` : "I'm clear of the building.");
        if (a.tagged || a.seen) this.emit("warn", "intel", `${a.tagged ? a.name : "A tracked contact"} left the building.`, { at: { f: a.f, x: a.x, y: a.y } });
      }
    }
  }

  apprehend(a: Actor, by: string) {
    if (a.status !== "active" && a.status !== "staging") return;
    a.status = "apprehended";
    a.action = null;
    a.transit = null;
    this.stop(a);
    this.stats.apprehended++;
    if (a.role === "infiltrator") this.stats.infiltratorCaught = true;
    if (a.loot > 0 || a.drive) this.stats.caughtWithLoot++;
    this.emit("alert", "police", `${by}: suspect detained in ${placeName(this.map, a.f, a.x, a.y)}.`, {
      at: { f: a.f, x: a.x, y: a.y },
      actor: a.id,
    });
    this.radio("Crew", `${a.name} is down. Police have them.`, "system");
    this.crew.onMemberLost(a);
  }

  criminals(): Actor[] {
    return this.actors.filter((a) => a.kind === "criminal");
  }

  private checkOutcome() {
    if (this.outcome) return;
    const crew = this.criminals();
    const target = this.cfg.objective.lootTarget;
    if (this.stats.lootExtracted >= target) {
      this.finish({
        winner: "crew",
        reason: "extracted",
        summary:
          this.cfg.objective.kind === "datacore"
            ? "The crew walked out with the customer database."
            : `The crew escaped with ${this.stats.lootExtracted} bag${this.stats.lootExtracted > 1 ? "s" : ""} from the vault.`,
      });
      return;
    }
    const remaining = crew.filter((a) => a.status === "active" || a.status === "staging");
    if (remaining.length === 0) {
      const caught = crew.filter((a) => a.status === "apprehended").length;
      if (caught >= Math.ceil(crew.length / 2))
        this.finish({ winner: "security", reason: "intercepted", summary: `${caught} of ${crew.length} intruders detained. ${this.cfg.objective.kind === "datacore" ? "The data core is intact." : "The vault is intact."}` });
      else
        this.finish({
          winner: "security",
          reason: "abandoned",
          summary: `The crew abandoned the job${this.stats.lootExtracted ? " with too little to matter" : " empty-handed"}.`,
        });
      return;
    }
    if (this.t >= this.cfg.duration) {
      const contained = remaining.filter((a) => this.crew.isContained(a)).length;
      this.finish({
        winner: "security",
        reason: contained > 0 ? "contained" : "held",
        summary:
          contained > 0
            ? `Relief shift arrived with ${contained} intruder${contained > 1 ? "s" : ""} sealed inside.`
            : "You held the building until the relief shift arrived.",
      });
    }
  }

  finish(o: Outcome) {
    this.outcome = o;
    this.endedAt = this.t;
    this.crew.onMatchEnd();
    this.emit(o.winner === "security" ? "notice" : "critical", "system", o.summary);
  }

  // ------------------------------------------------------------------ helpers for other modules
  /** A camera by id: the building's own, or a decoy housing the operator fitted. */
  camById(id: string): MapCamera | undefined {
    return this.map.cameraById.get(id) ?? this.decoyCams.find((c) => c.id === id);
  }

  roomOf(a: { f: FloorId; x: number; y: number }): MapRoom | null {
    return roomAt(this.map, a.f, a.x, a.y);
  }

  place(p: { f: FloorId; x: number; y: number }): string {
    return placeName(this.map, p.f, p.x, p.y);
  }

  los(f: FloorId, x0: number, y0: number, x1: number, y1: number): boolean {
    return losClear(this.map, f, x0, y0, x1, y1, this.doorOpaque);
  }

  alarmZoneOf(p: { f: FloorId; x: number; y: number }): AlarmZoneId | null {
    const r = this.roomOf(p);
    return r ? r.def.alarm : null;
  }

  detectMul(): number {
    return DIFFICULTY_TABLE[this.cfg.difficulty].detect;
  }

  timeLeft(): number {
    return Math.max(0, this.cfg.duration - this.t);
  }

  clock(): string {
    const s = Math.floor(2 * 3600 + 17 * 60 + this.t);
    const h = Math.floor(s / 3600) % 24;
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  /** Is the actor standing within reach of a tile set? */
  near(a: Actor, f: FloorId, x: number, y: number, r = 1.6): boolean {
    return a.f === f && dist(a.x, a.y, x, y) <= r;
  }

  clampPos(x: number): number {
    return clamp(x, 0, GRID_W - 1);
  }
}
