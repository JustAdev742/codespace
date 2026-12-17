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
  /** The model file. For a model in parts: the first part, with `bytes` the size of all the parts together. */
  file: CatalogFile;
  /** A model published in parts (`…-00001-of-00002.gguf`, …): every part, in order, each with its own size and SHA-256. */
  parts?: CatalogFile[];
  /**
   * `pager`: the browser engine with the expert pager and the layer streamer (engine/), which leaves the experts and the
   * layers' weights in storage and reads each as it is used, so a model far larger than a phone's memory can run.
   */
  engine?: 'pager';
  /** Memory the loaded model takes with `default_ctx`, in MiB, measured: for a model whose weights stay in storage, where
   *  the file size says nothing about memory. */
  memory_mb?: number;
  /** Shown as experimental, and never chosen for a message unless the user picks it. */
  experimental?: boolean;
  /** The longest answer it writes, in tokens: a slow model's answers are kept short. */
  max_answer_tokens?: number;
  speed_factor: number;
  measured_here: boolean;
  summary: string;
}

/** A catalog model as the web app sees it: where to fetch it from is decided at build time. */
export interface WebCatalogModel extends CatalogModel {
  /** Download URL. Always https://huggingface.co/… in a release build. */
  url: string;
  /** A model in parts: the download URL of each part, in the order of `parts` (`url` is the first). */
  part_urls?: string[];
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

/**
 * Models the web app offers that the desktop catalog does not list. Qwen4-35B-A3B in unsloth's 2-bit files: 22 GB, far
 * more than a phone's memory, run by the expert-pager engine, which keeps the weights in the browser's storage and reads
 * each layer and expert as it is used. Measured in Chromium with Safari's engine build on one thread (docs/BIG-MODELS.md):
 * the page peaked at 1,404 MiB with a 2,048-token context; loading took 23 s, the first token about 2 minutes, then about
 * 8 seconds per token on this project's test machine. Not yet run on an iPhone.
 */
const QWEN4_REPO = 'unsloth/Qwen4-35B-A3B-GGUF';
const QWEN4_REVISION = '3260a77d6f04ad2a5b227b1915b6a1d148140fad';
const QWEN4_PARTS: CatalogFile[] = [
  { repo: QWEN4_REPO, revision: QWEN4_REVISION, name: 'UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf', bytes: 11876524128, sha256: 'a3279790ac5ed52479275f9d7877f473f98261620541184d51a46d4414e2cc3b' },
  { repo: QWEN4_REPO, revision: QWEN4_REVISION, name: 'UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf', bytes: 11520258240, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' },
];

export const EXPERIMENTAL_MODELS: CatalogModel[] = [
  {
    id: 'qwen4-35b-a3b-iq2xxs',
    tier: 'summit',
    role: 'chat',
    name: 'Qwen4 35B-A3B (experimental)',
    base: 'Qwen4-35B-A3B',
    publisher: 'Qwen',
    packager: 'unsloth',
    license: 'apache-2.0',
    params_b: 35,
    active_params_b: 3,
    quant: 'UD-IQ2_XXS',
    architecture: 'qwen4exp',
    context_max: 4096,
    default_ctx: 2048,
    kv_bytes_per_token: 22528,
    capabilities: ['chat'],
    file: { ...QWEN4_PARTS[0]!, bytes: QWEN4_PARTS.reduce((sum, part) => sum + part.bytes, 0) },
    parts: QWEN4_PARTS,
    engine: 'pager',
    memory_mb: 1404,
    experimental: true,
    max_answer_tokens: 384,
    speed_factor: 0,
    measured_here: false,
    summary:
      'A model far larger than this device\'s memory: its 22 GB stay in the browser\'s storage and each layer is read as it is used, by an engine built for Waystone. Very slow: on a test computer the first word took about 2 minutes and each word after it about 8 seconds. Not yet tried on an iPhone, where Safari may refuse to store 22 GB. Answers are kept short and it does not think first.',
  },
];

/** Every file a model downloads, in order: its parts, or its one file. */
export function filesOf(model: Pick<CatalogModel, 'file' | 'parts'>): CatalogFile[] {
  return model.parts && model.parts.length > 0 ? model.parts : [model.file];
}

/** Each file of a model with the address it downloads from. */
export function downloadsOf(model: WebCatalogModel): { file: CatalogFile; url: string }[] {
  const files = filesOf(model);
  return files.map((file, i) => ({ file, url: files.length > 1 ? (model.part_urls?.[i] ?? huggingFaceUrl(file)) : model.url }));
}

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
  for (const model of EXPERIMENTAL_MODELS) {
    const parts = filesOf(model);
    if (parts.some((part) => !/^[0-9a-f]{64}$/.test(part.sha256) || !(part.bytes > 0))) throw new Error(`${model.id} has a part without a valid size or SHA-256.`);
    if (model.parts && model.file.bytes !== parts.reduce((sum, part) => sum + part.bytes, 0)) throw new Error(`${model.id}: file.bytes must be the size of all its parts.`);
    models.push({ ...model, url: huggingFaceUrl(parts[0]!), ...(model.parts ? { part_urls: parts.map(huggingFaceUrl) } : {}) });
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
      /^[0-9a-f]{64}$/i.test(m.file.sha256) &&
      (m.parts === undefined ||
        (Array.isArray(m.parts) &&
          m.parts.length > 0 &&
          m.parts.every((p) => !!p && typeof p.bytes === 'number' && p.bytes > 0 && typeof p.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(p.sha256) && typeof p.name === 'string') &&
          Array.isArray(m.part_urls) &&
          m.part_urls.length === m.parts.length &&
          m.part_urls.every((u) => typeof u === 'string'))),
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
