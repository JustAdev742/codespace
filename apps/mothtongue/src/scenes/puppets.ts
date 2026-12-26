// A turntable for looking at puppets, for the person making them.
// ?scene=puppets&who=hero, or &who=0,1,2 for a line-up, or &who=mump,wick for people off the road, or &who=a.goat for a
// thing; and &wears=goatslung puts a thing across everybody's shoulders. &fist=1 shuts their hands and -1 opens them, and
// &points has a finger out; &x= looks that far to one side.

import * as THREE from 'three';
import { night, paint } from '../render/paint.ts';
import type { Job } from '../sculpt/jobs.ts';
import type { SoulKey } from '../sim/souls.ts';
import type { ThingName } from '../sculpt/things.ts';
import { BONE, BONES } from '../sculpt/rig.ts';
import { isPuppet, sculptAll } from '../sculpt/workshop.ts';
import { geometryOf } from '../render/freight.ts';

export async function puppets(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setSize(innerWidth, innerHeight);
  r.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.append(r.domElement);
  const scene = new THREE.Scene();
  const solid = q.has('black');
  scene.background = new THREE.Color(solid ? '#d8cfb8' : '#232a3d');
  const t0 = performance.now();
  const who = (q.get('who') ?? 'hero').split(',');
  const thing = (w: string): Job => ({ kind: 'thing', name: w as ThingName });
  const jobs = who.map((w): Job => (w.startsWith('a.') ? thing(w.slice(2)) : w === 'hero' || w === 'heir' || w === 'friend' || w === 'player' || w === 'hands' ? { kind: w } : /^\d+$/.test(w) ? { kind: 'folk', id: Number(w) } : { kind: 'soul', key: w as SoulKey }));
  const all = await sculptAll(jobs);
  const made = all.filter(isPuppet);
  const things = all.filter((m) => !isPuppet(m));
  const worn = q.has('wears') ? (await sculptAll([thing(q.get('wears') as string)]))[0] : undefined;
  const gap = Number(q.get('gap') ?? 0.95);
  const mat = solid ? new THREE.MeshBasicMaterial({ color: 0 }) : paint();
  let tris = 0;
  const turn = (Number(q.get('turn') ?? 0) * Math.PI) / 180;
  made.forEach((p, n) => {
    const g = geometryOf(q.has('shade') ? p.shade : p.skin);
    tris += (g.index?.count ?? 0) / 3;
    const mesh = new THREE.SkinnedMesh(g, q.has('shade') ? new THREE.MeshNormalMaterial({ flatShading: true }) : mat);
    mesh.boundingSphere = g.boundingSphere;
    const bones = Array.from({ length: BONES }, (_, i) => {
      const b = new THREE.Bone();
      b.position.set(...(p.rest.joint[i] as [number, number, number]));
      return b;
    });
    const inverse = bones.map((b) => new THREE.Matrix4().makeTranslation(-b.position.x, -b.position.y, -b.position.z));
    const w = bones[BONE.weapon] as THREE.Bone;
    if (who[n] === 'hero') {
      w.position.set(-0.2, 1.42, -0.29);
      w.rotation.set(0.12, 0, Math.PI + 0.62);
    } else {
      w.position.set(...(p.rest.joint[BONE.handR] as [number, number, number]));
      w.position.y -= 0.06;
    }
    const lids = Number(q.get('lid') ?? 0.25);
    (bones[BONE.lidL] as THREE.Bone).rotation.x = lids;
    (bones[BONE.lidR] as THREE.Bone).rotation.x = lids;
    (bones[BONE.jaw] as THREE.Bone).rotation.x = Number(q.get('jaw') ?? 0);
    const f = Number(q.get('fist') ?? 0);
    const [low, high] = f < 0 ? [f * 0.16, f * 0.46] : [f, f * 1.3];
    for (const [m, i] of [[1, BONE.indexL], [-1, BONE.indexR]] as const) {
      const out = q.has('points');
      // Each of them turns about where it is, so the end of a finger has to be hung on the rest of it.
      const [index, hook, tips, curl] = [0, 1, 2, 3].map((k) => bones[i + k]) as [THREE.Bone, THREE.Bone, THREE.Bone, THREE.Bone];
      for (const [a, b, x, y] of [[index, hook, out ? -0.1 : low, out ? -0.44 : high], [tips, curl, out ? 1.15 : low, out ? 1.45 : high]] as const) {
        b.position.sub(a.position);
        a.add(b);
        a.rotation.z = -m * x;
        b.rotation.z = -m * y;
      }
    }
    const root = new THREE.Group();
    root.position.x = (n - (made.length - 1) / 2) * gap;
    root.rotation.y = turn;
    root.add(...bones.filter((b) => b.parent === null));
    scene.add(root);
    mesh.bind(new THREE.Skeleton(bones, inverse), new THREE.Matrix4());
    mesh.frustumCulled = false;
    scene.add(mesh);
    if (worn) {
      const on = new THREE.Mesh(geometryOf(worn.skin), mat);
      on.position.set(0, 1.37, 0.0);
      root.add(on);
      tris += (on.geometry.index?.count ?? 0) / 3;
    }
  });
  things.forEach((t, n) => {
    const m = new THREE.Mesh(geometryOf(t.skin), q.has('shade') ? new THREE.MeshNormalMaterial({ flatShading: true }) : mat);
    tris += (m.geometry.index?.count ?? 0) / 3;
    m.position.x = (n - (things.length - 1) / 2) * gap;
    m.rotation.y = turn;
    scene.add(m);
  });
  const key = new THREE.DirectionalLight('#ffd9a8', 2.6);
  key.position.set(2.4, 2.2, 2.6);
  const rim = new THREE.DirectionalLight('#8fa8ff', 2);
  rim.position.set(-3, 2.4, -2);
  scene.add(key, rim, new THREE.HemisphereLight('#8090c0', '#3a2c20', 0.7));
  night.uAirDark.value.set('#232a3d');
  const cam = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 28), 1, 0.05, 80);
  const n = Number(q.get('n') ?? (made.length > 1 ? 1 : 4));
  const dist = Number(q.get('d') ?? 5);
  const look = Number(q.get('y') ?? 0.95);
  const from = Number(q.get('a') ?? 0);
  const aside = Number(q.get('x') ?? 0);
  r.setScissorTest(true);
  for (let i = 0; i < n; i++) {
    const a = ((from + (i * 360) / n) * Math.PI) / 180;
    cam.aspect = innerWidth / n / innerHeight;
    cam.updateProjectionMatrix();
    cam.position.set(aside + Math.sin(a) * dist, look + 0.35 * Math.min(1, dist / 2), Math.cos(a) * dist);
    cam.lookAt(aside, look, 0);
    const x = (innerWidth / n) * i;
    r.setViewport(x, 0, innerWidth / n, innerHeight);
    r.setScissor(x, 0, innerWidth / n, innerHeight);
    r.render(scene, cam);
  }
  document.title = `ready ${made.length} puppets, ${tris} triangles, ${Math.round(performance.now() - t0)}ms`;
}
