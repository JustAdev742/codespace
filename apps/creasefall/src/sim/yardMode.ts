import { BALANCE, DT, RARITIES } from '../config/balance.ts';
import type { Rarity, Stock } from '../config/balance.ts';
import type { Spot } from './build.ts';
import type { Fighter } from './fighter.ts';
import { BRIDGE, DOME, PANEL, SLOPE } from './pieceShapes.ts';
import type { Interactable, Mode, Sim } from './sim.ts';
import { GROUND, YARD } from './yard.ts';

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

interface TowerPart extends Spot { stock: Stock; cut?: number }
const part = (kind: Spot['kind'], i: number, j: number, k: number, dir: number, stock: Stock = 0, cut = 0): TowerPart => ({ kind, i, j, k, dir, stock, cut });

/** A lookout on one leg. The first piece carries all the others. */
const TOWER: readonly TowerPart[] = [
  part(PANEL, -10, 0, -8, 2),
  part(BRIDGE, -10, 1, -8, 0), part(BRIDGE, -9, 1, -8, 0),
  part(PANEL, -10, 1, -8, 2, 0, 5), part(PANEL, -9, 1, -8, 2, 0, 4), part(PANEL, -10, 1, -8, 1, 1), part(PANEL, -9, 1, -8, 3, 2), part(PANEL, -10, 1, -8, 0, 0, 2), part(PANEL, -9, 1, -8, 0, 2),
  part(BRIDGE, -10, 2, -8, 0), part(BRIDGE, -9, 2, -8, 0, 1),
  part(DOME, -10, 2, -8, 0, 0, 5), part(SLOPE, -9, 2, -8, 1, 0), part(PANEL, -9, 2, -8, 2, 0, 7),
];

/** Rules of the Proof Yard: practice partners that refold, a ring-target drill, a timed course and a floor for folding. */
export class YardMode implements Mode {
  readonly interactables: Interactable[] = [
    { id: 'drill', x: YARD.bell.x, y: GROUND, z: YARD.bell.z, radius: 2.3, label: 'Start the ring drill' },
    { id: 'stock', x: YARD.stock.x, y: GROUND, z: YARD.stock.z, radius: 2.3, label: 'Change paper stock' },
    { id: 'spar', x: YARD.sparStand.x, y: GROUND, z: YARD.sparStand.z, radius: 2.5, label: 'Start sparring' },
    { id: 'climb', x: YARD.climbStand.x, y: GROUND, z: YARD.climbStand.z, radius: 2, label: 'Start the climb' },
    { id: 'clear', x: YARD.clearStand.x, y: GROUND, z: YARD.clearStand.z, radius: 2, label: 'Clear away what you folded' },
  ];

  readonly drill: DrillState = {
    running: false, countdown: 0, left: 0, score: 0, hits: 0, shotsAtStart: 0, streak: 0, nextIn: 0, lastDisc: -1,
  };
  readonly course: CourseState = { running: false, gate: 0, time: 0 };
  readonly climb: ClimbState = { running: false, time: 0 };
  /** Ids of the tower's pieces in the order of its plan, -1 where one is missing, and how long since that changed. */
  private readonly tower: number[] = TOWER.map(() => -1);
  private standing = 0;
  private ruins = 0;
  sparrer: Fighter | null = null;
  player!: Fighter;

  start(sim: Sim): void {
    const { spawn } = sim.level;
    const player = sim.spawn('You', { kind: 'player' }, spawn.x, spawn.y, spawn.z, spawn.yaw);
    player.giveAll(1);
    player.infiniteReserve = player.infiniteSheets = true;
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

    this.raiseTower(sim);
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
    this.relabel();
  }

  private relabel(): void {
    const spar = this.sparrer?.brain;
    const label = (id: string, text: string): void => { this.interactables.find((i) => i.id === id)!.label = text; };
    label('drill', this.drill.running ? 'Stop the ring drill' : 'Start the ring drill');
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
    sim.folds.clear();
    this.raiseTower(sim);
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
    this.stepTower(sim);
    // The oldest pieces make room, so nobody can fill the yard up.
    if (sim.folds.pieces.size > y.maxPieces) for (const q of sim.folds.pieces.values()) if (q.owner >= 0) { sim.folds.remove(q, 'fell', -1); break; }
  }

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

  /** Folds whatever the tower is missing. A piece somebody put in its place stays, and the rest goes up around it. */
  private raiseTower(sim: Sim): number {
    let made = 0;
    TOWER.forEach((p, n) => {
      if (sim.folds.pieces.has(this.tower[n]!)) return;
      const piece = sim.folds.put(p, p.stock, -1);
      this.tower[n] = typeof piece === 'string' ? -1 : piece.id;
      if (typeof piece === 'string') return;
      if (p.cut) sim.folds.cut(piece, p.cut, -1);
      made++;
    });
    this.standing = this.towerLeft(sim);
    this.ruins = 0;
    return made;
  }

  private towerLeft(sim: Sim): number {
    let n = 0;
    for (const id of this.tower) if (sim.folds.pieces.has(id)) n++;
    return n;
  }

  private stepTower(sim: Sim): void {
    const left = this.towerLeft(sim), half = TOWER.length / 2;
    if (left !== this.standing) {
      if (left < half && this.standing >= half) sim.emit({ type: 'tower', phase: 'cut' });
      this.standing = left;
      this.ruins = 0;
      return;
    }
    if (left === TOWER.length) return;
    this.ruins += DT;
    if (this.ruins < BALANCE.yard.towerRefold) return;
    if (this.raiseTower(sim) > 0) sim.emit({ type: 'tower', phase: 'back' });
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
