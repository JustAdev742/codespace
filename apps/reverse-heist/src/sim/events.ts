// Random night events. A seeded plan, made when the shift starts, drops two to
// four things into the night: a storm that knocks the street cameras about, a
// utility dip announced in advance, a manager or cleaner working late, a courier
// at the loading door, an alarm panel that trips for no reason, the phone line
// going down.
//
// They are there to make nights differ, not to decide them. Every event is
// announced in the log and listed in the operator's view while it is active,
// none starts in the first seconds, they never overlap, the nastiest one (the
// phone) is announced and ends on its own, and the ones that help the crew
// (rain over footsteps) come with something for the operator to act on.
//
// Events use their own random stream, so a night with events differs from one
// without them only by what the events do.

import { ALARM_ZONES, GRID_W, POWER_ZONES } from "./map/defs";
import { idx, T_OUTDOOR } from "./map/build";
import { dist } from "./geom";
import { Rng } from "./rng";
import type { Sim } from "./sim";
import type { Actor } from "./state";
import type { EmployeeSpec } from "./config";
import type { AlarmZoneId, FloorId, PowerZoneId } from "./types";

export type NightEventKind = "storm" | "utility" | "lateStaff" | "delivery" | "falseAlarm" | "phoneDown";

export interface Condition {
  id: string;
  label: string;
  /** sim time the condition ends, or null when it lasts until it is dealt with */
  until: number | null;
}

interface Planned {
  kind: NightEventKind;
  at: number;
  dur: number;
}

interface Running {
  kind: NightEventKind;
  until: number;
  /** event specific state */
  data: Record<string, unknown>;
}

const NAMES_LATE = ["T. Okafor", "R. Lindqvist", "S. Haddad", "P. Navarro", "E. Brandt"];

export class NightEvents {
  private rng: Rng;
  private plan: Planned[];
  private running: Running[] = [];
  private cond: Condition[] = [];
  private flickerAt = 0;
  /** rain on the roof: footsteps carry less far */
  raining = false;
  /** every event that has started, for the debrief */
  readonly log: { t: number; kind: NightEventKind; text: string }[] = [];

  constructor(private sim: Sim) {
    this.rng = new Rng((sim.cfg.seed ^ 0x5eed1e57) >>> 0);
    this.plan = this.schedule();
  }

  /** When each event starts, how long it lasts. Pure from the seed and the rules. */
  private schedule(): Planned[] {
    const cfg = this.sim.cfg;
    if (cfg.tutorial) return [];
    const rng = this.rng;
    const D = cfg.duration;
    let n = Math.max(2, Math.min(4, Math.round(D / 170)));
    if (cfg.difficulty === "recruit") n = Math.max(1, n - 1);
    const pool: NightEventKind[] = ["storm", "utility", "lateStaff", "delivery", "falseAlarm", "phoneDown"];
    if (!cfg.systems.includes("comms") || !cfg.systems.includes("police")) pool.splice(pool.indexOf("phoneDown"), 1);
    if (!this.deliverySpot()) pool.splice(pool.indexOf("delivery"), 1);
    rng.shuffle(pool);
    const out: Planned[] = [];
    let cursor = 28 + rng.range(0, 30);
    for (const kind of pool.slice(0, n)) {
      const dur = this.duration(kind);
      if (cursor + dur > D - 25) break;
      out.push({ kind, at: Math.round(cursor), dur });
      cursor += dur + rng.range(40, 90);
    }
    return out;
  }

  private duration(kind: NightEventKind): number {
    const r = this.rng;
    switch (kind) {
      case "storm":
        return Math.round(r.range(70, 110));
      case "utility":
        return Math.round(20 + r.range(14, 20));
      case "lateStaff":
        return Math.round(r.range(90, 140));
      case "delivery":
        return Math.round(r.range(50, 75));
      case "falseAlarm":
        return Math.round(r.range(24, 34));
      case "phoneDown":
        return Math.round(r.range(70, 100));
    }
  }

  conditions(): Condition[] {
    return this.cond;
  }

  update(dt: number) {
    const sim = this.sim;
    const t = sim.t;
    while (this.plan.length && t >= this.plan[0].at) this.start(this.plan.shift()!);
    for (const r of this.running) this.tickEvent(r, dt);
    for (let i = this.running.length - 1; i >= 0; i--) {
      if (t >= this.running[i].until) {
        this.end(this.running[i]);
        this.running.splice(i, 1);
      }
    }
    this.cond = this.running.map((r) => this.condition(r)).filter((c): c is Condition => !!c);
    this.raining = this.running.some((r) => r.kind === "storm");
  }

  // ------------------------------------------------------------------ starting
  private note(kind: NightEventKind, sev: "info" | "notice" | "warn", cat: "system" | "power" | "staff" | "comms" | "alarm", text: string, at?: { f: FloorId; x: number; y: number }) {
    this.sim.emit(sev, cat, text, at ? { at } : {});
    this.log.push({ t: this.sim.t, kind, text });
  }

  private start(p: Planned) {
    const sim = this.sim;
    const t = sim.t;
    const run: Running = { kind: p.kind, until: t + p.dur, data: {} };
    switch (p.kind) {
      case "storm": {
        this.note("storm", "notice", "system", "Weather alert: a storm is crossing the district. Expect the street cameras to drop out now and then; rain will cover footsteps.");
        this.flickerAt = t + 4;
        break;
      }
      case "utility": {
        const zones = (["L0W", "L0E", "B1C", "B1S"] as PowerZoneId[]).filter((z) => sim.zones[z].grid);
        if (!zones.length) return;
        const zone = this.rng.pick(zones);
        run.data.zone = zone;
        run.data.at = t + 20;
        run.data.name = zoneName(sim, zone);
        run.data.hit = false;
        this.note("utility", "notice", "power", `Utility notice: a supply dip is expected on ${run.data.name} in about 20 s. Mag-locks there will release while it lasts.`);
        break;
      }
      case "lateStaff": {
        const who = this.spawnLate(run);
        if (!who) return;
        break;
      }
      case "delivery": {
        if (!this.spawnCourier(run)) return;
        break;
      }
      case "falseAlarm": {
        if (!this.tripAlarm(run)) return;
        break;
      }
      case "phoneDown": {
        if (sim.police.called || !sim.comms.phone) return;
        sim.comms.phone = false;
        run.data.mine = true;
        this.note("phoneDown", "warn", "comms", "Phone line fault: no dial tone. The provider says it will be back in a minute or two. The backup radio takes 18 s to come up.");
        break;
      }
    }
    sim.stats.eventsRun++;
    this.running.push(run);
  }

  // ------------------------------------------------------------------ running
  private tickEvent(r: Running, dt: number) {
    const sim = this.sim;
    const t = sim.t;
    void dt;
    switch (r.kind) {
      case "storm": {
        if (t >= this.flickerAt) {
          this.flickerAt = t + this.rng.range(6, 12);
          const outdoor = sim.map.cameras.filter((c) => c.def.outdoor && sim.cams[c.index].status === "ok");
          if (outdoor.length) {
            const c = this.rng.pick(outdoor);
            const cs = sim.cams[c.index];
            cs.status = "interference";
            cs.statusUntil = t + this.rng.range(2.5, 5);
          }
        }
        break;
      }
      case "utility": {
        if (!r.data.hit && t >= (r.data.at as number)) {
          r.data.hit = true;
          sim.applyFault("brownout", r.data.zone as string, r.until - t);
        }
        break;
      }
      case "delivery":
        this.moveCourier(r);
        break;
      default:
        break;
    }
  }

  private condition(r: Running): Condition | null {
    switch (r.kind) {
      case "storm":
        return { id: "storm", label: "Storm: street cameras dropping out, rain covering footsteps", until: Math.round(r.until) };
      case "utility":
        return r.data.hit
          ? { id: "utility", label: `Supply dip on ${r.data.name}`, until: Math.round(r.until) }
          : { id: "utility", label: `Supply dip expected on ${r.data.name}`, until: Math.round(r.data.at as number) };
      case "lateStaff":
        return { id: "lateStaff", label: `${r.data.title as string} on site, working late`, until: Math.round(r.until) };
      case "delivery":
        return { id: "delivery", label: `Delivery van at the ${r.data.where as string}`, until: Math.round(r.until) };
      case "falseAlarm":
        return null;
      case "phoneDown":
        return { id: "phoneDown", label: "Phone line down: bring the backup radio up to call out", until: Math.round(r.until) };
    }
  }

  // ------------------------------------------------------------------ ending
  private end(r: Running) {
    const sim = this.sim;
    switch (r.kind) {
      case "storm":
        this.note("storm", "info", "system", "The storm has passed.");
        break;
      case "phoneDown":
        if (r.data.mine && !sim.comms.phone && !sim.stats.systemsDisabled.has("phone")) {
          sim.comms.phone = true;
          this.note("phoneDown", "notice", "comms", "Phone line restored.");
        }
        break;
      case "lateStaff": {
        const a = sim.actorById.get(r.data.id as string);
        if (a && a.status === "active") {
          const m = a.mind as { evacuating?: boolean };
          m.evacuating = true;
          a.path = null;
          this.note("lateStaff", "info", "staff", `${a.name} is heading home.`);
        }
        break;
      }
      case "delivery": {
        const a = sim.actorById.get(r.data.id as string);
        if (a && a.status === "active") {
          a.status = "escaped";
          sim.stop(a);
          this.note("delivery", "info", "staff", "The delivery van has left.");
        }
        break;
      }
      case "falseAlarm": {
        const zone = r.data.zone as string;
        this.note("falseAlarm", "info", "alarm", `Alarm panel self-test: the ${r.data.name as string} alarm was a faulty contact. Nobody was there.`);
        void zone;
        break;
      }
      case "utility":
        break;
    }
  }

  // ------------------------------------------------------------------ the people events bring
  private roomsForStaff() {
    const map = this.sim.map;
    return map.rooms.filter((r) => r.def.level <= 2 && r.tiles.length >= 10 && r.doors.length > 0 && !map.floors[r.floor].solid[r.tiles[0]]);
  }

  private spawnLate(run: Running): boolean {
    const sim = this.sim;
    const map = sim.map;
    const rooms = this.roomsForStaff();
    if (rooms.length < 4) return false;
    // somewhere they could actually walk to from the street
    const picks: string[] = [];
    const pool = this.rng.shuffle([...rooms]);
    for (const room of pool) {
      if (picks.length >= 5) break;
      const tile = room.tiles.find((i) => !map.floors[room.floor].solid[i])!;
      const costs = { door: (i: number) => (map.doors[i].def.kind === "vault" || map.doors[i].def.kind === "shutter" ? Infinity : 1), portal: (p: number) => (map.portals[p].kind === "elevator" ? Infinity : 0), vent: () => Infinity };
      const e = map.entries[0];
      if (sim.nav.find(e.floor, e.spawn[0] + 0.5, e.spawn[1] + 0.5, room.floor, tile % GRID_W, Math.floor(tile / GRID_W), costs, 400)) picks.push(room.id);
    }
    if (picks.length < 3) return false;
    const manager = this.rng.chance(0.5);
    const n = this.log.filter((l) => l.kind === "lateStaff").length + 1;
    const spec: EmployeeSpec = {
      id: `emp_late${n}`,
      name: this.rng.pick(NAMES_LATE),
      title: manager ? "Branch manager (working late)" : "Extra cleaner (agency)",
      badge: `B-90${n}${manager ? "1" : "2"}`,
      uniform: manager ? "manager" : "cleaner",
      route: picks.map((room) => ({ room, dwell: Math.round(this.rng.range(8, 20)) })),
    };
    sim.badges.set(spec.badge, { id: spec.badge, owner: spec.name, title: spec.title, revoked: false, lastDoor: null, lastAt: -99, lastPos: null });
    // they arrive through the way in that is nearest their first room
    let entry = map.entries[0];
    let bd = Infinity;
    const first = map.roomById.get(picks[0])!;
    for (const e of map.entries) {
      const d = dist(e.spawn[0], e.spawn[1], first.cx, first.cy) + (e.floor === first.floor ? 0 : 25);
      if (d < bd && e.floor === 0) {
        bd = d;
        entry = e;
      }
    }
    const a = sim.newActor({
      id: spec.id,
      kind: "employee",
      name: spec.name,
      f: entry.floor,
      x: entry.spawn[0] + 0.5,
      y: entry.spawn[1] + 0.5,
      look: manager ? "staff_manager" : "staff_cleaner",
      badge: spec.badge,
      move: "walk",
      mind: { routeI: spec.route.length - 1, dwellUntil: 0, waitDoorSince: 0, intercomAt: -99, reported: [], fleeing: false, trappedSince: -1, spec },
    });
    run.data.id = a.id;
    run.data.title = manager ? "Branch manager" : "Extra cleaner";
    this.note("lateStaff", "notice", "staff", `${spec.name} (${spec.title}) badged in at the ${entry.name}. ${manager ? "Not on tonight's rota." : "Agency cover for the cleaner."}`, {
      f: entry.floor,
      x: entry.spawn[0],
      y: entry.spawn[1],
    });
    return true;
  }

  /** The way in a delivery would use: the garage if there is one, else an exterior door that is not the front. */
  private deliverySpot() {
    const map = this.sim.map;
    const out = map.entries.filter((e) => {
      const d = map.doorById.get(e.door);
      return d && map.floors[e.floor].tile[idx(e.spawn[0], e.spawn[1])] === T_OUTDOOR;
    });
    return out.find((e) => map.doorById.get(e.door)!.def.kind === "garage") ?? out.find((e) => e.id !== map.entries[0].id) ?? null;
  }

  private spawnCourier(run: Running): boolean {
    const sim = this.sim;
    const entry = this.deliverySpot();
    if (!entry) return false;
    const spec: EmployeeSpec = { id: "courier", name: "Courier", title: "Delivery driver", badge: "", uniform: "it", route: [{ room: sim.map.rooms[0].id, dwell: 1 }] };
    const a = sim.newActor({
      id: `courier${this.log.length}`,
      kind: "employee",
      name: "Courier",
      f: entry.floor,
      x: entry.spawn[0] + 0.5,
      y: entry.spawn[1] + 0.5,
      look: "staff_it",
      move: "walk",
      mind: { scripted: true, routeI: 0, dwellUntil: 0, waitDoorSince: 0, intercomAt: -99, reported: [], fleeing: false, trappedSince: -1, spec, paceAt: 0 },
    });
    run.data.id = a.id;
    run.data.where = entry.name;
    run.data.entry = entry.id;
    const door = sim.map.doorById.get(entry.door)!;
    this.note("delivery", "notice", "staff", `A delivery van has pulled up at the ${entry.name}.`, { f: entry.floor, x: entry.spawn[0], y: entry.spawn[1] });
    sim.emit("notice", "staff", `Intercom, Courier at ${door.def.name}: "Delivery for the night desk. Can you buzz me in?"`, { at: { f: door.floor, x: door.cx, y: door.cy }, door: door.id });
    return true;
  }

  private moveCourier(r: Running) {
    const sim = this.sim;
    const a = sim.actorById.get(r.data.id as string);
    if (!a || a.status !== "active") return;
    const m = a.mind as { paceAt: number; fleeing?: boolean };
    if (m.fleeing || sim.t < m.paceAt || a.path) return;
    // pace a few steps up and down outside, never through a door
    const map = sim.map;
    const fl = map.floors[a.f];
    for (let tries = 0; tries < 8; tries++) {
      const x = Math.floor(a.x + this.rng.range(-4, 4));
      const y = Math.floor(a.y + this.rng.range(-3, 3));
      if (x < 0 || y < 0 || x >= GRID_W || y >= map.H) continue;
      if (fl.tile[idx(x, y)] !== T_OUTDOOR || fl.solid[idx(x, y)]) continue;
      const p = sim.nav.find(a.f, a.x, a.y, a.f, x, y, { door: () => Infinity, portal: () => Infinity, vent: () => Infinity }, 60);
      if (!p) continue;
      a.path = p;
      a.pathI = 0;
      a.goal = { f: a.f, x, y };
      break;
    }
    m.paceAt = sim.t + this.rng.range(5, 10);
  }

  private tripAlarm(run: Running): boolean {
    const sim = this.sim;
    const t = sim.t;
    // a zone with nobody in it and nothing already sounding
    const occupied = new Set<AlarmZoneId>();
    for (const a of sim.actors) {
      if (a.status !== "active" || a.kind === "robot") continue;
      const z = sim.alarmZoneOf(a);
      if (z) occupied.add(z);
    }
    const zones = Object.keys(sim.alarms).filter((z) => !occupied.has(z as AlarmZoneId) && sim.alarms[z as AlarmZoneId].activeUntil <= t && t >= sim.alarms[z as AlarmZoneId].readyAt) as AlarmZoneId[];
    if (!zones.length) return false;
    const zone = this.rng.pick(zones);
    const al = sim.alarms[zone];
    al.activeUntil = t + 12;
    al.readyAt = t + 30;
    al.triggeredAt = t;
    al.byOperator = false;
    const rooms = sim.map.rooms.filter((r) => r.def.alarm === zone);
    const room = rooms[Math.floor(this.rng.next() * rooms.length)];
    const name = zoneName(sim, zone);
    run.data.zone = zone;
    run.data.name = name;
    sim.addContact({ f: room.floor, x: room.cx, y: room.cy }, `Alarm ${zone}`);
    this.note("falseAlarm", "warn", "alarm", `Alarm: ${name}. Contact tripped in ${room.name}.`, { f: room.floor, x: room.cx, y: room.cy });
    return true;
  }
}

function zoneName(sim: Sim, id: string): string {
  void sim;
  return POWER_ZONES.find((z) => z.id === id)?.name ?? ALARM_ZONES.find((z) => z.id === id)?.name ?? id;
}

// ---------------------------------------------------------------------- hearing
const heard = new WeakMap<Actor, number>();

/**
 * Loud crew work carries. Staff within earshot report a bang, which becomes a
 * lead on the operator's desk (never an identification). Rain halves the range.
 */
export function hearNoise(sim: Sim) {
  const t = sim.t;
  const range = sim.nightEvents?.raining ? 3 : 6;
  for (const c of sim.actors) {
    if (c.kind !== "criminal" || c.status !== "active" || c.noise < 0.55 || c.transit) continue;
    for (const s of sim.actors) {
      if (s.kind !== "employee" || s.status !== "active" || s.f !== c.f) continue;
      if (dist(s.x, s.y, c.x, c.y) > range) continue;
      if (t - (heard.get(s) ?? -99) < 20) continue;
      heard.set(s, t);
      const at = { f: c.f, x: c.x + sim.rng.range(-1, 1), y: c.y + sim.rng.range(-1, 1) };
      sim.addContact(at, `Heard: ${s.name}`);
      sim.emit("notice", "staff", `Intercom, ${s.name}: "I heard a loud bang near the ${sim.place(c)}."`, { at });
      break;
    }
  }
}
