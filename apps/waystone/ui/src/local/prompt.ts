// What the model is told, ported line for line from the desktop (crates/core/src/context.rs and
// app/chat.rs) so that Waystone is the same assistant on a phone as on a computer.

import type { MemoryItem, Message, Studio } from '../api/types';

export interface Identity {
  /** Role name in the Waystone family, e.g. "Pebble". */
  name: string;
  /** The open-weight model actually running, e.g. "Qwen/Qwen3.5-2B". */
  base_model: string;
  publisher: string;
  /** Set when a service the user added answers, at this host: the prompt must not claim the conversation stays on the device. */
  service_host?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface PromptParts {
  studio: Studio | string;
  instructions: string;
  memory: MemoryItem[];
  summary: string;
  /** Earlier turns, oldest first, without the message being answered. */
  history: ChatMessage[];
  user: string;
  /** e.g. "Wednesday 16 December 2026". */
  date: string;
  guidance: string;
}

export interface Rendered {
  messages: ChatMessage[];
  tokens: number;
  dropped_turns: number;
}

/** The desktop's estimate: a token per three ASCII characters, one per other character. */
export function estimateTokens(text: string): number {
  let chars = 0;
  let nonAscii = 0;
  for (const c of text) {
    chars++;
    if (c.codePointAt(0)! > 0x7f) nonAscii++;
  }
  return Math.ceil((chars - nonAscii) / 3) + nonAscii + 4;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The device's local date as the desktop writes it: "Wednesday 16 December 2026". */
export function formatDate(date: Date): string {
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** "16 December 2026", for exports. */
export function formatDay(date: Date): string {
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function systemPrompt(identity: Identity, parts: PromptParts): string {
  let s: string;
  if (identity.service_host) {
    s = 'You are Waystone, an AI assistant. ';
    s += `The model answering is ${identity.base_model}, at ${identity.service_host}, a service the user chose for this conversation. `;
    s += 'This conversation is sent to that service.\n';
  } else {
    s = 'You are Waystone, a private AI assistant running entirely on this device. ';
    s += `The model answering is ${identity.name} (the open-weight model ${identity.base_model} from ${identity.publisher}). `;
    s += 'Nothing in this conversation leaves the device.\n';
  }
  s += `Today is ${parts.date} according to the device clock. `;
  s += 'You cannot browse the internet or look anything up. If you do not know something, or it is not in the material you were given, say so plainly instead of guessing.\n';
  switch (parts.studio) {
    case 'code':
      s += 'You are working in the coding studio. Put code in fenced blocks with a language tag and give complete, runnable code. Keep explanations brief.\n';
      break;
    case 'research':
      s += 'You are working in research mode. Base answers on the numbered sources when they are provided and cite them like [1]. Separate what the sources state from your own inference.\n';
      break;
    case 'create':
      s += 'You are working in the creative studio as a writing partner. Match the requested form, tone and length.\n';
      break;
    default:
      s += "Follow the user's instructions exactly, including any requested format or length.\n";
  }
  if (parts.guidance) s += `${parts.guidance.trim()}\n`;
  if (parts.instructions.trim()) s += `\nProject instructions from the user:\n${parts.instructions.trim()}\n`;
  if (parts.memory.length > 0) {
    s += '\nThings the user asked you to remember:\n';
    for (const m of parts.memory) s += `- ${m.text.trim()}\n`;
  }
  if (parts.summary.trim()) s += `\nSummary of the earlier part of this conversation:\n${parts.summary.trim()}\n`;
  return s.trimEnd();
}

function cutToTokens(text: string, tokens: number): string {
  const limit = Math.max(0, tokens) * 3;
  const chars = [...text];
  if (chars.length <= limit) return text;
  return `${chars.slice(0, limit).join('')} […]`;
}

/**
 * The conversation for a model with `ctx` tokens of context, keeping `reserve` free for the
 * answer. The newest turns that fit are kept; the kept history starts with a user turn.
 */
export function render(parts: PromptParts, identity: Identity, ctx: number, reserve: number): Rendered {
  const budget = Math.max(256, ctx - reserve - 48);
  const system = systemPrompt(identity, parts);
  let used = estimateTokens(system);
  let user = parts.user;
  let userTokens = estimateTokens(user);
  if (used + userTokens > budget) {
    user = cutToTokens(user, Math.max(0, budget - (used + 24)));
    userTokens = estimateTokens(user);
  }
  used += userTokens;

  const turns = parts.history.filter((m) => m.role !== 'system' && m.content.trim() !== '');
  const kept: ChatMessage[] = [];
  let dropped = 0;
  let full = false;
  for (let i = turns.length - 1; i >= 0; i--) {
    const m = turns[i]!;
    const cost = estimateTokens(m.content) + 6;
    if (!full && used + cost <= budget) {
      used += cost;
      kept.push(m);
    } else {
      full = true;
      dropped++;
    }
  }
  kept.reverse();
  while (kept.length > 0 && kept[0]!.role !== 'user') {
    kept.shift();
    dropped++;
  }
  return { messages: [{ role: 'system', content: system }, ...kept, { role: 'user', content: user }], tokens: used, dropped_turns: dropped };
}

/** A short title from the first message: its first line, trimmed to a readable length. */
export function titleFrom(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '') ?? 'New conversation';
  const stripped = line.replace(/^[#>\-* ]+/, '');
  const chars = [...stripped];
  let title = stripped;
  if (chars.length > 64) {
    // Cut at a word boundary rather than mid-word.
    title = chars.slice(0, 63).join('');
    const space = title.lastIndexOf(' ');
    if (space > 24) title = title.slice(0, space);
    title += '…';
  }
  return title === '' ? 'New conversation' : title;
}

/** The conversation as Markdown, as the desktop exports it. */
export function exportMarkdown(title: string, messages: Message[], today: Date): string {
  let out = `# ${title}\n\n`;
  out += `*Exported from Waystone on ${formatDay(today)}. Every answer was generated on the device.*\n`;
  for (const m of messages) {
    if ((m.role !== 'user' && m.role !== 'assistant') || !m.content.trim()) continue;
    if (m.role === 'user') {
      out += '\n## You\n\n';
    } else {
      const by = m.route?.answered_by;
      out += by ? `\n## Waystone (${by.name} · ${by.base_model})\n\n` : '\n## Waystone\n\n';
    }
    out += `${m.content.trim()}\n`;
  }
  return out;
}
