// Storage for the web app: IndexedDB in the browser, a Map in tests. The local API only sees
// this small interface, so both behave the same way: values are copied in and out, never shared.

export type TableName = 'meta' | 'projects' | 'conversations' | 'messages' | 'memory' | 'models' | 'speeds' | 'egress' | 'audit';

interface TableSpec {
  keyPath: string;
  autoIncrement?: boolean;
  indexes?: string[];
}

export const TABLES: Record<TableName, TableSpec> = {
  meta: { keyPath: 'key' },
  projects: { keyPath: 'id' },
  conversations: { keyPath: 'id' },
  messages: { keyPath: 'id', indexes: ['conversation_id'] },
  memory: { keyPath: 'id' },
  models: { keyPath: 'id' },
  speeds: { keyPath: 'model_id' },
  egress: { keyPath: 'id', autoIncrement: true },
  audit: { keyPath: 'id', autoIncrement: true },
};

export type Key = string | number;

export type WriteOp = { type: 'put'; table: TableName; value: object } | { type: 'delete'; table: TableName; key: Key } | { type: 'clear'; table: TableName };

export interface Db {
  get<T>(table: TableName, key: Key): Promise<T | undefined>;
  all<T>(table: TableName): Promise<T[]>;
  byIndex<T>(table: TableName, index: string, value: Key): Promise<T[]>;
  put(table: TableName, value: object): Promise<void>;
  /** Insert into an auto-increment table; returns the new key. */
  add(table: TableName, value: object): Promise<number>;
  delete(table: TableName, key: Key): Promise<void>;
  clear(table: TableName): Promise<void>;
  /** Several writes in one transaction: all happen or none. */
  write(ops: WriteOp[]): Promise<void>;
  close(): void;
}

// ---- in memory (tests, and browsers that refuse IndexedDB) ----

export class MemoryDb implements Db {
  private readonly tables = new Map<TableName, Map<Key, object>>();
  private next = new Map<TableName, number>();

  private table(name: TableName): Map<Key, object> {
    let table = this.tables.get(name);
    if (!table) {
      table = new Map();
      this.tables.set(name, table);
    }
    return table;
  }

  private keyOf(name: TableName, value: object): Key {
    const key = (value as Record<string, unknown>)[TABLES[name].keyPath];
    if (typeof key !== 'string' && typeof key !== 'number') throw new Error(`A ${name} row has no key.`);
    return key;
  }

  async get<T>(table: TableName, key: Key): Promise<T | undefined> {
    const value = this.table(table).get(key);
    return value === undefined ? undefined : (structuredClone(value) as T);
  }

  async all<T>(table: TableName): Promise<T[]> {
    return [...this.table(table).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, value]) => structuredClone(value) as T);
  }

  async byIndex<T>(table: TableName, index: string, value: Key): Promise<T[]> {
    return (await this.all<Record<string, unknown>>(table)).filter((row) => row[index] === value) as T[];
  }

  async put(table: TableName, value: object): Promise<void> {
    this.table(table).set(this.keyOf(table, value), structuredClone(value));
  }

  async add(table: TableName, value: object): Promise<number> {
    const id = (this.next.get(table) ?? 0) + 1;
    this.next.set(table, id);
    this.table(table).set(id, structuredClone({ ...value, [TABLES[table].keyPath]: id }));
    return id;
  }

  async delete(table: TableName, key: Key): Promise<void> {
    this.table(table).delete(key);
  }

  async clear(table: TableName): Promise<void> {
    this.table(table).clear();
  }

  async write(ops: WriteOp[]): Promise<void> {
    for (const op of ops) {
      if (op.type === 'put') await this.put(op.table, op.value);
      else if (op.type === 'delete') await this.delete(op.table, op.key);
      else await this.clear(op.table);
    }
  }

  close(): void {
    // nothing to release
  }
}

// ---- IndexedDB ----

const DB_NAME = 'waystone';
const DB_VERSION = 1;

function promised<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction was aborted'));
  });
}

export class IdbDb implements Db {
  private constructor(private db: IDBDatabase) {}

  static async open(factory: IDBFactory = indexedDB, name = DB_NAME): Promise<IdbDb> {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [table, spec] of Object.entries(TABLES) as [TableName, TableSpec][]) {
        if (db.objectStoreNames.contains(table)) continue;
        const store = db.createObjectStore(table, { keyPath: spec.keyPath, autoIncrement: spec.autoIncrement ?? false });
        for (const index of spec.indexes ?? []) store.createIndex(index, index, { unique: false });
      }
    };
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened'));
      request.onblocked = () => reject(new Error('Close Waystone in other tabs and reload: its storage is being upgraded.'));
    });
    // Another tab upgrading the schema: let it, this tab reloads on its next start.
    db.onversionchange = () => db.close();
    return new IdbDb(db);
  }

  private store(table: TableName, mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(table, mode).objectStore(table);
  }

  async get<T>(table: TableName, key: Key): Promise<T | undefined> {
    return (await promised(this.store(table, 'readonly').get(key))) as T | undefined;
  }

  async all<T>(table: TableName): Promise<T[]> {
    return (await promised(this.store(table, 'readonly').getAll())) as T[];
  }

  async byIndex<T>(table: TableName, index: string, value: Key): Promise<T[]> {
    return (await promised(this.store(table, 'readonly').index(index).getAll(value))) as T[];
  }

  async put(table: TableName, value: object): Promise<void> {
    const tx = this.db.transaction(table, 'readwrite');
    tx.objectStore(table).put(value);
    await done(tx);
  }

  async add(table: TableName, value: object): Promise<number> {
    const tx = this.db.transaction(table, 'readwrite');
    const request = tx.objectStore(table).add(value);
    await done(tx);
    return request.result as number;
  }

  async delete(table: TableName, key: Key): Promise<void> {
    const tx = this.db.transaction(table, 'readwrite');
    tx.objectStore(table).delete(key);
    await done(tx);
  }

  async clear(table: TableName): Promise<void> {
    const tx = this.db.transaction(table, 'readwrite');
    tx.objectStore(table).clear();
    await done(tx);
  }

  async write(ops: WriteOp[]): Promise<void> {
    if (ops.length === 0) return;
    const tables = [...new Set(ops.map((op) => op.table))];
    const tx = this.db.transaction(tables, 'readwrite');
    for (const op of ops) {
      const store = tx.objectStore(op.table);
      if (op.type === 'put') store.put(op.value);
      else if (op.type === 'delete') store.delete(op.key);
      else store.clear();
    }
    await done(tx);
  }

  close(): void {
    this.db.close();
  }
}
