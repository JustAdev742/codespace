// Somebody else. They can sit down at any fire there is, and get up from it again; and for as long as they are there,
// neither of them can hold the other in shape, and Pell has nobody to shout for.

import { makeHero } from './bonfire.ts';
import { LOGS, beatsOf } from './camp.ts';
import { soul, put, type Country } from './country.ts';
import { RING, hearth, gone, sitHer } from './fire.ts';
import { emit, say } from './harm.ts';
import { taleOfTheDark } from './legend.ts';
import { PELL } from './pell.ts';
import type { World } from './types.ts';
import { yawTo } from './vec.ts';
import { HOSTS, TWO_OF_YOU } from './words/camp.ts';

/** Whether there is a place by a fire, and nobody in it. */
export function roomForOne(world: World): boolean {
  const c = world.country?.camp;
  if (!c || world.heroes.length > 1) return false;
  return c.part === 'field' || (c.part === 'fire' && c.fire !== null && c.fire.stage !== 'off' && c.fire.stage !== 'out');
}

/** They sit down in it. Returns false if there wasn't one. */
export function joins(world: World): boolean {
  if (!roomForOne(world)) return false;
  const c = world.country as Country;
  const camp = c.camp as NonNullable<Country['camp']>;
  const h = makeHero(1, LOGS.friend.x, LOGS.friend.z, LOGS.yaw);
  world.heroes.push(h);
  world.heroes.forEach((q) => (q.knots = []));
  c.life.push(c.absent ?? { hero: 1, tales: [], known: [] });
  c.absent = null;
  if (camp.part === 'field') {
    h.pos.y = world.ground(h.pos.x, h.pos.z);
    h.state = 'sit';
    h.st = 9;
    // Pell hasn't said how many of them she can see yet.
    if (camp.night === 0 && camp.t < 3.3) camp.beats = beatsOf(camp, true);
    else {
      // Whatever else she was going to say, she says that first.
      if (soul(world, 'pell').act !== 'gone') say(world, PELL, TWO_OF_YOU[0] as string, 'talk');
      camp.beats = camp.beats.map((b, n) => (n < camp.n ? b : { ...b, at: b.at + 2.4 }));
    }
  } else {
    sitHer(world, h);
    const f = hearth(world);
    const at = f.at(...RING.pellWithTwo);
    put(soul(world, 'pell'), { ...at, yaw: yawTo(at, f), seat: 0.4 });
    camp.tales.push(taleOfTheDark(world, 1));
    camp.fire?.queue.push(1);
    say(world, soul(world, camp.host).id, HOSTS[camp.host]?.elbows as string, 'talk');
  }
  emit(world, { type: 'sit', hero: 1 });
  return true;
}

/** Whether there is anybody who could get up and go home this minute, and nobody be left with their mouth open. */
export function mayLeave(world: World): boolean {
  const h = world.heroes[1];
  return !!h && world.phase !== 'gate' && h.state !== 'speak';
}

/** And they have gone. Whatever anybody was going to say about them, they aren't there for it to be true of. */
export function leaves(world: World): boolean {
  if (!mayLeave(world)) return false;
  world.heroes.length = 1;
  const [h] = world.heroes;
  if (h) {
    h.frames = [];
    // There is nobody to come and pull her up again.
    if (h.state === 'down') h.falls = Math.min(h.falls, 2);
  }
  for (const p of world.people) {
    p.target = 0;
    if (p.belief?.hero === 1) p.belief = null;
  }
  const c = world.country;
  if (!c) return true;
  c.absent = c.life[1] ?? c.absent;
  c.life.length = Math.min(c.life.length, 1);
  c.town.turned = c.town.turned.filter((n) => n !== 1);
  const mine = c.tales.filter((t) => t.who !== 1);
  c.tales.splice(0, c.tales.length, ...mine);
  if (c.tale?.who === 1 && mine[0]) c.tale = mine[0];
  if (c.camp) {
    c.camp.tales = c.camp.tales.filter((t) => t.who !== 1);
    if (c.camp.fire) gone(world, c.camp.fire, 1);
  }
  return true;
}
