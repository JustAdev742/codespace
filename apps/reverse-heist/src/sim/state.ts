// Runtime state of a match. Lives inside the Sim instance; never sent whole
// over the network (clients receive role-filtered views from views.ts).

import type { PathStep } from "./nav";
import type {
  ActorKind,
  ActorStatus,
  AlarmZoneId,
  CameraMode,
  CameraStatus,
  CrewRole,
  DoorMode,
  EquipmentId,
  FloorId,
  MoveMode,
  Pos,
  PowerZoneId,
  Severity,
  TilePos,
} from "./types";

export interface DoorState {
  mode: DoorMode;
  /** lock broken by a breach; stays passable */
  forced: boolean;
  /** lock released by a hacked reader until this time */
  hackedUntil: number;
  /** a valid badge swipe opened the door until this time (anyone can tailgate) */
  grantUntil: number;
  /** someone is physically in the doorway until this time (render open, LOS open) */
  openUntil: number;
  /** breach / crack progress 0..1 (persists between attempts) */
  progress: number;
  /** shutters: lowered */
  down: boolean;
  /** shutter movement completes at this time */
  movingUntil: number;
  /** vault: door swung open */
  vaultOpen: boolean;
  /** vault: time lock closing completes at this time (0 = not closing) */
  closingAt: number;
  /** last operator change (for crew attribution) */
  changedAt: number;
}

export interface LightState {
  on: boolean;
  flickerUntil: number;
  flickerReadyAt: number;
  changedAt: number;
}

export interface FrozenActor {
  id: string;
  f: FloorId;
  x: number;
  y: number;
  facing: number;
  look: Appearance;
  moving: boolean;
  flashlight: boolean;
}

export interface CamState {
  yaw: number;
  status: CameraStatus;
  statusUntil: number;
  looped: boolean;
  loopedAt: number;
  frozen: FrozenActor[] | null;
  frozenLights: number[] | null;
  motionReadyAt: number;
  lastMotionAt: number;
  /** actors visible this tick (ids) */
  sees: string[];
  panChangedAt: number;
}

export interface ZoneState {
  grid: boolean;
  sabotaged: boolean;
  readyAt: number;
  restoreAt: number;
  brownoutUntil: number;
  changedAt: number;
}

export interface GeneratorState {
  state: "off" | "starting" | "running";
  sabotaged: boolean;
  fuel: number;
  readyAt: number;
}

export interface AlarmState {
  activeUntil: number;
  readyAt: number;
  triggeredAt: number;
  byOperator: boolean;
}

export interface PoliceState {
  called: boolean;
  calledAt: number;
  verified: boolean;
  eta: number;
  arrived: boolean;
  sirensAt: number;
  target: Pos | null;
  targetManual: boolean;
}

export interface CommsState {
  phone: boolean;
  radio: "standby" | "starting" | "online";
  radioReadyAt: number;
  jamUntil: number;
  jamReadyAt: number;
}

export interface FireState {
  active: boolean;
  since: number;
  until: number;
  source: string;
}

export interface ElevatorState {
  locked: boolean;
  halted: boolean;
}

export interface Resources {
  overrides: number;
  overrideMax: number;
  overrideNextAt: number;
  lockCap: number;
  bandwidth: number;
  maintenance: number;
}

export type Appearance = "crew" | "staff_cleaner" | "staff_it" | "staff_manager" | "police" | "robot";

export type ActType =
  | "hack"
  | "breach"
  | "badge"
  | "crackVault"
  | "grabLoot"
  | "cutPower"
  | "sabotagePanel"
  | "tap"
  | "cutPhone"
  | "crackSafe"
  | "download"
  | "pullFire"
  | "loopCam"
  | "sprayCam"
  | "disableRobot"
  | "sabotageGen"
  | "noise"
  | "forceHatch"
  | "hide";

export interface ActionState {
  type: ActType;
  ref: string;
  t0: number;
  dur: number;
  /** where the action happens (for noise / events) */
  at: Pos;
  /** extra argument (e.g. zone to cut, tile for noise) */
  arg?: string;
}

export interface Blocked {
  kind: "door" | "robot" | "vent" | "portal";
  ref: number;
  since: number;
}

export interface Transit {
  kind: "stairs" | "elevator" | "vent";
  ref: number;
  from: TilePos;
  to: TilePos;
  t0: number;
  dur: number;
  progress: number;
}

export interface Actor {
  id: string;
  kind: ActorKind;
  name: string;
  role: CrewRole | null;
  status: ActorStatus;
  f: FloorId;
  x: number;
  y: number;
  facing: number;
  /** speed actually moved last tick (tiles/s) */
  speed: number;
  move: MoveMode;
  path: PathStep[] | null;
  pathI: number;
  goal: TilePos | null;
  blocked: Blocked | null;
  transit: Transit | null;
  action: ActionState | null;
  look: Appearance;
  flashlight: boolean;
  nv: boolean;
  nvOn: boolean;
  blindUntil: number;
  badge: string | null;
  equipment: Partial<Record<EquipmentId, number>>;
  loot: number;
  drive: boolean;
  keycard: boolean;
  capacity: number;
  /** emitted noise level 0..1 this tick */
  noise: number;
  // ---------------------------------------------- operator-side knowledge
  /** identification progress from watched feeds 0..1 */
  detect: number;
  tagged: boolean;
  /** disguise blown */
  revealed: boolean;
  seenAt: number;
  seen: Pos | null;
  firstSeenAt: number;
  // ---------------------------------------------- control
  controller: "ai" | "human";
  seat: string | null;
  thinkAt: number;
  mind: Record<string, unknown>;
  // ---------------------------------------------- misc
  spawn: Pos;
  enteredAt: number;
  idleSince: number;
}

export interface SimEvent {
  id: number;
  t: number;
  sev: Severity;
  cat:
    | "system"
    | "motion"
    | "access"
    | "door"
    | "camera"
    | "power"
    | "alarm"
    | "robot"
    | "police"
    | "staff"
    | "comms"
    | "fire"
    | "network"
    | "intel"
    | "operator";
  text: string;
  at?: Pos;
  cam?: string;
  door?: string;
  actor?: string;
}

export interface CrewMsg {
  id: number;
  t: number;
  from: string;
  text: string;
  kind: "radio" | "chat" | "ping" | "system";
  at?: Pos;
}

export interface Contact {
  id: number;
  at: Pos;
  t: number;
  source: string;
  actor?: string;
}

export interface MatchStats {
  firstExposureAt: number | null;
  firstDetectionAt: number | null;
  firstResponseAt: number | null;
  detections: number;
  falseIds: number;
  alarmsTriggered: number;
  doorsLocked: number;
  camerasLooped: number;
  camerasObscured: number;
  camerasExploited: Set<string>;
  systemsDisabled: Set<string>;
  doorsBreached: number;
  doorsHacked: number;
  staffTrappedSeconds: number;
  staffHarmed: number;
  policeCalledAt: number | null;
  policeVerified: boolean;
  apprehended: number;
  escaped: number;
  lootExtracted: number;
  lootTaken: number;
  responseSamples: number[];
  overridesUsed: number;
  powerCutsOperator: number;
  infiltratorCaught: boolean;
  serverBreached: boolean;
  loopsFound: number;
  feedsViewedSeconds: Record<string, number>;
  robotsDisabled: number;
  recorderDownSeconds: number;
  peakBandwidth: number;
  /** the crew's brains, for scoring, the debrief and the tests */
  caughtWithLoot: number;
  lootDropped: number;
  decoysWasted: number;
  matHits: number;
  sensorHits: number;
  reinforceHeld: number;
  feints: number;
  warnings: number;
  hides: number;
  loudSeconds: number;
  vaultOpenedAt: number | null;
  eventsRun: number;
}

export function newStats(): MatchStats {
  return {
    firstExposureAt: null,
    firstDetectionAt: null,
    firstResponseAt: null,
    detections: 0,
    falseIds: 0,
    alarmsTriggered: 0,
    doorsLocked: 0,
    camerasLooped: 0,
    camerasObscured: 0,
    camerasExploited: new Set(),
    systemsDisabled: new Set(),
    doorsBreached: 0,
    doorsHacked: 0,
    staffTrappedSeconds: 0,
    staffHarmed: 0,
    policeCalledAt: null,
    policeVerified: false,
    apprehended: 0,
    escaped: 0,
    lootExtracted: 0,
    lootTaken: 0,
    responseSamples: [],
    overridesUsed: 0,
    powerCutsOperator: 0,
    infiltratorCaught: false,
    serverBreached: false,
    loopsFound: 0,
    feedsViewedSeconds: {},
    robotsDisabled: 0,
    recorderDownSeconds: 0,
    peakBandwidth: 0,
    caughtWithLoot: 0,
    lootDropped: 0,
    decoysWasted: 0,
    matHits: 0,
    sensorHits: 0,
    reinforceHeld: 0,
    feints: 0,
    warnings: 0,
    hides: 0,
    loudSeconds: 0,
    vaultOpenedAt: null,
    eventsRun: 0,
  };
}

export interface OperatorViewState {
  viewing: string[];
  focus: string | null;
  modes: Record<string, CameraMode>;
}

export type AlarmMap = Record<AlarmZoneId, AlarmState>;
export type ZoneMap = Record<PowerZoneId, ZoneState>;
