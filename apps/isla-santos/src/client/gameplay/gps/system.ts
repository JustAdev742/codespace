import type { Context } from '../../core/context';
import { HudToken, LocalPlayerToken, WorldDataToken, type HudApi, type LocalPlayerApi } from '../../core/contracts';
import { registerDebug } from '../../core/debug';
import { Phase, type System } from '../../core/engine';
import { GpsPlanner, nearestOnLine, type GpsLine } from '../../../shared/sim/nav/gps';
import { LaneGraph } from '../../../shared/sim/nav/laneGraph';

/** Further than this from the line (m), the player has left it: plan again. */
const OFF_LINE = 22;
/** Plans at most this often while the player is off the line (s of real time). */
const REPLAN_S = 1.2;
/** Without a line (the player is away from any road), tries again this often (s). */
const RETRY_S = 2;
/** How often the player's place along the line is checked (s). */
const TRACK_S = 0.2;

/**
 * GPS (gameplay): keeps the line along the roads from the player to the waypoint, the player's
 * own or a mission's, for the minimap and the map (HudApi.setRoute). It plans when the waypoint
 * changes, again when the player leaves the line, and trims the part already driven.
 *
 * The lane graph is the traffic system's when there is one (`graph`), otherwise one of its own,
 * built the first time a waypoint is set. Runs in update(), so a waypoint placed on the map
 * gets its line while the game is paused.
 */
export class GpsSystem implements System {
  readonly name = 'gps';
  readonly phase = Phase.Gameplay + 60;
  #hud: HudApi | null = null;
  #player: LocalPlayerApi | null = null;
  #ctx: Context | null = null;
  #planner: GpsPlanner | null = null;
  #line: GpsLine | null = null;
  #target: { x: number; z: number } | null = null;
  #seg = 0;
  #nextTrack = 0;
  #lastPlan = -Infinity;
  /** Plans made, and the time the last one took (ms), for the debug command. */
  plans = 0;
  lastPlanMs = 0;

  /** `graph` hands over another system's lane graph (traffic's) once it exists. */
  constructor(private readonly graph: () => LaneGraph | null = () => null) {}

  init(ctx: Context): void {
    this.#ctx = ctx;
    this.#hud = ctx.tryGet(HudToken) ?? null;
    this.#player = ctx.tryGet(LocalPlayerToken) ?? null;
    registerDebug('gps', () => ({
      target: this.#target,
      points: this.#line?.x.length ?? 0,
      length: this.#line ? Math.round(this.#line.length) : 0,
      seg: this.#seg,
      plans: this.plans,
      lastPlanMs: +this.lastPlanMs.toFixed(1),
    }));
  }

  update(): void {
    const hud = this.#hud, player = this.#player;
    if (!hud || !player) return;
    const wp = hud.waypoint();
    if (!wp) {
      if (this.#target) this.#clear(hud);
      return;
    }
    const now = performance.now() / 1000;
    const moved = !this.#target || Math.abs(wp.x - this.#target.x) > 0.5 || Math.abs(wp.z - this.#target.z) > 0.5;
    if (!moved && now < this.#nextTrack) return;
    this.#nextTrack = now + TRACK_S;
    const snap = player.snapshot();
    const p = snap.position;
    // A driver keeps going the way the car points; someone on foot may set off either way.
    const onFoot = snap.mode !== 'vehicle';
    if (moved) {
      this.#target = { x: wp.x, z: wp.z };
      this.#plan(hud, p.x, p.z, snap.heading, onFoot, p.y, wp.x, wp.z, now);
      return;
    }
    const line = this.#line;
    if (!line) {
      if (now - this.#lastPlan > RETRY_S) this.#plan(hud, p.x, p.z, snap.heading, onFoot, p.y, wp.x, wp.z, now);
      return;
    }
    const at = nearestOnLine(line, p.x, p.z, Math.max(0, this.#seg - 2));
    if (at.dist > OFF_LINE) {
      if (now - this.#lastPlan > REPLAN_S) this.#plan(hud, p.x, p.z, snap.heading, onFoot, p.y, wp.x, wp.z, now);
      return;
    }
    if (at.seg !== this.#seg) {
      this.#seg = at.seg;
      this.#show(hud, p.x, p.z);
    }
  }

  #plan(hud: HudApi, x: number, z: number, heading: number, onFoot: boolean, y: number, tx: number, tz: number, now: number): void {
    this.#lastPlan = now;
    const planner = this.#getPlanner();
    if (!planner) return;
    const t0 = performance.now();
    let line = planner.plan(x, z, tx, tz, heading, y);
    if (onFoot) {
      const back = planner.plan(x, z, tx, tz, heading + Math.PI, y);
      if (back && (!line || back.length < line.length)) line = back;
    }
    this.#line = line;
    this.lastPlanMs = performance.now() - t0;
    this.plans++;
    this.#seg = 0;
    if (this.#line) this.#show(hud, x, z);
    else hud.setRoute(null);
  }

  /** The line from the player's place along it to the end. */
  #show(hud: HudApi, x: number, z: number): void {
    const line = this.#line!;
    const from = Math.min(this.#seg + 1, line.x.length - 1);
    hud.setRoute({ x: [x, ...line.x.slice(from)], z: [z, ...line.z.slice(from)] });
  }

  #clear(hud: HudApi): void {
    this.#target = null;
    this.#line = null;
    hud.setRoute(null);
  }

  #getPlanner(): GpsPlanner | null {
    if (this.#planner) return this.#planner;
    let g = this.graph();
    if (!g) {
      const world = this.#ctx?.tryGet(WorldDataToken);
      if (!world) return null;
      g = new LaneGraph(world.roads);
    }
    this.#planner = new GpsPlanner(g);
    return this.#planner;
  }
}
