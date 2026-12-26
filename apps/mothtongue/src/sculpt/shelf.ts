// Finished sculptures are put on a shelf in the browser, so the second visit doesn't wait for clay to dry.
// Everything here is allowed to fail: a private window simply sculpts again.

import version from 'virtual:clay';
import type { Baked, Made, Paint, Puppet } from './jobs.ts';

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

const whole = (m: unknown): m is Any =>
  typeof m === 'object' && m !== null && ('paint' in m || ('skin' in m && 'shade' in m && [m.skin, m.shade].every((b) => (b as Partial<Baked>).index instanceof Uint32Array)));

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

/** Which of these there aren't any of. If there isn't a shelf, nobody is missing anything from it. */
export async function lacking(names: readonly string[]): Promise<string[]> {
  const db = await open();
  if (!db) return [];
  try {
    const keys = db.transaction('made').objectStore('made').getAllKeys();
    return await new Promise((resolve) => {
      keys.onsuccess = () => {
        const there = new Set(keys.result.map(String));
        resolve(names.filter((n) => !there.has(`${version}/${n}`)));
      };
      keys.onerror = () => resolve([]);
    });
  } catch {
    return [];
  } finally {
    db.close();
  }
}

/** The same numbers in another box, because whoever made them may throw theirs away before anybody has found the shelf. */
const boxed = (m: Any | Puppet): Any => ('paint' in m ? m : { ...m, skin: { ...m.skin }, shade: { ...m.shade }, ...('far' in m && m.far ? { far: { ...m.far } } : {}) });

/** Puts these away, and throws out anything made to an older pattern. */
export async function keepMade(made: readonly (readonly [string, Any])[]): Promise<void> {
  const list = made.map(([n, m]) => [n, boxed(m)] as const);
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
