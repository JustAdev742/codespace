import { describe, expect, it } from 'vitest';
import { runDownload, type Checkpoint, type DownloadJob } from './download';
import { bytesOf, fakeServer, type ServedFile } from './fakes';
import { MemoryFile } from './files';
import { Sha256, sha256Hex } from './sha256';

const URL_A = 'https://huggingface.co/test/repo/resolve/abc/a.gguf';

function job(bytes: Uint8Array, patch: Partial<DownloadJob> = {}): DownloadJob {
  return { modelId: 'a', url: URL_A, fileName: 'a.gguf', bytes: bytes.length, sha256: sha256Hex(bytes), resume: null, ...patch };
}

function serve(file: ServedFile) {
  return fakeServer({ [URL_A]: file });
}

describe('runDownload', () => {
  it('stores the file and accepts it when the SHA-256 matches', async () => {
    const bytes = bytesOf(12_345);
    const server = serve({ bytes, chunk: 1000 });
    const sink = new MemoryFile();
    const progress: number[] = [];
    let verifying = false;
    const outcome = await runDownload(job(bytes), sink, server.fetch, new AbortController().signal, {
      onProgress: (received) => progress.push(received),
      onVerifying: () => (verifying = true),
    });
    expect(outcome).toEqual({ ok: true, sha256: sha256Hex(bytes), bytes: bytes.length, resumedFrom: 0 });
    expect(sink.bytes()).toEqual(bytes);
    expect(progress.at(-1)).toBe(bytes.length);
    expect(progress).toHaveLength(13);
    expect(verifying).toBe(true);
    expect(server.requests).toEqual([{ url: URL_A, range: null }]);
  });

  it('rejects a file whose SHA-256 does not match the catalog', async () => {
    const bytes = bytesOf(5000);
    const tampered = bytes.slice();
    tampered[4321] ^= 0xff;
    const server = serve({ bytes: tampered });
    const outcome = await runDownload(job(bytes), new MemoryFile(), server.fetch, new AbortController().signal);
    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.reason !== 'mismatch') throw new Error(`expected a mismatch, got ${JSON.stringify(outcome)}`);
    expect(outcome.sha256).toBe(sha256Hex(tampered));
    expect(outcome.sha256).not.toBe(sha256Hex(bytes));
    expect(outcome.message).toBe("Integrity check failed: a.gguf does not match the catalog's SHA-256 and was deleted");
  });

  it('accepts the catalog hash in upper case', async () => {
    const bytes = bytesOf(3000);
    const outcome = await runDownload(job(bytes, { sha256: sha256Hex(bytes).toUpperCase() }), new MemoryFile(), serve({ bytes }).fetch, new AbortController().signal);
    expect(outcome.ok).toBe(true);
  });

  it('stops when cancelled', async () => {
    const bytes = bytesOf(50_000);
    const controller = new AbortController();
    const outcome = await runDownload(job(bytes), new MemoryFile(), serve({ bytes, chunk: 1000 }).fetch, controller.signal, {
      onProgress: (received) => {
        if (received >= 10_000) controller.abort();
      },
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe('cancelled');
    expect(outcome.received).toBeGreaterThanOrEqual(10_000);
    expect(outcome.received).toBeLessThan(50_000);
  });

  it('keeps what arrived when the connection drops, and resumes from the last checkpoint with a Range request', async () => {
    const bytes = bytesOf(20_000, 5);
    const server = serve({ bytes, chunk: 1000, dropAfter: 11_500 });
    const sink = new MemoryFile();
    const checkpoints: Checkpoint[] = [];
    const first = await runDownload(job(bytes), sink, server.fetch, new AbortController().signal, { onCheckpoint: (c) => void checkpoints.push(c) }, { checkpointEvery: 4096, now: () => 42 });
    expect(first.ok).toBe(false);
    if (first.ok || first.reason !== 'network') throw new Error(`expected a network failure, got ${JSON.stringify(first)}`);
    expect(first.keep).toBe(true);
    expect(first.message).toMatch(/^The connection was lost after \d+ MB\. Press Install again to continue from where it stopped\.$/);
    expect(checkpoints.map((c) => c.offset)).toEqual([5000, 10_000]);
    const last = JSON.parse(JSON.stringify(checkpoints.at(-1))) as Checkpoint;
    expect(last).toMatchObject({ modelId: 'a', url: URL_A, sha256: sha256Hex(bytes), offset: 10_000, savedAt: 42 });

    const second = await runDownload(job(bytes, { resume: last }), sink, server.fetch, new AbortController().signal);
    expect(second).toEqual({ ok: true, sha256: sha256Hex(bytes), bytes: bytes.length, resumedFrom: 10_000 });
    expect(sink.bytes()).toEqual(bytes);
    expect(server.requests.map((r) => r.range)).toEqual([null, 'bytes=10000-']);
  });

  it('starts again from the beginning when the server ignores the Range header', async () => {
    const bytes = bytesOf(9000, 9);
    const sink = new MemoryFile();
    sink.write(bytes.subarray(0, 4000), 0);
    const resume: Checkpoint = { modelId: 'a', url: URL_A, sha256: sha256Hex(bytes), offset: 4000, hash: new Sha256().update(bytes.subarray(0, 4000)).exportState(), savedAt: 1 };
    const server = serve({ bytes, ignoreRange: true });
    const outcome = await runDownload(job(bytes, { resume }), sink, server.fetch, new AbortController().signal);
    expect(outcome).toEqual({ ok: true, sha256: sha256Hex(bytes), bytes: bytes.length, resumedFrom: 0 });
    expect(sink.bytes()).toEqual(bytes);
    expect(server.requests.map((r) => r.range)).toEqual(['bytes=4000-', null]);
  });

  it('ignores a checkpoint for another file', async () => {
    const bytes = bytesOf(6000, 2);
    const other = bytesOf(6000, 3);
    const sink = new MemoryFile();
    sink.write(other.subarray(0, 3000), 0);
    const resume: Checkpoint = { modelId: 'a', url: URL_A, sha256: sha256Hex(other), offset: 3000, hash: new Sha256().update(other.subarray(0, 3000)).exportState(), savedAt: 1 };
    const server = serve({ bytes });
    const outcome = await runDownload(job(bytes, { resume }), sink, server.fetch, new AbortController().signal);
    expect(outcome.ok).toBe(true);
    expect(sink.bytes()).toEqual(bytes);
    expect(server.requests.map((r) => r.range)).toEqual([null]);
  });

  it('refuses more bytes than the catalog lists', async () => {
    const bytes = bytesOf(4000);
    const outcome = await runDownload(job(bytes), new MemoryFile(), serve({ bytes, extra: 10 }).fetch, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: false, reason: 'size', keep: false, message: 'Integrity check failed: the server sent more data than the catalog lists for this file' });
  });

  it('reports a download that ends early, keeping it to continue later', async () => {
    const bytes = bytesOf(4000);
    const outcome = await runDownload(job(bytes, { bytes: 5000 }), new MemoryFile(), serve({ bytes }).fetch, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: false, reason: 'size', keep: true, received: 4000 });
  });

  it('reports an HTTP error', async () => {
    const bytes = bytesOf(100);
    const outcome = await runDownload(job(bytes), new MemoryFile(), serve({ bytes, status: 503 }).fetch, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: false, reason: 'http', message: 'The download server answered 503.', keep: false });
  });

  it('reports a server it cannot reach', async () => {
    const bytes = bytesOf(100);
    const unreachable = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const outcome = await runDownload(job(bytes), new MemoryFile(), unreachable, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: false, reason: 'network', keep: false, message: 'Could not reach the download server. Check the connection and try again.' });
  });

  it('reports storage that is full', async () => {
    const bytes = bytesOf(3000);
    const sink = new MemoryFile();
    sink.write = () => {
      throw new DOMException('quota', 'QuotaExceededError');
    };
    const outcome = await runDownload(job(bytes), sink, serve({ bytes }).fetch, new AbortController().signal);
    expect(outcome).toMatchObject({ ok: false, reason: 'storage', keep: false });
    if (!outcome.ok && 'message' in outcome) expect(outcome.message).toMatch(/no room left/);
  });
});
