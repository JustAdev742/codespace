// Match configuration: everything that differs between a campaign mission, an
// Endless Night and a multiplayer room is expressed as a MatchConfig.

import type { PrepPlan } from "./prep";
import type { CrewRole, Difficulty, EquipmentId, SystemId } from "./types";
import type { OperatorProfile } from "./crew/memory";

export interface CrewSpec {
  role: CrewRole;
  name: string;
  equipment: Partial<Record<EquipmentId, number>>;
  /** Starts inside the building posing as staff (Inside Job). */
  startInside?: { room: string; badge: string };
  /** Seat id of a human player controlling this member (multiplayer). */
  player?: string;
}

export interface EmployeeSpec {
  id: string;
  name: string;
  title: string;
  badge: string;
  route: { room: string; dwell: number }[];
  uniform: "cleaner" | "it" | "manager";
}

export interface AiParams {
  /** seconds between decisions per crew member */
  reaction: number;
  /** 0..1 how strongly risk is avoided */
  caution: number;
  /** 0..1 willingness to push on under pressure */
  aggression: number;
  /** 0..1 how much the remembered operator profile shapes decisions */
  adaptivity: number;
  /** heat (0..100) at which the leader calls the job off */
  abortHeat: number;
  /** softmax temperature for plan choice (higher = less predictable) */
  temperature: number;
  /** multiplier on hack/crack durations */
  skill: number;
  /** fraction of cameras the crew knows about from pre-heist recon */
  intel: number;
  /** how this crew works tonight (see crew/team.ts); absent means it is chosen from the mission, crew and difficulty */
  style?: CrewStyle;
}

/** ghosts: patient and quiet · smash: fast, loud, accepts heat · insider: badges and staff disguise · balanced: no strong lean */
export type CrewStyle = "ghosts" | "smash" | "insider" | "balanced";

export interface ScriptedEvent {
  t: number;
  kind: "brownout" | "camFault" | "robotFault" | "phoneFault";
  target?: string;
  duration?: number;
}

export interface OperatorLoadout {
  overrides: number;
  overrideMax: number;
  lockCap: number;
  bandwidth: number;
  maintenance: number;
  robots: number;
  policeEta: number;
  nightvision: boolean;
  thermal: boolean;
  jammer: boolean;
  analytics: boolean;
}

export type ObjectiveCheck =
  | "protect"
  | "identifyAll"
  | "verifiedCall"
  | "noStaffHarm"
  | "apprehend2"
  | "apprehendAll"
  | "noFalseId"
  | "serverSecure"
  | "fastDetect"
  | "fewAlarms"
  | "keepPower"
  | "catchInfiltrator"
  | "noLoopUndetected";

export interface ObjectiveDef {
  id: ObjectiveCheck;
  text: string;
  optional: boolean;
  xp: number;
}

export interface MatchConfig {
  id: string;
  title: string;
  mode: "campaign" | "endless" | "multiplayer" | "skirmish" | "test";
  seed: number;
  difficulty: Difficulty;
  duration: number;
  crew: CrewSpec[];
  entries: string[];
  objective: { kind: "vault" | "datacore"; lootTarget: number };
  employees: EmployeeSpec[];
  systems: SystemId[];
  operator: OperatorLoadout;
  ai: AiParams;
  events: ScriptedEvent[];
  /** chance per minute of a random equipment fault */
  reliability: number;
  /** delay (s) before the crew starts moving */
  crewDelay: number;
  memory: OperatorProfile | null;
  objectives: ObjectiveDef[];
  tutorial: boolean;
  /** which building (see sim/maps.ts); absent means the original bank, "meridian" */
  mapId?: string;
  /** the operator's pre-shift plan (see sim/prep.ts); absent means the building as the night shift found it */
  prep?: PrepPlan;
  /** random night events: storms, brownouts, late staff, deliveries, false alarms, a dead phone line (see sim/events.ts) */
  randomEvents?: boolean;
}

export const DIFFICULTY_TABLE: Record<
  Difficulty,
  { label: string; ai: Omit<AiParams, "intel">; detect: number; police: number; xp: number }
> = {
  recruit: {
    label: "Recruit",
    ai: { reaction: 0.9, caution: 0.45, aggression: 0.35, adaptivity: 0.3, abortHeat: 60, temperature: 0.9, skill: 1.35 },
    detect: 1.35,
    police: 0.8,
    xp: 0.8,
  },
  operator: {
    label: "Operator",
    ai: { reaction: 0.6, caution: 0.65, aggression: 0.5, adaptivity: 0.6, abortHeat: 85, temperature: 0.6, skill: 1.0 },
    detect: 1.0,
    police: 1.0,
    xp: 1,
  },
  veteran: {
    label: "Veteran",
    ai: { reaction: 0.4, caution: 0.8, aggression: 0.6, adaptivity: 0.85, abortHeat: 95, temperature: 0.4, skill: 0.85 },
    detect: 0.85,
    police: 1.15,
    xp: 1.3,
  },
  elite: {
    label: "Elite",
    ai: { reaction: 0.25, caution: 0.9, aggression: 0.7, adaptivity: 1, abortHeat: 105, temperature: 0.25, skill: 0.72 },
    detect: 0.72,
    police: 1.3,
    xp: 1.7,
  },
};

export const ALL_SYSTEMS: SystemId[] = [
  "cameras",
  "ptz",
  "doors",
  "lights",
  "alarms",
  "police",
  "robots",
  "power",
  "generator",
  "sensors",
  "vents",
  "elevator",
  "shutters",
  "comms",
  "fire",
  "network",
  "badges",
  "vaultlock",
];

export const DEFAULT_LOADOUT: OperatorLoadout = {
  overrides: 3,
  overrideMax: 4,
  lockCap: 6,
  bandwidth: 6,
  maintenance: 5,
  robots: 2,
  policeEta: 150,
  nightvision: true,
  thermal: false,
  jammer: false,
  analytics: false,
};

export const DEFAULT_EMPLOYEES: EmployeeSpec[] = [
  {
    id: "emp_reyes",
    name: "M. Reyes",
    title: "Night cleaner",
    badge: "B-1184",
    uniform: "cleaner",
    route: [
      { room: "hall", dwell: 18 },
      { room: "reception", dwell: 14 },
      { room: "corridor", dwell: 6 },
      { room: "accounts", dwell: 16 },
      { room: "loans", dwell: 16 },
      { room: "storage_a", dwell: 10 },
      { room: "maint_l0", dwell: 6 },
      { room: "records", dwell: 14 },
    ],
  },
  {
    id: "emp_osei",
    name: "K. Osei",
    title: "IT contractor",
    badge: "B-2207",
    uniform: "it",
    route: [
      { room: "server", dwell: 40 },
      { room: "tunnel", dwell: 5 },
      { room: "storage_b", dwell: 15 },
      { room: "electrical", dwell: 20 },
      { room: "server", dwell: 30 },
      { room: "lift_lobby", dwell: 6 },
      { room: "records", dwell: 25 },
    ],
  },
];

export function crewCapacity(role: CrewRole): number {
  return role === "leader" ? 2 : 1;
}
