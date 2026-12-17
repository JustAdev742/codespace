// One function per API request, named for what it does. See docs/API.md.

import { api, apiDownload, apiStream } from './client';
import type { SseSink } from './sse';
import type {
  AppEvent,
  CustomApi,
  HfListing,
  Approval,
  ApprovalDecision,
  CalibrationRow,
  Conversation,
  ConversationDetail,
  DocumentChunk,
  DocumentInfo,
  GitStatus,
  LoadedInfo,
  MemoryItem,
  Mode,
  ModelView,
  Privacy,
  Project,
  RetrieveResult,
  RunResult,
  SearchHit,
  Settings,
  Speed,
  Status,
  Studio,
  TreeEntry,
  TurnEvent,
  TurnRequest,
  Workspace,
  WorkspaceFile,
} from './types';

const e = encodeURIComponent;

function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    parts.push(`${e(key)}=${e(String(value))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

// ---- status, settings, events ----

export const getStatus = (signal?: AbortSignal) => api<Status>('/api/status', { signal });
export const getSettings = () => api<Settings>('/api/settings');
export const patchSettings = (patch: Partial<Settings>) => api<Settings>('/api/settings', { method: 'PATCH', body: patch });
export const streamEvents = (sink: SseSink<AppEvent>, signal: AbortSignal) => apiStream<AppEvent>('/api/events', { signal }, sink);

// ---- models ----

export const listModels = () => api<ModelView[]>('/api/models');
export const installModel = (id: string) => api<{ ok: boolean }>(`/api/models/${e(id)}/install`, { method: 'POST' });
export const cancelInstall = (id: string) => api<{ ok: boolean }>(`/api/models/${e(id)}/cancel`, { method: 'POST' });
export const importModel = (path: string) => api<ModelView>('/api/models/import', { method: 'POST', body: { path } });
/** The GGUF files a Hugging Face link points at (web app). */
export const findCustomModel = (link: string) => api<HfListing>('/api/models/custom/find', { method: 'POST', body: { link } });
/** Adds one of those files and starts its download (web app). */
export const addCustomModel = (repo: string, revision: string, file: string) => api<{ id: string }>('/api/models/custom', { method: 'POST', body: { repo, revision, file } });
export const listApis = () => api<CustomApi[]>('/api/apis');
export const addApi = (body: { name: string; base_url: string; model: string; api_key: string }) => api<CustomApi>('/api/apis', { method: 'POST', body });
export const removeApi = (id: string) => api<{ ok: boolean }>(`/api/apis/${e(id)}`, { method: 'DELETE' });
export const removeModel = (id: string) => api<{ ok: boolean }>(`/api/models/${e(id)}`, { method: 'DELETE' });
export const loadModel = (id: string) => api<LoadedInfo>(`/api/models/${e(id)}/load`, { method: 'POST' });
export const unloadModel = (id: string) => api<{ ok: boolean; unloaded: boolean }>(`/api/models/${e(id)}/unload`, { method: 'POST' });
export const measureModel = (id: string) => api<Speed>(`/api/models/${e(id)}/measure`, { method: 'POST' });
/** Starts a background run (202). Only one model is calibrated at a time. */
export const calibrateModel = (id: string) => api<{ ok: boolean; total: number }>(`/api/models/${e(id)}/calibrate`, { method: 'POST' });
export const stopCalibration = (id: string) => api<{ ok: boolean; stopped: boolean }>(`/api/models/${e(id)}/calibrate`, { method: 'DELETE' });
export const getCalibration = () => api<CalibrationRow[]>('/api/calibration');

// ---- projects ----

export const listProjects = () => api<Project[]>('/api/projects');
export const createProject = (name: string, instructions = '') => api<Project>('/api/projects', { method: 'POST', body: { name, instructions } });
export const updateProject = (id: string, patch: { name?: string; instructions?: string }) => api<Project>(`/api/projects/${e(id)}`, { method: 'PATCH', body: patch });
export const deleteProject = (id: string) => api<{ ok: boolean }>(`/api/projects/${e(id)}`, { method: 'DELETE' });

// ---- conversations ----

export const listConversations = (filter: { project?: string | null; studio?: Studio; limit?: number } = {}) =>
  api<Conversation[]>(`/api/conversations${query({ project: filter.project, studio: filter.studio, limit: filter.limit })}`);
export const createConversation = (body: { studio?: Studio; project_id?: string | null; title?: string; workspace_id?: string | null }) =>
  api<Conversation>('/api/conversations', { method: 'POST', body: { studio: body.studio, project_id: body.project_id ?? undefined, title: body.title, workspace_id: body.workspace_id ?? undefined } });
export const getConversation = (id: string, signal?: AbortSignal) => api<ConversationDetail>(`/api/conversations/${e(id)}`, { signal });
export interface ConversationPatch {
  title?: string;
  mode?: Mode | null;
  pinned_model?: string | null;
  project_id?: string | null;
  workspace_id?: string | null;
}
export const updateConversation = (id: string, patch: ConversationPatch) => api<Conversation>(`/api/conversations/${e(id)}`, { method: 'PATCH', body: patch });
export const deleteConversation = (id: string) => api<{ ok: boolean }>(`/api/conversations/${e(id)}`, { method: 'DELETE' });
export const stopConversation = (id: string) => api<{ ok: boolean; stopped: boolean }>(`/api/conversations/${e(id)}/stop`, { method: 'POST' });
export const streamTurn = (id: string, request: TurnRequest, sink: SseSink<TurnEvent>, signal?: AbortSignal) =>
  apiStream<TurnEvent>(`/api/conversations/${e(id)}/turn`, { method: 'POST', body: request, signal }, sink);
export const exportConversation = (id: string, format: 'markdown' | 'capsule', memory = false) =>
  apiDownload(`/api/conversations/${e(id)}/export${query({ format, memory: format === 'capsule' ? memory : undefined })}`);
export const importConversation = (capsule: unknown, projectId?: string | null, importMemory = false) =>
  api<Conversation | { conversation: Conversation }>('/api/conversations/import', { method: 'POST', body: { capsule, project_id: projectId ?? undefined, import_memory: importMemory } });
export const searchMessages = (q: string, limit = 40, signal?: AbortSignal) => api<SearchHit[]>(`/api/search${query({ q, limit })}`, { signal });

// ---- memory ----

export const listMemory = () => api<MemoryItem[]>('/api/memory');
export const addMemory = (text: string, projectId?: string | null) => api<MemoryItem>('/api/memory', { method: 'POST', body: { text, project_id: projectId ?? undefined } });
export const updateMemory = (id: string, patch: { text?: string; enabled?: boolean }) => api<{ ok: boolean }>(`/api/memory/${e(id)}`, { method: 'PATCH', body: patch });
export const deleteMemory = (id: string) => api<{ ok: boolean }>(`/api/memory/${e(id)}`, { method: 'DELETE' });
export const clearMemory = () => api<{ ok: boolean; deleted: number }>('/api/memory', { method: 'DELETE' });

// ---- documents and retrieval ----

export const listDocuments = (project?: string | null) => api<DocumentInfo[]>(`/api/documents${query({ project })}`);
export function uploadDocument(file: File, target: { project_id?: string | null; conversation_id?: string | null }, signal?: AbortSignal) {
  const form = new FormData();
  if (target.project_id) form.append('project_id', target.project_id);
  if (target.conversation_id) form.append('conversation_id', target.conversation_id);
  form.append('file', file, file.name);
  return api<{ document: DocumentInfo; note: string | null }>('/api/documents', { method: 'POST', form, signal });
}
export const getDocument = (id: string) => api<{ document: DocumentInfo; chunks: DocumentChunk[] }>(`/api/documents/${e(id)}`);
export const deleteDocument = (id: string) => api<{ ok: boolean }>(`/api/documents/${e(id)}`, { method: 'DELETE' });
export const retrieve = (body: { query: string; project_id?: string | null; documents?: string[]; limit?: number }) =>
  api<RetrieveResult>('/api/retrieve', { method: 'POST', body: { query: body.query, project_id: body.project_id ?? undefined, documents: body.documents, limit: body.limit } });

// ---- workspaces and the coding assistant ----

export const listWorkspaces = () => api<Workspace[]>('/api/workspaces');
export const createWorkspace = (path: string, name?: string) => api<Workspace>('/api/workspaces', { method: 'POST', body: { path, name: name || undefined } });
export const updateWorkspace = (id: string, patch: { name?: string; auto_edit?: boolean; allowed_commands?: string[] }) =>
  api<Workspace>(`/api/workspaces/${e(id)}`, { method: 'PATCH', body: patch });
export const deleteWorkspace = (id: string) => api<{ ok: boolean }>(`/api/workspaces/${e(id)}`, { method: 'DELETE' });
export const workspaceTree = (id: string, path = '', depth = 4) => api<{ entries: TreeEntry[]; truncated: boolean }>(`/api/workspaces/${e(id)}/tree${query({ path, depth })}`);
export const workspaceFile = (id: string, path: string) => api<WorkspaceFile>(`/api/workspaces/${e(id)}/file${query({ path })}`);
export const saveWorkspaceFile = (id: string, path: string, text: string) => api<{ path: string; created: boolean; bytes: number }>(`/api/workspaces/${e(id)}/file`, { method: 'PUT', body: { path, text } });
export const runInWorkspace = (id: string, command: string, signal?: AbortSignal, timeoutSeconds?: number) =>
  api<RunResult>(`/api/workspaces/${e(id)}/run`, { method: 'POST', body: { command, timeout_seconds: timeoutSeconds }, signal });
export const workspaceGit = (id: string) => api<GitStatus>(`/api/workspaces/${e(id)}/git`);
export const listApprovals = () => api<Approval[]>('/api/approvals');
/** Returns the decision that was actually applied (`allow_always` on a destructive request comes back as `allow`). */
export const decideApproval = (id: string, decision: ApprovalDecision) => api<{ ok: boolean; decision: ApprovalDecision }>(`/api/approvals/${e(id)}`, { method: 'POST', body: { decision } });

// ---- privacy ----

export const getPrivacy = () => api<Privacy>('/api/privacy');
export const eraseEverything = () => api<{ ok: boolean }>('/api/privacy/erase', { method: 'POST', body: { confirm: 'erase' } });
