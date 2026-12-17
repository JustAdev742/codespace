// Models the user adds from a Hugging Face link. Hugging Face's own API says which GGUF files a
// repository holds, their exact sizes and SHA-256, and the commit to pin; the file's GGUF header
// (its first few megabytes, read with a range request) says how much memory the model needs.
// The download then goes through the same checked path as the catalog's models.

import type { HfFileChoice, HfListing, Tier } from '../api/types';
import { huggingFaceUrl, type WebCatalogModel } from './catalog';
import { parseGguf, type GgufHeader } from './gguf-resplit';
import { ApiFailure } from './http';

export const HF = 'https://huggingface.co';

/** WebAssembly addresses 4 GiB; a model file must fit with room to spare. */
export const MAX_CUSTOM_BYTES = 4 * 1024 ** 3 - 256 * 1024 ** 2;

export interface HfLink {
  repo: string;
  revision: string | null;
  /** A file or a folder inside the repository, when the link names one. */
  path: string | null;
  /** A quantisation tag (`owner/repo:Q4_K_M`), as llama.cpp and Ollama write them. */
  tag: string | null;
}


const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

/** Reads a pasted link or `owner/repo` name. Returns null for anything that is not a Hugging Face model. */
export function parseHfLink(text: string): HfLink | null {
  let s = text.trim();
  if (!s) return null;
  let tag: string | null = null;
  if (!/^https?:\/\//i.test(s) && !/^(huggingface\.co|hf\.co)\//i.test(s)) {
    // owner/repo, owner/repo:TAG, hf.co/owner/repo:TAG
    const m = /^([^/\s:]+)\/([^/\s:]+)(?::([A-Za-z0-9_.-]+))?$/.exec(s);
    if (!m || !NAME.test(m[1]!) || !NAME.test(m[2]!)) return null;
    return { repo: `${m[1]}/${m[2]}`, revision: null, path: null, tag: m[3] ?? null };
  }
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== 'huggingface.co' && host !== 'www.huggingface.co' && host !== 'hf.co') return null;
  const parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  if (parts[0] === 'models') parts.shift();
  if (parts.length < 2) return null;
  const owner = parts[0]!;
  let name = parts[1]!;
  const colon = name.indexOf(':');
  if (colon > 0) {
    tag = name.slice(colon + 1) || null;
    name = name.slice(0, colon);
  }
  if (!NAME.test(owner) || !NAME.test(name)) return null;
  const rest = parts.slice(2);
  let revision: string | null = null;
  let path: string | null = null;
  if (rest.length >= 2 && (rest[0] === 'blob' || rest[0] === 'resolve' || rest[0] === 'tree')) {
    revision = rest[1]!;
    path = rest.slice(2).join('/') || null;
  }
  if (path && (path.includes('..') || path.startsWith('/'))) return null;
  return { repo: `${owner}/${name}`, revision, path, tag };
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface Sibling {
  rfilename: string;
  size?: number;
  lfs?: { sha256?: string; size?: number };
}

async function hfJson(fetcher: Fetch, path: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(`${HF}${path}`, { signal, credentials: 'omit', headers: { accept: 'application/json' } });
  } catch (error) {
    throw new ApiFailure(502, 'unreachable', `Hugging Face could not be reached (${error instanceof Error ? error.message : String(error)}).`);
  }
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    throw ApiFailure.notFound('Hugging Face has no public model at that address. Private and gated repositories need a sign-in, which the web app does not have.');
  }
  if (!response.ok) throw new ApiFailure(502, 'upstream', `Hugging Face answered ${response.status}.`);
  return response.json();
}

/** Why a GGUF file in the listing cannot run here, or null. */
export function fileProblem(name: string, bytes: number): string | null {
  const base = name.split('/').pop()!.toLowerCase();
  if (/mmproj/.test(base)) return 'This is an image adapter for another model, not a model of its own.';
  if (/-\d{5}-of-\d{5}\.gguf$/.test(base)) return 'This model is split into several files; the web app installs single-file models.';
  if (bytes > MAX_CUSTOM_BYTES) return `At ${(bytes / 1024 ** 3).toFixed(1)} GB it is larger than a browser can load (just under 4 GB).`;
  return null;
}

/** The GGUF files a link points at, with their sizes and SHA-256 at a pinned commit. */
export async function listHfFiles(fetcher: Fetch, link: HfLink, signal?: AbortSignal): Promise<HfListing> {
  const rev = encodeURIComponent(link.revision ?? 'main');
  const data = (await hfJson(fetcher, `/api/models/${link.repo}/revision/${rev}?blobs=true`, signal)) as {
    sha?: string;
    gated?: unknown;
    private?: boolean;
    cardData?: { license?: unknown };
    siblings?: Sibling[];
  };
  if (data.private) throw ApiFailure.notFound('That repository is private.');
  if (data.gated && data.gated !== false) throw ApiFailure.invalid('That repository is gated: Hugging Face asks for a sign-in and an agreement before downloading, which the web app cannot do.');
  const revision = typeof data.sha === 'string' && /^[0-9a-f]{40}$/.test(data.sha) ? data.sha : null;
  if (!revision) throw new ApiFailure(502, 'upstream', 'Hugging Face did not say which commit the files belong to.');
  const license = typeof data.cardData?.license === 'string' ? data.cardData.license : Array.isArray(data.cardData?.license) ? String(data.cardData.license[0]) : null;
  const prefix = link.path && !link.path.toLowerCase().endsWith('.gguf') ? `${link.path.replace(/\/+$/, '')}/` : null;
  const tag = link.tag?.toLowerCase() ?? null;
  const files: HfFileChoice[] = [];
  for (const s of data.siblings ?? []) {
    const name = s.rfilename;
    if (!name || !name.toLowerCase().endsWith('.gguf')) continue;
    if (link.path && link.path.toLowerCase().endsWith('.gguf') && name !== link.path) continue;
    if (prefix && !name.startsWith(prefix)) continue;
    if (tag && !name.toLowerCase().includes(tag)) continue;
    const sha256 = s.lfs?.sha256;
    const bytes = s.lfs?.size ?? s.size;
    if (!sha256 || !/^[0-9a-f]{64}$/.test(sha256) || typeof bytes !== 'number' || bytes <= 0) continue;
    files.push({ name, bytes, sha256, problem: fileProblem(name, bytes) });
  }
  files.sort((a, b) => (a.problem === null ? 0 : 1) - (b.problem === null ? 0 : 1) || a.bytes - b.bytes);
  if (files.length === 0) {
    throw ApiFailure.notFound(
      link.path || link.tag ? 'No GGUF model file matches that link.' : 'That repository has no GGUF model files. The web app runs GGUF files: look for a repository whose name ends in “GGUF”.',
    );
  }
  return { repo: link.repo, revision, license, files };
}

export type { HfFileChoice, HfListing };

// ---- reading the file's header ----

export interface GgufFacts {
  architecture: string;
  name: string | null;
  license: string | null;
  params: number;
  context_max: number;
  kv_bytes_per_token: number;
}

function decodeKv(bytes: Uint8Array): { type: number; value: unknown } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8 + Number(dv.getBigUint64(0, true));
  const type = dv.getUint32(pos, true);
  pos += 4;
  const scalar = (t: number): number | boolean | null => {
    const at = pos;
    switch (t) {
      case 0: pos += 1; return dv.getUint8(at);
      case 1: pos += 1; return dv.getInt8(at);
      case 2: pos += 2; return dv.getUint16(at, true);
      case 3: pos += 2; return dv.getInt16(at, true);
      case 4: pos += 4; return dv.getUint32(at, true);
      case 5: pos += 4; return dv.getInt32(at, true);
      case 6: pos += 4; return dv.getFloat32(at, true);
      case 7: pos += 1; return dv.getUint8(at) !== 0;
      case 10: pos += 8; return Number(dv.getBigUint64(at, true));
      case 11: pos += 8; return Number(dv.getBigInt64(at, true));
      case 12: pos += 8; return dv.getFloat64(at, true);
      default: return null;
    }
  };
  if (type === 8) {
    const n = Number(dv.getBigUint64(pos, true));
    return { type, value: new TextDecoder().decode(bytes.subarray(pos + 8, pos + 8 + n)) };
  }
  if (type === 9) {
    const et = dv.getUint32(pos, true);
    const n = Number(dv.getBigUint64(pos + 4, true));
    pos += 12;
    // Only numeric arrays are needed (per-layer head counts); long ones are not decoded.
    if (et === 8 || et === 9 || n > 4096) return { type, value: null };
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) out.push(scalar(et));
    return { type, value: out };
  }
  return { type, value: scalar(type) };
}

/** What the header says about the model: size, context and the memory each token of context takes. */
export function ggufFacts(header: GgufHeader): GgufFacts {
  const kv = new Map<string, unknown>();
  for (const { key, bytes } of header.kvs) {
    if (key.startsWith('tokenizer.')) continue;
    kv.set(key, decodeKv(bytes).value);
  }
  const num = (key: string): number | null => {
    const v = kv.get(key);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const arch = typeof kv.get('general.architecture') === 'string' ? (kv.get('general.architecture') as string) : 'unknown';
  const layers = num(`${arch}.block_count`) ?? 0;
  const heads = num(`${arch}.attention.head_count`) ?? 0;
  const embd = num(`${arch}.embedding_length`) ?? 0;
  const keyLen = num(`${arch}.attention.key_length`) ?? (heads > 0 ? embd / heads : 0);
  const valueLen = num(`${arch}.attention.value_length`) ?? keyLen;
  const rawKv = kv.get(`${arch}.attention.head_count_kv`);
  // Heads that keep a cache, summed over the layers that have one: an array gives each layer
  // (0 for layers without attention); hybrid models with linear-attention layers name how
  // often a full-attention layer comes.
  let kvHeadLayers: number;
  if (Array.isArray(rawKv)) {
    kvHeadLayers = rawKv.reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0);
  } else {
    const perLayer = typeof rawKv === 'number' ? rawKv : heads;
    const interval = num(`${arch}.full_attention_interval`);
    const attnLayers = interval && interval > 1 ? Math.ceil(layers / interval) : layers;
    kvHeadLayers = perLayer * attnLayers;
  }
  // An f16 cache: key and value, two bytes each.
  let kvBytes = Math.round((keyLen + valueLen) * kvHeadLayers * 2);
  if (!(kvBytes > 0)) kvBytes = 131072; // a typical 7-8B model, when the header does not say
  let params = 0;
  for (const t of header.tensors) params += t.dims.reduce((a, b) => a * b, 1);
  const name = typeof kv.get('general.name') === 'string' ? (kv.get('general.name') as string) : null;
  const license = typeof kv.get('general.license') === 'string' ? (kv.get('general.license') as string) : null;
  return { architecture: arch, name, license, params, context_max: num(`${arch}.context_length`) ?? 4096, kv_bytes_per_token: kvBytes };
}

/** Reads the GGUF header of a file on Hugging Face with range requests (a few megabytes). */
export async function readHfHeader(fetcher: Fetch, url: string, signal?: AbortSignal): Promise<GgufHeader> {
  const read = async (start: number, end: number): Promise<Uint8Array> => {
    const response = await fetcher(url, { signal, credentials: 'omit', headers: { Range: `bytes=${start}-${end - 1}` } });
    if (response.status !== 206 && response.status !== 200) throw new Error(`Hugging Face answered ${response.status}`);
    const buffer = new Uint8Array(await response.arrayBuffer());
    // A server that ignores the range sends the whole file: keep only the part asked for.
    return response.status === 200 ? buffer.subarray(start, end) : buffer;
  };
  try {
    return await parseGguf(read, 0, 2 << 20);
  } catch (error) {
    throw ApiFailure.invalid(`That file could not be read as a GGUF model (${error instanceof Error ? error.message : String(error)}).`);
  }
}

// ---- the entry the model manager installs ----

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/\.gguf$/, '')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function customId(repo: string, file: string): string {
  return `hf-${slug(repo.split('/')[0]!)}-${slug(file.split('/').pop()!)}`.slice(0, 96);
}

export function quantOf(file: string): string {
  const m = /(?:^|[-_.])((?:I?Q\d(?:_[A-Z0-9]+)*)|(?:TQ\d_\d)|BF16|F16|F32)(?=[-_.]|\.gguf$|$)/i.exec(file.split('/').pop()!);
  return m ? m[1]!.toUpperCase() : 'unknown';
}

function tierFor(bytes: number): Tier {
  if (bytes < 1.2e9) return 'pebble';
  if (bytes < 3.5e9) return 'cobble';
  if (bytes < 12e9) return 'boulder';
  return 'summit';
}

export function customEntry(listing: HfListing, file: HfFileChoice, facts: GgufFacts): WebCatalogModel {
  const fileName = file.name.split('/').pop()!.replace(/\.gguf$/i, '');
  const [owner] = listing.repo.split('/') as [string];
  const params_b = Math.round((facts.params / 1e9) * 100) / 100;
  const entryFile = { repo: listing.repo, revision: listing.revision, name: file.name, bytes: file.bytes, sha256: file.sha256 };
  return {
    id: customId(listing.repo, file.name),
    tier: tierFor(file.bytes),
    role: 'chat',
    name: fileName,
    base: facts.name ?? listing.repo,
    publisher: owner,
    packager: owner,
    license: facts.license ?? listing.license ?? 'not stated',
    params_b,
    active_params_b: null,
    quant: quantOf(file.name),
    architecture: facts.architecture,
    context_max: facts.context_max,
    default_ctx: Math.min(4096, facts.context_max),
    kv_bytes_per_token: facts.kv_bytes_per_token,
    capabilities: [],
    file: entryFile,
    speed_factor: 1,
    measured_here: false,
    summary: `Added by you from huggingface.co/${listing.repo}. Waystone checked the file against the SHA-256 Hugging Face publishes for it, but has not tested this model.`,
    url: huggingFaceUrl(entryFile),
  };
}
