// Somebody in a crowd that has come to look, and isn't going anywhere: they have a place, and they would like to keep it.

import { emit, setState } from './harm.ts';
import { face, steer, walkTo } from './people.ts';
import { floorAt, keepIn, pushOut } from './solids.ts';
import { bodyBy } from './powers.ts';
import type { Person, World } from './types.ts';
import { flat, turn, yawTo } from './vec.ts';

/** One of them, for one step: where they ought to be, and what they are looking at. */
export function standAbout(world: World, p: Person, mine: { x: number; z: number }, look: { x: number; z: number }, dt: number): void {
  p.hush = Math.max(0, p.hush - dt);
  if (p.freeze > 0) {
    p.freeze -= dt;
    return;
  }
  p.st += dt;
  const off = flat(p.pos, mine);
  const at = { x: look.x, y: 0, z: look.z };
  switch (p.state) {
    case 'awed':
    case 'shout':
      steer(p, 0, 0, 40, dt);
      face(p, at, 10, dt);
      if (p.st >= p.hold) setState(p, p.belief ? 'believe' : 'watch');
      break;
    case 'believe': {
      if (!p.belief) {
        setState(p, 'watch');
        break;
      }
      const it = bodyBy(world, p.belief.hero);
      face(p, it ? it.pos : at, 9, dt);
      steer(p, 0, 0, 14, dt);
      break;
    }
    case 'stagger':
    case 'down':
      steer(p, 0, 0, 10, dt);
      if (p.st >= p.hold) setState(p, p.belief ? 'believe' : 'watch');
      break;
    case 'tossed': {
      p.vel.y -= 17 * dt;
      p.pos.y += p.vel.y * dt;
      const floor = world.ground(p.pos.x, p.pos.z);
      if (p.pos.y <= floor && p.vel.y < 0) {
        p.pos.y = floor;
        p.vel.y = 0;
        emit(world, { type: 'thump', who: p.id });
        setState(p, 'down', 1.1);
      }
      break;
    }
    default:
      if (p.belief) {
        setState(p, 'believe');
        break;
      }
      if (off > 0.22) {
        walkTo(world, p, mine.x, mine.z, off > 1.6 ? 1.9 : 1.1, dt);
        if (off > 0.9 && Math.hypot(p.vel.x, p.vel.z) > 0.5) p.yaw = turn(p.yaw, Math.atan2(p.vel.x, p.vel.z), 7 * dt);
        else p.yaw = turn(p.yaw, yawTo(p.pos, at), 4 * dt);
      } else {
        steer(p, 0, 0, 20, dt);
        face(p, at, 4.5, dt);
      }
  }
  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;
  keepIn(world, p.pos, 0.34);
  pushOut(world, p.pos, 0.34);
  if (p.state !== 'tossed') p.pos.y = floorAt(world, p.pos.x, p.pos.z, world.ground(p.pos.x, p.pos.z) + 0.05);
  const v = Math.hypot(p.vel.x, p.vel.z);
  p.stride += v * dt;
  if (v > 0.5 && p.stride > 0.8 + 0.1 * Math.min(6, v)) {
    p.stride = 0;
    emit(world, { type: 'step', who: 'person', id: p.id });
  }
}
