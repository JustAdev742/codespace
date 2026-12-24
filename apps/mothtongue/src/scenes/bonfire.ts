// The bonfire, straight from the address bar.
// ?scene=bonfire&seed=3&bot=sharp&t=12        play forward with a test player, then stop
// ?scene=bonfire&cry=fire&n=8&t=1.5           somebody has just shouted it

import * as THREE from 'three';
import { Eye } from '../game/camera.ts';
import { makeCast } from '../game/cast.ts';
import { Show } from '../game/show.ts';
import { SKILLS, Tester } from '../player/tester.ts';
import { bonfire } from '../sim/bonfire.ts';
import { goodSeat } from '../sim/knots.ts';
import { percept } from '../sim/percept.ts';
import { idle, step } from '../sim/step.ts';
import { DT, type CryId, type Intent, type World } from '../sim/types.ts';
import { flat, yawTo } from '../sim/vec.ts';

declare global {
  interface Window {
    stage?: { advance: (seconds: number, draw?: boolean) => string; world: World; eye: Eye; show: Show; q: URLSearchParams };
  }
}

/** Puts her where it would work, and some of them where they would see it, and lets the rules do the rest. */
export function arrange(world: World, cry: CryId, n: number, once: (i: Intent) => void, view: () => number, ring = true): number {
  const h = world.heroes[0]!;
  const prop = world.props.find((p) => p.cry === cry && p.id !== 'brazier');
  if (prop) prop.draw = 6;
  const usher = (): void => {
    const seat = prop && goodSeat(world, prop, null, 7.5);
    if (!seat || !prop || prop.shape === 'sky') return;
    const toward = Math.atan2(prop.x - seat.x, prop.z - seat.z);
    for (const p of world.people.slice(0, 5)) {
      const side = (p.id - 2) * 1.3;
      p.pos.x = seat.x + Math.cos(toward) * side;
      p.pos.z = seat.z - Math.sin(toward) * side;
      p.pos.y = world.ground(p.pos.x, p.pos.z);
      p.state = 'watch';
      p.settle = 9;
    }
  };
  for (let i = 0; i < 12 / DT; i++) {
    h.safe = 1;
    if (world.t < 2.2) usher();
    const k = h.knots.find((c) => c.cry === cry && c.age > 0.4);
    if (k && world.t > 2) {
      h.pos.x = k.pos.x;
      h.pos.y = k.pos.y;
      h.pos.z = k.pos.z;
      const w = world.people.find((p) => p.id === k.witness);
      if (w) h.yaw = yawTo(h.pos, w.pos);
      once(idle(view()));
      break;
    }
    once(idle(view()));
  }
  let hold = ring ? 5 : 0;
  for (let i = 0; i < (ring ? 90 : 40) && !h.cry; i++) once({ ...idle(view()), ring: hold-- > 0 });
  // Enough people for a good look at it.
  if (n > 0 && h.cry) for (const p of world.people.filter((p) => p.kind === 'recruit' && !p.belief).sort((a, b) => flat(a.pos, h.pos) - flat(b.pos, h.pos)).slice(0, Math.max(0, n - 1))) p.belief = { hero: 0, cry, since: world.t, until: world.t + 9, from: h.cry.shouter };
  return hold;
}

export async function bonfireScene(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  const px = devicePixelRatio;
  r.setSize(innerWidth * px, innerHeight * px, false);
  r.domElement.style.cssText = 'width:100vw;height:100vh;display:block';
  document.body.append(r.domElement);
  const t0 = performance.now();
  const cast = await makeCast();
  const show = new Show(r, cast, innerWidth * px, innerHeight * px);
  const seed = Number(q.get('seed') ?? 3);
  const world = bonfire(seed);
  const h = world.heroes[0]!;
  const eye = new Eye(Number(q.get('view') ?? h.view));
  const bot = q.has('bot') ? new Tester(seed, SKILLS[(q.get('bot') || 'sharp') as keyof typeof SKILLS], h.view) : null;
  show.begin(world);

  const once = (i: Intent): void => {
    step(world, [i]);
    show.stepped(world);
    for (const e of world.events) {
      show.event(world, e);
      if (e.type === 'cry') {
        const w = world.people.find((p) => p.id === e.shouter);
        if (w) eye.frame(world, h, w.pos, e.cry);
      }
      if (e.type === 'hit') eye.jolt(e.heavy ? 0.5 : 0.28);
      if (e.type === 'hurt') eye.jolt(0.55);
      if (e.type === 'clank') eye.jolt(0.3);
      if (e.type === 'slam') eye.jolt(0.8);
    }
    world.events.length = 0;
    if (bot) eye.yaw += Math.atan2(Math.sin(i.view - eye.yaw), Math.cos(i.view - eye.yaw)) * 0.2;
    eye.update(world, h, h.pos, DT);
    show.look(eye);
    show.animate(world, DT, 1);
  };

  // ?do=strike@0.2,strike@0.5,run:0:1@1-2  presses things, so many seconds after the setting up is done.
  const plan = (q.get('do') ?? '').split(',').filter(Boolean).map((s) => {
    const [what = '', when = '0'] = s.split('@');
    const [from = 0, to = from + 0.08] = when.split('-').map(Number);
    return { what, from, to };
  });
  let began = Infinity;
  const script = (t: number): Partial<Intent> => {
    const out: Record<string, boolean | number> = {};
    for (const p of plan) {
      if (t < p.from || t >= p.to) continue;
      const [key = '', x, y] = p.what.split(':');
      if (key === 'run') Object.assign(out, { mx: Number(x ?? 0), my: Number(y ?? 1) });
      else out[key] = true;
    }
    return out as Partial<Intent>;
  };

  let hold = 0;
  const advance = (seconds: number, draw = true): string => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      hold--;
      once(bot ? bot.play(percept(world, h), DT) : { ...idle(eye.yaw), ring: hold > 0, glimpse: q.has('glimpse'), ...script(world.t - began) });
    }
    if (q.has('close')) {
      // A close-up: ?close=hero or a person's number, from this far away, this way round.
      const id = q.get('close');
      const p = id === 'hero' ? h : world.people.find((c) => c.id === Number(id));
      if (p) {
        const a = p.yaw + (Number(q.get('ca') ?? 30) * Math.PI) / 180;
        const d = Number(q.get('cd') ?? 3.2);
        const y = Number(q.get('cy') ?? 0.95);
        Object.assign(eye.look, { x: p.pos.x, y: p.pos.y + y, z: p.pos.z });
        Object.assign(eye.pos, { x: p.pos.x + Math.sin(a) * d, y: p.pos.y + y + Number(q.get('ch') ?? 0.3), z: p.pos.z + Math.cos(a) * d });
        eye.focus = d;
        eye.fov = Number(q.get('fov') ?? 40);
      }
    }
    if (draw) {
      show.look(eye);
      show.draw(world);
    }
    return `${h.state} ${world.phase} t${world.t.toFixed(2)} cry ${h.cry?.id ?? '-'}×${h.cry?.strength ?? 0} calls ${show.stats.calls} tris ${show.stats.triangles}`;
  };

  const cry = q.get('cry') as CryId | null;
  // ?ring=0 leaves her standing on the knot, thinking about it.
  if (cry) hold = arrange(world, cry, Number(q.get('n') ?? 0), once, () => eye.yaw, q.get('ring') !== '0');
  // ?press=1 rings as soon as somebody starts watching.
  advance(Number(q.get('t') ?? 0));
  if (q.has('press')) hold = 6;
  began = world.t;
  if (q.has('hurt')) h.stitches = Number(q.get('hurt'));
  if (q.has('yaw')) eye.yaw = Number(q.get('yaw'));
  if (q.has('pitch')) eye.pitch = Number(q.get('pitch'));
  const said = advance(DT);
  window.stage = { advance, world, eye, show, q };
  document.title = `ready ${said} ${Math.round(performance.now() - t0)}ms`;
}
