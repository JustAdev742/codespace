// Server-sent events over fetch.
//
// EventSource cannot send an Authorization header, so streams are read from a fetch body.
// The wire format is the one in docs/API.md: one `data: <json>` line per event, a blank
// line after it, and comment lines starting with `:` as keep-alives.

export interface SseSink<T> {
  /** The server accepted the request and the stream is open (no event has arrived yet). */
  onOpen?(): void;
  onEvent(value: T): void;
  /** A `data:` payload that is not valid JSON. The stream carries on. */
  onMalformed?(raw: string): void;
}

export interface SseParser {
  /** Feed decoded text. Chunks may end anywhere, even inside a line. */
  push(chunk: string): void;
  /** Call when the stream ends: an event without its closing blank line is still delivered. */
  end(): void;
}

/**
 * An incremental parser for a `text/event-stream` body carrying JSON payloads.
 * Follows the SSE rules that matter here: lines end with LF, CRLF or CR; several `data:`
 * lines of one event are joined with a newline; one optional space after the colon is
 * dropped; `:` lines and unknown fields are ignored.
 */
export function createSseParser<T>(sink: SseSink<T>): SseParser {
  let buffer = '';
  let data: string[] = [];
  // A chunk that ends in CR may be the first half of a CRLF pair.
  let pendingCr = false;

  const dispatch = () => {
    if (data.length === 0) return;
    const raw = data.join('\n');
    data = [];
    let value: T;
    try {
      value = JSON.parse(raw) as T;
    } catch {
      sink.onMalformed?.(raw);
      return;
    }
    sink.onEvent(value);
  };

  const line = (text: string) => {
    if (text === '') {
      dispatch();
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    if (field !== 'data') return;
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    data.push(value);
  };

  return {
    push(chunk: string) {
      if (chunk === '') return;
      if (pendingCr) {
        pendingCr = false;
        if (chunk.startsWith('\n')) chunk = chunk.slice(1);
      }
      buffer += chunk;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer.charCodeAt(i);
        if (ch !== 10 && ch !== 13) continue;
        line(buffer.slice(start, i));
        if (ch === 13) {
          if (i + 1 < buffer.length) {
            if (buffer.charCodeAt(i + 1) === 10) i++;
          } else {
            pendingCr = true;
          }
        }
        start = i + 1;
      }
      buffer = buffer.slice(start);
    },
    end() {
      if (buffer !== '') {
        line(buffer);
        buffer = '';
      }
      dispatch();
    },
  };
}

/**
 * Read a streaming response body to its end, delivering each event as it arrives.
 * Resolves when the server closes the stream; rejects if the connection drops or `signal`
 * aborts (with the usual AbortError).
 */
export async function readSse<T>(body: ReadableStream<Uint8Array>, sink: SseSink<T>, signal?: AbortSignal): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = createSseParser<T>(sink);
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // `stream: true` keeps a multi-byte character that straddles two chunks intact.
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.end();
    if (signal?.aborted) throw new DOMException('The stream was stopped.', 'AbortError');
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}
