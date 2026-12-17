// HTTP semantics for the in-browser API: the same status codes, error body and event-stream
// format as the desktop server (crates/server/src/http), produced as real Response objects so
// that src/api/client.ts reads them exactly as it reads the desktop's.

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiFailure';
  }

  static notFound(message: string): ApiFailure {
    return new ApiFailure(404, 'not_found', message);
  }

  static invalid(message: string): ApiFailure {
    return new ApiFailure(400, 'invalid', message);
  }

  static offline(what: string): ApiFailure {
    return new ApiFailure(409, 'offline', `Offline mode is on, so Waystone did not contact the network (${what}).`);
  }

  static memory(message: string): ApiFailure {
    return new ApiFailure(503, 'memory', `Not enough memory: ${message}`);
  }

  static engine(message: string): ApiFailure {
    return new ApiFailure(502, 'engine', `Model engine: ${message}`);
  }

  static unavailable(): ApiFailure {
    // Not the API's error shape on purpose: the client reads a bare 404 as "not in this build".
    return new ApiFailure(404, 'unavailable', '');
  }
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

export function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: JSON_HEADERS });
}

export function ok(): Response {
  return json({ ok: true });
}

export function failure(error: ApiFailure): Response {
  if (error.code === 'unavailable') return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  return json({ error: { code: error.code, message: error.message } }, error.status);
}

/** Any thrown value as the desktop would report it. */
export function toFailure(error: unknown): ApiFailure {
  if (error instanceof ApiFailure) return error;
  if (error instanceof Error && (error.name === 'QuotaExceededError' || error.name === 'UnknownError')) {
    return new ApiFailure(500, 'storage', `Storage: ${error.message || 'this browser refused to store the data.'}`);
  }
  return new ApiFailure(500, 'error', error instanceof Error && error.message ? error.message : 'Something went wrong.');
}

const encoder = new TextEncoder();

/** One server-sent event carrying a JSON payload, as the desktop writes it. */
export function sseFrame(value: unknown): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(value)}\n\n`);
}

export interface EventStream<T> {
  response: Response;
  send(value: T): void;
  close(): void;
  /** True once the reader has gone away (the page navigated, or the request was aborted). */
  readonly cancelled: boolean;
}

/**
 * A text/event-stream response that is written to while the work goes on. The work does not
 * depend on anyone reading: if the reader goes away, events are dropped and the work finishes
 * and stores its result anyway, as on the desktop.
 */
export function eventStream<T>(onCancel?: () => void): EventStream<T> {
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      cancelled = true;
      closed = true;
      onCancel?.();
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } }),
    send(value: T) {
      if (closed || !controller) return;
      try {
        controller.enqueue(sseFrame(value));
      } catch {
        closed = true;
      }
    },
    close() {
      if (closed || !controller) return;
      closed = true;
      try {
        controller.close();
      } catch {
        // already closed by the reader
      }
    },
    get cancelled() {
      return cancelled;
    },
  };
}

/** A file to save, with the desktop's Content-Disposition. */
export function attachment(title: string, contentType: string, extension: string, body: string): Response {
  const safe = [...title]
    .map((c) => (/[A-Za-z0-9_-]/.test(c) ? c : '-'))
    .join('')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const file = safe || 'conversation';
  return new Response(body, { status: 200, headers: { 'content-type': contentType, 'content-disposition': `attachment; filename="${file}.${extension}"`, 'cache-control': 'no-store' } });
}
