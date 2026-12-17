import { describe, expect, it } from 'vitest';
import type { AppEvent, Conversation, ConversationDetail, LoadedInfo, MemoryItem, ModelView, Privacy, Project, SearchHit, Settings, Status, TurnEvent } from '../api/types';
import { bytesOf, catalogModel, harness, type Harness } from './fakes';
import { sha256Hex } from './sha256';
import { DEFAULT_SETTINGS } from './store';

type Done = Extract<TurnEvent, { type: 'done' }>;
type Failed = Extract<TurnEvent, { type: 'error' }>;
type ApiErrorBody = { error: { code: string; message: string } };

const SMALL = bytesOf(3000, 11);
const SMALL_MODEL = catalogModel('small', SMALL);

async function until(condition: () => boolean | Promise<boolean>, what = 'condition', timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** A harness with the small model in the catalog and on the fake download server. */
function withModel(options: Parameters<typeof harness>[0] = {}): Harness {
  return harness({ models: [SMALL_MODEL], served: { [SMALL_MODEL.url]: { bytes: SMALL } }, ...options });
}

async function newConversation(h: Harness, body: Record<string, unknown> = {}): Promise<Conversation> {
  const { status, body: conversation } = await h.call<Conversation>('/api/conversations', 'POST', body);
  expect(status).toBe(201);
  return conversation;
}

function types(events: TurnEvent[]): string[] {
  return events.map((e) => e.type);
}

describe('local API: routing', () => {
  it('answers an unknown route with a bare 404 and a known route with the wrong method with 405, as "not in this build"', async () => {
    const h = harness();
    const unknown = await h.call('/api/nothing-here');
    expect(unknown.status).toBe(404);
    expect(unknown.body).toBe('Not found');
    expect((await h.call('/api/status', 'DELETE')).status).toBe(405);
  });

  it('lists nothing and refuses what needs the desktop app', async () => {
    const h = harness();
    expect((await h.call('/api/workspaces')).body).toEqual([]);
    expect((await h.call('/api/documents')).body).toEqual([]);
    expect((await h.call('/api/approvals')).body).toEqual([]);
    expect((await h.call('/api/calibration')).body).toEqual([]);
    for (const [path, method] of [
      ['/api/workspaces', 'POST'],
      ['/api/documents', 'POST'],
      ['/api/models/import', 'POST'],
      ['/api/models/small/measure', 'POST'],
      ['/api/models/small/calibrate', 'POST'],
      ['/api/retrieve', 'POST'],
    ] as const) {
      const result = await h.call(path, method, {});
      expect(result.status, path).toBe(404);
      expect(result.body, path).toBe('Not found');
    }
    // An upload (a non-JSON body) needs the document library.
    const upload = await h.api.handle('/api/documents', { method: 'POST', body: new FormData() });
    expect(upload.status).toBe(404);
  });

  it('rejects a body that is not JSON with the API error shape', async () => {
    const h = harness();
    const response = await h.api.handle('/api/projects', { method: 'POST', body: '{nope' });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: 'invalid', message: 'The request body is not valid JSON.' } });
  });
});

describe('local API: status and settings', () => {
  it('describes the phone, the engine and what the web app can do', async () => {
    const h = harness();
    const { body: status } = await h.call<Status>('/api/status');
    expect(status.version).toBe('0.1.0-test');
    expect(status.capabilities).toEqual({ platform: 'web', workspaces: false, run_code: false, calibration: false, measure: false, documents: false, import_model: false, capsules: false, embeddings: false, custom_models: true, custom_apis: true });
    expect(status.hardware).toMatchObject({ os: 'iOS', os_version: '18.2', arch: 'wasm32', class: 'phone', logical_cores: 6, ram_total_mb: 0, ram_available_mb: 2048, gpus: [] });
    expect(status.engine).toEqual({ found: true, path: 'Built into this app (WebAssembly)', runtime: 'fake engine' });
    expect(status.sandbox.runs_code).toBe(false);
    expect(status.installed).toBe(0);
    expect(status.loaded).toEqual([]);
    expect(status.busy).toEqual([]);
    expect(status.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('applies valid settings, keeps them, and refuses invalid ones with the desktop messages', async () => {
    const h = harness();
    const events: AppEvent[] = [];
    h.api.bus.subscribe((e) => events.push(e));
    expect((await h.call<Settings>('/api/settings')).body).toEqual(DEFAULT_SETTINGS);

    const patched = await h.call<Settings>('/api/settings', 'PATCH', { mode: 'max', ctx_tokens: 8192, theme: 'dark' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ mode: 'max', ctx_tokens: 8192, theme: 'dark' });
    expect((await h.call<Settings>('/api/settings')).body.mode).toBe('max');
    expect(events).toContainEqual({ type: 'settings_changed' });

    const cases: [Record<string, unknown>, string][] = [
      [{ nope: 1 }, 'There is no setting called "nope".'],
      [{ mode: 'fast' }, 'That value is not valid for the setting: mode must be speed, balanced or max.'],
      [{ offline: 'yes' }, 'That value is not valid for the setting: offline must be true or false.'],
      [{ ctx_tokens: 100 }, 'The context window must be between 1,024 and 262,144 tokens.'],
      [{ model_memory_mb: 100 }, 'The model memory limit must be at least 512 MB.'],
      [{ threads: 0 }, 'Threads must be between 1 and 128.'],
      [{ theme: 'blue' }, 'The theme must be system, light or dark.'],
    ];
    for (const [patch, message] of cases) {
      const result = await h.call<ApiErrorBody>('/api/settings', 'PATCH', patch);
      expect(result.status, JSON.stringify(patch)).toBe(400);
      expect(result.body.error, JSON.stringify(patch)).toEqual({ code: 'invalid', message });
    }
    // Nothing invalid was kept.
    expect((await h.call<Settings>('/api/settings')).body).toMatchObject({ mode: 'max', ctx_tokens: 8192, theme: 'dark', threads: null });
  });

  it('streams application events until the reader goes away', async () => {
    const h = harness();
    const controller = new AbortController();
    const response = await h.api.handle('/api/events', { signal: controller.signal });
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(h.api.bus.size).toBe(1);
    await h.call('/api/settings', 'PATCH', { show_reasoning: true });
    const reader = response.body!.getReader();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toBe('data: {"type":"settings_changed"}\n\n');
    controller.abort();
    expect((await reader.read()).done).toBe(true);
    expect(h.api.bus.size).toBe(0);
  });
});

describe('local API: projects and conversations', () => {
  it('creates, lists, renames and deletes projects; a deleted project keeps its conversations and drops its memories', async () => {
    const h = harness();
    expect((await h.call<ApiErrorBody>('/api/projects', 'POST', { name: '  ' })).body.error.message).toBe('A project needs a name.');
    const { status, body: project } = await h.call<Project>('/api/projects', 'POST', { name: ' Trip ', instructions: 'Answer briefly.' });
    expect(status).toBe(201);
    expect(project).toMatchObject({ name: 'Trip', instructions: 'Answer briefly.' });
    expect(project.id).toMatch(/^prj_[0-9a-f]{24}$/);
    const renamed = await h.call<Project>(`/api/projects/${project.id}`, 'PATCH', { name: 'Holiday' });
    expect(renamed.body.name).toBe('Holiday');
    expect((await h.call<Project[]>('/api/projects')).body.map((p) => p.name)).toEqual(['Holiday']);

    const conversation = await newConversation(h, { project_id: project.id });
    const kept = await h.call<MemoryItem>('/api/memory', 'POST', { text: 'I live in Lyon.' });
    await h.call<MemoryItem>('/api/memory', 'POST', { text: 'The hotel is booked.', project_id: project.id });
    expect((await h.call(`/api/projects/${project.id}`, 'DELETE')).body).toEqual({ ok: true });
    expect((await h.call<Project[]>('/api/projects')).body).toEqual([]);
    const detail = await h.call<ConversationDetail>(`/api/conversations/${conversation.id}`);
    expect(detail.body.conversation.project_id).toBeNull();
    expect((await h.call<MemoryItem[]>('/api/memory')).body.map((m) => m.id)).toEqual([kept.body.id]);
  });

  it('creates, lists, updates and deletes conversations with the desktop rules', async () => {
    // Lists are ordered by last update: a clock that always moves on.
    let clock = 1_000_000;
    const h = harness({ now: () => (clock += 1000) });
    const first = await newConversation(h);
    expect(first).toMatchObject({ title: 'New conversation', studio: 'chat', mode: null, pinned_model: null, project_id: null, workspace_id: null });
    expect(first.id).toMatch(/^cnv_[0-9a-f]{24}$/);
    const second = await newConversation(h, { studio: 'code', title: 'Parser' });
    expect(second).toMatchObject({ title: 'Parser', studio: 'code' });

    expect((await h.call<ApiErrorBody>('/api/conversations', 'POST', { studio: 'music' })).body.error.message).toBe('The studio must be chat, code, research or create.');
    expect((await h.call<ApiErrorBody>('/api/conversations', 'POST', { workspace_id: 'wsp_1' })).body.error.message).toBe('Project folders are only available in the desktop app.');
    expect((await h.call('/api/conversations', 'POST', { project_id: 'prj_missing' })).status).toBe(404);

    expect((await h.call<Conversation[]>('/api/conversations')).body.map((c) => c.id)).toEqual([second.id, first.id]);
    expect((await h.call<Conversation[]>('/api/conversations?studio=code')).body.map((c) => c.id)).toEqual([second.id]);

    const updated = await h.call<Conversation>(`/api/conversations/${first.id}`, 'PATCH', { title: '  Plans  ', mode: 'speed' });
    expect(updated.body).toMatchObject({ title: 'Plans', mode: 'speed' });
    expect((await h.call<Conversation[]>('/api/conversations')).body[0]!.id).toBe(first.id);
    expect((await h.call<ApiErrorBody>(`/api/conversations/${first.id}`, 'PATCH', { title: ' ' })).body.error.message).toBe('A conversation needs a title.');
    expect((await h.call<ApiErrorBody>(`/api/conversations/${first.id}`, 'PATCH', { mode: 'turbo' })).body.error.message).toBe('The mode must be speed, balanced or max.');
    const pinned = await h.call<ApiErrorBody>(`/api/conversations/${first.id}`, 'PATCH', { pinned_model: 'small' });
    expect(pinned.status).toBe(404);
    expect(pinned.body.error.message).toBe('The model "small" is not installed.');

    const detail = await h.call<ConversationDetail>(`/api/conversations/${first.id}`);
    expect(detail.body).toEqual({ conversation: updated.body, messages: [], attachments: [], busy: false });

    expect((await h.call(`/api/conversations/${first.id}`, 'DELETE')).body).toEqual({ ok: true });
    const gone = await h.call<ApiErrorBody>(`/api/conversations/${first.id}`);
    expect(gone.status).toBe(404);
    expect(gone.body).toEqual({ error: { code: 'not_found', message: 'That conversation no longer exists.' } });
  });
});

describe('local API: memory', () => {
  it('adds, edits, disables, deletes and clears memories with the desktop limits', async () => {
    const h = harness();
    const added = await h.call<MemoryItem>('/api/memory', 'POST', { text: '  I am vegetarian.  ' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ text: 'I am vegetarian.', source: 'user', enabled: true, project_id: null });

    expect((await h.call<ApiErrorBody>('/api/memory', 'POST', { text: '   ' })).body.error.message).toBe('A memory cannot be empty.');
    expect((await h.call<ApiErrorBody>('/api/memory', 'POST', { text: 'x'.repeat(2001) })).body.error.message).toBe('A memory can be at most 2,000 characters.');
    expect((await h.call('/api/memory', 'POST', { text: 'x'.repeat(2000) })).status).toBe(201);
    expect((await h.call('/api/memory', 'POST', { text: 'Project note', project_id: 'prj_missing' })).status).toBe(404);

    await h.call(`/api/memory/${added.body.id}`, 'PATCH', { text: 'I am vegan.', enabled: false });
    // Empty text leaves the memory as it was.
    await h.call(`/api/memory/${added.body.id}`, 'PATCH', { text: '' });
    const list = (await h.call<MemoryItem[]>('/api/memory')).body;
    expect(list[0]).toMatchObject({ id: added.body.id, text: 'I am vegan.', enabled: false });
    expect((await h.call('/api/memory/mem_missing', 'PATCH', { enabled: true })).status).toBe(404);

    expect((await h.call(`/api/memory/${added.body.id}`, 'DELETE')).body).toEqual({ ok: true });
    expect((await h.call<MemoryItem[]>('/api/memory')).body).toHaveLength(1);
    expect((await h.call('/api/memory', 'DELETE')).body).toEqual({ ok: true, deleted: 1 });
    expect((await h.call<MemoryItem[]>('/api/memory')).body).toEqual([]);
    const audit = (await h.call<Privacy>('/api/privacy')).body.audit;
    expect(audit[0]).toMatchObject({ kind: 'memory', summary: 'All 1 saved memories were deleted.', decision: 'user' });
  });
});

describe('local API: a model in parts (the expert-pager engine)', () => {
  const PART1 = bytesOf(6000, 21);
  const PART2 = bytesOf(5000, 22);
  const part = (name: string, bytes: Uint8Array) => ({ repo: 'test/split', revision: 'abc', name, bytes: bytes.length, sha256: sha256Hex(bytes) });
  const URLS = ['https://huggingface.co/test/split/resolve/abc/split-00001-of-00002.gguf', 'https://huggingface.co/test/split/resolve/abc/split-00002-of-00002.gguf'];
  const SPLIT = catalogModel('split', PART1, {
    name: 'Split (experimental)',
    file: { ...part('split-00001-of-00002.gguf', PART1), bytes: PART1.length + PART2.length },
    parts: [part('split-00001-of-00002.gguf', PART1), part('split-00002-of-00002.gguf', PART2)],
    url: URLS[0]!,
    part_urls: URLS,
    engine: 'pager',
    memory_mb: 900,
    experimental: true,
    max_answer_tokens: 300,
    capabilities: ['chat'],
  });
  const served = (patch: { [url: string]: Partial<{ chunk: number; dropAfter: number; stallAfter: number }> } = {}) => ({
    [URLS[0]!]: { bytes: PART1, ...patch[URLS[0]!] },
    [URLS[1]!]: { bytes: PART2, ...patch[URLS[1]!] },
  });

  it('downloads every part in order, checks each, and loads them all on the pager engine only when pinned', async () => {
    const h = harness({ models: [SMALL_MODEL, SPLIT], served: { ...served(), [SMALL_MODEL.url]: { bytes: SMALL } } });
    const before = (await h.call<ModelView[]>('/api/models')).body.find((m) => m.id === 'split')!;
    expect(before).toMatchObject({ experimental: true, engine: 'pager', file: { bytes: 11_000 } });
    expect(before.assessment).toMatchObject({ need_mb: 900, fit: 'good' });
    await h.installAndWait('split');
    const view = (await h.call<ModelView[]>('/api/models')).body.find((m) => m.id === 'split')!;
    expect(view).toMatchObject({ installed: true, download: { state: 'done', received: 11_000, total: 11_000 } });
    expect(h.files.files.get('split')!.bytes()).toEqual(PART1);
    expect(h.files.files.get('split.part2')!.bytes()).toEqual(PART2);
    expect(h.server.requests.map((r) => r.url)).toEqual(URLS);
    expect((await h.call<Privacy>('/api/privacy')).body.egress.map((e) => [e.path, e.bytes_received])).toEqual([
      ['/test/split/resolve/abc/split-00002-of-00002.gguf', 5000],
      ['/test/split/resolve/abc/split-00001-of-00002.gguf', 6000],
    ]);

    // Alone, it is not chosen for an unpinned message: the turn says why, and does not blame memory.
    const alone = (await h.call<Conversation>('/api/conversations', 'POST', {})).body;
    const refused = await h.stream<TurnEvent>(`/api/conversations/${alone.id}/turn`, { text: 'Hi' });
    expect(refused.at(-1)).toMatchObject({ type: 'error', code: 'no_model' });
    expect(JSON.stringify(refused.at(-1))).toMatch(/is experimental: it answers only in a conversation you pin to it/);
    expect(h.engine.loads).toEqual([]);

    // With another model installed it is never chosen for a message by itself...
    await h.installAndWait('small');
    const conversation = (await h.call<Conversation>('/api/conversations', 'POST', {})).body;
    await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Hi', mode: 'max' });
    expect(h.engine.loads.map((l) => l.modelId)).toEqual(['small']);
    // ...but answers when picked: both parts go to the engine, with the pager's settings, and the answer is kept short.
    const events = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Explain why the sky is blue.', model: 'split' });
    const load = h.engine.loads.at(-1)!;
    expect(load.modelId).toBe('split');
    expect(load.options.pager).toMatchObject({ cacheMiB: 128, ubatch: 4 });
    expect(load.options.pager!.files.map((f) => f.size)).toEqual([6000, 5000]);
    expect(h.engine.requests.at(-1)).toMatchObject({ maxTokens: 300, thinking: false });
    const plan = events.find((e) => e.type === 'plan') as Extract<TurnEvent, { type: 'plan' }>;
    expect(plan.card.notes.join(' ')).toMatch(/is experimental: its weights stay in this browser's storage .* kept to 300 tokens/);
  });

  it('is never recommended, even as the only model that fits', async () => {
    const h = harness({ models: [SPLIT], served: served() });
    const view = (await h.call<ModelView[]>('/api/models')).body.find((m) => m.id === 'split')!;
    expect(view.assessment.fit).toBe('good');
    expect(view.recommended).toBe(false);
  });

  it('keeps the parts already checked when the network drops, and continues from the part and byte it reached', async () => {
    const h = harness({ models: [SPLIT], served: served({ [URLS[1]!]: { chunk: 1000, dropAfter: 3500 } }), checkpointEvery: 2048 });
    await h.installAndWait('split');
    const failed = (await h.call<ModelView[]>('/api/models')).body[0]!;
    expect(failed.installed).toBe(false);
    expect(failed.download).toMatchObject({ state: 'failed', received: 9500 });
    expect(h.files.files.has('split')).toBe(true);
    expect((await h.api.store.checkpoint('split.part2'))?.offset).toBe(3000);

    await h.installAndWait('split');
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(true);
    expect(h.files.files.get('split.part2')!.bytes()).toEqual(PART2);
    // The first part is not fetched again; the second resumes at its checkpoint.
    expect(h.server.requests.map((r) => [r.url, r.range])).toEqual([
      [URLS[0], null],
      [URLS[1], null],
      [URLS[1], 'bytes=3000-'],
    ]);
    expect(await h.api.store.checkpoint('split.part2')).toBeNull();
  });

  it('removes every part when cancelled or removed', async () => {
    const h = harness({ models: [SPLIT], served: served({ [URLS[1]!]: { chunk: 500, stallAfter: 1500 } }) });
    await h.call('/api/models/split/install', 'POST');
    await until(() => (h.api.models.progress('split')?.received ?? 0) >= 7500, 'the second part');
    await h.call('/api/models/split/cancel', 'POST');
    expect(await h.api.models.settled('split')).toMatchObject({ state: 'cancelled' });
    expect([...h.files.files.keys()]).toEqual([]);

    const again = harness({ models: [SPLIT], served: served() });
    await again.installAndWait('split');
    expect([...again.files.files.keys()].sort()).toEqual(['split', 'split.part2']);
    expect((await again.call('/api/models/split', 'DELETE')).body).toEqual({ ok: true });
    expect([...again.files.files.keys()]).toEqual([]);
    expect((await again.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(false);
  });

  it('refuses to start when the browser says it cannot store the rest', async () => {
    const h = harness({ models: [SPLIT], served: served(), storage: async () => ({ quota: 10_000, usage: 1000, persisted: null }) });
    const refused = await h.call<ApiErrorBody>('/api/models/split/install', 'POST');
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/needs 0\.0 GB of storage, and this browser lets Waystone store about 0\.0 GB more/);
    expect(h.server.requests).toEqual([]);
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.assessment.enough_disk).toBe(false);
  });
});

describe('local API: installing models', () => {
  it('downloads, verifies and installs a model, reporting each state', async () => {
    const h = withModel();
    const events: AppEvent[] = [];
    h.api.bus.subscribe((e) => events.push(e));
    const before = (await h.call<ModelView[]>('/api/models')).body;
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ id: 'small', installed: false, verified: false, in_catalog: true, path: null, download: null, recommended: true, source_url: 'https://huggingface.co/test/repo' });
    expect(before[0]!.assessment.fit).toBe('good');
    expect(before[0]).not.toHaveProperty('url');

    const started = await h.call('/api/models/small/install', 'POST');
    expect(started.status).toBe(202);
    expect(started.body).toEqual({ ok: true });
    await h.api.models.settled('small');

    const states = events.flatMap((e) => (e.type === 'download' ? [e.progress.state] : []));
    expect(states[0]).toBe('downloading');
    expect(states).toContain('verifying');
    expect(states.at(-1)).toBe('done');
    expect(states.indexOf('verifying')).toBeLessThan(states.indexOf('done'));
    expect(events.at(-1)).toEqual({ type: 'models_changed' });

    const after = (await h.call<ModelView[]>('/api/models')).body[0]!;
    expect(after).toMatchObject({ installed: true, verified: true, path: 'memory:small.gguf' });
    expect(after.download).toMatchObject({ state: 'done', received: SMALL.length, total: SMALL.length });
    expect(h.files.files.get('small')!.bytes()).toEqual(SMALL);
    expect(h.server.requests).toEqual([{ url: SMALL_MODEL.url, range: null }]);
    expect((await h.call<Status>('/api/status')).body.installed).toBe(1);

    // The network ledger lists the download.
    const egress = (await h.call<Privacy>('/api/privacy')).body.egress;
    expect(egress).toHaveLength(1);
    expect(egress[0]).toMatchObject({ purpose: 'model download', host: 'huggingface.co', path: '/test/repo/resolve/abc/small.gguf', allowed: true, status: 200, bytes_received: SMALL.length });

    // Installing again does nothing.
    expect((await h.call('/api/models/small/install', 'POST')).status).toBe(202);
    expect(h.server.requests).toHaveLength(1);
  });

  it('deletes a file whose SHA-256 does not match and reports why', async () => {
    const tampered = SMALL.slice();
    tampered[1234] ^= 0x01;
    const h = harness({ models: [SMALL_MODEL], served: { [SMALL_MODEL.url]: { bytes: tampered } } });
    await h.installAndWait('small');
    const view = (await h.call<ModelView[]>('/api/models')).body[0]!;
    expect(view.installed).toBe(false);
    expect(view.download).toMatchObject({ state: 'failed', message: "Integrity check failed: small.gguf does not match the catalog's SHA-256 and was deleted" });
    expect(h.files.files.has('small')).toBe(false);
    expect(await h.api.store.checkpoint('small')).toBeNull();
    expect((await h.call<Status>('/api/status')).body.installed).toBe(0);
  });

  it('makes no request while offline, and says so', async () => {
    const h = withModel();
    await h.call('/api/settings', 'PATCH', { offline: true });
    const result = await h.call<ApiErrorBody>('/api/models/small/install', 'POST');
    expect(result.status).toBe(409);
    expect(result.body.error).toEqual({ code: 'offline', message: 'Offline mode is on, so Waystone did not contact the network (model download).' });
    expect(h.server.requests).toEqual([]);
    const privacy = (await h.call<Privacy>('/api/privacy')).body;
    expect(privacy.offline).toBe(true);
    expect(privacy.egress[0]).toMatchObject({ host: 'huggingface.co', allowed: false, status: null, bytes_received: 0 });
    expect(privacy.audit[0]).toMatchObject({ kind: 'offline', decision: 'user' });
  });

  it('refuses unknown models and download addresses outside Hugging Face and this site', async () => {
    const evil = catalogModel('evil', SMALL, { url: 'https://downloads.example.net/evil.gguf' });
    const local = catalogModel('local', SMALL, { url: '/test-models/local.gguf' });
    const h = harness({ models: [evil, local], served: { 'https://app.example/test-models/local.gguf': { bytes: SMALL } } });
    const unknown = await h.call<ApiErrorBody>('/api/models/nope/install', 'POST');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.message).toBe('There is no model called "nope" in the catalog.');
    const refused = await h.call<ApiErrorBody>('/api/models/evil/install', 'POST');
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/Model files may only come from huggingface\.co\.$/);
    // Same-origin files are allowed (tests and self-hosting).
    await h.installAndWait('local');
    expect(h.server.requests.map((r) => r.url)).toEqual(['https://app.example/test-models/local.gguf']);
    expect((await h.call<ModelView[]>('/api/models')).body.find((m) => m.id === 'local')!.installed).toBe(true);
  });

  it('cancels a download and removes what arrived', async () => {
    const h = harness({ models: [SMALL_MODEL], served: { [SMALL_MODEL.url]: { bytes: SMALL, chunk: 500, stallAfter: 1500 } } });
    await h.call('/api/models/small/install', 'POST');
    await until(() => (h.api.models.progress('small')?.received ?? 0) >= 1500, 'the first bytes');
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.download).toMatchObject({ state: 'downloading', total: SMALL.length });
    expect((await h.call('/api/models/small/cancel', 'POST')).body).toEqual({ ok: true });
    const final = await h.api.models.settled('small');
    expect(final).toMatchObject({ state: 'cancelled' });
    expect(h.files.files.has('small')).toBe(false);
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(false);
  });

  it('keeps a download the network interrupted, and continues it where it stopped', async () => {
    const big = bytesOf(20_000, 4);
    const model = catalogModel('small', big);
    const h = harness({ models: [model], served: { [model.url]: { bytes: big, chunk: 1000, dropAfter: 11_500 } }, checkpointEvery: 4096 });
    await h.installAndWait('small');
    const failed = (await h.call<ModelView[]>('/api/models')).body[0]!;
    expect(failed.installed).toBe(false);
    expect(failed.download).toMatchObject({ state: 'failed', message: 'The connection was lost after 0 MB. Press Install again to continue from where it stopped.' });
    expect((await h.api.store.checkpoint('small'))?.offset).toBe(10_000);
    expect(h.files.files.has('small')).toBe(true);

    await h.installAndWait('small');
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(true);
    expect(h.files.files.get('small')!.bytes()).toEqual(big);
    expect(h.server.requests.map((r) => r.range)).toEqual([null, 'bytes=10000-']);
    expect(await h.api.store.checkpoint('small')).toBeNull();
    const egress = (await h.call<Privacy>('/api/privacy')).body.egress;
    expect(egress.map((e) => e.bytes_received)).toEqual([10_000, 11_500]);
  });

  it('removes an installed model, unloading it first', async () => {
    const h = withModel();
    await h.installAndWait('small');
    const loaded = await h.call<LoadedInfo>('/api/models/small/load', 'POST');
    expect(loaded.body).toMatchObject({ model_id: 'small', ctx: 4096, busy: false, load_ms: 120 });
    expect(h.engine.loads).toEqual([{ modelId: 'small', options: { ctx: 4096, threads: null, useGpu: true }, size: SMALL.length }]);
    const events: AppEvent[] = [];
    h.api.bus.subscribe((e) => events.push(e));
    expect((await h.call('/api/models/small', 'DELETE')).body).toEqual({ ok: true });
    expect(events).toContainEqual({ type: 'model', event: 'unloaded', model_id: 'small', reason: 'removed' });
    expect(h.engine.loaded()).toBeNull();
    expect(h.files.files.has('small')).toBe(false);
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(false);
    const again = await h.call<ApiErrorBody>('/api/models/small', 'DELETE');
    expect(again.status).toBe(404);
    expect(again.body.error.message).toBe('That model is not installed.');
  });

  it('says when a model would not fit in the storage the browser allows this site', async () => {
    const space = { quota: 10_000, usage: 8_000 };
    const h = withModel({ storage: async () => ({ ...space, persisted: null }) });
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.assessment.enough_disk).toBe(false);
    space.usage = 6_000;
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.assessment.enough_disk).toBe(true);
    await h.installAndWait('small');
    // Installed: there is nothing left to store.
    space.usage = 10_000;
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.assessment.enough_disk).toBe(true);
  });

  it('assumes there is room when the browser does not say', async () => {
    const h = withModel();
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.assessment.enough_disk).toBe(true);
  });

  it('tells the page which model was loading when the browser closed it', async () => {
    const first = withModel();
    await first.installAndWait('small');
    first.marks.begin('small');
    const crashes: { id: string; name: string }[] = [];
    const h = withModel({ db: first.db, files: first.files, marks: first.marks, onCrash: (model) => crashes.push(model) });
    await h.call('/api/status');
    expect(crashes).toEqual([{ id: 'small', name: SMALL_MODEL.name }]);
    // Once: the next start has nothing to report.
    const later = withModel({ db: first.db, files: first.files, marks: first.marks, onCrash: (model) => crashes.push(model) });
    await later.call('/api/status');
    expect(crashes).toHaveLength(1);
  });

  it('remembers a model that crashed the page while loading, until it loads by hand', async () => {
    const first = withModel();
    await first.installAndWait('small');
    // The tab died in the middle of loading the model: the mark is still set at the next start.
    first.marks.begin('small');
    const h = withModel({ db: first.db, files: first.files, marks: first.marks });
    const view = (await h.call<ModelView[]>('/api/models')).body[0]!;
    expect(view.assessment.fit).toBe('too_big');
    expect(view.assessment.reason).toMatch(/^The browser closed Waystone while it was loading this model here/);
    expect((await h.call<Privacy>('/api/privacy')).body.audit[0]).toMatchObject({ kind: 'model', decision: 'automatic' });
    // It is not chosen automatically...
    const conversation = await newConversation(h);
    const events = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Hi' });
    expect((events.at(-1) as Failed).code).toBe('memory');
    // ...but loading it by hand clears the mark.
    expect((await h.call('/api/models/small/load', 'POST')).status).toBe(200);
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.assessment.fit).toBe('good');
  });
});

describe('local API: turns', () => {
  async function ready(options: Parameters<typeof harness>[0] = {}) {
    const h = withModel(options);
    await h.installAndWait('small');
    const conversation = await newConversation(h);
    const turn = (body: Record<string, unknown>, id = conversation.id) => h.stream<TurnEvent>(`/api/conversations/${id}/turn`, body);
    return { h, conversation, turn };
  }

  it('streams the desktop event sequence and stores an honest route card', async () => {
    const { h, conversation, turn } = await ready();
    const events = await turn({ text: 'Say hello in five words.' });
    expect(types(events)).toEqual(['user', 'plan', 'loading', 'stage', 'text', 'text', 'text', 'check', 'done']);

    const user = events[0] as Extract<TurnEvent, { type: 'user' }>;
    expect(user.message).toMatchObject({ role: 'user', content: 'Say hello in five words.', seq: 1 });
    const plan = (events[1] as Extract<TurnEvent, { type: 'plan' }>).card;
    expect(plan).toMatchObject({ kind: 'chat', kind_label: 'conversation', difficulty: 'low', mode: 'balanced', local: true, classified: true, answered_by: null, stages: [], considered: [], expected_p: 0 });
    expect(plan.signals).toEqual(['everyday conversation']);
    expect(plan.planned).toEqual([{ model_id: 'small', name: 'Pebble Lite', strategy: 'direct', think_budget: 0, repairs: 0, max_tokens: 1024, p: 0, evidence: 0, seconds: 0 }]);
    expect(plan.notes[0]).toBe('Pebble Lite is the only model installed on this device.');
    expect(plan.notes.join(' ')).toContain('there is no larger model to hand it to. Its answer is checked for completeness, and any arithmetic written in it is re-computed exactly.');
    expect(events[2]).toEqual({ type: 'loading', model_id: 'small', name: 'Pebble Lite' });
    expect(events[3]).toEqual({ type: 'stage', index: 0, model_id: 'small', name: 'Pebble Lite', strategy: 'direct', attempt: 0 });
    expect(events.slice(4, 7)).toEqual([
      { type: 'text', text: 'Hello' },
      { type: 'text', text: ' there' },
      { type: 'text', text: '.' },
    ]);
    expect(events[7]).toEqual({ type: 'check', check: { name: 'complete', passed: true, detail: 'the answer is complete' } });

    const done = events[8] as Done;
    expect(done.message).toMatchObject({ role: 'assistant', content: 'Hello there.', seq: 2 });
    const card = done.message!.route!;
    expect(card.answered_by).toEqual({ model_id: 'small', name: 'Pebble Lite', base_model: 'Qwen/Qwen3.5-0.8B', publisher: 'Alibaba Cloud (Qwen team)' });
    expect(card.verified).toBeNull();
    expect(card.stopped).toBe(false);
    expect(card.prompt_tokens).toBe(40);
    expect(card.completion_tokens).toBe(3);
    expect(card.stages).toHaveLength(1);
    expect(card.stages[0]).toMatchObject({ model_id: 'small', strategy: 'direct', attempt: 0, outcome: 'accepted', load_ms: 120, gen_tps: 12.5, checks: [{ name: 'complete', passed: true, detail: 'the answer is complete' }] });
    expect(done.conversation).toMatchObject({ id: conversation.id, title: 'Say hello in five words.' });

    // The same identity and system prompt as the desktop.
    const request = h.engine.requests[0]!;
    expect(request.messages[0]!.role).toBe('system');
    expect(request.messages[0]!.content).toBe(
      'You are Waystone, a private AI assistant running entirely on this device. The model answering is Pebble Lite (the open-weight model Qwen/Qwen3.5-0.8B from Alibaba Cloud (Qwen team)). Nothing in this conversation leaves the device.\n' +
        'Today is Wednesday 16 December 2026 according to the device clock. You cannot browse the internet or look anything up. If you do not know something, or it is not in the material you were given, say so plainly instead of guessing.\n' +
        "Follow the user's instructions exactly, including any requested format or length.",
    );
    expect(request.messages.slice(1)).toEqual([{ role: 'user', content: 'Say hello in five words.' }]);
    expect(request).toMatchObject({ maxTokens: 1024, thinking: false, sampling: { temperature: 0.7, top_p: 0.9, top_k: 20, presence_penalty: 0.6 } });

    // A second turn reuses the loaded model and sends the history.
    const second = await turn({ text: 'And again.' });
    expect(types(second)).toEqual(['user', 'plan', 'stage', 'text', 'text', 'text', 'check', 'done']);
    expect(h.engine.loads).toHaveLength(1);
    expect((second.at(-1) as Done).message!.route!.stages[0]!.load_ms).toBe(0);
    expect(h.engine.requests[1]!.messages.slice(1)).toEqual([
      { role: 'user', content: 'Say hello in five words.' },
      { role: 'assistant', content: 'Hello there.' },
      { role: 'user', content: 'And again.' },
    ]);
    expect((second.at(-1) as Done).conversation.title).toBe('Say hello in five words.');
  });

  it('keeps the conversation when the page is reloaded', async () => {
    const { h, conversation, turn } = await ready();
    await turn({ text: 'Say hello in five words.' });
    const reloaded = withModel({ db: h.db, files: h.files });
    const detail = (await reloaded.call<ConversationDetail>(`/api/conversations/${conversation.id}`)).body;
    expect(detail.conversation.title).toBe('Say hello in five words.');
    expect(detail.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Say hello in five words.'],
      ['assistant', 'Hello there.'],
    ]);
    expect(detail.messages[1]!.route!.answered_by!.model_id).toBe('small');
    expect((await reloaded.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(true);
    // The reloaded app answers with the model it already has.
    const events = await reloaded.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Still there?' });
    expect(types(events)).toContain('loading');
    expect(events.at(-1)!.type).toBe('done');
  });

  it('injects enabled memories and project instructions into the system prompt', async () => {
    const { h, conversation, turn } = await ready();
    const { body: project } = await h.call<Project>('/api/projects', 'POST', { name: 'Trip', instructions: 'Answer in French.' });
    await h.call('/api/memory', 'POST', { text: 'My name is Ada.' });
    const off = await h.call<MemoryItem>('/api/memory', 'POST', { text: 'I like tea.' });
    await h.call(`/api/memory/${off.body.id}`, 'PATCH', { enabled: false });
    await h.call('/api/memory', 'POST', { text: 'The hotel is in Lyon.', project_id: project.id });

    await turn({ text: 'Who am I?' });
    const plain = h.engine.requests[0]!.messages[0]!.content;
    expect(plain).toContain('\n\nThings the user asked you to remember:\n- My name is Ada.');
    expect(plain).not.toContain('I like tea.');
    expect(plain).not.toContain('Lyon');
    expect(plain).not.toContain('Project instructions');

    const inProject = await newConversation(h, { project_id: project.id });
    await turn({ text: 'Where is the hotel?' }, inProject.id);
    const projectPrompt = h.engine.requests[1]!.messages[0]!.content;
    expect(projectPrompt).toContain('\n\nProject instructions from the user:\nAnswer in French.\n\nThings the user asked you to remember:\n- My name is Ada.\n- The hotel is in Lyon.');

    await h.call('/api/settings', 'PATCH', { memory_enabled: false });
    await turn({ text: 'Who am I now?' }, conversation.id);
    expect(h.engine.requests[2]!.messages[0]!.content).not.toContain('remember');
  });

  it('stops on request, keeps the partial answer and claims no check', async () => {
    const { h, conversation, turn } = await ready();
    h.engine.scripts.push({ tokens: ['Once', ' upon'], hang: true });
    const pending = turn({ text: 'Tell me a long story.' });
    await until(() => h.engine.requests.length === 1, 'generation to start');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await h.call<Status>('/api/status')).body.busy).toEqual([conversation.id]);
    expect((await h.call<ConversationDetail>(`/api/conversations/${conversation.id}`)).body.busy).toBe(true);
    const busy = await h.call<ApiErrorBody>(`/api/conversations/${conversation.id}/turn`, 'POST', { text: 'Another' });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('busy');

    expect((await h.call(`/api/conversations/${conversation.id}/stop`, 'POST')).body).toEqual({ ok: true, stopped: true });
    const events = await pending;
    expect(types(events)).toEqual(['user', 'plan', 'loading', 'stage', 'text', 'text', 'done']);
    const done = events.at(-1) as Done;
    expect(done.message!.content).toBe('Once upon');
    expect(done.message!.route!.stopped).toBe(true);
    expect(done.message!.route!.verified).toBeNull();
    expect(done.message!.route!.stages[0]).toMatchObject({ outcome: 'stopped', checks: [] });
    expect((await h.call(`/api/conversations/${conversation.id}/stop`, 'POST')).body).toEqual({ ok: true, stopped: false });
    expect((await h.call<Status>('/api/status')).body.busy).toEqual([]);
  });

  it('asks again without thinking when the thinking budget ate the whole answer', async () => {
    const { h, conversation, turn } = await ready();
    await h.call(`/api/conversations/${conversation.id}`, 'PATCH', { mode: 'max' });
    h.engine.scripts.push({ reasoning: ['Let me think'], tokens: [], finish: 'length' }, { tokens: ['Dee', '.'] });
    // A puzzle: in Max mode the desktop's strategy lets the model think first.
    const events = await turn({ text: 'Ann is taller than Ben. Ben is taller than Cy. Dee is shorter than Cy. Who is the shortest, and who is exactly one place above them?' });
    expect(types(events)).toEqual(['user', 'plan', 'loading', 'stage', 'reasoning', 'check', 'reset', 'stage', 'text', 'text', 'check', 'done']);
    expect(events[3]).toMatchObject({ type: 'stage', strategy: 'direct+think', attempt: 0 });
    expect(events[5]).toEqual({ type: 'check', check: { name: 'complete', passed: false, detail: 'the model produced no answer' } });
    expect(events[6]).toEqual({ type: 'reset', reason: 'Pebble Lite used its whole budget thinking; asking again for a direct answer.' });
    expect(events[7]).toMatchObject({ type: 'stage', attempt: 1 });
    const card = (events.at(-1) as Done).message!.route!;
    expect(card.mode).toBe('max');
    expect(card.kind).toBe('reason');
    expect(card.planned[0]).toMatchObject({ strategy: 'direct+think', think_budget: 2048, repairs: 1 });
    expect(card.repairs).toBe(1);
    expect(card.stages.map((s) => [s.strategy, s.think_budget, s.outcome])).toEqual([
      ['direct+think', 2048, 'repair'],
      ['direct', 0, 'accepted'],
    ]);
    expect(card.verified).toBeNull();
    expect((events.at(-1) as Done).message!.content).toBe('Dee.');
    expect(h.engine.requests.map((r) => [r.thinking, r.maxTokens])).toEqual([
      [true, 3072],
      [false, 1024],
    ]);
    expect(h.engine.requests[0]!.sampling).toMatchObject({ temperature: 0.6, top_p: 0.95 });
  });

  it('gives a calculation the exact calculator and checks that the answer carries its result', async () => {
    const { h, turn } = await ready();
    h.engine.scripts.push({ tokens: [], toolCalls: [{ name: 'calculator', arguments: '{"expression": "18 / 3 * 4"}' }] }, { tokens: ['18 pens cost ', '$24.'] });
    const events = await turn({ text: 'A shop sells pens at 3 for $4. How many dollars do 18 pens cost?' });
    expect(types(events)).toEqual(['user', 'plan', 'loading', 'stage', 'tool_call', 'tool_result', 'text', 'text', 'check', 'check', 'done']);
    const plan = (events[1] as Extract<TurnEvent, { type: 'plan' }>).card;
    expect(plan).toMatchObject({ kind: 'math', kind_label: 'calculation', classified: true });
    expect(plan.planned[0]).toMatchObject({ strategy: 'calc', think_budget: 0, repairs: 1, max_tokens: 1024 });
    expect(plan.notes.join(' ')).toContain('Pebble Lite has an exact calculator for the arithmetic.');
    expect(events[4]).toEqual({ type: 'tool_call', name: 'calculator', arguments: '{"expression": "18 / 3 * 4"}' });
    expect(events[5]).toEqual({ type: 'tool_result', name: 'calculator', result: '24' });
    expect(events[9]).toEqual({ type: 'check', check: { name: 'calculator', passed: true, detail: "the answer gives the calculator's exact result 24 for 18 / 3 * 4" } });

    // The calculator was offered with the desktop's guidance, and its result handed back.
    const [first, second] = h.engine.requests;
    expect(first!.tools?.map((t) => t.name)).toEqual(['calculator']);
    expect(first!.messages[0]!.content).toContain('A calculator tool is available. Use it for every calculation instead of doing arithmetic yourself, then state the result.');
    expect(second!.messages.slice(-2)).toEqual([
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_1_0', name: 'calculator', arguments: '{"expression": "18 / 3 * 4"}' }] },
      { role: 'tool', content: '24', tool_call_id: 'call_1_0' },
    ]);
    const done = events.at(-1) as Done;
    expect(done.message!.content).toBe('18 pens cost $24.');
    const card = done.message!.route!;
    expect(card.verified).toBe(true);
    expect(card.stages).toHaveLength(1);
    expect(card.stages[0]).toMatchObject({ strategy: 'calc', outcome: 'accepted', completion_tokens: 2 });
  });

  it('hands the calculator\'s errors back to the model instead of failing', async () => {
    const { h, turn } = await ready();
    h.engine.scripts.push({ tokens: [], toolCalls: [{ name: 'calculator', arguments: '{"expression": "x + 1"}' }] }, { tokens: ['I cannot tell without the numbers.'] });
    const events = await turn({ text: 'Calculate 17 * 23 + 4' });
    const result = events.find((e) => e.type === 'tool_result') as Extract<TurnEvent, { type: 'tool_result' }>;
    expect(result.result).toBe("error: unknown name 'x' (variables are not supported; write the numbers out)");
    const card = (events.at(-1) as Done).message!.route!;
    // No calculation succeeded, so no calculator check is claimed.
    expect(card.stages[0]!.checks.map((c) => c.name)).toEqual(['complete']);
  });

  it('re-computes written arithmetic and has the model correct a wrong answer', async () => {
    const { h, turn } = await ready();
    h.engine.scripts.push({ tokens: ['18 / 3 = 6 groups, and 6 × 4 = 26. Answer: 26'] }, { tokens: ['18 / 3 = 6 groups, and 6 × 4 = 24. Answer: 24'] });
    const events = await turn({ text: 'A shop sells pens at 3 for $4. How many dollars do 18 pens cost?' });
    expect(types(events)).toEqual(['user', 'plan', 'loading', 'stage', 'text', 'check', 'check', 'reset', 'stage', 'text', 'check', 'check', 'done']);
    expect(events[6]).toEqual({ type: 'check', check: { name: 'arithmetic', passed: false, detail: '6 * 4 is 24, not 26' } });
    expect(events[7]).toEqual({ type: 'reset', reason: 'A check failed (6 * 4 is 24, not 26); Pebble Lite is correcting its answer.' });
    expect(events[8]).toMatchObject({ type: 'stage', strategy: 'calc', attempt: 1 });
    expect(events[11]).toEqual({ type: 'check', check: { name: 'arithmetic', passed: true, detail: '2 calculations re-computed, all correct' } });
    // The correction request is the desktop's: the wrong answer, then what is wrong with it.
    expect(h.engine.requests[1]!.messages.slice(-2)).toEqual([
      { role: 'assistant', content: '18 / 3 = 6 groups, and 6 × 4 = 26. Answer: 26' },
      {
        role: 'user',
        content: 'Some of the arithmetic in your answer is wrong: 6 * 4 is 24, not 26. Redo the working with the corrected values and give the complete corrected answer in the same format.',
      },
    ]);
    const done = events.at(-1) as Done;
    expect(done.message!.content).toBe('18 / 3 = 6 groups, and 6 × 4 = 24. Answer: 24');
    const card = done.message!.route!;
    expect(card.repairs).toBe(1);
    expect(card.verified).toBe(true);
    expect(card.stages.map((s) => [s.attempt, s.outcome])).toEqual([
      [0, 'repair'],
      [1, 'accepted'],
    ]);
  });

  it('reports wrong arithmetic it may not correct, and keeps the answer', async () => {
    const { h, turn } = await ready();
    // Speed mode allows no corrections.
    h.engine.scripts.push({ tokens: ['17 * 23 = 381, so 385.'] });
    const events = await turn({ text: 'Calculate 17 * 23 + 4', mode: 'speed' });
    expect(types(events)).toEqual(['user', 'plan', 'loading', 'stage', 'text', 'check', 'check', 'done']);
    const card = (events.at(-1) as Done).message!.route!;
    expect(card.planned[0]).toMatchObject({ strategy: 'direct', repairs: 0 });
    expect(card.verified).toBe(false);
    expect(card.stages[0]).toMatchObject({ outcome: 'best_available', checks: [{ name: 'complete', passed: true }, { name: 'arithmetic', passed: false, detail: '17 * 23 is 391, not 381' }] });
    expect(h.engine.requests[0]!.tools).toBeUndefined();
  });

  it('reads a short follow-up as the same kind of task as the turn before', async () => {
    const { h, turn } = await ready();
    h.engine.scripts.push({ tokens: [], toolCalls: [{ name: 'calculator', arguments: '{"expression": "3 * 4 + 2 + 1.5"}' }] }, { tokens: ['That is 15.5 dollars.'] });
    const first = await turn({ text: 'I bought 3 notebooks at $4 each, a pen for $2 and a ruler for $1.50. How much did I spend in total?' });
    expect((first[1] as Extract<TurnEvent, { type: 'plan' }>).card.kind).toBe('math');
    h.engine.scripts.push({ tokens: ['Yes.'] });
    const events = await turn({ text: 'and with tax?' });
    const plan = (events[1] as Extract<TurnEvent, { type: 'plan' }>).card;
    expect(plan.kind).toBe('math');
    expect(plan.signals).toEqual(['short follow-up to the previous task']);
  });

  it('marks an answer cut off at the length limit as not verified', async () => {
    const { h, turn } = await ready();
    h.engine.scripts.push({ tokens: ['A', ' long', ' answer'], finish: 'length' });
    const events = await turn({ text: 'Write an essay.' });
    const card = (events.at(-1) as Done).message!.route!;
    expect(card.verified).toBe(false);
    expect(card.stages[0]).toMatchObject({ outcome: 'best_available', checks: [{ name: 'complete', passed: false, detail: 'the answer was cut off at the length limit' }] });
  });

  it('answers the last message again, and answers an edited message', async () => {
    const { h, conversation, turn } = await ready();
    await turn({ text: 'First question' });
    h.engine.scripts.push({ tokens: ['Second', ' try'] });
    const again = await turn({ regenerate: true, text: '' });
    expect(types(again)[0]).toBe('user');
    expect((again[0] as Extract<TurnEvent, { type: 'user' }>).message.seq).toBe(1);
    let detail = (await h.call<ConversationDetail>(`/api/conversations/${conversation.id}`)).body;
    expect(detail.messages.map((m) => [m.seq, m.role, m.content])).toEqual([
      [1, 'user', 'First question'],
      [2, 'assistant', 'Second try'],
    ]);

    await turn({ text: 'Edited question', edit_seq: 1 });
    detail = (await h.call<ConversationDetail>(`/api/conversations/${conversation.id}`)).body;
    expect(detail.messages.map((m) => [m.seq, m.role, m.content])).toEqual([
      [1, 'user', 'Edited question'],
      [2, 'assistant', 'Hello there.'],
    ]);
    // The title came from the first message and stays.
    expect(detail.conversation.title).toBe('First question');

    const notMine = await turn({ text: 'x', edit_seq: 2 });
    expect(notMine).toEqual([{ type: 'error', code: 'invalid', message: 'Only your own messages can be edited.' }]);
    expect(await turn({ text: '   ' })).toEqual([{ type: 'error', code: 'invalid', message: 'Write a message first.' }]);
    expect(await turn({ text: 'With a file', attachments: ['doc_1'] })).toEqual([{ type: 'error', code: 'invalid', message: 'Files cannot be attached in the web app yet.' }]);
  });

  it('explains when no model is installed, when the pinned model is missing, and that the coding assistant needs the desktop', async () => {
    const h = withModel();
    const conversation = await newConversation(h);
    const none = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Hello?' });
    expect(types(none)).toEqual(['user', 'error']);
    expect(none[1]).toEqual({ type: 'error', code: 'no_model', message: 'No model is installed on this device yet. Open Models and install one first.' });

    await h.installAndWait('small');
    const pinned = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Hello?', model: 'other' });
    expect((pinned.at(-1) as Failed).code).toBe('not_found');
    const agent = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Fix the bug', agent: true });
    expect(types(agent)).toEqual(['user', 'error']);
    expect((agent[1] as Failed).message).toBe('The coding assistant works in the desktop app, which can open a project folder.');
    expect((await h.call(`/api/conversations/cnv_missing/turn`, 'POST', { text: 'Hi' })).status).toBe(404);
  });

  it('chooses the model by mode and memory: speed the smallest, balanced the largest that fits comfortably', async () => {
    const bigBytes = bytesOf(4000, 21);
    const big = catalogModel('big', bigBytes);
    const h = harness({ models: [SMALL_MODEL, big], served: { [SMALL_MODEL.url]: { bytes: SMALL }, [big.url]: { bytes: bigBytes } } });
    await h.installAndWait('small');
    await h.installAndWait('big');
    const conversation = await newConversation(h);
    const balanced = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Hi' });
    expect((balanced.at(-1) as Done).message!.route!.answered_by!.model_id).toBe('big');
    expect((balanced[1] as Extract<TurnEvent, { type: 'plan' }>).card.notes[0]).toBe('Balanced mode uses the largest installed model that fits comfortably in memory.');
    const speed = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Quick', mode: 'speed' });
    expect((speed.at(-1) as Done).message!.route!.answered_by!.model_id).toBe('small');
    // Switching models unloads the other one first.
    expect(h.engine.loads.map((l) => l.modelId)).toEqual(['big', 'small']);
    const pinned = await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Pinned', model: 'big', mode: 'speed' });
    expect((pinned.at(-1) as Done).message!.route!.answered_by!.model_id).toBe('big');
  });

  it('records the speed seen in real answers', async () => {
    const { h, turn } = await ready();
    h.engine.scripts.push({ tokens: 'one two three four five six seven eight nine'.split(' ').map((w) => `${w} `) });
    await turn({ text: 'Count to nine.' });
    const view = (await h.call<ModelView[]>('/api/models')).body[0]!;
    expect(view.speed).toMatchObject({ model_id: 'small', gen_tps: 12.5, prompt_tps: 200, load_ms: 120, samples: 1 });
    expect(view.measured_here).toBe(true);
    expect(view.assessment).toMatchObject({ est_tps: 12.5, tps_is_measured: true });
  });

  it('finds messages and exports a conversation as Markdown', async () => {
    const { h, conversation, turn } = await ready();
    h.engine.scripts.push({ tokens: ['The capital of France is Paris.'] });
    await turn({ text: 'What is the capital of France?' });
    const hits = (await h.call<SearchHit[]>('/api/search?q=paris')).body;
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ conversation_id: conversation.id, role: 'assistant', conversation_title: 'What is the capital of France?' });
    expect(hits[0]!.snippet).toContain('[Paris.]');
    expect((await h.call<SearchHit[]>('/api/search?q=capital%20france')).body).toHaveLength(2);
    expect((await h.call<SearchHit[]>('/api/search?q=london')).body).toEqual([]);

    const exported = await h.api.handle(`/api/conversations/${conversation.id}/export?format=markdown`);
    expect(exported.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(exported.headers.get('content-disposition')).toBe('attachment; filename="What-is-the-capital-of-France.md"');
    expect(await exported.text()).toBe(
      '# What is the capital of France?\n\n*Exported from Waystone on 16 December 2026. Every answer was generated on the device.*\n\n## You\n\nWhat is the capital of France?\n\n## Waystone (Pebble Lite · Qwen/Qwen3.5-0.8B)\n\nThe capital of France is Paris.\n',
    );
    const capsule = await h.call<ApiErrorBody>(`/api/conversations/${conversation.id}/export?format=capsule`);
    expect(capsule.status).toBe(400);
  });
});

describe('local API: privacy', () => {
  it('says exactly what is stored and what leaves the device', async () => {
    const h = harness();
    const privacy = (await h.call<Privacy>('/api/privacy')).body;
    expect(privacy.statement).toEqual([
      'Every answer is generated on this device, inside this browser. You have not added a service (Models, Services you add), so nothing you write leaves this device.',
      'This app talks only to the site it came from (https://app.example), which serves the app and its updates, and to Hugging Face (huggingface.co) only when you look up or install a model. Hugging Face may send the file from its own download servers. Each download is listed here.',
      'There is no account, no analytics, no telemetry, no crash reporting and no third-party CDN: the app, its fonts and the llama.cpp engine all come from that same site.',
      "Conversations, memories, projects and settings are kept in this browser's IndexedDB, and models in its private file system, for https://app.example only. Nothing is synced to another device.",
    ]);
    expect(privacy.egress).toEqual([]);
  });

  it('erases conversations, projects, memories and logs, but keeps models and settings', async () => {
    const h = withModel();
    await h.installAndWait('small');
    await h.call('/api/settings', 'PATCH', { mode: 'speed' });
    await h.call('/api/projects', 'POST', { name: 'Trip' });
    await h.call('/api/memory', 'POST', { text: 'Remember me.' });
    const conversation = await newConversation(h);
    await h.stream<TurnEvent>(`/api/conversations/${conversation.id}/turn`, { text: 'Hello' });

    const refused = await h.call<ApiErrorBody>('/api/privacy/erase', 'POST', { confirm: 'yes' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe('To delete everything, send {"confirm": "erase"}.');
    expect((await h.call('/api/privacy/erase', 'POST', { confirm: 'erase' })).body).toEqual({ ok: true });

    expect((await h.call('/api/conversations')).body).toEqual([]);
    expect((await h.call('/api/projects')).body).toEqual([]);
    expect((await h.call('/api/memory')).body).toEqual([]);
    expect((await h.call('/api/search?q=hello')).body).toEqual([]);
    const privacy = (await h.call<Privacy>('/api/privacy')).body;
    expect(privacy.egress).toEqual([]);
    expect(privacy.audit.map((a) => a.kind)).toEqual(['erase']);
    expect((await h.call<ModelView[]>('/api/models')).body[0]!.installed).toBe(true);
    expect((await h.call<Settings>('/api/settings')).body.mode).toBe('speed');
  });
});
