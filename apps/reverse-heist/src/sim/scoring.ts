// Objective evaluation, end-of-match rating, XP and the debrief report.

import type { Replay } from "./replay";
import { DIFFICULTY_TABLE, type ObjectiveCheck } from "./config";
import { describeProfile } from "./crew/memory";
import type { Sim } from "./sim";
import type { CrewRole, Outcome } from "./types";

export interface ObjectiveStatus {
  id: ObjectiveCheck;
  text: string;
  optional: boolean;
  xp: number;
  state: "pending" | "done" | "failed";
  detail: string;
}

function firstEntry(sim: Sim): number | null {
  let best: number | null = null;
  for (const a of sim.criminals()) {
    if (a.enteredAt > 0 && (best === null || a.enteredAt < best)) best = a.enteredAt;
  }
  return best;
}

/** Live (final=false) or end-of-match (final=true) objective status. */
export function evaluateObjectives(sim: Sim, final: boolean): ObjectiveStatus[] {
  const s = sim.stats;
  const crew = sim.criminals();
  const won = sim.outcome ? sim.outcome.winner === "security" : null;
  const end = final || !!sim.outcome;
  return sim.cfg.objectives.map((o) => {
    let state: ObjectiveStatus["state"] = "pending";
    let detail = "";
    switch (o.id) {
      case "protect": {
        const target = sim.cfg.objective.lootTarget;
        detail = sim.cfg.objective.kind === "datacore" ? (s.lootExtracted ? "Database copied out" : "Database secure") : `${s.lootExtracted}/${target} bags out`;
        if (won === true) state = "done";
        else if (won === false || s.lootExtracted >= target) state = "failed";
        break;
      }
      case "identifyAll": {
        const n = crew.filter((a) => a.tagged).length;
        detail = `${n}/${crew.length} tagged`;
        state = n === crew.length ? "done" : end ? "failed" : "pending";
        break;
      }
      case "verifiedCall":
        if (s.policeCalledAt === null) state = end ? "failed" : "pending";
        else state = s.policeVerified ? "done" : "failed";
        detail = s.policeCalledAt === null ? "Not called" : s.policeVerified ? "Verified call" : "Unverified call";
        break;
      case "noStaffHarm": {
        const trapped = Math.round(s.staffTrappedSeconds);
        detail = `${trapped} s trapped`;
        state = s.staffHarmed > 0 || s.staffTrappedSeconds > 20 ? "failed" : end ? "done" : "pending";
        break;
      }
      case "apprehend2":
        detail = `${s.apprehended}/2 detained`;
        state = s.apprehended >= 2 ? "done" : end ? "failed" : "pending";
        break;
      case "apprehendAll":
        detail = `${s.apprehended}/${crew.length} detained`;
        state = s.apprehended >= crew.length ? "done" : end ? "failed" : "pending";
        break;
      case "noFalseId":
        detail = s.falseIds ? `${s.falseIds} false tag${s.falseIds > 1 ? "s" : ""}` : "No false tags";
        state = s.falseIds > 0 ? "failed" : end ? "done" : "pending";
        break;
      case "serverSecure":
        detail = s.serverBreached ? "Server compromised" : "Server secure";
        state = s.serverBreached ? "failed" : end ? "done" : "pending";
        break;
      case "fastDetect": {
        const entry = firstEntry(sim);
        if (entry === null) {
          detail = "No entry yet";
          state = end ? "done" : "pending";
          break;
        }
        const det = s.firstDetectionAt;
        if (det !== null && det - entry <= 45) {
          state = "done";
          detail = `Spotted after ${Math.max(0, Math.round(det - entry))} s`;
        } else if ((det !== null && det - entry > 45) || sim.t - entry > 45) {
          state = "failed";
          detail = det === null ? "Not spotted in time" : `Spotted after ${Math.round(det - entry)} s`;
        } else detail = `${Math.round(45 - (sim.t - entry))} s left`;
        break;
      }
      case "fewAlarms":
        detail = `${s.alarmsTriggered} alarm${s.alarmsTriggered === 1 ? "" : "s"}`;
        state = s.alarmsTriggered > 1 ? "failed" : end ? "done" : "pending";
        break;
      case "keepPower":
        detail = `${Math.round(s.recorderDownSeconds)} s down`;
        state = s.recorderDownSeconds >= 30 ? "failed" : end ? "done" : "pending";
        break;
      case "catchInfiltrator":
        detail = s.infiltratorCaught ? "Detained" : "At large";
        state = s.infiltratorCaught ? "done" : end ? "failed" : "pending";
        break;
      case "noLoopUndetected": {
        const looped = s.camerasLooped;
        detail = looped ? `${Math.min(s.loopsFound, looped)}/${looped} loops found` : "No loops found yet";
        if (looped > 0 && s.loopsFound >= looped) state = end ? "done" : "pending";
        else state = end ? (looped === 0 ? "done" : "failed") : "pending";
        break;
      }
    }
    return { id: o.id, text: o.text, optional: o.optional, xp: o.xp, state, detail };
  });
}

export type Rating = "S" | "A" | "B" | "C" | "D";

export interface CrewReport {
  name: string;
  role: CrewRole;
  status: string;
  tagged: boolean;
  loot: number;
  controller: "ai" | "human";
}

export interface MatchResult {
  outcome: Outcome;
  won: boolean;
  title: string;
  mode: string;
  difficulty: string;
  duration: number;
  rating: Rating;
  score: number;
  xp: number;
  objectives: ObjectiveStatus[];
  detection: {
    firstExposure: number | null;
    firstDetection: number | null;
    firstResponse: number | null;
    avgResponse: number | null;
    detections: number;
    falseIds: number;
    unseenSeconds: number | null;
  };
  security: {
    alarms: number;
    doorsLocked: number;
    overridesUsed: number;
    policeCalledAt: number | null;
    policeVerified: boolean;
    loopsFound: number;
    staffTrappedSeconds: number;
    recorderDownSeconds: number;
  };
  crewOps: {
    camerasExploited: string[];
    systemsDisabled: string[];
    camerasLooped: number;
    camerasObscured: number;
    doorsBreached: number;
    doorsHacked: number;
    robotsDisabled: number;
    lootTaken: number;
    lootExtracted: number;
  };
  crew: CrewReport[];
  apprehended: number;
  escaped: number;
  learned: string[];
  plan: { entry: string; exit: string; reasons: string[] };
  timeline: { t: number; text: string; sev: string }[];
  topFeeds: { id: string; seconds: number }[];
  /** the whole night, for the debrief's replay */
  replay?: Replay;
}

function systemLabel(key: string, sim: Sim): string {
  const [kind, ref] = key.split(":");
  if (kind === "door") return `Door: ${sim.map.doorById.get(ref)?.def.name ?? ref}`;
  if (kind === "power") return `Power: ${ref}`;
  const names: Record<string, string> = {
    vault: "Vault door",
    network: "CCTV network",
    phone: "Phone line",
    fire: "Fire panel",
    generator: "Generator",
  };
  return names[kind] ?? key;
}

export function computeResult(sim: Sim): MatchResult {
  const s = sim.stats;
  const outcome: Outcome = sim.outcome ?? { winner: "security", reason: "held", summary: "Match ended." };
  const won = outcome.winner === "security";
  const objectives = evaluateObjectives(sim, true);
  const crew = sim.criminals();
  const avgResponse = s.responseSamples.length ? s.responseSamples.reduce((a, b) => a + b, 0) / s.responseSamples.length : null;
  const entry = firstEntry(sim);
  const unseen = entry !== null && s.firstDetectionAt !== null ? Math.max(0, s.firstDetectionAt - entry) : null;

  // score: 0..100
  let score = won ? 55 : 10;
  const optional = objectives.filter((o) => o.optional);
  const optDone = optional.filter((o) => o.state === "done").length;
  score += optional.length ? (optDone / optional.length) * 20 : 10;
  score += crew.length ? (s.apprehended / crew.length) * 12 : 0;
  if (unseen !== null) score += Math.max(0, 8 - unseen / 10);
  if (avgResponse !== null) score += Math.max(0, 5 - avgResponse / 4);
  score -= Math.min(10, s.lootTaken * 2);
  score -= Math.min(8, s.falseIds * 4);
  score -= Math.min(8, s.staffTrappedSeconds / 8);
  if (!won) score = Math.min(score, 45);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const rating: Rating = score >= 90 ? "S" : score >= 75 ? "A" : score >= 60 ? "B" : score >= 40 ? "C" : "D";

  let xp = objectives.filter((o) => o.state === "done").reduce((sum, o) => sum + o.xp, 0);
  xp += s.apprehended * 40;
  xp += won ? 0 : 60; // a lost night still teaches something
  xp = Math.round(xp * DIFFICULTY_TABLE[sim.cfg.difficulty].xp);

  const mem = sim.memory;
  const camName = (id: string) => {
    const c = sim.map.cameraById.get(id);
    return c ? `${c.id} ${c.def.name}` : id;
  };
  const summary = sim.crew.summary();
  const timeline = sim.events
    .filter((e) => e.sev === "alert" || e.sev === "critical")
    .slice(-14)
    .map((e) => ({ t: Math.round(e.t), text: e.text, sev: e.sev }));
  const topFeeds = Object.entries(s.feedsViewedSeconds)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, seconds]) => ({ id, seconds: Math.round(seconds) }));

  return {
    outcome,
    won,
    title: sim.cfg.title,
    mode: sim.cfg.mode,
    difficulty: DIFFICULTY_TABLE[sim.cfg.difficulty].label,
    duration: Math.round(sim.endedAt ?? sim.t),
    rating,
    score,
    xp,
    objectives,
    detection: {
      firstExposure: s.firstExposureAt,
      firstDetection: s.firstDetectionAt,
      firstResponse: s.firstResponseAt,
      avgResponse: avgResponse === null ? null : Math.round(avgResponse * 10) / 10,
      detections: s.detections,
      falseIds: s.falseIds,
      unseenSeconds: unseen === null ? null : Math.round(unseen),
    },
    security: {
      alarms: s.alarmsTriggered,
      doorsLocked: s.doorsLocked,
      overridesUsed: s.overridesUsed,
      policeCalledAt: s.policeCalledAt,
      policeVerified: s.policeVerified,
      loopsFound: s.loopsFound,
      staffTrappedSeconds: Math.round(s.staffTrappedSeconds),
      recorderDownSeconds: Math.round(s.recorderDownSeconds),
    },
    crewOps: {
      camerasExploited: [...s.camerasExploited].sort(),
      systemsDisabled: [...s.systemsDisabled].map((k) => systemLabel(k, sim)),
      camerasLooped: s.camerasLooped,
      camerasObscured: s.camerasObscured,
      doorsBreached: s.doorsBreached,
      doorsHacked: s.doorsHacked,
      robotsDisabled: s.robotsDisabled,
      lootTaken: s.lootTaken,
      lootExtracted: s.lootExtracted,
    },
    crew: crew.map((a) => ({
      name: a.name,
      role: a.role!,
      status: a.status,
      tagged: a.tagged,
      loot: a.loot,
      controller: a.controller,
    })),
    apprehended: s.apprehended,
    escaped: s.escaped,
    learned: describeProfile(mem, camName),
    plan: { entry: summary.entry, exit: summary.exit, reasons: summary.reasons },
    timeline,
    replay: sim.replay.build(sim),
    topFeeds,
  };
}
