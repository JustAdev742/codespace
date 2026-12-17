// Model files in the origin private file system. Downloads run in a dedicated worker
// (download.worker.ts) that writes through a sync access handle; the engine reads the finished
// file as a File, which the browser pages in from disk rather than holding in memory.

import type { DownloadHooks, DownloadJob, DownloadOutcome } from './download';
import type { WorkerMessage, WorkerRequest } from './download.worker';
import { MODEL_DIR, modelFileName, type ModelFiles } from './files';

async function modelDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(MODEL_DIR, { create: true });
}

export class OpfsModelFiles implements ModelFiles {
  async download(job: DownloadJob, hooks: DownloadHooks, signal: AbortSignal): Promise<DownloadOutcome> {
    const worker = new Worker(new URL('./download.worker.ts', import.meta.url), { type: 'module', name: 'waystone-download' });
    const send = (message: WorkerRequest) => worker.postMessage(message);
    try {
      return await new Promise<DownloadOutcome>((resolve) => {
        const onAbort = () => send({ type: 'cancel' });
        signal.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
          const message = event.data;
          switch (message.type) {
            case 'progress':
              hooks.onProgress?.(message.received, message.total);
              break;
            case 'checkpoint':
              void hooks.onCheckpoint?.(message.checkpoint);
              break;
            case 'verifying':
              hooks.onVerifying?.();
              break;
            case 'response':
              hooks.onResponse?.({ url: message.url, finalUrl: message.finalUrl, status: message.status, ok: message.ok });
              break;
            case 'end':
              signal.removeEventListener('abort', onAbort);
              resolve(message.outcome);
              break;
          }
        };
        worker.onerror = (event) => {
          signal.removeEventListener('abort', onAbort);
          event.preventDefault();
          resolve({ ok: false, reason: 'storage', message: `The download could not run in this browser (${event.message || 'worker error'}).`, received: 0, keep: false });
        };
        if (signal.aborted) {
          resolve({ ok: false, reason: 'cancelled', received: 0 });
          return;
        }
        send({ type: 'start', job, dir: MODEL_DIR, file: modelFileName(job.modelId) });
      });
    } finally {
      worker.terminate();
    }
  }

  async open(modelId: string): Promise<Blob> {
    const dir = await modelDir();
    const handle = await dir.getFileHandle(modelFileName(modelId));
    return handle.getFile();
  }

  async remove(modelId: string): Promise<void> {
    const dir = await modelDir();
    try {
      await dir.removeEntry(modelFileName(modelId));
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
    }
  }

  describe(modelId: string): string {
    return `Browser storage (origin private file system): ${MODEL_DIR}/${modelFileName(modelId)}`;
  }

  async persist(): Promise<boolean | null> {
    try {
      return navigator.storage.persist ? await navigator.storage.persist() : null;
    } catch {
      return null;
    }
  }
}
