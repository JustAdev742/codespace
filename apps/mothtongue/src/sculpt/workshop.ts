// Several pairs of hands. Falls back to one if the browser won't lend any.

import * as THREE from 'three';
import type { Baked, Job, Made, Paint, Puppet } from './jobs.ts';
import { fetchMade, keepMade } from './shelf.ts';

const nameOf = (j: Job): string => (j.kind === 'hero' || j.kind === 'heir' || j.kind === 'friend' || j.kind === 'player' || j.kind === 'hands' ? j.kind : j.kind === 'folk' ? `folk${j.id}` : j.kind === 'soul' ? `soul-${j.key}` : j.kind === 'paint' ? `paint${j.layer}` : j.name);

/** Everything asked for, off the shelf where it can be and sculpted where it can't. */
async function finish<T extends Made | Paint>(jobs: readonly Job[], onEach?: (done: number, of: number) => void, most = 6): Promise<T[]> {
  const out = (await fetchMade(jobs.map(nameOf))) as (T | null)[];
  const missing = jobs.map((job, n) => ({ job, n })).filter(({ n }) => !out[n]);
  const have = jobs.length - missing.length;
  if (have > 0) onEach?.(have, jobs.length);
  if (missing.length > 0) {
    const made = await sculptNow(missing.map((m) => m.job), (done) => onEach?.(have + done, jobs.length), most);
    missing.forEach(({ n }, i) => (out[n] = made[i] as T));
    void keepMade(missing.map(({ job }, i) => [nameOf(job), made[i] as T] as const));
  }
  return out as T[];
}

/** `most` is how many pairs of hands may be at it: fewer, if somebody is trying to do something else at the same time. */
export const sculptAll = (jobs: readonly Job[], onEach?: (done: number, of: number) => void, most = 6): Promise<Made[]> => finish<Made>(jobs, onEach, most);

export const mixPaint = async (layers: number): Promise<Uint8Array[]> => (await finish<Paint>(Array.from({ length: layers }, (_, layer): Job => ({ kind: 'paint', layer })))).map((p) => p.paint);

async function sculptNow(jobs: readonly Job[], onEach?: (done: number, of: number) => void, most = 6): Promise<(Made | Paint)[]> {
  const out: (Made | Paint)[] = [];
  let next = 0;
  let done = 0;
  const hands = Math.max(1, Math.min(most, (navigator.hardwareConcurrency || 4) - 1, jobs.length));

  const alone = async (): Promise<void> => {
    const { run } = await import('./jobs.ts');
    while (next < jobs.length) {
      const n = next++;
      out[n] = run(jobs[n] as Job);
      onEach?.(++done, jobs.length);
      await new Promise((r) => setTimeout(r));
    }
  };

  await Promise.all(
    Array.from(
      { length: hands },
      () =>
        new Promise<void>((resolve) => {
          let worker: Worker;
          try {
            worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
          } catch {
            void alone().then(resolve);
            return;
          }
          let mine = -1;
          const give = (): void => {
            if (next >= jobs.length) {
              worker.terminate();
              resolve();
              return;
            }
            mine = next++;
            worker.postMessage({ n: mine, job: jobs[mine] });
          };
          worker.onmessage = (e: MessageEvent<{ n: number; made: Made | Paint }>) => {
            out[e.data.n] = e.data.made;
            onEach?.(++done, jobs.length);
            give();
          };
          worker.onerror = () => {
            // Take the job back and finish by hand.
            worker.terminate();
            const n = mine;
            void import('./jobs.ts').then(async ({ run }) => {
              if (n >= 0 && !out[n]) {
                out[n] = run(jobs[n] as Job);
                onEach?.(++done, jobs.length);
              }
              await alone();
              resolve();
            });
          };
          give();
        }),
    ),
  );
  return out;
}

export const isPuppet = (m: Made): m is Puppet => 'rest' in m;

export function geometryOf(b: Baked): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const f = (name: string, a: Float32Array, n: number): void => {
    if (a.length > 0) g.setAttribute(name, new THREE.BufferAttribute(a, n));
  };
  f('position', b.position, 3);
  f('normal', b.normal, 3);
  f('color', b.color, 3);
  f('aSurf', b.surf, 4);
  f('aBake', b.bake, 2);
  if (b.skinIndex.length > 0) g.setAttribute('skinIndex', new THREE.BufferAttribute(b.skinIndex, 4));
  f('skinWeight', b.skinWeight, 4);
  g.setIndex(new THREE.BufferAttribute(b.index, 1));
  if (b.less) g.userData.less = b.less;
  return g;
}
