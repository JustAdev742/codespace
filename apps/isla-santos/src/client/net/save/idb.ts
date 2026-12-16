/**
 * A small key-value wrapper over IndexedDB (online team), used for single-player saves.
 * One database ('isla-santos'), one object store; values are stored by structured clone.
 * When IndexedDB is unavailable (some private modes, unit tests in Node) the in-memory
 * store keeps the game playable and says so once in the console: progress then lasts only
 * until the page is closed.
 */

export interface KvStore {
  readonly persistent: boolean;
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export class MemoryKv implements KvStore {
  readonly persistent = false;
  readonly #m = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    const v = this.#m.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async put(key: string, value: unknown): Promise<void> {
    this.#m.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.#m.delete(key);
  }

  async keys(): Promise<string[]> {
    return [...this.#m.keys()];
  }
}

const DB_VERSION = 1;

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export class IdbKv implements KvStore {
  readonly persistent = true;

  private constructor(
    readonly db: IDBDatabase,
    readonly store: string,
  ) {}

  static open(name = 'isla-santos', store = 'saves'): Promise<IdbKv> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
      };
      req.onsuccess = () => resolve(new IdbKv(req.result, store));
      req.onerror = () => reject(req.error ?? new Error('cannot open IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
    });
  }

  #tx(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(this.store, mode).objectStore(this.store);
  }

  async get<T>(key: string): Promise<T | undefined> {
    return (await done(this.#tx('readonly').get(key))) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    const tx = this.db.transaction(this.store, 'readwrite');
    tx.objectStore(this.store).put(value, key);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
  }

  async delete(key: string): Promise<void> {
    await done(this.#tx('readwrite').delete(key));
  }

  async keys(): Promise<string[]> {
    return (await done(this.#tx('readonly').getAllKeys())).map(String);
  }
}

/** IndexedDB when it works, otherwise memory. */
export async function openKv(name?: string): Promise<KvStore> {
  if (typeof indexedDB !== 'undefined') {
    try {
      return await IdbKv.open(name);
    } catch (e) {
      console.warn('[save] IndexedDB unavailable, progress will not survive a reload', e);
    }
  }
  return new MemoryKv();
}
