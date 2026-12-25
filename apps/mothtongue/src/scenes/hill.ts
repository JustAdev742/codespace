// The village, for looking at. ?scene=hill&from=x,up,z&at=x,up,z&run=helpful&until=toast:12
//
// `run` is somebody to play it as far as that. `day`, `front`, `red` and `name` say how late it is and how far the
// Quiet has got, whatever the clock says. `souls` stands everybody where they would be.

import * as THREE from 'three';
import { Locals } from '../render/locals.ts';
import { HillSet } from '../render/hill.ts';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { FieldSet, GOLD_LAYER, SHADE_LAYER } from '../render/set.ts';
import { pastFrom } from '../player/ahead.ts';
import { Villager, type Errands } from '../player/villager.ts';
import type { Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import { isPuppet, sculptAll } from '../sculpt/workshop.ts';
import { bonfire } from '../sim/bonfire.ts';
import { beginAtHome, type First, type Part } from '../sim/first.ts';
import { TOP, boardsAt, hillY } from '../sim/hill.ts';
import { HOME_KEYS, type AnyKey } from '../sim/souls.ts';
import { step } from '../sim/step.ts';
import type { Hero } from '../sim/types.ts';
import { NAMES } from '../sim/words/names.ts';

export async function hill(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setSize(innerWidth, innerHeight);
  r.toneMapping = THREE.NoToneMapping;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.info.autoReset = false;
  document.body.append(r.domElement);
  const t0 = performance.now();
  const made = await sculptAll(THINGS.map((name) => ({ kind: 'thing', name })));
  const things = Object.fromEntries(THINGS.map((n, i) => [n, made[i]])) as Record<ThingName, Made>;
  const t1 = performance.now();
  const set = new FieldSet(things);
  const mid = performance.now();
  const home = new HillSet(things);
  console.log(`field ${Math.round(mid - t1)}ms hill ${Math.round(performance.now() - mid)}ms`);
  const t2 = performance.now();
  const scene = new THREE.Scene();
  scene.add(set.group, home.group);

  const world = beginAtHome(bonfire(3), NAMES[Number(q.get('home') ?? 0)] as string, pastFrom(q.get('past')));
  const f = world.first as First;
  const h = world.heroes[0] as Hero;
  const mind = new Villager((q.get('run') ?? 'helpful') as Errands);
  const [part, secs = '0'] = (q.get('until') ?? 'yard:0').split(':') as [Part, string?];
  set.tracks.begin(world);
  home.again(world);
  const eye = new THREE.Vector3();
  let day = home.day;
  for (let i = 0; i < 60 * 500 && !(f.part === part && f.t >= Number(secs)); i++) {
    step(world, [mind.play(world)]);
    world.events.length = 0;
    if (i % 60 === 0) home.update(world, 1, eye);
    day = home.day;
  }
  if (q.has('front')) f.quiet.front = Number(q.get('front'));
  if (q.has('red')) f.quiet.red = Number(q.get('red'));
  if (q.has('name')) f.quiet.name = Number(q.get('name'));
  if (f.quiet.front > 0) set.tracks.blank(f.quiet.x, f.quiet.z, f.quiet.front);

  const three = (s: string): [number, number, number] => s.split(',').map(Number) as [number, number, number];
  const spot = (name: string, d: string): THREE.Vector3 => {
    const [x, up, z] = three(q.get(name) ?? d);
    return new THREE.Vector3(x, Math.max(0, hillY(x, z), boardsAt(x, z)) + up, z);
  };
  const cam = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 52), innerWidth / innerHeight, 0.1, 500);
  const at = spot('at', '0,1,0');
  cam.position.copy(spot('from', '9,2,3'));
  if (q.has('her')) {
    // So far from her, and so far round from behind her.
    const [d, up, round] = three(q.get('her') as string);
    const yaw = h.yaw + Math.PI + (round * Math.PI) / 180;
    at.set(h.pos.x, h.pos.y + 1.2, h.pos.z);
    cam.position.set(at.x + Math.sin(yaw) * d, h.pos.y + up, at.z + Math.cos(yaw) * d);
  }
  cam.lookAt(at);
  cam.layers.enable(GOLD_LAYER);
  const print = new Print(r, innerWidth, innerHeight);
  print.uniforms.uStuff.value = night.uStuff.value;
  night.uTime.value = Number(q.get('t') ?? 5);

  const locals = new Locals(things, GOLD_LAYER, SHADE_LAYER);
  if (q.has('souls')) {
    const wanted = (q.get('souls') ? (q.get('souls') as string).split(',') : [...HOME_KEYS, 'sculley', 'marrow']) as AnyKey[];
    const puppets = await sculptAll(wanted.map((key) => ({ kind: 'soul', key })));
    wanted.forEach((key, i) => {
      const p = puppets[i];
      if (p && isPuppet(p)) locals.add(key, p);
    });
    scene.add(locals.group);
    locals.stepped(world);
    for (let i = 0; i < 90; i++) {
      if (!q.has('still')) step(world, [mind.play(world)]);
      world.events.length = 0;
      locals.stepped(world);
      locals.update(world, 1, 1 / 60, night.uWind.value, [cam.position]);
    }
    for (const a of locals.actors.values()) if (a.here) a.show(true, a.body.pos.distanceTo(cam.position));
  }
  home.day = q.has('day') ? Number(q.get('day')) : day;
  for (let i = 0; i < 60; i++) set.update(world, 1 / 60, cam.position, home.update(world, 1e-6, cam.position));
  set.hour(home.day, at.x, at.z, 22, TOP * 0 + at.y - 1);
  print.uniforms.uFocus.value = Number(q.get('focus') ?? cam.position.distanceTo(at));
  for (let i = 0; i < 4; i++) set.shade(night.uTime.value + i * 0.2, false, home.day);
  for (let i = 0; i < 8; i++) set.tracks.flush(r, i);
  r.info.reset();
  r.setRenderTarget(print.target);
  r.render(scene, cam);
  const { calls, triangles } = r.info.render;
  print.print(cam);
  Object.assign(window, { hill: { set, home, world, scene, cam, r } });
  document.title = `ready sculpt ${Math.round(t1 - t0)}ms build ${Math.round(t2 - t1)}ms draw ${Math.round(performance.now() - t2)}ms calls ${calls} tris ${triangles} ${f.part} ${f.t.toFixed(1)}`;
}
