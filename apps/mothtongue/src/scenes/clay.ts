// Marl's bench, for looking at. ?scene=clay&until=press:1.4&pick=13&way=keys&hand=0.5
// And, for somebody who isn't the first: &past=bull:3:sweet!,river&age=0&until=look:2.
//
// Somebody plays it as far as that, with a hand and a button like anybody else's.

import * as THREE from 'three';
import { ClayRoom, makeClay } from '../game/clay.ts';
import { Apprentice, type Way } from '../player/apprentice.ts';
import { pastFrom } from '../player/ahead.ts';
import { growing } from '../sim/words/since.ts';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { mixed } from '../render/stuff.ts';
import { NOTHING, type Stage } from '../sim/clay.ts';

export async function clayScene(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setSize(innerWidth, innerHeight);
  r.toneMapping = THREE.NoToneMapping;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.info.autoReset = false;
  document.body.append(r.domElement);
  const t0 = performance.now();
  const [stuff, made] = await Promise.all([mixed(), makeClay(() => undefined)]);
  night.uStuff.value = stuff;
  const t1 = performance.now();
  const print = new Print(r, innerWidth, innerHeight);
  print.uniforms.uStuff.value = stuff;
  const room = new ClayRoom(made, false, growing({ past: pastFrom(q.get('past')) }));
  room.resize(innerWidth / innerHeight);
  const t2 = performance.now();
  await room.warm(r, print);
  const t3 = performance.now();
  const [stage, secs = '0'] = (q.get('until') ?? 'work:5').split(':') as [Stage, string?];
  const who = new Apprentice(Number(q.get('pick') ?? 13), (q.get('way') ?? 'pointer') as Way);
  const age = Number(q.get('age') ?? 2);
  for (let i = 0; i < 60 * 200 && !(room.clay.age === age && room.clay.stage === stage && room.clay.t >= Number(secs)); i++) {
    const d = who.play(room.clay);
    if (q.has('hand') && room.clay.stage === 'work' && stage === 'work') d.at = Number(q.get('hand'));
    room.update(1 / 60, d);
    room.clay.events.length = 0;
  }
  // Before anybody lit anything; or a good while after they were told to stand back.
  if (q.has('dark')) {
    room.waiting = true;
    room.lit = 0;
    for (let i = 0; i < 60 * Number(q.get('dark')); i++) room.update(1 / 60, NOTHING);
  }
  if (q.has('pour')) {
    room.pour();
    for (let i = 0; i < 60 * Number(q.get('pour')); i++) room.update(1 / 60, NOTHING);
  }
  if (q.has('lit')) room.lit = Number(q.get('lit'));
  room.draw(r, print);
  room.draw(r, print);
  document.title = `ready ${room.clay.stage} ${room.clay.t.toFixed(1)}s of ${room.clay.clock.toFixed(1)}s, ${room.stats.calls} calls, ${room.stats.triangles} triangles, made ${Math.round(t1 - t0)} built ${Math.round(t2 - t1)} warmed ${Math.round(t3 - t2)}ms`;
}
