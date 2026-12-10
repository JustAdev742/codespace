// Campaign missions, Endless Night generation and multiplayer room setup.
// Every mode produces a MatchConfig; the simulation never knows which mode it
// is running.

import {
  ALL_SYSTEMS,
  DEFAULT_EMPLOYEES,
  DEFAULT_LOADOUT,
  DIFFICULTY_TABLE,
  type AiParams,
  type CrewSpec,
  type EmployeeSpec,
  type MatchConfig,
  type ObjectiveDef,
  type OperatorLoadout,
  type ScriptedEvent,
} from "./config";
import type { OperatorProfile } from "./crew/memory";
import { Rng } from "./rng";
import type { CrewRole, Difficulty, EquipmentId, SystemId, UnlockId } from "./types";

export const CREW_NAMES: Record<CrewRole, string> = {
  leader: "Halloran",
  technician: "Pike",
  scout: "Wren",
  infiltrator: "Moreau",
  distractor: "Dutch",
};

export const ROLE_INFO: Record<CrewRole, { title: string; blurb: string }> = {
  leader: {
    title: "Leader",
    blurb: "Plans the route, carries two bags, calls the abort. Brings a drill for the vault.",
  },
  technician: {
    title: "Technician",
    blurb: "Hacks mag-locks, cuts power, loops camera feeds and taps the CCTV network.",
  },
  scout: {
    title: "Scout",
    blurb: "Moves fast and quiet, crawls vents, spots cameras early with a lens detector.",
  },
  infiltrator: {
    title: "Infiltrator",
    blurb: "Passes as staff with a cloned badge. Opens doors the honest way until exposed.",
  },
  distractor: {
    title: "Distractor",
    blurb: "Pulls the operator's attention: noisemakers, fire pull stations, a loud show on camera.",
  },
};

export const ROLE_EQUIPMENT: Record<CrewRole, Partial<Record<EquipmentId, number>>> = {
  leader: { drill: 1, flashlight: 1 },
  technician: { loop: 2, tap: 1, flashlight: 1 },
  scout: { detector: 1, nv: 1 },
  infiltrator: { badge: 1 },
  distractor: { noisemaker: 3, flashlight: 1 },
};

export const UNLOCKS: Record<UnlockId, { name: string; text: string }> = {
  nightvision: { name: "Night vision", text: "Infrared mode on every camera. Standard issue." },
  override: { name: "Override capacitor", text: "+1 override charge, and one more held in reserve." },
  robot3: { name: "Third patrol unit", text: "A third maintenance robot docks in the basement tunnel." },
  analytics: { name: "Motion analytics", text: "Cameras you are not watching flag movement in their view." },
  thermal: { name: "Thermal imaging", text: "Thermal camera mode: people glow through darkness and smoke." },
  jammer: { name: "Radio jammer", text: "Jam handheld radios for 22 s. The crew loses coordination." },
  lockcap: { name: "Lock controller", text: "+2 simultaneous lockdowns." },
  liaison: { name: "Police liaison", text: "Dispatch arrives 20% faster." },
};

export interface NewSystem {
  system: SystemId;
  label: string;
  how: string;
}

export interface MissionDef {
  id: string;
  index: number;
  /** building this night is played in (sim/maps.ts); absent means "meridian" */
  mapId?: string;
  title: string;
  tagline: string;
  rating: 1 | 2 | 3 | 4 | 5;
  briefing: string[];
  intel: string[];
  newSystems: NewSystem[];
  duration: number;
  crew: CrewRole[];
  equipment?: Partial<Record<CrewRole, Partial<Record<EquipmentId, number>>>>;
  insideStart?: { role: CrewRole; room: string; badge: string };
  entries: string[];
  objective: { kind: "vault" | "datacore"; lootTarget: number };
  employees: EmployeeSpec[];
  systems: SystemId[];
  events: ScriptedEvent[];
  reliability: number;
  crewDelay: number;
  intelFraction: number;
  /** base police response time for this mission (default 150 s) */
  policeEta?: number;
  ai?: Partial<Omit<AiParams, "intel">>;
  useMemory: boolean;
  objectives: ObjectiveDef[];
  unlock: UnlockId | null;
  tutorial: boolean;
  tips: string[];
}

const BASE: SystemId[] = ["cameras", "doors", "lights", "alarms", "police"];
const M2: SystemId[] = [...BASE, "ptz", "robots", "sensors"];
const M3: SystemId[] = [...M2, "power", "generator"];
const M4: SystemId[] = [...M3, "badges"];
const M5: SystemId[] = [...M4, "vents"];
const M6: SystemId[] = [...M5, "fire", "network", "comms"];
const M7: SystemId[] = [...M6, "elevator", "shutters", "vaultlock"];

const PROTECT: ObjectiveDef = { id: "protect", text: "Keep the crew from leaving with the target.", optional: false, xp: 300 };

export const MISSIONS: MissionDef[] = [
  {
    id: "first-night",
    index: 0,
    title: "First Night",
    tagline: "Two people at the front doors. Learn the desk before they learn the building.",
    rating: 1,
    briefing: [
      "02:17. Hartwell & Cole Bank, Exchange Street. You have the night desk alone.",
      "Street patrol reported two people loitering outside the main entrance an hour ago. They have not left.",
      "If they come in, find them on the cameras, lock them away from the basement, and call it in once you know what you are looking at.",
    ],
    intel: ["Two suspects, no special equipment seen.", "Likely entry: main entrance on Exchange Street."],
    newSystems: [
      { system: "cameras", label: "CCTV wall", how: "Click a feed to put it on the main monitor. Tag a figure you can see to track it." },
      { system: "doors", label: "Mag-locks", how: "Secure or lock down doors on the schematic. Lockdowns are limited." },
      { system: "lights", label: "Lighting", how: "Switch light groups. Dark rooms hide intruders from cameras, and from you." },
      { system: "alarms", label: "Zone alarms", how: "Sound an alarm in one zone. It rattles the crew, but they learn when it is a bluff." },
      { system: "police", label: "Dispatch", how: "Call the police. They arrive faster if you have tagged a suspect first." },
    ],
    duration: 360,
    crew: ["leader", "technician"],
    equipment: { technician: { flashlight: 1 }, leader: { drill: 1, flashlight: 1 } },
    entries: ["main"],
    objective: { kind: "vault", lootTarget: 2 },
    employees: [DEFAULT_EMPLOYEES[0]],
    systems: BASE,
    events: [],
    reliability: 0,
    crewDelay: 35,
    intelFraction: 0.4,
    policeEta: 95,
    ai: { skill: 1.25, caution: 0.5 },
    useMemory: false,
    objectives: [
      PROTECT,
      { id: "identifyAll", text: "Tag every intruder on camera.", optional: true, xp: 120 },
      { id: "verifiedCall", text: "Call the police only after tagging a suspect.", optional: true, xp: 100 },
    ],
    unlock: "override",
    tutorial: true,
    tips: [
      "Keep the Main Entrance and Hall feeds up. Nobody reaches the basement without crossing them.",
      "Stairs and lift are the only ways down. Lock the stairwell doors once you have eyes on someone.",
    ],
  },
  {
    id: "blind-spots",
    index: 1,
    title: "Blind Spots",
    tagline: "This crew has the camera plan. They will walk where you are not looking.",
    rating: 2,
    briefing: [
      "Somebody sold the floor plans. Last month's maintenance contractor had the full CCTV layout on a laptop that went missing.",
      "Expect a crew that knows where most cameras point and plans around them. They are likely to use the garage or the service door.",
      "You have two maintenance robots with cameras and PIR sensors in the vault and plant rooms. Fill the gaps.",
    ],
    intel: ["Three suspects. One moves fast and checks corners.", "Entry likely from the garage ramp or the service alley."],
    newSystems: [
      { system: "ptz", label: "PTZ cameras", how: "Pan the steerable cameras to cover the angle the crew thinks is blind." },
      { system: "robots", label: "Patrol robots", how: "Send a robot to a room to look around, or park it in a doorway to block it." },
      { system: "sensors", label: "Motion sensors", how: "Arm PIR sensors. They report movement in rooms with no camera coverage." },
    ],
    duration: 420,
    crew: ["leader", "scout", "technician"],
    equipment: { technician: { loop: 1, flashlight: 1 } },
    entries: ["garage", "service"],
    objective: { kind: "vault", lootTarget: 2 },
    employees: [DEFAULT_EMPLOYEES[0]],
    systems: M2,
    events: [],
    reliability: 0,
    crewDelay: 20,
    intelFraction: 0.85,
    policeEta: 125,
    useMemory: false,
    objectives: [
      PROTECT,
      { id: "fastDetect", text: "Spot an intruder within 45 s of them entering.", optional: true, xp: 120 },
      { id: "noFalseId", text: "Never tag a member of staff as an intruder.", optional: true, xp: 80 },
    ],
    unlock: "robot3",
    tutorial: false,
    tips: [
      "A PTZ camera that suddenly faces a new way is the crew's worst surprise.",
      "Robots are seen by the crew too. A robot parked in the lift lobby changes their route.",
    ],
  },
  {
    id: "power-failure",
    index: 2,
    title: "Power Failure",
    tagline: "The grid is unstable tonight. So is your camera recorder.",
    rating: 2,
    briefing: [
      "The utility has warned of supply dips across the district. The building's mag-locks are fail-safe: no power, no lock.",
      "The CCTV recorder runs on a UPS for about a minute when its zone loses power. After that, every feed goes black.",
      "A crew with a technician will know this too. Keep the generator in mind and protect the electrical room.",
    ],
    intel: ["Three suspects, one with electrical tools.", "Possible approach through the parking garage."],
    newSystems: [
      { system: "power", label: "Power zones", how: "Four zones. Lost power releases mag-locks and kills lights and cameras there." },
      { system: "generator", label: "Generator", how: "Start the generator to carry critical loads. It takes time to spin up and burns fuel." },
    ],
    duration: 450,
    crew: ["leader", "technician", "scout"],
    entries: ["garage", "service", "main"],
    objective: { kind: "vault", lootTarget: 2 },
    employees: DEFAULT_EMPLOYEES,
    systems: M3,
    events: [
      { t: 60, kind: "brownout", target: "L0W", duration: 16 },
      { t: 150, kind: "brownout", target: "B1S", duration: 20 },
    ],
    reliability: 0,
    crewDelay: 15,
    intelFraction: 0.6,
    useMemory: false,
    objectives: [
      PROTECT,
      { id: "keepPower", text: "Keep the camera recorder down for less than 30 s in total.", optional: true, xp: 120 },
      { id: "apprehend2", text: "Get two intruders detained.", optional: true, xp: 150 },
    ],
    unlock: "analytics",
    tutorial: false,
    tips: [
      "When a zone drops, its doors release. Know which doors are about to open before the crew does.",
      "Starting the generator early costs fuel. Starting it late costs the recorder.",
    ],
  },
  {
    id: "inside-job",
    index: 3,
    title: "Inside Job",
    tagline: "One of tonight's cleaners is not from the agency.",
    rating: 3,
    briefing: [
      "The cleaning agency sent a temp tonight: J. Moreau, badge B-3391. HR cannot reach the agency to confirm.",
      "Two regular staff are on site as well, M. Reyes (cleaning) and K. Osei (IT). Do not mistake them for the threat.",
      "Badge logs show every door swipe. A real cleaner follows a route. Someone casing the building does not.",
    ],
    intel: ["One suspect may already be inside with valid credentials.", "Two more outside, entry point unknown."],
    newSystems: [
      { system: "badges", label: "Badge control", how: "Read the swipe log and revoke a badge. Revoking a real employee's badge traps them." },
    ],
    duration: 480,
    crew: ["leader", "technician", "infiltrator"],
    insideStart: { role: "infiltrator", room: "storage_a", badge: "B-3391" },
    entries: ["service", "east", "garage"],
    objective: { kind: "vault", lootTarget: 2 },
    employees: DEFAULT_EMPLOYEES,
    systems: M4,
    events: [{ t: 110, kind: "brownout", target: "L0E", duration: 14 }],
    reliability: 0,
    crewDelay: 30,
    intelFraction: 0.75,
    useMemory: false,
    objectives: [
      PROTECT,
      { id: "catchInfiltrator", text: "Get the infiltrator detained.", optional: true, xp: 150 },
      { id: "noStaffHarm", text: "Keep staff trapped behind locked doors under 20 s in total.", optional: true, xp: 100 },
      { id: "noFalseId", text: "Never tag a member of staff as an intruder.", optional: true, xp: 80 },
    ],
    unlock: "thermal",
    tutorial: false,
    tips: [
      "Watch where each badge is used. Staff stick to their rounds.",
      "Once you tag the infiltrator, their uniform stops fooling the cameras.",
    ],
  },
  {
    id: "silent-entry",
    index: 4,
    title: "Silent Entry",
    tagline: "No vault tonight. They want the customer database, and they want it quietly.",
    rating: 3,
    briefing: [
      "Intelligence suggests a crew contracted to copy the customer database from the basement server room.",
      "They are careful. They will crawl ventilation ducts rather than walk past cameras, and leave the moment it gets loud.",
      "Close the right vent dampers and they have to come out where you can see them.",
    ],
    intel: ["Three suspects, very cautious, no leader identified.", "Expected through the basement service exit or the alley door."],
    newSystems: [
      { system: "vents", label: "Vent dampers", how: "Close a duct to block crawl routes. The crew discovers it only when they reach it." },
    ],
    duration: 480,
    crew: ["scout", "infiltrator", "technician"],
    entries: ["b1exit", "service"],
    objective: { kind: "datacore", lootTarget: 1 },
    employees: DEFAULT_EMPLOYEES,
    systems: M5,
    events: [],
    reliability: 0,
    crewDelay: 15,
    intelFraction: 0.8,
    ai: { caution: 0.95 },
    useMemory: false,
    objectives: [
      PROTECT,
      { id: "serverSecure", text: "Keep intruders out of the server room.", optional: true, xp: 150 },
      { id: "fewAlarms", text: "Sound no more than one alarm.", optional: true, xp: 80 },
    ],
    unlock: "jammer",
    tutorial: false,
    tips: [
      "Vent V2 links basement storage to the server room. V3 runs from the electrical room to the server.",
      "A cautious crew retreats when spotted. Detaining them takes police already on the way.",
    ],
  },
  {
    id: "false-signals",
    index: 5,
    title: "False Signals",
    tagline: "Old equipment, a noisy crew, and a lot of things going wrong at once.",
    rating: 4,
    briefing: [
      "The east cameras were due for replacement last quarter. Expect faults, and do not trust every alert.",
      "This crew brings someone whose whole job is to make noise: pull stations, noisemakers, a show for the cameras.",
      "Their technician can loop camera feeds. A frozen picture looks perfectly calm. Check the timestamps.",
    ],
    intel: ["Four suspects including a decoy specialist.", "Phone line has been dropping out tonight."],
    newSystems: [
      { system: "fire", label: "Fire panel", how: "A pulled station releases every mag-lock for 45 s. You can override it, at a cost." },
      { system: "network", label: "CCTV network", how: "Reboot the recorder to clear camera loops and network taps. Feeds drop for 9 s." },
      { system: "comms", label: "Backup radio", how: "If the phone line dies, warm up the backup radio to reach dispatch." },
    ],
    duration: 510,
    crew: ["leader", "technician", "distractor", "scout"],
    entries: ["main", "east", "garage", "service"],
    objective: { kind: "vault", lootTarget: 3 },
    employees: DEFAULT_EMPLOYEES,
    systems: M6,
    events: [
      { t: 40, kind: "camFault", target: "C11", duration: 50 },
      { t: 200, kind: "phoneFault" },
    ],
    reliability: 0.6,
    crewDelay: 15,
    intelFraction: 0.7,
    useMemory: false,
    objectives: [
      PROTECT,
      { id: "noLoopUndetected", text: "Find every camera loop with a recorder reboot.", optional: true, xp: 120 },
      { id: "verifiedCall", text: "Call the police only after tagging a suspect.", optional: true, xp: 80 },
      { id: "noFalseId", text: "Never tag a member of staff as an intruder.", optional: true, xp: 80 },
    ],
    unlock: "lockcap",
    tutorial: false,
    tips: [
      "A feed whose clock stops while others run is looped.",
      "The distractor wants your eyes on the hall. The vault is downstairs.",
    ],
  },
  {
    id: "adaptive-crew",
    index: 6,
    title: "The Adaptive Crew",
    tagline: "They have watched you work. They remember what you did.",
    rating: 4,
    briefing: [
      "The same crew has hit two branches this year and walked away both times.",
      "They study the night operator. Cameras you favour, doors you lock first, how fast you react: they plan around it.",
      "Break your own habits. The shutters, the lift and the vault time lock are yours tonight.",
    ],
    intel: ["Four suspects. They have profiled this desk from your earlier shifts.", "Any entrance is possible."],
    newSystems: [
      { system: "elevator", label: "Elevator", how: "Lock the lift to the ground floor, or halt it with someone inside." },
      { system: "shutters", label: "Security shutters", how: "Drop steel shutters across the hall, tunnel and parking. Slow to break." },
      { system: "vaultlock", label: "Vault time lock", how: "Re-engage the time lock: the vault door swings shut, trapping anyone inside." },
    ],
    duration: 540,
    crew: ["leader", "technician", "scout", "distractor"],
    entries: ["main", "east", "garage", "service", "b1exit"],
    objective: { kind: "vault", lootTarget: 3 },
    employees: DEFAULT_EMPLOYEES,
    systems: M7,
    events: [],
    reliability: 0.3,
    crewDelay: 15,
    intelFraction: 0.8,
    ai: { adaptivity: 1 },
    useMemory: true,
    objectives: [
      PROTECT,
      { id: "apprehend2", text: "Get two intruders detained.", optional: true, xp: 150 },
      { id: "fastDetect", text: "Spot an intruder within 45 s of them entering.", optional: true, xp: 100 },
    ],
    unlock: "liaison",
    tutorial: false,
    tips: [
      "Their debrief tells you what they learned about you. Use it against them.",
      "A shutter they have never seen dropped is a shutter they did not plan for.",
    ],
  },
  {
    id: "maximum-security",
    index: 7,
    title: "Maximum Security",
    tagline: "Five specialists, a police scanner, and the longest night of your career.",
    rating: 5,
    briefing: [
      "A full crew: leader, technician, scout, infiltrator and distractor. They carry a police scanner, so they will hear you call it in.",
      "Every system in the building is live, and every one of them can be used against you.",
      "Hold the vault until 02:27. Detain them all if you can.",
    ],
    intel: ["Five suspects with a police scanner.", "One may be posing as IT staff with a cloned badge."],
    newSystems: [],
    duration: 600,
    crew: ["leader", "technician", "scout", "infiltrator", "distractor"],
    equipment: { leader: { drill: 1, flashlight: 1, scanner: 1 } },
    entries: ["main", "east", "garage", "service", "b1exit"],
    objective: { kind: "vault", lootTarget: 4 },
    employees: DEFAULT_EMPLOYEES,
    systems: ALL_SYSTEMS,
    events: [{ t: 240, kind: "brownout", duration: 15 }],
    reliability: 0.5,
    crewDelay: 12,
    intelFraction: 0.9,
    useMemory: true,
    objectives: [
      PROTECT,
      { id: "apprehendAll", text: "Get every intruder detained.", optional: true, xp: 250 },
      { id: "noStaffHarm", text: "Keep staff trapped behind locked doors under 20 s in total.", optional: true, xp: 100 },
    ],
    unlock: null,
    tutorial: false,
    tips: ["The scanner means a police call starts their clock too. Time it."],
  },
];

export function missionById(id: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.id === id);
}

// -------------------------------------------------------------- loadout
export function resolveLoadout(unlocks: Iterable<UnlockId>, difficulty: Difficulty, basePoliceEta?: number): OperatorLoadout {
  const u = new Set(unlocks);
  const lo: OperatorLoadout = { ...DEFAULT_LOADOUT };
  if (basePoliceEta) lo.policeEta = basePoliceEta;
  if (u.has("override")) {
    lo.overrides += 1;
    lo.overrideMax += 1;
  }
  if (u.has("robot3")) lo.robots = 3;
  if (u.has("analytics")) lo.analytics = true;
  if (u.has("thermal")) lo.thermal = true;
  if (u.has("jammer")) lo.jammer = true;
  if (u.has("lockcap")) lo.lockCap += 2;
  let eta = lo.policeEta * DIFFICULTY_TABLE[difficulty].police;
  if (u.has("liaison")) eta *= 0.8;
  lo.policeEta = Math.round(eta);
  return lo;
}

function aiFor(difficulty: Difficulty, intel: number, over?: Partial<Omit<AiParams, "intel">>): AiParams {
  const base = DIFFICULTY_TABLE[difficulty].ai;
  const ai: AiParams = { ...base, intel, ...over };
  // mission overrides shift the difficulty baseline rather than replace it
  if (over?.skill) ai.skill = base.skill * over.skill;
  if (over?.caution !== undefined) ai.caution = Math.max(base.caution, over.caution);
  return ai;
}

function crewSpecs(roles: CrewRole[], equipment?: MissionDef["equipment"], inside?: MissionDef["insideStart"]): CrewSpec[] {
  return roles.map((role) => {
    const spec: CrewSpec = {
      role,
      name: CREW_NAMES[role],
      equipment: { ...(equipment?.[role] ?? ROLE_EQUIPMENT[role]) },
    };
    if (inside && inside.role === role) spec.startInside = { room: inside.room, badge: inside.badge };
    return spec;
  });
}

export interface ProgressInput {
  difficulty: Difficulty;
  unlocks: UnlockId[];
  memory: OperatorProfile | null;
  seed?: number;
}

export function campaignConfig(missionId: string, p: ProgressInput): MatchConfig {
  const m = missionById(missionId);
  if (!m) throw new Error(`Unknown mission ${missionId}`);
  return {
    id: m.id,
    title: m.title,
    mode: "campaign",
    seed: p.seed ?? (Date.now() & 0x7fffffff),
    difficulty: p.difficulty,
    duration: m.duration,
    crew: crewSpecs(m.crew, m.equipment, m.insideStart),
    entries: m.entries,
    objective: { ...m.objective },
    employees: m.employees,
    systems: m.systems,
    operator: resolveLoadout(p.unlocks, p.difficulty, m.policeEta),
    ai: aiFor(p.difficulty, m.intelFraction, m.ai),
    events: m.events,
    reliability: m.reliability,
    crewDelay: m.crewDelay,
    memory: m.useMemory ? p.memory : null,
    objectives: m.objectives,
    tutorial: m.tutorial,
  };
}

// -------------------------------------------------------------- endless
export interface EndlessNight {
  night: number;
  crew: CrewRole[];
  objective: { kind: "vault" | "datacore"; lootTarget: number };
  entries: string[];
  duration: number;
  reliability: number;
}

const ALL_ENTRIES = ["main", "east", "service", "garage", "b1exit"];

export function endlessNight(night: number, seed: number): EndlessNight {
  const rng = new Rng((seed ^ Math.imul(night + 1, 0x9e3779b1)) >>> 0);
  const size = Math.min(2 + Math.floor((night + 1) / 2), 5);
  const others = rng.shuffle(["technician", "scout", "infiltrator", "distractor"] as CrewRole[]);
  // a technician is almost always hired; the rest vary night to night
  if (rng.chance(0.85) && others[0] !== "technician") {
    others.splice(others.indexOf("technician"), 1);
    others.unshift("technician");
  }
  const crew: CrewRole[] = ["leader", ...others.slice(0, size - 1)];
  const datacore = night >= 2 && rng.chance(0.2);
  const lootTarget = datacore ? 1 : night >= 3 ? 3 : 2;
  const entries = rng.shuffle([...ALL_ENTRIES]).slice(0, Math.min(5, 2 + Math.floor(night / 2)));
  return {
    night,
    crew,
    objective: { kind: datacore ? "datacore" : "vault", lootTarget },
    entries,
    duration: Math.min(480 + 20 * night, 600),
    reliability: Math.min(0.15 * night, 0.9),
  };
}

export function endlessConfig(night: number, runSeed: number, p: ProgressInput): MatchConfig {
  const n = endlessNight(night, runSeed);
  const rng = new Rng((runSeed + night * 7919) >>> 0);
  const events: ScriptedEvent[] = [];
  if (night >= 2) events.push({ t: Math.round(rng.range(80, 200)), kind: "brownout", duration: Math.round(rng.range(12, 20)) });
  if (night >= 4) events.push({ t: Math.round(rng.range(220, 360)), kind: "brownout", duration: Math.round(rng.range(12, 20)) });
  // the crew grows sharper every night: intel, skill and reaction ramp up
  const intel = Math.min(0.5 + night * 0.08, 0.95);
  const over: Partial<Omit<AiParams, "intel">> = {
    skill: Math.max(0.75, 1 - night * 0.03),
    reaction: Math.max(0.25, DIFFICULTY_TABLE[p.difficulty].ai.reaction - night * 0.03),
  };
  const equipment: MissionDef["equipment"] = {};
  if (night >= 5) equipment.leader = { drill: 1, flashlight: 1, scanner: 1 };
  return {
    id: `endless-${night}`,
    title: `Endless Night ${night}`,
    mode: "endless",
    seed: (runSeed * 31 + night) >>> 0,
    difficulty: p.difficulty,
    duration: n.duration,
    crew: crewSpecs(n.crew, equipment),
    entries: n.entries,
    objective: n.objective,
    employees: DEFAULT_EMPLOYEES,
    systems: ALL_SYSTEMS,
    operator: resolveLoadout(p.unlocks, p.difficulty),
    ai: aiFor(p.difficulty, intel, over),
    events,
    reliability: n.reliability,
    crewDelay: 15,
    memory: p.memory,
    objectives: [
      PROTECT,
      { id: "apprehend2", text: "Get two intruders detained.", optional: true, xp: 120 },
      { id: "fastDetect", text: "Spot an intruder within 45 s of them entering.", optional: true, xp: 80 },
    ],
    tutorial: false,
  };
}

// -------------------------------------------------------------- multiplayer
export interface RoomSettings {
  difficulty: Difficulty;
  crewSize: number;
  objective: "vault" | "datacore";
  duration: number;
}

export const DEFAULT_ROOM: RoomSettings = { difficulty: "operator", crewSize: 4, objective: "vault", duration: 540 };

export function multiplayerConfig(
  settings: RoomSettings,
  seats: { role: CrewRole; player: string | null }[],
  seed: number,
): MatchConfig {
  const crew: CrewSpec[] = seats.map((s) => {
    const spec: CrewSpec = { role: s.role, name: CREW_NAMES[s.role], equipment: { ...ROLE_EQUIPMENT[s.role] } };
    if (s.player) spec.player = s.player;
    return spec;
  });
  const kind = settings.objective;
  return {
    id: "multiplayer",
    title: "Night Shift",
    mode: "multiplayer",
    seed,
    difficulty: settings.difficulty,
    duration: Math.max(300, Math.min(900, settings.duration)),
    crew,
    entries: ALL_ENTRIES,
    objective: { kind, lootTarget: kind === "datacore" ? 1 : Math.min(4, Math.max(2, seats.length - 1)) },
    employees: DEFAULT_EMPLOYEES,
    systems: ALL_SYSTEMS,
    operator: resolveLoadout(["override", "robot3", "analytics", "thermal", "jammer"], settings.difficulty),
    ai: aiFor(settings.difficulty, 0.75),
    events: [],
    reliability: 0.25,
    // human crews get a short planning window before the doors
    crewDelay: 20,
    memory: null,
    objectives: [PROTECT, { id: "apprehend2", text: "Get two intruders detained.", optional: true, xp: 100 }],
    tutorial: false,
  };
}

/** Roles in the order they are filled for a crew of n (leader always first). */
export function crewRolesFor(n: number): CrewRole[] {
  const order: CrewRole[] = ["leader", "technician", "scout", "distractor", "infiltrator"];
  return order.slice(0, Math.max(2, Math.min(5, n)));
}

/** Quick test configuration used by unit tests and the headless runner. */
export function testConfig(over: Partial<MatchConfig> = {}): MatchConfig {
  return {
    ...campaignConfig("adaptive-crew", { difficulty: "operator", unlocks: [], memory: null, seed: 1 }),
    mode: "test",
    ...over,
  };
}
