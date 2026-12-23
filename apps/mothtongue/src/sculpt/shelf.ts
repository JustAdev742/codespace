// Finished sculptures are put on a shelf in the browser, so the second visit doesn't wait for clay to dry.
// Everything here is allowed to fail: a private window simply sculpts again.

import version from 'virtual:clay';
import type { Made, Paint } from './jobs.ts';

type Any = Made | Paint;

const NAME = 'mothtongue-clay';

const open = (): Promise<IDBDatabase | null> =>
  new Promise((resolve) => {
    try {
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('made');
      r.onsuccess = () => resolve(r.result);
      r.onerror = r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

const whole = (m: unknown): m is Any => typeof m === 'object' && m !== null && (('skin' in m && 'shade' in m) || 'paint' in m);

/** Everything on the shelf with these names, or nothing where there is a gap. */
export async function fetchMade(names: readonly string[]): Promise<(Any | null)[]> {
  const db = await open();
  if (!db) return names.map(() => null);
  try {
    const store = db.transaction('made').objectStore('made');
    return await Promise.all(
      names.map(
        (n) =>
          new Promise<Any | null>((resolve) => {
            const r = store.get(`${version}/${n}`);
            r.onsuccess = () => resolve(whole(r.result) ? r.result : null);
            r.onerror = () => resolve(null);
          }),
      ),
    );
  } catch {
    return names.map(() => null);
  } finally {
    db.close();
  }
}

/** Puts these away, and throws out anything made to an older pattern. */
export async function keepMade(list: readonly (readonly [string, Any])[]): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const t = db.transaction('made', 'readwrite');
    const store = t.objectStore('made');
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const k of keys.result) if (!String(k).startsWith(version)) store.delete(k);
    };
    for (const [n, m] of list) store.put(m, `${version}/${n}`);
    await new Promise<void>((resolve) => {
      t.oncomplete = t.onerror = t.onabort = () => resolve();
    });
  } catch {
    // Full, or forbidden. Nothing is lost but time.
  } finally {
    db.close();
  }
}
