// The fight in real time, with nothing in front of it.  ?scene=night&seed=3
// ?scene=night&seed=3&cry=wings&n=9     somebody has just shouted it, nine of them believe it, and it is your turn

import * as THREE from 'three';
import { makeCast } from '../game/cast.ts';
import { Night } from '../game/night.ts';
import { Show } from '../game/show.ts';
import { Input } from '../input/input.ts';
import { HERALD, RECRUITS } from '../sim/folk.ts';
import type { CryId } from '../sim/types.ts';
import { Captions } from '../ui/captions.ts';
import { tape } from '../ui/sewn.ts';
import { arrange } from './bonfire.ts';

export async function nightScene(q: URLSearchParams): Promise<void> {
  const r = new THREE.WebGLRenderer({ antialias: false });
  const px = Math.min(devicePixelRatio, 1.5);
  r.setPixelRatio(1);
  r.setSize(innerWidth * px, innerHeight * px, false);
  r.domElement.style.cssText = 'width:100vw;height:100vh;display:block';
  document.body.append(r.domElement);
  const show = new Show(r, await makeCast(), innerWidth * px, innerHeight * px);
  const input = new Input(r.domElement);
  const night = new Night(show, input, Number(q.get('seed') ?? 3));
  input.live = true;
  const words = new Captions((id) => (id < 0 ? 'Her' : ([...RECRUITS, HERALD][id]?.name ?? '')));
  document.body.append(words.el);
  let shouter = -1;
  night.listeners.push({
    event: (_, e) => {
      if (e.type === 'cry') shouter = e.shouter;
      if (e.type === 'say') words.say(e.who, e.text, e.how, e.how === 'shout' && e.who === shouter ? 'banner' : 'tape');
      if (e.type === 'say') shouter = -1;
    },
  });
  night.after.push((dt) =>
    words.update(dt, (id) => {
      const p = show.headOf(id);
      return p && { x: p.x * innerWidth, y: p.y * innerHeight, r: p.r * innerHeight, mouth: p.mouth && { x: p.mouth.x * innerWidth, y: p.mouth.y * innerHeight }, far: p.far, behind: p.behind };
    }),
  );
  words.portrait = (id) => show.portrait(id);
  const cry = q.get('cry') as CryId | null;
  if (cry) arrange(night.world, cry, Number(q.get('n') ?? 6), (i) => night.push(i), () => night.eye.yaw);
  const label = (): void => show.hoop.label(tape([input.ringKey ?? 'E'], { size: 46, padX: 26, padY: 22, fray: 9 }, 2, 5));
  label();
  input.onDevice = label;
  Object.assign(window, { mothtongue: { night, input, canvas: r.domElement } });
  document.title = 'ready night';
  if (q.has('still')) return;
  let was = performance.now();
  const go = (now: number): void => {
    const dt = (now - was) / 1000;
    was = now;
    input.poll(dt);
    night.frame(dt);
    requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}
