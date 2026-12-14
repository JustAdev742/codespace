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

/** Points the night earned on top of the objectives, each with the reason in plain words. */
export interface Bonus {
  id: string;
  text: string;
  points: number;
}

/** One line of the night's story for the debrief: what happened, when, and whether it went your way. */
export interface Moment {
  t: number;
  text: string;
  tone: "good" | "bad" | "note";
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
  /** extra points the night earned (catching someone with the take, a verified call, saving the night late, the pre-shift plan paying off) */
  bonuses?: Bonus[];
  /** the night as a short list of turning points, oldest first */
  moments?: Moment[];
  /** what to try next time, drawn from how this night actually went */
  lessons?: string[];
  /** how the crew worked tonight */
  crewStyle?: { id: string; label: string; blurb: string };
  /** random events that came up during the night */
  nightEvents?: { t: number; text: string }[];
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
  const bonuses = earnedBonuses(sim, won);
  score += Math.min(12, bonuses.reduce((sum, b) => sum + b.points, 0));
  if (!won) score = Math.min(score, 45);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const rating: Rating = score >= 90 ? "S" : score >= 75 ? "A" : score >= 60 ? "B" : score >= 40 ? "C" : "D";

  let xp = objectives.filter((o) => o.state === "done").reduce((sum, o) => sum + o.xp, 0);
  xp += s.apprehended * 40;
  xp += won ? 0 : 60; // a lost night still teaches something
  xp += bonuses.reduce((sum, b) => sum + b.points, 0) * 3;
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
    bonuses,
    moments: nightMoments(sim, won),
    lessons: lessonsFor(sim, won),
    crewStyle: { id: sim.crew.style.id, label: sim.crew.style.label, blurb: sim.crew.style.blurb },
    nightEvents: sim.nightEvents ? sim.nightEvents.log.map((l) => ({ t: Math.round(l.t), text: l.text })) : [],
  };
}

/**
 * Reasons to score a night higher than its objectives say. None of them can be earned by luck alone, and
 * together they are capped, so a good night stays good and a bad one cannot be rescued by trinkets.
 */
export function earnedBonuses(sim: Sim, won: boolean): Bonus[] {
  const s = sim.stats;
  const out: Bonus[] = [];
  if (s.caughtWithLoot > 0) out.push({ id: "caughtWithTake", text: `Caught ${s.caughtWithLoot === 1 ? "an intruder" : `${s.caughtWithLoot} intruders`} with the take in hand`, points: Math.min(6, 3 * s.caughtWithLoot) });
  if (won && s.policeVerified) out.push({ id: "verifiedCall", text: "Called the police on a verified tag, so they came sooner", points: 3 });
  if (won && (sim.crew.vaultOpenedAt !== null || s.lootTaken > 0) && s.lootExtracted < sim.cfg.objective.lootTarget)
    out.push({ id: "savedLate", text: sim.crew.vaultOpenedAt !== null ? "Kept the crew in the building after the vault was open" : "Got the bags back before they reached the street", points: 5 });
  if (won && s.decoysWasted > 0) out.push({ id: "decoyWorked", text: `A decoy camera cost the crew ${s.decoysWasted === 1 ? "kit and time" : `kit and time ${s.decoysWasted} times`}`, points: Math.min(4, 2 * s.decoysWasted) });
  if (won && s.matHits > 0) out.push({ id: "matCaught", text: "A pressure mat pinpointed someone before the cameras did", points: 2 });
  if (won && s.reinforceHeld > 0) out.push({ id: "plateHeld", text: "A reinforced door slowed the crew", points: 2 });
  if (won && s.eventsRun >= 2) out.push({ id: "weathered", text: `Held the building through ${s.eventsRun} night events`, points: 2 });
  // the quiet way to win: someone in custody and a crew that never changed its plan because of the desk
  const crew = sim.crew;
  if (won && s.apprehended > 0 && sim.criminals().some((c) => c.controller === "ai") && crew.readPeak < 0.6 && crew.stance === "normal" && crew.metrics.groundings === 0)
    out.push({ id: "unseenHand", text: "The crew never worked out anyone was watching", points: 5 });
  return out;
}

function nightMoments(sim: Sim, won: boolean): Moment[] {
  const s = sim.stats;
  const m: Moment[] = [];
  const add = (t: number | null, text: string, tone: Moment["tone"]) => {
    if (t !== null && isFinite(t)) m.push({ t: Math.round(t), text, tone });
  };
  const entry = firstEntry(sim);
  add(entry, "The first intruder came in", "note");
  add(s.firstExposureAt, "The first intruder walked into a camera's view", "note");
  if (s.firstDetectionAt !== null) {
    const after = entry !== null ? Math.round(s.firstDetectionAt - entry) : null;
    // spotted on an outside camera before anyone got in is the best case, not "0 s after"
    const text = after === null ? "Identified on camera" : after <= 0 ? "Identified on camera before they got inside" : `Identified on camera, ${after} s after they came in`;
    add(s.firstDetectionAt, text, after !== null && after <= 45 ? "good" : "note");
  }
  if (s.policeCalledAt !== null) add(s.policeCalledAt, s.policeVerified ? "Police called on a verified tag" : "Police called without a tag, so a slower response", s.policeVerified ? "good" : "bad");
  for (const l of sim.nightEvents?.log ?? []) add(l.t, l.text, "note");
  const crew = sim.crew;
  for (const line of crew.log) {
    const at = /^(\d\d):(\d\d):(\d\d) (.*)$/.exec(line);
    if (!at) continue;
    const t = (Number(at[1]) * 3600 + Number(at[2]) * 60 + Number(at[3])) - (2 * 3600 + 17 * 60);
    const text = at[4];
    if (text.startsWith("feint landed")) add(t, "A diversion on the far side drew your eyes while the crew moved through the watched stretch", "bad");
    else if (text.includes("lying low")) add(t, "The crew saw you reacting and went to ground", "note");
    else if (text.includes("dropped the take")) add(t, "A crew member dropped the bags to get away from the police", "good");
    else if (text.includes("turned out to be a decoy")) add(t, "The crew found out a camera was a decoy, after spending time on it", "good");
    else if (text.startsWith("no time for")) add(t, "The crew dropped preparation to beat the police clock", "note");
  }
  add(crew.vaultOpenedAt, "The vault door opened", "bad");
  if (s.lootExtracted > 0) add(sim.endedAt ?? sim.t, `${s.lootExtracted} bag${s.lootExtracted === 1 ? "" : "s"} got out`, "bad");
  if (s.apprehended > 0) add(sim.endedAt ?? sim.t, `${s.apprehended} intruder${s.apprehended === 1 ? "" : "s"} detained${s.caughtWithLoot ? `, ${s.caughtWithLoot} with the take` : ""}`, "good");
  add(sim.endedAt ?? sim.t, won ? "You held the building" : "The crew got away with the take", won ? "good" : "bad");
  return m.sort((a, b) => a.t - b.t).slice(0, 14);
}

function lessonsFor(sim: Sim, won: boolean): string[] {
  const s = sim.stats;
  const out: string[] = [];
  const entry = firstEntry(sim);
  const style = sim.crew.style;
  if (entry !== null && s.firstDetectionAt === null) out.push("Nobody was ever tagged. Keep feeds on the entrances and the way to the vault, and tag anyone who is not staff.");
  else if (entry !== null && s.firstDetectionAt !== null && s.firstDetectionAt - entry > 60)
    out.push(`They were inside for ${Math.round(s.firstDetectionAt - entry)} s before anyone was tagged. Put the cameras on the approaches first and rotate the rest.`);
  if (s.policeCalledAt === null) out.push("The police were never called. Dispatch takes minutes, so call as soon as you have tagged someone.");
  else if (!s.policeVerified) out.push("The call went out without a tag, which slows dispatch by half. Tag a suspect first, then call.");
  else if (s.firstDetectionAt !== null && s.policeCalledAt - s.firstDetectionAt > 25)
    out.push(`The call came ${Math.round(s.policeCalledAt - s.firstDetectionAt)} s after the first tag. Call straight away: the crew races the clock.`);
  if (s.camerasLooped > s.loopsFound) out.push(`${s.camerasLooped} camera${s.camerasLooped === 1 ? " was" : "s were"} looped and ${s.loopsFound} found. If a tracked person vanishes in front of a live camera, reboot that feed or the recorder.`);
  if (sim.stats.systemsDisabled.has("phone") && !sim.comms.phone && sim.comms.radio === "standby") out.push("They cut the phone line and the backup radio was never brought up. It takes 18 s to warm up, so start it early.");
  if (!won && sim.crew.vaultOpenedAt !== null && sim.cfg.systems.includes("vaultlock")) out.push("The vault was open for a while. The vault time lock closes it with the crew inside, and costs an override charge.");
  if (s.doorsBreached > 2) out.push(`They forced ${s.doorsBreached} doors. Lock the stairwells and the vault approach before they reach them, and keep a robot on the approach.`);
  const tips: Record<string, string> = {
    ghosts: "This crew was patient and quiet. They stay off camera, loop what they cannot avoid and go round locked doors. Watch the quiet corridors, not only the vault.",
    smash: "This crew was fast and loud. They break doors and set off a diversion for cover. Lock the stairwells early and do not let an alarm somewhere else pull your eyes off the vault.",
    insider: "This crew relied on badges. Revoke the badge you see misused, and tag anyone loitering at a reader or opening doors for others.",
    balanced: "",
  };
  if (tips[style.id]) out.push(tips[style.id]);
  return out.slice(0, 5);
}
