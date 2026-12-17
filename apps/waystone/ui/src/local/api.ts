// The Waystone API, answered inside the browser. Same routes, bodies, status codes and event
// streams as the desktop server (docs/API.md), so the interface runs unchanged on a phone.
// Routes that need the desktop (folders, code execution, calibration, documents) answer as
// "not in this build", which the interface already knows how to show.

import type { AppEvent, Capabilities, Conversation, CustomApi, Hardware, Privacy, Status, Studio, TurnEvent, TurnRequest } from '../api/types';
import { answer } from './answer';
import type { WebCatalog } from './catalog';
import type { Db } from './db';
import { memoryBudget, type DeviceInfo } from './device';
import { contextFor, type Engine, type LoadedModel } from './engine';
import { EventBus } from './events';
import type { ModelFiles } from './files';
import { ApiFailure, attachment, eventStream, failure, json, ok, toFailure } from './http';
import { ModelManager } from './models';
import { RemoteApis, isApiId } from './remote';
import { exportMarkdown } from './prompt';
import { MemoryMarks, Queue, Runtime, type LoadMarks } from './runtime';
import { LocalStore } from './store';

export interface LocalApiDeps {
  db: Db;
  files: ModelFiles;
  engine: () => Promise<Engine>;
  catalog: () => Promise<WebCatalog>;
  device: () => DeviceInfo;
  /** The site the app was served from: the only origin besides Hugging Face it talks to. */
  origin: string;
  version: string;
  /** The engine as shown in Status, e.g. "llama.cpp in WebAssembly (wllama 4.1.0)": what is loaded, if anything. */
  runtimeLabel: (loaded: LoadedModel | null) => string;
  storage?: () => Promise<{ quota: number | null; usage: number | null; persisted: boolean | null }>;
  /** The page died while this model was loading (most likely the system ending a tab that used too much memory). */
  onCrash?: (model: { id: string; name: string }) => void;
  marks?: LoadMarks;
  now?: () => number;
  today?: () => Date;
}

export const WEB_CAPABILITIES: Capabilities = {
  platform: 'web',
  workspaces: false,
  run_code: false,
  calibration: false,
  measure: false,
  documents: false,
  import_model: false,
  capsules: false,
  embeddings: false,
  custom_models: true,
  custom_apis: true,
};

type Handler = (match: RegExpExecArray, request: ParsedRequest) => Promise<Response> | Response;

interface ParsedRequest {
  method: string;
  query: URLSearchParams;
  body: unknown;
  signal: AbortSignal | undefined;
}

const STUDIOS: Studio[] = ['chat', 'code', 'research', 'create'];

export class LocalApi {
  readonly store: LocalStore;
  readonly bus = new EventBus();
  readonly runtime: Runtime;
  readonly models: ModelManager;
  readonly apis: RemoteApis;
  private readonly turns = new Map<string, AbortController>();
  private readonly queue = new Queue();
  private readonly routes: [string, RegExp, Handler][];
  private readonly ready: Promise<void>;
  private readonly now: () => number;

  constructor(private readonly deps: LocalApiDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.store = new LocalStore(deps.db, { now: this.now });
    const marks = deps.marks ?? new MemoryMarks();
    this.runtime = new Runtime({ engine: deps.engine, files: deps.files, store: this.store, bus: this.bus, marks, now: this.now });
    this.models = new ModelManager({
      store: this.store,
      files: deps.files,
      bus: this.bus,
      runtime: this.runtime,
      catalog: deps.catalog,
      budget: () => this.budget(),
      storage: deps.storage,
      origin: deps.origin,
      now: this.now,
    });
    this.apis = new RemoteApis(this.store, this.now);
    this.routes = this.table();
    this.ready = this.start(marks);
  }

  private async start(marks: LoadMarks): Promise<void> {
    // The page went away while a model was loading, without closing normally: on a phone that
    // is the system ending a tab that asked for too much memory.
    const stale = marks.stale();
    if (stale) {
      marks.end();
      await this.models.markCrashed(stale, true);
      await this.store.logAudit('model', `The browser closed Waystone while it was loading ${stale}; it will not be chosen automatically on this device.`, 'automatic');
      const entry = await this.models.entry(stale);
      this.deps.onCrash?.({ id: stale, name: entry?.name ?? stale });
    }
  }

  async budget() {
    return memoryBudget(this.deps.device(), await this.store.settings());
  }

  /** Answer one request the way the desktop server would. */
  async handle(path: string, init: RequestInit = {}): Promise<Response> {
    await this.ready;
    const url = new URL(path, 'http://waystone.local');
    const method = (init.method ?? 'GET').toUpperCase();
    let body: unknown = undefined;
    if (typeof init.body === 'string' && init.body !== '') {
      try {
        body = JSON.parse(init.body);
      } catch {
        return failure(ApiFailure.invalid('The request body is not valid JSON.'));
      }
    } else if (init.body !== undefined && init.body !== null) {
      // Uploads (multipart) need the desktop's document library.
      return failure(ApiFailure.unavailable());
    }
    const request: ParsedRequest = { method, query: url.searchParams, body, signal: init.signal ?? undefined };
    let pathMatched = false;
    for (const [routeMethod, pattern, handler] of this.routes) {
      const match = pattern.exec(url.pathname);
      if (!match) continue;
      pathMatched = true;
      if (routeMethod !== method) continue;
      try {
        return await handler(match, request);
      } catch (error) {
        return failure(toFailure(error));
      }
    }
    return pathMatched ? new Response('Method not allowed', { status: 405 }) : failure(ApiFailure.unavailable());
  }

  private table(): [string, RegExp, Handler][] {
    const id = '([^/]+)';
    const r = (pattern: string) => new RegExp(`^${pattern}$`);
    const param = (match: RegExpExecArray, i = 1) => decodeURIComponent(match[i]!);
    const none = () => failure(ApiFailure.unavailable());
    const empty = () => json([]);
    return [
      // status, settings, events
      ['GET', r('/api/status'), () => this.status().then((status) => json(status))],
      ['GET', r('/api/settings'), async () => json(await this.store.settings())],
      ['PATCH', r('/api/settings'), (_m, req) => this.patchSettings(req.body)],
      ['GET', r('/api/events'), (_m, req) => this.events(req.signal)],

      // models
      ['GET', r('/api/models'), async () => json(await this.models.views())],
      ['POST', r('/api/models/import'), none],
      ['POST', r('/api/models/custom/find'), async (_m, req) => json(await this.models.findCustom(String((req.body as { link?: unknown } | undefined)?.link ?? '')))],
      ['POST', r('/api/models/custom'), (_m, req) => this.addCustomModel(req.body)],
      ['GET', r('/api/apis'), async () => json(await this.apis.list())],
      ['POST', r('/api/apis'), async (_m, req) => (await this.apis.add(req.body).then((api) => (this.bus.emit({ type: 'models_changed' }), json(api, 201))))],
      ['DELETE', r(`/api/apis/${id}`), async (m) => (await this.apis.remove(param(m)), this.bus.emit({ type: 'models_changed' }), ok())],
      ['POST', r(`/api/models/${id}/install`), async (m) => (await this.models.install(param(m)), json({ ok: true }, 202))],
      ['POST', r(`/api/models/${id}/cancel`), (m) => (this.models.cancel(param(m)), ok())],
      ['POST', r(`/api/models/${id}/load`), (m) => this.load(param(m))],
      ['POST', r(`/api/models/${id}/unload`), async (m) => json({ ok: true, unloaded: this.runtime.loadedId() === param(m) ? await this.runtime.unload() : false })],
      ['POST', r(`/api/models/${id}/measure`), none],
      ['POST', r(`/api/models/${id}/calibrate`), none],
      ['DELETE', r(`/api/models/${id}/calibrate`), none],
      ['DELETE', r(`/api/models/${id}`), async (m) => (await this.models.remove(param(m)), ok())],
      ['GET', r('/api/calibration'), empty],

      // projects
      ['GET', r('/api/projects'), async () => json(await this.store.listProjects())],
      ['POST', r('/api/projects'), (_m, req) => this.createProject(req.body)],
      ['PATCH', r(`/api/projects/${id}`), (m, req) => this.updateProject(param(m), req.body)],
      ['DELETE', r(`/api/projects/${id}`), async (m) => (await this.store.deleteProject(param(m)), ok())],

      // conversations
      ['GET', r('/api/conversations'), (_m, req) => this.listConversations(req.query)],
      ['POST', r('/api/conversations'), (_m, req) => this.createConversation(req.body)],
      ['POST', r('/api/conversations/import'), none],
      ['GET', r(`/api/conversations/${id}`), (m) => this.conversationDetail(param(m))],
      ['PATCH', r(`/api/conversations/${id}`), (m, req) => this.updateConversation(param(m), req.body)],
      ['DELETE', r(`/api/conversations/${id}`), (m) => this.deleteConversation(param(m))],
      ['POST', r(`/api/conversations/${id}/turn`), (m, req) => this.turn(param(m), req.body)],
      ['POST', r(`/api/conversations/${id}/stop`), (m) => json({ ok: true, stopped: this.stop(param(m)) })],
      ['GET', r(`/api/conversations/${id}/export`), (m, req) => this.export(param(m), req.query)],
      ['GET', r('/api/search'), async (_m, req) => json(await this.store.search(req.query.get('q') ?? '', Math.min(Number(req.query.get('limit') ?? 40) || 40, 200)))],

      // memory
      ['GET', r('/api/memory'), async () => json(await this.store.listMemory())],
      ['POST', r('/api/memory'), (_m, req) => this.addMemory(req.body)],
      ['DELETE', r('/api/memory'), async () => this.clearMemory()],
      ['PATCH', r(`/api/memory/${id}`), (m, req) => this.updateMemory(param(m), req.body)],
      ['DELETE', r(`/api/memory/${id}`), async (m) => (await this.store.deleteMemory(param(m)), ok())],

      // what needs the desktop app: empty lists where the interface lists, "not in this build" otherwise
      ['GET', r('/api/documents'), empty],
      ['POST', r('/api/documents'), none],
      ['GET', r(`/api/documents/${id}`), none],
      ['DELETE', r(`/api/documents/${id}`), none],
      ['POST', r('/api/retrieve'), none],
      ['GET', r('/api/workspaces'), empty],
      ['POST', r('/api/workspaces'), none],
      ['GET', r('/api/approvals'), empty],

      // privacy
      ['GET', r('/api/privacy'), () => this.privacy()],
      ['POST', r('/api/privacy/erase'), (_m, req) => this.erase(req.body)],
    ];
  }

  // ---- status, settings, events ----

  async status(): Promise<Status> {
    const settings = await this.store.settings();
    const device = this.deps.device();
    const budget = memoryBudget(device, settings);
    const storage = this.deps.storage ? await this.deps.storage() : { quota: null, usage: null, persisted: null };
    const installed = (await this.store.installedModels()).filter((m) => m.entry.role === 'chat').length;
    const hardware: Hardware = {
      os: device.os,
      os_version: device.osVersion,
      arch: 'wasm32',
      cpu_brand: `${device.browser} on ${device.os}`,
      physical_cores: device.cores,
      logical_cores: device.cores,
      simd: device.compat ? ['wasm-simd128'] : ['wasm-simd128', 'wasm-relaxed-simd'],
      ram_total_mb: device.deviceMemoryGb ? Math.round(device.deviceMemoryGb * 1024) : 0,
      ram_available_mb: budget.mb,
      gpus: [],
      battery: null,
      disk_free_mb: storage.quota !== null && storage.usage !== null ? Math.max(0, Math.floor((storage.quota - storage.usage) / (1024 * 1024))) : 0,
      mem_bandwidth_gibs: 0,
      class: device.deviceClass,
    };
    return {
      version: this.deps.version,
      hardware,
      engine: { found: true, path: 'Built into this app (WebAssembly)', runtime: this.deps.runtimeLabel(this.runtime.details()) },
      sandbox: { isolation: 'none', description: 'Code is not run in the web app.', runs_code: false },
      offline: settings.offline,
      loaded: this.runtime.info(),
      installed,
      embeddings: false,
      recommended_tier: 'pebble',
      data_dir: `This browser's storage for ${this.deps.origin}`,
      models_dir: 'This browser\u2019s private file system for this site',
      busy: [...this.turns.keys()],
      settings,
      capabilities: WEB_CAPABILITIES,
    };
  }

  private async patchSettings(patch: unknown): Promise<Response> {
    const { settings, before } = await this.store.updateSettings(patch);
    if (JSON.stringify(settings) !== JSON.stringify(before)) {
      if (before.offline !== settings.offline) {
        await this.store.logAudit('offline', settings.offline ? 'Offline mode turned on: no model is downloaded and Waystone does not check for app updates itself.' : 'Offline mode turned off: model downloads are possible again.', 'user');
        if (settings.offline) for (const id of this.models.busyDownloads()) this.models.cancel(id);
      }
      // Engine options are fixed when a model is loaded: reload it with the new ones on next use.
      if ((before.threads !== settings.threads || before.use_gpu !== settings.use_gpu || before.ctx_tokens !== settings.ctx_tokens) && this.turns.size === 0) {
        await this.runtime.unload('settings');
      }
      this.bus.emit({ type: 'settings_changed' });
    }
    return json(settings);
  }

  private events(signal: AbortSignal | undefined): Response {
    let unsubscribe = () => {};
    const stream = eventStream<AppEvent>(() => unsubscribe());
    unsubscribe = this.bus.subscribe((event) => stream.send(event));
    signal?.addEventListener('abort', () => {
      unsubscribe();
      stream.close();
    });
    return stream.response;
  }

  private async load(id: string): Promise<Response> {
    const model = await this.store.installedModel(id);
    if (!model) throw ApiFailure.notFound('That model is not installed.');
    const settings = await this.store.settings();
    const budget = await this.budget();
    const options = { ctx: contextFor(model.entry, budget, settings.ctx_tokens), threads: settings.threads, useGpu: settings.use_gpu };
    await this.queue.run(async () => {
      try {
        await this.runtime.ensure(model, options);
      } catch (error) {
        throw ApiFailure.engine(`${model.entry.name} could not be loaded in this browser (${error instanceof Error ? error.message : String(error)}).`);
      }
    });
    // Loaded by hand and it worked: it is not too big after all.
    await this.models.markCrashed(id, false);
    this.runtime.scheduleIdle(settings.idle_unload_minutes);
    return json(this.runtime.info()[0]);
  }

  // ---- projects ----

  private async createProject(body: unknown): Promise<Response> {
    const b = (body ?? {}) as { name?: unknown; instructions?: unknown };
    const name = typeof b.name === 'string' ? b.name : '';
    if (!name.trim()) throw ApiFailure.invalid('A project needs a name.');
    return json(await this.store.createProject(name, typeof b.instructions === 'string' ? b.instructions : ''), 201);
  }

  private async updateProject(projectId: string, body: unknown): Promise<Response> {
    const b = (body ?? {}) as { name?: unknown; instructions?: unknown };
    if (typeof b.name === 'string' && !b.name.trim()) throw ApiFailure.invalid('A project needs a name.');
    return json(await this.store.updateProject(projectId, typeof b.name === 'string' ? b.name : undefined, typeof b.instructions === 'string' ? b.instructions : undefined));
  }

  // ---- conversations ----

  private async listConversations(query: URLSearchParams): Promise<Response> {
    const limit = query.get('limit');
    return json(await this.store.listConversations({ project: query.get('project'), studio: query.get('studio'), limit: limit ? Number(limit) || 200 : 200 }));
  }

  private async createConversation(body: unknown): Promise<Response> {
    const b = (body ?? {}) as { studio?: unknown; project_id?: unknown; title?: unknown; workspace_id?: unknown };
    const studio = (typeof b.studio === 'string' ? b.studio : 'chat') as Studio;
    if (!STUDIOS.includes(studio)) throw ApiFailure.invalid('The studio must be chat, code, research or create.');
    const projectId = typeof b.project_id === 'string' ? b.project_id : null;
    if (projectId) await this.store.getProject(projectId);
    if (typeof b.workspace_id === 'string') throw ApiFailure.invalid('Project folders are only available in the desktop app.');
    return json(await this.store.createConversation(projectId, studio, typeof b.title === 'string' ? b.title : ''), 201);
  }

  private async conversationDetail(conversationId: string): Promise<Response> {
    const conversation = await this.store.getConversation(conversationId);
    const messages = await this.store.listMessages(conversationId);
    return json({ conversation, messages, attachments: [], busy: this.turns.has(conversationId) });
  }

  private async updateConversation(conversationId: string, body: unknown): Promise<Response> {
    const b = (body ?? {}) as Record<string, unknown>;
    const conversation: Conversation = await this.store.getConversation(conversationId);
    if ('title' in b && b.title !== undefined) {
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      if (!title) throw ApiFailure.invalid('A conversation needs a title.');
      conversation.title = [...title].slice(0, 200).join('');
    }
    if ('mode' in b && b.mode !== undefined) {
      if (b.mode !== null && b.mode !== 'speed' && b.mode !== 'balanced' && b.mode !== 'max') throw ApiFailure.invalid('The mode must be speed, balanced or max.');
      conversation.mode = b.mode as Conversation['mode'];
    }
    if ('pinned_model' in b && b.pinned_model !== undefined) {
      if (b.pinned_model !== null) {
        const modelId = String(b.pinned_model);
        if (isApiId(modelId) ? !(await this.apis.get(modelId)) : !(await this.store.installedModel(modelId))) throw ApiFailure.notFound(`The model "${modelId}" is not installed.`);
        conversation.pinned_model = modelId;
      } else {
        conversation.pinned_model = null;
      }
    }
    if ('project_id' in b && b.project_id !== undefined) {
      if (b.project_id !== null) await this.store.getProject(String(b.project_id));
      conversation.project_id = b.project_id === null ? null : String(b.project_id);
    }
    if ('workspace_id' in b && b.workspace_id !== undefined && b.workspace_id !== null) throw ApiFailure.invalid('Project folders are only available in the desktop app.');
    const saved = await this.store.saveConversation(conversation);
    this.bus.emit({ type: 'conversation_changed', id: conversationId });
    return json(saved);
  }

  private async deleteConversation(conversationId: string): Promise<Response> {
    this.stop(conversationId);
    await this.store.deleteConversation(conversationId);
    return ok();
  }

  private stop(conversationId: string): boolean {
    const controller = this.turns.get(conversationId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  private async turn(conversationId: string, body: unknown): Promise<Response> {
    await this.store.getConversation(conversationId);
    const request = (body ?? {}) as TurnRequest;
    if (this.turns.has(conversationId)) throw new ApiFailure(409, 'busy', 'Waystone is still answering in this conversation. Stop it or wait for it to finish.');
    const controller = new AbortController();
    this.turns.set(conversationId, controller);
    const stream = eventStream<TurnEvent>();
    void answer(
      {
        store: this.store,
        runtime: this.runtime,
        models: this.models,
        apis: this.apis,
        budget: () => this.budget(),
        today: this.deps.today ?? (() => new Date()),
        now: this.now,
        exclusive: (task) => this.queue.run(task),
      },
      conversationId,
      request,
      (event) => stream.send(event),
      controller.signal,
    ).finally(() => {
      if (this.turns.get(conversationId) === controller) this.turns.delete(conversationId);
      stream.close();
      this.bus.emit({ type: 'conversation_changed', id: conversationId });
    });
    return stream.response;
  }

  private async export(conversationId: string, query: URLSearchParams): Promise<Response> {
    const conversation = await this.store.getConversation(conversationId);
    const format = query.get('format') ?? 'markdown';
    if (format === 'capsule') throw ApiFailure.invalid('Waypoint capsules are exported from the desktop app. Export as Markdown here.');
    if (format !== 'markdown') throw ApiFailure.invalid('The format must be markdown or capsule.');
    const today = (this.deps.today ?? (() => new Date()))();
    return attachment(conversation.title, 'text/markdown; charset=utf-8', 'md', exportMarkdown(conversation.title, await this.store.listMessages(conversationId), today));
  }

  // ---- memory ----

  private async addMemory(body: unknown): Promise<Response> {
    const b = (body ?? {}) as { text?: unknown; project_id?: unknown };
    const text = typeof b.text === 'string' ? b.text : '';
    return json(await this.store.addMemory(typeof b.project_id === 'string' ? b.project_id : null, text, 'user'), 201);
  }

  private async updateMemory(memoryId: string, body: unknown): Promise<Response> {
    const b = (body ?? {}) as { text?: unknown; enabled?: unknown };
    await this.store.updateMemory(memoryId, typeof b.text === 'string' ? b.text : undefined, typeof b.enabled === 'boolean' ? b.enabled : undefined);
    return ok();
  }

  private async clearMemory(): Promise<Response> {
    const deleted = await this.store.clearMemory();
    await this.store.logAudit('memory', `All ${deleted} saved memories were deleted.`, 'user');
    return json({ ok: true, deleted });
  }

  // ---- privacy ----

  privacyStatement(apis: CustomApi[] = []): string[] {
    const origin = this.deps.origin;
    return [
      apis.length === 0
        ? 'Every answer is generated on this device, inside this browser. You have not added a service (Models, Services you add), so nothing you write leaves this device.'
        : `Answers are generated on this device, except in a conversation you set to use a service you added: ${apis.map((a) => `${a.name} (${a.host})`).join(', ')}. Those conversations send their messages to that service; saved memory is never sent. Each request is listed here.`,
      `This app talks only to the site it came from (${origin}), which serves the app and its updates, and to Hugging Face (huggingface.co) only when you look up or install a model. Hugging Face may send the file from its own download servers. Each download is listed here.`,
      'There is no account, no analytics, no telemetry, no crash reporting and no third-party CDN: the app, its fonts and the llama.cpp engine all come from that same site.',
      `Conversations, memories, projects and settings are kept in this browser's IndexedDB, and models in its private file system, for ${origin} only. Nothing is synced to another device.`,
    ];
  }

  private async privacy(): Promise<Response> {
    const settings = await this.store.settings();
    const report: Privacy = { offline: settings.offline, egress: await this.store.egress(), audit: await this.store.audit(), statement: this.privacyStatement(await this.apis.list()) };
    return json(report);
  }

  private async addCustomModel(body: unknown): Promise<Response> {
    const b = (body ?? {}) as { repo?: unknown; revision?: unknown; file?: unknown };
    if (typeof b.repo !== 'string' || typeof b.revision !== 'string' || typeof b.file !== 'string') throw ApiFailure.invalid('Send the repository, the commit and the file name from the list.');
    const id = await this.models.addCustom(b.repo, b.revision, b.file);
    return json({ id }, 202);
  }

  private async erase(body: unknown): Promise<Response> {
    if (!body || (body as { confirm?: unknown }).confirm !== 'erase') throw ApiFailure.invalid('To delete everything, send {"confirm": "erase"}.');
    for (const id of [...this.turns.keys()]) this.stop(id);
    await this.store.eraseUserData();
    await this.apis.clear();
    this.bus.emit({ type: 'models_changed' });
    return ok();
  }
}
