// The empty set, for looking at. ?scene=field&from=x,y,z&at=x,y,z&day=0
//
// On the road, `road=miles,off,up&to=miles,off,up` is easier to think in; and in the town, `town=u,v,up&look=u,v,up`.
// `souls=crowd` stands everybody where they would be (night, crowd or day); `act=wick:offer:candle,mump:sleep` says what they are up to.

import * as THREE from 'three';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { Locals } from '../render/locals.ts';
import { FieldSet, GOLD_LAYER, SHADE_LAYER } from '../render/set.ts';
import { ValleySet, makeBank } from '../render/valley.ts';
import type { Made } from '../sculpt/jobs.ts';
import { THINGS, type ThingName } from '../sculpt/things.ts';
import { isPuppet, sculptAll } from '../sculpt/workshop.ts';
import { evening, downRoad, soul, type Country } from '../sim/country.ts';
import { CROWD_POST, DAY_POST, NIGHT_POST, SOUL_KEYS, type Soul, type SoulAct, type SoulKey } from '../sim/souls.ts';
import { inTown, treadY } from '../sim/valley.ts';
import { pastFrom } from '../player/ahead.ts';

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
  // `past=…` has got something written up about somebody.
  valley.again(pastFrom(q.get('past')));
  scene.add(valley.group, makeBank());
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
  // Everybody in their places, and a minute to settle down in them.
  const locals = new Locals(Object.fromEntries(THINGS.map((n, i) => [n, made[i]])) as Record<ThingName, Made>, GOLD_LAYER, SHADE_LAYER);
  const where2 = q.get('souls');
  if (where2 !== null) {
    const wanted = (q.get('who')?.split(',') ?? SOUL_KEYS) as SoulKey[];
    const puppets = await sculptAll(wanted.map((key) => ({ kind: 'soul', key })));
    wanted.forEach((key, i) => {
      const p = puppets[i];
      if (p && isPuppet(p)) locals.add(key, p);
    });
    scene.add(locals.group);
    const post = where2 === 'crowd' ? CROWD_POST : where2 === 'day' ? DAY_POST : { ...DAY_POST, ...NIGHT_POST };
    for (const key of SOUL_KEYS) {
      const s = soul(world, key);
      const p = post[key];
      Object.assign(s.pos, { x: p.x, y: treadY(p.x, p.z), z: p.z });
      s.yaw = p.yaw;
      s.post = { ...p };
      s.act = p.seat > 0 ? 'sit' : 'stand';
      s.eyes = { x: at.x, y: treadY(at.x, at.z), z: at.z };
      s.st = Number(q.get('st') ?? 2);
    }
    for (const one of (q.get('act') ?? '').split(',').filter(Boolean)) {
      const [who, act, has] = one.split(':') as [SoulKey | 'all', SoulAct, string | undefined];
      for (const s of who === 'all' ? country.souls : [soul(world, who)]) {
        s.act = act;
        if (has) s.has = (has === 'none' ? null : has) as Soul['has'];
        if (act === 'walk') Object.assign(s.vel, { x: Math.sin(s.yaw) * 1.4, z: Math.cos(s.yaw) * 1.4 });
      }
    }
    // `line=u,v` puts the ones there are in a row in the square instead.
    const row = q.get('line')?.split(',').map(Number);
    if (row) {
      const [u = 0, v = 0, gap = 0.95] = row;
      wanted.forEach((key, i) => {
        const s = soul(world, key);
        const p = inTown(u + (i - (wanted.length - 1) / 2) * gap, v);
        Object.assign(s.pos, { x: p.x, y: treadY(p.x, p.z), z: p.z });
        s.yaw = Math.atan2(cam.position.x - p.x, cam.position.z - p.z) + (Number(q.get('turn') ?? 0) * Math.PI) / 180;
        s.eyes = q.has('eyes') ? s.eyes : { x: cam.position.x, y: cam.position.y, z: cam.position.z };
      });
    }
  }
  set.hour(country.day, out ? at.x : 0, out ? at.z : 0);
  for (let i = 0; i < 90; i++) set.update(world, 1 / 60, cam.position, valley.update(world, 1 / 60, [cam.position]));
  if (where2 !== null) {
    if (country.speech === null && q.has('changed')) country.speech = { stop: 0, t: 3.2, lines: [], said: 0, long: 6, after: {} as never, changed: true };
    locals.stepped(world);
    const long = Number(q.get('for') ?? 1.5) * 60;
    for (let i = 0; i < long; i++) {
      world.t += 1 / 60;
      for (const s of country.souls) if (s.act !== 'walk') s.st += 1 / 60;
      if (q.has('act')) for (const s of country.souls) if (s.act === 'walk') { s.pos.x += s.vel.x / 60; s.pos.z += s.vel.z / 60; }
      locals.stepped(world);
      locals.update(world, 1, 1 / 60, night.uWind.value, [cam.position]);
    }
    for (const a of locals.actors.values()) if (a.here) a.show(true, a.body.pos.distanceTo(cam.position));
  }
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
