import { BALANCE, DT, RARITIES } from '../config/balance.ts';
import type { Rarity } from '../config/balance.ts';
import type { Fighter } from './fighter.ts';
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

/** Rules of the Proof Yard: practice partners that refold, a ring-target drill and a timed course. */
export class YardMode implements Mode {
  readonly interactables: Interactable[] = [
    { id: 'drill', x: YARD.bell.x, y: GROUND, z: YARD.bell.z, radius: 2.3, label: 'Start the ring drill' },
    { id: 'stock', x: YARD.stock.x, y: GROUND, z: YARD.stock.z, radius: 2.3, label: 'Change paper stock' },
    { id: 'spar', x: YARD.sparStand.x, y: GROUND, z: YARD.sparStand.z, radius: 2.5, label: 'Start sparring' },
  ];

  readonly drill: DrillState = {
    running: false, countdown: 0, left: 0, score: 0, hits: 0, shotsAtStart: 0, streak: 0, nextIn: 0, lastDisc: -1,
  };
  readonly course: CourseState = { running: false, gate: 0, time: 0 };
  sparrer: Fighter | null = null;
  player!: Fighter;

  start(sim: Sim): void {
    const { spawn } = sim.level;
    const player = sim.spawn('You', { kind: 'player' }, spawn.x, spawn.y, spawn.z, spawn.yaw);
    player.giveAll(1);
    player.infiniteReserve = true;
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
    sparrer.infiniteReserve = true;
    this.sparrer = sparrer;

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
    }
    this.relabel();
  }

  private relabel(): void {
    const spar = this.sparrer?.brain;
    this.interactables[0]!.label = this.drill.running ? 'Stop the ring drill' : 'Start the ring drill';
    this.interactables[2]!.label = spar?.kind === 'sparrer' && spar.active ? 'Stop sparring' : 'Start sparring';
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
  }

  private refold(sim: Sim, f: Fighter): void {
    const h = f.home;
    f.restore();
    f.place(h.x, h.y, h.z, h.yaw);
    f.report = null;
    if (f.brain.kind === 'player') {
      if (this.course.running) this.cancelCourse(sim);
      if (this.sparrer?.brain.kind === 'sparrer') { this.sparrer.brain.active = false; this.relabel(); }
    }
    sim.emit({ type: 'refold', fighter: f.id });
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
