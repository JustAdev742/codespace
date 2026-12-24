// The empty set, for looking at. ?scene=field&from=x,y,z&at=x,y,z&day=0
//
// On the road, `road=miles,off,up&to=miles,off,up` is easier to think in; and in the town, `town=u,v,up&look=u,v,up`.

import * as THREE from 'three';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { FieldSet, GOLD_LAYER } from '../render/set.ts';
import { ValleySet } from '../render/valley.ts';
import type { Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import { sculptAll } from '../sculpt/workshop.ts';
import { evening, downRoad, type Country } from '../sim/country.ts';
import { inTown, treadY } from '../sim/valley.ts';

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
  const valley = new ValleySet(Object.fromEntries(THINGS.map((n, i) => [n, made[i]])) as Record<ThingName, Made>);
  scene.add(valley.group);
  const three = (s: string): [number, number, number] => s.split(',').map(Number) as [number, number, number];
  const where = (name: string, road: string, town: string, d: string): THREE.Vector3 => {
    const on = q.get(road);
    const into = q.get(town);
    if (on) {
      const [miles, off, up] = three(on);
      const p = downRoad(miles, off);
      return new THREE.Vector3(p.x, treadY(p.x, p.z) + up, p.z);
    }
    if (into) {
      const [u, v, up] = three(into);
      const p = inTown(u, v);
      return new THREE.Vector3(p.x, -5.2 + up, p.z);
    }
    return new THREE.Vector3(...three(q.get(name) ?? d));
  };
  const cam = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 50), innerWidth / innerHeight, 0.1, 500);
  cam.position.copy(where('from', 'road', 'town', '9,3,9'));
  const at = where('at', 'to', 'look', '0,1,0');
  cam.lookAt(at);
  cam.layers.enable(GOLD_LAYER);
  const print = new Print(r, innerWidth, innerHeight);
  print.uniforms.uStuff.value = night.uStuff.value;
  const world = evening(3);
  const country = world.country as Country;
  night.uTime.value = Number(q.get('t') ?? 5);
  set.tracks.begin(world);
  country.day = Number(q.get('day') ?? 0);
  country.town.gates.open = Number(q.get('open') ?? 1);
  const out = q.has('road') || q.has('town');
  if (out) {
    // She is wherever anybody is looking.
    country.open = true;
    country.far = 99;
    Object.assign((world.heroes[0] as { pos: object }).pos, { x: at.x, y: at.y, z: at.z });
  }
  // `put=town.cart.how:burnt;lamps.0.lit:false` says that something has happened already.
  for (const one of (q.get('put') ?? '').split(';').filter(Boolean)) {
    const [path, value] = one.split(':') as [string, string];
    const keys = path.split('.');
    const last = keys.pop() as string;
    const into = keys.reduce<Record<string, unknown>>((o, k) => o[k] as Record<string, unknown>, country as unknown as Record<string, unknown>);
    into[last] = value === 'true' ? true : value === 'false' ? false : value === 'null' ? null : Number.isNaN(Number(value)) ? value : Number(value);
  }
  set.hour(country.day, out ? at.x : 0, out ? at.z : 0);
  for (let i = 0; i < 90; i++) set.update(world, 1 / 60, cam.position, valley.update(world, 1 / 60, cam.position));
  set.windows.near(valley.town.visible);
  set.farBridge.visible = !valley.bridge.visible;
  print.uniforms.uFocus.value = Number(q.get('focus') ?? cam.position.distanceTo(at));
  set.shade(night.uTime.value);
  set.shade(night.uTime.value);
  for (let i = 0; i < 8; i++) set.tracks.flush(r, i);
  r.info.reset();
  r.setRenderTarget(print.target);
  r.render(scene, cam);
  const calls = r.info.render.calls;
  const tris = r.info.render.triangles;
  print.print(cam);
  document.title = `ready sculpt ${Math.round(t1 - t0)}ms draw ${Math.round(performance.now() - t1)}ms calls ${calls} tris ${tris}`;
}
