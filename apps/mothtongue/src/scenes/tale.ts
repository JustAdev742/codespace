// What people picture when somebody tells them. ?scene=tale&said=bull:3:sweet,river;goat;fire:3:sour,king&cols=4
//   lent=1            somebody else's thread         gaps=back        what has slipped their minds
//   to=goat;…         half way to being this instead, `at=.5` seconds after somebody says so
//   cloth=.02,.03,.07 what it is sewn on             size=256         how fine a drawing
//   walk=1.4          going along, sideways on
//   only=head         the rest of her is left in outline
//   marks=1           instead of all that, what is over the heads of the people who tell it

import * as THREE from 'three';
import { makeCast, makeCountry } from '../game/cast.ts';
import { Show } from '../game/show.ts';
import { Rig } from '../render/rig.ts';
import { emblem, habitMark } from '../render/signs.ts';
import { Embroidery } from '../render/stitch.ts';
import { Press, sheet } from '../render/draft.ts';
import { satin } from '../render/hoop.ts';
import { Likeness, roomFor } from '../render/likeness.ts';
import { evening } from '../sim/country.ts';
import { taleFrom } from '../sim/later.ts';
import { HABITS, type Detail } from '../sim/tale.ts';
import type { PartId } from '../sim/types.ts';

export async function tale(q: URLSearchParams): Promise<void> {
  const num = (k: string, d: number): number => Number(q.get(k) ?? d);
  const sets = (q.get('said') ?? 'goat').split(';');
  const into = (q.get('to') ?? '').split(';');
  const cols = num('cols', 4);
  const rows = Math.ceil(sets.length / cols);
  const [W, H] = [Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)];
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(W, H, false);
  r.domElement.style.cssText = 'width:100vw;height:100vh;display:block';
  document.body.append(r.domElement);
  const cast = await makeCast();
  const show = new Show(r, cast, 64, 64);
  show.begin(evening(3));
  await show.settle(await makeCountry(cast));
  if (q.has('marks')) {
    const page = new THREE.Scene();
    page.background = new THREE.Color(0.02, 0.026, 0.05);
    const all = [...HABITS.map(habitMark), ...(['fire', 'wings', 'horns', 'giant', 'arms', 'crows'] as const).map(emblem)];
    all.forEach((p, i) => {
      const rig = new Rig([[0, 0, 0]]);
      rig.at(0).makeTranslation((i % 6) - 2.5, i < 6 ? 1.05 : -0.75, 0);
      const e = new Embroidery(p, rig.skeleton, 0, { shadow: false });
      e.shade.visible = false;
      e.glow.value = 1;
      for (let k = 0; k < 60; k++) e.update(0.05, num('cover', 1), 2, 3);
      page.add(e.group);
      console.info(['grow', 'swap', 'join', 'sour', 'sweeten', 'forget', 'fire', 'wings', 'horns', 'giant', 'arms', 'crows'][i], e.count);
    });
    const cam = new THREE.PerspectiveCamera(20, innerWidth / innerHeight, 0.1, 50);
    cam.position.set(0, 0.4, num('far', 8));
    cam.lookAt(0, 0.4, 0);
    r.setViewport(0, 0, W, H);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.render(page, cam);
    document.title = 'ready marks';
    return;
  }
  const n = num('size', 256);
  const press = new Press(n);
  const her = new Likeness(cast.hero, show.heroes[0]!, show.told[0]!);
  const page = new THREE.Scene();
  page.background = new THREE.Color(0.012, 0.014, 0.024);
  const cam = new THREE.OrthographicCamera(0, cols, 0, -rows, -5, 5);
  const cloth = (q.get('cloth') ?? '').split(',').filter(Boolean).map(Number);
  const read = (s: string): Detail[] => (s ? (taleFrom(s).details.map((d) => ({ ...d, lent: q.has('lent') ? 'goat' : null })) as Detail[]) : []);
  const t0 = performance.now();
  sets.forEach((s, i) => {
    const to = sheet(n);
    const m = satin(to);
    her.cut();
    her.only = (q.get('only') as PartId | null) ?? null;
    her.wear(read(s), (q.get('gaps') ?? '').split(',').filter(Boolean) as PartId[]);
    const walk = num('walk', 0);
    const tall = Math.max(roomFor(her.h.said), into[i] ? roomFor(read(into[i] as string)) : 0);
    her.look(tall, num('turn', walk ? 0.2 : 0));
    const yaw = walk ? her.facing + Math.PI / 2 - 0.35 : her.facing + num('yaw', 0.25);
    const vel = { x: Math.sin(yaw) * walk, z: Math.cos(yaw) * walk };
    her.update(0.02, yaw, vel);
    for (let k = 0; k < 30; k++) her.update(1 / 24, yaw, vel);
    const next = into[i];
    if (next !== undefined && next !== '') {
      const h = her.h.pos;
      const [s, c] = [Math.sin(her.facing), Math.cos(her.facing)];
      her.mouth.value.set(h.x - c * tall * 0.52 + s * 0.5, 0.42 * tall, h.z + s * tall * 0.52 + c * 0.5, 0.42);
      her.wear(read(next), []);
      for (let k = 0; k < num('at', 0.5) * 24; k++) her.update(1 / 24, yaw, vel);
    }
    her.look(tall, num('turn', walk ? 0.2 : 0));
    her.draw(r, press, to);
    her.face(m);
    const b = her.bigEyes();
    if (b) m.uniforms.uEyes!.value.set(b[0].x, b[0].y, b[1].x, b[1].y);
    m.uniforms.uDone!.value = 1;
    m.uniforms.uRows!.value = num('rows', 70);
    m.uniforms.uFoot!.value = new THREE.Vector3(her.h.pos.x, 0, her.h.pos.z).project(her.cam).y;
    if (cloth.length === 3) m.uniforms.uCloth!.value.set(...(cloth as [number, number, number]));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.5, 64), m);
    disc.position.set((i % cols) + 0.5, -Math.floor(i / cols) - 0.5, 0);
    disc.scale.setScalar(0.95);
    page.add(disc);
  });
  r.setRenderTarget(null);
  r.setViewport(0, 0, W, H);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.render(page, cam);
  document.title = `ready ${sets.length} in ${(performance.now() - t0).toFixed(0)}ms`;
}
