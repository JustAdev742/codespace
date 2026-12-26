// What she looks like in whatever they have said, standing about in the square for it.
// ?scene=wear&said=bull:3:sweet,river;goat&turn=20,110,200&d=4     one row for each `;`, one picture for each turn
//   gaps=back,feet     what has slipped their minds        goat:2+      somebody else's thread
//   where=u,v,yaw      in the town's own measure           state=sit    or wedged, held, air
//   run=0,5.5          metres a second, across and ahead   for=3        seconds before the picture
//   at=.9  up=.3  fov=30   the camera: what height it looks at, how much higher it stands   cover=.4  how much is sewn
//   cries=iron;twin    shouted, and not told                 with=1       somebody to be the other head
//   hour=1             0 is the middle of the night        crowd=1      with everybody looking on
//   as=1               whoever came after her            amiss=1      shouted by somebody small, who has got it a bit wrong

import * as THREE from 'three';
import { makeCast, makeCountry } from '../game/cast.ts';
import { Show } from '../game/show.ts';
import { evening } from '../sim/country.ts';
import { CRY_IDS } from '../sim/cries.ts';
import { taleFrom } from '../sim/later.ts';
import { PELL } from '../sim/pell.ts';
import { arriveWith } from '../sim/town.ts';
import type { Saying } from '../sim/tale.ts';
import { DT, type CryId, type Hero, type PartId, type Prop } from '../sim/types.ts';
import { SQUARE, inTown, townYaw, treadY } from '../sim/valley.ts';
import { WRONG } from '../sim/words/camp.ts';

export async function wear(q: URLSearchParams): Promise<void> {
  const num = (k: string, d: number): number => Number(q.get(k) ?? d);
  const list = (k: string, d: string): number[] => (q.get(k) ?? d).split(',').map(Number);
  const cries = (q.get('cries') ?? '').split(';').filter(Boolean) as CryId[];
  const sets = cries.length ? cries : (q.get('said') ?? 'goat').split(';');
  // Where to look from: round her, or anywhere in the square: u,v,up, u,v,up, how wide.
  const spots = (q.get('cams') ?? '').split(';').filter(Boolean).map((s) => s.split(',').map(Number));
  const turns = spots.length ? spots.map((_, i) => i) : list('turn', '25');
  const cols = num('cols', turns.length);
  const count = sets.length * turns.length;
  const rows = Math.ceil(count / cols);
  const [W, H] = [Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)];
  const [w, h] = [Math.floor(W / cols), Math.floor(H / rows)];
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(w, h, false);
  const page = document.createElement('canvas');
  page.width = W;
  page.height = H;
  page.style.cssText = 'width:100vw;height:100vh;display:block';
  document.body.append(page);
  const c = page.getContext('2d') as CanvasRenderingContext2D;
  const cast = await makeCast(undefined, undefined, q.get('as') === '1' ? 1 : 0);
  const show = new Show(r, cast, w, h);
  const world = arriveWith(evening(num('seed', 3)), taleFrom('goat'));
  const country = world.country!;
  show.begin(world);
  await show.settle(await makeCountry(cast));
  const her = world.heroes[0] as Hero;
  country.town.becoming = null;
  world.phase = 'town';
  if (!q.has('shut')) country.town.gates = { ...country.town.gates, open: 1 };
  country.day = num('hour', 1);
  if (!q.has('crowd')) for (const s of country.souls) s.act = 'gone';
  const [u = 0, v = 1.5, yaw = 180] = list('where', '0,1.5,180');
  const p = inTown(u, v);
  const [side = 0, ahead = 0] = list('run', '0,0');
  const life = country.life[0]!;
  const lines: string[] = [];
  let n = 0;
  for (const set of sets) {
    her.cry = cries.length ? { id: set as CryId, strength: 8, peak: 8, since: world.t, shouter: 0, prop: 'x', next: 99, loud: false, lasts: 9 } as unknown as Hero['cry'] : null;
    her.said = set && !cries.length ? (taleFrom(set.replace(/[+ ]$/, '')).details.map((d) => ({ ...d, lent: /[+ ]$/.test(set) || q.has('lent') ? 'goat' : null })) as unknown as Saying[]) : [];
    const gaps = (q.get('gaps') ?? '').split(',').filter(Boolean) as PartId[];
    life.known.push({ town: 'Slubwater', name: null, said: her.said, gaps });
    if (her.said.length === 0 && gaps.length > 0) her.said = [{ thing: 'none', part: 'none' } as unknown as Saying];
    her.pos = { x: p.x, y: treadY(p.x, p.z), z: p.z };
    her.yaw = her.view = her.aim = townYaw((yaw * Math.PI) / 180);
    const [sx, cz] = [Math.sin(her.yaw), Math.cos(her.yaw)];
    her.vel = { x: sx * ahead - cz * side, y: 0, z: cz * ahead + sx * side };
    if (q.has('state')) her.state = q.get('state') as Hero['state'];
    if (her.state === 'wedged') country.town.door = { ...country.town.door, at: 'jammed', how: (her.said[0]?.thing ?? null) as never, t: 0.5 };
    her.st = num('st', 0);
    for (const t of show.told) t.begin();
    // Only what the light has heard so far.
    if (q.has('shade')) her.said = [];
    show.stepped(world);
    show.stepped(world);
    const aim = (turn: number): void => {
      if (spots.length) {
        const [a, b, c0, d0, e, f, fov] = spots[turn] as [number, number, number, number, number, number, number];
        const [from, to] = [inTown(a, b), inTown(d0, e)];
        const pos = { x: from.x, y: SQUARE + c0, z: from.z };
        show.look({ pos, look: { x: to.x, y: SQUARE + f, z: to.z }, fov, focus: Math.hypot(pos.x - her.pos.x, pos.z - her.pos.z), deep: num('deep', 1) });
        return;
      }
      const a = her.yaw + (turn * Math.PI) / 180;
      const d = num('d', 4);
      const y = her.pos.y + num('at', 1.0);
      show.look({ pos: { x: her.pos.x + Math.sin(a) * d, y: y + num('up', 0.35), z: her.pos.z + Math.cos(a) * d }, look: { x: her.pos.x, y, z: her.pos.z }, fov: num('fov', 34), focus: d });
    };
    // Started far enough back to end up where she was put.
    const steps = Math.round(num('for', 2.4) / DT);
    her.pos.x -= her.vel.x * DT * steps;
    her.pos.z -= her.vel.z * DT * steps;
    her.pos.y = treadY(her.pos.x, her.pos.z);
    show.begin(world);
    Object.assign(window, { wear: { show, world } });
    if (q.has('amiss') && her.cry) {
      world.props.push({ id: `amiss ${set}`, cry: CRY_IDS.find((k) => WRONG[k].cry === set) } as unknown as Prop);
      show.told[0]!.event(world, her, { type: 'cry', hero: her.id, cry: set as CryId, shouter: PELL, prop: `amiss ${set}` });
    }
    if (q.has('shade'))
      for (const d of taleFrom(set).details) {
        show.told[0]!.legend.shade(d.thing);
        show.told[0]!.shadow.hear(d.thing);
      }
    aim(turns[0] as number);
    for (let i = 0; i < steps; i++) {
      if (her.cry) her.cry.since = world.t;
      world.t += DT;
      her.st += DT;
      her.pos.x += her.vel.x * DT;
      her.pos.z += her.vel.z * DT;
      her.pos.y = treadY(her.pos.x, her.pos.z) + num('high', 0);
      show.stepped(world);
      aim(turns[0] as number);
      show.animate(world, DT, 1);
      if (q.has('cover')) for (const m of show.told[0]!.legend.made.values()) if (m.e.cover > num('cover', 1)) m.e.cover = num('cover', 1);
    }
    for (const t of turns) {
      aim(t);
      show.animate(world, 1e-4, 1);
      show.draw(world);
      c.drawImage(r.domElement, (n % cols) * w, Math.floor(n / cols) * h);
      n++;
    }
    lines.push(`${set || 'nobody'} ${show.told[0]!.stitches} st ${show.stats.calls} ${(show.stats.triangles / 1000).toFixed(0)}k`);
  }
  document.title = `ready ${lines.join(' | ')}`;
}
