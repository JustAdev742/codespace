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

import { GRID_W, POWER_ZONES } from "../map/defs";
import { idx, isOutdoor, T_OUTDOOR, type MapCamera, type MapDoor } from "../map/build";
import { dist, inCone, DEG } from "../geom";
import { hashSeed, Rng } from "../rng";
import type { CrewStyle } from "../config";
import { reinforcementOn } from "../prep";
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

/** A diversion timed to the team's move through a watched stretch of the approach. */
export interface Feint {
  /** where the team waits, out of the cameras' sight */
  stage: TilePos;
  /** the first watched tile on the way to the objective */
  choke: TilePos;
  /** the camera that covers it */
  cam: string | null;
  state: "idle" | "stage" | "fire" | "wait" | "go" | "done";
  /** when the team started moving to its staging tile */
  stagedAt: number | null;
  /** when everyone was in place and the distractor was told to go */
  readyAt: number | null;
  firedAt: number | null;
  goAt: number | null;
}

/** Two routes to the same place, so that one locked door cannot stop everyone. */
export interface Split {
  /** doors on the main route that the second group will not use */
  avoid: number[];
  /** the members who take the second route */
  groupB: string[];
  /** a different way into the building for the second group, when the doors inside leave no other route */
  entry?: string;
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
  feint: Feint | null;
  split: Split | null;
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
  /** keeping out of sight until this time, away from this spot */
  hideUntil: number;
  hideFrom: Pos | null;
  cover: TilePos | null;
  coverAt: number;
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
/** How long the crew expects the police to take once the operator has called: dispatch is quicker than two and a half minutes only for a verified call. */
const POLICE_GUESS = 125;

/** How a crew works tonight. Chosen once, from the mission, the crew and the difficulty. */
export interface StyleDef {
  id: CrewStyle;
  label: string;
  /** how hard route risk (cameras, sensors) weighs in their planning */
  risk: number;
  /** multiplier on how long they sit on a plan before moving anyway */
  patience: number;
  /** multiplier on what forcing a door costs them, and how far round they will go to avoid it */
  breach: number;
  detour: number;
  /** multiplier on the heat they put up with before calling it off */
  nerve: number;
  /** 0..1: how readily they make noise (running, pulling alarms, drilling) */
  loud: number;
  /** keep walking in the open rather than creep */
  rush: boolean;
  /** how many optional preparation steps they bother with per role */
  preps: number;
  /** split into two routes when the crew is big enough */
  split: boolean;
  blurb: string;
}

export const STYLES: Record<CrewStyle, StyleDef> = {
  ghosts: {
    id: "ghosts",
    label: "Ghosts",
    risk: 1.35,
    patience: 1.3,
    breach: 2.4,
    detour: 70,
    nerve: 0.8,
    loud: 0,
    rush: false,
    preps: 3,
    split: true,
    blurb: "patient and quiet: they stay off camera, loop what they cannot avoid and would rather go round a door than break it",
  },
  smash: {
    id: "smash",
    label: "Smash and grab",
    risk: 0.7,
    patience: 0.55,
    breach: 0.6,
    detour: 8,
    nerve: 1.3,
    loud: 1,
    rush: true,
    preps: 1,
    split: false,
    blurb: "fast and loud: straight at the vault, doors forced, a diversion for cover, heat accepted",
  },
  insider: {
    id: "insider",
    label: "Inside job",
    risk: 1,
    patience: 1.2,
    breach: 1.5,
    detour: 40,
    nerve: 1,
    loud: 0.2,
    rush: false,
    preps: 2,
    split: false,
    blurb: "badges and staff disguise: the person on the inside opens doors for the rest and nobody breaks anything",
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    risk: 1,
    patience: 1,
    breach: 1,
    detour: 22,
    nerve: 1,
    loud: 0.5,
    rush: false,
    preps: 3,
    split: true,
    blurb: "a mix of caution and speed",
  },
};

/**
 * Pick how the crew works from what it is and where it is playing: its nerve and aggression, who is in it and
 * what they carry. A campaign night keeps its character (the mission id seeds the choice); other modes vary
 * with the seed. A mission or a test can force one with `cfg.ai.style`.
 */
export function chooseStyle(sim: Sim): CrewStyle {
  const cfg = sim.cfg;
  if (cfg.ai.style) return cfg.ai.style;
  const roles = new Set(cfg.crew.map((c) => c.role));
  const ai = cfg.ai;
  const n = cfg.crew.length;
  const inside = cfg.crew.some((c) => c.startInside);
  const leaderDrill = cfg.crew.some((c) => c.role === "leader" && (c.equipment.drill ?? 0) > 0);
  const hard = cfg.difficulty === "veteran" || cfg.difficulty === "elite";
  const score: Record<CrewStyle, number> = {
    ghosts: (ai.caution - 0.55) * 2 + (roles.has("scout") ? 0.3 : 0) + (roles.has("technician") ? 0.15 : 0) + (hard ? 0.1 : 0),
    smash:
      (ai.aggression - 0.45) * 2.2 +
      (roles.has("distractor") ? 0.25 : 0) +
      (n >= 4 ? 0.3 : 0) +
      (n >= 5 ? 0.2 : 0) +
      (!roles.has("technician") && leaderDrill ? 0.5 : 0) +
      (ai.skill >= 1.2 ? 0.3 : 0),
    insider: (roles.has("infiltrator") ? 0.35 : -2) + (inside ? 2 : 0),
    balanced: 0.3,
  };
  const order: CrewStyle[] = ["ghosts", "smash", "insider", "balanced"];
  const rng = new Rng((cfg.mode === "campaign" ? hashSeed(cfg.id) : cfg.seed ^ 0x51d3a7) >>> 0);
  for (const k of order) score[k] += rng.range(-0.25, 0.25);
  return order[rng.softmax(order.map((k) => score[k]), 0.2)];
}

/** The door of the vault or safe room, whatever it is called on this map. */
export function vaultDoorOf(sim: Sim): MapDoor | null {
  return sim.map.doors.find((d) => d.def.kind === "vault") ?? null;
}

/** The room that holds the cash, from where the loot sits. */
export function lootRoomOf(sim: Sim): number {
  return sim.map.interacts.find((i) => i.kind === "loot")?.room ?? -1;
}

/**
 * Where the job is done: beside the data core, or just outside the vault door on the side away from the cash.
 * Pure map data, so the operator's desk uses it to work out where an intruder is heading.
 */
export function objectiveSpot(sim: Sim): TilePos {
  const map = sim.map;
  const nearest = (id: string, from: { f: FloorId; x: number; y: number }): TilePos => {
    const it = map.interactById.get(id)!;
    let best = it.access[0];
    let bd = Infinity;
    for (const i of it.access) {
      const d = dist(from.x, from.y, (i % GRID_W) + 0.5, Math.floor(i / GRID_W) + 0.5);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return { f: it.floor, x: best % GRID_W, y: Math.floor(best / GRID_W) };
  };
  const dc = map.interactById.get("datacore");
  if (sim.cfg.objective.kind === "datacore" && dc) return nearest("datacore", { f: dc.floor, x: dc.cx, y: dc.cy });
  const d = vaultDoorOf(sim);
  const loot = map.interacts.find((i) => i.kind === "loot");
  if (!d) return loot ? nearest(loot.id, { f: loot.floor, x: loot.cx, y: loot.cy }) : { f: 1, x: 1, y: 1 };
  const [x, y] = d.def.tiles[0];
  const side: [number, number][] = d.horizontal
    ? [
        [x, y - 1],
        [x, y + 1],
      ]
    : [
        [x - 1, y],
        [x + 1, y],
      ];
  const lootRoom = lootRoomOf(sim);
  // the side whose room holds the cash is the inside; work from the other
  let pick = side[0];
  if (d.sides[0] === lootRoom || (d.sides[1] !== lootRoom && d.sides[0] < 0)) pick = side[1];
  if (!sim.nav.walkable(d.floor, pick[0], pick[1])) pick = pick === side[0] ? side[1] : side[0];
  return { f: d.floor, x: pick[0], y: pick[1] };
}

/** other ways to say the lines that come up again and again; $1, $2 are the names in the original */
const REWORDS: { key: string; re: RegExp; alts: string[] }[] = [
  { key: "alarm", re: /^Alarm in our zone, move!$/, alts: ["That's an alarm. Keep moving.", "Alarm again. Go."] },
  { key: "reader", re: /^Working the reader on (.+)\.$/, alts: ["On the reader at $1.", "$1: give me a moment on this reader."] },
  { key: "breach", re: /^Breaching (.+)\. It'll be loud\.$/, alts: ["Forcing $1. Cover your ears.", "Going through $1 the hard way."] },
  { key: "locked", re: /^(.+) is locked\. (.+), I need it open\.$/, alts: ["$1 has locked on us. $2, get me through.", "Another locked one: $1. $2, on you."] },
  { key: "police", re: /^Police! (.+)\.$/, alts: ["More police: $1.", "Police again, $1."] },
];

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
  /** how this crew works tonight */
  style: StyleDef = STYLES.balanced;
  /** the door of the vault or safe room, from the map, whatever its id */
  vaultDoor: MapDoor | null = null;
  /** room index of the cash, so the crew knows which side of the vault door is the inside */
  private lootRoom = -1;
  vaultOpenedAt: number | null = null;
  private allCams: MapCamera[] = [];
  /** how clearly the crew thinks the operator is on to them, 0..1 (rises with every response they see, fades with time) */
  readLevel = 0;
  /** the highest `readLevel` has been tonight: under 0.6 means the crew never worked out anyone was against it */
  readPeak = 0;
  /** how many times each kind of radio line has been said, so a repeat is worded differently */
  private said = new Map<string, number>();
  /** when the crew first saw proof that the operator is awake; from then on it assumes the police are on their way */
  alertAt: number | null = null;
  /** "ground": lying low after being read · "burn": all in, no more preparation */
  stance: "normal" | "ground" | "burn" = "normal";
  private groundUntil = 0;
  private groundTimes = 0;
  private warnedAt = new Map<string, number>();
  /** counted for the tests and the debrief */
  metrics = { sneakSeconds: 0, runSeconds: 0, loudSeconds: 0, warnings: 0, hides: 0, feints: 0, reroutes: 0, entrySwitches: 0, drops: 0, groundings: 0, maxHeat: 0, decoysFound: 0 };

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
    this.vaultDoor = vaultDoorOf(sim);
    this.lootRoom = lootRoomOf(sim);
    this.style = STYLES[chooseStyle(sim)];
    for (const c of sim.decoyCams) this.k.decoyCams.set(c.id, c);
    this.allCams = [...sim.map.cameras, ...sim.decoyCams];
    // pre-heist reconnaissance: the street-facing and entrance cameras are
    // obvious from outside; a fraction of the interior ones were scouted.
    // A decoy housing looks like any other camera to a crew casing the place.
    const always = this.obviousCams();
    const interior = [...sim.map.cameras, ...sim.decoyCams].filter((c) => !always.has(c.id)).map((c) => c.id);
    sim.rng.shuffle(interior);
    const n = Math.round(interior.length * cfg.ai.intel);
    for (const id of [...always, ...interior.slice(0, n)]) {
      const c = this.k.camOf(id)!;
      this.k.knownCams.set(id, { yaw: c.def.yaw * DEG, status: "ok", seenAt: -1, intel: true });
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
        // the second group of a split comes in by another door
        const way = this.plan.split?.entry && this.plan.split.groupB.includes(`crew_${spec.role}`) ? sim.map.entries.find((e) => e.id === this.plan!.split!.entry) ?? entry : entry;
        let sx = way.spawn[0] + off[0];
        let sy = way.spawn[1] + off[1];
        if (!sim.nav.walkable(way.floor, sx, sy)) {
          sx = way.spawn[0];
          sy = way.spawn[1];
        }
        a = sim.spawnCrewMember(spec.role, spec.name, way.floor, sx + 0.5, sy + 0.5, false);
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
        hideUntil: 0,
        hideFrom: null,
        cover: null,
        coverAt: -99,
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
    this.sim.radio(a.name, this.reword(text));
  }

  /**
   * The lines a crew repeats over a night (another alarm, another reader, another locked door)
   * come out differently each time after the first. The wording is chosen by how often the line
   * has been said, never by the dice, so nothing else about the night changes.
   */
  private reword(text: string): string {
    for (const v of REWORDS) {
      const m = v.re.exec(text);
      if (!m) continue;
      const n = this.said.get(v.key) ?? 0;
      this.said.set(v.key, n + 1);
      if (n === 0) return text;
      const alt = v.alts[(n - 1) % (v.alts.length + 1)];
      return alt ? alt.replace(/\$(\d)/g, (_, d: string) => m[Number(d)] ?? "") : text;
    }
    return text;
  }

  /** Cameras anyone can see from the street: outdoor ones, and any that look out through a glass entrance. */
  private obviousCams(): Set<string> {
    const sim = this.sim;
    const out = new Set<string>();
    for (const c of sim.map.cameras) if (c.def.outdoor) out.add(c.id);
    for (const e of sim.map.entries) {
      const d = sim.map.doorById.get(e.door);
      if (!d || !d.def.glass) continue;
      const inside = this.entryInside(e);
      for (const c of sim.map.cameras) {
        if (c.floor !== d.floor || out.has(c.id)) continue;
        if (dist(c.x, c.y, inside.x + 0.5, inside.y + 0.5) > c.def.range) continue;
        if (!inCone(c.x, c.y, c.def.yaw * DEG, c.def.fov * DEG, c.def.range, inside.x + 0.5, inside.y + 0.5)) continue;
        if (sim.los(c.floor, c.x, c.y, inside.x + 0.5, inside.y + 0.5)) out.add(c.id);
      }
    }
    return out;
  }

  /** The vault door's state: open once it has been cracked. */
  vaultOpen(): boolean {
    return this.vaultDoor ? this.sim.doors[this.vaultDoor.index].vaultOpen : false;
  }

  // ======================================================================== risk
  private camWeight(id: string): number {
    const adapt = this.sim.cfg.ai.adaptivity;
    const w = (this.mem.camWatch[id] ?? 0.35) * adapt + 0.35 * (1 - adapt);
    let cost = this.sim.cfg.ai.caution * (3 + 10 * w) * this.style.risk;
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
      const cam = k.camOf(id);
      if (!cam) continue;
      const w = this.camWeight(id);
      const grid = k.risk[cam.floor];
      const lights = sim.map.floors[cam.floor].light;
      for (const i of k.coverage(cam, b.yaw)) {
        const g = lights[i];
        const lit = g >= 0 ? k.lightBelief[g] : 0.3;
        grid[i] += w * (lit > 0.3 ? 1 : 0.55);
      }
    }
    sim.map.sensors.forEach((s, si) => {
      const room = sim.map.roomById.get(s.room)!;
      const armedBelief = s.armed ? 1 : 0.4;
      void si;
      for (const i of room.tiles) k.risk[room.floor][i] += 1.5 * caution * armedBelief * this.style.risk;
    });
    // ceiling sensors the operator fitted, once a member has seen one
    for (const ri of k.sensorRooms) {
      const room = sim.map.rooms[ri];
      for (const i of room.tiles) k.risk[room.floor][i] += 1.5 * caution * this.style.risk;
    }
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
  costsFor(a: Actor | null, opts: { avoidDoor?: number; avoidDoors?: ReadonlySet<number>; urgent?: boolean } = {}): NavCosts {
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
    const style = this.style;
    const dark = !!a && !a.nv;
    return {
      door: (i) => {
        if (i === opts.avoidDoor || opts.avoidDoors?.has(i)) return Infinity;
        const d = sim.map.doors[i];
        const b = k.doors.get(i)!;
        if (d.def.kind === "shutter") return b.down ? (opts.urgent ? 45 : Infinity) : 0.3;
        if (d.def.kind === "vault") return sim.doors[i].vaultOpen ? 0.3 : Infinity;
        const lockMem = (this.mem.doorLock[d.id] ?? 0) * adapt;
        if (!b.locked) return 0.3 + lockMem * 6;
        if (powerPlanned.has(d.def.zone) && d.def.kind !== "garage") return 6 + lockMem * 2;
        // plating on a door they have seen makes forcing or hacking it twice as slow
        const plate = k.reinforced.has(i) ? 2 : 1;
        let c = (opts.urgent ? 18 : 24) * (opts.urgent ? 1 : style.breach) * plate; // breach
        if (hasBadge && b.mode === "secure") c = Math.min(c, 2);
        if (isTech) c = Math.min(c, (b.mode === "lockdown" ? 12 : 8) * plate);
        else if (tech && tech.controller === "ai") c = Math.min(c, 16 * plate);
        if (!hasBadge && infil && infil.controller === "ai" && infil.badge && b.mode === "secure") c = Math.min(c, 12);
        return c + lockMem * 4;
      },
      portal: (p) => {
        if (sim.map.portals[p].kind === "elevator") return k.elevatorOut ? Infinity : 3 + sim.cfg.ai.caution * 6;
        return 1;
      },
      vent: (v) => (k.ventClosed.has(v) ? Infinity : a?.role === "scout" || a?.role === "infiltrator" ? 1 : 4),
      tile: (f, i) => {
        let c = k.risk[f][i] * (opts.urgent ? 0.3 : 1);
        // without goggles a dark room slows them and costs them their torch
        if (dark) {
          const g = sim.map.floors[f].light[i];
          if (g >= 0 && k.lightBelief[g] < 0.2) c += 0.4;
        }
        return c;
      },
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

  /** The way in a member uses: the plan's, or the second group's own. */
  private entryFor(a: Actor): EntryDef {
    const plan = this.plan!;
    if (plan.split?.entry && plan.split.groupB.includes(a.id)) return this.sim.map.entries.find((e) => e.id === plan.split!.entry) ?? plan.entry;
    return plan.entry;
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

  private hasInteract(id: string): boolean {
    return this.sim.map.interactById.has(id);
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

  /** Where the job is done: beside the data core, or at the vault door on the side away from the cash. */
  private objectiveTile(): TilePos {
    return objectiveSpot(this.sim);
  }

  private camTile(id: string): TilePos | null {
    const cam = this.k.camOf(id)!;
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
      if (!this.hasInteract(id)) return 999;
      const tile = this.interactTile(id, objective);
      const a = this.pathCost({ f: objective.f, x: objective.x + 0.5, y: objective.y + 0.5 }, tile, null);
      return isFinite(a) ? a : 999;
    };

    if (has("technician")) {
      // cutting a power zone releases the fail-safe mag-locks in it: pick the zone the route leans on most
      const genFear = mem.generatorUse * adapt;
      let zoneBest: PowerZoneId | null = null;
      let zoneVal = -Infinity;
      let lockedInZone = 0;
      for (const z of ["L0W", "L0E", "B1C", "B1S"] as PowerZoneId[]) {
        const locked = info.doors.filter((d) => {
          const def = sim.map.doors[d].def;
          return def.zone === z && def.kind === "mag" && this.k.doors.get(d)!.locked;
        }).length;
        const cams = [...this.k.knownCams.keys()].filter((id) => this.k.camOf(id)?.zone === z).length;
        const v = locked * 8 + cams * 3 * (1 - genFear);
        if (v > zoneVal) {
          zoneVal = v;
          zoneBest = z;
          lockedInZone = locked;
        }
      }
      const valuePower = zoneVal + mem.lockdownTendency * adapt * 14 - tripFrom("panel") * 0.5 - 6 * mem.responsiveness;
      const zoneName = POWER_ZONES.find((z) => z.id === zoneBest)?.name ?? "the route";
      if (cfg.objective.kind === "vault" && cfg.systems.includes("power") && this.hasInteract("panel") && zoneBest)
        preps.push({
          value: valuePower,
          op: {
            id: "power",
            kind: "cutPower",
            act: { type: "cutPower", ref: "panel", arg: zoneBest },
            dest: this.interactTile("panel", objective),
            role: "technician",
            why: `cut ${zoneName} power: releases ${lockedInZone} mag-lock${lockedInZone === 1 ? "" : "s"} on the route`,
          },
        });
      if (genFear > 0.35 && valuePower > 0 && this.hasInteract("generator"))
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
      const tapTile = this.hasInteract("nvr") ? this.interactTile("nvr", objective) : objective;
      const watchUncertain = Object.values(mem.camWatch).filter((v) => v > 0.25 && v < 0.75).length;
      const valueTap = info.camRisk * 0.3 + watchUncertain * 1.2 + 4 - tripFrom("nvr") * 0.45;
      if (cfg.objective.kind === "vault" && this.hasInteract("nvr") && (cfg.crew.find((c) => c.role === "technician")?.equipment.tap ?? 0) > 0)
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
      if (this.hasInteract("telecom"))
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
        // the cameras that watch the last stretch of the way in, most covering first
        const lastLeg = (best.path ?? []).slice(-45);
        const covers = new Map<string, number>();
        for (const [id, b] of this.k.knownCams) {
          const cam = this.k.camOf(id);
          if (!cam || cam.def.outdoor || b.status !== "ok") continue;
          const cov = new Set(this.k.coverage(cam, b.yaw));
          let n = 0;
          for (const st of lastLeg) if (st.f === cam.floor && cov.has(st.y * GRID_W + st.x)) n++;
          if (cam.floor === objective.f && cov.has(objective.y * GRID_W + objective.x)) n += 4;
          if (n >= 3) covers.set(id, n);
        }
        [...covers.keys()]
          .map((id) => ({ id, w: this.camWeight(id), n: covers.get(id)! }))
          .sort((a, b) => b.w * (1 + Math.min(b.n, 12) / 12) - a.w * (1 + Math.min(a.n, 12) / 12))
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
                why: `loop ${id} ${this.k.camOf(id)!.def.name}: it covers the approach`,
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
        if (sameRole < (p.op.role === "technician" ? this.style.preps : 1)) acc.push(p);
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
          v: 8 + mem.lockdownTendency * adapt * 14 + mem.responsiveness * 6 + (this.style.loud - 0.5) * 8,
          d: {
            kind: "fire",
            dest: this.interactTile(farPull.p.id, { f: farPull.p.floor, x: farPull.p.cx, y: farPull.p.cy }),
            act: { type: "pullFire", ref: farPull.p.id },
            done: false,
            why: "pull a fire alarm far from the vault: fire code releases every mag-lock",
          },
        });
      const watchedCam = [...this.k.knownCams.keys()]
        .map((id) => ({ id, w: this.mem.camWatch[id] ?? 0.35, cam: this.k.camOf(id)! }))
        .filter((c) => !c.cam.def.outdoor && dist(c.cam.x, c.cam.y, objective.x, objective.y) + (c.cam.floor === objective.f ? 0 : 25) > 18)
        .sort((a, b) => b.w - a.w)[0];
      if (watchedCam) {
        const cov = this.k.coverage(watchedCam.cam, watchedCam.cam.def.yaw * DEG);
        const mid = cov[Math.floor(cov.length * 0.6)] ?? cov[0];
        if (mid !== undefined)
          opts.push({
            v: 5 + watchedCam.w * 12 * adapt + (1 - mem.responsiveness) * 3 - (this.style.loud - 0.5) * 3,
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
          v: 5 + mem.responsiveness * 5 + (this.style.loud - 0.5) * 4,
          d: {
            kind: "noise",
            dest: { f: sensorRoom.floor, x: Math.floor(sensorRoom.cx), y: Math.floor(sensorRoom.cy) },
            act: { type: "noise", ref: "noise", arg: `${sensorRoom.floor},${sensorRoom.cx},${sensorRoom.cy}` },
            done: false,
            why: `throw a noisemaker into ${sensorRoom.name}`,
          },
        });
      // a diversion across a locked building is a long, loud walk for whoever has to set it off
      const spawn = { f: chosenRoute.e.floor, x: chosenRoute.e.spawn[0] + 0.5, y: chosenRoute.e.spawn[1] + 0.5 };
      for (const o of opts) {
        const p = this.planPath(spawn, o.d.dest, null);
        o.v -= (p ? pathLength(p) : 200) * 0.08;
      }
      if (opts.length) {
        const i = sim.rng.softmax(
          opts.map((o) => o.v),
          cfg.ai.temperature * 4,
        );
        diversion = opts[i].d;
        reasons.push(`Diversion: ${diversion.why}.`);
      }
    }

    const rally = this.pickRally(objective);
    const route = chosenRoute.path;
    const plan: Plan = {
      entry: chosenRoute.e,
      exit: chosenRoute.exit,
      preps: finalPreps.map((p) => ({ ...p.op, assignee: null, status: "pending" as const })),
      diversion,
      rally,
      objective,
      reasons,
      entryScores,
      feint: null,
      split: null,
    };
    plan.feint = this.planFeint(plan, objective, rally);
    if (plan.feint) reasons.push(`Feint: ${diversion!.why.split(":")[0]}, then move through ${plan.feint.cam ?? "the watched stretch"} while eyes are elsewhere.`);
    plan.split = this.planSplit(route, chosenRoute.e, objective);
    if (plan.split) reasons.push("Split in two: the second group takes another way so a single lockdown cannot stop everyone.");
    reasons.push(`${this.style.label}: ${this.style.blurb}.`);
    return plan;
  }

  /** The least exposed tile a short walk from the objective, in a room the crew can actually reach. */
  private pickRally(objective: TilePos): TilePos {
    const sim = this.sim;
    const map = sim.map;
    const datacore = sim.cfg.objective.kind === "datacore";
    let rally: TilePos = objective;
    let rbest = Infinity;
    for (const room of map.rooms) {
      // the cash room is behind the vault door; a room only the vault door leads to is no place to wait
      if (room.index === this.lootRoom) continue;
      if (room.doors.length && room.doors.every((d) => map.doors[d].def.kind === "vault")) continue;
      if (room.floor !== objective.f || dist(room.cx, room.cy, objective.x, objective.y) > 26) continue;
      for (const i of room.tiles) {
        if (map.floors[room.floor].solid[i]) continue;
        const x = i % GRID_W;
        const y = Math.floor(i / GRID_W);
        const d = dist(x, y, objective.x, objective.y);
        if (datacore && d < 5) continue;
        const v = this.k.risk[room.floor][i] * 2 + d * 0.4;
        if (v < rbest) {
          rbest = v;
          rally = { f: room.floor, x, y };
        }
      }
    }
    return rally;
  }

  /**
   * If the last stretch before the objective is under a camera they know of, and a distraction can be set off
   * far from it, the team waits out of sight for the diversion and only then walks through.
   */
  private planFeint(plan: Plan, objective: TilePos, rally: TilePos): Feint | null {
    const div = plan.diversion;
    if (!div || this.sim.cfg.objective.kind !== "vault") return null;
    const path = this.planPath({ f: rally.f, x: rally.x + 0.5, y: rally.y + 0.5 }, objective, null);
    if (!path || path.length < 4) return null;
    const k = this.k;
    let first = -1;
    for (let j = 1; j < path.length; j++) {
      const st = path[j];
      if (st.f !== objective.f) continue;
      if (k.risk[st.f][st.y * GRID_W + st.x] >= 1.8) {
        first = j;
        break;
      }
    }
    if (first < 0) return null;
    const choke = path[first];
    // the distractor has to be able to get there without breaking through half the building
    const spawn = { f: plan.entry.floor, x: plan.entry.spawn[0] + 0.5, y: plan.entry.spawn[1] + 0.5 };
    const tripPath = this.planPath(spawn, div.dest, null);
    if (!tripPath || pathLength(tripPath) > 130) return null;
    // the diversion has to be a long way from the choke point, or it is no feint
    const far = dist(div.dest.x, div.dest.y, choke.x, choke.y) + (div.dest.f === choke.f ? 0 : 30);
    if (far < 18) return null;
    // stage a few tiles back along the approach, off the cameras
    let stage: TilePos = { f: rally.f, x: rally.x, y: rally.y };
    for (let j = first - 3; j >= Math.max(0, first - 11); j--) {
      const st = path[j];
      if (st.f !== objective.f) break;
      if (k.risk[st.f][st.y * GRID_W + st.x] < 0.9) {
        stage = { f: st.f, x: st.x, y: st.y };
        break;
      }
    }
    // an approach already in the open at the rally is no feint either
    if (k.risk[stage.f][stage.y * GRID_W + stage.x] >= 1.8) return null;
    const cams = k.camsCovering(choke.f, choke.x, choke.y);
    return { stage, choke: { f: choke.f, x: choke.x, y: choke.y }, cam: cams[0] ?? null, state: "idle", stagedAt: null, readyAt: null, firedAt: null, goAt: null };
  }

  /**
   * A second route to the same place for part of the crew, so that one locked door cannot stop everyone: it avoids the
   * doors the first route leans on, or, when the inside of the building leaves no other way, starts from another entrance.
   */
  private planSplit(route: PathStep[] | null, entry: EntryDef, objective: TilePos): Split | null {
    const sim = this.sim;
    const crew = sim.cfg.crew.filter((c) => c.role !== "distractor");
    if (!this.style.split || crew.length < 3 || !route) return null;
    const map = sim.map;
    const roles = sim.cfg.crew.map((c) => c.role);
    const second = (["scout", "infiltrator"] as CrewRole[]).find((r) => roles.includes(r)) ?? (roles.includes("technician") && roles.includes("leader") ? ("leader" as CrewRole) : null);
    if (!second) return null;
    const groupB = [`crew_${second}`];
    const lockable = (d: number) => map.doors[d].def.kind === "mag" && this.k.doors.get(d)!.mode !== "open";
    const primary = route.filter((s) => s.kind === "door" && lockable(s.ref)).map((s) => s.ref);
    const start = { f: entry.floor, x: entry.spawn[0] + 0.5, y: entry.spawn[1] + 0.5 };
    const base = this.pathCost(start, objective, null);
    // avoid as many of the main route's doors as an alternative allows, the ones nearest the objective first
    for (let n = Math.min(primary.length, 3); n >= 1; n--) {
      const avoid = new Set(primary.slice(-n));
      const alt = sim.nav.find(start.f, start.x, start.y, objective.f, objective.x, objective.y, this.costsFor(null, { avoidDoors: avoid }));
      if (!alt) continue;
      if (sim.nav.lastCost(objective.f, objective.x, objective.y) - base > 60) continue;
      return { avoid: [...avoid], groupB };
    }
    // another way in altogether: the best other entrance, if it is not much worse, and only for someone who can open its door
    const opener = sim.cfg.crew.find((c) => `crew_${c.role}` === groupB[0]);
    if (!opener || opener.role !== "infiltrator" || (opener.equipment.badge ?? 0) <= 0) return null;
    let best: { e: EntryDef; c: number } | null = null;
    for (const e of map.entries) {
      if (e.id === entry.id || !sim.cfg.entries.includes(e.id)) continue;
      const c = this.pathCost({ f: e.floor, x: e.spawn[0] + 0.5, y: e.spawn[1] + 0.5 }, objective, null);
      if (isFinite(c) && c - base <= 45 && (!best || c < best.c)) best = { e, c };
    }
    return best ? { avoid: primary.slice(-2), groupB, entry: best.e.id } : null;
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
    this.readLevel = Math.max(0, this.readLevel - 0.012 * dt);
    if (this.stance === "ground" && t >= this.groundUntil) {
      this.stance = "normal";
      this.log.push(`${sim.clock()} coming out of cover`);
    }
    for (const m of this.active()) {
      if (m.noise >= 0.55) {
        this.metrics.loudSeconds += dt;
        sim.stats.loudSeconds += dt;
      }
      if (m.speed > 0.05) {
        if (m.move === "sneak") this.metrics.sneakSeconds += dt;
        else if (m.move === "run") this.metrics.runSeconds += dt;
      }
    }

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
    if (p === "objective" && !this.beginFeint()) this.signals.add("divert");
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
    const vaultOpen = this.vaultOpen();
    if (vaultOpen && this.vaultOpenedAt === null) this.vaultOpenedAt = t;
    const lootLeft = Object.values(sim.loot).reduce((s, v) => s + v, 0);
    // bigger crews hold their nerve longer; losing the leader shakes them
    const abortHeat =
      sim.cfg.ai.abortHeat * (1 + 0.08 * Math.max(0, crew.length - 3)) * (this.leaderDown ? 0.85 : 1) * this.style.nerve * (this.stance === "burn" ? 1.25 : 1);
    const crackAct = live.find((m) => m.action?.type === "crackVault")?.action;
    const crackingWell = !!crackAct && (t - crackAct.t0) / crackAct.dur > 0.25;

    if (this.phase === "prep") {
      // once the operator is known to be awake, the police clock is running: drop the preparation that does not fit
      if (this.timePressure(vaultOpen, carried, target) < 12) {
        for (const p of plan.preps)
          if (p.status === "pending") {
            p.status = "failed";
            this.log.push(`${sim.clock()} no time for: ${p.why.split(":")[0]}`);
          }
      }
      const pending = plan.preps.filter((p) => p.status === "pending" || p.status === "active");
      if (pending.length === 0 || t - this.phaseAt > 65 * this.style.patience || (this.stance === "burn" && t - this.phaseAt > 8)) this.setPhase("objective");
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

    this.runFeint();
    this.lookoutWatch();
    this.metrics.maxHeat = Math.max(this.metrics.maxHeat, this.heat);

    // keep the door request alive only while it matters
    if (this.doorRequest) {
      const dr = this.doorRequest;
      const by = sim.actorById.get(dr.by);
      if (!by || by.status !== "active" || sim.doorPassable(dr.door) || t - dr.t > 40 || by.blocked?.ref !== dr.door)
        this.doorRequest = null;
    }
  }

  /**
   * Seconds to spare if the job is finished at the pace it needs, against the police clock the crew assumes
   * from the moment it first sees the operator react. Infinity until then: they cannot know a call went out.
   */
  timePressure(vaultOpen: boolean, carried: number, target: number): number {
    if (this.alertAt === null) return Infinity;
    const need = this.timeToFinish(vaultOpen, carried, target);
    // they expect the call a while after the first sign (sooner if this operator has been quick before), then the usual response time
    const callLag = Math.min(40, this.mem.policeLatency) * 0.4;
    return this.alertAt + callLag + POLICE_GUESS - this.sim.t - need;
  }

  // ======================================================================== feint
  /** The team is about to commit: if a feint is planned, send the distractor first and make the rest wait for it. */
  private beginFeint(): boolean {
    const f = this.plan?.feint;
    const div = this.plan?.diversion;
    if (!f || !div || div.done) return false;
    const d = this.hasAlive("distractor");
    if (!d || d.controller !== "ai") return false;
    f.state = "stage";
    f.stagedAt = this.sim.t;
    return true;
  }

  private feintHolding(): boolean {
    const f = this.plan?.feint;
    return !!f && (f.state === "stage" || f.state === "fire" || f.state === "wait");
  }

  /** Where a member waits for the diversion: around the staging tile. */
  private feintSpot(a: Actor): TilePos {
    const f = this.plan!.feint!;
    const offs = [
      [0, 0],
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ];
    const [dx, dy] = offs[this.members().indexOf(a) % offs.length];
    const x = f.stage.x + dx;
    const y = f.stage.y + dy;
    return this.sim.nav.walkable(f.stage.f, x, y) ? { f: f.stage.f, x, y } : f.stage;
  }

  /** stage, fire, wait, go: the diversion is set off only once the team is in place, and they move only after it lands. */
  private runFeint() {
    const plan = this.plan;
    const f = plan?.feint;
    if (!plan || !f || f.state === "idle" || f.state === "done") return;
    const sim = this.sim;
    const t = sim.t;
    const div = plan.diversion;
    const distractor = this.hasAlive("distractor");
    if (!div || !distractor || this.phase === "abort" || this.phase === "extract") {
      f.state = "done";
      this.signals.add("divert");
      return;
    }
    if (f.state !== "go" && this.timePressure(this.vaultOpen(), 0, sim.cfg.objective.lootTarget) < 0) {
      f.state = "done";
      this.signals.add("divert");
      this.log.push(`${sim.clock()} no time for the feint; going now`);
      return;
    }
    if (f.state === "stage") {
      const holders = this.active().filter((m) => m.controller === "ai" && m.role !== "distractor");
      const inPlace = holders.every((m) => m.f === f.stage.f && dist(m.x, m.y, f.stage.x + 0.5, f.stage.y + 0.5) < 4.5);
      const dReady = distractor.status !== "active" || (distractor.f === div.dest.f ? dist(distractor.x, distractor.y, div.dest.x + 0.5, div.dest.y + 0.5) < 14 : false);
      if ((inPlace && dReady) || t - (f.stagedAt ?? t) > 28) {
        f.state = "fire";
        f.readyAt = t;
        this.signals.add("divert");
        this.say(this.active().find((m) => m.role === "leader") ?? holders[0], `In place, out of ${f.cam ?? "their"} sight. ${distractor.name}, now.`);
      }
    } else if (f.state === "fire") {
      if (div.done) {
        f.firedAt = t;
        f.state = "wait";
      } else if (t - (f.stagedAt ?? t) > 100) {
        f.state = "go";
        f.goAt = t;
        this.log.push(`${sim.clock()} the diversion never came; going anyway`);
      }
    } else if (f.state === "wait") {
      if (t >= (f.firedAt ?? t) + 3.5) {
        f.state = "go";
        f.goAt = t;
        this.metrics.feints++;
        sim.stats.feints++;
        this.log.push(`${sim.clock()} feint landed; moving through ${f.cam ?? "the watched stretch"}`);
        this.say(this.active().find((m) => m.role === "leader") ?? this.active()[0], `Their eyes are on the other side. Through ${f.cam ?? "the cameras"} now, quietly.`);
      }
    } else if (f.state === "go" && t - (f.goAt ?? t) > 30) f.state = "done";
  }

  // ======================================================================== lookout
  /** The scout watches for people and machines coming and warns the others, who then keep out of sight. */
  lookout(): Actor | undefined {
    return this.active().find((m) => m.role === "scout" && m.controller === "ai");
  }

  private lookoutWatch() {
    const sim = this.sim;
    const t = sim.t;
    const k = this.k;
    const lookout = this.lookout();
    if (!lookout || t < sim.comms.jamUntil) return;
    // with the police clock running there is no time to wait for a cleaner to pass
    if (this.timePressure(this.vaultOpen(), 0, sim.cfg.objective.lootTarget) < 25) return;
    const pools: [string, Map<string, { f: FloorId; x: number; y: number; t: number; by?: string }>][] = [
      ["staff", k.staff],
      ["robot", k.robots],
    ];
    for (const [kind, pool] of pools) {
      for (const [id, s] of pool) {
        if (s.by !== lookout.id || t - s.t > 1.5) continue;
        if (kind === "robot" && (s as { stationary?: boolean }).stationary) continue;
        if (t - (this.warnedAt.get(id) ?? -99) < 20) continue;
        const toWarn = this.active().filter(
          (m) => m.controller === "ai" && m !== lookout && m.f === s.f && dist(m.x, m.y, s.x, s.y) <= 14 && !m.loot && !this.mind(m).flee,
        );
        if (!toWarn.length && dist(lookout.x, lookout.y, s.x, s.y) > 8) continue;
        this.warnedAt.set(id, t);
        this.metrics.warnings++;
        sim.stats.warnings++;
        const place = sim.place(s);
        this.say(lookout, kind === "robot" ? `Robot in the ${place}. Get down, let it pass.` : `Staff in the ${place}. Get low, out of sight.`);
        for (const m of [...toWarn, lookout]) {
          const mm = this.mind(m);
          if (mm.hideUntil <= t) {
            this.metrics.hides++;
            sim.stats.hides++;
          }
          mm.hideUntil = t + 4;
          mm.hideFrom = { f: s.f, x: s.x, y: s.y };
        }
      }
    }
  }

  /** A nearby tile out of the cameras and out of the line of sight of whatever they are hiding from. */
  private coverSpot(a: Actor, from: Pos | null): TilePos {
    const sim = this.sim;
    const k = this.k;
    let best: TilePos = { f: a.f, x: Math.floor(a.x), y: Math.floor(a.y) };
    let bv = Infinity;
    for (let dy = -5; dy <= 5; dy++)
      for (let dx = -5; dx <= 5; dx++) {
        const x = Math.floor(a.x) + dx;
        const y = Math.floor(a.y) + dy;
        if (!sim.nav.walkable(a.f, x, y)) continue;
        const exposed = from && from.f === a.f && sim.los(a.f, from.x, from.y, x + 0.5, y + 0.5) ? 6 : 0;
        const v = k.risk[a.f][y * GRID_W + x] * 3 + Math.hypot(dx, dy) * 0.8 + exposed;
        if (v < bv) {
          bv = v;
          best = { f: a.f, x, y };
        }
      }
    return best;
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

    // cameras (a decoy housing looks like one until someone tries it or reads the recorder)
    for (const cam of this.allCams) {
      if (cam.floor !== a.f || k.decoys.has(cam.id)) continue;
      const d = dist(a.x, a.y, cam.x, cam.y);
      const detector = (a.equipment.detector ?? 0) > 0 && d <= 7;
      if (!detector && (d > sight + 2 || !sim.los(a.f, a.x, a.y, cam.x, cam.y))) continue;
      const cs = cam.index < sim.map.cameras.length ? sim.cams[cam.index] : null;
      const yaw = cs ? cs.yaw : cam.def.yaw * DEG;
      const prev = k.knownCams.get(cam.id);
      const status = cs && cs.status === "obscured" ? "obscured" : cs && cs.looped ? (prev?.status === "looped" ? "looped" : "ok") : "ok";
      if (!prev) {
        k.markDirty();
        if (a.role === "scout" || sim.rng.chance(0.4)) this.say(a, `New camera: ${cam.id} over ${sim.place({ f: cam.floor, x: cam.x, y: cam.y })}.`);
      } else if (Math.abs(prev.yaw - yaw) > 0.08) {
        k.markDirty();
        if (cs && cs.panChangedAt > prev.seenAt && t - cs.panChangedAt < 6) this.noticeResponse("ptz", { f: cam.floor, x: cam.x, y: cam.y }, cam.id);
      }
      k.knownCams.set(cam.id, { yaw, status: prev?.status === "looped" ? "looped" : status, seenAt: t, intel: false });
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
      // a steel plate on the door is plain to see
      if (sim.deploys.length && !k.reinforced.has(d.index) && reinforcementOn(sim, d.id)) {
        k.reinforced.add(d.index);
        k.markDirty();
        this.say(a, `${d.def.name} has been plated. That will take twice as long.`);
      }
    }
    // a ceiling sensor over a room is as visible as the building's own
    for (const dp of sim.deploys) {
      if (dp.kind !== "sensor" || dp.f !== a.f) continue;
      const ri = sim.map.floors[dp.f].room[idx(dp.x, dp.y)];
      if (ri < 0 || k.sensorRooms.has(ri)) continue;
      if (dist(a.x, a.y, dp.x + 0.5, dp.y + 0.5) > sight || !sim.los(a.f, a.x, a.y, dp.x + 0.5, dp.y + 0.5)) continue;
      k.sensorRooms.add(ri);
      k.markDirty();
      this.say(a, `Motion sensor in the ${sim.map.rooms[ri].name}. Slow and low in there.`);
    }

    // other people and machines
    for (const o of sim.actors) {
      if (o === a || o.kind === "criminal" || o.status !== "active" || o.f !== a.f || o.transit) continue;
      const d = dist(a.x, a.y, o.x, o.y);
      const lit = sim.lightAt(o.f, o.x, o.y) > 0.2 || o.flashlight || o.kind === "robot";
      // the lookout stands where it can see further
      const reach = a.role === "scout" ? 3 : 0;
      if (d > (lit ? sight + 2 + reach : 3.5) || !sim.los(a.f, a.x, a.y, o.x, o.y)) continue;
      // what the lookout saw stays the lookout's, so its warning is not lost when someone else glances at the same person
      const prevSeen = o.kind === "robot" ? k.robots.get(o.id) : o.kind === "employee" ? k.staff.get(o.id) : undefined;
      const lookoutId = this.lookout()?.id;
      const by = prevSeen?.by && prevSeen.by === lookoutId && t - prevSeen.t < 1.5 && a.id !== lookoutId ? prevSeen.by : a.id;
      const s = { f: o.f, x: o.x, y: o.y, t, stationary: o.speed < 0.05, by };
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
        // patient crews do not wait to be told: someone close enough to see them means getting out of the way
        if (this.style.id === "ghosts" && d < 6 && m.hideUntil <= t && !a.action && a.loot === 0 && this.timePressure(this.vaultOpen(), 0, sim.cfg.objective.lootTarget) >= 25) {
          m.hideUntil = t + 4;
          m.hideFrom = { f: o.f, x: o.x, y: o.y };
          this.metrics.hides++;
          sim.stats.hides++;
        }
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
        // seen by a camera they have reason to think is watched: from here the clock may be running
        if (this.alertAt === null && (this.mem.camWatch[camId] ?? 0.35) >= 0.5) this.alertAt = t;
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
      // the recorder lists every camera it has; a housing that is not on the list is a dummy
      for (const id of [...k.decoyCams.keys()]) if (k.knownCams.has(id) && !k.decoys.has(id)) this.onDecoyFound(id, this.active().find((m) => m.role === "technician")?.id ?? null);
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
    if (this.alertAt === null && kind !== "police" && kind !== "elevator" && kind !== "vent") this.alertAt = t;
    this.readOperator(kind);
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

  /**
   * Each response they see (a door locking as they near it, a camera panning after them, lights coming on) is
   * evidence the operator is awake. Enough of it and the crew changes how it works.
   */
  private readOperator(kind: string) {
    if (this.phase === "abort" || this.phase === "extract") return;
    const weight: Record<string, number> = { lock: 0.3, shutter: 0.35, ptz: 0.25, lights: 0.2, robot: 0.3, alarm: 0.15, vent: 0.2, elevator: 0.2, jam: 0.2 };
    this.readLevel = Math.min(1, this.readLevel + (weight[kind] ?? 0));
    this.readPeak = Math.max(this.readPeak, this.readLevel);
    if (this.readLevel < 0.6 || this.stance !== "normal") return;
    const sim = this.sim;
    const t = sim.t;
    const leader = this.active().find((m) => m.role === "leader") ?? this.active()[0];
    const carrying = this.active().some((m) => m.loot > 0 || m.drive);
    const slack = this.timePressure(this.vaultOpen(), 0, sim.cfg.objective.lootTarget);
    if (this.style.id === "ghosts" && this.groundTimes < 2 && !carrying && slack > 35) {
      this.stance = "ground";
      this.groundTimes++;
      this.groundUntil = t + 22;
      this.readLevel *= 0.5;
      this.metrics.groundings++;
      this.log.push(`${sim.clock()} they are on to us: lying low for a while`);
      this.say(leader, "They're on to us. Everybody get low and quiet. We wait it out.");
    } else if (this.style.id === "smash" || this.style.id === "ghosts" || (this.style.id === "balanced" && sim.cfg.ai.aggression >= 0.6)) {
      this.stance = "burn";
      this.log.push(`${sim.clock()} they know we are here: dropping the fiddly parts, going straight in`);
      this.say(leader, "They know. No more fiddling, we go now.");
      if (this.phase === "prep") this.setPhase("objective");
    }
  }

  /** A crew member took a housing for a camera and wasted time or kit on it; now they all know. */
  onDecoyFound(camId: string, by: string | null) {
    const k = this.k;
    if (k.decoys.has(camId)) return;
    k.decoys.add(camId);
    k.knownCams.delete(camId);
    k.exposures = k.exposures.filter((e) => e.cam !== camId);
    k.markDirty();
    this.metrics.decoysFound++;
    bump(this.mem.camWatch, camId, 0, 0.5);
    const a = by ? this.sim.actorById.get(by) : undefined;
    this.say(a ?? this.active()[0], `${camId} is a dummy: no wire, no lens. Somebody's been playing games.`);
    this.log.push(`${this.sim.clock()} ${camId} turned out to be a decoy`);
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
      // a quiet crew carries the bags out at a walk; a loud one runs
      return { key: `leave:${exit.id}`, label, dest: { f: exit.floor, x: exit.spawn[0], y: exit.spawn[1] }, leave: true, mode: police || (a.loot > 0 && this.style.loud > 0.3) ? "run" : "walk" };
    };

    if (m.flee || this.phase === "abort") return leave("Getting out");
    if (this.phase === "extract" && this.doorman() === a && this.vaultDoor) {
      const ti = this.vaultDoor.tiles[0];
      return { key: "prop", label: "Propping the vault door", dest: { f: this.vaultDoor.floor, x: ti % GRID_W, y: Math.floor(ti / GRID_W) }, hold: true };
    }
    if (this.phase === "extract" && (a.loot > 0 || a.drive || this.phase === "extract")) return leave(a.loot > 0 ? "Extracting the loot" : "Extracting");
    if ((a.loot > 0 && a.loot >= a.capacity) || a.drive) return leave("Carrying out");

    // out of sight: the lookout warned of someone coming, or the crew is lying low after being read
    const lowGround = this.stance === "ground" && t < this.groundUntil && a.loot === 0 && !a.drive;
    if (m.hideUntil > t || lowGround) {
      if (!m.cover || t - m.coverAt > 8) {
        m.cover = this.coverSpot(a, m.hideFrom);
        m.coverAt = t;
      }
      return { key: "hide", label: lowGround ? "Lying low" : "Keeping out of sight", dest: m.cover, act: { type: "hide", ref: "cover" }, mode: "sneak" };
    }
    m.cover = null;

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

    if (a.enteredAt < 0) {
      const way = this.entryFor(a);
      return { key: "enter", label: `Entering via ${way.name}`, dest: this.entryInside(way), mode: "walk" };
    }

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
      // a feint is on: wait out of sight until the diversion has landed
      if (this.feintHolding() && a.role !== "distractor") return { key: "feint", label: "Holding for the diversion", dest: this.feintSpot(a), hold: true };
      if (sim.cfg.objective.kind === "datacore") {
        const cracker = this.cracker();
        if (cracker === a) return { key: "download", label: "Copying the database", dest: this.interactTile("datacore", a), act: { type: "download", ref: "datacore" } };
        return { key: "rally", label: "Covering the server room", dest: this.rallySpot(a), hold: true };
      }
      const vaultOpen = this.vaultOpen();
      if (!vaultOpen) {
        if (this.cracker() === a) {
          const label = a.keycard ? "Opening the vault with the keycard" : a.role === "technician" ? "Cracking the vault" : "Drilling the vault";
          return { key: "crack", label, dest: plan.objective, act: { type: "crackVault", ref: this.vaultDoor?.id ?? "" } };
        }
        return { key: "rally", label: "Waiting on the vault", dest: this.rallySpot(a), hold: true };
      }
      // someone stands in the vault doorway while the others bag the cash: the door will not close on a person
      if (this.doorman() === a && this.vaultDoor) {
        const ti = this.vaultDoor.tiles[0];
        return { key: "prop", label: "Propping the vault door", dest: { f: this.vaultDoor.floor, x: ti % GRID_W, y: Math.floor(ti / GRID_W) }, hold: true };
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
    const obj = this.plan!.objective;
    const travel = (dist(c.x, c.y, obj.x + 0.5, obj.y + 0.5) + (c.f === obj.f ? 0 : 25)) / 1.45;
    return crack + travel + lootT + exitT;
  }

  /**
   * Whoever opened the vault stays in its doorway once the cash is being bagged, as long as the others can carry
   * what is needed without them. The time lock cannot close on someone standing in the door.
   */
  private doorman(): Actor | undefined {
    if (!this.vaultOpen() || !this.vaultDoor || (this.phase !== "objective" && this.phase !== "extract")) return undefined;
    const sim = this.sim;
    const live = this.active().filter((m) => m.controller === "ai");
    const man = live.find((m) => m.role === "technician") ?? live.find((m) => m.role === "scout") ?? live.find((m) => m.role === "infiltrator");
    if (!man) return undefined;
    if (this.phase === "extract") {
      // stay until the last of them is out of the vault, but not for ever
      const inside = live.some((m) => m !== man && sim.roomOf(m)?.index === this.lootRoom);
      if (!inside || sim.t - this.phaseAt > 40) return undefined;
      return man;
    }
    const need = sim.cfg.objective.lootTarget - sim.stats.lootExtracted - live.reduce((n, m) => n + (m === man ? 0 : m.loot), 0);
    const spare = live.filter((m) => m !== man && m.role !== "distractor").reduce((n, m) => n + Math.max(0, m.capacity - m.loot), 0);
    return spare >= need ? man : undefined;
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
      this.maybeDrop(a, cop);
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
    const riskChanged = m.riskV !== this.k.riskVersion && t - m.pathAt > (m.flee || this.phase === "abort" ? 2 : 3.5);
    if (stale || riskChanged || t - m.pathAt > 6) {
      const urgent = m.flee || this.phase === "abort" || this.k.policeOnSite;
      const apart = !urgent && !task.leave && this.plan?.split?.groupB.includes(a.id) && !this.plan.split.entry ? new Set(this.plan.split.avoid) : undefined;
      // the second group takes its own way in, if there is one
      const p = (apart ? this.planPath(a, task.dest, a, { urgent, avoidDoors: apart }) : null) ?? this.planPath(a, task.dest, a, { urgent });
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
    if (task.mode === "sneak") return "sneak";
    const caution = sim.cfg.ai.caution;
    const room = sim.roomOf(a);
    const sensorRoom = room && (sim.map.sensors.some((s) => s.room === room.id) || this.k.sensorRooms.has(room.index));
    const risk = this.k.risk[a.f][idx(Math.floor(a.x), Math.floor(a.y))];
    const onCam = risk > 2;
    const style = this.style;
    // rain on the roof covers footsteps: no need to creep where no camera has them (the motion sensors still read speed)
    const rain = !!sim.nightEvents?.raining;
    if (style.rush) return sensorRoom && caution >= 0.6 ? "sneak" : "walk";
    if (sensorRoom && caution >= 0.6) return "sneak";
    if (style.id === "ghosts" && (risk > 0.5 || this.phase === "objective")) return "sneak";
    if (onCam && caution >= 0.6) return "sneak";
    if (this.phase === "objective" && caution >= 0.8) return rain ? "walk" : "sneak";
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
    // a crew with someone on the inside lets them open it: a badge swipe looks like any other member of staff
    const helpers = this.members().filter((o) => o !== a && this.canOpen(o, di));
    const helper = (this.style.id === "insider" ? helpers.find((o) => !!o.badge && o.role !== "technician") : undefined) ?? helpers[0];
    if (helper && waited < (this.style.id === "ghosts" ? 60 : 35) && !urgent) {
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
    // patient crews wait for a better way before they break anything; loud ones do not wait at all
    const patience = this.style.id === "ghosts" ? 45 : this.style.id === "smash" ? 1.5 : this.style.id === "insider" ? 14 : 6;
    if (waited > patience || urgent) {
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
    // still outside, they can walk round to another way in; patient crews will go a long way not to break a door
    if (len - cur > this.style.detour * (a.enteredAt < 0 ? 2.5 : 1)) return false;
    a.path = p;
    a.pathI = 0;
    a.goal = { ...task.dest };
    a.blocked = null;
    this.mind(a).pathAt = sim.t;
    if (avoidDoor >= 0) {
      this.metrics.reroutes++;
      this.log.push(`${sim.clock()} ${a.name} re-routed around ${sim.map.doors[avoidDoor].def.name}${a.enteredAt < 0 ? " (another way in)" : ""}`);
    }
    return true;
  }

  /** Dropping the bags beats being caught with them: lighter, they may still get away. */
  private maybeDrop(a: Actor, cop: Actor) {
    if (a.loot <= 0 || a.drive) return;
    const sim = this.sim;
    const exit = this.bestExit(a);
    const path = this.planPath(a, { f: exit.floor, x: exit.spawn[0], y: exit.spawn[1] }, a, { urgent: true });
    const len = path ? pathLength(path) : 99;
    const away = dist(cop.x, cop.y, a.x, a.y);
    const escape = len / (2.7 * (1 - 0.12 * a.loot));
    const intercept = away / 2.95;
    // a crew that accepts heat holds on until the officer is almost on them
    const near = this.style.id === "smash" ? 3 : 7;
    if (intercept >= escape * 0.85 || away > near) return;
    const dropped = a.loot;
    a.loot = 0;
    const m = this.mind(a);
    if (m.lootClaim) this.lootClaims.delete(m.lootClaim);
    m.lootClaim = null;
    // the bags stay on the cart where they were
    for (const [id, n] of Object.entries(sim.loot)) {
      if (dropped <= 0) break;
      if (n === 0) sim.loot[id] = 1;
    }
    this.metrics.drops++;
    sim.stats.lootDropped += dropped;
    this.log.push(`${sim.clock()} ${a.name} dropped the take to get away from ${cop.name}`);
    this.say(a, "Dropping the bag. I'm not getting caught holding it.");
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
    const cam = this.k.camOf(camId)!;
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
      style: { id: this.style.id, label: this.style.label, blurb: this.style.blurb },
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
