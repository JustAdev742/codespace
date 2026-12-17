// Conversations, projects, memory, settings and the two ledgers, with the same rules and
// messages as the desktop store (crates/core/src/store.rs), kept in a Db.

import type { AuditRow, Conversation, EgressRow, MemoryItem, Message, Project, RouteCard, SearchHit, Settings, Speed, ToolCall } from '../api/types';
import type { Checkpoint } from './download';
import type { Db, WriteOp } from './db';
import type { WebCatalogModel } from './catalog';
import { ApiFailure } from './http';

export const DEFAULT_SETTINGS: Settings = {
  mode: 'balanced',
  offline: false,
  memory_enabled: true,
  ctx_tokens: null,
  model_memory_mb: null,
  threads: null,
  use_gpu: true,
  idle_unload_minutes: 10,
  battery_aware: true,
  run_checks: true,
  show_reasoning: false,
  theme: 'system',
  onboarded: false,
};

export const NEW_TITLE = 'New conversation';
const MAX_MEMORY_CHARS = 2000;

/** A model file that is on this device and passed its SHA-256 check. */
export interface InstalledModel {
  id: string;
  /** The catalog entry as it was when the file was installed. */
  entry: WebCatalogModel;
  /** Where the file is, inside the origin private file system. */
  path: string;
  bytes: number;
  sha256: string;
  installed_at: number;
}

export interface NewMessage {
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  attachments?: string[];
  route?: RouteCard | null;
  tool_calls?: ToolCall[];
}

export interface Clock {
  now(): number;
}

function randomHex(digits: number): string {
  const bytes = new Uint8Array(Math.ceil(digits / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, digits);
}

/** The desktop's id scheme: a prefix, 12 hex digits of time and 12 random ones. */
export function newId(prefix: string, now: number): string {
  return `${prefix}_${Math.floor(now).toString(16).padStart(12, '0').slice(-12)}${randomHex(12)}`;
}

/** Search terms the way the desktop's full-text query splits them. */
export function searchTerms(text: string): string[] {
  return text
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length > 0 && ([...t].length >= 2 || /^\d+$/.test(t)))
    .slice(0, 48)
    .map((t) => t.toLowerCase());
}

function tokens(text: string): string[] {
  return text.split(/[^\p{L}\p{N}_]+/u).filter(Boolean);
}

/** A short excerpt around the first match, with matches in [brackets] like the desktop's. */
export function snippet(text: string, terms: string[], width = 14): string {
  const words = text.split(/\s+/).filter(Boolean);
  const isMatch = (word: string) => tokens(word).some((t) => terms.includes(t.toLowerCase()));
  const first = Math.max(0, words.findIndex(isMatch));
  const start = Math.max(0, Math.min(first - Math.floor(width / 3), words.length - width));
  const end = Math.min(words.length, start + width);
  const shown = words.slice(start, end).map((word) => (isMatch(word) ? `[${word}]` : word));
  return `${start > 0 ? '… ' : ''}${shown.join(' ')}${end < words.length ? ' …' : ''}`;
}

export class LocalStore {
  private last = 0;

  constructor(
    readonly db: Db,
    private readonly clock: Clock = { now: () => Date.now() },
  ) {}

  /** Milliseconds, never the same twice: two items made in one millisecond still list in the order they were made. */
  now(): number {
    this.last = Math.max(Math.floor(this.clock.now()), this.last + 1);
    return this.last;
  }

  // ---- settings ----

  async settings(): Promise<Settings> {
    const row = await this.db.get<{ key: string; value: Partial<Settings> }>('meta', 'settings');
    return { ...DEFAULT_SETTINGS, ...(row?.value ?? {}) };
  }

  /** Apply a partial update with the desktop's rules. Returns the settings and whether they changed. */
  async updateSettings(patch: unknown): Promise<{ settings: Settings; before: Settings }> {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw ApiFailure.invalid('Settings must be sent as an object.');
    const before = await this.settings();
    const next: Record<string, unknown> = { ...before };
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULT_SETTINGS)) throw ApiFailure.invalid(`There is no setting called "${key}".`);
      next[key] = value;
    }
    const settings = validateSettings(next);
    if (JSON.stringify(settings) !== JSON.stringify(before)) await this.db.put('meta', { key: 'settings', value: settings });
    return { settings, before };
  }

  // ---- projects ----

  async listProjects(): Promise<Project[]> {
    return (await this.db.all<Project>('projects')).sort((a, b) => b.updated_at - a.updated_at);
  }

  async getProject(id: string): Promise<Project> {
    const project = await this.db.get<Project>('projects', id);
    if (!project) throw ApiFailure.notFound('That project no longer exists.');
    return project;
  }

  async createProject(name: string, instructions: string): Promise<Project> {
    const trimmed = name.trim();
    if (!trimmed) throw ApiFailure.invalid('A project needs a name.');
    const now = this.now();
    const project: Project = { id: newId('prj', now), name: trimmed, instructions, created_at: now, updated_at: now };
    await this.db.put('projects', project);
    return project;
  }

  async updateProject(id: string, name: string | undefined, instructions: string | undefined): Promise<Project> {
    const project = await this.getProject(id);
    if (name !== undefined && name.trim()) project.name = name.trim();
    if (instructions !== undefined) project.instructions = instructions;
    project.updated_at = this.now();
    await this.db.put('projects', project);
    return project;
  }

  /** Its conversations stay, without a project; its memories go (as on the desktop). */
  async deleteProject(id: string): Promise<void> {
    const ops: WriteOp[] = [{ type: 'delete', table: 'projects', key: id }];
    for (const conversation of await this.db.all<Conversation>('conversations')) {
      if (conversation.project_id === id) ops.push({ type: 'put', table: 'conversations', value: { ...conversation, project_id: null } });
    }
    for (const memory of await this.db.all<MemoryItem>('memory')) {
      if (memory.project_id === id) ops.push({ type: 'delete', table: 'memory', key: memory.id });
    }
    await this.db.write(ops);
  }

  // ---- conversations ----

  async listConversations(filter: { project?: string | null; studio?: string | null; limit?: number } = {}): Promise<Conversation[]> {
    const limit = Math.min(Math.max(filter.limit ?? 200, 0), 1000);
    return (await this.db.all<Conversation>('conversations'))
      .filter((c) => (filter.project ? c.project_id === filter.project : true) && (filter.studio ? c.studio === filter.studio : true))
      .sort((a, b) => b.updated_at - a.updated_at)
      .slice(0, limit);
  }

  async getConversation(id: string): Promise<Conversation> {
    const conversation = await this.db.get<Conversation>('conversations', id);
    if (!conversation) throw ApiFailure.notFound('That conversation no longer exists.');
    return conversation;
  }

  async createConversation(projectId: string | null, studio: Conversation['studio'], title: string): Promise<Conversation> {
    const now = this.now();
    const conversation: Conversation = {
      id: newId('cnv', now),
      project_id: projectId,
      title: title.trim() ? title.trim() : NEW_TITLE,
      studio,
      mode: null,
      pinned_model: null,
      workspace_id: null,
      summary: '',
      summary_upto: 0,
      created_at: now,
      updated_at: now,
    };
    await this.db.put('conversations', conversation);
    return conversation;
  }

  async saveConversation(conversation: Conversation): Promise<Conversation> {
    const saved = { ...conversation, updated_at: this.now() };
    await this.db.put('conversations', saved);
    return saved;
  }

  async deleteConversation(id: string): Promise<void> {
    const ops: WriteOp[] = [{ type: 'delete', table: 'conversations', key: id }];
    for (const message of await this.db.byIndex<Message>('messages', 'conversation_id', id)) ops.push({ type: 'delete', table: 'messages', key: message.id });
    await this.db.write(ops);
  }

  // ---- messages ----

  async listMessages(conversationId: string): Promise<Message[]> {
    return (await this.db.byIndex<Message>('messages', 'conversation_id', conversationId)).sort((a, b) => a.seq - b.seq);
  }

  async appendMessage(conversationId: string, message: NewMessage): Promise<Message> {
    const conversation = await this.getConversation(conversationId);
    const existing = await this.listMessages(conversationId);
    const now = Math.max(this.now(), existing.at(-1)?.created_at ?? 0);
    const saved: Message = {
      id: newId('msg', now),
      conversation_id: conversationId,
      seq: (existing.at(-1)?.seq ?? 0) + 1,
      role: message.role,
      content: message.content,
      reasoning: message.reasoning ?? '',
      tool_calls: message.tool_calls ?? [],
      tool_call_id: null,
      attachments: message.attachments ?? [],
      route: message.route ?? null,
      created_at: now,
    };
    await this.db.write([
      { type: 'put', table: 'messages', value: saved },
      { type: 'put', table: 'conversations', value: { ...conversation, updated_at: now } },
    ]);
    return saved;
  }

  /** Remove messages from `fromSeq` on; the rolling summary goes too if it covered them. */
  async truncateMessages(conversationId: string, fromSeq: number): Promise<number> {
    const doomed = (await this.listMessages(conversationId)).filter((m) => m.seq >= fromSeq);
    const ops: WriteOp[] = doomed.map((m) => ({ type: 'delete' as const, table: 'messages' as const, key: m.id }));
    const conversation = await this.db.get<Conversation>('conversations', conversationId);
    if (conversation && conversation.summary_upto >= fromSeq) ops.push({ type: 'put', table: 'conversations', value: { ...conversation, summary: '', summary_upto: 0 } });
    await this.db.write(ops);
    return doomed.length;
  }

  async search(query: string, limit: number): Promise<SearchHit[]> {
    const terms = searchTerms(query);
    if (terms.length === 0) return [];
    const conversations = new Map((await this.db.all<Conversation>('conversations')).map((c) => [c.id, c]));
    const hits: { hit: SearchHit; score: number }[] = [];
    for (const message of await this.db.all<Message>('messages')) {
      if (message.role !== 'user' && message.role !== 'assistant') continue;
      const conversation = conversations.get(message.conversation_id);
      if (!conversation) continue;
      const words = tokens(message.content).map((t) => t.toLowerCase());
      if (!terms.every((term) => words.includes(term))) continue;
      const score = words.filter((w) => terms.includes(w)).length;
      hits.push({
        score,
        hit: { message_id: message.id, conversation_id: message.conversation_id, conversation_title: conversation.title, role: message.role, snippet: snippet(message.content, terms), created_at: message.created_at },
      });
    }
    hits.sort((a, b) => b.score - a.score || b.hit.created_at - a.hit.created_at);
    return hits.slice(0, Math.max(0, limit)).map((h) => h.hit);
  }

  // ---- memory ----

  async listMemory(): Promise<MemoryItem[]> {
    return (await this.db.all<MemoryItem>('memory')).sort((a, b) => a.created_at - b.created_at);
  }

  /** What a conversation sees: enabled memories that are global or belong to its project. */
  async memoryFor(projectId: string | null): Promise<MemoryItem[]> {
    return (await this.listMemory()).filter((m) => m.enabled && (m.project_id === null || (projectId !== null && m.project_id === projectId)));
  }

  async addMemory(projectId: string | null, text: string, source: string): Promise<MemoryItem> {
    if ([...text].length > MAX_MEMORY_CHARS) throw ApiFailure.invalid('A memory can be at most 2,000 characters.');
    const trimmed = text.trim();
    if (!trimmed) throw ApiFailure.invalid('A memory cannot be empty.');
    if (projectId) await this.getProject(projectId);
    const now = this.now();
    const item: MemoryItem = { id: newId('mem', now), project_id: projectId, text: trimmed, source, enabled: true, created_at: now, updated_at: now };
    await this.db.put('memory', item);
    return item;
  }

  async updateMemory(id: string, text: string | undefined, enabled: boolean | undefined): Promise<void> {
    if (text !== undefined && [...text].length > MAX_MEMORY_CHARS) throw ApiFailure.invalid('A memory can be at most 2,000 characters.');
    const item = await this.db.get<MemoryItem>('memory', id);
    if (!item) throw ApiFailure.notFound('That memory no longer exists.');
    // Empty text leaves the memory as it was, as on the desktop.
    if (text !== undefined && text.trim()) item.text = text.trim();
    if (enabled !== undefined) item.enabled = enabled;
    item.updated_at = this.now();
    await this.db.put('memory', item);
  }

  async deleteMemory(id: string): Promise<void> {
    await this.db.delete('memory', id);
  }

  async clearMemory(): Promise<number> {
    const count = (await this.db.all('memory')).length;
    await this.db.clear('memory');
    return count;
  }

  // ---- installed models, speeds, download checkpoints ----

  async installedModels(): Promise<InstalledModel[]> {
    return this.db.all<InstalledModel>('models');
  }

  async installedModel(id: string): Promise<InstalledModel | undefined> {
    return this.db.get<InstalledModel>('models', id);
  }

  async saveInstalled(model: InstalledModel): Promise<void> {
    await this.db.write([
      { type: 'put', table: 'models', value: model },
      { type: 'delete', table: 'meta', key: `checkpoint:${model.id}` },
    ]);
  }

  async removeInstalled(id: string): Promise<void> {
    await this.db.write([
      { type: 'delete', table: 'models', key: id },
      { type: 'delete', table: 'speeds', key: id },
      { type: 'delete', table: 'meta', key: `checkpoint:${id}` },
    ]);
  }

  async speeds(): Promise<Speed[]> {
    return this.db.all<Speed>('speeds');
  }

  async saveSpeed(speed: Speed): Promise<void> {
    await this.db.put('speeds', speed);
  }

  async checkpoint(id: string): Promise<Checkpoint | null> {
    return (await this.db.get<{ key: string; value: Checkpoint }>('meta', `checkpoint:${id}`))?.value ?? null;
  }

  async saveCheckpoint(checkpoint: Checkpoint): Promise<void> {
    await this.db.put('meta', { key: `checkpoint:${checkpoint.modelId}`, value: checkpoint });
  }

  async dropCheckpoint(id: string): Promise<void> {
    await this.db.delete('meta', `checkpoint:${id}`);
  }

  async metaValue<T>(key: string): Promise<T | undefined> {
    return (await this.db.get<{ key: string; value: T }>('meta', key))?.value;
  }

  async setMetaValue(key: string, value: unknown): Promise<void> {
    await this.db.put('meta', { key, value });
  }

  // ---- ledgers ----

  async logEgress(row: Omit<EgressRow, 'id' | 'ts'>): Promise<void> {
    await this.db.add('egress', { ...row, ts: this.now() });
  }

  async logAudit(kind: string, summary: string, decision: string): Promise<void> {
    await this.db.add('audit', { ts: this.now(), kind, summary, decision });
  }

  async egress(limit = 200): Promise<EgressRow[]> {
    return (await this.db.all<EgressRow>('egress')).sort((a, b) => b.id - a.id).slice(0, limit);
  }

  async audit(limit = 200): Promise<AuditRow[]> {
    return (await this.db.all<AuditRow>('audit')).sort((a, b) => b.id - a.id).slice(0, limit);
  }

  /** Delete conversations, projects, memories and both ledgers. Models and settings stay. */
  async eraseUserData(): Promise<void> {
    await this.db.write(['messages', 'conversations', 'projects', 'memory', 'egress', 'audit'].map((table) => ({ type: 'clear' as const, table: table as WriteOp['table'] })));
    await this.logAudit('erase', 'All conversations, memories and logs were deleted.', 'user');
  }
}

function invalidValue(key: string, expected: string): ApiFailure {
  return ApiFailure.invalid(`That value is not valid for the setting: ${key} must be ${expected}.`);
}

function optionalInt(value: unknown, key: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw invalidValue(key, 'a whole number or null');
  return value;
}

export function validateSettings(raw: Record<string, unknown>): Settings {
  const bool = (key: keyof Settings): boolean => {
    const value = raw[key];
    if (typeof value !== 'boolean') throw invalidValue(key, 'true or false');
    return value;
  };
  const mode = raw.mode;
  if (mode !== 'speed' && mode !== 'balanced' && mode !== 'max') throw invalidValue('mode', 'speed, balanced or max');
  const idle = raw.idle_unload_minutes;
  if (typeof idle !== 'number' || !Number.isInteger(idle) || idle < 0) throw invalidValue('idle_unload_minutes', 'a whole number');
  const theme = raw.theme;
  const settings: Settings = {
    mode,
    offline: bool('offline'),
    memory_enabled: bool('memory_enabled'),
    ctx_tokens: optionalInt(raw.ctx_tokens, 'ctx_tokens'),
    model_memory_mb: optionalInt(raw.model_memory_mb, 'model_memory_mb'),
    threads: optionalInt(raw.threads, 'threads'),
    use_gpu: bool('use_gpu'),
    idle_unload_minutes: idle,
    battery_aware: bool('battery_aware'),
    run_checks: bool('run_checks'),
    show_reasoning: bool('show_reasoning'),
    theme: theme as Settings['theme'],
    onboarded: bool('onboarded'),
  };
  if (settings.ctx_tokens !== null && (settings.ctx_tokens < 1024 || settings.ctx_tokens > 262_144)) throw ApiFailure.invalid('The context window must be between 1,024 and 262,144 tokens.');
  if (settings.model_memory_mb !== null && settings.model_memory_mb < 512) throw ApiFailure.invalid('The model memory limit must be at least 512 MB.');
  if (settings.threads !== null && (settings.threads < 1 || settings.threads > 128)) throw ApiFailure.invalid('Threads must be between 1 and 128.');
  if (settings.idle_unload_minutes > 24 * 60) throw ApiFailure.invalid('Idle unloading can be at most 24 hours.');
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') throw ApiFailure.invalid('The theme must be system, light or dark.');
  return settings;
}
