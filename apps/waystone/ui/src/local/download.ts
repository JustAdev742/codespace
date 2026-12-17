// One model download: stream the file into storage, hash every byte on the way, and accept
// it only if the SHA-256 matches the catalog. Pure logic: the caller supplies `fetch` and the
// place the bytes go, so the same code runs in a worker over OPFS and in tests over memory.

import { Sha256, type Sha256State } from './sha256';

export interface DownloadJob {
  modelId: string;
  /** Where the file comes from. */
  url: string;
  /** The file name as the catalog lists it, for messages. */
  fileName: string;
  /** Size and SHA-256 from the catalog. */
  bytes: number;
  sha256: string;
  /** Where an earlier attempt stopped, if it saved a checkpoint. */
  resume: Checkpoint | null;
}

/** A point the download can continue from: the bytes up to `offset` are on disk and hashed. */
export interface Checkpoint {
  modelId: string;
  url: string;
  sha256: string;
  offset: number;
  hash: Sha256State;
  savedAt: number;
}

/** Where the bytes go. Methods may return promises (older Safari's sync access handles do). */
export interface ByteSink {
  size(): number | Promise<number>;
  truncate(size: number): void | Promise<void>;
  write(chunk: Uint8Array, at: number): void | Promise<void>;
  flush(): void | Promise<void>;
}

export interface DownloadHooks {
  /** Called as bytes arrive (the caller throttles what it shows). */
  onProgress?(received: number, total: number): void;
  /** The bytes so far are flushed to storage; save this to resume after an interruption. */
  onCheckpoint?(checkpoint: Checkpoint): void | Promise<void>;
  /** Every byte is in; the hash is being finished. */
  onVerifying?(): void;
  /** The network request finished (any status), with the address it ended at after redirects. */
  onResponse?(info: ResponseInfo): void;
}

export interface ResponseInfo {
  url: string;
  /** Where the request ended after redirects (empty when the browser does not say). */
  finalUrl: string;
  status: number | null;
  ok: boolean;
}

export type DownloadOutcome =
  | { ok: true; sha256: string; bytes: number; resumedFrom: number }
  | { ok: false; reason: 'cancelled'; received: number }
  | { ok: false; reason: 'mismatch'; sha256: string; received: number; message: string }
  /** `keep`: the bytes on disk and the last checkpoint are good; a new attempt can resume. */
  | { ok: false; reason: 'http' | 'network' | 'size' | 'storage'; message: string; received: number; keep: boolean };

export interface DownloadOptions {
  /** Save a checkpoint after this many bytes. */
  checkpointEvery?: number;
  now?: () => number;
}

const MiB = 1024 * 1024;

function contentRangeStart(header: string | null): number | null {
  const match = header ? /^bytes\s+(\d+)-\d+\/(?:\d+|\*)$/i.exec(header.trim()) : null;
  return match ? Number(match[1]) : null;
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'AbortError');
}

export async function runDownload(
  job: DownloadJob,
  sink: ByteSink,
  fetchFn: typeof fetch,
  signal: AbortSignal,
  hooks: DownloadHooks = {},
  options: DownloadOptions = {},
): Promise<DownloadOutcome> {
  const every = options.checkpointEvery ?? 32 * MiB;
  const now = options.now ?? Date.now;
  const expected = job.sha256.toLowerCase();

  // Continue from the checkpoint only if it is for this exact file and the bytes are still there.
  let offset = 0;
  let hasher = new Sha256();
  const resume = job.resume;
  if (resume && resume.url === job.url && resume.sha256.toLowerCase() === expected && resume.offset > 0 && resume.offset < job.bytes) {
    try {
      if ((await sink.size()) >= resume.offset) {
        hasher = Sha256.fromState(resume.hash);
        offset = resume.offset;
      }
    } catch {
      offset = 0;
      hasher = new Sha256();
    }
  }
  let resumedFrom = offset;
  try {
    await sink.truncate(offset);
  } catch (error) {
    return { ok: false, reason: 'storage', message: `This browser would not write the model file (${String(error)}).`, received: 0, keep: false };
  }

  const request = async (from: number): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (from > 0) headers.Range = `bytes=${from}-`;
    return fetchFn(job.url, { signal, headers, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow', mode: 'cors' });
  };

  let response: Response;
  try {
    response = await request(offset);
    hooks.onResponse?.({ url: job.url, finalUrl: response.url, status: response.status, ok: response.ok });
    if (offset > 0 && (response.status !== 206 || contentRangeStart(response.headers.get('content-range')) !== offset)) {
      // The server sent the whole file (or another range): start again from the beginning.
      await response.body?.cancel().catch(() => undefined);
      offset = 0;
      resumedFrom = 0;
      hasher = new Sha256();
      await sink.truncate(0);
      response = await request(0);
      hooks.onResponse?.({ url: job.url, finalUrl: response.url, status: response.status, ok: response.ok });
    }
  } catch (error) {
    if (isAbort(error, signal)) return { ok: false, reason: 'cancelled', received: offset };
    hooks.onResponse?.({ url: job.url, finalUrl: '', status: null, ok: false });
    return { ok: false, reason: 'network', message: 'Could not reach the download server. Check the connection and try again.', received: offset, keep: offset > 0 };
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: 'http', message: `The download server answered ${response.status}.`, received: offset, keep: false };
  }

  const reader = response.body.getReader();
  let sinceCheckpoint = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal.aborted) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'cancelled', received: offset };
      }
      if (offset + value.length > job.bytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'size', message: 'Integrity check failed: the server sent more data than the catalog lists for this file', received: offset, keep: false };
      }
      try {
        await sink.write(value, offset);
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'storage', message: storageMessage(error), received: offset, keep: false };
      }
      hasher.update(value);
      offset += value.length;
      sinceCheckpoint += value.length;
      hooks.onProgress?.(offset, job.bytes);
      if (sinceCheckpoint >= every && offset < job.bytes) {
        sinceCheckpoint = 0;
        await sink.flush();
        await hooks.onCheckpoint?.({ modelId: job.modelId, url: job.url, sha256: expected, offset, hash: hasher.exportState(), savedAt: now() });
      }
    }
  } catch (error) {
    if (isAbort(error, signal)) return { ok: false, reason: 'cancelled', received: offset };
    return {
      ok: false,
      reason: 'network',
      message: `The connection was lost after ${(offset / MiB).toFixed(0)} MB. Press Install again to continue from where it stopped.`,
      received: offset,
      keep: true,
    };
  }

  if (offset !== job.bytes) {
    return { ok: false, reason: 'size', message: `The download ended early: ${offset} of ${job.bytes} bytes arrived. Press Install again to continue.`, received: offset, keep: true };
  }
  hooks.onVerifying?.();
  await sink.flush();
  const actual = hasher.digestHex();
  if (actual !== expected) {
    return { ok: false, reason: 'mismatch', sha256: actual, received: offset, message: `Integrity check failed: ${job.fileName} does not match the catalog's SHA-256 and was deleted` };
  }
  return { ok: true, sha256: actual, bytes: offset, resumedFrom };
}

function storageMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'QuotaExceededError') return 'This browser has no room left for the model. Free some space on the device, or remove another model, and try again.';
  return `This browser would not write the model file (${error instanceof Error ? error.message : String(error)}).`;
}
