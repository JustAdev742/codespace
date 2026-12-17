// Models on this device: the catalog as it applies here, installs (download, SHA-256, store),
// cancelling, removing, and the speed seen in real answers. Mirrors the desktop's
// crates/core/src/app/models.rs and download.rs where the browser allows.

import type { DownloadProgress, LoadedInfo, ModelView, Speed } from '../api/types';
import { allowedDownloadUrl, huggingFaceUrl, type WebCatalog, type WebCatalogModel } from './catalog';
import { customEntry, ggufFacts, listHfFiles, parseHfLink, readHfHeader, type HfListing } from './custom';
import type { DownloadOutcome } from './download';
import { assess, type Budget } from './engine';
import type { EventBus } from './events';
import type { ModelFiles } from './files';
import { ApiFailure } from './http';
import type { Runtime } from './runtime';
import type { InstalledModel, LocalStore } from './store';

interface Job {
  controller: AbortController;
  progress: DownloadProgress;
  startedAt: number;
  startReceived: number;
  lastEmit: number;
}

export interface ModelManagerDeps {
  store: LocalStore;
  files: ModelFiles;
  bus: EventBus;
  runtime: Runtime;
  catalog: () => Promise<WebCatalog>;
  budget: () => Promise<Budget>;
  /** What the browser lets this site store, in bytes, when it says. */
  storage?: () => Promise<{ quota: number | null; usage: number | null }>;
  origin: string;
  now: () => number;
  /** For Hugging Face lookups (tests pass their own). */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

const CRASHED_KEY = 'crashed';
/** Models the user added from a Hugging Face link: their entries, kept until removed. */
const CUSTOM_KEY = 'custom_models';
const MAX_SPEED_SAMPLES = 20;

export class ModelManager {
  private readonly jobs = new Map<string, Job>();
  /** How finished downloads ended, shown for a while after. */
  private readonly ended = new Map<string, DownloadProgress>();
  private catalogPromise: Promise<WebCatalog> | null = null;
  private persistAsked = false;

  constructor(private readonly deps: ModelManagerDeps) {}

  catalog(): Promise<WebCatalog> {
    if (!this.catalogPromise) {
      this.catalogPromise = this.deps.catalog().catch((error: unknown) => {
        this.catalogPromise = null;
        throw error;
      });
    }
    return this.catalogPromise;
  }

  async entry(id: string): Promise<WebCatalogModel | null> {
    const installed = await this.deps.store.installedModel(id);
    if (installed) return installed.entry;
    try {
      const listed = (await this.catalog()).models.find((m) => m.id === id);
      if (listed) return listed;
    } catch {
      // Offline before the catalog was read: models added by the user are still known.
    }
    return (await this.customEntries()).find((m) => m.id === id) ?? null;
  }

  // ---- models added from a Hugging Face link ----

  private async customEntries(): Promise<WebCatalogModel[]> {
    return (await this.deps.store.metaValue<WebCatalogModel[]>(CUSTOM_KEY)) ?? [];
  }

  private async saveCustom(entries: WebCatalogModel[]): Promise<void> {
    await this.deps.store.setMetaValue(CUSTOM_KEY, entries);
  }

  private fetcher(): (input: string, init?: RequestInit) => Promise<Response> {
    return this.deps.fetch ?? ((input, init) => fetch(input, init));
  }

  private async lookup<T>(path: string, task: () => Promise<T>): Promise<T> {
    const settings = await this.deps.store.settings();
    if (settings.offline) {
      await this.deps.store.logEgress({ purpose: 'model lookup', host: 'huggingface.co', path, allowed: false, status: null, bytes_received: 0 });
      throw ApiFailure.offline('looking up a model on Hugging Face');
    }
    try {
      const result = await task();
      await this.deps.store.logEgress({ purpose: 'model lookup', host: 'huggingface.co', path, allowed: true, status: 200, bytes_received: 0 }).catch(() => undefined);
      return result;
    } catch (error) {
      await this.deps.store.logEgress({ purpose: 'model lookup', host: 'huggingface.co', path, allowed: true, status: error instanceof ApiFailure ? error.status : null, bytes_received: 0 }).catch(() => undefined);
      throw error;
    }
  }

  /** The GGUF files a pasted Hugging Face link points at. Nothing is downloaded yet. */
  async findCustom(text: string): Promise<HfListing> {
    const link = parseHfLink(text);
    if (!link) throw ApiFailure.invalid('Paste a Hugging Face model link, such as https://huggingface.co/unsloth/Qwen3.5-2B-GGUF, or its name, such as unsloth/Qwen3.5-2B-GGUF.');
    return this.lookup(`/api/models/${link.repo}`, () => listHfFiles(this.fetcher(), link));
  }

  /**
   * Adds one GGUF file from Hugging Face and starts its download. The size and SHA-256 come from
   * Hugging Face (never from the page), pinned to a commit, and the file's header is read first
   * to know how much memory it needs. A file the catalog already lists installs as that model.
   */
  async addCustom(repo: string, revision: string, name: string): Promise<string> {
    const link = parseHfLink(repo);
    if (!link || link.repo !== repo) throw ApiFailure.invalid('That is not a Hugging Face repository name.');
    const listing = await this.findCustomFile(repo, revision, name);
    const file = listing.files.find((f) => f.name === name)!;
    if (file.problem) throw ApiFailure.invalid(file.problem);
    let catalog: WebCatalogModel[] = [];
    try {
      catalog = (await this.catalog()).models;
    } catch {
      // Not needed to add a model.
    }
    const known = catalog.find((m) => m.file.sha256 === file.sha256);
    if (known) {
      await this.install(known.id);
      return known.id;
    }
    const url = huggingFaceUrl({ repo: listing.repo, revision: listing.revision, name: file.name, bytes: file.bytes, sha256: file.sha256 });
    const header = await this.lookup(`/${listing.repo}/resolve/${listing.revision}/${file.name} (header)`, () => readHfHeader(this.fetcher(), url));
    const entry = customEntry(listing, file, ggufFacts(header));
    const entries = (await this.customEntries()).filter((m) => m.id !== entry.id);
    await this.saveCustom([...entries, entry]);
    this.deps.bus.emit({ type: 'models_changed' });
    await this.install(entry.id);
    return entry.id;
  }

  private findCustomFile(repo: string, revision: string, name: string): Promise<HfListing> {
    if (!/^[0-9a-f]{40}$/.test(revision)) throw ApiFailure.invalid('Choose a file from the list first.');
    return this.lookup(`/api/models/${repo}`, () => listHfFiles(this.fetcher(), { repo, revision, path: name, tag: null }));
  }

  // ---- models that crashed the page while loading ----

  async crashed(): Promise<Set<string>> {
    return new Set((await this.deps.store.metaValue<string[]>(CRASHED_KEY)) ?? []);
  }

  async markCrashed(id: string, crashed: boolean): Promise<void> {
    const set = await this.crashed();
    if (crashed === set.has(id)) return;
    if (crashed) set.add(id);
    else set.delete(id);
    await this.deps.store.setMetaValue(CRASHED_KEY, [...set]);
  }

  // ---- listing ----

  progress(id: string): DownloadProgress | null {
    return this.jobs.get(id)?.progress ?? this.ended.get(id) ?? null;
  }

  busyDownloads(): string[] {
    return [...this.jobs.keys()];
  }

  /** Bytes this site may still store, or null when the browser does not say. */
  private async freeBytes(): Promise<number | null> {
    if (!this.deps.storage) return null;
    try {
      const { quota, usage } = await this.deps.storage();
      return quota !== null && usage !== null ? Math.max(0, quota - usage) : null;
    } catch {
      return null;
    }
  }

  async views(): Promise<ModelView[]> {
    const [installed, speeds, budget, crashed, free] = await Promise.all([this.deps.store.installedModels(), this.deps.store.speeds(), this.deps.budget(), this.crashed(), this.freeBytes()]);
    let catalog: WebCatalogModel[] = [];
    try {
      catalog = (await this.catalog()).models;
    } catch {
      // Offline before the catalog was ever read: installed models are still listed.
    }
    const custom = await this.customEntries();
    const loaded = new Map<string, LoadedInfo>(this.deps.runtime.info().map((info) => [info.model_id, info]));
    const entries: { entry: WebCatalogModel; inCatalog: boolean }[] = catalog.map((entry) => ({ entry, inCatalog: true }));
    for (const model of installed) {
      if (!catalog.some((entry) => entry.id === model.id)) entries.push({ entry: model.entry, inCatalog: false });
    }
    for (const entry of custom) {
      if (!entries.some((e) => e.entry.id === entry.id)) entries.push({ entry, inCatalog: false });
    }
    // What a download still has to store: a cancelled one keeps what it had (it resumes).
    const stored = new Map<string, number>();
    if (free !== null) {
      for (const { entry } of entries) {
        if (installed.some((m) => m.id === entry.id) || this.jobs.has(entry.id)) continue;
        const checkpoint = await this.deps.store.checkpoint(entry.id);
        stored.set(entry.id, checkpoint ? checkpoint.offset : 0);
      }
    }
    const views = entries.map(({ entry, inCatalog }) => {
      const record = installed.find((m) => m.id === entry.id);
      const speed = speeds.find((s) => s.model_id === entry.id) ?? null;
      const assessment = assess(entry, budget, crashed.has(entry.id));
      const have = stored.get(entry.id);
      if (free !== null && have !== undefined) assessment.enough_disk = entry.file.bytes - have <= free;
      if (speed) {
        assessment.est_tps = Math.round(speed.gen_tps * 10) / 10;
        assessment.tps_is_measured = true;
      }
      const { url: _url, ...model } = entry;
      void _url;
      const view: ModelView = {
        ...model,
        measured_here: !!speed,
        in_catalog: inCatalog,
        installed: !!record,
        verified: !!record,
        path: record ? this.deps.files.describe(entry.id) : null,
        loaded: loaded.get(entry.id) ?? null,
        download: this.progress(entry.id),
        assessment,
        speed,
        recommended: false,
        source_url: `https://huggingface.co/${entry.file.repo}`,
        scores: [],
      };
      return view;
    });
    for (const id of recommended(views)) {
      const view = views.find((v) => v.id === id);
      if (view) view.recommended = true;
    }
    return views;
  }

  // ---- installing ----

  async install(id: string): Promise<void> {
    const settings = await this.deps.store.settings();
    const custom = (await this.customEntries()).find((m) => m.id === id);
    const entry = custom ?? (await this.catalog()).models.find((m) => m.id === id);
    if (!entry) throw ApiFailure.notFound(`There is no model called "${id}" in the catalog.`);
    const url = allowedDownloadUrl(entry.url, this.deps.origin);
    if (settings.offline) {
      if (url) await this.deps.store.logEgress({ purpose: 'model download', host: url.host, path: url.pathname, allowed: false, status: null, bytes_received: 0 });
      throw ApiFailure.offline('model download');
    }
    if (!url) throw ApiFailure.invalid(`The catalog lists a download address for ${entry.name} that Waystone does not allow. Model files may only come from huggingface.co.`);
    if (await this.deps.store.installedModel(id)) return;
    if (this.jobs.has(id)) return; // already running
    const resume = await this.deps.store.checkpoint(id);
    const startReceived = resume && resume.url === url.href ? resume.offset : 0;
    const job: Job = {
      controller: new AbortController(),
      progress: { model_id: id, state: 'downloading', received: startReceived, total: entry.file.bytes, bytes_per_sec: 0, message: null },
      startedAt: this.deps.now(),
      startReceived,
      lastEmit: 0,
    };
    this.jobs.set(id, job);
    this.ended.delete(id);
    this.emit(job.progress);
    if (!this.persistAsked) {
      // Ask once that the browser keep these files when space runs low (iOS may otherwise evict them).
      this.persistAsked = true;
      void this.deps.files.persist().catch(() => null);
    }
    void this.run(entry, url, job, resume);
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    job.controller.abort();
    return true;
  }

  private emit(progress: DownloadProgress): void {
    this.deps.bus.emit({ type: 'download', progress: { ...progress } });
  }

  private update(job: Job, patch: Partial<DownloadProgress>, force = false): void {
    job.progress = { ...job.progress, ...patch };
    const now = this.deps.now();
    if (force || now - job.lastEmit >= 250) {
      job.lastEmit = now;
      this.emit(job.progress);
    }
  }

  private async run(entry: WebCatalogModel, url: URL, job: Job, resume: Awaited<ReturnType<LocalStore['checkpoint']>>): Promise<void> {
    const { store, files } = this.deps;
    const responses: { finalUrl: string; status: number | null }[] = [];
    let outcome: DownloadOutcome;
    try {
      outcome = await files.download(
        { modelId: entry.id, url: url.href, fileName: entry.file.name, bytes: entry.file.bytes, sha256: entry.file.sha256, resume },
        {
          onProgress: (received) => {
            const seconds = Math.max(0.001, (this.deps.now() - job.startedAt) / 1000);
            this.update(job, { received, bytes_per_sec: Math.round(Math.max(0, received - job.startReceived) / seconds) });
          },
          onCheckpoint: (checkpoint) => store.saveCheckpoint(checkpoint),
          onVerifying: () => this.update(job, { state: 'verifying', received: entry.file.bytes }, true),
          onResponse: (info) => {
            responses.push({ finalUrl: info.finalUrl, status: info.status });
          },
        },
        job.controller.signal,
      );
    } catch (error) {
      outcome = { ok: false, reason: 'storage', message: error instanceof Error ? error.message : String(error), received: job.progress.received, keep: false };
    }

    // The network ledger: the request to the catalog's address, and where it was redirected.
    const received = outcome.ok ? outcome.bytes - outcome.resumedFrom : Math.max(0, outcome.received - job.startReceived);
    const last = responses.at(-1);
    await store.logEgress({ purpose: 'model download', host: url.host, path: url.pathname, allowed: true, status: last?.status ?? null, bytes_received: last && sameHost(last.finalUrl, url) ? received : 0 }).catch(() => undefined);
    if (last?.finalUrl && !sameHost(last.finalUrl, url)) {
      const final = new URL(last.finalUrl);
      await store.logEgress({ purpose: `model download (redirected by ${url.host})`, host: final.host, path: final.pathname, allowed: true, status: last.status, bytes_received: received }).catch(() => undefined);
    }

    let final: DownloadProgress;
    if (outcome.ok) {
      const record: InstalledModel = { id: entry.id, entry, path: files.describe(entry.id), bytes: outcome.bytes, sha256: outcome.sha256, installed_at: this.deps.now() };
      await store.saveInstalled(record);
      await this.markCrashed(entry.id, false);
      final = { ...job.progress, state: 'done', received: entry.file.bytes, message: null };
    } else {
      const keep = outcome.reason !== 'cancelled' && outcome.reason !== 'mismatch' && 'keep' in outcome && outcome.keep;
      if (!keep) {
        await files.remove(entry.id).catch(() => undefined);
        await store.dropCheckpoint(entry.id).catch(() => undefined);
      }
      if (outcome.reason === 'cancelled') final = { ...job.progress, state: 'cancelled', received: outcome.received, message: null };
      else final = { ...job.progress, state: 'failed', received: outcome.received, message: outcome.message };
    }
    this.jobs.delete(entry.id);
    this.ended.set(entry.id, final);
    setTimeout(() => {
      if (this.ended.get(entry.id) === final) this.ended.delete(entry.id);
    }, 10_000);
    this.emit(final);
    if (outcome.ok) this.deps.bus.emit({ type: 'models_changed' });
  }

  /** Wait for a running download to end (tests and shutdown). */
  async settled(id: string): Promise<DownloadProgress | null> {
    while (this.jobs.has(id)) await new Promise((resolve) => setTimeout(resolve, 5));
    return this.ended.get(id) ?? null;
  }

  async remove(id: string): Promise<void> {
    this.cancel(id);
    await this.settled(id);
    const record = await this.deps.store.installedModel(id);
    const partial = await this.deps.store.checkpoint(id);
    const custom = await this.customEntries();
    const added = custom.some((m) => m.id === id);
    if (!record && !partial && !added) throw ApiFailure.notFound('That model is not installed.');
    if (this.deps.runtime.loadedId() === id) await this.deps.runtime.unload('removed');
    if (record || partial) await this.deps.files.remove(id);
    await this.deps.store.removeInstalled(id);
    if (added) await this.deps.store.dropCheckpoint(id).catch(() => undefined);
    // A model added by the user leaves the list with its file.
    if (added) await this.saveCustom(custom.filter((m) => m.id !== id));
    this.deps.bus.emit({ type: 'models_changed' });
  }

  // ---- speed seen in real answers ----

  async recordSpeed(id: string, sample: { gen_tps: number; prompt_tps: number; load_ms: number; ctx: number; threads: number; held_mb: number }): Promise<void> {
    if (!(sample.gen_tps > 0)) return;
    const old = (await this.deps.store.speeds()).find((s) => s.model_id === id);
    const n = Math.min(old?.samples ?? 0, MAX_SPEED_SAMPLES - 1);
    const mix = (a: number, b: number) => (old ? (a * n + b) / (n + 1) : b);
    const speed: Speed = {
      model_id: id,
      gen_tps: Math.round(mix(old?.gen_tps ?? 0, sample.gen_tps) * 10) / 10,
      prompt_tps: Math.round(mix(old?.prompt_tps ?? 0, sample.prompt_tps) * 10) / 10,
      load_ms: sample.load_ms > 0 ? sample.load_ms : (old?.load_ms ?? 0),
      rss_mb: null,
      held_mb: sample.held_mb,
      ctx: sample.ctx,
      threads: sample.threads,
      measured_at: this.deps.now(),
      samples: n + 1,
    };
    await this.deps.store.saveSpeed(speed);
  }
}

function sameHost(finalUrl: string, url: URL): boolean {
  if (!finalUrl) return true;
  try {
    return new URL(finalUrl).host === url.host;
  } catch {
    return true;
  }
}

/** The desktop's suggestion: the largest regular model that fits comfortably (two at most); if
 *  none does, the smallest that fits at all. */
export function recommended(views: ModelView[]): string[] {
  const regular = views.filter((v) => v.in_catalog && v.role === 'chat' && v.quant.startsWith('Q4') && v.active_params_b === null && !v.name.includes(' ') && v.assessment.fit === 'good');
  regular.sort((a, b) => b.params_b - a.params_b);
  const out = regular.slice(0, 2).map((v) => v.id);
  if (out.length === 0) {
    const fitting = views.filter((v) => v.in_catalog && v.role === 'chat' && v.assessment.fit !== 'too_big').sort((a, b) => a.file.bytes - b.file.bytes);
    if (fitting[0]) out.push(fitting[0].id);
  }
  return out;
}
