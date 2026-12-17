// Runs one model download off the main thread: bytes go straight into the origin private
// file system through a sync access handle (the one OPFS write path Safari has supported
// since iOS 15.2), and hashing a gigabyte does not stall the interface.

import { runDownload, type ByteSink, type Checkpoint, type DownloadJob, type DownloadOutcome, type ResponseInfo } from './download';

export type WorkerRequest = { type: 'start'; job: DownloadJob; dir: string; file: string } | { type: 'cancel' };

export type WorkerMessage =
  | { type: 'progress'; received: number; total: number }
  | { type: 'checkpoint'; checkpoint: Checkpoint }
  | { type: 'verifying' }
  | ({ type: 'response' } & ResponseInfo)
  | { type: 'end'; outcome: DownloadOutcome };

interface SyncHandle {
  getSize(): number | Promise<number>;
  truncate(size: number): void | Promise<void>;
  write(buffer: Uint8Array, options: { at: number }): number | Promise<number>;
  flush(): void | Promise<void>;
  close(): void | Promise<void>;
}

// The project is typed for the DOM; this is the little of the worker scope it uses.
const scope = self as unknown as { postMessage(message: WorkerMessage): void; onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null };
const controller = new AbortController();
let lastProgress = 0;

function post(message: WorkerMessage): void {
  scope.postMessage(message);
}

async function start(job: DownloadJob, dirName: string, fileName: string): Promise<void> {
  let handle: SyncHandle | null = null;
  let outcome: DownloadOutcome;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(dirName, { create: true });
    const file = await dir.getFileHandle(fileName, { create: true });
    handle = (await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle()) as SyncHandle;
    const h = handle;
    const sink: ByteSink = {
      size: () => h.getSize(),
      truncate: (size) => h.truncate(size),
      async write(chunk, at) {
        let written = 0;
        while (written < chunk.length) {
          const n = await h.write(chunk.subarray(written), { at: at + written });
          if (!n) throw new Error('the file system accepted no bytes');
          written += n;
        }
      },
      flush: () => h.flush(),
    };
    outcome = await runDownload(job, sink, (input, init) => fetch(input, init), controller.signal, {
      onProgress(received, total) {
        const now = Date.now();
        if (now - lastProgress < 200 && received < total) return;
        lastProgress = now;
        post({ type: 'progress', received, total });
      },
      onCheckpoint: (checkpoint) => post({ type: 'checkpoint', checkpoint }),
      onVerifying: () => post({ type: 'verifying' }),
      onResponse: (info) => post({ type: 'response', ...info }),
    });
  } catch (error) {
    const quota = error instanceof Error && error.name === 'QuotaExceededError';
    outcome = {
      ok: false,
      reason: 'storage',
      message: quota ? 'This browser has no room left for the model. Free some space on the device and try again.' : `This browser would not store the model file (${error instanceof Error ? error.message : String(error)}).`,
      received: 0,
      keep: false,
    };
  } finally {
    try {
      await handle?.close();
    } catch {
      // Closing can only fail if the handle is already closed.
    }
  }
  post({ type: 'end', outcome });
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === 'start') void start(message.job, message.dir, message.file);
  else if (message.type === 'cancel') controller.abort();
};
