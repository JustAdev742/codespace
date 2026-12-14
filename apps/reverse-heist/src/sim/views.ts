// Role-filtered snapshots. The operator only receives what the security system
// can know; a crew player only receives what their crew can perceive. The
// single-player client renders from the same views, so feeds and maps can never
// show more than the role is entitled to.

import { POWER_ZONES, ALARM_ZONES } from "./map/defs";
import { feedLive, feedSees } from "./detection";
import { availableActions } from "./actions";
import { deployViews, type DeployView } from "./prep";
import type { Sim } from "./sim";
import type { Appearance, CrewMsg, FrozenActor, SimEvent } from "./state";
import type { RobotMind } from "./npc";
import type { ActType } from "./state";
import type { CameraMode, CrewRole, DoorMode, FloorId, MoveMode, Outcome, SystemId, AlarmZoneId, PowerZoneId } from "./types";
import { evaluateObjectives, type ObjectiveStatus } from "./scoring";

export interface DoorView {
  mode: DoorMode;
  locked: boolean;
  forced: boolean;
  /** physically open (someone in the doorway, forced, a shutter up); glass can be shut and still see-through */
  open: boolean;
  down: boolean;
  moving: boolean;
  vaultOpen: boolean;
  closing: boolean;
  powered: boolean;
  released: boolean;
}

export interface CamView {
  id: string;
  status: "ok" | "interference" | "obscured" | "rebooting" | "offline";
  yaw: number;
  mode: CameraMode;
  motionAt: number;
  frozen: FrozenActor[] | null;
  frozenLights: number[] | null;
  frozenAt: number;
}

export interface SeenActor {
  id: string;
  kind: "person" | "robot" | "police";
  look: Appearance;
  f: FloorId;
  x: number;
  y: number;
  facing: number;
  moving: boolean;
  running: boolean;
  flashlight: boolean;
  tagged: boolean;
  label: string;
  feeds: string[];
  busy: ActType | null;
  loot: number;
  detect: number;
  /** keeping low (sneaking or hiding), which a camera can see */
  crouch: boolean;
}

export interface OpView {
  role: "operator";
  t: number;
  clock: string;
  timeLeft: number;
  duration: number;
  outcome: Outcome | null;
  title: string;
  systems: SystemId[];
  loadout: { nightvision: boolean; thermal: boolean; jammer: boolean; analytics: boolean };
  doors: DoorView[];
  lights: number[];
  lightOn: boolean[];
  flicker: boolean[];
  emergencyLights: boolean;
  cams: CamView[];
  zones: { id: PowerZoneId; name: string; grid: boolean; powered: boolean; brownout: boolean; restoring: boolean }[];
  gen: { state: "off" | "starting" | "running"; fuel: number };
  nvr: { up: boolean; upsLeft: number | null; rebooting: boolean };
  alarms: { id: AlarmZoneId; name: string; active: boolean; readyIn: number }[];
  sensors: { id: string; room: string; armed: boolean }[];
  vents: { id: string; name: string; open: boolean }[];
  elevator: { locked: boolean; halted: boolean; usable: boolean };
  comms: { phone: boolean; radio: "standby" | "starting" | "online"; radioIn: number; jamming: number; jamReadyIn: number };
  fire: { active: boolean; left: number; canOverride: boolean };
  police: { called: boolean; verified: boolean; eta: number; arrivesIn: number; arrived: boolean; target: { f: FloorId; x: number; y: number } | null };
  res: {
    overrides: number;
    overrideMax: number;
    overrideIn: number;
    lockCap: number;
    lockUsed: number;
    bandwidth: number;
    bandwidthUse: number;
    maintenance: number;
  };
  /** lastAt is sim time (compare with t): absolute times keep unchanged entries out of network deltas */
  badges: { id: string; owner: string; title: string; revoked: boolean; lastDoor: string | null; lastAt: number }[];
  actors: SeenActor[];
  robots: { id: string; name: string; f: FloorId; x: number; y: number; facing: number; battery: number; order: string; status: string; moving: boolean }[];
  tracks: { id: string; label: string; f: FloorId; x: number; y: number; at: number; live: boolean }[];
  contacts: { id: number; f: FloorId; x: number; y: number; at: number; source: string }[];
  events: SimEvent[];
  op: { viewing: string[]; focus: string | null; modes: Record<string, CameraMode> };
  objectives: ObjectiveStatus[];
  crewSize: number;
  detainedCount: number;
  /** the pre-shift equipment the operator fitted (mats, sensors, decoys, reinforced doors) */
  deploys: DeployView[];
  /** what is different about tonight right now: a storm, a dead phone line, someone working late */
  conditions: { id: string; label: string; until: number | null }[];
  /**
   * The crew's radio as the desk's scanner has it, oldest first: what a tagged intruder says comes
   * through in clear, anyone else's is noise of the same shape. `t` is sim time.
   */
  radio: RadioLine[];
  /**
   * How far the crew believes someone is working against it (0 to 1), and what it has done about
   * it: carried on, gone to ground, or dropped the plan and gone straight in. Null when nobody in
   * the crew is played by the AI.
   */
  crew: { alert: number; stance: "normal" | "ground" | "burn" } | null;
}

export interface RadioLine {
  id: number;
  t: number;
  /** the speaker as the desk knows them, or "Unknown" */
  from: string;
  text: string;
  clear: boolean;
}

/** seconds a line stays on the scanner, and how long the desk takes to pick one up */
const RADIO_WINDOW = 18;
const RADIO_LAG = 0.8;
const RADIO_LINES = 4;

/** a line the scanner cannot read: the same shape, nothing of the words */
const noise = (s: string) => s.slice(0, 60).replace(/\S/g, "\u2592");

function scanner(sim: Sim): RadioLine[] {
  const out: RadioLine[] = [];
  const crew = sim.criminals();
  for (let i = sim.crewMsgs.length - 1; i >= 0 && out.length < RADIO_LINES; i--) {
    const m = sim.crewMsgs[i];
    if (sim.t - m.t > RADIO_WINDOW) break;
    // what the crew says over the air, not what a player types or pins, and not until it has been picked up
    if (m.kind !== "radio" || m.t > sim.t - RADIO_LAG) continue;
    const a = crew.find((c) => c.name === m.from);
    if (!a) continue;
    out.unshift(a.tagged ? { id: m.id, t: m.t, from: crewLabel(sim, a.id), text: m.text, clear: true } : { id: m.id, t: m.t, from: "Unknown", text: noise(m.text), clear: false });
  }
  return out;
}

export function crewLabel(sim: Sim, id: string): string {
  const crew = sim.criminals();
  const i = crew.findIndex((c) => c.id === id);
  return `Intruder ${i + 1}`;
}

export function operatorView(sim: Sim, eventsAfter = 0): OpView {
  const t = sim.t;
  const map = sim.map;
  const viewing = sim.op.viewing.filter((id) => feedLive(sim, id));

  // who is on the operator's screens
  const onFeeds = new Map<string, string[]>();
  for (const id of viewing) {
    const cam = map.cameraById.get(id);
    if (cam && sim.cams[cam.index].looped) continue;
    for (const aid of feedSees(sim, id)) {
      const arr = onFeeds.get(aid) ?? [];
      arr.push(id);
      onFeeds.set(aid, arr);
    }
  }
  const actors: SeenActor[] = [];
  for (const a of sim.actors) {
    if (a.status !== "active" && !(a.kind === "criminal" && a.status === "apprehended")) continue;
    const feeds = onFeeds.get(a.id) ?? [];
    const always = a.kind === "police" || a.kind === "robot";
    const trackedLive = a.kind === "criminal" && a.tagged && t - a.seenAt < 0.25;
    const detained = a.kind === "criminal" && a.status === "apprehended";
    if (!feeds.length && !always && !trackedLive && !detained) continue;
    actors.push({
      id: a.id,
      kind: a.kind === "robot" ? "robot" : a.kind === "police" ? "police" : "person",
      look: a.look === "crew" || a.revealed || !a.tagged ? a.look : a.look,
      f: a.f,
      x: round(a.x),
      y: round(a.y),
      facing: round(a.facing),
      moving: a.speed > 0.05,
      running: a.speed > 2,
      flashlight: a.flashlight,
      tagged: a.kind === "criminal" && a.tagged,
      label: a.kind === "criminal" && a.tagged ? crewLabel(sim, a.id) + (detained ? " (detained)" : "") : a.kind === "police" ? a.name : a.kind === "robot" ? a.id : "",
      feeds,
      busy: feeds.length && a.action ? a.action.type : null,
      loot: feeds.length ? a.loot : 0,
      detect: a.kind === "criminal" && feeds.length ? round(a.detect) : 0,
      crouch: a.kind === "criminal" && (a.move === "sneak" || a.move === "crawl" || a.action?.type === "hide"),
    });
  }

  const tracks = sim
    .criminals()
    .filter((a) => a.tagged && a.seen && a.status === "active")
    .map((a) => ({
      id: a.id,
      label: crewLabel(sim, a.id),
      f: a.seen!.f,
      x: round(a.seen!.x),
      y: round(a.seen!.y),
      at: round(a.seenAt),
      live: t - a.seenAt < 0.25,
    }));

  const lockUsed = sim.lockdownCount();
  const nvrUp = sim.nvrUp();
  return {
    role: "operator",
    t: round(t),
    clock: sim.clock(),
    timeLeft: round(sim.timeLeft()),
    duration: sim.cfg.duration,
    outcome: sim.outcome,
    title: sim.cfg.title,
    systems: sim.cfg.systems,
    loadout: {
      nightvision: sim.cfg.operator.nightvision,
      thermal: sim.cfg.operator.thermal,
      jammer: sim.cfg.operator.jammer,
      analytics: sim.cfg.operator.analytics,
    },
    doors: map.doors.map((d, i) => {
      const ds = sim.doors[i];
      return {
        mode: ds.mode,
        locked: sim.doorLocked(i),
        forced: ds.forced,
        // physically open: glass is always see-through but only open while someone passes
        open: d.def.glass ? t < ds.openUntil : !sim.doorOpaque(i),
        down: ds.down,
        moving: t < ds.movingUntil,
        vaultOpen: ds.vaultOpen,
        closing: ds.closingAt > 0,
        powered: d.def.kind === "garage" || sim.powered(d.def.zone),
        released: t < ds.hackedUntil || (sim.fire.active && d.def.kind !== "garage" && d.def.kind !== "vault" && d.def.kind !== "shutter"),
      };
    }),
    lights: Array.from(sim.lightLevel, round),
    lightOn: sim.lights.map((l) => l.on),
    flicker: sim.lights.map((l) => t < l.flickerUntil),
    emergencyLights: sim.emergencyLights,
    cams: map.cameras.map((c, i) => {
      const cs = sim.cams[i];
      const live = feedLive(sim, c.id);
      return {
        id: c.id,
        status: !live && cs.status !== "obscured" && cs.status !== "rebooting" ? "offline" : cs.status,
        yaw: round(cs.yaw),
        mode: sim.op.modes[c.id] ?? "normal",
        motionAt: round(cs.lastMotionAt),
        frozen: cs.looped && viewing.includes(c.id) ? cs.frozen : null,
        frozenLights: cs.looped && viewing.includes(c.id) ? cs.frozenLights : null,
        frozenAt: cs.looped ? round(cs.loopedAt) : 0,
      };
    }),
    zones: POWER_ZONES.map((z) => {
      const zs = sim.zones[z.id];
      return {
        id: z.id,
        name: map.zoneName.power[z.id],
        grid: sim.gridOn(z.id),
        powered: sim.powered(z.id),
        brownout: t < zs.brownoutUntil,
        restoring: zs.restoreAt > 0,
      };
    }),
    gen: { state: sim.gen.state, fuel: round(sim.gen.fuel) },
    nvr: {
      up: nvrUp,
      upsLeft: sim.network.upsUntil === Infinity ? null : Math.max(0, round(sim.network.upsUntil - t)),
      rebooting: t < sim.network.nvrDownUntil,
    },
    alarms: ALARM_ZONES.map((z) => ({
      id: z.id,
      name: map.zoneName.alarm[z.id],
      active: sim.alarms[z.id].activeUntil > t,
      readyIn: Math.max(0, round(sim.alarms[z.id].readyAt - t)),
    })),
    sensors: map.sensors.map((s, i) => ({ id: s.id, room: map.roomById.get(s.room)!.name, armed: sim.sensors[i].armed })),
    vents: map.vents.map((v, i) => ({ id: v.id, name: v.name, open: sim.vents[i].open })),
    elevator: { locked: sim.elevator.locked, halted: sim.elevator.halted, usable: sim.elevatorUsable() },
    comms: {
      phone: sim.comms.phone,
      radio: sim.comms.radio,
      radioIn: Math.max(0, round(sim.comms.radioReadyAt - t)),
      jamming: Math.max(0, round(sim.comms.jamUntil - t)),
      jamReadyIn: Math.max(0, round(sim.comms.jamReadyAt - t)),
    },
    fire: { active: sim.fire.active, left: Math.max(0, round(sim.fire.until - t)), canOverride: sim.fire.active && t - sim.fire.since >= 5 },
    police: {
      called: sim.police.called,
      verified: sim.police.verified,
      eta: sim.police.eta,
      arrivesIn: sim.police.called ? Math.max(0, round(sim.police.calledAt + sim.police.eta - t)) : 0,
      arrived: sim.police.arrived,
      target: sim.police.target,
    },
    res: {
      overrides: sim.res.overrides,
      overrideMax: sim.res.overrideMax,
      overrideIn: Math.max(0, round(sim.res.overrideNextAt - t)),
      lockCap: sim.res.lockCap,
      lockUsed,
      bandwidth: sim.res.bandwidth,
      bandwidthUse: round(sim.bandwidthUse),
      maintenance: sim.res.maintenance,
    },
    badges: [...sim.badges.values()].map((b) => ({
      id: b.id,
      owner: b.owner,
      title: b.title,
      revoked: b.revoked,
      lastDoor: b.lastDoor ? map.doorById.get(b.lastDoor)!.def.name : null,
      lastAt: round(b.lastAt),
    })),
    actors,
    robots: sim.actors
      .filter((a) => a.kind === "robot")
      .map((r) => {
        const m = r.mind as unknown as RobotMind;
        return {
          id: r.id,
          name: r.name,
          f: r.f,
          x: round(r.x),
          y: round(r.y),
          facing: round(r.facing),
          battery: Math.round(m.battery),
          order: m.order,
          status: r.status,
          moving: r.speed > 0.05,
        };
      }),
    tracks,
    contacts: sim.contacts.map((c) => ({ id: c.id, f: c.at.f, x: round(c.at.x), y: round(c.at.y), at: round(c.t), source: c.source })),
    events: sim.events.filter((e) => e.id > eventsAfter),
    op: { viewing: sim.op.viewing, focus: sim.op.focus, modes: sim.op.modes },
    objectives: evaluateObjectives(sim, false),
    crewSize: sim.criminals().length,
    detainedCount: sim.stats.apprehended,
    deploys: deployViews(sim),
    conditions: sim.nightEvents ? sim.nightEvents.conditions() : [],
    radio: scanner(sim),
    crew: sim.criminals().some((c) => c.controller === "ai") ? { alert: Math.round(Math.min(1, Math.max(0, sim.crew.readLevel)) * 20) / 20, stance: sim.crew.stance } : null,
  };
}

// ---------------------------------------------------------------------- crew
export interface CrewMemberView {
  id: string;
  role: CrewRole;
  name: string;
  f: FloorId;
  x: number;
  y: number;
  facing: number;
  status: string;
  loot: number;
  drive: boolean;
  keycard: boolean;
  capacity: number;
  action: { type: ActType; progress: number; label: string } | null;
  task: string;
  controller: "ai" | "human";
  nvOn: boolean;
  nv: boolean;
  flashlight: boolean;
  look: Appearance;
  moving: boolean;
  move: MoveMode;
  transit: string | null;
  equipment: Record<string, number>;
  badge: string | null;
}

export interface CrewView {
  role: "crew";
  me: string;
  t: number;
  clock: string;
  timeLeft: number;
  duration: number;
  outcome: Outcome | null;
  title: string;
  team: CrewMemberView[];
  /** `at` is when the crew last saw them (sim time) */
  others: { id: string; kind: string; look: Appearance; f: FloorId; x: number; y: number; facing: number; moving: boolean; flashlight: boolean; at: number }[];
  cams: { id: string; f: FloorId; x: number; y: number; yaw: number; fov: number; range: number; status: string; watched: boolean | null }[];
  doors: { locked: boolean; mode: DoorMode; down: boolean; open: boolean; vaultOpen: boolean; known: boolean }[];
  lights: number[];
  alarms: AlarmZoneId[];
  fire: boolean;
  sirens: boolean;
  policeOnSite: boolean;
  policeEta: number | null;
  jammed: boolean;
  heat: number;
  phase: string;
  plan: ReturnType<Sim["crew"]["summary"]>;
  exposure: { cams: string[]; light: number; noise: number; exposed: boolean };
  actions: { type: ActType; ref: string; arg?: string; label: string; dur: number }[];
  objective: { kind: "vault" | "datacore"; lootTarget: number; extracted: number; carried: number; vaultOpen: boolean; lootLeft: number };
  vents: boolean[];
  msgs: CrewMsg[];
  /** standing outside the building, so leaving the area is possible */
  canLeave: boolean;
  /** my current route; sent whole and only when it changes, with my progress along it in routeAt */
  route: { f: FloorId; x: number; y: number }[];
  routeAt: number;
}

export function crewView(sim: Sim, me: string, msgsAfter = 0): CrewView {
  const t = sim.t;
  const team = sim.crew;
  const k = team.k;
  const meA = sim.actorById.get(me)!;
  const jammed = t < sim.comms.jamUntil;
  const members = sim.criminals();
  const vaultI = sim.map.doorById.get("v_vault")!.index;
  const covering = meA.status === "active" ? k.camsCovering(meA.f, meA.x, meA.y) : [];
  return {
    role: "crew",
    me,
    t: round(t),
    clock: sim.clock(),
    timeLeft: round(sim.timeLeft()),
    duration: sim.cfg.duration,
    outcome: sim.outcome,
    title: sim.cfg.title,
    team: members
      .filter((m) => m === meA || !jammed || dist2(m, meA) < 64)
      .map((m) => ({
        id: m.id,
        role: m.role!,
        name: m.name,
        f: m.f,
        x: round(m.x),
        y: round(m.y),
        facing: round(m.facing),
        status: m.status,
        loot: m.loot,
        drive: m.drive,
        keycard: m.keycard,
        capacity: m.capacity,
        action: m.action ? { type: m.action.type, progress: round(Math.min(1, (t - m.action.t0) / m.action.dur)), label: m.action.type } : null,
        task: m.controller === "ai" ? team.taskLabel(m) : "",
        controller: m.controller,
        nvOn: m.nvOn,
        nv: m.nv,
        flashlight: m.flashlight,
        look: m.look,
        moving: m.speed > 0.05,
        move: m.move,
        transit: m.transit ? m.transit.kind : null,
        equipment: Object.fromEntries(Object.entries(m.equipment).map(([key, v]) => [key, v ?? 0])),
        badge: m.badge,
      })),
    others: [
      ...[...k.robots].map(([id, s]) => ({ id, kind: "robot", look: "robot" as Appearance, f: s.f, x: round(s.x), y: round(s.y), facing: 0, moving: !s.stationary, flashlight: false, at: round(s.t) })),
      ...[...k.police].map(([id, s]) => ({ id, kind: "police", look: "police" as Appearance, f: s.f, x: round(s.x), y: round(s.y), facing: 0, moving: !s.stationary, flashlight: true, at: round(s.t) })),
      ...[...k.staff].map(([id, s]) => {
        const a = sim.actorById.get(id)!;
        return { id, kind: "staff", look: a.look, f: s.f, x: round(s.x), y: round(s.y), facing: 0, moving: !s.stationary, flashlight: false, at: round(s.t) };
      }),
    ].filter((o) => t - o.at < 20),
    cams: [...k.knownCams].map(([id, b]) => {
      const c = sim.camById(id)!;
      return {
        id,
        f: c.floor,
        x: c.x,
        y: c.y,
        yaw: round(b.yaw),
        fov: c.def.fov,
        range: c.def.range,
        status: b.status,
        watched: sim.network.tapped && k.watchedAt >= 0 && t - k.watchedAt < 3 ? k.watchedNow.has(id) : null,
      };
    }),
    doors: sim.map.doors.map((d) => {
      const b = k.doors.get(d.index)!;
      return {
        locked: b.locked,
        mode: b.mode,
        down: b.down,
        open: !sim.doorOpaque(d.index) && b.seenAt > t - 1,
        vaultOpen: d.index === vaultI ? sim.doors[vaultI].vaultOpen && b.seenAt > 0 : false,
        known: b.seenAt >= 0,
      };
    }),
    lights: Array.from(k.lightBelief, round),
    alarms: (Object.entries(k.alarmUntil) as [AlarmZoneId, number][]).filter(([, u]) => u > t).map(([z]) => z),
    fire: sim.fire.active,
    sirens: k.sirens,
    policeOnSite: k.policeOnSite,
    policeEta: members.some((m) => (m.equipment.scanner ?? 0) > 0 && m.status === "active") && sim.police.called ? Math.max(0, round(sim.police.calledAt + sim.police.eta - t)) : null,
    jammed,
    heat: Math.round(team.heat),
    phase: team.phase,
    plan: team.summary(),
    exposure: { cams: covering, light: round(sim.lightAt(meA.f, meA.x, meA.y)), noise: round(meA.noise), exposed: covering.length > 0 },
    actions: availableActions(sim, meA),
    objective: {
      kind: sim.cfg.objective.kind,
      lootTarget: sim.cfg.objective.lootTarget,
      extracted: sim.stats.lootExtracted,
      carried: members.filter((m) => m.status === "active").reduce((s, m) => s + m.loot, 0),
      vaultOpen: sim.doors[vaultI].vaultOpen,
      lootLeft: Object.values(sim.loot).reduce((s, v) => s + v, 0),
    },
    vents: sim.map.vents.map((_, i) => !k.ventClosed.has(i)),
    msgs: sim.crewMsgs.filter((m) => m.id > msgsAfter && (!jammed || m.kind !== "radio" || m.from === meA.name)),
    canLeave: meA.status === "active" && team.outdoors(meA),
    route: meA.path ? meA.path.map((s) => ({ f: s.f, x: s.x, y: s.y })) : [],
    routeAt: meA.path ? meA.pathI : 0,
  };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

function dist2(a: { x: number; y: number; f: number }, b: { x: number; y: number; f: number }): number {
  if (a.f !== b.f) return 1e9;
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}
