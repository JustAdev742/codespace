// Security operator commands. The single entry point for every control on the
// workstation, used by the single-player client directly and by the server for
// multiplayer. Each command is validated against the mission's enabled systems,
// resources, cooldowns and building power before it changes anything.

import { ALARM_ZONES, POWER_ZONES } from "./map/defs";
import { DEG, clamp } from "./geom";
import { feedLive, feedSees, tagActor } from "./detection";
import { commandRobot, type RobotMind } from "./npc";
import type { Sim } from "./sim";
import type { AlarmZoneId, CameraMode, DoorMode, FloorId, PowerZoneId, SystemId } from "./types";

export type OpCommand =
  | { type: "view"; cams: string[]; focus: string | null; modes?: Record<string, CameraMode> }
  | { type: "camMode"; cam: string; mode: CameraMode }
  | { type: "pan"; cam: string; yaw: number }
  | { type: "reboot"; cam: string }
  | { type: "tag"; feed: string; actor: string }
  | { type: "untag"; actor: string }
  | { type: "door"; door: string; mode: DoorMode }
  | { type: "shutter"; door: string; down: boolean }
  | { type: "light"; light: string; on: boolean }
  | { type: "flicker"; light: string }
  | { type: "emergencyLights"; on: boolean }
  | { type: "alarm"; zone: AlarmZoneId }
  | { type: "robot"; robot: string; order: "goto" | "block" | "dock" | "patrol" | "horn"; f?: FloorId; x?: number; y?: number }
  | { type: "power"; zone: PowerZoneId; on: boolean }
  | { type: "generator"; on: boolean }
  | { type: "sensor"; sensor: string; armed: boolean }
  | { type: "vent"; vent: string; open: boolean }
  | { type: "elevator"; locked?: boolean; halted?: boolean }
  | { type: "radio" }
  | { type: "jam" }
  | { type: "police" }
  | { type: "policeTarget"; f: FloorId; x: number; y: number }
  | { type: "nvrReboot" }
  | { type: "fireOverride" }
  | { type: "badge"; badge: string; revoked: boolean }
  | { type: "vaultLock" };

export type OpResult = { ok: true; msg?: string } | { ok: false; error: string };

const OK = (msg?: string): OpResult => ({ ok: true, msg });
const ERR = (error: string): OpResult => ({ ok: false, error });

const SYSTEM_OF: Partial<Record<OpCommand["type"], SystemId>> = {
  pan: "ptz",
  door: "doors",
  shutter: "shutters",
  light: "lights",
  flicker: "lights",
  emergencyLights: "lights",
  alarm: "alarms",
  robot: "robots",
  power: "power",
  generator: "generator",
  sensor: "sensors",
  vent: "vents",
  elevator: "elevator",
  radio: "comms",
  jam: "comms",
  police: "police",
  policeTarget: "police",
  nvrReboot: "network",
  fireOverride: "fire",
  badge: "badges",
  vaultLock: "vaultlock",
  reboot: "cameras",
};

export const SYSTEM_LABEL: Record<SystemId, string> = {
  cameras: "CCTV",
  ptz: "Camera pan",
  doors: "Mag-locks",
  lights: "Lighting",
  alarms: "Zone alarms",
  police: "Police dispatch",
  robots: "Cleaning robots",
  power: "Power distribution",
  generator: "Generator",
  sensors: "Motion sensors",
  vents: "Vent dampers",
  elevator: "Elevator",
  shutters: "Security shutters",
  comms: "Communications",
  fire: "Fire panel",
  network: "CCTV network",
  badges: "Badge access",
  vaultlock: "Vault time lock",
};

function spendOverride(sim: Sim): boolean {
  if (sim.res.overrides <= 0) return false;
  sim.res.overrides--;
  sim.stats.overridesUsed++;
  return true;
}

export function applyOp(sim: Sim, cmd: OpCommand): OpResult {
  if (sim.outcome) return ERR("The shift is over.");
  const sys = SYSTEM_OF[cmd.type];
  if (sys && !sim.cfg.systems.includes(sys)) return ERR(`${SYSTEM_LABEL[sys]} is not available on this mission.`);
  const t = sim.t;
  const map = sim.map;

  switch (cmd.type) {
    case "view": {
      const cams = [...new Set(cmd.cams)].filter((id) => map.cameraById.has(id) || sim.actorById.get(id)?.kind === "robot").slice(0, 9);
      sim.op.viewing = cams;
      sim.op.focus = cmd.focus && cams.includes(cmd.focus) ? cmd.focus : null;
      if (cmd.modes) {
        for (const [id, mode] of Object.entries(cmd.modes)) {
          const r = setMode(sim, id, mode);
          if (!r.ok) return r;
        }
      }
      return OK();
    }
    case "camMode":
      return setMode(sim, cmd.cam, cmd.mode);
    case "pan": {
      const cam = map.cameraById.get(cmd.cam);
      if (!cam) return ERR("Unknown camera.");
      if (!cam.def.ptz) return ERR(`${cam.id} is a fixed camera.`);
      if (!feedLive(sim, cam.id)) return ERR(`${cam.id} is offline.`);
      const base = cam.def.yaw * DEG;
      let delta = cmd.yaw * DEG - base;
      while (delta > Math.PI) delta -= 2 * Math.PI;
      while (delta < -Math.PI) delta += 2 * Math.PI;
      const cs = sim.cams[cam.index];
      cs.yaw = base + clamp(delta, -60 * DEG, 60 * DEG);
      cs.panChangedAt = t;
      sim.noteOpAction("ptz", { f: cam.floor, x: cam.x, y: cam.y }, cam.id);
      return OK();
    }
    case "reboot": {
      const cam = map.cameraById.get(cmd.cam);
      if (!cam) return ERR("Unknown camera.");
      const cs = sim.cams[cam.index];
      if (cs.status === "obscured") return ERR(`${cam.id} is physically obscured. It needs a technician in daylight.`);
      if (cs.status === "rebooting") return ERR("Already rebooting.");
      if (sim.res.maintenance <= 0) return ERR("No maintenance budget left tonight.");
      sim.res.maintenance--;
      const wasLooped = cs.looped;
      cs.looped = false;
      cs.frozen = null;
      cs.frozenLights = null;
      cs.status = "rebooting";
      cs.statusUntil = t + 6;
      if (wasLooped) {
        sim.stats.loopsFound++;
        sim.emit("alert", "camera", `${cam.id} diagnostics: feed was a recorded loop. Live picture restored.`, { cam: cam.id });
        sim.noteOpAction("reboot", { f: cam.floor, x: cam.x, y: cam.y }, cam.id);
      } else sim.emit("info", "camera", `${cam.id} rebooting.`, { cam: cam.id });
      return OK(wasLooped ? "Loop found and cleared." : "Rebooting.");
    }
    case "tag": {
      const a = sim.actorById.get(cmd.actor);
      if (!a) return ERR("Nobody there.");
      if (!sim.op.viewing.includes(cmd.feed)) return ERR("Open that feed first.");
      const cam = map.cameraById.get(cmd.feed);
      if (cam && sim.cams[cam.index].looped) return ERR("Nothing to tag.");
      if (!feedSees(sim, cmd.feed).includes(a.id)) return ERR("They are not in that picture any more.");
      if (a.kind === "robot" || a.kind === "police") return ERR("That is one of ours.");
      if (a.kind === "employee") {
        sim.stats.falseIds++;
        sim.emit("warn", "intel", `False identification: that is ${a.name} (${(a.mind as { spec: { title: string } }).spec.title}). Logged.`, {
          at: { f: a.f, x: a.x, y: a.y },
        });
        return ERR(`That is ${a.name}, staff.`);
      }
      if (a.tagged) return OK("Already tracked.");
      tagActor(sim, a, "manual", cmd.feed);
      sim.noteOpAction("tag", { f: a.f, x: a.x, y: a.y }, a.id);
      return OK("Intruder tagged.");
    }
    case "untag": {
      const a = sim.actorById.get(cmd.actor);
      if (!a || !a.tagged) return ERR("Not tracked.");
      a.tagged = false;
      return OK();
    }
    case "door": {
      const d = map.doorById.get(cmd.door);
      if (!d) return ERR("Unknown door.");
      if (d.def.kind === "shutter" || d.def.kind === "vault") return ERR("Use the shutter or vault controls.");
      const ds = sim.doors[d.index];
      if (ds.forced) return ERR(`${d.def.name} was forced. The lock is broken.`);
      if (!sim.powered(d.def.zone) && d.def.kind !== "garage") return ERR(`${d.def.name} has no power. Its mag-lock has released.`);
      if (cmd.mode === "lockdown" && ds.mode !== "lockdown" && !d.desk && sim.lockdownCount() >= sim.res.lockCap)
        return ERR(`Mag-lock load at capacity (${sim.res.lockCap}). Release another lockdown first.`);
      if (ds.mode === cmd.mode && ds.hackedUntil <= t) return OK();
      const tightened = order(cmd.mode) > order(ds.mode) || ds.hackedUntil > t;
      ds.mode = cmd.mode;
      ds.hackedUntil = 0;
      ds.grantUntil = 0;
      ds.changedAt = t;
      if (tightened) {
        sim.stats.doorsLocked++;
        sim.noteOpAction("lock", { f: d.floor, x: d.cx, y: d.cy }, d.id);
      }
      sim.emit("info", "operator", `${d.def.name}: ${cmd.mode === "open" ? "unlocked" : cmd.mode === "secure" ? "badge access" : "lockdown"}.`, {
        door: d.id,
      });
      return OK();
    }
    case "shutter": {
      const d = map.doorById.get(cmd.door);
      if (!d || d.def.kind !== "shutter") return ERR("Unknown shutter.");
      const ds = sim.doors[d.index];
      if (!sim.powered(d.def.zone)) return ERR(`${d.def.name} has no power.`);
      if (sim.fire.active && cmd.down) return ERR("Fire code holds shutters open while the fire alarm sounds.");
      if (ds.forced && cmd.down) return ERR(`${d.def.name} was forced and will not drop.`);
      if (ds.down === cmd.down) return OK();
      if (cmd.down && !spendOverride(sim)) return ERR("No override charges left.");
      ds.down = cmd.down;
      ds.movingUntil = t + 3.5;
      ds.changedAt = t;
      if (cmd.down) sim.noteOpAction("shutter", { f: d.floor, x: d.cx, y: d.cy }, d.id);
      sim.emit("notice", "operator", `${d.def.name} ${cmd.down ? "lowering" : "raising"}.`, { door: d.id });
      return OK();
    }
    case "light": {
      const l = map.lightById.get(cmd.light);
      if (!l || l.fixedLevel !== null) return ERR("Not a controllable light.");
      const st = sim.lights[l.index];
      if (st.on === cmd.on) return OK();
      st.on = cmd.on;
      st.changedAt = t;
      sim.noteOpAction("lights", { f: l.floor, x: l.cx, y: l.cy }, l.id);
      return OK();
    }
    case "flicker": {
      const l = map.lightById.get(cmd.light);
      if (!l || l.fixedLevel !== null) return ERR("Not a controllable light.");
      const st = sim.lights[l.index];
      if (t < st.flickerReadyAt) return ERR(`Strobe recharging (${Math.ceil(st.flickerReadyAt - t)} s).`);
      if (!st.on) st.on = true;
      st.flickerUntil = t + 8;
      st.flickerReadyAt = t + 25;
      st.changedAt = t;
      sim.noteOpAction("lights", { f: l.floor, x: l.cx, y: l.cy }, l.id);
      return OK();
    }
    case "emergencyLights": {
      sim.emergencyLights = cmd.on;
      for (const st of sim.lights) st.changedAt = t;
      sim.noteOpAction("lights", null, "emergency");
      sim.emit("notice", "operator", cmd.on ? "Emergency lighting: building dimmed." : "Normal lighting restored.");
      return OK();
    }
    case "alarm": {
      const z = ALARM_ZONES.find((a) => a.id === cmd.zone);
      if (!z) return ERR("Unknown zone.");
      const al = sim.alarms[z.id];
      if (t < al.readyAt) return ERR(`${map.zoneName.alarm[z.id]} siren cooling down (${Math.ceil(al.readyAt - t)} s).`);
      al.activeUntil = t + 15;
      al.readyAt = t + 35;
      al.triggeredAt = t;
      al.byOperator = true;
      sim.stats.alarmsTriggered++;
      sim.noteOpAction("alarm", null, z.id);
      sim.emit("notice", "alarm", `Siren sounding: ${map.zoneName.alarm[z.id]}.`);
      return OK();
    }
    case "robot": {
      const r = sim.actorById.get(cmd.robot);
      if (!r || r.kind !== "robot") return ERR("Unknown unit.");
      if (r.status !== "active") return ERR(`${r.name} is offline.`);
      const m = r.mind as unknown as RobotMind;
      if (m.battery <= 0 && cmd.order !== "horn") return ERR(`${r.name} battery is flat.`);
      if (cmd.order === "horn") {
        m.hornUntil = t + 4;
        sim.noteOpAction("robot", { f: r.f, x: r.x, y: r.y }, r.id);
        return OK();
      }
      if (cmd.order === "goto" || cmd.order === "block") {
        if (cmd.f === undefined || cmd.x === undefined || cmd.y === undefined) return ERR("Pick a destination.");
        if (cmd.f !== r.f) return ERR(`${r.name} cannot change floors.`);
        if (!commandRobot(sim, r, cmd.order, { f: cmd.f, x: Math.floor(cmd.x), y: Math.floor(cmd.y) }))
          return ERR(`${r.name} has no route there.`);
        sim.noteOpAction("robot", { f: cmd.f, x: cmd.x, y: cmd.y }, r.id);
        return OK();
      }
      if (!commandRobot(sim, r, cmd.order)) return ERR(`${r.name} cannot reach its dock.`);
      return OK();
    }
    case "power": {
      const z = POWER_ZONES.find((p) => p.id === cmd.zone);
      if (!z) return ERR("Unknown zone.");
      const zs = sim.zones[z.id];
      if (cmd.on) {
        if (zs.grid) return OK();
        if (zs.sabotaged) return ERR("Breaker panel not responding. Remote reset impossible (sabotage suspected).");
        if (zs.restoreAt) return ERR("Restore already in progress.");
        if (t < zs.readyAt) return ERR(`Breaker cooling down (${Math.ceil(zs.readyAt - t)} s).`);
        zs.restoreAt = t + 3;
        zs.readyAt = t + 15;
        sim.emit("info", "power", `Resetting breaker: ${map.zoneName.power[z.id]}…`);
        sim.noteOpAction("power", null, z.id);
        return OK();
      }
      if (!zs.grid) return OK();
      zs.grid = false;
      zs.changedAt = t;
      sim.stats.powerCutsOperator++;
      sim.noteOpAction("power", null, z.id);
      sim.emit("warn", "power", `Mains isolated: ${map.zoneName.power[z.id]}. Mag-locks there have released.`);
      return OK();
    }
    case "generator": {
      const g = sim.gen;
      if (!cmd.on) {
        if (g.state === "off") return OK();
        g.state = "off";
        sim.emit("info", "power", "Generator stopped.");
        return OK();
      }
      if (g.state !== "off") return OK();
      if (g.fuel <= 0) return ERR("Generator is out of fuel.");
      if (g.sabotaged) {
        sim.emit("alert", "power", "Generator failed to start: fault detected in the Generator Room.");
        return ERR("Generator will not start. Fault in the Generator Room.");
      }
      g.state = "starting";
      g.readyAt = t + 6;
      sim.noteOpAction("generator", null, "generator");
      sim.emit("info", "power", "Generator cranking…");
      return OK();
    }
    case "sensor": {
      const i = map.sensors.findIndex((s) => s.id === cmd.sensor);
      if (i < 0) return ERR("Unknown sensor.");
      sim.sensors[i].armed = cmd.armed;
      return OK();
    }
    case "vent": {
      const i = map.vents.findIndex((v) => v.id === cmd.vent);
      if (i < 0) return ERR("Unknown vent.");
      const v = sim.vents[i];
      if (v.open === cmd.open) return OK();
      v.open = cmd.open;
      v.changedAt = t;
      if (!cmd.open) sim.noteOpAction("vent", null, map.vents[i].id);
      return OK();
    }
    case "elevator": {
      if (cmd.halted !== undefined) {
        if (cmd.halted) {
          const occupied = sim.actors.some((a) => a.transit?.kind === "elevator");
          if (!spendOverride(sim)) return ERR("No override charges left.");
          sim.elevator.halted = true;
          sim.noteOpAction("elevator", null, "halt");
          sim.emit("notice", "operator", occupied ? "Elevator emergency stop: car halted between floors, occupied." : "Elevator emergency stop engaged.");
        } else {
          sim.elevator.halted = false;
          sim.emit("info", "operator", "Elevator released.");
        }
      }
      if (cmd.locked !== undefined) {
        sim.elevator.locked = cmd.locked;
        if (cmd.locked) sim.noteOpAction("elevator", null, "lock");
        sim.emit("info", "operator", cmd.locked ? "Elevator out of service." : "Elevator back in service.");
      }
      return OK();
    }
    case "radio": {
      if (sim.comms.radio !== "standby") return OK();
      sim.comms.radio = "starting";
      sim.comms.radioReadyAt = t + 18;
      sim.emit("info", "comms", "Backup radio warming up (18 s).");
      return OK();
    }
    case "jam": {
      if (!sim.cfg.operator.jammer) return ERR("Comms jammer not unlocked yet.");
      if (t < sim.comms.jamReadyAt) return ERR(`Jammer recharging (${Math.ceil(sim.comms.jamReadyAt - t)} s).`);
      if (!spendOverride(sim)) return ERR("No override charges left.");
      sim.comms.jamUntil = t + 22;
      sim.comms.jamReadyAt = t + 70;
      sim.noteOpAction("jam", null, "jam");
      sim.emit("notice", "comms", "Broadband jammer active for 22 s. Handheld radios in the building are deaf.");
      return OK();
    }
    case "police": {
      const p = sim.police;
      if (p.called) return ERR("Police already dispatched.");
      if (!sim.comms.phone && sim.comms.radio !== "online")
        return ERR(sim.comms.radio === "starting" ? "No line out. Backup radio still warming up." : "No dial tone. Bring the backup radio online.");
      const verified = sim.actors.some((a) => a.kind === "criminal" && a.tagged);
      const base = sim.cfg.operator.policeEta;
      p.called = true;
      p.calledAt = t;
      p.verified = verified;
      p.eta = Math.round(base * (verified ? 1 : 1.5));
      sim.stats.policeCalledAt = t;
      sim.stats.policeVerified = verified;
      sim.noteOpAction("police", null, "police");
      sim.emit(
        "notice",
        "police",
        verified
          ? `Dispatch confirmed: verified intrusion. Units en route, ETA ${p.eta} s.`
          : `Dispatch logged an unverified alarm. Low priority, ETA ${p.eta} s.`,
      );
      return OK();
    }
    case "policeTarget": {
      if (!sim.police.called) return ERR("Call the police first.");
      sim.police.target = { f: cmd.f, x: cmd.x, y: cmd.y };
      sim.police.targetManual = true;
      if (sim.police.arrived) for (const c of sim.actors) if (c.kind === "police") (c.mind as { target: unknown }).target = { ...sim.police.target };
      sim.emit("info", "police", `Units directed to ${sim.place(sim.police.target)}.`);
      return OK();
    }
    case "nvrReboot": {
      if (t < sim.network.nvrDownUntil) return ERR("Recorder already rebooting.");
      sim.network.nvrDownUntil = t + 9;
      const tapped = sim.network.tapped;
      sim.network.tapped = false;
      let loops = 0;
      for (const c of sim.cams)
        if (c.looped) {
          c.looped = false;
          c.frozen = null;
          c.frozenLights = null;
          loops++;
        }
      sim.stats.loopsFound += loops;
      sim.noteOpAction("network", null, "nvr");
      sim.emit(
        "warn",
        "network",
        `CCTV recorder rebooting: all feeds down for 9 s.${tapped ? " Rogue device purged from the network." : ""}${loops ? ` ${loops} looped feed${loops > 1 ? "s" : ""} cleared.` : ""}`,
      );
      return OK();
    }
    case "fireOverride": {
      if (!sim.fire.active) return ERR("No fire alarm active.");
      if (t - sim.fire.since < 5) return ERR("Fire panel needs 5 s to verify before override.");
      if (!spendOverride(sim)) return ERR("No override charges left.");
      sim.fire.active = false;
      sim.noteOpAction("fire", null, "fire");
      sim.emit("notice", "fire", "Fire alarm verified false and silenced. Door locks re-engaged.");
      return OK();
    }
    case "badge": {
      const b = sim.badges.get(cmd.badge);
      if (!b) return ERR("Unknown badge.");
      b.revoked = cmd.revoked;
      sim.emit("info", "access", `Badge ${b.id} (${b.owner}) ${cmd.revoked ? "revoked" : "reinstated"}.`);
      if (cmd.revoked) sim.noteOpAction("badge", null, b.id);
      return OK();
    }
    case "vaultLock": {
      const d = map.doorById.get("v_vault")!;
      const ds = sim.doors[d.index];
      if (!ds.vaultOpen) return ERR("Vault is already sealed.");
      if (ds.closingAt) return ERR("Time lock already engaging.");
      if (!sim.powered(map.vault.zone)) return ERR("Vault door has no power.");
      if (!spendOverride(sim)) return ERR("No override charges left.");
      ds.closingAt = t + 6;
      ds.changedAt = t;
      sim.noteOpAction("vault", { f: d.floor, x: d.cx, y: d.cy }, d.id);
      sim.emit("warn", "door", "Vault time lock engaging. Door closes in 6 s.", { door: d.id });
      return OK();
    }
  }
}

function order(m: DoorMode): number {
  return m === "open" ? 0 : m === "secure" ? 1 : 2;
}

function setMode(sim: Sim, id: string, mode: CameraMode): OkOrErr {
  if (mode === "nv" && !sim.cfg.operator.nightvision) return ERR("Night vision not available.");
  if (mode === "thermal" && !sim.cfg.operator.thermal) return ERR("Thermal imaging not unlocked yet.");
  if (!sim.map.cameraById.has(id) && sim.actorById.get(id)?.kind !== "robot") return ERR("Unknown feed.");
  sim.op.modes[id] = mode;
  return OK();
}

type OkOrErr = OpResult;
