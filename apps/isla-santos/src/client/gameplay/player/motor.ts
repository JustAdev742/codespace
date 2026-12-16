/**
 * Movement model + physical body, stepped together: the fixed-step core of the player (and of
 * any character that moves like one). No input, rendering or world queries: callers pass the
 * intent and the water level, which keeps it runnable in tests against real Rapier.
 */
import type { Vec3Like } from '../../core/contracts';
import type { PhysicsWorld } from '../../physics/physics';
import { CharacterBody } from './body';
import { afterPhysics, createMoveState, stepMovement, type MoveIntent, type MoveState } from './movement';

export class CharacterMotor {
  readonly body: CharacterBody;

  constructor(
    physics: PhysicsWorld,
    feet: Vec3Like,
    readonly move: MoveState = createMoveState(),
  ) {
    this.body = new CharacterBody(physics, feet);
  }

  /** One fixed step, before the physics step (which applies the body's movement). */
  step(intent: MoveIntent, waterLevel: number | null, dt: number): void {
    const s = this.move, b = this.body;
    stepMovement(s, intent, { grounded: b.grounded, waterDepth: waterLevel === null ? null : waterLevel - b.feet.y }, dt);
    b.move(s.vx * dt, s.vy * dt, s.vz * dt, !s.swimming);
    afterPhysics(s, b.moved, dt, b.grounded);
  }

  /** Put the feet at a point, at rest, facing `heading`. */
  place(p: Vec3Like, heading: number): void {
    this.body.teleport(p);
    const s = this.move;
    s.vx = s.vy = s.vz = 0;
    s.speed = 0;
    s.heading = heading;
    s.dirX = Math.sin(heading);
    s.dirZ = -Math.cos(heading);
    s.airTime = 0;
    s.swimming = false;
  }

  dispose(): void {
    this.body.dispose();
  }
}
