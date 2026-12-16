import { describe, expect, it } from 'vitest';
import { afterPhysics, createMoveState, gaitOf, headingOf, MOVE, modeOf, stepMovement, type MoveIntent, type MoveState } from './movement';

const DT = 1 / 60;

/** Flat ground at `ground(x)` (default 0) with optional water; integrates position like the capsule would. */
class Sim {
  s: MoveState;
  x = 0;
  y = 0;
  z = 0;
  constructor(
    heading = 0,
    readonly ground: (x: number, z: number) => number = () => 0,
    readonly water: number | null = null,
  ) {
    this.s = createMoveState(heading);
  }
  step(intent: Partial<MoveIntent>, n = 1): void {
    for (let i = 0; i < n; i++) {
      const g = this.ground(this.x, this.z);
      const grounded = this.y <= g + 1e-6;
      const waterDepth = this.water === null ? null : this.water - this.y;
      stepMovement(this.s, { x: 0, z: 0, sprint: false, walk: false, jump: false, crouchToggle: false, ...intent }, { grounded, waterDepth }, DT);
      const nx = this.x + this.s.vx * DT, nz = this.z + this.s.vz * DT;
      let ny = this.y + this.s.vy * DT;
      const ng = this.ground(nx, nz);
      // Snap down small drops when grounded (stairs), like the controller's snap-to-ground.
      if (grounded && this.s.vy <= 0 && ny > ng - 0.35 && ny < ng + 0.35) ny = ng;
      if (ny < ng) ny = ng;
      const moved = { x: nx - this.x, y: ny - this.y, z: nz - this.z };
      this.x = nx;
      this.y = ny;
      this.z = nz;
      afterPhysics(this.s, moved, DT, ny <= ng + 1e-6);
    }
  }
}

const north: Partial<MoveIntent> = { x: 0, z: -1 };

describe('on-foot movement', () => {
  it('runs by default, sprints and walks on request, and stays under the server limits', () => {
    const sim = new Sim();
    sim.step(north, 30);
    expect(sim.s.speed).toBeGreaterThan(MOVE.run * 0.95);
    expect(sim.s.speed).toBeLessThanOrEqual(MOVE.run);
    sim.step({ ...north, sprint: true }, 60);
    expect(sim.s.speed).toBeCloseTo(MOVE.sprint, 3);
    sim.step({ ...north, walk: true }, 60);
    expect(sim.s.speed).toBeCloseTo(MOVE.walk, 3);
    // Online validator (catalogMovement.ts): on foot 9 m/s, swimming 4 m/s, rise 7 m/s.
    expect(MOVE.sprint).toBeLessThan(9);
    expect(MOVE.swimSprint).toBeLessThan(4);
    expect(MOVE.jumpSpeed + 0.6).toBeLessThan(7);
  });

  it('reaches running speed in about half a second and stops in about a third', () => {
    const sim = new Sim();
    let t = 0;
    while (sim.s.speed < MOVE.run * 0.95 && t < 2) {
      sim.step(north);
      t += DT;
    }
    expect(t).toBeGreaterThan(0.3);
    expect(t).toBeLessThan(0.6);
    t = 0;
    while (sim.s.speed > 0.05 && t < 2) {
      sim.step({});
      t += DT;
    }
    expect(t).toBeLessThan(0.4);
  });

  it('turns in arcs at speed and faces where it goes', () => {
    const sim = new Sim();
    sim.step({ ...north, sprint: true }, 90);
    // Hard right (east) at a sprint: the direction swings over several frames, not at once.
    sim.step({ x: 1, z: 0, sprint: true }, 3);
    const mid = headingOf(sim.s.dirX, sim.s.dirZ);
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(Math.PI / 2 - 0.1);
    sim.step({ x: 1, z: 0, sprint: true }, 40);
    expect(headingOf(sim.s.dirX, sim.s.dirZ)).toBeCloseTo(Math.PI / 2, 2);
    expect(sim.s.heading).toBeCloseTo(Math.PI / 2, 1);
    expect(sim.s.speed).toBeGreaterThan(MOVE.sprint * 0.9);
  });

  it('skids to a stop before reversing at speed', () => {
    const sim = new Sim();
    sim.step({ ...north, sprint: true }, 90);
    const speeds: number[] = [];
    for (let i = 0; i < 60; i++) {
      sim.step({ x: 0, z: 1, sprint: true });
      speeds.push(sim.s.speed * Math.sign(-sim.s.dirZ));
    }
    // Still travelling north (positive) at first, slowing down, then south.
    expect(speeds[2]!).toBeGreaterThan(4);
    expect(speeds[2]!).toBeLessThan(MOVE.sprint);
    expect(speeds[59]!).toBeLessThan(-3);
    expect(Math.abs(sim.s.heading)).toBeGreaterThan(Math.PI - 0.2);
  });

  it('jumps about 0.8 m and lands', () => {
    const sim = new Sim();
    sim.step({ jump: true });
    let apex = 0;
    for (let i = 0; i < 120 && (i < 5 || sim.y > 0); i++) {
      sim.step({});
      apex = Math.max(apex, sim.y);
    }
    expect(apex).toBeGreaterThan(0.7);
    expect(apex).toBeLessThan(1.0);
    expect(sim.y).toBe(0);
    expect(sim.s.grounded).toBe(true);
  });

  it('forgives a late jump off a ledge but not a very late one', () => {
    const ledge = (x: number, z: number) => (z > -3 ? 0 : -5);
    const late = (frames: number) => {
      const sim = new Sim(0, ledge);
      sim.step(north, 60);
      // Run off the edge, then press jump some frames later.
      while (sim.z > -3) sim.step(north);
      sim.step(north, frames);
      const y0 = sim.y;
      sim.step({ ...north, jump: true });
      sim.step(north, 6);
      return sim.y - y0;
    };
    expect(late(3)).toBeGreaterThan(0.1);
    expect(late(14)).toBeLessThan(0);
  });

  it('buffers a jump pressed just before landing', () => {
    const sim = new Sim();
    sim.step({ jump: true });
    // Fall back down; press jump while still slightly above the ground.
    while (!(sim.s.vy < 0 && sim.y < 0.15)) sim.step({});
    sim.step({ jump: true });
    for (let i = 0; i < 20 && sim.y > 0; i++) sim.step({});
    sim.step({}, 3);
    expect(sim.s.vy).toBeGreaterThan(2);
  });

  it('crouches, moves slowly, and stands up on jump', () => {
    const sim = new Sim();
    sim.step({ crouchToggle: true });
    expect(sim.s.crouched).toBe(true);
    sim.step(north, 60);
    expect(sim.s.speed).toBeCloseTo(MOVE.crouch, 3);
    sim.step({ ...north, jump: true });
    expect(sim.s.crouched).toBe(false);
    expect(sim.s.vy).toBeLessThanOrEqual(0);
  });

  it('swims in deep water with the chest at the surface', () => {
    // Sea floor 3 m below the surface.
    const sim = new Sim(0, () => -3, 0);
    sim.y = -3;
    sim.step(north, 240);
    expect(sim.s.swimming).toBe(true);
    expect(modeOf(sim.s)).toBe('swimming');
    expect(sim.y).toBeCloseTo(-MOVE.floatDepth, 1);
    expect(sim.s.speed).toBeCloseTo(MOVE.swim, 3);
    sim.step({ ...north, sprint: true }, 120);
    expect(sim.s.speed).toBeCloseTo(MOVE.swimSprint, 3);
  });

  it('reports falling after a long drop, and a sensible gait', () => {
    const sim = new Sim(0, (x, z) => (z > -3 ? 30 : 0));
    sim.y = 30;
    while (sim.z > -3) sim.step(north);
    sim.step(north, 20);
    expect(modeOf(sim.s)).toBe('onfoot');
    sim.step(north, 25);
    expect(modeOf(sim.s)).toBe('falling');
    expect(gaitOf(0)).toBe(0);
    expect(gaitOf(MOVE.walk)).toBe(1);
    expect(gaitOf(MOVE.run)).toBe(2);
    expect(gaitOf(MOVE.sprint)).toBe(3);
  });

  it('loses speed against a wall instead of running in place at full speed', () => {
    const s = createMoveState(0);
    for (let i = 0; i < 60; i++) stepMovement(s, { x: 0, z: -1, sprint: true, walk: false, jump: false, crouchToggle: false }, { grounded: true, waterDepth: null }, DT);
    for (let i = 0; i < 30; i++) {
      stepMovement(s, { x: 0, z: -1, sprint: true, walk: false, jump: false, crouchToggle: false }, { grounded: true, waterDepth: null }, DT);
      afterPhysics(s, { x: 0, y: 0, z: 0 }, DT, true);
    }
    expect(s.speed).toBeLessThan(0.5);
  });
  describe('aiming (strafe)', () => {
    const east: Partial<MoveIntent> = { x: 1, z: 0 };
    it('keeps facing the aim while moving sideways, at aiming speed', () => {
      const sim = new Sim(0);
      sim.step({ ...east, face: 0, sprint: true }, 90);
      expect(sim.s.heading).toBeCloseTo(0, 3);
      expect(sim.s.speed).toBeCloseTo(MOVE.aim, 3);
      expect(sim.s.vx).toBeGreaterThan(MOVE.aim * 0.99);
      expect(Math.abs(sim.s.vz)).toBeLessThan(1e-3);
    });

    it('backs up without a skid or a turn', () => {
      const sim = new Sim(0);
      sim.step({ ...north, face: 0 }, 60);
      sim.step({ x: 0, z: 1, face: 0 }, 60);
      expect(sim.s.vz).toBeCloseTo(MOVE.aim, 2);
      expect(sim.s.heading).toBeCloseTo(0, 3);
    });

    it('squares up to a new aim heading within a fraction of a second', () => {
      const sim = new Sim(0);
      sim.step({ face: Math.PI / 2 }, 6);
      expect(sim.s.heading).toBeGreaterThan(1.2);
      sim.step({ face: Math.PI / 2 }, 6);
      expect(sim.s.heading).toBeCloseTo(Math.PI / 2, 3);
    });

    it('goes back to turn-to-travel once the gun is lowered', () => {
      const sim = new Sim(0);
      sim.step({ ...east, face: 0 }, 60);
      sim.step(east, 60);
      expect(sim.s.heading).toBeCloseTo(Math.PI / 2, 2);
      expect(sim.s.speed).toBeGreaterThan(MOVE.aim);
    });

    it('crouch-walks while aiming crouched, and swimming ignores the aim', () => {
      const sim = new Sim(0);
      sim.step({ crouchToggle: true }, 1);
      sim.step({ ...east, face: 0 }, 90);
      expect(sim.s.speed).toBeCloseTo(MOVE.crouch, 3);
      const swim = new Sim(0, () => -5, 0);
      swim.y = -MOVE.floatDepth;
      swim.step({ ...east, face: 0 }, 120);
      expect(swim.s.heading).toBeGreaterThan(1.2);
    });
  });
});
