// Application-wide state: who we are talking to, what the device is doing, and the things
// every screen needs (settings, models, projects). Kept current by GET /api/events.

import { ApiError, bootstrapToken, errorMessage, hasToken, isAbort, onUnauthorized } from '../api/client';
import * as ep from '../api/endpoints';
import type { AppEvent, Approval, CalibrationState, Capabilities, CustomApi, DownloadProgress, ModelView, Project, Settings, Status, Theme } from '../api/types';
import { createStore, useStore } from '../lib/store';

export type AuthState = 'checking' | 'ok' | 'missing' | 'unauthorized' | 'unreachable';

export interface CalibrationProgress {
  model_id: string;
  done: number;
  total: number;
  state: CalibrationState;
  message: string | null;
}

export interface Toast {
  id: number;
  tone: 'info' | 'success' | 'error';
  text: string;
}

export interface AppState {
  auth: AuthState;
  /** Why the server could not be reached, when auth is `unreachable`. */
  authMessage: string | null;
  status: Status | null;
  models: ModelView[] | null;
  modelsError: string | null;
  /** Services the user added (web app); empty where there are none or the build has none. */
  apis: CustomApi[];
  projects: Project[];
  /** The project new work goes into. Null means "no project". A per-device preference. */
  currentProjectId: string | null;
  downloads: Record<string, DownloadProgress>;
  calibration: Record<string, CalibrationProgress>;
  /** Models being loaded right now, from `model` events. */
  loadingModels: string[];
  eventsConnected: boolean;
  /** Approval requests waiting for a decision. */
  approvals: Approval[];
  /** Requests the user set aside to look at the project first ("decide later"). */
  approvalsSnoozed: string[];
  toasts: Toast[];
  /** Bumped when conversation lists should be re-read. */
  conversationsRev: number;
  /** The conversation the last `conversation_changed` event named. */
  changedConversation: { id: string; rev: number } | null;
  /** Bumped when documents finished indexing. */
  indexedRev: number;
  /** Bumped when calibration results changed. */
  calibrationRev: number;
  /** The onboarding was dismissed for this tab without installing a model. */
  setupDismissed: boolean;
}

const PROJECT_KEY = 'waystone.project';
const THEME_KEY = 'waystone.theme';
const SETUP_KEY = 'waystone.setupDismissed';

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage is optional.
  }
}

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export const appStore = createStore<AppState>({
  auth: 'checking',
  authMessage: null,
  status: null,
  models: null,
  modelsError: null,
  apis: [],
  projects: [],
  currentProjectId: readLocal(PROJECT_KEY),
  downloads: {},
  calibration: {},
  loadingModels: [],
  eventsConnected: false,
  approvals: [],
  approvalsSnoozed: [],
  toasts: [],
  conversationsRev: 0,
  changedConversation: null,
  indexedRev: 0,
  calibrationRev: 0,
  setupDismissed: readSession(SETUP_KEY) === '1',
});

export function useApp<S>(selector: (state: AppState) => S): S {
  return useStore(appStore, selector);
}

// ---- theme ----

/** Apply the theme setting. `system` leaves the choice to the stylesheet's media query. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  writeLocal(THEME_KEY, theme);
}

/** Before the server has answered, use the theme this browser last saw to avoid a flash. */
export function applyRememberedTheme(): void {
  const remembered = readLocal(THEME_KEY);
  if (remembered === 'light' || remembered === 'dark') document.documentElement.setAttribute('data-theme', remembered);
}

// ---- toasts ----

let toastId = 0;

export function toast(text: string, tone: Toast['tone'] = 'info'): void {
  const id = ++toastId;
  appStore.set((state) => ({ ...state, toasts: [...state.toasts.slice(-3), { id, tone, text }] }));
  window.setTimeout(() => dismissToast(id), tone === 'error' ? 8000 : 4500);
}

export function toastError(error: unknown): void {
  if (isAbort(error)) return;
  toast(errorMessage(error), 'error');
}

export function dismissToast(id: number): void {
  appStore.set((state) => (state.toasts.some((t) => t.id === id) ? { ...state, toasts: state.toasts.filter((t) => t.id !== id) } : state));
}

// ---- loading ----

export async function refreshStatus(): Promise<void> {
  try {
    const status = await ep.getStatus();
    appStore.set((state) => ({ ...state, status, auth: 'ok', authMessage: null }));
    applyTheme(status.settings.theme);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return; // handled by onUnauthorized
    if (appStore.get().auth === 'checking') {
      appStore.patch({ auth: 'unreachable', authMessage: errorMessage(error) });
    }
    throw error;
  }
}

export async function refreshModels(): Promise<void> {
  try {
    const models = await ep.listModels();
    const downloads: Record<string, DownloadProgress> = {};
    for (const model of models) {
      if (model.download && (model.download.state === 'downloading' || model.download.state === 'verifying')) downloads[model.id] = model.download;
    }
    appStore.set((state) => ({ ...state, models, modelsError: null, downloads: { ...downloads, ...activeOnly(state.downloads) } }));
  } catch (error) {
    appStore.patch({ modelsError: errorMessage(error) });
  }
  if (capabilitiesOf(appStore.get().status).custom_apis) {
    try {
      appStore.patch({ apis: await ep.listApis() });
    } catch {
      // Kept as it was; the models page shows its own errors.
    }
  }
}

function activeOnly(downloads: Record<string, DownloadProgress>): Record<string, DownloadProgress> {
  const active: Record<string, DownloadProgress> = {};
  for (const [id, progress] of Object.entries(downloads)) {
    if (progress.state === 'downloading' || progress.state === 'verifying') active[id] = progress;
  }
  return active;
}

export async function refreshProjects(): Promise<void> {
  try {
    const projects = await ep.listProjects();
    appStore.set((state) => {
      const stillThere = state.currentProjectId !== null && projects.some((project) => project.id === state.currentProjectId);
      if (!stillThere && state.currentProjectId !== null) writeLocal(PROJECT_KEY, null);
      return { ...state, projects, currentProjectId: stillThere ? state.currentProjectId : null };
    });
  } catch {
    // The list simply stays as it was; screens that need it report their own errors.
  }
}

export function setCurrentProject(id: string | null): void {
  writeLocal(PROJECT_KEY, id);
  appStore.patch({ currentProjectId: id });
}

/** Record a calibration run that this tab started, before its first event arrives. */
export function noteCalibration(progress: CalibrationProgress): void {
  appStore.set((state) => ({ ...state, calibration: { ...state.calibration, [progress.model_id]: progress } }));
}

export function bumpConversations(): void {
  appStore.set((state) => ({ ...state, conversationsRev: state.conversationsRev + 1 }));
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const before = appStore.get().status;
  // Show the change at once; put it back if the server refuses it.
  if (before) appStore.patch({ status: { ...before, settings: { ...before.settings, ...patch }, offline: patch.offline ?? before.offline } });
  if (patch.theme) applyTheme(patch.theme);
  try {
    const settings = await ep.patchSettings(patch);
    const current = appStore.get().status;
    if (current) appStore.patch({ status: { ...current, settings, offline: settings.offline } });
    applyTheme(settings.theme);
  } catch (error) {
    const current = appStore.get().status;
    if (before && current) appStore.patch({ status: { ...current, settings: before.settings, offline: before.offline } });
    if (before) applyTheme(before.settings.theme);
    throw error;
  }
}

export function dismissSetup(): void {
  try {
    sessionStorage.setItem(SETUP_KEY, '1');
  } catch {
    // ignore
  }
  appStore.patch({ setupDismissed: true });
}

export function resolveApproval(id: string): void {
  appStore.set((state) =>
    state.approvals.some((approval) => approval.id === id) ? { ...state, approvals: state.approvals.filter((approval) => approval.id !== id), approvalsSnoozed: state.approvalsSnoozed.filter((other) => other !== id) } : state,
  );
}

export function snoozeApproval(id: string): void {
  appStore.set((state) => (state.approvalsSnoozed.includes(id) ? state : { ...state, approvalsSnoozed: [...state.approvalsSnoozed, id] }));
}

export function reviewApprovals(): void {
  appStore.patch({ approvalsSnoozed: [] });
}

export function queueApproval(approval: Approval): void {
  appStore.set((state) => (state.approvals.some((a) => a.id === approval.id) ? state : { ...state, approvals: [...state.approvals, approval] }));
}

/** Requests still waiting on the server: asked after a reload so that none is lost. */
export async function refreshApprovals(): Promise<void> {
  try {
    const approvals = await ep.listApprovals();
    appStore.patch({ approvals });
  } catch {
    // Builds without the coding assistant have no such route; there is then nothing to ask.
  }
}

// ---- events ----

function handleEvent(event: AppEvent): void {
  switch (event.type) {
    case 'download': {
      const progress = event.progress;
      appStore.set((state) => ({ ...state, downloads: { ...state.downloads, [progress.model_id]: progress } }));
      if (progress.state === 'done' || progress.state === 'failed' || progress.state === 'cancelled') {
        void refreshModels();
        void refreshStatus().catch(() => undefined);
        const name = appStore.get().models?.find((model) => model.id === progress.model_id)?.name ?? 'The model';
        if (progress.state === 'failed') toast(progress.message ? `${name} could not be downloaded. ${progress.message}` : `${name} could not be downloaded.`, 'error');
        if (progress.state === 'done') toast(`${name} is installed.`, 'success');
        // Keep the final state visible for a moment, then clear it.
        window.setTimeout(() => {
          appStore.set((state) => {
            const current = state.downloads[progress.model_id];
            if (!current || current.state === 'downloading' || current.state === 'verifying') return state;
            const downloads = { ...state.downloads };
            delete downloads[progress.model_id];
            return { ...state, downloads };
          });
        }, 2500);
      }
      break;
    }
    case 'model': {
      appStore.set((state) => {
        const without = state.loadingModels.filter((id) => id !== event.model_id);
        return { ...state, loadingModels: event.event === 'loading' ? [...without, event.model_id] : without };
      });
      if (event.event !== 'loading') {
        void refreshStatus().catch(() => undefined);
        void refreshModels();
      }
      if (event.event === 'failed') {
        const name = appStore.get().models?.find((model) => model.id === event.model_id)?.name ?? 'A model';
        toast(event.message ? `${name} could not be loaded. ${event.message}` : `${name} could not be loaded.`, 'error');
      }
      break;
    }
    case 'models_changed':
      void refreshModels();
      void refreshStatus().catch(() => undefined);
      break;
    case 'settings_changed':
      void refreshStatus().catch(() => undefined);
      break;
    case 'indexed':
      appStore.set((state) => ({ ...state, indexedRev: state.indexedRev + 1 }));
      break;
    case 'conversation_changed':
      appStore.set((state) => ({ ...state, conversationsRev: state.conversationsRev + 1, changedConversation: { id: event.id, rev: state.conversationsRev + 1 } }));
      break;
    case 'calibration': {
      const finished = event.state !== 'running';
      appStore.set((state) => ({
        ...state,
        calibration: { ...state.calibration, [event.model_id]: { model_id: event.model_id, done: event.done, total: event.total, state: event.state, message: event.message ?? null } },
        calibrationRev: finished ? state.calibrationRev + 1 : state.calibrationRev,
      }));
      if (finished) {
        void refreshModels();
        const name = appStore.get().models?.find((model) => model.id === event.model_id)?.name ?? 'The model';
        if (event.state === 'done') toast(`Calibration of ${name} is finished.`, 'success');
        if (event.state === 'failed') toast(event.message ? `Calibration of ${name} did not finish. ${event.message}` : `Calibration of ${name} did not finish.`, 'error');
      }
      break;
    }
    case 'approval':
      queueApproval(event.request);
      break;
    case 'approval_resolved':
      resolveApproval(event.id);
      break;
    default:
      break;
  }
}

let eventsAbort: AbortController | null = null;
let eventsTimer: number | null = null;
let statusTimer: number | null = null;

const FIRST_EVENTS_GRACE_MS = 4000;

/** Delay before reconnect attempt `n` (0-based): 1 s, 2 s, 4 s … capped at 15 s. */
export function backoffDelay(attempt: number): number {
  return Math.min(15_000, 1000 * 2 ** Math.min(attempt, 10));
}

function connectEvents(attempt = 0): void {
  if (eventsAbort) eventsAbort.abort();
  const abort = new AbortController();
  eventsAbort = abort;
  let opened = false;
  // The server answered a moment ago, so the first attempt is given a few seconds before the
  // chrome says the connection is down.
  const grace =
    attempt === 0
      ? window.setTimeout(() => {
          if (!opened && !abort.signal.aborted) appStore.patch({ eventsConnected: false });
        }, FIRST_EVENTS_GRACE_MS)
      : null;
  const markOpen = () => {
    if (opened || abort.signal.aborted) return;
    opened = true;
    if (grace !== null) window.clearTimeout(grace);
    appStore.patch({ eventsConnected: true });
    if (attempt > 0) {
      // Anything may have changed while the stream was down.
      void refreshStatus().catch(() => undefined);
      void refreshModels();
      void refreshApprovals();
      bumpConversations();
    }
  };
  ep
    .streamEvents(
      {
        onOpen: markOpen,
        onEvent(event) {
          markOpen();
          handleEvent(event);
        },
      },
      abort.signal,
    )
    .then(
      () => 'closed' as const,
      (error: unknown) => (isAbort(error) ? ('aborted' as const) : error instanceof ApiError && error.status === 401 ? ('unauthorized' as const) : ('failed' as const)),
    )
    .then((outcome) => {
      if (grace !== null) window.clearTimeout(grace);
      if (outcome === 'aborted' || abort.signal.aborted) return;
      appStore.patch({ eventsConnected: false });
      if (outcome === 'unauthorized') return;
      const next = opened ? 0 : attempt + 1;
      eventsTimer = window.setTimeout(() => connectEvents(Math.max(1, next)), backoffDelay(next));
    });
}

function stopEvents(): void {
  eventsAbort?.abort();
  eventsAbort = null;
  if (eventsTimer !== null) window.clearTimeout(eventsTimer);
  eventsTimer = null;
  if (statusTimer !== null) window.clearInterval(statusTimer);
  statusTimer = null;
}

/** Start the app: read the token, check it against the server, then subscribe to events. */
export async function startApp(): Promise<void> {
  applyRememberedTheme();
  bootstrapToken();
  onUnauthorized(() => {
    stopEvents();
    appStore.patch({ auth: 'unauthorized', eventsConnected: false });
  });
  if (!hasToken()) {
    appStore.patch({ auth: 'missing' });
    return;
  }
  await connect();
}

export async function connect(): Promise<void> {
  appStore.patch({ auth: 'checking', authMessage: null });
  try {
    await refreshStatus();
  } catch {
    return; // auth state already says why
  }
  if (appStore.get().auth !== 'ok') return;
  void refreshModels();
  void refreshProjects();
  void refreshApprovals();
  appStore.patch({ eventsConnected: true });
  connectEvents();
  if (statusTimer !== null) window.clearInterval(statusTimer);
  // Memory use and idle unloading change without an event; a slow poll keeps them honest.
  statusTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void refreshStatus().catch(() => undefined);
  }, 15_000);
}

// ---- selectors ----

/** What desktop servers can do: everything. They do not send the field. */
export const ALL_CAPABILITIES: Capabilities = {
  platform: 'desktop',
  workspaces: true,
  run_code: true,
  calibration: true,
  measure: true,
  documents: true,
  import_model: true,
  capsules: true,
  embeddings: true,
};

export function capabilitiesOf(status: Status | null): Capabilities {
  return status?.capabilities ?? ALL_CAPABILITIES;
}

export type Capability = Exclude<keyof Capabilities, 'platform'>;

/** Whether this build of Waystone can do something (the web app cannot open folders, for one). */
export function useCapability(name: Capability): boolean {
  return useApp((state) => capabilitiesOf(state.status)[name] === true);
}

/** True in the web app, where models run in the browser on this device. */
export function useInBrowser(): boolean {
  return useApp((state) => capabilitiesOf(state.status).platform === 'web');
}

export function activeDownloads(state: AppState): DownloadProgress[] {
  return Object.values(state.downloads).filter((progress) => progress.state === 'downloading' || progress.state === 'verifying');
}

export function modelById(state: AppState, id: string | null | undefined): ModelView | null {
  if (!id || !state.models) return null;
  return state.models.find((model) => model.id === id) ?? null;
}

export function chatModels(models: ModelView[] | null): ModelView[] {
  return (models ?? []).filter((model) => model.role === 'chat');
}

export function installedChatModels(models: ModelView[] | null): ModelView[] {
  return chatModels(models).filter((model) => model.installed);
}

export function needsSetup(state: AppState): boolean {
  if (!state.status) return false;
  if (!state.status.settings.onboarded) return true;
  return state.status.installed === 0 && !state.setupDismissed;
}
