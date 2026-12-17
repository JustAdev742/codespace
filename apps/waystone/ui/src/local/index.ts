// The web app's back end, created on first use: the Waystone API answered inside this browser,
// with IndexedDB for data, the origin private file system for models and llama.cpp in
// WebAssembly for answers. Loaded only by the web build (see src/api/client.ts).

import { LocalApi } from './api';
import { parseWebCatalog, type WebCatalog } from './catalog';
import { IdbDb, MemoryDb, type Db } from './db';
import { detectDevice, storageEstimate } from './device';
import type { Engine } from './engine';
import { MemoryModelFiles, type ModelFiles } from './files';
import { OpfsModelFiles } from './opfs';
import { LocalStorageMarks } from './runtime';
import { CRASH_NOTICE_KEY } from '../web/keys';

const WLLAMA_VERSION = '4.1.0';

/** A file of this site, wherever the app is hosted: at the root of a host name or under a sub-path. */
function siteUrl(path: string): string {
  return new URL(`${import.meta.env.BASE_URL}${path}`, window.location.href).href;
}

async function openDb(): Promise<Db> {
  try {
    return await IdbDb.open();
  } catch (error) {
    // Private browsing in some browsers refuses IndexedDB: work, but say nothing will be kept.
    console.warn('Waystone could not open IndexedDB; nothing will be kept after this page closes.', error);
    return new MemoryDb();
  }
}

function modelFiles(): ModelFiles {
  const opfs = typeof navigator !== 'undefined' && !!navigator.storage && typeof navigator.storage.getDirectory === 'function';
  if (opfs) return new OpfsModelFiles();
  console.warn('This browser has no origin private file system; models cannot be kept.');
  return new MemoryModelFiles((input, init) => fetch(input, init));
}

async function loadCatalog(db: Db): Promise<WebCatalog> {
  const key = 'catalog';
  try {
    const response = await fetch(siteUrl('catalog.json'), { cache: 'no-cache', credentials: 'same-origin' });
    if (!response.ok) throw new Error(`catalog.json answered ${response.status}`);
    const catalog = parseWebCatalog(await response.json());
    await db.put('meta', { key, value: catalog });
    return catalog;
  } catch (error) {
    // Offline: the copy read last time.
    const saved = await db.get<{ key: string; value: unknown }>('meta', key);
    if (saved) return parseWebCatalog(saved.value);
    throw error;
  }
}

let engineLabel = `llama.cpp in WebAssembly (wllama ${WLLAMA_VERSION})`;

async function createEngine(): Promise<Engine> {
  const { WllamaEngine } = await import('./wllama-engine');
  engineLabel = `llama.cpp ${WllamaEngine.version()} in WebAssembly (wllama ${WLLAMA_VERSION})`;
  return new WllamaEngine({
    main: siteUrl('wllama/wllama.wasm'),
    compat: siteUrl('wllama/wllama-compat.wasm'),
    pager: { main: siteUrl('wllama/wllama-pager.wasm'), compat: siteUrl('wllama/wllama-pager-compat.wasm') },
  });
}

function noteCrash(model: { id: string; name: string }): void {
  try {
    localStorage.setItem(CRASH_NOTICE_KEY, JSON.stringify({ model_id: model.id, name: model.name, at: Date.now() }));
  } catch {
    // Storage is optional; the Models page still marks the model.
  }
  window.dispatchEvent(new CustomEvent('waystone:crash-notice'));
}

let api: Promise<LocalApi> | null = null;

export function localApi(): Promise<LocalApi> {
  if (!api) {
    api = openDb().then((db) => {
      const device = detectDevice();
      return new LocalApi({
        db,
        files: modelFiles(),
        engine: createEngine,
        catalog: () => loadCatalog(db),
        device: () => device,
        origin: window.location.origin,
        version: import.meta.env.VITE_WAYSTONE_VERSION ?? '0.0.0',
        runtimeLabel: (loaded) => {
          // What runs, once a model is loaded; until then, what this browser will run.
          if (loaded) return `${engineLabel}, ${loaded.build === 'compat' ? 'compat build' : 'main build'}, ${loaded.multithread ? `${loaded.threads} threads` : 'one thread'}`;
          const build = device.compat ? 'compat build' : 'main build';
          const threads = device.isolated ? `up to ${Math.max(1, Math.floor(device.cores / 2))} threads` : 'one thread (the page is not cross-origin isolated)';
          return `${engineLabel}, ${build}, ${threads}`;
        },
        storage: storageEstimate,
        onCrash: noteCrash,
        marks: new LocalStorageMarks(),
      });
    });
  }
  return api;
}

/** fetch() for the Waystone API, answered in this browser. Paths start with /api/. */
export async function localFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return (await localApi()).handle(path, init);
}
