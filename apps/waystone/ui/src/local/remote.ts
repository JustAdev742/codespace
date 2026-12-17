// Services the user adds themselves: any server that speaks the OpenAI-compatible chat API
// (POST {base}/chat/completions), such as llama-server or Ollama on their own computer, or a
// hosted provider they chose. Nothing is ever sent to one unless the user picks it for a
// conversation; the keys stay in this browser's storage and go only to the service they belong to.

import type { CustomApi } from '../api/types';
import type { Draft, Finish } from './engine';
import { ApiFailure } from './http';
import type { LocalStore } from './store';

export const API_ID_PREFIX = 'api-';
const KEY = 'custom_apis';

export interface StoredApi {
  id: string;
  name: string;
  base_url: string;
  model: string;
  api_key: string;
  created_at: number;
}

export function isApiId(id: string | null | undefined): id is string {
  return typeof id === 'string' && id.startsWith(API_ID_PREFIX);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

/**
 * The service's base address, checked: https, or http only to this device itself (a page served
 * over https may not call plain http elsewhere). A pasted `/chat/completions` is trimmed, and a
 * bare host gets the usual `/v1`.
 */
export function normalizeBaseUrl(text: string): string {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw ApiFailure.invalid('The address must be a full URL, such as https://api.example.com/v1.');
  }
  if (url.username || url.password) throw ApiFailure.invalid('Put the key in the key field, not in the address.');
  const loopback = LOOPBACK.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw ApiFailure.invalid('The address must start with https:// (plain http is allowed only for localhost, this device itself).');
  }
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/chat\/completions$/, '');
  if (path === '') path = '/v1';
  return `${url.origin}${path}`;
}

export function hostOf(baseUrl: string): string {
  return new URL(baseUrl).host;
}

export function apiView(api: StoredApi): CustomApi {
  return { id: api.id, name: api.name, base_url: api.base_url, host: hostOf(api.base_url), model: api.model, has_key: api.api_key !== '', created_at: api.created_at };
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export class RemoteApis {
  constructor(
    private readonly store: LocalStore,
    private readonly now: () => number,
  ) {}

  private async all(): Promise<StoredApi[]> {
    return (await this.store.metaValue<StoredApi[]>(KEY)) ?? [];
  }

  async list(): Promise<CustomApi[]> {
    return (await this.all()).map(apiView);
  }

  async get(id: string): Promise<StoredApi | null> {
    return (await this.all()).find((a) => a.id === id) ?? null;
  }

  async add(body: unknown): Promise<CustomApi> {
    const b = (body ?? {}) as Record<string, unknown>;
    const base_url = normalizeBaseUrl(text(b.base_url, 2048));
    const model = text(b.model, 200);
    if (!model) throw ApiFailure.invalid('Name the model the service should use, such as gpt-4o-mini or llama3.2.');
    const api_key = text(b.api_key, 8192);
    if (/\s/.test(api_key)) throw ApiFailure.invalid('The key has a space or line break in it.');
    const name = text(b.name, 60) || model;
    const api: StoredApi = { id: `${API_ID_PREFIX}${crypto.randomUUID().slice(0, 13)}`, name, base_url, model, api_key, created_at: this.now() };
    await this.store.setMetaValue(KEY, [...(await this.all()), api]);
    return apiView(api);
  }

  async remove(id: string): Promise<void> {
    const all = await this.all();
    if (!all.some((a) => a.id === id)) throw ApiFailure.notFound('That service is not in the list.');
    await this.store.setMetaValue(KEY, all.filter((a) => a.id !== id));
  }

  async clear(): Promise<void> {
    await this.store.setMetaValue(KEY, []);
  }
}

// ---- one answer from a service ----

export interface RemoteResult extends Draft {
  status: number | null;
  bytes_received: number;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface Delta {
  content?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
}

interface Chunk {
  choices?: { delta?: Delta; message?: Delta; finish_reason?: unknown }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
  error?: { message?: unknown } | string;
}

function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const message = typeof parsed.error === 'string' ? parsed.error : typeof parsed.error?.message === 'string' ? parsed.error.message : typeof parsed.message === 'string' ? parsed.message : '';
    if (message) return message.slice(0, 300);
  } catch {
    // Not JSON.
  }
  return body.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Streams one reply from an OpenAI-compatible service. */
export async function streamChat(
  api: StoredApi,
  messages: { role: string; content: string }[],
  o: { signal: AbortSignal; onText: (text: string) => void; onReasoning: (text: string) => void; now: () => number; fetch?: Fetch },
): Promise<RemoteResult> {
  const fetcher: Fetch = o.fetch ?? ((input, init) => fetch(input, init));
  const host = hostOf(api.base_url);
  const started = o.now();
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream, application/json' };
  if (host === 'api.anthropic.com') {
    // Anthropic answers a web page only when the request says it means to (its CORS rule), and
    // then reads the key from x-api-key: it refuses the Authorization header from a browser.
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    if (api.api_key) headers['x-api-key'] = api.api_key;
  } else if (api.api_key) {
    headers.authorization = `Bearer ${api.api_key}`;
  }
  const result: RemoteResult = { content: '', reasoning: '', tool_calls: [], finish: 'stop', prompt_tokens: 0, cached_tokens: 0, completion_tokens: 0, ms: 0, gen_tps: 0, prompt_tps: 0, status: null, bytes_received: 0 };
  let firstToken = 0;
  let response: Response;
  try {
    response = await fetcher(`${api.base_url}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: api.model, messages, stream: true }),
      signal: o.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch (error) {
    if (o.signal.aborted) return { ...result, finish: 'cancelled', ms: o.now() - started };
    throw new ApiFailure(
      502,
      'unreachable',
      `${host} could not be reached from this browser (${error instanceof Error ? error.message : String(error)}). The address may be wrong, or the service may not accept requests from web pages (it has to allow CORS).`,
    );
  }
  result.status = response.status;
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const why = response.status === 401 || response.status === 403 ? 'the key was refused' : response.status === 404 ? 'the address or the model name is not one it knows' : `it answered ${response.status}`;
    throw new ApiFailure(502, 'upstream', `${host}: ${why}.${body ? ` It said: ${errorText(body)}` : ''}`);
  }

  const take = (chunk: Chunk) => {
    if (chunk.error) throw new ApiFailure(502, 'upstream', `${host}: ${typeof chunk.error === 'string' ? chunk.error : String(chunk.error.message ?? 'an error')}`);
    const choice = chunk.choices?.[0];
    const delta = choice?.delta ?? choice?.message;
    if (delta) {
      const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
      if (reasoning) {
        result.reasoning += reasoning;
        o.onReasoning(reasoning);
      }
      if (typeof delta.content === 'string' && delta.content) {
        if (!firstToken) firstToken = o.now();
        result.content += delta.content;
        o.onText(delta.content);
      }
    }
    if (choice?.finish_reason === 'length') result.finish = 'length';
    const usage = chunk.usage;
    if (usage) {
      if (typeof usage.prompt_tokens === 'number') result.prompt_tokens = usage.prompt_tokens;
      if (typeof usage.completion_tokens === 'number') result.completion_tokens = usage.completion_tokens;
    }
  };

  const type = response.headers.get('content-type') ?? '';
  try {
    if (!type.includes('text/event-stream') || !response.body) {
      // A service that ignores `stream` sends the whole reply at once.
      const body = await response.text();
      result.bytes_received = body.length;
      take(JSON.parse(body) as Chunk);
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffered = '';
      let done = false;
      while (!done) {
        const { value, done: end } = await reader.read();
        if (end) break;
        result.bytes_received += value.byteLength;
        buffered += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffered.indexOf('\n')) >= 0) {
          const line = buffered.slice(0, newline).replace(/\r$/, '');
          buffered = buffered.slice(newline + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            done = true;
            break;
          }
          if (data) take(JSON.parse(data) as Chunk);
        }
      }
      if (done) await reader.cancel().catch(() => undefined);
    }
  } catch (error) {
    if (o.signal.aborted) return { ...result, finish: 'cancelled' as Finish, ms: o.now() - started };
    if (error instanceof ApiFailure) throw error;
    throw new ApiFailure(502, 'upstream', `${host} sent a reply Waystone could not read (${error instanceof Error ? error.message : String(error)}).`);
  }
  result.ms = o.now() - started;
  if (result.completion_tokens > 0 && firstToken) {
    const genMs = Math.max(1, o.now() - firstToken);
    result.gen_tps = Math.round((result.completion_tokens * 10000) / genMs) / 10;
  }
  return result;
}
