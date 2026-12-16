import { describe, expect, it } from 'vitest';
import { createSseParser, readSse } from './sse';

function collect<T = unknown>() {
  const events: T[] = [];
  const malformed: string[] = [];
  const parser = createSseParser<T>({ onEvent: (value) => events.push(value), onMalformed: (raw) => malformed.push(raw) });
  return { events, malformed, parser };
}

describe('createSseParser', () => {
  it('delivers one event per data line followed by a blank line', () => {
    const { events, parser } = collect();
    parser.push('data: {"type":"text","text":"4"}\n\ndata: {"type":"text","text":"1"}\n\n');
    expect(events).toEqual([
      { type: 'text', text: '4' },
      { type: 'text', text: '1' },
    ]);
  });

  it('ignores keep-alive comment lines, including a bare colon', () => {
    const { events, parser } = collect();
    parser.push(':\n\n: keep-alive\n\ndata: {"n":1}\n\n:\n\n');
    expect(events).toEqual([{ n: 1 }]);
  });

  it('reassembles events split at arbitrary chunk boundaries', () => {
    const whole = 'data: {"type":"plan","card":{"kind":"math"}}\n\n:\n\ndata: {"type":"text","text":"héllo → ok"}\n\n';
    for (let size = 1; size <= 9; size++) {
      const { events, parser } = collect();
      for (let i = 0; i < whole.length; i += size) parser.push(whole.slice(i, i + size));
      expect(events).toEqual([
        { type: 'plan', card: { kind: 'math' } },
        { type: 'text', text: 'héllo → ok' },
      ]);
    }
  });

  it('accepts CRLF and bare CR line endings, even when CR and LF arrive in different chunks', () => {
    const { events, parser } = collect();
    parser.push('data: {"a":1}\r');
    parser.push('\n\r');
    parser.push('\ndata: {"a":2}\r\rdata: {"a":3}\r\n\r\n');
    expect(events).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
  });

  it('joins several data lines of one event with a newline', () => {
    const { events, parser } = collect();
    parser.push('data: {"a":\ndata: 1}\n\n');
    expect(events).toEqual([{ a: 1 }]);
  });

  it('drops exactly one space after the colon and accepts none', () => {
    const { events, parser } = collect();
    parser.push('data:{"a":1}\n\ndata:  {"a":2}\n\n');
    expect(events).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it('ignores other fields (event, id, retry) and lines without a colon', () => {
    const { events, parser } = collect();
    parser.push('event: message\nid: 7\nretry: 100\nnonsense\ndata: {"ok":true}\n\n');
    expect(events).toEqual([{ ok: true }]);
  });

  it('reports malformed JSON and carries on with the next event', () => {
    const { events, malformed, parser } = collect();
    parser.push('data: {"broken"\n\ndata: {"ok":true}\n\n');
    expect(malformed).toEqual(['{"broken"']);
    expect(events).toEqual([{ ok: true }]);
  });

  it('does not deliver an unfinished event until end() is called', () => {
    const { events, parser } = collect();
    parser.push('data: {"type":"done"}');
    expect(events).toEqual([]);
    parser.end();
    expect(events).toEqual([{ type: 'done' }]);
  });

  it('delivers nothing for an empty stream or blank lines alone', () => {
    const { events, parser } = collect();
    parser.push('');
    parser.push('\n\n\n');
    parser.end();
    expect(events).toEqual([]);
  });
});

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

describe('readSse', () => {
  it('decodes a multi-byte character that is split across two chunks', async () => {
    const bytes = new TextEncoder().encode('data: {"text":"naïve → 你好"}\n\n');
    // Cut inside the three-byte arrow and inside a CJK character.
    const cutA = bytes.indexOf(0xe2) + 1;
    const cutB = bytes.length - 6;
    const events: unknown[] = [];
    await readSse(streamOf([bytes.slice(0, cutA), bytes.slice(cutA, cutB), bytes.slice(cutB)]), { onEvent: (value) => events.push(value) });
    expect(events).toEqual([{ text: 'naïve → 你好' }]);
  });

  it('delivers a final event that has no closing blank line', async () => {
    const events: unknown[] = [];
    await readSse(streamOf([new TextEncoder().encode('data: {"type":"text","text":"a"}\n\ndata: {"type":"done"}')]), { onEvent: (value) => events.push(value) });
    expect(events).toEqual([{ type: 'text', text: 'a' }, { type: 'done' }]);
  });

  it('rejects with AbortError when the signal aborts mid-stream', async () => {
    const abort = new AbortController();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"n":1}\n\n'));
        // Never closes: only the abort ends it.
      },
    });
    const events: unknown[] = [];
    const reading = readSse(body, {
      onEvent: (value) => {
        events.push(value);
        abort.abort();
      },
    }, abort.signal);
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(events).toEqual([{ n: 1 }]);
  });
});
