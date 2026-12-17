import type { Context } from '../../core/context';
import { AudioToken, HudToken, LocalPlayerToken, WorldQueryToken, type AudioApi, type HudApi, type LocalPlayerApi } from '../../core/contracts';
import { registerDebug } from '../../core/debug';
import { Phase, type System } from '../../core/engine';
import { EconomyServiceToken } from '../../net/services/tokens';
import { PeopleToken } from '../../people';
import { SceneToken } from '../../render/renderer';
import { catalog } from '../../../shared/services/catalog';
import type { EconomyService } from '../../../shared/services/api';
import { MissionCast, type CastMember } from './cast';
import { MissionMarkers } from './markers';
import { MissionRunner, type MissionEvent, type MissionScript } from './runner';

/** The glowing cylinder where a job is picked up (m). */
const START_RADIUS = 1.3;
/** Standing this close to its centre on foot starts the job (m); a vehicle needs to be nearly stopped within VEHICLE_START. */
const START_REACH = START_RADIUS + 0.4;
const VEHICLE_START = 3.5;
const VEHICLE_START_SPEED = 3;
/** After a result, a job's marker comes back for someone who has walked this far from it (m). */
const REARM = START_REACH + 2.5;
const TARGET_BLIP = 'mission:target';
const STOP_MARKER = 'stop';

/**
 * Missions (gameplay, single-player): the jobs on the map, their markers, and the attempt in
 * progress. A job is picked up by walking into its yellow cylinder (or rolling to a stop in it);
 * the runner then sets each stop as the target (marker, blip, mission waypoint and so the GPS
 * line), and its lines and objectives go to the HUD. The time limit counts down in the HUD's
 * top-right column. At the last stop the economy service pays from the catalogue (payout and
 * speed bonus by the time taken), and the job rests for its cooldown before it is offered again.
 *
 * Time is simulation time (fixedUpdate), so a paused game stops the clock.
 */
export class MissionSystem implements System {
  readonly name = 'missions';
  readonly phase = Phase.Gameplay + 40;
  #hud: HudApi | null = null;
  #player: LocalPlayerApi | null = null;
  #audio: AudioApi | null = null;
  #economy: EconomyService | null = null;
  #markers: MissionMarkers | null = null;
  #cast: MissionCast | null = null;
  #runner: MissionRunner | null = null;
  #simTime = 0;
  /** Simulation time at which each job is offered again (its cooldown after a paid run). */
  readonly #readyAt = new Map<string, number>();
  /** Jobs whose marker waits for the player to step away first (just finished or failed there). */
  readonly #disarmed = new Set<string>();
  /** Jobs whose start marker and blip are shown. */
  readonly #offered = new Set<string>();
  #lastReal = -1;
  /** Results so far, for the debug command and the browser test. */
  readonly results: Array<{ id: string; result: 'passed' | 'failed'; elapsedS: number; reason?: string; cash?: number; bonus?: number; xp?: number; error?: string }> = [];

  constructor(private readonly jobs: readonly MissionScript[]) {}

  init(ctx: Context): void {
    this.#hud = ctx.tryGet(HudToken) ?? null;
    this.#player = ctx.tryGet(LocalPlayerToken) ?? null;
    this.#audio = ctx.tryGet(AudioToken) ?? null;
    this.#economy = ctx.tryGet(EconomyServiceToken) ?? null;
    const world = ctx.tryGet(WorldQueryToken) ?? null;
    this.#markers = new MissionMarkers(world);
    // The walkable top under a point (a pavement, a forecourt), once its ground has streamed in.
    const ground = (x: number, z: number): number | null => {
      if (!world) return 0;
      if (world.isReady && !world.isReady(x, z, 3)) return null;
      const g = world.groundHeight(x, z);
      const top = world.surfaceBelow(x, g + 3, z);
      return top !== null && top > g - 1 ? top : g;
    };
    this.#cast = new MissionCast(() => ctx.tryGet(PeopleToken) ?? null, ground);
    ctx.get(SceneToken).add(this.#markers.group, this.#cast.group);
    this.#offerJobs();

    registerDebug('missions', () => ({
      running: this.#runner
        ? { id: this.#runner.script.id, state: this.#runner.state, stop: this.#runner.index, elapsed: +this.#runner.elapsed.toFixed(1), remaining: +this.#runner.remaining.toFixed(1) }
        : null,
      offered: [...this.#offered],
      markers: this.#markers?.ids() ?? [],
      cast: this.#cast?.present() ?? [],
      results: this.results,
      jobs: this.jobs.map((j) => ({ id: j.id, title: j.title, start: j.start, stops: j.stops.map((s) => ({ x: s.x, z: s.z, radius: s.radius, label: s.label, stop: !!s.stop })) })),
    }));
    registerDebug('missionStart', (id: string) => {
      const job = this.jobs.find((j) => j.id === id || j.id === `mission:${id}`);
      if (!job) throw new Error(`no job ${id}`);
      if (this.#runner?.state === 'running') throw new Error('a job is already running');
      this.#start(job);
      return job.id;
    });
    registerDebug('missionAbandon', () => {
      if (this.#runner) this.#apply(this.#runner.abandon('You walked away from the job.'));
      return this.#runner?.state ?? null;
    });
  }

  fixedUpdate(dt: number): void {
    this.#simTime += dt;
    const player = this.#player;
    if (!player) return;
    const s = player.snapshot();
    const p = s.position;
    const speed = Math.hypot(s.velocity.x, s.velocity.z);
    const runner = this.#runner;
    if (runner) {
      const wasRunning = runner.state === 'running';
      this.#apply(runner.step(dt, { x: p.x, z: p.z, speed, mode: s.mode }));
      if (runner.state === 'running') this.#hud?.setTimer({ label: 'Time', seconds: runner.remaining });
      else if (wasRunning) this.#hud?.setTimer(null);
      if (runner.state !== 'running' && !runner.talking) {
        this.#runner = null;
        this.#offerJobs();
      }
      return;
    }
    // Between jobs: offer the ones that are ready, and start one the player walks into.
    this.#offerJobs();
    if (s.mode === 'dead' || s.mode === 'ragdoll' || s.mode === 'falling') return;
    for (const job of this.jobs) {
      if (!this.#offered.has(job.id)) continue;
      const d = Math.hypot(p.x - job.start.x, p.z - job.start.z);
      if (this.#disarmed.has(job.id)) {
        if (d > REARM) this.#disarmed.delete(job.id);
        continue;
      }
      const inside = s.mode === 'vehicle' ? d < VEHICLE_START && speed < VEHICLE_START_SPEED : d < START_REACH;
      if (inside) {
        this.#start(job);
        return;
      }
    }
  }

  update(dt: number): void {
    // The markers glow on in real time, paused or not.
    const now = performance.now() / 1000;
    const realDt = this.#lastReal < 0 ? 0 : Math.min(0.25, now - this.#lastReal);
    this.#lastReal = now;
    this.#markers?.update(realDt);
    // The people stand still while the game is paused (dt is 0 then).
    const player = this.#player;
    if (this.#cast && player) {
      this.#cast.sync(this.#castWanted());
      const p = player.snapshot().position;
      this.#cast.update(dt, p);
    }
  }

  dispose(): void {
    this.#markers?.group.removeFromParent();
    this.#markers?.dispose();
    this.#cast?.group.removeFromParent();
    this.#cast?.dispose();
  }

  /**
   * Who should be standing in the world: the giver of every job on offer (and of the one
   * running, until its first stop is reached), and the people at the running job's stops, each
   * from the start until they have said their lines (so someone the player reaches before
   * their model is ready still appears to say them). The cast builds only those near the
   * player, and keeps anyone it has built until the player has walked away.
   */
  #castWanted(): CastMember[] {
    const out: CastMember[] = [];
    const runner = this.#runner;
    for (const job of this.jobs) {
      const running = runner?.script.id === job.id ? runner : null;
      if (job.giver && (this.#offered.has(job.id) || (running?.state === 'running' && running.index === 0))) out.push(job.giver);
      if (!running) continue;
      job.stops.forEach((s, i) => {
        const ahead = running.state === 'running' && running.index <= i;
        const speaking = running.index === i + 1 && running.talking;
        if (s.who && (ahead || speaking)) out.push(s.who);
      });
    }
    return out;
  }

  /** Shows the start marker and blip of every job that is ready, and hides the others. */
  #offerJobs(): void {
    const hud = this.#hud, markers = this.#markers;
    const busy = this.#runner !== null;
    for (const job of this.jobs) {
      const ready = !busy && this.#simTime >= (this.#readyAt.get(job.id) ?? 0);
      const shown = this.#offered.has(job.id);
      if (ready === shown) continue;
      const id = `job:${job.id}`;
      if (ready) {
        this.#offered.add(job.id);
        markers?.set(id, 'start', job.start.x, job.start.z, START_RADIUS);
        hud?.setBlip({ id, x: job.start.x, z: job.start.z, icon: 'mission', label: `${job.title}: ${job.start.label}` });
      } else {
        this.#offered.delete(job.id);
        markers?.remove(id);
        hud?.removeBlip(id);
      }
    }
  }

  #start(job: MissionScript): void {
    const def = catalog.mission(job.id);
    if (!def) throw new Error(`${job.id} is not in the catalogue`);
    this.#runner = new MissionRunner(job, def.timeLimitS);
    this.#offerJobs();
    this.#audio?.play('checkpoint');
    this.#hud?.banner(job.title, job.start.label, 3.5);
    this.#hud?.setTimer({ label: 'Time', seconds: this.#runner.remaining });
    this.#apply(this.#runner.begin());
  }

  #apply(events: readonly MissionEvent[]): void {
    const hud = this.#hud, runner = this.#runner;
    if (!runner) return;
    for (const e of events) {
      switch (e.type) {
        case 'say':
          hud?.subtitle(e.line[0], e.line[1], Math.max(1.5, e.line[2]));
          break;
        case 'objective':
          hud?.setObjective(e.text);
          break;
        case 'target':
          if (e.stop) {
            this.#markers?.set(STOP_MARKER, 'zone', e.stop.x, e.stop.z, e.stop.radius);
            hud?.setBlip({ id: TARGET_BLIP, x: e.stop.x, z: e.stop.z, icon: 'mission', label: e.stop.label, pinned: true });
            hud?.setWaypoint(e.stop.x, e.stop.z, 'mission');
          } else {
            this.#markers?.remove(STOP_MARKER);
            hud?.removeBlip(TARGET_BLIP);
            if (hud?.waypoint()?.kind === 'mission') hud.clearWaypoint();
          }
          break;
        case 'reached':
          this.#audio?.play('checkpoint');
          break;
        case 'passed':
          this.#passed(runner.script, e.elapsedS);
          break;
        case 'failed':
          this.#audio?.play('mission_failed');
          hud?.banner('Mission failed', e.reason, 4.5);
          this.results.push({ id: runner.script.id, result: 'failed', elapsedS: +runner.elapsed.toFixed(1), reason: e.reason });
          this.#disarmed.add(runner.script.id);
          break;
      }
    }
  }

  #passed(job: MissionScript, elapsedS: number): void {
    const hud = this.#hud;
    const def = catalog.mission(job.id)!;
    this.#audio?.play('mission_passed');
    this.#disarmed.add(job.id);
    this.#readyAt.set(job.id, this.#simTime + def.cooldownS);
    const record = { id: job.id, result: 'passed' as const, elapsedS: +elapsedS.toFixed(1) };
    const economy = this.#economy;
    if (!economy) {
      hud?.banner('Mission passed', job.title, 5);
      this.results.push(record);
      return;
    }
    economy.payout({ missionId: job.id, elapsedS }).then(
      (r) => {
        hud?.banner('Mission passed', `${job.title} · $${r.cash.toLocaleString('en-US')}`, 5);
        hud?.notify(r.bonus > 0 ? `+$${r.cash.toLocaleString('en-US')}, with a $${r.bonus.toLocaleString('en-US')} speed bonus` : `+$${r.cash.toLocaleString('en-US')}`, { kind: 'money' });
        hud?.notify(`+${r.xp} RP${r.levelsGained > 0 ? ` · rank ${r.repLevel}` : ''}`, { kind: 'success' });
        this.results.push({ ...record, cash: r.cash, bonus: r.bonus, xp: r.xp });
      },
      (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        hud?.banner('Mission passed', job.title, 5);
        hud?.notify(`Not paid: ${message}`, { kind: 'warning' });
        this.results.push({ ...record, error: message });
      },
    );
  }
}
