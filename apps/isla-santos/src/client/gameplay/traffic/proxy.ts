/**
 * Stand-in colliders for cars that are not physics cars: a kinematic body for a car moved along
 * its lane, a fixed one for a parked car. Same two boxes as a Vehicle's hull (the body up to the
 * belt line, the cabin above it), same collision groups, so the player walks round them, stands
 * on them, bullets stop at them, and the player's car cannot drive through them.
 *
 * They exist only near the player. A dynamic body touching one raises a collision event, which
 * is the traffic system's last-resort cue to turn the car into a physics car (normally it has
 * already done so, having seen the collision coming).
 */
import { RAPIER } from '../../physics/physics';
import type { VehicleDef } from '../../../shared/content/vehicles';
import { VEHICLE_GROUPS } from '../vehicles/sim';

const _t = { x: 0, y: 0, z: 0 };
const _r = { x: 0, y: 0, z: 0, w: 1 };

/** Quaternion of a car pose: heading (0 = north, clockwise), then pitch (nose up). */
export function poseQuat(heading: number, pitch: number, out: { x: number; y: number; z: number; w: number }): typeof out {
  // Ry(-heading) * Rx(pitch).
  const a = -Math.sin(heading / 2), b = Math.cos(heading / 2), c = Math.sin(pitch / 2), d = Math.cos(pitch / 2);
  out.x = b * c;
  out.y = a * d;
  out.z = -a * c;
  out.w = b * d;
  return out;
}

export function createProxy(world: RAPIER.World, def: VehicleDef, kinematic: boolean, x: number, y: number, z: number, heading: number, pitch: number): RAPIER.RigidBody {
  const b = def.body;
  const desc = (kinematic ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.fixed())
    .setTranslation(x, y, z)
    .setRotation(poseQuat(heading, pitch, _r));
  const body = world.createRigidBody(desc);
  const bottom = Math.max(b.clearance + 0.06, 0.22), top = b.hull.belt;
  const lower = RAPIER.ColliderDesc.cuboid(b.width / 2, (top - bottom) / 2, b.length / 2)
    .setTranslation(0, (top + bottom) / 2, 0)
    .setFriction(0.35).setRestitution(0.05)
    .setCollisionGroups(VEHICLE_GROUPS)
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  world.createCollider(lower, body);
  const cabH = (b.hull.roof - top) / 2;
  if (cabH > 0.05) {
    const cabin = RAPIER.ColliderDesc.cuboid(b.hull.cabinWidth / 2, cabH, b.hull.cabinLength / 2)
      .setTranslation(0, top + cabH, b.hull.cabinZ)
      .setFriction(0.35).setRestitution(0.05)
      .setCollisionGroups(VEHICLE_GROUPS)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    world.createCollider(cabin, body);
  }
  return body;
}

/** Where a kinematic proxy is to be after the coming physics step. */
export function moveProxy(body: RAPIER.RigidBody, x: number, y: number, z: number, heading: number, pitch: number): void {
  _t.x = x; _t.y = y; _t.z = z;
  body.setNextKinematicTranslation(_t);
  body.setNextKinematicRotation(poseQuat(heading, pitch, _r));
}
