// What is sent to the graphics card, and what is left behind here once it has been. None of it is allowed to show.

import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { folded } from '../src/audio/dsp.ts';
import { plainer } from '../src/render/coarse.ts';
import { geometryOf, lent, plainOf, spend, stuffOf, whole } from '../src/render/freight.ts';
import { DRAWN } from '../src/render/teller.ts';
import { LAYER, wayOf } from '../src/render/textures.ts';
import { run, type Baked, type Made } from '../src/sculpt/jobs.ts';
import type { ThingName } from '../src/sculpt/things.ts';

const thing = (name: ThingName): Made => run({ kind: 'thing', name }) as Made;
/** Whether this is new enough to have heard of numbers half the size. */
const HALF = 'Float16Array' in globalThis;
/** What three does with something the first time it is drawn. */
const send = (g: THREE.BufferGeometry): void => {
  const all = [g.index as THREE.BufferAttribute, ...Object.values(g.attributes)];
  for (const a of all) (a instanceof THREE.InterleavedBufferAttribute ? a.data : (a as THREE.BufferAttribute)).onUploadCallback();
};
const bytes = (g: THREE.BufferGeometry): number => [g.index as THREE.BufferAttribute, ...Object.values(g.attributes)].reduce((n, a) => n + (a instanceof THREE.InterleavedBufferAttribute ? a.data.array : a.array).byteLength, 0);

describe('what is sent', () => {
  const mug = thing('mug');
  const g = geometryOf(mug.skin);
  const { skin } = mug;
  const n = skin.position.length / 3;

  test('is all there, to as many figures as anybody can see', () => {
    const [p, q] = [new THREE.Vector3(), new THREE.Vector3()];
    let turned = 0;
    let faded = 0;
    for (let i = 0; i < n; i++) {
      p.fromArray(skin.normal, i * 3).normalize();
      q.fromBufferAttribute(g.getAttribute('normal'), i).normalize();
      turned = Math.max(turned, p.angleTo(q));
      for (let k = 0; k < 3; k++) {
        const [was, is] = [skin.color[i * 3 + k] as number, g.getAttribute('color').getComponent(i, k)];
        faded = Math.max(faded, Math.abs(is - was) / Math.max(was, 0.004));
      }
      expect(g.getAttribute('position').getX(i)).toBe(skin.position[i * 3]);
    }
    expect((turned * 180) / Math.PI).toBeLessThan(0.6);
    // A two-hundred-and-fiftieth part of any colour is as much as there is of it on the page.
    expect(faded).toBeLessThan(0.002);
    expect(Array.from((g.index as THREE.BufferAttribute).array)).toEqual(Array.from(skin.index));
  });

  test('is a good deal less than there was', () => {
    const raw = (Object.values(skin) as unknown[]).reduce<number>((s, a) => s + (ArrayBuffer.isView(a) ? a.byteLength : 0), 0);
    expect(bytes(g)).toBeLessThan(raw * 0.72);
    // Nobody is going to light a shadow.
    expect(geometryOf(mug.shade).getAttribute('normal')).toBeUndefined();
  });

  test('says what it is made of, and which way the grain goes, to the last figure', () => {
    const { surf } = thing('stool').skin;
    const sent = geometryOf(thing('stool').skin).getAttribute('aSurf') as THREE.BufferAttribute;
    expect((sent.array as Float32Array).BYTES_PER_ELEMENT).toBe(HALF ? 2 : 4);
    let grained = 0;
    for (let i = 0; i < surf.length; i += 4) {
      const [was, is] = [surf[i] as number, sent.getX(i / 4)];
      const way = wayOf(was);
      if (way) grained++;
      expect(stuffOf(is)).toBe(Math.floor(was));
      // What the shaders make of it.
      expect(wayOf(is < 0 ? LAYER.wood - is / 2048 : is)).toEqual(way);
      for (let k = 1; k < 4; k++) expect(sent.getComponent(i / 4, k)).toBeCloseTo(surf[i + k] as number, 2);
    }
    expect(grained).toBeGreaterThan(0);
  });

  test('moves everybody by a whole of what moved them', () => {
    const hands = run({ kind: 'hands' }) as Made;
    const w = geometryOf(hands.skin).getAttribute('skinWeight') as THREE.BufferAttribute;
    for (let i = 0; i < w.count; i++) {
      let all = 0;
      for (let k = 0; k < 4; k++) {
        all += w.array[i * 4 + k] as number;
        expect(Math.abs(w.getComponent(i, k) - (hands.skin.skinWeight[i * 4 + k] as number))).toBeLessThan(0.012);
      }
      expect(all).toBe(255);
    }
  });

  test('has the same plainer lists of triangles, counted with no more figures than it takes', () => {
    const lists = skin.less as Uint32Array[];
    expect(plainOf(g).map((a) => Array.from(a.array))).toEqual(lists.map((l) => Array.from(l)));
    for (const a of plainOf(g)) expect(a.array).toBeInstanceOf(Uint16Array);
    expect((plainer(g).index as THREE.BufferAttribute).count).toBe((lists[0] as Uint32Array).length);
  });
});

describe('once it has been sent', () => {
  test('there is one of it, however many people want it drawn, and none of it here', () => {
    const { skin } = thing('spoon');
    const [a, b] = [geometryOf(skin), geometryOf(skin)];
    expect(a).not.toBe(b);
    for (const k of Object.keys(a.attributes)) expect(a.getAttribute(k)).toBe(b.getAttribute(k));
    const { count } = a.getAttribute('position');
    send(a);
    expect(bytes(b)).toBe(0);
    expect(b.getAttribute('position').count).toBe(count);
    // How big it is had to be found out while there was something to measure.
    const later = geometryOf(skin);
    expect(later.boundingSphere?.radius).toBeGreaterThan(0.05);
    expect(later.boundingBox?.isEmpty()).toBe(false);
    // And whoever it was that made it has still got theirs.
    expect(skin.position.length).toBe(count * 3);
  });

  test('what it was made from can go as well, and it can still be drawn', () => {
    const m = thing('pin');
    const mine = lent(m);
    const g = geometryOf(m.skin);
    expect(whole(m)).toBe(true);
    spend(m);
    spend(m);
    expect(whole(m)).toBe(false);
    expect(geometryOf(m.skin).getAttribute('position')).toBe(g.getAttribute('position'));
    // Somebody who asks for what isn't there is told so, and doesn't just draw nothing.
    expect(() => m.skin.position.length).toThrow(/thrown away/);
    expect(() => geometryOf(m.shade)).toThrow(/thrown away/);
    // Nobody else's has.
    expect(whole(mine)).toBe(true);
    expect(mine.skin.position.length).toBeGreaterThan(0);
  });

  test('anything that might have to be drawn long afterwards is on the list of what might', () => {
    const src = readFileSync(new URL('../src/render/teller.ts', import.meta.url), 'utf8');
    const asked = [...src.matchAll(/\b(?:put|add)\('(\w+)'/g)].map((m) => m[1] as ThingName);
    expect(asked.length).toBeGreaterThan(30);
    expect(asked.filter((n) => !DRAWN.has(n))).toEqual([]);
  });
});

test('a sound that nobody has heard yet takes up half the room, and is the same sound', () => {
  const x = Float32Array.from({ length: 4000 }, (_, i) => 1.4 * Math.sin(i / 9) * Math.exp(-i / 900));
  const { x: kept, peak } = folded(x);
  expect(kept.byteLength).toBe(x.byteLength / 2);
  let off = 0;
  x.forEach((v, i) => (off = Math.max(off, Math.abs(((kept[i] as number) / 32767) * peak - v))));
  expect(off).toBeLessThan(peak / 32767);
});

describe('the shelf', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** As much of a database as anybody here asks for. It takes its time about opening, like the real ones. */
  const cupboard = (): Map<string, unknown> => {
    const all = new Map<string, unknown>();
    const later = <T>(result: T): object => {
      const r = { result, onsuccess: null as (() => void) | null, onerror: null };
      setTimeout(() => r.onsuccess?.());
      return r;
    };
    const objectStore = (): object => ({ get: (k: string) => later(all.get(k)), getAllKeys: () => later([...all.keys()]), delete: (k: string) => all.delete(k), put: (v: unknown, k: string) => all.set(k, structuredClone(v)) });
    const transaction = (): object => {
      const t = { objectStore, oncomplete: null as (() => void) | null };
      setTimeout(() => t.oncomplete?.(), 5);
      return t;
    };
    vi.stubGlobal('indexedDB', { open: () => later({ transaction, close: () => undefined }) });
    return all;
  };

  test('keeps the whole of a thing, even if whoever made it has thrown theirs away by the time there is a shelf to put it on', async () => {
    const all = cupboard();
    const { fetchMade, keepMade, lacking } = await import('../src/sculpt/shelf.ts');
    const m = thing('pin');
    const { length } = m.skin.index;
    expect(await lacking(['pin', 'needle'])).toEqual(['pin', 'needle']);
    const kept = keepMade([['pin', m]]);
    spend(m);
    await kept;
    expect(all.size).toBe(1);
    expect(await lacking(['pin', 'needle'])).toEqual(['needle']);
    const [back, nothing] = (await fetchMade(['pin', 'needle'])) as [Made, null];
    expect(back.skin.index.length).toBe(length);
    expect(nothing).toBeNull();
  });

  test('and an empty box is as good as nothing', async () => {
    const all = cupboard();
    const { default: version } = await import('virtual:clay');
    const { fetchMade } = await import('../src/sculpt/shelf.ts');
    all.set(`${version}/pin`, { skin: {}, shade: {} } satisfies { skin: Partial<Baked>; shade: Partial<Baked> });
    expect(await fetchMade(['pin'])).toEqual([null]);
  });
});
