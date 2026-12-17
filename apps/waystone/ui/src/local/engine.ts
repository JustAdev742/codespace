// The engine seen by the local API: load one model file, generate a streamed answer, stop.
// The real one (wllama-engine.ts) runs llama.cpp compiled to WebAssembly; tests use a fake.
// Also here: how much memory a model needs, and which installed model answers on this device.

import type { Assessment, Mode } from '../api/types';
import type { ChatMessage } from './prompt';
import type { InstalledModel } from './store';
import type { WebCatalogModel } from './catalog';

export interface Sampling {
  temperature: number;
  top_p: number;
  top_k: number;
  presence_penalty: number;
}

// The desktop's presets (crates/core/src/engine/mod.rs).
export const PRECISE: Sampling = { temperature: 0.3, top_p: 0.9, top_k: 20, presence_penalty: 0 };
export const THINK: Sampling = { temperature: 0.6, top_p: 0.95, top_k: 20, presence_penalty: 0 };
export const CHAT: Sampling = { temperature: 0.7, top_p: 0.9, top_k: 20, presence_penalty: 0.6 };
export const CREATIVE: Sampling = { temperature: 1.0, top_p: 0.95, top_k: 40, presence_penalty: 0.8 };

export type Finish = 'stop' | 'length' | 'cancelled';

/** A function the model may call, as llama.cpp's chat completion takes it. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, { type: string; description?: string }>; required?: string[] };
}

/** A call the model made: the arguments are the JSON text it wrote. */
export interface ToolCallOut {
  id: string;
  name: string;
  arguments: string;
}

/** The conversation as the engine reads it: the prompt's messages, plus tool calls and their results. */
export type EngineMessage = ChatMessage | { role: 'assistant'; content: string; tool_calls: ToolCallOut[] } | { role: 'tool'; content: string; tool_call_id: string };

export interface GenerateRequest {
  messages: EngineMessage[];
  maxTokens: number;
  sampling: Sampling;
  thinking: boolean;
  /** Functions offered to the model; it answers with calls instead of text when it uses one. */
  tools?: ToolSpec[];
  signal: AbortSignal;
  onText(delta: string): void;
  onReasoning(delta: string): void;
}

export interface Draft {
  content: string;
  reasoning: string;
  /** Calls the model made to the tools offered (none when no tools were). */
  tool_calls: ToolCallOut[];
  finish: Finish;
  prompt_tokens: number;
  cached_tokens: number;
  completion_tokens: number;
  ms: number;
  gen_tps: number;
  prompt_tps: number;
}

export interface LoadOptions {
  ctx: number;
  /** Null: let the engine decide (half the logical cores, when the page is cross-origin isolated). */
  threads: number | null;
  useGpu: boolean;
  /**
   * A model that runs on the expert-pager engine (catalog `engine: 'pager'`): the files of all its parts, in order (the
   * `file` given to `load` is the first), with the expert cache's size and the tokens per step.
   */
  pager?: { files: Blob[]; cacheMiB: number; ubatch: number };
}

/** The expert-pager engine's settings, as measured for Qwen4 in docs/BIG-MODELS.md: a 128 MiB expert cache and 4 tokens
 *  per step, so that the cache need hold only the experts four tokens use. */
export const PAGER_SETTINGS = { cacheMiB: 128, ubatch: 4 } as const;

export interface LoadedModel {
  modelId: string;
  ctx: number;
  loadMs: number;
  threads: number;
  multithread: boolean;
  /** Which WebAssembly build runs: the main one, or the compat one Safari needs. */
  build: 'main' | 'compat' | 'fake';
  gpu: boolean;
}

export interface Engine {
  loaded(): LoadedModel | null;
  load(modelId: string, file: Blob, options: LoadOptions): Promise<LoadedModel>;
  unload(): Promise<void>;
  /** Resolves with what was written, also when stopped (finish `cancelled`). */
  generate(request: GenerateRequest): Promise<Draft>;
}

// ---- memory ----

const MiB = 1024 * 1024;
/** The smallest context a model is loaded with when memory is short. */
export const MIN_CTX = 2048;

/** The desktop's estimate: weights, KV cache for the context, and 250 MB of working space. */
export function needMb(bytes: number, ctx: number, kvBytesPerToken: number): number {
  return Math.ceil(bytes / MiB + (ctx * kvBytesPerToken) / MiB + 250);
}

/**
 * Memory a model needs with `ctx` tokens of context, in MiB: the desktop's estimate from the file size, or, for a model
 * whose weights stay in storage, its measured figure plus the cache for any context beyond the one it was measured with.
 */
export function memoryMb(model: Pick<WebCatalogModel, 'file' | 'memory_mb' | 'default_ctx' | 'kv_bytes_per_token'>, ctx: number): number {
  if (model.memory_mb !== undefined) return Math.ceil(model.memory_mb + (Math.max(0, ctx - model.default_ctx) * model.kv_bytes_per_token) / MiB);
  return needMb(model.file.bytes, ctx, model.kv_bytes_per_token);
}

export interface Budget {
  /** Memory a loaded model may use in this browser tab. */
  mb: number;
  /** How the figure was arrived at, in a sentence. */
  basis: string;
}

const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

export function assess(model: WebCatalogModel, budget: Budget, crashed: boolean): Assessment {
  const need = memoryMb(model, model.default_ctx);
  const needMin = memoryMb(model, Math.min(MIN_CTX, model.default_ctx));
  let fit: Assessment['fit'];
  let reason: string;
  if (crashed) {
    fit = 'too_big';
    reason = `The browser closed Waystone while it was loading this model here, so it is probably too large for this device. ${budget.basis}`;
  } else if (need <= budget.mb * 0.75) {
    fit = 'good';
    reason = `Needs about ${gb(need)}. ${budget.basis}`;
  } else if (need <= budget.mb) {
    fit = 'tight';
    reason = `Needs about ${gb(need)}, which leaves little room. ${budget.basis}`;
  } else if (needMin <= budget.mb) {
    fit = 'tight';
    reason = `Needs about ${gb(needMin)} with a shorter context window, and leaves little room. ${budget.basis}`;
  } else {
    fit = 'too_big';
    reason = `Needs about ${gb(needMin)}, more than this browser can give it. ${budget.basis}`;
  }
  return { fit, need_mb: need, device: 'cpu', est_tps: 0, tps_is_measured: false, enough_disk: true, reason };
}

/** The context to load with: the setting or the model's default, shortened until it fits. */
export function contextFor(model: WebCatalogModel, budget: Budget, requested: number | null): number {
  let ctx = Math.max(MIN_CTX, Math.min(requested ?? model.default_ctx, model.context_max || Number.MAX_SAFE_INTEGER));
  while (ctx > MIN_CTX && memoryMb(model, ctx) > budget.mb) ctx = Math.max(MIN_CTX, Math.floor(ctx / 2));
  return ctx;
}

// ---- which model answers ----

export interface Choice {
  model: InstalledModel;
  /** Why this one, in sentences for the route card. */
  notes: string[];
}

/**
 * One model answers each message on this device, chosen by memory and mode:
 * speed takes the smallest installed model, balanced the largest that fits comfortably, max
 * the largest that fits at all. A pinned model is always honoured.
 */
export function chooseModel(installed: InstalledModel[], budget: Budget, mode: Mode, pinned: string | null, crashed: ReadonlySet<string>): Choice | { error: string } {
  const chat = installed.filter((m) => m.entry.role === 'chat');
  if (pinned) {
    const model = chat.find((m) => m.id === pinned);
    if (!model) return { error: `The model this conversation is pinned to (${pinned}) is not installed on this device. Install it again or unpin it.` };
    return { model, notes: [`${model.entry.name} answered because this conversation is pinned to it.`] };
  }
  // An experimental model answers only when the user picks it for a conversation.
  const regular = chat.filter((m) => !m.entry.experimental);
  if (regular.length === 0 && chat.length > 0) {
    return { error: `The only model installed here, ${chat[0]!.entry.name}, is experimental: it answers only in a conversation you pin to it (the model button by the message box). Install another model to have one chosen for you.` };
  }
  if (chat.length === 0) return { error: 'No model is installed on this device yet. Open Models and install one first.' };
  const sized = regular
    .map((m) => ({ model: m, fit: assess(m.entry, budget, crashed.has(m.id)).fit }))
    .sort((a, b) => a.model.entry.file.bytes - b.model.entry.file.bytes);
  const usable = sized.filter((s) => s.fit !== 'too_big');
  if (usable.length === 0) {
    const smallest = sized[0]!.model.entry;
    const basis = budget.basis.charAt(0).toLowerCase() + budget.basis.slice(1).replace(/\.$/, '');
    return { error: `none of the installed models fits in this browser's memory (the smallest, ${smallest.name}, needs about ${gb(memoryMb(smallest, MIN_CTX))}; ${basis}). Install a smaller model.` };
  }
  const good = usable.filter((s) => s.fit === 'good');
  let pick: (typeof usable)[number];
  let why: string;
  if (mode === 'speed') {
    pick = usable[0]!;
    why = 'Speed mode uses the smallest installed model.';
  } else if (mode === 'max') {
    pick = usable.at(-1)!;
    why = 'Max mode uses the largest installed model that fits in memory.';
  } else if (good.length > 0) {
    pick = good.at(-1)!;
    why = 'Balanced mode uses the largest installed model that fits comfortably in memory.';
  } else {
    pick = usable[0]!;
    why = 'No installed model fits comfortably in memory, so balanced mode uses the smallest.';
  }
  const notes = [why];
  if (usable.length === 1 && regular.length === 1) notes[0] = `${pick.model.entry.name} is the only model installed on this device${chat.length > 1 ? ' that is chosen automatically' : ''}.`;
  for (const s of sized) {
    if (s.model.id === pick.model.id) continue;
    if (s.fit === 'too_big') notes.push(`${s.model.entry.name} is installed but does not fit in memory here.`);
  }
  if (pick.fit === 'tight') notes.push(`${pick.model.entry.name} only just fits in this browser's memory.`);
  return { model: pick.model, notes };
}
