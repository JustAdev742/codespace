// What somebody would have cut for whoever left that behind her.
// ?scene=stone&past=bull:3:sweet!,river;none&turn=20,110&d=6&at=1.7     one row for each `;`, one picture for each turn
//   half=.62&high=.95&size=1   what it stands on, and how much larger than usual      hour=1    0 is the middle of the night
//   up=.3&fov=30               the camera: how much higher it stands than what it is looking at
//   gone=1.2                   that long after the last person who could have said her name has stopped

import * as THREE from 'three';
import { makeCast, makeCountry } from '../game/cast.ts';
import { Show } from '../game/show.ts';
import { pastFrom } from '../player/ahead.ts';
import { Monument } from '../render/monument.ts';
import { SHADE_LAYER } from '../render/set.ts';
import { evening } from '../sim/country.ts';
import { taleFrom } from '../sim/later.ts';
import type { Past } from '../sim/past.ts';
import { arriveWith } from '../sim/town.ts';
import type { Hero } from '../sim/types.ts';
import { inTown, townYaw, treadY } from '../sim/valley.ts';

export async function stone(q: URLSearchParams): Promise<void> {
  const num = (k: string, d: number): number => Number(q.get(k) ?? d);
  const list = (k: string, d: string): number[] => (q.get(k) ?? d).split(',').map(Number);
  const sets = (q.get('past') ?? 'bull:3').split(';');
  const turns = list('turn', '25');
  const cols = num('cols', turns.length);
  const rows = Math.ceil((sets.length * turns.length) / cols);
  const [W, H] = [Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)];
  const [w, h] = [Math.floor(W / cols), Math.floor(H / rows)];
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(w, h, false);
  const page = document.createElement('canvas');
  [page.width, page.height] = [W, H];
  page.style.cssText = 'width:100vw;height:100vh;display:block';
  document.body.append(page);
  const c = page.getContext('2d') as CanvasRenderingContext2D;
  const cast = await makeCast();
  const show = new Show(r, cast, w, h);
  const world = arriveWith(evening(3), taleFrom('goat'));
  const country = world.country!;
  show.begin(world);
  await show.settle(await makeCountry(cast));
  const her = world.heroes[0] as Hero;
  country.town.becoming = null;
  world.phase = 'town';
  country.day = num('hour', 1);
  for (const s of country.souls) s.act = 'gone';
  her.said = [];
  const p = inTown(0, 1.5);
  const y = treadY(p.x, p.z);
  // Whoever is going to look at it has gone round the back.
  const off = inTown(0, -4.4);
  her.pos = { x: off.x, y: treadY(off.x, off.z), z: off.z };
  const yaw = townYaw((num('yaw', 180) * Math.PI) / 180);
  const lines: string[] = [];
  let n = 0;
  for (const set of sets) {
    const t0 = performance.now();
    const it = new Monument(cast.hero, pastFrom(set)[0] as Past, show.told[0]!, SHADE_LAYER);
    const secs = performance.now() - t0;
    show.scene.add(it.group);
    it.stand({ x: p.x, y, z: p.z, yaw, half: num('half', 0.62), high: num('high', 0.95), size: num('size', 1) });
    show.stepped(world);
    show.stepped(world);
    for (let i = 0; i < num('gone', 0) * 60; i++) it.update(1 / 60, true);
    for (const turn of turns) {
      const a = yaw + (turn * Math.PI) / 180;
      const d = num('d', 6);
      const at = y + num('at', 1.7);
      const pos = { x: p.x + Math.sin(a) * d, y: at + num('up', 0.3), z: p.z + Math.cos(a) * d };
      show.look({ pos, look: { x: p.x, y: at, z: p.z }, fov: num('fov', 34), focus: d });
      for (let i = 0; i < 3; i++) show.animate(world, 1 / 60, 1);
      it.seen(new THREE.Vector3(pos.x, pos.y, pos.z), num('fov', 34) / 52);
      show.look({ pos, look: { x: p.x, y: at, z: p.z }, fov: num('fov', 34), focus: d });
      show.draw(world);
      c.drawImage(r.domElement, (n % cols) * w, Math.floor(n / cols) * h);
      n++;
    }
    lines.push(`${set} ${secs.toFixed(0)}ms ${show.stats.calls} ${(show.stats.triangles / 1000).toFixed(0)}k`);
    show.scene.remove(it.group);
  }
  document.title = `ready ${lines.join(' | ')}`;
}
