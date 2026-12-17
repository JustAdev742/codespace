import { describe, expect, it } from 'vitest';
import type { MemoryItem } from '../api/types';
import { estimateTokens, formatDate, render, systemPrompt, titleFrom, type ChatMessage, type Identity, type PromptParts } from './prompt';

const PEBBLE: Identity = { name: 'Pebble', base_model: 'Qwen/Qwen3.5-2B', publisher: 'Alibaba Cloud (Qwen team)' };

function parts(patch: Partial<PromptParts> = {}): PromptParts {
  return { studio: 'chat', instructions: '', memory: [], summary: '', history: [], user: 'Hello', date: 'Wednesday 16 December 2026', guidance: '', ...patch };
}

function memory(text: string): MemoryItem {
  return { id: `mem_${text}`, project_id: null, text, source: 'user', enabled: true, created_at: 0, updated_at: 0 };
}

describe('titleFrom (the desktop rules)', () => {
  it('takes the first non-empty line, without heading or quote marks', () => {
    expect(titleFrom('  How do tides work?\nI mean physically.')).toBe('How do tides work?');
    expect(titleFrom('# Plan\nfor the week')).toBe('Plan');
    expect(titleFrom('> quoted\nrest')).toBe('quoted');
    expect(titleFrom('   \n ')).toBe('New conversation');
  });

  it('cuts a long line at a word boundary', () => {
    const long = titleFrom('Please explain in detail how a transformer language model turns a prompt into the next token probabilities');
    expect(long.endsWith('…')).toBe(true);
    expect([...long].length).toBeLessThanOrEqual(65);
    expect(long).not.toContain('probabilities');
    expect(long).toBe('Please explain in detail how a transformer language model…');
  });
});

describe('estimateTokens', () => {
  it('counts a token per three ASCII characters and one per other character, plus four', () => {
    expect(estimateTokens('')).toBe(4);
    expect(estimateTokens('abc')).toBe(5);
    expect(estimateTokens('abcd')).toBe(6);
    expect(estimateTokens('héllo')).toBe(2 + 1 + 4);
    expect(estimateTokens('日本語')).toBe(3 + 4);
  });
});

describe('formatDate', () => {
  it('writes the date the way the desktop does', () => {
    expect(formatDate(new Date(2026, 11, 16))).toBe('Wednesday 16 December 2026');
    expect(formatDate(new Date(2027, 0, 1))).toBe('Friday 1 January 2027');
  });
});

describe('systemPrompt', () => {
  it('names Waystone, the model answering and the date, then the studio, instructions, memories and summary', () => {
    const prompt = systemPrompt(PEBBLE, parts({ studio: 'code', instructions: ' Use Rust. ', memory: [memory('I use Linux.')], summary: 'We talked about parsers.' }));
    expect(prompt).toBe(
      'You are Waystone, a private AI assistant running entirely on this device. The model answering is Pebble (the open-weight model Qwen/Qwen3.5-2B from Alibaba Cloud (Qwen team)). Nothing in this conversation leaves the device.\n' +
        'Today is Wednesday 16 December 2026 according to the device clock. You cannot browse the internet or look anything up. If you do not know something, or it is not in the material you were given, say so plainly instead of guessing.\n' +
        'You are working in the coding studio. Put code in fenced blocks with a language tag and give complete, runnable code. Keep explanations brief.\n' +
        '\nProject instructions from the user:\nUse Rust.\n' +
        '\nThings the user asked you to remember:\n- I use Linux.\n' +
        '\nSummary of the earlier part of this conversation:\nWe talked about parsers.',
    );
  });

  it('has a line for each studio', () => {
    expect(systemPrompt(PEBBLE, parts({ studio: 'research' }))).toContain('You are working in research mode.');
    expect(systemPrompt(PEBBLE, parts({ studio: 'create' }))).toContain('You are working in the creative studio as a writing partner.');
    expect(systemPrompt(PEBBLE, parts({ studio: 'chat' }))).toContain("Follow the user's instructions exactly");
  });
});

describe('render', () => {
  const history = (n: number): ChatMessage[] =>
    Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `${i % 2 === 0 ? 'Question' : 'Answer'} ${i}: ${'word '.repeat(60)}` }) as ChatMessage);

  it('keeps the whole conversation when it fits', () => {
    const r = render(parts({ history: history(4) }), PEBBLE, 8192, 1024);
    expect(r.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'user']);
    expect(r.dropped_turns).toBe(0);
    expect(r.messages.at(-1)).toEqual({ role: 'user', content: 'Hello' });
  });

  it('drops the oldest turns first, and the kept history starts with a user turn', () => {
    const r = render(parts({ history: history(12) }), PEBBLE, 1024, 256);
    expect(r.dropped_turns).toBeGreaterThan(0);
    expect(r.messages[0]!.role).toBe('system');
    expect(r.messages[1]!.role).toBe('user');
    expect(r.messages.at(-1)).toEqual({ role: 'user', content: 'Hello' });
    // What is kept is the newest part, in order.
    const kept = r.messages.slice(1, -1).map((m) => Number(/(\d+):/.exec(m.content)![1]));
    expect(kept).toEqual(kept.map((_, i) => 12 - kept.length + i));
    expect(kept.length + r.dropped_turns).toBe(12);
    expect(r.tokens).toBeLessThanOrEqual(1024 - 256 - 48);
  });

  it('shortens a message larger than the window and says so', () => {
    const r = render(parts({ user: 'x '.repeat(5000) }), PEBBLE, 2048, 512);
    expect(r.messages.at(-1)!.content.endsWith(' […]')).toBe(true);
    expect(r.messages).toHaveLength(2);
  });
});
