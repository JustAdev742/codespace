// The operator's pre-shift plan: what they set up in the minutes before the
// night begins. The planner screen builds a PrepPlan with the catalogue and
// limits below; the simulation applies it when the match starts.
//
// Contract shared by the planner screen (client) and the simulation. The
// simulation side (applyPrep and what each deployable does) lives in this file
// too, below the contract.

import type { MatchConfig } from "./config";
import type { DoorMode, FloorId } from "./types";

export type DeployKind = "sensor" | "mat" | "decoy" | "reinforce";

export interface DeployItem {
  kind: DeployKind;
  name: string;
  /** what it does, one sentence, shown in the planner */
  text: string;
  cost: number;
  /** most of this kind in one plan */
  max: number;
  /** where it goes: a floor tile, a wall tile beside a room (decoy camera) or a door */
  place: "floor" | "wall" | "door";
}

export const DEPLOY_CATALOG: DeployItem[] = [
  { kind: "sensor", name: "Motion sensor", text: "A ceiling sensor that raises motion in its room when anyone moves under it.", cost: 2, max: 4, place: "floor" },
  { kind: "mat", name: "Pressure mat", text: "A hidden mat that pinpoints whoever steps on it and puts the nearest camera on them.", cost: 3, max: 3, place: "floor" },
  { kind: "decoy", name: "Decoy camera", text: "An empty camera housing. Crews that spot it plan around it and waste loopers and spray on it.", cost: 2, max: 3, place: "wall" },
  { kind: "reinforce", name: "Door reinforcement", text: "Steel plate and a second strike: forcing, drilling or hacking this door takes much longer.", cost: 3, max: 2, place: "door" },
];

export interface PrepDeploy {
  kind: DeployKind;
  f: FloorId;
  /** tile coordinates; for "reinforce", any tile of the door */
  x: number;
  y: number;
  /** for "reinforce": the door id */
  door?: string;
}

export interface PrepPlan {
  /** cameras on the wall when the shift starts, in slot order (4, 6 or 9 of them) */
  wall: string[];
  /** starting door modes by door id; doors not listed keep their mission default */
  doors: Record<string, DoorMode>;
  deploy: PrepDeploy[];
}

export interface PrepLimits {
  /** prep points to spend on deployables */
  budget: number;
  /** doors that may start in lockdown (the mag-lock capacity) */
  lockdowns: number;
  /** most cameras on the wall at the start */
  wallSlots: number;
}

/** What this match allows: more budget on harder nights, none in the tutorial. */
export function prepLimits(cfg: MatchConfig): PrepLimits {
  const byDiff = { recruit: 10, operator: 8, veteran: 7, elite: 6 } as const;
  return {
    budget: cfg.tutorial ? 0 : byDiff[cfg.difficulty],
    lockdowns: cfg.operator.lockCap,
    wallSlots: 9,
  };
}

export interface PrepCheck {
  ok: boolean;
  cost: number;
  errors: string[];
}

/** Pure validation the planner shows live and the simulation repeats before applying a plan. */
export function checkPrep(plan: PrepPlan, limits: PrepLimits): PrepCheck {
  const errors: string[] = [];
  let cost = 0;
  const counts = new Map<DeployKind, number>();
  for (const d of plan.deploy) {
    const item = DEPLOY_CATALOG.find((c) => c.kind === d.kind);
    if (!item) {
      errors.push(`Unknown equipment: ${String(d.kind)}.`);
      continue;
    }
    cost += item.cost;
    counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
  }
  for (const item of DEPLOY_CATALOG) if ((counts.get(item.kind) ?? 0) > item.max) errors.push(`At most ${item.max} × ${item.name}.`);
  if (cost > limits.budget) errors.push(`Over budget: ${cost} of ${limits.budget} points.`);
  const lockdowns = Object.values(plan.doors).filter((m) => m === "lockdown").length;
  if (lockdowns > limits.lockdowns) errors.push(`Only ${limits.lockdowns} doors can start in lockdown.`);
  if (plan.wall.length > limits.wallSlots) errors.push(`At most ${limits.wallSlots} cameras on the wall.`);
  return { ok: errors.length === 0, cost, errors };
}

export const EMPTY_PREP: PrepPlan = { wall: [], doors: {}, deploy: [] };
