// A scripted security operator for tests, balance runs and multiplayer rooms
// with no human operator. It plays from the operator view only, exactly like a
// person at the desk: it cycles feeds, tags what it sees, locks doors in front
// of tracked intruders, keeps the power up and calls the police. Skill (0..1)
// sets how fast it reacts and how many tools it uses.

import { applyOp, type OpCommand } from "./operator";
import { operatorView, type OpView } from "./views";
import type { Sim } from "./sim";
import type { Rng } from "./rng";
import { Rng as RngCtor } from "./rng";
import type { FloorId } from "./types";

const CHOKE = ["C17", "C20", "C09", "C25", "C01", "C03", "C02", "C21"];
const ROTATION = ["C13", "C14", "C26", "C15", "C16", "C18", "C19", "C05", "C06", "C07", "C08", "C04", "C10", "C11", "C12", "C22", "C23", "C24"];

export class OperatorBot {
  private rng: Rng;
  private nextThink = 0;
  private rotI = 0;
  private rotAt = 0;
  private seenAt = new Map<string, number>();
  private cursor = 0;
  private handled = new Set<string>();
  log: { t: number; cmd: OpCommand; ok: boolean; error?: string }[] = [];

  constructor(
    private sim: Sim,
    public skill: number,
    seed = 7,
  ) {
    this.rng = new RngCtor(seed);
  }

  private budget = 0;

  private act(cmd: OpCommand): boolean {
    // a person can only do a couple of things per second at the desk
    if (cmd.type !== "view" && this.budget <= 0) return false;
    if (cmd.type !== "view") this.budget--;
    const r = applyOp(this.sim, cmd);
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
    this.nextThink = sim.t + (1.6 - 1.1 * s) * this.rng.range(0.8, 1.25);
    this.budget = 1 + Math.floor(s * 2);
    const v = operatorView(sim, this.cursor);
    if (v.events.length) this.cursor = v.events[v.events.length - 1].id;

    this.chooseFeeds(v);
    this.tagVisible(v);
    this.respond(v);
    this.maintain(v);
  }

  private chooseFeeds(v: OpView) {
    const sim = this.sim;
    const slots = Math.max(2, Math.min(6, Math.floor(v.res.bandwidth)));
    const pinned = CHOKE.slice(0, Math.max(1, Math.round(1 + this.skill * 3)));
    const tracked = v.tracks.filter((tr) => v.t - tr.at < 20);
    const want: string[] = [];
    // follow tracked intruders with the camera covering their last position
    for (const tr of tracked) {
      const cam = this.bestCamFor(tr.f, tr.x, tr.y);
      if (cam && !want.includes(cam)) want.push(cam);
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
    const delay = 3 - 2.4 * this.skill;
    for (const a of v.actors) {
      if (a.kind !== "person" || a.tagged || !a.feeds.length) continue;
      const suspicious = a.look === "crew" || (this.skill > 0.6 && a.busy !== null);
      if (!suspicious) continue;
      const first = this.seenAt.get(a.id) ?? t;
      this.seenAt.set(a.id, first);
      if (t - first >= delay) this.act({ type: "tag", feed: a.feeds[0], actor: a.id });
    }
  }

  private respond(v: OpView) {
    const s = this.skill;
    const live = v.tracks.filter((tr) => v.t - tr.at < 30);
    if (!live.length && !v.events.some((e) => e.sev === "alert" || e.sev === "critical")) return;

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
    if (!live.length) return;

    // lock the way down, then the vault approach
    const onGround = live.some((tr) => tr.f === 0);
    const onBasement = live.some((tr) => tr.f === 1);
    const lockOrder = onGround
      ? ["d_stairs_l0_s", "d_stairs_l0_n", "d_vault_entry", "d_vault_service"]
      : ["d_vault_entry", "d_vault_service", "d_stairs_b1_s", "d_server"];
    const budget = Math.round(1 + s * 3);
    let used = 0;
    for (const id of lockOrder) {
      if (used >= budget) break;
      const di = this.sim.map.doorById.get(id)!.index;
      const d = v.doors[di];
      if (d.mode === "lockdown" || d.forced || !d.powered) continue;
      if (v.res.lockUsed >= v.res.lockCap) break;
      this.act({ type: "door", door: id, mode: "lockdown" });
      used++;
    }
    if (onGround && this.has(v, "elevator") && !v.elevator.locked) this.act({ type: "elevator", locked: true });
    if (onBasement && s > 0.4 && this.has(v, "robots")) {
      const r = v.robots.find((rb) => rb.f === 1 && rb.status === "active" && rb.order !== "block" && rb.battery > 15);
      if (r) this.act({ type: "robot", robot: r.id, order: "block", f: 1, x: 32, y: 11 });
    }
    if (onBasement && s > 0.6 && this.has(v, "shutters")) {
      const sh = this.sim.map.doorById.get("s_parking")!.index;
      if (!v.doors[sh].down && v.res.overrides > 1) this.act({ type: "shutter", door: "s_parking", down: true });
    }
    if (s > 0.6 && this.has(v, "vaultlock")) {
      const vi = this.sim.map.doorById.get("v_vault")!.index;
      const inVault = live.some((tr) => tr.f === 1 && tr.x >= 33 && tr.y >= 13);
      if (v.doors[vi].vaultOpen && inVault && !v.doors[vi].closing && v.res.overrides > 0) this.act({ type: "vaultLock" });
    }
    if (s > 0.35 && this.has(v, "alarms")) {
      const tr = live[0];
      const room = this.sim.map.floors[tr.f].room[Math.floor(tr.y) * 52 + Math.floor(tr.x)];
      const zone = room >= 0 ? this.sim.map.rooms[room].def.alarm : null;
      if (zone) {
        const al = v.alarms.find((a) => a.id === zone);
        if (al && !al.active && al.readyIn === 0 && this.rng.chance(0.12)) this.act({ type: "alarm", zone });
      }
    }
  }

  private maintain(v: OpView) {
    const s = this.skill;
    if (this.has(v, "generator") && s > 0.25 && v.zones.some((z) => !z.powered) && v.gen.state === "off" && v.gen.fuel > 0)
      this.act({ type: "generator", on: true });
    if (this.has(v, "power"))
      for (const z of v.zones) if (!z.grid && !z.restoring && s > 0.3) this.act({ type: "power", zone: z.id, on: true });
    if (this.has(v, "fire") && v.fire.canOverride && v.res.overrides > 0 && s > 0.5) this.act({ type: "fireOverride" });
    if (this.has(v, "comms") && !v.comms.phone && v.comms.radio === "standby") this.act({ type: "radio" });
    if (this.has(v, "network") && s > 0.6 && v.events.some((e) => e.cat === "network" && e.text.startsWith("Network anomaly")))
      this.act({ type: "nvrReboot" });
    for (const c of v.cams) if (c.status === "interference" && s > 0.7 && v.res.maintenance > 2 && CHOKE.includes(c.id)) this.act({ type: "reboot", cam: c.id });
  }
}
