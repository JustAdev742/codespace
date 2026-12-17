// Where model files live. In the browser: the origin private file system, written by a worker
// (opfs.ts). In tests: memory, with the download run in-process through an injected fetch.

import { runDownload, type ByteSink, type DownloadHooks, type DownloadJob, type DownloadOutcome } from './download';

export interface ModelFiles {
  /** Download into storage. Resolves when the download ends, however it ends. */
  download(job: DownloadJob, hooks: DownloadHooks, signal: AbortSignal): Promise<DownloadOutcome>;
  /** The installed file, for the engine to load. */
  open(modelId: string): Promise<Blob>;
  remove(modelId: string): Promise<void>;
  /** A path shown to the user. */
  describe(modelId: string): string;
  /** Ask the browser not to evict the files when space runs low. */
  persist(): Promise<boolean | null>;
}

export const MODEL_DIR = 'models';

/**
 * The id a model's file is stored under, for `ModelFiles` and download checkpoints: the model's id for its one file or
 * first part, and `<id>.partN` for part N (counted from 1) of a model in parts.
 */
export function storageId(modelId: string, part: number): string {
  return part === 0 ? modelId : `${modelId}.part${part + 1}`;
}

export function modelFileName(modelId: string): string {
  // Ids come from the catalog; never trust them as path components.
  return `${modelId.replace(/[^A-Za-z0-9._-]/g, '_')}.gguf`;
}

/** Growable bytes in memory, behaving like a file. */
export class MemoryFile implements ByteSink {
  private data: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private length = 0;

  size(): number {
    return this.length;
  }

  truncate(size: number): void {
    this.ensure(size);
    if (size < this.length) this.data.fill(0, size, this.length);
    this.length = size;
  }

  write(chunk: Uint8Array, at: number): void {
    this.ensure(at + chunk.length);
    this.data.set(chunk, at);
    this.length = Math.max(this.length, at + chunk.length);
  }

  flush(): void {
    // nothing buffered
  }

  bytes(): Uint8Array<ArrayBuffer> {
    return this.data.slice(0, this.length);
  }

  private ensure(size: number): void {
    if (size <= this.data.length) return;
    const next = new Uint8Array(Math.max(size, this.data.length * 2, 1024));
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }
}

export class MemoryModelFiles implements ModelFiles {
  readonly files = new Map<string, MemoryFile>();

  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly options: { checkpointEvery?: number } = {},
  ) {}

  async download(job: DownloadJob, hooks: DownloadHooks, signal: AbortSignal): Promise<DownloadOutcome> {
    let file = this.files.get(job.modelId);
    if (!file) {
      file = new MemoryFile();
      this.files.set(job.modelId, file);
    }
    return runDownload(job, file, this.fetchFn, signal, hooks, { checkpointEvery: this.options.checkpointEvery });
  }

  async open(modelId: string): Promise<Blob> {
    const file = this.files.get(modelId);
    if (!file) throw new Error('The model file is missing.');
    return new Blob([file.bytes()]);
  }

  async remove(modelId: string): Promise<void> {
    this.files.delete(modelId);
  }

  describe(modelId: string): string {
    return `memory:${modelFileName(modelId)}`;
  }

  async persist(): Promise<boolean | null> {
    return null;
  }
}
