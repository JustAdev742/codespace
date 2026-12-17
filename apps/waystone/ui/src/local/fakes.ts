// Test doubles for the local API: a download server and an engine that need no network, no
// browser and no model. Used by the *.test.ts files only.

import { readSse } from '../api/sse';
import { LocalApi } from './api';
import type { WebCatalog, WebCatalogModel } from './catalog';
import { MemoryDb } from './db';
import type { DeviceInfo } from './device';
import type { Draft, Engine, GenerateRequest, LoadedModel, LoadOptions } from './engine';
import { MemoryModelFiles } from './files';
import { MemoryMarks } from './runtime';
import { sha256Hex } from './sha256';

export interface ServedFile {
  bytes: Uint8Array;
  /** Bytes per chunk the server sends. */
  chunk?: number;
  /** Fail the connection after this many bytes of a response (once). */
  dropAfter?: number;
  /** Answer range requests with the whole file (200), as some servers do. */
  ignoreRange?: boolean;
  /** Answer with this status and no body. */
  status?: number;
  /** Send this many extra bytes after the file. */
  extra?: number;
  /** After this many bytes, send nothing more until the request is aborted. */
  stallAfter?: number;
}

export interface FakeServer {
  fetch: typeof fetch;
  requests: { url: string; range: string | null }[];
}

/** A download server for model files. */
export function fakeServer(files: Record<string, ServedFile>): FakeServer {
  const requests: FakeServer['requests'] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const range = headers.get('range');
    requests.push({ url, range });
    const file = files[url];
    if (!file) return new Response('not found', { status: 404 });
    if (file.status) return new Response(null, { status: file.status });
    let start = 0;
    let status = 200;
    const responseHeaders: Record<string, string> = { 'content-type': 'application/octet-stream' };
    const match = range ? /^bytes=(\d+)-$/.exec(range) : null;
    if (match && !file.ignoreRange) {
      start = Number(match[1]);
      status = 206;
      responseHeaders['content-range'] = `bytes ${start}-${file.bytes.length - 1}/${file.bytes.length}`;
    }
    let body = file.bytes.subarray(start);
    if (file.extra) {
      const padded = new Uint8Array(body.length + file.extra);
      padded.set(body);
      body = padded;
    }
    const size = file.chunk ?? 1000;
    const dropAfter = file.dropAfter;
    file.dropAfter = undefined;
    const stallAfter = file.stallAfter;
    let sent = 0;
    const signal = init?.signal;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (stallAfter !== undefined && sent >= stallAfter && signal && !signal.aborted) {
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        }
        if (signal?.aborted) {
          controller.error(new DOMException('The operation was aborted.', 'AbortError'));
          return;
        }
        if (dropAfter !== undefined && sent >= dropAfter) {
          controller.error(new TypeError('network connection was lost'));
          return;
        }
        if (sent >= body.length) {
          controller.close();
          return;
        }
        const end = Math.min(body.length, sent + size, dropAfter ?? Number.MAX_SAFE_INTEGER, stallAfter !== undefined && sent < stallAfter ? stallAfter : Number.MAX_SAFE_INTEGER);
        controller.enqueue(body.slice(sent, end));
        sent = end;
      },
    });
    return new Response(stream, { status, headers: responseHeaders });
  }) as typeof fetch;
  return { fetch: fetchFn, requests };
}

export function bytesOf(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

export function catalogModel(id: string, bytes: Uint8Array, patch: Partial<WebCatalogModel> = {}): WebCatalogModel {
  return {
    id,
    tier: 'pebble',
    role: 'chat',
    name: id === 'big' ? 'Pebble' : 'Pebble Lite',
    base: 'Qwen/Qwen3.5-0.8B',
    publisher: 'Alibaba Cloud (Qwen team)',
    packager: 'Unsloth',
    license: 'Apache-2.0',
    params_b: 0.8,
    active_params_b: null,
    quant: 'Q4_K_M',
    architecture: 'test',
    context_max: 262144,
    default_ctx: 4096,
    kv_bytes_per_token: 12288,
    capabilities: ['tools', 'thinking', 'json'],
    file: { repo: 'test/repo', revision: 'abc', name: `${id}.gguf`, bytes: bytes.length, sha256: sha256Hex(bytes) },
    speed_factor: 1,
    measured_here: false,
    summary: 'A test model.',
    url: `https://huggingface.co/test/repo/resolve/abc/${id}.gguf`,
    ...patch,
  };
}

/** What the fake engine says, token by token, and how it ends. */
export interface Script {
  tokens: string[];
  reasoning?: string[];
  finish?: 'stop' | 'length';
  /** Keep generating until stopped (after the tokens). */
  hang?: boolean;
  /** Calls to the tools offered, made after the tokens. */
  toolCalls?: { name: string; arguments: string }[];
}

export class FakeEngine implements Engine {
  readonly requests: GenerateRequest[] = [];
  readonly loads: { modelId: string; options: LoadOptions; size: number }[] = [];
  scripts: Script[] = [];
  private current: LoadedModel | null = null;

  loaded(): LoadedModel | null {
    return this.current;
  }

  async load(modelId: string, file: Blob, options: LoadOptions): Promise<LoadedModel> {
    this.loads.push({ modelId, options, size: file.size });
    this.current = { modelId, ctx: options.ctx, loadMs: 120, threads: 2, multithread: true, build: 'fake', gpu: false };
    return this.current;
  }

  async unload(): Promise<void> {
    this.current = null;
  }

  async generate(request: GenerateRequest): Promise<Draft> {
    this.requests.push(request);
    const script = this.scripts.shift() ?? { tokens: ['Hello', ' there', '.'] };
    let content = '';
    let reasoning = '';
    for (const r of script.reasoning ?? []) {
      reasoning += r;
      request.onReasoning(r);
    }
    for (const token of script.tokens) {
      if (request.signal.aborted) break;
      await Promise.resolve();
      content += token;
      request.onText(token);
    }
    if (script.hang && !request.signal.aborted) {
      await new Promise<void>((resolve) => request.signal.addEventListener('abort', () => resolve(), { once: true }));
    }
    const cancelled = request.signal.aborted;
    const completion = script.tokens.length + (script.reasoning?.length ?? 0);
    return {
      content,
      reasoning,
      tool_calls: cancelled ? [] : (script.toolCalls ?? []).map((c, i) => ({ id: `call_${this.requests.length}_${i}`, ...c })),
      finish: cancelled ? 'cancelled' : (script.finish ?? 'stop'),
      prompt_tokens: 50,
      cached_tokens: 10,
      completion_tokens: completion,
      ms: 100,
      gen_tps: 12.5,
      prompt_tps: 200,
    };
  }
}

export const PHONE: DeviceInfo = {
  os: 'iOS',
  osVersion: '18.2',
  deviceClass: 'phone',
  cores: 6,
  deviceMemoryGb: null,
  isolated: false,
  compat: true,
  webgpu: false,
  browser: 'Safari',
};

export interface Harness {
  api: LocalApi;
  engine: FakeEngine;
  server: FakeServer;
  files: MemoryModelFiles;
  marks: MemoryMarks;
  db: MemoryDb;
  call<T = unknown>(path: string, method?: string, body?: unknown): Promise<{ status: number; body: T; response: Response }>;
  stream<T>(path: string, body?: unknown): Promise<T[]>;
  installAndWait(id: string): Promise<void>;
}

export interface HarnessOptions {
  models?: WebCatalogModel[];
  served?: Record<string, ServedFile>;
  device?: DeviceInfo;
  today?: Date;
  /** Pass the db, files and marks of an earlier harness to model a reload of the page. */
  db?: MemoryDb;
  files?: MemoryModelFiles;
  marks?: MemoryMarks;
  checkpointEvery?: number;
  /** The clock for timestamps (default: the real one). */
  now?: () => number;
  /** What the browser says the site may store (default: it says nothing). */
  storage?: () => Promise<{ quota: number | null; usage: number | null; persisted: boolean | null }>;
  onCrash?: (model: { id: string; name: string }) => void;
}

export function harness(options: HarnessOptions = {}): Harness {
  const engine = new FakeEngine();
  const server = fakeServer(options.served ?? {});
  const files = options.files ?? new MemoryModelFiles(server.fetch, { checkpointEvery: options.checkpointEvery });
  const db = options.db ?? new MemoryDb();
  const marks = options.marks ?? new MemoryMarks();
  const catalog: WebCatalog = { version: 1, updated: 'test', models: options.models ?? [] };
  const api = new LocalApi({
    db,
    files,
    engine: async () => engine,
    catalog: async () => catalog,
    device: () => options.device ?? PHONE,
    origin: 'https://app.example',
    version: '0.1.0-test',
    runtimeLabel: () => 'fake engine',
    storage: options.storage,
    onCrash: options.onCrash,
    marks,
    now: options.now,
    today: () => options.today ?? new Date(2026, 11, 16, 12, 0, 0),
  });
  const call: Harness['call'] = async (path, method = 'GET', body) => {
    const response = await api.handle(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.clone().text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      // not JSON
    }
    return { status: response.status, body: parsed as never, response };
  };
  const stream: Harness['stream'] = async <T,>(path: string, body?: unknown) => {
    const response = await api.handle(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
    if (!response.ok || !response.body) throw new Error(`stream failed: ${response.status} ${await response.text()}`);
    const events: T[] = [];
    await readSse<T>(response.body, { onEvent: (event) => events.push(event) });
    return events;
  };
  const installAndWait = async (id: string) => {
    const result = await call(`/api/models/${id}/install`, 'POST');
    if (result.status !== 202) throw new Error(`install answered ${result.status}: ${JSON.stringify(result.body)}`);
    await api.models.settled(id);
  };
  return { api, engine, server, files, marks, db, call, stream, installAndWait };
}
