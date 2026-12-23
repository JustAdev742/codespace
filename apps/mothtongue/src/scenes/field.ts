// The empty field, for looking at the set. ?scene=field&from=x,y,z&at=x,y,z

import * as THREE from 'three';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { FieldSet } from '../render/set.ts';
import type { Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import { sculptAll } from '../sculpt/workshop.ts';
import { bonfire } from '../sim/bonfire.ts';

export async function field(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setSize(innerWidth, innerHeight);
  r.toneMapping = THREE.NoToneMapping;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.info.autoReset = false;
  document.body.append(r.domElement);
  const t0 = performance.now();
  const made = await sculptAll(THINGS.map((name) => ({ kind: 'thing', name })));
  const set = new FieldSet(Object.fromEntries(THINGS.map((n, i) => [n, made[i]])) as Record<ThingName, Made>);
  const t1 = performance.now();
  const scene = new THREE.Scene();
  scene.add(set.group);
  const v = (name: string, d: string): THREE.Vector3 => new THREE.Vector3(...((q.get(name) ?? d).split(',').map(Number) as [number, number, number]));
  const cam = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 50), innerWidth / innerHeight, 0.1, 500);
  cam.position.copy(v('from', '9,3,9'));
  cam.lookAt(v('at', '0,1,0'));
  const print = new Print(r, innerWidth, innerHeight);
  print.uniforms.uStuff.value = night.uStuff.value;
  const world = bonfire(3);
  night.uTime.value = Number(q.get('t') ?? 5);
  for (let i = 0; i < 10; i++) set.update(world, 1 / 60, new THREE.Vector3());
  print.uniforms.uFocus.value = Number(q.get('focus') ?? 8);
  r.info.reset();
  r.setRenderTarget(print.target);
  r.render(scene, cam);
  const calls = r.info.render.calls;
  const tris = r.info.render.triangles;
  print.print(cam);
  document.title = `ready sculpt ${Math.round(t1 - t0)}ms draw ${Math.round(performance.now() - t1)}ms calls ${calls} tris ${tris}`;
}
