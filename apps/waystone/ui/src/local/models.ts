// Models on this device: the catalog as it applies here, installs (download, SHA-256, store),
// cancelling, removing, and the speed seen in real answers. Mirrors the desktop's
// crates/core/src/app/models.rs and download.rs where the browser allows.

import type { DownloadProgress, LoadedInfo, ModelView, Speed } from '../api/types';
import { allowedDownloadUrl, downloadsOf, huggingFaceUrl, type CatalogFile, type WebCatalog, type WebCatalogModel } from './catalog';
import { customEntry, ggufFacts, listHfFiles, parseHfLink, readHfHeader, type HfListing } from './custom';
import type { DownloadOutcome } from './download';
import { assess, type Budget } from './engine';
import type { EventBus } from './events';
import { storageId, type ModelFiles } from './files';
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
/** A model in parts: the SHA-256 of each part already downloaded and checked, kept until the model is installed. */
const partsKey = (id: string) => `parts_done:${id}`;
const GB = 1e9;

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
        stored.set(entry.id, await this.storedBytes(entry));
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
    const downloads = downloadsOf(entry).map((d) => ({ file: d.file, url: allowedDownloadUrl(d.url, this.deps.origin) }));
    const url = downloads[0]!.url;
    if (settings.offline) {
      if (url) await this.deps.store.logEgress({ purpose: 'model download', host: url.host, path: url.pathname, allowed: false, status: null, bytes_received: 0 });
      throw ApiFailure.offline('model download');
    }
    if (downloads.some((d) => !d.url)) throw ApiFailure.invalid(`The catalog lists a download address for ${entry.name} that Waystone does not allow. Model files may only come from huggingface.co.`);
    if (await this.deps.store.installedModel(id)) return;
    if (this.jobs.has(id)) return; // already running
    const startReceived = await this.storedBytes(entry);
    if (downloads.length > 1) {
      // Tens of gigabytes: refuse at the start what the browser says it cannot store, rather than an hour in.
      const free = await this.freeBytes();
      const need = entry.file.bytes - startReceived;
      if (free !== null && need > free) {
        throw ApiFailure.invalid(`${entry.name} needs ${(need / GB).toFixed(1)} GB of storage, and this browser lets Waystone store about ${(free / GB).toFixed(1)} GB more. Free some space on the device, or remove other models, and try again.`);
      }
    }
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
    void this.run(entry, downloads as { file: CatalogFile; url: URL }[], job);
  }

  /** Bytes of a model already in storage from an earlier attempt: its finished parts and the checkpoint of the next. */
  private async storedBytes(entry: WebCatalogModel): Promise<number> {
    const downloads = downloadsOf(entry);
    const done = downloads.length > 1 ? await this.partsDone(entry.id) : [];
    let bytes = 0;
    for (let i = 0; i < downloads.length; i++) {
      const { file, url } = downloads[i]!;
      if (done.includes(file.sha256)) {
        bytes += file.bytes;
        continue;
      }
      const checkpoint = await this.deps.store.checkpoint(storageId(entry.id, i));
      const resolved = allowedDownloadUrl(url, this.deps.origin);
      if (checkpoint && resolved && checkpoint.url === resolved.href) bytes += checkpoint.offset;
      break;
    }
    return bytes;
  }

  private async partsDone(id: string): Promise<string[]> {
    return (await this.deps.store.metaValue<string[]>(partsKey(id))) ?? [];
  }

  /** Everything a model in parts left in storage: every part, its checkpoint and the list of finished parts. */
  private async discardParts(entry: WebCatalogModel): Promise<void> {
    const count = downloadsOf(entry).length;
    for (let i = 0; i < count; i++) {
      await this.deps.files.remove(storageId(entry.id, i)).catch(() => undefined);
      await this.deps.store.dropCheckpoint(storageId(entry.id, i)).catch(() => undefined);
    }
    await this.deps.store.setMetaValue(partsKey(entry.id), []);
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

  private async run(entry: WebCatalogModel, downloads: { file: CatalogFile; url: URL }[], job: Job): Promise<void> {
    const { store, files } = this.deps;
    const inParts = downloads.length > 1;
    const done = inParts ? await this.partsDone(entry.id) : [];
    // The parts already in storage, then each part in order: one download each, every one checked against its SHA-256.
    let before = 0;
    let outcome: DownloadOutcome = { ok: false, reason: 'cancelled', received: 0 };
    let failed = 0;
    for (let i = 0; i < downloads.length; i++) {
      const { file, url } = downloads[i]!;
      if (inParts && done.includes(file.sha256)) {
        before += file.bytes;
        continue;
      }
      failed = i;
      const id = storageId(entry.id, i);
      const resume = await store.checkpoint(id);
      const startOfPart = resume && resume.url === url.href ? resume.offset : 0;
      const last = i === downloads.length - 1;
      const responses: { finalUrl: string; status: number | null }[] = [];
      try {
        outcome = await files.download(
          { modelId: id, url: url.href, fileName: file.name, bytes: file.bytes, sha256: file.sha256, resume },
          {
            onProgress: (received) => {
              const seconds = Math.max(0.001, (this.deps.now() - job.startedAt) / 1000);
              const total = before + received;
              this.update(job, { received: total, bytes_per_sec: Math.round(Math.max(0, total - job.startReceived) / seconds) });
            },
            onCheckpoint: (checkpoint) => store.saveCheckpoint(checkpoint),
            onVerifying: () => {
              if (last) this.update(job, { state: 'verifying', received: entry.file.bytes }, true);
            },
            onResponse: (info) => {
              responses.push({ finalUrl: info.finalUrl, status: info.status });
            },
          },
          job.controller.signal,
        );
      } catch (error) {
        outcome = { ok: false, reason: 'storage', message: error instanceof Error ? error.message : String(error), received: startOfPart, keep: false };
      }

      // The network ledger: the request to the catalog's address, and where it was redirected.
      const received = outcome.ok ? outcome.bytes - outcome.resumedFrom : Math.max(0, outcome.received - startOfPart);
      const response = responses.at(-1);
      await store.logEgress({ purpose: 'model download', host: url.host, path: url.pathname, allowed: true, status: response?.status ?? null, bytes_received: response && sameHost(response.finalUrl, url) ? received : 0 }).catch(() => undefined);
      if (response?.finalUrl && !sameHost(response.finalUrl, url)) {
        const final = new URL(response.finalUrl);
        await store.logEgress({ purpose: `model download (redirected by ${url.host})`, host: final.host, path: final.pathname, allowed: true, status: response.status, bytes_received: received }).catch(() => undefined);
      }
      if (!outcome.ok) {
        // Where the whole download stands, not this part alone.
        outcome = { ...outcome, received: before + outcome.received };
        break;
      }
      before += file.bytes;
      if (inParts) {
        done.push(file.sha256);
        await store.setMetaValue(partsKey(entry.id), [...done]);
        await store.dropCheckpoint(id).catch(() => undefined);
      }
    }

    let final: DownloadProgress;
    if (outcome.ok) {
      const record: InstalledModel = { id: entry.id, entry, path: files.describe(entry.id), bytes: entry.file.bytes, sha256: inParts ? entry.file.sha256 : outcome.sha256, installed_at: this.deps.now() };
      await store.saveInstalled(record);
      if (inParts) await store.setMetaValue(partsKey(entry.id), []);
      await this.markCrashed(entry.id, false);
      final = { ...job.progress, state: 'done', received: entry.file.bytes, message: null };
    } else {
      const keep = outcome.reason !== 'cancelled' && outcome.reason !== 'mismatch' && 'keep' in outcome && outcome.keep;
      if (!keep) {
        if (inParts && outcome.reason === 'cancelled') {
          // Cancelled: the parts already stored go too, or they would fill the device unseen.
          await this.discardParts(entry);
        } else {
          // The part that failed starts again; parts already checked are kept.
          await files.remove(storageId(entry.id, failed)).catch(() => undefined);
          await store.dropCheckpoint(storageId(entry.id, failed)).catch(() => undefined);
        }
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
    const entry = record?.entry ?? (await this.entry(id));
    const inParts = !!entry && downloadsOf(entry).length > 1;
    const partial = (await this.deps.store.checkpoint(id)) ?? (inParts && entry && (await this.storedBytes(entry)) > 0 ? true : null);
    const custom = await this.customEntries();
    const added = custom.some((m) => m.id === id);
    if (!record && !partial && !added) throw ApiFailure.notFound('That model is not installed.');
    if (this.deps.runtime.loadedId() === id) await this.deps.runtime.unload('removed');
    if (inParts && entry) await this.discardParts(entry);
    else if (record || partial) await this.deps.files.remove(id);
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
 *  none does, the smallest that fits at all. Experimental models are never suggested. */
export function recommended(views: ModelView[]): string[] {
  const regular = views.filter((v) => v.in_catalog && v.role === 'chat' && !v.experimental && v.quant.startsWith('Q4') && v.active_params_b === null && !v.name.includes(' ') && v.assessment.fit === 'good');
  regular.sort((a, b) => b.params_b - a.params_b);
  const out = regular.slice(0, 2).map((v) => v.id);
  if (out.length === 0) {
    const fitting = views.filter((v) => v.in_catalog && v.role === 'chat' && !v.experimental && v.assessment.fit !== 'too_big').sort((a, b) => a.file.bytes - b.file.bytes);
    if (fitting[0]) out.push(fitting[0].id);
  }
  return out;
}
