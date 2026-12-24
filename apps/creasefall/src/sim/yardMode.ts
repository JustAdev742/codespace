import { BALANCE, DT, RARITIES } from '../config/balance.ts';
import type { Rarity, Stock } from '../config/balance.ts';
import type { Spot } from './build.ts';
import type { Fighter } from './fighter.ts';
import { BRIDGE, DOME, PANEL, SLOPE } from './pieceShapes.ts';
import type { Interactable, Mode, Sim } from './sim.ts';
import { GROUND, YARD } from './yard.ts';
import { clamp01, lerp, smoothstep } from '../core/math.ts';

export interface DrillState {
  running: boolean;
  countdown: number;
  left: number;
  score: number;
  hits: number;
  shotsAtStart: number;
  streak: number;
  nextIn: number;
  lastDisc: number;
}

export interface CourseState {
  running: boolean;
  /** Next gate to pass. */
  gate: number;
  time: number;
}

export interface ClimbState { running: boolean; time: number }

/** The practice tide. `t` counts the seconds of the phase it is in. */
export interface TideState { phase: 'low' | 'warn' | 'rise' | 'high' | 'fall'; t: number }

interface Part extends Spot { stock: Stock; cut?: number }
const part = (kind: Spot['kind'], i: number, j: number, k: number, dir: number, stock: Stock = 0, cut = 0): Part => ({ kind, i, j, k, dir, stock, cut });

/** A lookout on one leg. The first piece carries all the others. */
const TOWER: readonly Part[] = [
  part(PANEL, -10, 0, -8, 2),
  part(BRIDGE, -10, 1, -8, 0), part(BRIDGE, -9, 1, -8, 0),
  part(PANEL, -10, 1, -8, 2, 0, 5), part(PANEL, -9, 1, -8, 2, 0, 4), part(PANEL, -10, 1, -8, 1, 1), part(PANEL, -9, 1, -8, 3, 2), part(PANEL, -10, 1, -8, 0, 0, 2), part(PANEL, -9, 1, -8, 0, 2),
  part(BRIDGE, -10, 2, -8, 0), part(BRIDGE, -9, 2, -8, 0, 1),
  part(DOME, -10, 2, -8, 0, 0, 5), part(SLOPE, -9, 2, -8, 1, 0), part(PANEL, -9, 2, -8, 2, 0, 7),
];

/** A card shed in the dry grass. One wall is foil, one is vellum. */
const SHED: readonly Part[] = [
  part(PANEL, 7, 0, -13, 2, 0, 2), part(PANEL, 8, 0, -13, 2, 0, 5), part(PANEL, 7, 0, -13, 1, 0, 5), part(PANEL, 7, 0, -14, 1),
  part(PANEL, 8, 0, -13, 3, 1), part(PANEL, 8, 0, -14, 3, 2), part(PANEL, 7, 0, -14, 0), part(PANEL, 8, 0, -14, 0, 0, 2),
  part(BRIDGE, 7, 1, -13, 0), part(BRIDGE, 8, 1, -13, 0, 1), part(BRIDGE, 7, 1, -14, 0), part(BRIDGE, 8, 1, -14, 0),
  part(DOME, 7, 1, -14, 0, 0, 5),
];

/** A jetty over the shallows. Its legs stand in ink at high tide, its deck does not. */
const DOCK: readonly Part[] = [
  part(PANEL, -15, -1, -7, 1), part(PANEL, -15, -1, -6, 1), part(PANEL, -16, -1, -7, 1), part(PANEL, -16, -1, -6, 1),
  part(BRIDGE, -15, 0, -7, 0), part(BRIDGE, -15, 0, -6, 0), part(BRIDGE, -16, 0, -7, 0), part(BRIDGE, -16, 0, -6, 0), part(BRIDGE, -17, 0, -7, 0), part(BRIDGE, -17, 0, -6, 0),
  part(PANEL, -17, 0, -7, 1, 0, 5), part(PANEL, -17, 0, -7, 0, 0, 5), part(PANEL, -17, 0, -6, 1, 2), part(BRIDGE, -17, 1, -7, 0), part(BRIDGE, -17, 1, -6, 0),
  part(PANEL, -17, 0, -6, 2, 1, 5),
];

/** Something the yard folds by itself and mends when it has been taken apart. */
class Standing {
  /** Ids of its pieces in the order of the plan, -1 where one is missing. */
  private readonly ids: number[];
  private left = 0;
  private ruins = 0;
  private readonly plan: readonly Part[];
  private readonly wait: number;

  constructor(plan: readonly Part[], wait: number) { this.plan = plan; this.wait = wait; this.ids = plan.map(() => -1); }

  /** Folds whatever is missing. A piece somebody put in its place stays, and the rest goes up around it. */
  raise(sim: Sim): number {
    let made = 0;
    this.plan.forEach((p, n) => {
      if (sim.folds.pieces.has(this.ids[n]!)) return;
      const piece = sim.folds.put(p, p.stock, -1);
      this.ids[n] = typeof piece === 'string' ? -1 : piece.id;
      if (typeof piece === 'string') return;
      if (p.cut) sim.folds.cut(piece, p.cut, -1);
      made++;
    });
    this.left = this.count(sim);
    this.ruins = 0;
    return made;
  }

  private count(sim: Sim): number { return this.ids.reduce((n, id) => n + (sim.folds.pieces.has(id) ? 1 : 0), 0); }

  /** Waits for the dust to settle, then mends. Says when most of it came down and when it is back. */
  step(sim: Sim, held = false): 'cut' | 'back' | null {
    const left = this.count(sim), half = this.plan.length / 2;
    if (left !== this.left) {
      const fell = left < half && this.left >= half;
      this.left = left;
      this.ruins = 0;
      return fell ? 'cut' : null;
    }
    if (left === this.plan.length || held) return null;
    this.ruins += DT;
    return this.ruins >= this.wait && this.raise(sim) > 0 ? 'back' : null;
  }

  /** Whether any of it is on fire. */
  burning(sim: Sim): boolean { return this.ids.some((id) => (sim.folds.pieces.get(id)?.litAt ?? -1) >= 0); }
}

/**
 * Rules of the Proof Yard: practice partners that refold, a ring-target drill, a timed course, a floor
 * for folding, a field to burn and a tide to call in.
 */
export class YardMode implements Mode {
  readonly interactables: Interactable[] = [
    { id: 'drill', x: YARD.bell.x, y: GROUND, z: YARD.bell.z, radius: 2.3, label: 'Start the ring drill' },
    { id: 'stock', x: YARD.stock.x, y: GROUND, z: YARD.stock.z, radius: 2.3, label: 'Change paper stock' },
    { id: 'spar', x: YARD.sparStand.x, y: GROUND, z: YARD.sparStand.z, radius: 2.5, label: 'Start sparring' },
    { id: 'climb', x: YARD.climbStand.x, y: GROUND, z: YARD.climbStand.z, radius: 2, label: 'Start the climb' },
    { id: 'clear', x: YARD.clearStand.x, y: GROUND, z: YARD.clearStand.z, radius: 2, label: 'Clear away what you folded' },
    { id: 'match', x: YARD.matchStand.x, y: GROUND, z: YARD.matchStand.z, radius: 2.1, label: 'Light the field' },
    { id: 'vane', x: YARD.vaneStand.x, y: GROUND, z: YARD.vaneStand.z, radius: 2.1, label: 'Turn the wind' },
    { id: 'tide', x: YARD.tideStand.x, y: GROUND, z: YARD.tideStand.z, radius: 2.3, label: 'Call the tide in' },
  ];

  readonly drill: DrillState = {
    running: false, countdown: 0, left: 0, score: 0, hits: 0, shotsAtStart: 0, streak: 0, nextIn: 0, lastDisc: -1,
  };
  readonly course: CourseState = { running: false, gate: 0, time: 0 };
  readonly climb: ClimbState = { running: false, time: 0 };
  readonly tide: TideState = { phase: 'low', t: 0 };
  private readonly tower = new Standing(TOWER, BALANCE.yard.towerRefold);
  private readonly shed = new Standing(SHED, BALANCE.yard.propRefold);
  private readonly dock = new Standing(DOCK, BALANCE.yard.propRefold);
  sparrer: Fighter | null = null;
  player!: Fighter;

  start(sim: Sim): void {
    const { spawn } = sim.level;
    const player = sim.spawn('You', { kind: 'player' }, spawn.x, spawn.y, spawn.z, spawn.yaw);
    player.giveAll(1);
    player.infiniteReserve = player.infiniteSheets = true;
    player.gadgets = [{ id: 'fan', charge: BALANCE.fan.charges }, { id: 'blotter', charge: BALANCE.blotter.charges }];
    this.player = player;

    const south = Math.PI;
    const line = YARD.firingLine;
    const still = (name: string, x: number, d: number) => sim.spawn(name, { kind: 'still' }, x, GROUND + 0.1, line - d, south);
    still('Ten', -4, 10);
    still('Twenty-five', 3.6, 25);
    still('Fifty', -5.4, 50);
    still('Seventy-five', 4.6, 75);
    sim.spawn('Pacer', { kind: 'strafe', minX: -11.5, maxX: -2, dir: 1, jumps: false, t: 0 }, -8, GROUND + 0.1, line - 17, south);
    sim.spawn('Hopper', { kind: 'strafe', minX: 1.5, maxX: 12, dir: -1, jumps: true, t: 1 }, 7, GROUND + 0.1, line - 33, south);

    const post = YARD.sparPost;
    const sparrer = sim.spawn('Sparring partner', {
      kind: 'sparrer', seen: 0, burst: 0, pause: 0, side: 0, sideT: 0, errYaw: 0, errPitch: 0, active: false,
    }, post.x, GROUND + 0.1, post.z, -Math.PI / 2);
    sparrer.giveAll(0);
    sparrer.infiniteReserve = sparrer.infiniteSheets = true;
    this.sparrer = sparrer;

    this.build(sim);
    YARD.discs.forEach(([x, h, d], id) => {
      sim.discs.push({ id, x, y: GROUND + h + 0.55, z: line - d, radius: 0.55, bull: 0.2, up: false, upTime: 0, t: 9 });
    });
  }

  interact(sim: Sim, f: Fighter, id: string): void {
    if (f.brain.kind !== 'player') return;
    if (id === 'drill') {
      if (this.drill.running) this.endDrill(sim); else this.startDrill(sim);
    } else if (id === 'stock') {
      const next = (((f.weapon?.rarity ?? 0) + 1) % RARITIES.length) as Rarity;
      for (const s of f.slots) if (s) s.rarity = next;
      sim.emit({ type: 'stock', rarity: next });
    } else if (id === 'spar' && this.sparrer?.brain.kind === 'sparrer') {
      this.sparrer.brain.active = !this.sparrer.brain.active;
    } else if (id === 'climb') {
      if (this.climb.running) this.stopClimb(sim); else this.startClimb(sim);
    } else if (id === 'clear') this.clearFolds(sim);
    else if (id === 'match') this.strike(sim);
    else if (id === 'vane') sim.weather.shift(sim.emit);
    else if (id === 'tide') this.callTide(sim);
    this.relabel();
  }

  private relabel(): void {
    const spar = this.sparrer?.brain;
    const label = (id: string, text: string): void => { this.interactables.find((i) => i.id === id)!.label = text; };
    label('drill', this.drill.running ? 'Stop the ring drill' : 'Start the ring drill');
    label('tide', this.tide.phase === 'low' ? 'Call the tide in' : 'Send the tide out');
    label('climb', this.climb.running ? 'Stop the climb' : 'Start the climb');
    label('spar', spar?.kind === 'sparrer' && spar.active ? 'Stop sparring' : 'Start sparring');
  }

  private startDrill(sim: Sim): void {
    Object.assign(this.drill, {
      running: true, countdown: 1.2, left: BALANCE.yard.drillSeconds, score: 0, hits: 0,
      shotsAtStart: sim.shotsFired[this.player.id] ?? 0, streak: 0, nextIn: 0, lastDisc: -1,
    });
    sim.emit({ type: 'drill', phase: 'start', score: 0, hits: 0, shots: 0 });
  }

  private endDrill(sim: Sim): void {
    const d = this.drill;
    d.running = false;
    for (const disc of sim.discs) if (disc.up) { disc.up = false; disc.t = 0; }
    sim.emit({ type: 'drill', phase: 'end', score: d.score, hits: d.hits, shots: (sim.shotsFired[this.player.id] ?? 0) - d.shotsAtStart });
    this.relabel();
  }

  /** Stops every activity, for leaving the yard. */
  reset(sim: Sim): void {
    if (this.drill.running) this.endDrill(sim);
    if (this.course.running) this.cancelCourse(sim);
    if (this.climb.running) this.stopClimb(sim);
    sim.fire.clear();
    sim.folds.clear();
    sim.ink.reset();
    Object.assign(this.tide, { phase: 'low', t: 0 });
    this.build(sim);
    if (this.sparrer?.brain.kind === 'sparrer') this.sparrer.brain.active = false;
    this.relabel();
  }

  step(sim: Sim): void {
    const y = BALANCE.yard;
    for (const f of sim.fighters) {
      if (f.alive) {
        if (f.brain.kind !== 'player' && f.sinceHurt > 4 && (f.health < 100 || f.laminate < 100)) {
          f.health = Math.min(100, f.health + 1);
          f.laminate = Math.min(100, f.laminate + 1);
        }
        continue;
      }
      const wait = f.brain.kind === 'player' ? y.playerRefold : y.dummyRefold;
      if (f.downTime >= wait) this.refold(sim, f);
    }
    // Falling off the edge of the world is not a thing here, but swimming out is.
    const p = this.player;
    if (p.alive && p.pos.y < -2.6) this.refold(sim, p);
    this.stepDrill(sim);
    this.stepCourse(sim);
    this.stepClimb(sim);
    this.stepTide(sim);
    const fell = this.tower.step(sim);
    if (fell) sim.emit({ type: 'tower', phase: fell });
    this.shed.step(sim, sim.fire.burning.length > 0);
    this.dock.step(sim, this.tide.phase !== 'low');
    if (sim.tick % 30 === 0) sim.fire.regrow(y.regrow);
    // The oldest pieces make room, so nobody can fill the yard up.
    if (sim.folds.pieces.size > y.maxPieces) for (const q of sim.folds.pieces.values()) if (q.owner >= 0) { sim.folds.remove(q, 'fell', -1); break; }
  }

  /** The player has seen how it ended and folds up on the next tick. */
  hurry(): void { this.player.downTime = Math.max(this.player.downTime, BALANCE.yard.playerRefold); }

  private refold(sim: Sim, f: Fighter): void {
    const h = f.home;
    f.restore();
    f.place(h.x, h.y, h.z, h.yaw);
    f.report = null;
    if (f.brain.kind === 'player') {
      if (this.course.running) this.cancelCourse(sim);
      if (this.climb.running) this.stopClimb(sim);
      if (this.sparrer?.brain.kind === 'sparrer') { this.sparrer.brain.active = false; this.relabel(); }
    }
    sim.emit({ type: 'refold', fighter: f.id });
  }

  private clearFolds(sim: Sim): void { sim.folds.clear((q) => q.owner >= 0); }

  private build(sim: Sim): void { this.tower.raise(sim); this.shed.raise(sim); this.dock.raise(sim); }

  /** A match into the near edge of the burn field. */
  private strike(sim: Sim): void {
    const at = { x: YARD.matchStand.x, y: GROUND, z: YARD.field.z1 - 2 };
    sim.emit({ type: 'match', at });
    sim.fire.ignite(at, 3.4, this.player.id);
  }

  private callTide(sim: Sim): void {
    const t = this.tide, y = BALANCE.yard;
    if (t.phase === 'low') { t.phase = 'warn'; t.t = 0; sim.emit({ type: 'tide', phase: 'warn' }); return; }
    if (t.phase === 'fall') return;
    // Out again from wherever it has come to.
    const up = t.phase === 'high' ? 1 : t.phase === 'rise' ? clamp01(t.t / y.tideRise) : 0;
    t.phase = 'fall'; t.t = (1 - up) * y.tideFall;
    sim.emit({ type: 'tide', phase: 'fall' });
  }

  private stepTide(sim: Sim): void {
    const t = this.tide, y = BALANCE.yard, low = sim.level.inkLevel;
    if (t.phase === 'low') return;
    t.t += DT;
    const go = (phase: TideState['phase']): void => { t.phase = phase; t.t = 0; sim.emit({ type: 'tide', phase }); this.relabel(); };
    const height = (k: number): void => { sim.ink.level = lerp(low, y.tideLevel, smoothstep(0, 1, clamp01(k))); };
    if (t.phase === 'warn') { if (t.t >= y.tideWarn) go('rise'); }
    else if (t.phase === 'rise') { height(t.t / y.tideRise); if (t.t >= y.tideRise) go('high'); }
    else if (t.phase === 'high') { if (t.t >= y.tideHold) go('fall'); }
    else { height(1 - t.t / y.tideFall); if (t.t >= y.tideFall) { sim.ink.level = low; go('low'); } }
  }

  private startClimb(sim: Sim): void {
    this.clearFolds(sim);
    this.climb.running = true;
    this.climb.time = 0;
    sim.emit({ type: 'climb', phase: 'start', time: 0 });
  }

  private stopClimb(sim: Sim): void {
    this.climb.running = false;
    sim.emit({ type: 'climb', phase: 'cancel', time: this.climb.time });
    this.relabel();
  }

  private stepClimb(sim: Sim): void {
    const c = this.climb, p = this.player, r = YARD.ring;
    if (!c.running) return;
    c.time += DT;
    const flat = Math.hypot(p.pos.x - r.x, p.pos.z - r.z);
    if (!p.alive || c.time > 120 || flat > 60) { this.stopClimb(sim); return; }
    if (Math.hypot(flat, p.pos.y + 1 - (GROUND + r.h)) > 2) return;
    c.running = false;
    sim.emit({ type: 'climb', phase: 'end', time: c.time });
    this.relabel();
  }

  private stepDrill(sim: Sim): void {
    const d = this.drill;
    if (!d.running) return;
    if (!this.player.alive) { this.endDrill(sim); return; }
    if (d.countdown > 0) { d.countdown -= DT; return; }
    d.left -= DT;
    if (d.left <= 0) { d.left = 0; this.endDrill(sim); return; }
    d.nextIn -= DT;
    const up = sim.discs.filter((q) => q.up).length;
    if (d.nextIn <= 0 && up < 3) {
      const free = sim.discs.filter((q) => !q.up && q.t > 0.5 && q.id !== d.lastDisc);
      if (free.length > 0) {
        const disc = sim.rng.pick(free);
        disc.up = true;
        disc.t = 0;
        disc.upTime = BALANCE.yard.drillTargetLife;
        d.lastDisc = disc.id;
      }
      d.nextIn = up === 0 ? 0.22 : 0.62;
    }
  }

  /** The streak bonus rewards rhythm: every ring in a row is worth a little more. */
  discStruck(points: number): number {
    const d = this.drill;
    if (!d.running) return 0;
    const total = points + d.streak * BALANCE.yard.drillStreakBonus;
    d.score += total;
    d.hits++;
    d.streak++;
    return total;
  }

  discMissed(): void { this.drill.streak = 0; }

  private cancelCourse(sim: Sim): void {
    this.course.running = false;
    this.course.gate = 0;
    sim.emit({ type: 'course', phase: 'cancel', gate: 0, time: this.course.time });
  }

  private stepCourse(sim: Sim): void {
    const c = this.course;
    const p = this.player;
    if (!p.alive) { if (c.running) this.cancelCourse(sim); return; }
    if (c.running) c.time += DT;
    const at = (i: number): boolean => {
      const g = YARD.gates[i]!;
      const r = i === 5 ? 3.4 : 2.4;
      return Math.hypot(p.pos.x - g.x, p.pos.z - g.z) < r && Math.abs(p.pos.y - (GROUND + g.h)) < 2.6;
    };
    // Running back through the start restarts the clock.
    if ((!c.running || c.time > 2) && at(0) && p.vel.z < -1.5) {
      c.running = true;
      c.gate = 1;
      c.time = 0;
      sim.emit({ type: 'course', phase: 'start', gate: 0, time: 0 });
      return;
    }
    if (!c.running) return;
    if (c.time > 180) { this.cancelCourse(sim); return; }
    if (!at(c.gate)) return;
    const last = c.gate === YARD.gates.length - 1;
    sim.emit({ type: 'course', phase: last ? 'end' : 'gate', gate: c.gate, time: c.time });
    if (last) { c.running = false; c.gate = 0; } else c.gate++;
  }
}
