// The models the web app offers: a phone-sized subset of models/catalog.json, with the same
// pinned files and SHA-256. Pure data and functions: vite.config.ts uses this module to write
// catalog.json into the web build, and the local API reads that file back at run time.

import type { Tier } from '../api/types';

export interface CatalogFile {
  repo: string;
  revision: string;
  name: string;
  bytes: number;
  sha256: string;
}

export interface CatalogModel {
  id: string;
  tier: Tier;
  role: 'chat' | 'embed';
  name: string;
  base: string;
  publisher: string;
  packager: string;
  license: string;
  params_b: number;
  active_params_b: number | null;
  quant: string;
  architecture: string;
  context_max: number;
  default_ctx: number;
  kv_bytes_per_token: number;
  capabilities: string[];
  file: CatalogFile;
  speed_factor: number;
  measured_here: boolean;
  summary: string;
}

/** A catalog model as the web app sees it: where to fetch it from is decided at build time. */
export interface WebCatalogModel extends CatalogModel {
  /** Download URL. Always https://huggingface.co/… in a release build. */
  url: string;
}

export interface WebCatalog {
  version: number;
  updated: string;
  models: WebCatalogModel[];
}

/**
 * Chat models small enough for a phone's browser: each file is well under the 4 GB a
 * WebAssembly instance can address, and under 1.5 GB so that it fits beside the browser
 * itself on a 6 GB phone. The 4B Q4_K_M (2.7 GB) and larger are left to the desktop app.
 */
export const PHONE_MODELS = ['qwen3.5-0.8b-q4km', 'bonsai2-2b-q2', 'qwen3.5-2b-q4km', 'bonsai2-4b-q2'] as const;

export function huggingFaceUrl(file: CatalogFile): string {
  const path = file.name.split('/').map(encodeURIComponent).join('/');
  return `https://huggingface.co/${file.repo}/resolve/${file.revision}/${path}`;
}

/** The web catalog from the desktop catalog: the phone subset, in the order listed above. */
export function toWebCatalog(raw: { version?: number; updated?: string; models: CatalogModel[] }): WebCatalog {
  const models: WebCatalogModel[] = [];
  for (const id of PHONE_MODELS) {
    const model = raw.models.find((m) => m.id === id);
    if (!model) throw new Error(`models/catalog.json no longer lists ${id}; update PHONE_MODELS in src/local/catalog.ts.`);
    if (!/^[0-9a-f]{64}$/.test(model.file.sha256)) throw new Error(`${id} has no valid SHA-256 in models/catalog.json.`);
    models.push({ ...model, url: huggingFaceUrl(model.file) });
  }
  return { version: raw.version ?? 1, updated: raw.updated ?? '', models };
}

/** Checks a catalog read at run time; anything malformed is dropped rather than trusted. */
export function parseWebCatalog(value: unknown): WebCatalog {
  const raw = value as Partial<WebCatalog> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.models)) throw new Error('The model catalog could not be read.');
  const models = raw.models.filter(
    (m): m is WebCatalogModel =>
      !!m &&
      typeof m.id === 'string' &&
      typeof m.name === 'string' &&
      typeof m.url === 'string' &&
      !!m.file &&
      typeof m.file.bytes === 'number' &&
      m.file.bytes > 0 &&
      typeof m.file.sha256 === 'string' &&
      /^[0-9a-f]{64}$/i.test(m.file.sha256),
  );
  return { version: typeof raw.version === 'number' ? raw.version : 1, updated: typeof raw.updated === 'string' ? raw.updated : '', models };
}

/**
 * Model files may come only from Hugging Face or from the site that served the app (the
 * second is for tests and self-hosting). Anything else is refused, whatever the catalog says.
 */
export function allowedDownloadUrl(url: string, origin: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return null;
  }
  if (parsed.origin === origin) return parsed;
  if (parsed.protocol === 'https:' && parsed.hostname === 'huggingface.co') return parsed;
  return null;
}
