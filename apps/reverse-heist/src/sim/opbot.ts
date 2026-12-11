// A scripted security operator for tests, balance runs, crew practice, empty
// operator seats online and the title screen. It plays from the operator view
// only, exactly like a person at the desk: it works the wall, tags what it
// sees, calls the police, and uses the building (doors, robots, shutters,
// lights, power, the vault lock) to get in the way of whoever it is tracking.
// The building's plan is public to an operator, so it may read the map; it
// never reads where the crew really is.
//
// Skill (0..1) sets how fast it reacts and how many tools it picks up. At low
// skill it watches a few cameras and locks the odd door. At high skill it
// answers every lead within a second or two, predicts where a tracked intruder
// is heading from the map and locks the doors ahead of them, releases the ones
// behind, sends a robot to plug the corridor, lowers a shutter, puts the lights
// on where they hide, checks for looped feeds and seals the vault on them.

import { applyOp, type OpCommand } from "./operator";
import { operatorView, type OpView } from "./views";
import { lootRoomOf, objectiveSpot, vaultDoorOf } from "./crew/team";
import type { Sim } from "./sim";
import type { Rng } from "./rng";
import { Rng as RngCtor } from "./rng";
import { dist, DEG, inCone } from "./geom";
import type { NavCosts, PathStep } from "./nav";
import type { FloorId } from "./types";

interface RouteDoor {
  id: string;
  kind: string;
  /** steps from the intruder */
  ahead: number;
  crit: number;
}

interface RouteInfo {
  path: PathStep[];
  doors: RouteDoor[];
  /** ducts the way crosses, and how far along */
  vents: { ref: number; ahead: number }[];
}

interface Lead {
  f: FloorId;
  x: number;
  y: number;
  at: number;
  cam?: string;
}

export class OperatorBot {
  private rng: Rng;
  private nextThink = 0;
  private rotI = 0;
  private rotAt = 0;
  private seenAt = new Map<string, number>();
  private cursor = 0;
  private handled = new Set<string>();
  private armedAt = -1;
  /** doors this desk put into lockdown, with when, so it can let them go again */
  private locked = new Map<string, number>();
  private lastLive = -99;
  private leads: Lead[] = [];
  private checkedAt = -99;
  private litAt = new Map<string, number>();
  private lastJam = -99;
  private routes = new Map<string, RouteInfo | null>();
  log: { t: number; cmd: OpCommand; ok: boolean; error?: string }[] = [];

  constructor(
    private sim: Sim,
    public skill: number,
    seed = 7,
  ) {
    this.rng = new RngCtor(seed);
  }

  private budget = 0;

  private failed = new Map<string, number>();

  private act(cmd: OpCommand): boolean {
    // a person can only do a couple of things per second at the desk
    if (cmd.type !== "view" && this.budget <= 0) return false;
    // and does not keep pressing a button that just said no
    const key = cmd.type === "view" ? "" : JSON.stringify(cmd);
    if (key && this.sim.t - (this.failed.get(key) ?? -99) < 8) return false;
    const r = applyOp(this.sim, cmd);
    if (cmd.type !== "view") this.budget -= r.ok ? 1 : 0.5;
    if (!r.ok && key) this.failed.set(key, this.sim.t);
    this.log.push({ t: this.sim.t, cmd, ok: r.ok, error: r.ok ? undefined : r.error });
    if (this.log.length > 400) this.log.shift();
    return r.ok;
  }

  private has(v: OpView, sys: string): boolean {
    return v.systems.includes(sys as never);
  }

  tick() {
    const sim = this.sim;
    if (this.skill <= 0 || sim.outcome) return;
    if (sim.t < this.nextThink) return;
    const s = this.skill;
    const v0 = operatorView(sim, this.cursor);
    if (v0.events.length) this.cursor = v0.events[v0.events.length - 1].id;
    const v = v0;
    this.gatherLeads(v);
    const hot = v.tracks.some((tr) => v.t - tr.at < 20) || this.leads.some((l) => v.t - l.at < 8);
    // a person at the desk is slow when nothing is happening and quick when something is
    this.nextThink = sim.t + (hot ? 1.2 - 0.8 * s : 1.6 - 1.1 * s) * this.rng.range(0.8, 1.25);
    this.budget = hot ? 1 + Math.floor(s * 4) : 1 + Math.floor(s * 2);

    this.setup(v);
    this.chooseFeeds(v);
    this.tagVisible(v);
    this.respond(v);
    this.maintain(v);
  }

  // ------------------------------------------------------------------ first moves
  private setup(v: OpView) {
    const s = this.skill;
    if (this.armedAt >= 0) return;
    this.armedAt = v.t;
    // arm every ceiling sensor the building has
    if (s > 0.55 && this.has(v, "sensors"))
      for (const x of v.sensors)
        if (!x.armed) {
          const cmd: OpCommand = { type: "sensor", sensor: x.id, armed: true };
          const r = applyOp(this.sim, cmd);
          this.log.push({ t: this.sim.t, cmd, ok: r.ok, error: r.ok ? undefined : r.error });
        }
  }

  // ------------------------------------------------------------------ leads
  /** Alerts and contacts that say where something is happening, for the wall and for the tagging. */
  private gatherLeads(v: OpView) {
    const sim = this.sim;
    for (const e of v.events) {
      if (e.sev === "info") continue;
      if (e.cam) {
        const cam = sim.map.cameraById.get(e.cam);
        if (cam) this.leads.push({ f: cam.floor, x: e.at?.x ?? cam.x, y: e.at?.y ?? cam.y, at: e.t, cam: e.cam });
      } else if (e.at && (e.cat === "motion" || e.cat === "robot" || e.cat === "door")) this.leads.push({ f: e.at.f, x: e.at.x, y: e.at.y, at: e.t });
    }
    for (const c of v.contacts) if (v.t - c.at < 8 && !this.leads.some((l) => l.at === c.at && l.x === c.x && l.y === c.y)) this.leads.push({ f: c.f, x: c.x, y: c.y, at: c.at });
    this.leads = this.leads.filter((l) => v.t - l.at < 12).slice(-8);
  }

  // ------------------------------------------------------------------ the wall
  private chooseFeeds(v: OpView) {
    const sim = this.sim;
    const slots = Math.max(2, Math.min(6, Math.floor(v.res.bandwidth)));
    const CHOKE = sim.map.choke;
    const ROTATION = sim.map.rotation;
    const pinned = CHOKE.slice(0, Math.max(1, Math.round(1 + this.skill * 3)));
    const tracked = v.tracks.filter((tr) => v.t - tr.at < 20);
    const want: string[] = [];
    // follow tracked intruders with the camera covering their last position
    for (const tr of tracked) {
      const cam = this.bestCamFor(tr.f, tr.x, tr.y);
      if (cam && !want.includes(cam)) want.push(cam);
    }
    // then whatever the last alert pointed at
    if (this.skill > 0.45)
      for (const l of [...this.leads].reverse()) {
        if (v.t - l.at > 10) continue;
        const cam = l.cam ?? this.bestCamFor(l.f, l.x, l.y);
        if (cam && !want.includes(cam) && want.length < Math.max(2, slots - 1)) want.push(cam);
      }
    for (const c of pinned) if (!want.includes(c)) want.push(c);
    const rotEvery = 9 - 5 * this.skill;
    if (sim.t >= this.rotAt) {
      this.rotAt = sim.t + rotEvery;
      this.rotI = (this.rotI + 1) % ROTATION.length;
    }
    for (let i = 0; want.length < slots && i < ROTATION.length; i++) {
      const c = ROTATION[(this.rotI + i) % ROTATION.length];
      if (!want.includes(c)) want.push(c);
    }
    const next = want.slice(0, slots);
    const same = next.length === sim.op.viewing.length && next.every((c, i) => sim.op.viewing[i] === c);
    if (!same) this.act({ type: "view", cams: next, focus: next[0] ?? null });
  }

  private bestCamFor(f: FloorId, x: number, y: number): string | null {
    const map = this.sim.map;
    let best: string | null = null;
    let bd = Infinity;
    for (const c of map.cameras) {
      if (c.floor !== f) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d > c.def.range) continue;
      const ang = Math.atan2(y - c.y, x - c.x);
      let diff = Math.abs(ang - this.sim.cams[c.index].yaw);
      while (diff > Math.PI) diff = Math.abs(diff - 2 * Math.PI);
      if (diff > ((c.def.fov / 2) * Math.PI) / 180) continue;
      if (!this.sim.los(f, c.x, c.y, x, y)) continue;
      if (d < bd) {
        bd = d;
        best = c.id;
      }
    }
    return best;
  }

  private tagVisible(v: OpView) {
    const t = this.sim.t;
    const delay = Math.max(0.3, 3 - 2.6 * this.skill);
    for (const a of v.actors) {
      if (a.kind !== "person" || a.tagged || !a.feeds.length) continue;
      const suspicious = a.look === "crew" || (this.skill > 0.6 && a.busy !== null) || (this.skill > 0.85 && a.loot > 0);
      if (!suspicious) continue;
      const first = this.seenAt.get(a.id) ?? t;
      this.seenAt.set(a.id, first);
      if (t - first >= delay) this.act({ type: "tag", feed: a.feeds[0], actor: a.id });
    }
  }

  // ------------------------------------------------------------------ the building against the intruders
  /** Doors an intruder passes on the way to the objective, nearest first; doors in `shut` are treated as walls. */
  private routeFrom(f: FloorId, x: number, y: number, shut: ReadonlySet<number>, shutVents: ReadonlySet<number> = new Set()): RouteInfo | null {
    const sim = this.sim;
    const goal = objectiveSpot(sim);
    const costs: NavCosts = {
      door: (i) => {
        if (shut.has(i)) return Infinity;
        return sim.map.doors[i].def.kind === "vault" ? 1 : 0.5;
      },
      portal: (p) => (sim.map.portals[p].kind === "elevator" ? (sim.elevatorUsable() ? 3 : Infinity) : 1),
      // a crew will crawl through any duct that is open, so the desk plans for it
      vent: (vi) => (sim.vents[vi].open && !shutVents.has(vi) ? 5 : Infinity),
    };
    const path = sim.nav.find(f, x, y, goal.f, goal.x, goal.y, costs);
    if (!path) return null;
    const doors: RouteDoor[] = [];
    const vents: { ref: number; ahead: number }[] = [];
    let along = 0;
    for (let k = 1; k < path.length; k++) {
      along += Math.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y);
      if (path[k].kind === "vent") vents.push({ ref: path[k].ref, ahead: along });
      if (path[k].kind !== "door") continue;
      const d = sim.map.doors[path[k].ref];
      if (d.def.kind === "vault") continue;
      doors.push({ id: d.id, kind: d.def.kind, ahead: along, crit: 0 });
    }
    return { path, doors, vents };
  }

  /** The way a tracked intruder most likely goes: straight for the objective, remembered by two-tile square. */
  private route(f: FloorId, x: number, y: number): RouteInfo | null {
    const key = `${f}:${Math.floor(x / 2)}:${Math.floor(y / 2)}`;
    const hit = this.routes.get(key);
    if (hit !== undefined) return hit;
    const info = this.routeFrom(f, x, y, new Set());
    this.routes.set(key, info);
    return info;
  }

  /**
   * The doors to lock against one intruder: the next one on their way, then the next on the way round it, and so on,
   * so that shutting the first stairwell door also shuts the other one.
   */
  private lockPlan(tr: OpView["tracks"][number], n: number, v: OpView): { doors: string[]; vents: string[] } {
    const sim = this.sim;
    const shut = new Set<number>();
    for (const d of sim.map.doors) if (v.doors[d.index].mode === "lockdown" || v.doors[d.index].forced) shut.add(d.index);
    const shutVents = new Set<number>();
    const doors: string[] = [];
    const vents: string[] = [];
    for (let i = 0; i < n + 2 && doors.length < n; i++) {
      const r = this.routeFrom(tr.f, tr.x, tr.y, shut, shutVents);
      if (!r) break;
      // the way round is through a duct: close it
      // ducts are the easy thing to forget: even a good desk only remembers them one time in three
      const near = this.skill > 0.8 && this.rng.chance(0.35) ? r.vents.find((d) => sim.vents[d.ref].open && d.ahead <= 14) : undefined;
      const duct = near?.ref;
      const next = r.doors.find((d) => (d.kind === "mag" || d.kind === "exterior") && d.ahead >= 2.5 && !shut.has(sim.map.doorById.get(d.id)!.index));
      if (duct !== undefined) {
        shutVents.add(duct);
        vents.push(sim.map.vents[duct].id);
        continue;
      }
      if (!next) break;
      doors.push(next.id);
      shut.add(sim.map.doorById.get(next.id)!.index);
    }
    return { doors, vents };
  }

  private respond(v: OpView) {
    const s = this.skill;
    const sim = this.sim;
    const live = v.tracks.filter((tr) => v.t - tr.at < 30);
    if (live.length) this.lastLive = v.t;
    if (!live.length && !v.events.some((e) => e.sev === "alert" || e.sev === "critical")) {
      this.relax(v);
      return;
    }

    // dispatch
    // a careful operator waits for a tagged suspect so the call is verified
    const wantCall = live.length > 0 || (s < 0.4 && this.handled.has("alert"));
    if (!v.police.called && s > 0.15 && wantCall) {
      if (!v.comms.phone && v.comms.radio === "standby" && this.has(v, "comms")) this.act({ type: "radio" });
      else this.act({ type: "police" });
    }
    if (v.events.some((e) => e.sev === "alert")) this.handled.add("alert");
    if (v.police.called && live.length) {
      const tr = live.sort((a, b) => b.at - a.at)[0];
      const cur = v.police.target;
      if (!cur || Math.hypot(cur.x - tr.x, cur.y - tr.y) > 6 || cur.f !== tr.f) this.act({ type: "policeTarget", f: tr.f, x: tr.x, y: tr.y });
    }
    if (!live.length) {
      this.relax(v);
      return;
    }

    const vd = vaultDoorOf(sim);
    const vaultFloor = vd?.floor ?? 1;
    const budget = Math.round(1 + s * 2);
    let used = 0;

    // lock the doors on the way to the objective, nearest first, and the ones on the way round them
    const newest = [...live].sort((a, b) => b.at - a.at).slice(0, s > 0.8 ? 2 : 1);
    for (const tr of newest) {
      const plan = this.lockPlan(tr, s > 0.45 ? budget : 1, v);
      if (s > 0.8 && this.has(v, "vents")) for (const id of plan.vents) if (v.vents.find((x) => x.id === id)?.open) this.act({ type: "vent", vent: id, open: false });
      for (const id of plan.doors) {
        if (used >= budget) break;
        const di = sim.map.doorById.get(id)!.index;
        const d = v.doors[di];
        if (d.mode === "lockdown" || d.forced || !d.powered) continue;
        if (v.res.lockUsed >= v.res.lockCap && !this.makeRoom(v, live)) break;
        if (this.act({ type: "door", door: id, mode: "lockdown" })) {
          this.locked.set(id, v.t);
          used++;
        }
      }
    }

    const onElsewhere = live.some((tr) => tr.f !== vaultFloor);
    if (onElsewhere && this.has(v, "elevator") && !v.elevator.locked) this.act({ type: "elevator", locked: true });

    // plug the corridor ahead with a robot that is on the intruder's floor
    if (s > 0.55 && this.has(v, "robots")) this.blockWithRobot(v, newest);

    // drop a shutter across the way when a charge can be spared
    if (s > 0.7 && this.has(v, "shutters") && v.res.overrides > 1) {
      for (const tr of newest) {
        const r = this.route(tr.f, tr.x, tr.y);
        if (!r) continue;
        for (const d of r.doors) {
          if (d.kind !== "shutter" || d.ahead < 4 || d.ahead > 26) continue;
          const di = sim.map.doorById.get(d.id)!.index;
          if (v.doors[di].down || !v.doors[di].powered) continue;
          if (this.act({ type: "shutter", door: d.id, down: true })) return;
        }
      }
    }

    // seal the vault on whoever is inside
    if (s > 0.6 && this.has(v, "vaultlock") && vd) {
      const lootRoom = lootRoomOf(sim);
      const inVault = live.some((tr) => {
        const r = sim.map.floors[tr.f].room[Math.floor(tr.y) * sim.map.W + Math.floor(tr.x)];
        return r >= 0 && r === lootRoom;
      });
      const ds = v.doors[vd.index];
      if (ds.vaultOpen && inVault && !ds.closing && v.res.overrides > 0) this.act({ type: "vaultLock" });
    }

    // jam the radios when more than one of them is moving: the crew loses its lookout and its timing
    if (s > 0.6 && v.loadout.jammer && live.length >= 2 && v.res.overrides > 1 && v.t - this.lastJam > 60) {
      if (this.act({ type: "jam" })) this.lastJam = v.t;
    }

    // put the lights on where they hide: unlit rooms hide faces from the cameras
    if (s > 0.4 && this.has(v, "lights")) this.lightUp(v, newest);

    if (s > 0.35 && this.has(v, "alarms")) {
      const tr = live[0];
      const room = sim.map.floors[tr.f].room[Math.floor(tr.y) * sim.map.W + Math.floor(tr.x)];
      const zone = room >= 0 ? sim.map.rooms[room].def.alarm : null;
      if (zone) {
        const al = v.alarms.find((a) => a.id === zone);
        if (al && !al.active && al.readyIn === 0 && this.rng.chance(0.12)) this.act({ type: "alarm", zone });
      }
    }
  }

  /** Lockdowns that are no longer in the way are let go, which also frees staff who got shut in. */
  private relax(v: OpView) {
    if (this.skill < 0.4 || !this.has(v, "doors") || !this.locked.size) return;
    if (v.t - this.lastLive < 25) return;
    for (const id of [...this.locked.keys()]) {
      const di = this.sim.map.doorById.get(id)!.index;
      if (v.doors[di].mode === "lockdown" && this.act({ type: "door", door: id, mode: "secure" })) this.locked.delete(id);
      else if (v.doors[di].mode !== "lockdown") this.locked.delete(id);
    }
  }

  /** Out of lockdown capacity: release the one furthest from every live track. */
  private makeRoom(v: OpView, live: OpView["tracks"]): boolean {
    let worst: string | null = null;
    let wd = -1;
    for (const id of this.locked.keys()) {
      const d = this.sim.map.doorById.get(id)!;
      let near = Infinity;
      for (const tr of live) near = Math.min(near, tr.f === d.floor ? dist(tr.x, tr.y, d.cx, d.cy) : 40);
      if (near > wd) {
        wd = near;
        worst = id;
      }
    }
    if (!worst || wd < 12) return false;
    this.locked.delete(worst);
    return this.act({ type: "door", door: worst, mode: "secure" });
  }

  private blockWithRobot(v: OpView, tracks: OpView["tracks"]) {
    const sim = this.sim;
    const goal = objectiveSpot(sim);
    for (const tr of tracks) {
      const r = v.robots.find((rb) => rb.f === tr.f && rb.status === "active" && rb.order !== "block" && rb.battery > 15);
      if (!r) continue;
      // on the objective's floor the robot plugs the approach to it; elsewhere, a spot about eight steps ahead
      let spot: { x: number; y: number } | null = tr.f === goal.f ? { x: goal.x, y: goal.y } : null;
      if (!spot) {
        const path = this.route(tr.f, tr.x, tr.y)?.path;
        if (!path) continue;
        let along = 0;
        for (let i = 1; i < path.length; i++) {
          if (path[i].f !== tr.f) break;
          along += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
          if (path[i].kind === "walk" && along >= 8) {
            spot = path[i];
            break;
          }
        }
      }
      if (spot && this.act({ type: "robot", robot: r.id, order: "block", f: tr.f, x: spot.x, y: spot.y })) return;
    }
    void sim;
  }

  private lightUp(v: OpView, tracks: OpView["tracks"]) {
    const sim = this.sim;
    for (const tr of tracks) {
      const g = sim.lightGroupAt(tr.f, tr.x, tr.y);
      if (g < 0) continue;
      const l = sim.map.lights[g];
      if (l.fixedLevel !== null) continue;
      if (v.lightOn[g] && v.lights[g] > 0.3) continue;
      if (v.t - (this.litAt.get(l.id) ?? -99) < 20) continue;
      if (!v.lightOn[g] && this.act({ type: "light", light: l.id, on: true })) {
        this.litAt.set(l.id, v.t);
        return;
      }
    }
  }

  // ------------------------------------------------------------------ keeping the building running
  private maintain(v: OpView) {
    const s = this.skill;
    const sim = this.sim;
    if (this.has(v, "generator") && s > 0.25 && v.zones.some((z) => !z.powered) && v.gen.state === "off" && v.gen.fuel > 0)
      this.act({ type: "generator", on: true });
    if (this.has(v, "power"))
      for (const z of v.zones) if (!z.grid && !z.restoring && s > 0.3) this.act({ type: "power", zone: z.id, on: true });
    if (this.has(v, "fire") && v.fire.canOverride && v.res.overrides > 0 && s > 0.5) this.act({ type: "fireOverride" });
    if (this.has(v, "comms") && !v.comms.phone && v.comms.radio === "standby") this.act({ type: "radio" });
    if (this.has(v, "network") && s > 0.6 && v.events.some((e) => e.cat === "network" && e.text.startsWith("Network anomaly")))
      this.act({ type: "nvrReboot" });
    for (const c of v.cams) if (c.status === "interference" && s > 0.7 && v.res.maintenance > 2 && sim.map.choke.includes(c.id)) this.act({ type: "reboot", cam: c.id });

    // a tracked intruder who walked into a camera's view and was never seen there: that feed may be a loop
    if (s > 0.65 && v.res.maintenance > 1 && v.t - this.checkedAt > 30) {
      for (const tr of v.tracks) {
        const age = v.t - tr.at;
        if (age < 6 || age > 30) continue;
        for (const id of sim.map.choke) {
          const cam = sim.map.cameraById.get(id)!;
          const cs = v.cams.find((c) => c.id === id);
          if (!cs || cs.status !== "ok" || cam.floor !== tr.f || !v.op.viewing.includes(id)) continue;
          if (dist(cam.x, cam.y, tr.x, tr.y) > cam.def.range || !inCone(cam.x, cam.y, cs.yaw, cam.def.fov * DEG, cam.def.range, tr.x, tr.y)) continue;
          if (!sim.los(tr.f, cam.x, cam.y, tr.x, tr.y)) continue;
          // they were last seen in front of a live camera that has not seen them since
          if (v.actors.some((a) => a.id === tr.id && a.feeds.includes(id))) continue;
          if (this.act({ type: "reboot", cam: id })) {
            this.checkedAt = v.t;
            return;
          }
        }
      }
    }
  }
}
