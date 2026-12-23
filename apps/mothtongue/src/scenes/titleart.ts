// The title by itself, on bare cloth.  ?scene=titleart&done=0.6

import * as THREE from 'three';
import { night } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { GOLD_LAYER } from '../render/set.ts';
import { stuff } from '../render/stuff.ts';
import { Title } from '../render/title.ts';

export function titleArt(q: URLSearchParams): void {
  const t0 = performance.now();
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.toneMapping = THREE.NoToneMapping;
  const w = innerWidth * devicePixelRatio;
  const h = innerHeight * devicePixelRatio;
  r.setSize(w, h, false);
  r.domElement.style.cssText = 'width:100vw;height:100vh;display:block';
  document.body.append(r.domElement);
  night.uStuff.value ??= stuff();
  const t1 = performance.now();
  const print = new Print(r, w, h);
  const cam = new THREE.PerspectiveCamera(52, w / h, 0.1, 500);
  cam.layers.enable(GOLD_LAYER);
  cam.updateMatrixWorld(true);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(1.3, 1.2, 0.95);
  const title = new Title();
  scene.add(title.group);
  title.done = Number(q.get('done') ?? 1);
  night.uFire.value.set(-2.2, -1.2, -0.6, 1.1);
  for (let i = 0; i < 150; i++) title.update(1 / 60, cam);
  Object.assign(print.uniforms.uStuff, { value: night.uStuff.value });
  print.uniforms.uFade.value = Number(q.get('fade') ?? 1);
  print.uniforms.uKeep.value = title.keep;
  print.uniforms.uFocus.value = title.far;
  night.uPixel.value = (2 * Math.tan((52 * Math.PI) / 360)) / h;
  r.setRenderTarget(print.target);
  r.clear();
  r.render(scene, cam);
  print.print(cam);
  document.title = `ready title tris ${r.info.render.triangles} stuff ${(t1 - t0).toFixed(0)}ms all ${(performance.now() - t0).toFixed(0)}ms`;
}
