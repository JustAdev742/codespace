// The top of the hill, with nobody in it, for looking at.
// ?scene=gap&from=s,q,up&at=s,q,up&day=-1.3&glow=1&edge=27&fov=50, so far on, so far over and so far up; `&world` and those are x, y and z

import * as THREE from 'three';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { FieldSet, GOLD_LAYER } from '../render/set.ts';
import { UplandSet } from '../render/upland.ts';
import type { Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import { sculptAll } from '../sculpt/workshop.ts';
import { theGap } from '../sim/gap.ts';
import { inGap, upAt } from '../sim/upland.ts';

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
  const world = theGap(3);
  const hem = world.upland!.hem;
  night.uTime.value = Number(q.get('t') ?? 5);
  hem.glow = Number(q.get('glow') ?? 1);
  hem.edge = Number(q.get('edge') ?? 27);
  world.country!.day = Number(q.get('day') ?? -1.3);
  Object.assign(world.heroes[0]!.pos, { x: at.x, y: at.y, z: at.z });
  up.again(world);
  for (let i = 0; i < 30; i++) set.update(world, 1 / 60, cam.position, up.update(world, 1 / 60, cam.position));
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
  document.title = `ready sculpt ${Math.round(t1 - t0)}ms raise ${Math.round(t2 - t1)}ms at ${JSON.stringify(inGap(at))} calls ${calls} tris ${triangles}`;
}
