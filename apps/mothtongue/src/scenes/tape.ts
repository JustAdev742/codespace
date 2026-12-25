// Plays a whole night with nobody looking, and writes down what it sounded like. For checking levels.

import { RATE } from '../audio/dsp.ts';
import { Ears, type View } from '../audio/ears.ts';
import { Kit } from '../audio/kit.ts';
import { openIt } from '../player/ahead.ts';
import { Camper, type Plans } from '../player/camper.ts';
import { GOING } from '../player/fairgoer.ts';
import { Goer } from '../player/goer.ts';
import type { Errand } from '../player/hiker.ts';
import { Rover } from '../player/rover.ts';
import { SKILLS, Tester } from '../player/tester.ts';
import { Villager, type Errands } from '../player/villager.ts';
import { Wayfarer, type Manner } from '../player/wayfarer.ts';
import { percept } from '../sim/percept.ts';
import { bonfire } from '../sim/bonfire.ts';
import { pressed } from '../sim/linen.ts';
import { step } from '../sim/step.ts';
import type { PartId } from '../sim/types.ts';
import { DT, type SimEvent, type World } from '../sim/types.ts';

export interface Tape {
  left: Float32Array;
  right: Float32Array;
  rate: number;
  log: { t: number; what: string }[];
}

const behind = (world: World): View => {
  const h = world.heroes[0]!;
  return { x: h.pos.x - Math.sin(h.view) * 5, z: h.pos.z - Math.cos(h.view) * 5, yaw: h.view, hx: h.pos.x, hz: h.pos.z };
};
/** The things there are far too many of to write down. */
const DULL = ['step', 'believe', 'doubt', 'tell', 'jostle', 'swing', 'whiff'];

/** The road and the town, or the evening before them, starting from anywhere the address of a scene can start. */
export async function road(o: { at: string; manner?: Manner; plans?: Plans; sound?: number; music?: number; only?: 'music' | 'world' | 'voice'; most?: number }): Promise<Tape> {
  const kit = new Kit();
  await kit.load();
  const q = new URLSearchParams(o.at);
  const run = (q.get('run') ?? 'helpful') as Errands;
  const home = q.get('at') === 'home';
  const world = openIt(q) ?? bonfire(3);
  // Over the hill, and at the market, they want to know who they are.
  const h = world.heroes[0]!;
  const far = world.upland ? new Rover(3, (q.get('go') ?? 'fought').split(',') as Errand[], o.plans ?? { does: [] }, 0, GOING.sharp) : null;
  const keeps = q.get('keeps') ?? 'none';
  const goer = world.cost ? new Goer({ stays: q.get('stays') !== '0', keeps: keeps === 'all' || keeps === 'none' ? keeps : (keeps.split(',') as PartId[]) }) : null;
  const bot = goer ? { play: (w: World) => goer.play(w, h, DT) } : far ? { play: (w: World) => far.play(w, h, DT) } : home ? new Villager(run) : o.plans ? new Camper(3, o.plans, 0, world.heroes[0]?.view) : new Wayfarer(o.manner ?? 'listen');
  const log: Tape['log'] = [];
  const most = o.most ?? 90;
  const ctx = new OfflineAudioContext(2, Math.ceil((most + 1) * RATE), RATE);
  const ears = new Ears(ctx, kit);
  ears.settings(o.sound ?? 8, o.music ?? 7);
  if (o.only) ears.only(o.only);
  let now = 0.02;
  ears.now = now;
  world.events.length = 0;
  let over = 0;
  for (let first = true; now < most && over < 3; now += DT) {
    ears.now = now;
    if (first) ears.to('play');
    if (first && !home) ears.band.hush(now);
    first = false;
    step(world, [bot.play(world)]);
    for (const e of world.events.splice(0)) {
      ears.event(world, e);
      if (!DULL.includes(e.type)) log.push({ t: now, what: Object.values(e).slice(0, 4).join(' ') });
      if (e.type === 'end') over = 0.001;
      // Somebody has been handed forty names. It goes a good deal quicker without having to look at them.
      if (e.type === 'cost' && e.act === 'go') {
        if (e.part === 'clay') pressed(world, 9);
        else if (e.part !== 'over') over = 0.001;
      }
    }
    ears.update(world, behind(world), DT);
    if (over > 0) over += DT;
  }
  await Promise.all([...ears.pending]);
  const b = await ctx.startRendering();
  const n = Math.min(b.length, Math.ceil(now * RATE));
  return { left: b.getChannelData(0).slice(0, n), right: b.getChannelData(1).slice(0, n), rate: RATE, log };
}

export async function tape(o: { seed: number; skill: 'sharp' | 'steady' | 'clumsy'; sound?: number; music?: number; only?: 'music' | 'world' | 'voice'; most?: number; ending?: 'told' | 'silent' | 'dead' }): Promise<Tape> {
  const kit = new Kit();
  await kit.load();
  // First the night, so that we know how long it was.
  const lead = 3;
  const most = o.most ?? 130;
  const world = bonfire(o.seed);
  const bot = new Tester(o.seed, SKILLS[o.skill], world.heroes[0]!.view, o.ending !== 'silent');
  const log: Tape['log'] = [];
  const ctx = new OfflineAudioContext(2, Math.ceil((lead + most + (most < 100 ? 1 : 14)) * RATE), RATE);
  const ears = new Ears(ctx, kit);
  ears.settings(o.sound ?? 8, o.music ?? 7);
  if (o.only) ears.only(o.only);
  let now = 0.02;
  const view = (): View => behind(world);
  ears.now = now;
  ears.to('title');
  world.waiting = true;
  for (; now < lead; now += DT) {
    ears.now = now;
    step(world, []);
    world.events.length = 0;
    ears.update(world, view(), DT);
  }
  world.waiting = false;
  ears.to('play');
  const done = async (): Promise<Tape> => {
    await Promise.all([...ears.pending]);
    const b = await ctx.startRendering();
    const n = Math.min(b.length, Math.ceil(now * RATE));
    return { left: b.getChannelData(0).slice(0, n), right: b.getChannelData(1).slice(0, n), rate: RATE, log };
  };
  let over = 0;
  while (now < lead + most && over < 3) {
    ears.now = now;
    // Somebody who does nothing at all loses.
    step(world, o.ending === 'dead' ? [] : [bot.play(percept(world, world.heroes[0]!), DT)]);
    const all: SimEvent[] = world.events.splice(0);
    for (const e of all) {
      ears.event(world, e);
      if (!DULL.includes(e.type)) log.push({ t: now, what: Object.values(e).slice(0, 4).join(' ') });
      if (e.type === 'end') over = 0.001;
    }
    ears.update(world, view(), DT);
    if (over > 0) over += DT;
    now += DT;
  }
  if (over === 0) return done();
  ears.to('album');
  const cries = world.record.map((d) => d.cry);
  for (let i = 0; i < 14 * 60; i++, now += DT) {
    ears.now = now;
    const at = i / 60 - 0.35;
    const n = Math.floor(at / 1.5);
    if (at >= 0 && Math.floor((at - DT) / 1.5) < n && n < cries.length) ears.sew(cries[n]!, n);
    if (Math.abs(at - cries.length * 1.5 - 0.2) < DT / 2) ears.closing(world.ending === 'told');
    ears.update(world, view(), DT);
  }
  return done();
}

export function openTape(): void {
  Object.assign(window, { tape, road });
  document.documentElement.dataset.ready = '1';
}
