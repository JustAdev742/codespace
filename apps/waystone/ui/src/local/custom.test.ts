import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, CustomApi, HfListing, ModelView, Privacy, TurnEvent } from '../api/types';
import { customId, fileProblem, ggufFacts, parseHfLink, quantOf } from './custom';
import { harness } from './fakes';
import { parseGguf } from './gguf-resplit';
import { normalizeBaseUrl, streamChat, type StoredApi } from './remote';
import { sha256Hex } from './sha256';

// ---- a small GGUF file, written by hand ----

function gguf(): Uint8Array {
  const parts: number[] = [];
  const u32 = (n: number) => parts.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255);
  const u64 = (n: number) => {
    u32(n);
    u32(0);
  };
  const str = (s: string) => {
    const b = new TextEncoder().encode(s);
    u64(b.length);
    parts.push(...b);
  };
  const kvStr = (k: string, v: string) => {
    str(k);
    u32(8);
    str(v);
  };
  const kvU32 = (k: string, v: number) => {
    str(k);
    u32(4);
    u32(v);
  };
  u32(0x46554747);
  u32(3);
  u64(2); // tensors
  u64(7); // key-value pairs
  kvStr('general.architecture', 'llama');
  kvStr('general.name', 'Tiny Llama');
  kvU32('llama.block_count', 2);
  kvU32('llama.attention.head_count', 4);
  kvU32('llama.attention.head_count_kv', 2);
  kvU32('llama.embedding_length', 64);
  kvU32('llama.context_length', 2048);
  str('token_embd.weight');
  u32(2);
  u64(64);
  u64(100);
  u32(0);
  u64(0);
  str('blk.0.attn_q.weight');
  u32(2);
  u64(64);
  u64(64);
  u32(0);
  u64(25600);
  while (parts.length % 32) parts.push(0);
  for (let i = 0; i < 4096; i++) parts.push(i & 255);
  return new Uint8Array(parts);
}

const FILE = gguf();
const SHA = sha256Hex(FILE);
const COMMIT = 'c'.repeat(40);
const REPO = 'acme/Tiny-GGUF';
const URL_OF_FILE = `https://huggingface.co/${REPO}/resolve/${COMMIT}/Tiny-Q4_K_M.gguf`;

function hubFetch(calls: string[]) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith(`https://huggingface.co/api/models/${REPO}/revision/`)) {
      return Response.json({
        sha: COMMIT,
        cardData: { license: 'mit' },
        siblings: [
          { rfilename: 'README.md', size: 10 },
          { rfilename: 'Tiny-Q4_K_M.gguf', size: FILE.length, lfs: { sha256: SHA, size: FILE.length } },
          { rfilename: 'mmproj-Tiny-F16.gguf', size: 900, lfs: { sha256: 'e'.repeat(64), size: 900 } },
          { rfilename: 'Big-Q8_0-00001-of-00002.gguf', size: 5e9, lfs: { sha256: 'f'.repeat(64), size: 5e9 } },
        ],
      });
    }
    if (url === URL_OF_FILE) {
      const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range') ?? '');
      const [start, end] = range ? [Number(range[1]), Number(range[2]) + 1] : [0, FILE.length];
      return new Response(FILE.slice(start, Math.min(end, FILE.length)), { status: range ? 206 : 200 });
    }
    return new Response('not found', { status: 404 });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Hugging Face links', () => {
  it('reads repository pages, file pages, names and quantisation tags, and nothing else', () => {
    expect(parseHfLink('https://huggingface.co/unsloth/Qwen3.5-2B-GGUF')).toEqual({ repo: 'unsloth/Qwen3.5-2B-GGUF', revision: null, path: null, tag: null });
    expect(parseHfLink('https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/blob/main/Qwen3.5-2B-Q4_K_M.gguf?download=true')).toEqual({ repo: 'unsloth/Qwen3.5-2B-GGUF', revision: 'main', path: 'Qwen3.5-2B-Q4_K_M.gguf', tag: null });
    expect(parseHfLink('hf.co/bartowski/Some-Model-GGUF:Q4_K_M')).toEqual({ repo: 'bartowski/Some-Model-GGUF', revision: null, path: null, tag: 'Q4_K_M' });
    expect(parseHfLink('unsloth/Qwen3.5-2B-GGUF:IQ4_XS')).toMatchObject({ repo: 'unsloth/Qwen3.5-2B-GGUF', tag: 'IQ4_XS' });
    expect(parseHfLink('https://huggingface.co/acme/x/tree/main/sub')).toMatchObject({ path: 'sub' });
    expect(parseHfLink('https://evil.example/acme/x')).toBeNull();
    expect(parseHfLink('https://huggingface.co/acme')).toBeNull();
    // The URL parser resolves dot segments, so a path never climbs out of the repository.
    expect(parseHfLink('https://huggingface.co/acme/x/blob/main/../../etc')).toEqual({ repo: 'acme/x', revision: null, path: null, tag: null });
    expect(parseHfLink('not a link')).toBeNull();
  });

  it('names quantisations and refuses files the browser cannot run', () => {
    expect(quantOf('Qwen3.5-2B-Q4_K_M.gguf')).toBe('Q4_K_M');
    expect(quantOf('model-IQ2_XXS.gguf')).toBe('IQ2_XXS');
    expect(quantOf('x.BF16.gguf')).toBe('BF16');
    expect(fileProblem('mmproj-F16.gguf', 100)).toMatch(/image adapter/);
    expect(fileProblem('m-Q8_0-00001-of-00003.gguf', 100)).toMatch(/split/);
    expect(fileProblem('m.gguf', 5 * 1024 ** 3)).toMatch(/larger than a browser can load/);
    expect(fileProblem('m.gguf', 500e6)).toBeNull();
    expect(customId('acme/Tiny-GGUF', 'sub/Tiny-Q4_K_M.gguf')).toBe('hf-acme-tiny-q4-k-m');
  });

  it('reads size, context and the memory per token of context from the GGUF header', async () => {
    const header = await parseGguf(async (start, end) => FILE.slice(start, end));
    expect(ggufFacts(header)).toEqual({ architecture: 'llama', name: 'Tiny Llama', license: null, params: 64 * 100 + 64 * 64, context_max: 2048, kv_bytes_per_token: (16 + 16) * 2 * 2 * 2 });
  });
});

describe('local API: models from a Hugging Face link', () => {
  it('lists the GGUF files with their checksums, then downloads, verifies and installs the chosen one', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', hubFetch(calls));
    const h = harness({ served: { [URL_OF_FILE]: { bytes: FILE } } });
    const found = await h.call<HfListing>('/api/models/custom/find', 'POST', { link: 'https://huggingface.co/acme/Tiny-GGUF' });
    expect(found.status).toBe(200);
    expect(found.body.revision).toBe(COMMIT);
    expect(found.body.license).toBe('mit');
    expect(found.body.files.map((f) => [f.name, f.problem === null])).toEqual([
      ['Tiny-Q4_K_M.gguf', true],
      ['mmproj-Tiny-F16.gguf', false],
      ['Big-Q8_0-00001-of-00002.gguf', false],
    ]);

    // The page cannot choose a checksum: the server reads it from Hugging Face again.
    const added = await h.call<{ id: string }>('/api/models/custom', 'POST', { repo: REPO, revision: COMMIT, file: 'Tiny-Q4_K_M.gguf' });
    expect(added.status).toBe(202);
    expect(added.body.id).toBe('hf-acme-tiny-q4-k-m');
    const progress = await h.api.models.settled(added.body.id);
    expect(progress?.state).toBe('done');
    const models = (await h.call<ModelView[]>('/api/models')).body;
    const model = models.find((m) => m.id === added.body.id)!;
    expect(model).toMatchObject({ installed: true, verified: true, in_catalog: false, name: 'Tiny-Q4_K_M', base: 'Tiny Llama', quant: 'Q4_K_M', license: 'mit', context_max: 2048, kv_bytes_per_token: 256 });
    expect(model.file).toEqual({ repo: REPO, revision: COMMIT, name: 'Tiny-Q4_K_M.gguf', bytes: FILE.length, sha256: SHA });
    expect(calls.some((u) => u === URL_OF_FILE)).toBe(true);

    // Removing it takes it off the list altogether.
    expect((await h.call(`/api/models/${added.body.id}`, 'DELETE')).status).toBe(200);
    expect((await h.call<ModelView[]>('/api/models')).body.some((m) => m.id === added.body.id)).toBe(false);
  });

  it('refuses links outside Hugging Face, files with a problem, and any lookup while offline', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', hubFetch(calls));
    const h = harness();
    expect((await h.call('/api/models/custom/find', 'POST', { link: 'https://example.com/acme/x' })).status).toBe(400);
    expect((await h.call('/api/models/custom', 'POST', { repo: REPO, revision: COMMIT, file: 'mmproj-Tiny-F16.gguf' })).status).toBe(400);
    expect((await h.call('/api/models/custom', 'POST', { repo: REPO, revision: 'main', file: 'Tiny-Q4_K_M.gguf' })).status).toBe(400);
    const before = calls.length;
    await h.call('/api/settings', 'PATCH', { offline: true });
    const offline = await h.call<{ error: { code: string } }>('/api/models/custom/find', 'POST', { link: REPO });
    expect(offline.status).toBe(409);
    expect(offline.body.error.code).toBe('offline');
    expect(calls.length).toBe(before);
  });
});

// ---- services the user adds ----

function sse(chunks: unknown[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

describe('services the user adds', () => {
  it('accepts https addresses and this device only, and fills in /v1', () => {
    expect(normalizeBaseUrl('https://api.example.com')).toBe('https://api.example.com/v1');
    expect(normalizeBaseUrl('https://api.example.com/v1/chat/completions')).toBe('https://api.example.com/v1');
    expect(normalizeBaseUrl('https://openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api/v1');
    expect(normalizeBaseUrl('http://localhost:8080/v1')).toBe('http://localhost:8080/v1');
    expect(() => normalizeBaseUrl('http://192.168.1.20:8080/v1')).toThrow(/https/);
    expect(() => normalizeBaseUrl('https://user:pass@api.example.com')).toThrow(/key field/);
    expect(() => normalizeBaseUrl('nonsense')).toThrow(/full URL/);
  });

  it('streams text and reasoning, reads usage, and stops when asked', async () => {
    const api: StoredApi = { id: 'api-1', name: 'S', base_url: 'https://api.example.com/v1', model: 'm', api_key: 'k', created_at: 0 };
    const fetcher = vi.fn(async () =>
      sse([{ choices: [{ delta: { reasoning_content: 'hmm' } }] }, { choices: [{ delta: { content: 'Hel' } }] }, { choices: [{ delta: { content: 'lo' }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2 } }]),
    );
    const text: string[] = [];
    const result = await streamChat(api, [{ role: 'user', content: 'hi' }], { signal: new AbortController().signal, onText: (t) => text.push(t), onReasoning: () => undefined, now: () => 0, fetch: fetcher });
    expect(text).toEqual(['Hel', 'lo']);
    expect(result).toMatchObject({ content: 'Hello', reasoning: 'hmm', finish: 'stop', prompt_tokens: 9, completion_tokens: 2, status: 200 });

    const refused = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), { status: 401 }));
    await expect(streamChat(api, [], { signal: new AbortController().signal, onText: () => undefined, onReasoning: () => undefined, now: () => 0, fetch: refused })).rejects.toThrow(/key was refused.*Incorrect API key/);

    // Anthropic reads a browser's key from x-api-key only, and wants its CORS header.
    const anthropic = vi.fn(async (_url: string, _init?: RequestInit) => sse([{ choices: [{ delta: { content: 'pong' } }] }]));
    await streamChat({ ...api, base_url: 'https://api.anthropic.com/v1' }, [], { signal: new AbortController().signal, onText: () => undefined, onReasoning: () => undefined, now: () => 0, fetch: anthropic });
    const sent = new Headers(anthropic.mock.calls[0]![1]!.headers);
    expect([sent.get('x-api-key'), sent.get('authorization'), sent.get('anthropic-dangerous-direct-browser-access')]).toEqual(['k', null, 'true']);

    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    expect((await streamChat(api, [], { signal: controller.signal, onText: () => undefined, onReasoning: () => undefined, now: () => 0, fetch: aborted })).finish).toBe('cancelled');
  });

  it('answers only in a conversation set to the service, sends no memory, keeps the key from the page, and logs each request', async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(input), init: init ?? {} });
        return sse([{ choices: [{ delta: { content: 'Hi from ' } }] }, { choices: [{ delta: { content: 'the service.' } }] }]);
      }),
    );
    const h = harness();
    await h.call('/api/memory', 'POST', { text: 'My secret is 42.' });
    const added = await h.call<CustomApi>('/api/apis', 'POST', { base_url: 'https://llm.example/v1', model: 'model-x', api_key: 'sk-test-123', name: 'My service' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ name: 'My service', host: 'llm.example', has_key: true });
    expect(JSON.stringify((await h.call<CustomApi[]>('/api/apis')).body)).not.toContain('sk-test-123');

    // A conversation not set to the service: no model on the device, and nothing is sent.
    const local = (await h.call<Conversation>('/api/conversations', 'POST', {})).body;
    const refused = await h.stream<TurnEvent>(`/api/conversations/${local.id}/turn`, { text: 'Hello' });
    expect(refused.at(-1)?.type).toBe('error');
    expect(requests).toHaveLength(0);

    const conversation = (await h.call<Conversation>('/api/conversations', 'POST', {})).body;
    expect((await h.call(`/api/conversations/${conversation.id}`, 'PATCH', { pinned_model: added.body.id })).status).toBe(200);
    const events = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Say hello.' });
    expect(events.map((e) => e.type)).toEqual(['user', 'plan', 'stage', 'text', 'text', 'check', 'done']);
    const done = events.at(-1) as Extract<TurnEvent, { type: 'done' }>;
    expect(done.message?.content).toBe('Hi from the service.');
    expect(done.message?.route).toMatchObject({ local: false, answered_by: { model_id: added.body.id, name: 'My service', base_model: 'model-x', publisher: 'llm.example' } });
    expect(done.message?.route?.notes[0]).toContain('sent to llm.example');

    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe('https://llm.example/v1/chat/completions');
    expect(new Headers(requests[0]!.init.headers).get('authorization')).toBe('Bearer sk-test-123');
    const body = JSON.parse(String(requests[0]!.init.body)) as { model: string; stream: boolean; messages: { role: string; content: string }[] };
    expect(body).toMatchObject({ model: 'model-x', stream: true });
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'Say hello.' });
    expect(JSON.stringify(body)).not.toContain('My secret is 42');
    // The instructions say where the conversation goes, never that it stays on the device.
    expect(body.messages[0]!.content).toContain('model-x, at llm.example, a service the user chose for this conversation. This conversation is sent to that service.');
    expect(body.messages[0]!.content).not.toContain('leaves the device');

    const privacy = (await h.call<Privacy>('/api/privacy')).body;
    expect(privacy.egress.some((e) => e.host === 'llm.example' && e.allowed)).toBe(true);
    expect(privacy.statement[0]).toContain('My service (llm.example)');
    expect(JSON.stringify(privacy)).not.toContain('sk-test-123');

    // Offline mode sends nothing; removing the service returns the conversation to the device.
    await h.call('/api/settings', 'PATCH', { offline: true });
    const offline = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Again.' });
    expect(offline.at(-1)).toMatchObject({ type: 'error', code: 'offline' });
    expect(requests).toHaveLength(1);
    await h.call('/api/settings', 'PATCH', { offline: false });
    expect((await h.call(`/api/apis/${added.body.id}`, 'DELETE')).status).toBe(200);
    const after = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'And now?' });
    expect(after.at(-1)).toMatchObject({ type: 'error', code: 'no_model' });
    expect(requests).toHaveLength(1);
  });
});
