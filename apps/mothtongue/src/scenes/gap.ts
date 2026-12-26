// The top of the hill, with nobody in it, for looking at.
// ?scene=gap&from=s,q,up&at=s,q,up&day=-1.3&glow=1&edge=27&fov=50, so far on, so far over and so far up; `&world` and those are x, y and z
// &city=gate|dusk|chair puts the other town there, and the last of it going on in it
// &him=sit|breathe|insult|raise|slap|hurt|told:secs&k=1 puts him in it; &knee=, &gold=, &weep=, &answer=, &rows=, &slap=s,q

import * as THREE from 'three';
import { toTheEnd } from '../player/ahead.ts';
import { CitySet } from '../render/cityset.ts';
import { Colossus } from '../render/colossus.ts';
import { HELD } from '../sculpt/held.ts';
import { night, paint } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { FieldSet, GOLD_LAYER, SHADE_LAYER } from '../render/set.ts';
import { SoulActor } from '../render/souls.ts';
import { UplandSet } from '../render/upland.ts';
import type { Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import type { Puppet } from '../sculpt/jobs.ts';
import { sculptAll } from '../sculpt/workshop.ts';
import { geometryOf } from '../render/freight.ts';
import { SEAT, theGap, type Grutch } from '../sim/gap.ts';
import type { Answer } from '../sim/talk.ts';
import { gap, gapYaw, inGap, upAt } from '../sim/upland.ts';
import { SQUARE, inTown } from '../sim/valley.ts';

export async function pass(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setSize(innerWidth, innerHeight);
  r.toneMapping = THREE.NoToneMapping;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.info.autoReset = false;
  document.body.append(r.domElement);
  const t0 = performance.now();
  const made = Object.fromEntries((await sculptAll(THINGS.map((name) => ({ kind: 'thing', name })))).map((m, i) => [THINGS[i], m])) as Record<ThingName, Made>;
  const t1 = performance.now();
  const scene = new THREE.Scene();
  const set = new FieldSet(made);
  const up = await UplandSet.raise(made, async () => undefined);
  const t2 = performance.now();
  scene.add(set.group, up.group);
  const place = (name: string, d: string): THREE.Vector3 => {
    const [a = 0, b = 0, c = 0] = (q.get(name) ?? d).split(',').map(Number);
    if (q.has('world')) return new THREE.Vector3(a, b, c);
    // Or in the square's own: across it, towards the gap, and up.
    if (q.has('town')) {
      const p = inTown(a, b);
      return new THREE.Vector3(p.x, SQUARE + c, p.z);
    }
    const p = upAt(a, b);
    return new THREE.Vector3(p.x, p.y + c, p.z);
  };
  const cam = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 50), innerWidth / innerHeight, 0.1, 700);
  cam.position.copy(place('from', '-30,1,1.7'));
  const at = place('at', '0,0,2.5');
  cam.lookAt(at);
  cam.layers.enable(GOLD_LAYER);
  const print = new Print(r, innerWidth, innerHeight);
  print.uniforms.uStuff.value = night.uStuff.value;
  const world = q.has('city') ? toTheEnd(new URLSearchParams({ at: q.get('city') === 'chair' ? 'chair' : 'city', said: q.get('said') ?? 'bull:3:sweet,river,fire:3', ...(q.has('part') ? { part: q.get('part') as string, secs: q.get('secs') ?? '0' } : {}), ...(q.has('leg') ? { leg: q.get('leg') as string } : {}) })) : theGap(3);
  if (q.has('city')) scene.add((up.city = new CitySet(made)).group);
  const hem = world.upland!.hem;
  night.uTime.value = Number(q.get('t') ?? 5);
  hem.glow = Number(q.get('glow') ?? 1);
  hem.edge = Number(q.get('edge') ?? 27);
  world.country!.day = Number(q.get('day') ?? -1.3);
  Object.assign(world.heroes[0]!.pos, { x: at.x, y: at.y, z: at.z });
  up.again(world);
  for (let i = 0; i < 30; i++) set.update(world, 1 / 60, cam.position, up.update(world, 1 / 60, cam.position));
  let sewn = 0;
  if (q.has('him')) {
    const [puppet] = (await sculptAll([{ kind: 'soul', key: 'grutch' }])) as unknown as [Puppet];
    const real = new SoulActor(puppet, paint({ key: 'puppet', figure: 0.75 }), paint({ key: 'still', loose: true }), 'grutch', Object.fromEntries(HELD.map((k) => [k, geometryOf(made[k as ThingName].skin)])), SHADE_LAYER);
    const him = await Colossus.make(puppet, real.body, SHADE_LAYER, async () => undefined);
    scene.add(him.group, ...real.body.parts);
    const g = world.upland!.grutch;
    const [act, secs] = (q.get('him') || 'sit:1').split(':') as [Grutch['act'], string];
    const num = (name: string, d: number): number => Number(q.get(name) ?? d);
    Object.assign(g, { act: 'sit', k: num('k', 1), knee: num('knee', 0), lift: num('knee', 0) > 0.5, gold: num('gold', 0), weep: num('weep', 0), said: num('rows', 0) });
    const [ss = -8, sq = -2] = (q.get('slap') ?? '-8,-2').split(',').map(Number);
    const look = upAt(...((q.get('look') ?? '-9,0').split(',').map(Number) as [number, number]));
    g.eyes = { x: look.x, y: look.y + 1.4, z: look.z };
    world.upland!.answer = (q.get('answer') as Answer | null) ?? null;
    const soul = world.country!.souls.find((s) => s.key === 'grutch')!;
    const seat = gap(SEAT.s, SEAT.q);
    const wind = new THREE.Vector3(1.2, 0, 0.4);
    const tick = (): void => {
      world.t += 1 / 60;
      g.t += 1 / 60;
      him.update(world, 1 / 60, wind);
      him.seen(cam.position, 1);
      real.update(world, soul, { ...seat, y: soul.pos.y }, gapYaw(Math.PI), 1 / 60, wind);
    };
    him.begin();
    for (let i = 0; i < 90; i++) tick();
    if (act === 'slap') {
      Object.assign(g, { act: 'raise', t: 0, slap: { ...gap(ss, sq), r: 2, done: false } });
      for (let i = 0; i < 60; i++) tick();
    }
    if (act === 'insult') {
      Object.assign(g, { act: 'breathe', t: 0 });
      for (let i = 0; i < 81; i++) tick();
      him.face.say('YOU! WITH THE FACE! WHAT DO YOU CALL THAT?', 1);
    }
    Object.assign(g, { act, t: 0, slap: act === 'raise' || act === 'slap' ? { ...gap(ss, sq), r: 2, done: false } : null });
    if (act === 'hurt') him.event({ type: 'giant', act: 'hurt' } as never);
    for (let i = 0; i < Number(secs ?? 1) * 60; i++) tick();
    real.show(true, 6);
    sewn = him.stitches;
    if (q.has('bare')) (him as unknown as { all: { cloth: THREE.Mesh } }).all.cloth.visible = false;
  }
  const half = Number(q.get('half') ?? 22);
  set.hour(world.country!.day, at.x, at.z, half, at.y);
  print.uniforms.uFocus.value = Number(q.get('focus') ?? cam.position.distanceTo(at));
  set.shade(night.uTime.value);
  set.shade(night.uTime.value);
  r.info.reset();
  r.setRenderTarget(print.target);
  r.render(scene, cam);
  const { calls, triangles } = r.info.render;
  print.print(cam);
  document.title = `ready sculpt ${Math.round(t1 - t0)}ms raise ${Math.round(t2 - t1)}ms at ${JSON.stringify(inGap(at))} calls ${calls} tris ${triangles}${sewn ? ` stitches ${sewn}` : ''}`;
}
