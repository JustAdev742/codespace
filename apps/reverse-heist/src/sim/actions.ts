// Timed crew actions (hacking readers, breaching doors, cracking the vault...).
// The same rules gate the AI crew and human crew players: actionCheck() is the
// single validator, so a client can never do something the server would not.

import { dist } from "./geom";
import { idx } from "./map/build";
import type { Sim } from "./sim";
import type { ActType, Actor, FrozenActor } from "./state";
import type { FloorId, Pos, PowerZoneId } from "./types";
import { POWER_ZONES } from "./map/defs";
import { decoyTampered, doorDelayMul, noteReinforcementTested } from "./prep";

export interface ActSpec {
  type: ActType;
  ref: string;
  arg?: string;
}

export type ActCheck = { ok: true; dur: number; at: Pos; label: string } | { ok: false; reason: string };

export const ACT_LABEL: Record<ActType, string> = {
  hack: "Hack reader",
  breach: "Breach",
  badge: "Swipe badge",
  crackVault: "Crack vault",
  grabLoot: "Bag cash",
  cutPower: "Cut power",
  sabotagePanel: "Sabotage breakers",
  tap: "Tap CCTV network",
  cutPhone: "Cut phone line",
  crackSafe: "Crack safe",
  download: "Copy database",
  pullFire: "Pull fire alarm",
  loopCam: "Loop camera",
  sprayCam: "Blind camera",
  disableRobot: "Tip robot",
  sabotageGen: "Sabotage generator",
  noise: "Throw noisemaker",
  forceHatch: "Force elevator hatch",
  hide: "Hold still",
};

function skillMul(sim: Sim, a: Actor): number {
  return a.controller === "ai" ? sim.cfg.ai.skill : 1;
}

function nearDoor(sim: Sim, a: Actor, di: number): boolean {
  const d = sim.map.doors[di];
  if (d.floor !== a.f) return false;
  for (const ti of d.tiles) {
    const x = (ti % sim.map.W) + 0.5;
    const y = Math.floor(ti / sim.map.W) + 0.5;
    if (dist(a.x, a.y, x, y) <= 1.6) return true;
  }
  return false;
}

function atInteract(sim: Sim, a: Actor, id: string): boolean {
  const it = sim.map.interactById.get(id);
  if (!it || it.floor !== a.f) return false;
  const here = idx(Math.floor(a.x), Math.floor(a.y));
  if (it.access.includes(here)) return true;
  return it.access.some((ti) => dist(a.x, a.y, (ti % sim.map.W) + 0.5, Math.floor(ti / sim.map.W) + 0.5) <= 1.1);
}

export function actionCheck(sim: Sim, a: Actor, spec: ActSpec): ActCheck {
  if (a.kind !== "criminal" || a.status !== "active") return { ok: false, reason: "Not active." };
  if (a.transit && spec.type !== "forceHatch") return { ok: false, reason: "In transit." };
  if (a.action) return { ok: false, reason: "Already busy." };
  const tech = a.role === "technician";
  const sk = skillMul(sim, a);
  const here: Pos = { f: a.f, x: a.x, y: a.y };
  const label = ACT_LABEL[spec.type];
  const doorIdx = () => sim.map.doorById.get(spec.ref)?.index ?? -1;

  switch (spec.type) {
    case "hack":
    case "breach":
    case "badge": {
      const di = doorIdx();
      if (di < 0) return { ok: false, reason: "No such door." };
      const def = sim.map.doors[di].def;
      if (!nearDoor(sim, a, di)) return { ok: false, reason: "Get next to the door." };
      if (def.kind === "vault") return { ok: false, reason: "The vault door must be cracked." };
      if (!sim.doorLocked(di) && spec.type !== "breach") return { ok: false, reason: "Already unlocked." };
      if (spec.type === "badge") {
        if (!a.badge) return { ok: false, reason: "No badge." };
        if (def.kind === "shutter") return { ok: false, reason: "Shutters ignore badges." };
        return { ok: true, dur: 1, at: here, label };
      }
      if (spec.type === "hack") {
        if (!tech) return { ok: false, reason: "Only the technician can hack readers." };
        if (def.kind === "shutter") return { ok: false, reason: "Shutters have no reader." };
        const ds = sim.doors[di];
        const base = (ds.mode === "lockdown" ? 10 : 6) + (def.kind === "exterior" || def.kind === "garage" ? 2 : 0);
        return { ok: true, dur: base * sk * doorDelayMul(sim, def.id), at: here, label };
      }
      if (sim.doors[di].forced || (def.kind !== "shutter" && !sim.doorLocked(di))) return { ok: false, reason: "Nothing to breach." };
      if (def.kind === "shutter" && !sim.doors[di].down) return { ok: false, reason: "Shutter is up." };
      const base = def.kind === "shutter" ? 40 : def.kind === "garage" ? 20 : 16;
      return { ok: true, dur: base * (0.6 + 0.4 * sk) * doorDelayMul(sim, def.id), at: here, label };
    }
    case "crackVault": {
      const di = sim.map.doorById.get("v_vault")!.index;
      if (!nearDoor(sim, a, di) || sim.roomOf(a)?.id === sim.map.vault.room) return { ok: false, reason: "Get to the vault door." };
      if (sim.doors[di].vaultOpen) return { ok: false, reason: "Vault is open." };
      if (sim.doors[di].closingAt) return { ok: false, reason: "Door is closing." };
      const vmul = doorDelayMul(sim, sim.map.doors[di].id);
      if (a.keycard) return { ok: true, dur: 10 * vmul, at: here, label: "Override with keycard" };
      if (tech) return { ok: true, dur: 40 * sk * vmul, at: here, label };
      if ((a.equipment.drill ?? 0) > 0) return { ok: true, dur: 75 * (0.7 + 0.3 * sk) * vmul, at: here, label: "Drill vault" };
      return { ok: false, reason: "Needs the technician, a drill or the manager's keycard." };
    }
    case "grabLoot": {
      if ((sim.loot[spec.ref] ?? 0) <= 0) return { ok: false, reason: "Empty." };
      if (!sim.doors[sim.map.doorById.get("v_vault")!.index].vaultOpen && sim.roomOf(a)?.id !== sim.map.vault.room)
        return { ok: false, reason: "Vault is closed." };
      if (!atInteract(sim, a, spec.ref)) return { ok: false, reason: "Get to the cash cart." };
      if (a.loot >= a.capacity || a.drive) return { ok: false, reason: "Hands full." };
      return { ok: true, dur: 5, at: here, label };
    }
    case "cutPower":
    case "sabotagePanel": {
      if (!atInteract(sim, a, "panel")) return { ok: false, reason: "Get to the breaker panel." };
      const z = spec.arg as PowerZoneId;
      if (!POWER_ZONES.some((p) => p.id === z)) return { ok: false, reason: "Pick a zone." };
      if (spec.type === "sabotagePanel") {
        if (!tech) return { ok: false, reason: "Technician only." };
        if (sim.zones[z].sabotaged) return { ok: false, reason: "Already sabotaged." };
        return { ok: true, dur: 8 * sk, at: here, label };
      }
      if (!sim.zones[z].grid) return { ok: false, reason: "Already off." };
      return { ok: true, dur: (tech ? 4 : 8) * sk, at: here, label };
    }
    case "tap": {
      if (!tech) return { ok: false, reason: "Technician only." };
      if ((a.equipment.tap ?? 0) <= 0) return { ok: false, reason: "No tap device." };
      if (sim.network.tapped) return { ok: false, reason: "Already tapped." };
      if (!atInteract(sim, a, "nvr")) return { ok: false, reason: "Get to the CCTV recorder." };
      return { ok: true, dur: 8 * sk, at: here, label };
    }
    case "cutPhone": {
      if (!sim.comms.phone) return { ok: false, reason: "Line already dead." };
      if (!atInteract(sim, a, "telecom")) return { ok: false, reason: "Get to the telecom panel." };
      return { ok: true, dur: (tech ? 5 : 10) * sk, at: here, label };
    }
    case "crackSafe": {
      if (sim.safeOpen) return { ok: false, reason: "Safe is empty." };
      if (!atInteract(sim, a, "safe")) return { ok: false, reason: "Get to the safe." };
      return { ok: true, dur: (tech ? 12 : 24) * sk, at: here, label };
    }
    case "download": {
      if (sim.datacoreTaken) return { ok: false, reason: "Already copied." };
      if (!atInteract(sim, a, "datacore")) return { ok: false, reason: "Get to the data core." };
      if (a.loot > 0) return { ok: false, reason: "Hands full." };
      return { ok: true, dur: (tech ? 22 : 45) * sk, at: here, label };
    }
    case "pullFire": {
      if (sim.fire.active) return { ok: false, reason: "Alarm already sounding." };
      if (!atInteract(sim, a, spec.ref)) return { ok: false, reason: "Get to the pull station." };
      return { ok: true, dur: 1.5, at: here, label };
    }
    case "loopCam": {
      if (!tech) return { ok: false, reason: "Technician only." };
      if ((a.equipment.loop ?? 0) <= 0) return { ok: false, reason: "No loop devices left." };
      const cam = sim.camById(spec.ref);
      if (!cam) return { ok: false, reason: "No such camera." };
      const decoy = cam.index >= sim.map.cameras.length;
      const cs = sim.cams[cam.index];
      if (cs && (cs.looped || cs.status === "obscured")) return { ok: false, reason: "Already handled." };
      const remote = !decoy && sim.network.tapped && atInteract(sim, a, "nvr");
      if (!remote && !(a.f === cam.floor && dist(a.x, a.y, cam.x, cam.y) <= 1.9))
        return { ok: false, reason: "Get under the camera (or use the tapped recorder)." };
      return { ok: true, dur: (remote ? 4 : 6) * sk, at: here, label };
    }
    case "sprayCam": {
      const cam = sim.camById(spec.ref);
      if (!cam) return { ok: false, reason: "No such camera." };
      if (sim.cams[cam.index]?.status === "obscured") return { ok: false, reason: "Already blind." };
      if (!(a.f === cam.floor && dist(a.x, a.y, cam.x, cam.y) <= 1.9)) return { ok: false, reason: "Get under the camera." };
      return { ok: true, dur: 2.5, at: here, label };
    }
    case "disableRobot": {
      const r = sim.actorById.get(spec.ref);
      if (!r || r.kind !== "robot" || r.status !== "active") return { ok: false, reason: "No working robot." };
      if (r.f !== a.f || dist(a.x, a.y, r.x, r.y) > 1.7) return { ok: false, reason: "Get next to the robot." };
      return { ok: true, dur: 3, at: here, label };
    }
    case "sabotageGen": {
      if (sim.gen.sabotaged) return { ok: false, reason: "Already sabotaged." };
      if (!atInteract(sim, a, "generator")) return { ok: false, reason: "Get to the generator." };
      return { ok: true, dur: 7 * sk, at: here, label };
    }
    case "noise": {
      if ((a.equipment.noisemaker ?? 0) <= 0) return { ok: false, reason: "No noisemakers." };
      const p = parsePos(spec.arg);
      if (!p || p.f !== a.f) return { ok: false, reason: "Pick a spot on this floor." };
      if (dist(a.x, a.y, p.x, p.y) > 7.5) return { ok: false, reason: "Too far to throw." };
      if (!sim.los(a.f, a.x, a.y, p.x, p.y)) return { ok: false, reason: "No clear throw." };
      return { ok: true, dur: 1, at: p, label };
    }
    case "forceHatch": {
      if (!a.transit || a.transit.kind !== "elevator") return { ok: false, reason: "Not stuck in the lift." };
      return { ok: true, dur: 20, at: here, label };
    }
    case "hide":
      return { ok: true, dur: 3, at: here, label };
  }
}

export function parsePos(s?: string): Pos | null {
  if (!s) return null;
  const [f, x, y] = s.split(",").map(Number);
  if (![f, x, y].every(Number.isFinite) || (f !== 0 && f !== 1)) return null;
  return { f: f as FloorId, x, y };
}

export function startAction(sim: Sim, a: Actor, spec: ActSpec): ActCheck {
  const chk = actionCheck(sim, a, spec);
  if (!chk.ok) return chk;
  sim.stop(a);
  a.action = { type: spec.type, ref: spec.ref, arg: spec.arg, t0: sim.t, dur: chk.dur, at: chk.at };
  a.noise = spec.type === "breach" ? 1 : spec.type === "crackVault" && !a.keycard && a.role !== "technician" ? 0.9 : 0.12;
  const door = sim.map.doorById.get(spec.ref);
  if ((spec.type === "breach" || spec.type === "hack") && door) noteReinforcementTested(sim, door.id);
  if (spec.type === "crackVault") for (const d of sim.map.doors) if (d.def.kind === "vault" && sim.doors[d.index].progress < 1) noteReinforcementTested(sim, d.id);
  if (spec.type === "breach" && door) {
    sim.addContact({ f: door.floor, x: door.cx, y: door.cy }, "Vibration sensor");
    sim.emit("alert", "door", `Forced entry in progress: ${door.def.name}`, { door: door.id, at: { f: door.floor, x: door.cx, y: door.cy } });
  }
  if (spec.type === "crackVault" && a.noise > 0.5) {
    sim.addContact(chk.at, "Seismic sensor");
    sim.emit("alert", "door", "Seismic sensors: drilling at the vault door.", { door: "v_vault", at: chk.at });
  }
  return chk;
}

export function updateActions(sim: Sim, dt: number) {
  for (const a of sim.actors) {
    const act = a.action;
    if (!act) continue;
    if (a.status !== "active") {
      a.action = null;
      continue;
    }
    if (act.type === "breach" || act.type === "crackVault") {
      const door = sim.map.doorById.get(act.type === "crackVault" ? "v_vault" : act.ref)!;
      const ds = sim.doors[door.index];
      const before = ds.progress;
      ds.progress = Math.min(1, ds.progress + dt / act.dur);
      a.noise = act.type === "breach" || a.noise > 0.5 ? Math.max(a.noise, 0.9) : 0.12;
      if (act.type === "crackVault" && before < 0.5 && ds.progress >= 0.5 && a.noise < 0.5) {
        sim.addContact(act.at, "Vault tamper");
        sim.emit("alert", "door", "Vault lock tamper detected.", { door: door.id, at: act.at });
      }
      if (ds.progress >= 1) complete(sim, a);
      continue;
    }
    if (act.type === "download") {
      const half = act.t0 + act.dur / 2;
      if (sim.t - dt < half && sim.t >= half)
        sim.emit("warn", "network", "Unusual data transfer from the Server Room core.", { at: act.at });
    }
    if (sim.t - act.t0 >= act.dur) complete(sim, a);
  }
}

function freezeFrame(sim: Sim, ci: number): FrozenActor[] {
  return sim.cams[ci].sees
    .map((id) => sim.actorById.get(id)!)
    .filter((o) => o.kind !== "criminal")
    .map((o) => ({ id: o.id, f: o.f, x: o.x, y: o.y, facing: o.facing, look: o.look, moving: false, flashlight: o.flashlight }));
}

function complete(sim: Sim, a: Actor) {
  const act = a.action!;
  a.action = null;
  a.noise = 0;
  const door = sim.map.doorById.get(act.ref);
  const t = sim.t;
  switch (act.type) {
    case "hack": {
      const ds = sim.doors[door!.index];
      ds.hackedUntil = t + 12;
      sim.stats.doorsHacked++;
      sim.emit("notice", "access", `Reader diagnostic mode: ${door!.def.name}. Lock released.`, {
        door: door!.id,
        at: { f: door!.floor, x: door!.cx, y: door!.cy },
      });
      break;
    }
    case "breach": {
      const ds = sim.doors[door!.index];
      ds.forced = true;
      ds.down = false;
      ds.progress = 1;
      sim.stats.doorsBreached++;
      sim.stats.systemsDisabled.add(`door:${door!.id}`);
      sim.emit("alert", "door", `Door forced open: ${door!.def.name}`, { door: door!.id, at: { f: door!.floor, x: door!.cx, y: door!.cy } });
      break;
    }
    case "badge": {
      const di = door!.index;
      const b = a.badge ? sim.badges.get(a.badge) : null;
      if (!b || b.revoked) {
        const at = { f: door!.floor, x: door!.cx, y: door!.cy };
        sim.addContact(at, "Revoked badge", a.id);
        sim.emit("alert", "access", `Revoked badge presented: ${a.badge} at ${door!.def.name}`, { door: door!.id, at, actor: a.id });
        (a.mind as { badgeFailed?: boolean }).badgeFailed = true;
      } else if (sim.doors[di].mode === "lockdown") {
        sim.emit("notice", "access", `Access denied (lockdown): ${b.owner} (${b.id}) at ${door!.def.name}`, { door: door!.id });
        (a.mind as { badgeFailed?: boolean }).badgeFailed = true;
      } else {
        sim.doors[di].grantUntil = t + 4;
        sim.logBadge(b.id, di, a);
      }
      break;
    }
    case "crackVault": {
      const ds = sim.doors[sim.map.doorById.get("v_vault")!.index];
      ds.vaultOpen = true;
      ds.closingAt = 0;
      ds.changedAt = t;
      sim.stats.systemsDisabled.add("vault");
      sim.emit("critical", "door", "VAULT DOOR OPEN.", { door: "v_vault", at: act.at });
      sim.radio(a.name, "Vault's open. Bag it up.");
      break;
    }
    case "grabLoot": {
      sim.loot[act.ref] = 0;
      a.loot++;
      sim.stats.lootTaken++;
      break;
    }
    case "cutPower":
    case "sabotagePanel": {
      const z = act.arg as PowerZoneId;
      const zs = sim.zones[z];
      zs.grid = false;
      zs.changedAt = t;
      zs.restoreAt = 0;
      if (act.type === "sabotagePanel") zs.sabotaged = true;
      sim.stats.systemsDisabled.add(`power:${z}`);
      sim.emit("alert", "power", `Power failure: ${sim.map.zoneName.power[z]}. Mag-locks there have released.`);
      sim.radio(a.name, `Power's down in ${sim.map.zoneName.power[z]}.`);
      break;
    }
    case "tap": {
      a.equipment.tap = (a.equipment.tap ?? 1) - 1;
      sim.network.tapped = true;
      sim.network.tappedAt = t;
      sim.network.anomalyAt = t + 25;
      sim.stats.systemsDisabled.add("network");
      sim.stats.serverBreached = true;
      sim.radio(a.name, "We're on their camera network. I can see what they're watching.");
      break;
    }
    case "cutPhone": {
      sim.comms.phone = false;
      sim.stats.systemsDisabled.add("phone");
      sim.emit("warn", "comms", "Phone line fault: no dial tone.");
      break;
    }
    case "crackSafe": {
      sim.safeOpen = true;
      a.keycard = true;
      sim.radio(a.name, "Got the manager's vault keycard.");
      break;
    }
    case "download": {
      sim.datacoreTaken = true;
      a.drive = true;
      sim.stats.serverBreached = true;
      sim.radio(a.name, "Database copied. Moving out.");
      break;
    }
    case "pullFire": {
      sim.fire = { active: true, since: t, until: t + 45, source: sim.place(a) };
      sim.stats.systemsDisabled.add("fire");
      for (const d of sim.doors) d.down = false;
      sim.emit("critical", "fire", `FIRE ALARM: pull station in ${sim.place(a)}. Doors released, shutters raised by fire code.`, {
        at: { f: a.f, x: a.x, y: a.y },
      });
      break;
    }
    case "loopCam": {
      const cam = sim.camById(act.ref)!;
      if (cam.index >= sim.map.cameras.length) {
        decoyTampered(sim, a, cam, "loop");
        break;
      }
      const cs = sim.cams[cam.index];
      cs.looped = true;
      cs.loopedAt = t;
      cs.frozen = freezeFrame(sim, cam.index);
      cs.frozenLights = Array.from(sim.lightLevel);
      a.equipment.loop = (a.equipment.loop ?? 1) - 1;
      sim.stats.camerasLooped++;
      sim.stats.camerasExploited.add(cam.id);
      sim.crew.onCameraHandled(cam.id, "looped");
      break;
    }
    case "sprayCam": {
      const cam = sim.camById(act.ref)!;
      if (cam.index >= sim.map.cameras.length) {
        decoyTampered(sim, a, cam, "spray");
        break;
      }
      sim.cams[cam.index].status = "obscured";
      sim.stats.camerasObscured++;
      sim.stats.camerasExploited.add(cam.id);
      const at = { f: cam.floor, x: cam.x, y: cam.y };
      sim.addContact(at, `Tamper ${cam.id}`);
      sim.emit("alert", "camera", `Camera tamper: ${cam.id} ${cam.def.name} obscured.`, { cam: cam.id, at });
      sim.crew.onCameraHandled(cam.id, "obscured");
      break;
    }
    case "disableRobot": {
      const r = sim.actorById.get(act.ref)!;
      r.status = "offline";
      sim.stop(r);
      sim.stats.robotsDisabled++;
      const at = { f: r.f, x: r.x, y: r.y };
      sim.addContact(at, `${r.id} tilt`);
      sim.emit("alert", "robot", `${r.name} tilt alarm in ${sim.place(r)}. Unit offline.`, { at });
      break;
    }
    case "sabotageGen": {
      const wasRunning = sim.gen.state === "running";
      sim.gen.sabotaged = true;
      sim.gen.state = "off";
      sim.stats.systemsDisabled.add("generator");
      if (wasRunning) sim.emit("alert", "power", "Generator shutdown: fault in the Generator Room.");
      break;
    }
    case "noise": {
      a.equipment.noisemaker = (a.equipment.noisemaker ?? 1) - 1;
      const p = act.at;
      const room = sim.roomOf(p);
      sim.addContact(p, "Acoustic sensor");
      sim.emit("warn", "motion", `Acoustic sensor: loud impact in ${room ? room.name : sim.place(p)}.`, { at: p });
      break;
    }
    case "forceHatch": {
      if (a.transit) {
        a.f = a.transit.from.f;
        a.x = a.transit.from.x + 0.5;
        a.y = a.transit.from.y + 0.5;
        a.transit = null;
        sim.stop(a);
      }
      break;
    }
    case "hide":
      break;
  }
  sim.crew.onActionDone(a, act.type, act.ref);
}

/** Contextual actions a crew member could start right now (human crew UI). */
export function availableActions(sim: Sim, a: Actor): (ActSpec & { label: string; dur: number })[] {
  if (a.kind !== "criminal" || a.status !== "active") return [];
  const out: (ActSpec & { label: string; dur: number })[] = [];
  const tryAdd = (spec: ActSpec) => {
    const c = actionCheck(sim, a, spec);
    if (c.ok) out.push({ ...spec, label: c.label, dur: c.dur });
  };
  for (const d of sim.map.doors) {
    if (d.floor !== a.f || !nearDoor(sim, a, d.index)) continue;
    tryAdd({ type: "badge", ref: d.id });
    tryAdd({ type: "hack", ref: d.id });
    tryAdd({ type: "breach", ref: d.id });
  }
  tryAdd({ type: "crackVault", ref: "v_vault" });
  for (const it of sim.map.interacts) {
    if (it.floor !== a.f || !atInteract(sim, a, it.id)) continue;
    if (it.kind === "loot") tryAdd({ type: "grabLoot", ref: it.id });
    if (it.kind === "panel") {
      for (const z of POWER_ZONES) {
        tryAdd({ type: "cutPower", ref: "panel", arg: z.id });
      }
      for (const z of POWER_ZONES) tryAdd({ type: "sabotagePanel", ref: "panel", arg: z.id });
    }
    if (it.kind === "nvr") {
      tryAdd({ type: "tap", ref: "nvr" });
      if (sim.network.tapped) for (const c of sim.map.cameras) tryAdd({ type: "loopCam", ref: c.id });
    }
    if (it.kind === "telecom") tryAdd({ type: "cutPhone", ref: "telecom" });
    if (it.kind === "safe") tryAdd({ type: "crackSafe", ref: "safe" });
    if (it.kind === "datacore") tryAdd({ type: "download", ref: "datacore" });
    if (it.kind === "pull") tryAdd({ type: "pullFire", ref: it.id });
    if (it.kind === "generator") tryAdd({ type: "sabotageGen", ref: "generator" });
  }
  for (const c of sim.map.cameras) {
    if (c.floor !== a.f || dist(a.x, a.y, c.x, c.y) > 1.9) continue;
    tryAdd({ type: "loopCam", ref: c.id });
    tryAdd({ type: "sprayCam", ref: c.id });
  }
  for (const r of sim.actors) if (r.kind === "robot") tryAdd({ type: "disableRobot", ref: r.id });
  tryAdd({ type: "forceHatch", ref: "elevator" });
  // de-duplicate loop entries
  const seen = new Set<string>();
  return out.filter((s) => {
    const k = `${s.type}:${s.ref}:${s.arg ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
