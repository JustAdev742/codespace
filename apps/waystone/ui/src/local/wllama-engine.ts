// The real engine: llama.cpp compiled to WebAssembly (@wllama/wllama 4.1.0). Both of its builds
// are served by this site: the main build, and the compat build that Safari needs (no JSPI, no
// relaxed SIMD). wllama would otherwise fetch the compat build from a CDN; it never does here.
//
// A model in the catalog with `engine: 'pager'` runs on the same two builds compiled with the
// expert pager and the layer streamer (engine/): its files are re-split, without copying, into
// parts a 32-bit engine can open (gguf-resplit.ts), and its experts, layers and token tables are
// read from those files as the model runs.

import { Wllama, WllamaAbortError, type ChatCompletionChunk, type ChatCompletionMessage, type LoadModelParams } from '@wllama/wllama';
import { isWebKit } from '../lib/webgpu';
import { parseGguf, planResplit } from './gguf-resplit';
import type { Draft, Engine, EngineMessage, GenerateRequest, LoadedModel, LoadOptions } from './engine';

export interface WasmAssets {
  /** URL of wllama's main build. */
  main: string;
  /** URL of the compat build (@wllama/wllama-compat, same release). */
  compat: string;
  /** The two builds with the expert pager, for models that read their weights from storage. */
  pager?: { main: string; compat: string };
}

/**
 * A model's files as the parts the pager engine opens: each a new header and byte ranges of the files, as one `File`
 * made of slices (the browser reads the slices from storage; nothing is copied). The first part says
 * `wllama.stream_dense`, so the layers' weights stay in storage too.
 */
export async function pagerParts(files: Blob[]): Promise<File[]> {
  const headers = [];
  for (let i = 0; i < files.length; i++) {
    const blob = files[i]!;
    headers.push(await parseGguf(async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()), i));
  }
  return planResplit(headers, 'model', { streamDense: true }).map(
    (part) => new File([part.header as Uint8Array<ArrayBuffer>, ...part.pieces.map((piece) => ('zeros' in piece ? new Uint8Array(piece.zeros) : files[piece.file]!.slice(piece.start, piece.end)))], part.name),
  );
}

const quiet = {
  debug: () => {},
  log: () => {},
  warn: (...args: unknown[]) => console.warn('[llama.cpp]', ...args),
  error: (...args: unknown[]) => console.error('[llama.cpp]', ...args),
};

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

interface Timings {
  cache_n?: number;
  prompt_n?: number;
  prompt_ms?: number;
  prompt_per_second?: number;
  predicted_n?: number;
  predicted_ms?: number;
  predicted_per_second?: number;
}

export class WllamaEngine implements Engine {
  private wllama: Wllama | null = null;
  private current: LoadedModel | null = null;

  constructor(private readonly assets: WasmAssets) {}

  static version(): string {
    return Wllama.getLibllamaVersion();
  }

  loaded(): LoadedModel | null {
    return this.current;
  }

  async load(modelId: string, file: Blob, options: LoadOptions): Promise<LoadedModel> {
    await this.unload();
    if (options.pager) return this.startPager(modelId, options, options.pager);
    const userAgent = typeof navigator !== 'undefined' ? (navigator.userAgent ?? '') : '';
    // WebKit's WebGPU cannot run this llama.cpp build (see isWebKit): the processor there.
    const gpu = options.useGpu && !isWebKit(userAgent);
    if (!gpu) return this.start(modelId, file, options, false);
    try {
      return await this.start(modelId, file, options, true);
    } catch (error) {
      // A browser's WebGPU can fail where its processor works: try once more without it.
      console.warn('[llama.cpp] Loading with WebGPU failed; loading on the processor instead.', error);
      return this.start(modelId, file, options, false);
    }
  }

  private async start(modelId: string, file: Blob, options: LoadOptions, gpu: boolean): Promise<LoadedModel> {
    const wllama = new Wllama({ default: this.assets.main }, { logger: quiet, suppressNativeLog: true });
    // Never the CDN: the compat build is a file of this site.
    wllama.setCompat({ wasm: this.assets.compat });
    const params: LoadModelParams = {
      n_ctx: options.ctx,
      // One conversation at a time on a phone: one slot, the whole context for it.
      n_parallel: 1,
      jinja: true,
      reasoning_format: 'deepseek',
      ...(options.threads ? { n_threads: options.threads } : {}),
      // No layers on the GPU also keeps wllama from starting WebGPU at all.
      ...(gpu ? {} : { n_gpu_layers: 0 }),
    };
    const started = performance.now();
    try {
      await wllama.loadModel([file], params);
    } catch (error) {
      await wllama.exit().catch(() => undefined);
      throw error;
    }
    const resources = (wllama as unknown as { getWorkerResources?: () => { compat?: boolean } }).getWorkerResources?.();
    this.wllama = wllama;
    this.current = {
      modelId,
      ctx: wllama.getLoadedContextInfo().n_ctx || options.ctx,
      loadMs: Math.round(performance.now() - started),
      threads: wllama.isMultithread() ? wllama.getNumThreads() : 1,
      multithread: wllama.isMultithread(),
      build: resources?.compat ? 'compat' : 'main',
      // WebGPU allowed and offered by the browser (llama.cpp still falls back to the CPU without an adapter).
      gpu: gpu && wllama.isSupportWebGPU(),
    };
    return this.current;
  }

  /** A model whose weights stay in storage: the pager builds, on the processor, with the experts read through a cache. */
  private async startPager(modelId: string, options: LoadOptions, pager: NonNullable<LoadOptions['pager']>): Promise<LoadedModel> {
    if (!this.assets.pager) throw new Error('this build of Waystone has no engine for models read from storage');
    const started = performance.now();
    const parts = await pagerParts(pager.files);
    const wllama = new Wllama({ default: this.assets.pager.main }, { logger: quiet, suppressNativeLog: true });
    wllama.setCompat({ wasm: this.assets.pager.compat });
    const params: LoadModelParams = {
      n_ctx: options.ctx,
      n_parallel: 1,
      jinja: true,
      reasoning_format: 'deepseek',
      n_gpu_layers: 0,
      ...(options.threads ? { n_threads: options.threads } : {}),
      moe_disk: true,
      moe_cache_mib: pager.cacheMiB,
      n_ubatch: pager.ubatch,
      n_batch: 512,
    };
    try {
      await wllama.loadModel(parts, params);
    } catch (error) {
      await wllama.exit().catch(() => undefined);
      throw error;
    }
    const resources = (wllama as unknown as { getWorkerResources?: () => { compat?: boolean } }).getWorkerResources?.();
    this.wllama = wllama;
    this.current = {
      modelId,
      ctx: wllama.getLoadedContextInfo().n_ctx || options.ctx,
      loadMs: Math.round(performance.now() - started),
      threads: wllama.isMultithread() ? wllama.getNumThreads() : 1,
      multithread: wllama.isMultithread(),
      build: resources?.compat ? 'compat' : 'main',
      gpu: false,
    };
    return this.current;
  }

  async unload(): Promise<void> {
    const wllama = this.wllama;
    this.wllama = null;
    this.current = null;
    if (wllama) await wllama.exit().catch(() => undefined);
  }

  async generate(request: GenerateRequest): Promise<Draft> {
    const wllama = this.wllama;
    if (!wllama) throw new Error('No model is loaded.');
    let content = '';
    let reasoning = '';
    // Streamed tool calls arrive in pieces, keyed by their index.
    const calls: { id: string; name: string; arguments: string }[] = [];
    let finish: Draft['finish'] = 'stop';
    let usage: Usage | null = null;
    let timings: Timings | null = null;
    let chunks = 0;
    const started = performance.now();
    let firstToken = 0;
    try {
      await wllama.createChatCompletion({
        messages: request.messages.map(toWllama),
        ...(request.tools && request.tools.length > 0
          ? { tools: request.tools.map((tool) => ({ type: 'function' as const, function: { name: tool.name, description: tool.description, parameters: tool.parameters } })), tool_choice: 'auto' as const }
          : {}),
        stream: true,
        abortSignal: request.signal,
        max_tokens: request.maxTokens,
        temperature: request.sampling.temperature,
        top_p: request.sampling.top_p,
        top_k: request.sampling.top_k,
        presence_penalty: request.sampling.presence_penalty,
        cache_prompt: true,
        chat_template_kwargs: { enable_thinking: request.thinking },
        onData: (chunk: ChatCompletionChunk) => {
          const choice = chunk.choices?.[0];
          const delta = choice?.delta as { content?: string | null; reasoning_content?: string | null; tool_calls?: ChatCompletionChunk['choices'][number]['delta']['tool_calls'] } | undefined;
          for (const piece of delta?.tool_calls ?? []) {
            const call = (calls[piece.index] ??= { id: '', name: '', arguments: '' });
            if (piece.id) call.id = piece.id;
            if (piece.function?.name) call.name += piece.function.name;
            if (piece.function?.arguments) call.arguments += piece.function.arguments;
          }
          if (delta?.reasoning_content) {
            reasoning += delta.reasoning_content;
            request.onReasoning(delta.reasoning_content);
          }
          if (delta?.content) {
            if (!firstToken) firstToken = performance.now();
            content += delta.content;
            chunks++;
            request.onText(delta.content);
          }
          if (choice?.finish_reason === 'length') finish = 'length';
          if (chunk.usage) usage = chunk.usage as Usage;
          if (chunk.timings) timings = chunk.timings as Timings;
        },
      } as Parameters<Wllama['createChatCompletion']>[0] & { presence_penalty: number });
    } catch (error) {
      if (!(error instanceof WllamaAbortError || (error instanceof Error && error.name === 'AbortError') || request.signal.aborted)) throw error;
      finish = 'cancelled';
    }
    if (request.signal.aborted) finish = 'cancelled';
    const elapsed = performance.now() - started;
    const t = timings as Timings | null;
    const u = usage as Usage | null;
    const completion = u?.completion_tokens ?? t?.predicted_n ?? chunks;
    const prompt = u?.prompt_tokens ?? (t ? (t.prompt_n ?? 0) + (t.cache_n ?? 0) : 0);
    const genMs = t?.predicted_ms ?? (firstToken ? performance.now() - firstToken : 0);
    return {
      content,
      reasoning,
      tool_calls: calls.filter((c) => c.name).map((c, i) => ({ id: c.id || `call_${i}`, name: c.name, arguments: c.arguments })),
      finish,
      prompt_tokens: prompt,
      cached_tokens: u?.prompt_tokens_details?.cached_tokens ?? t?.cache_n ?? 0,
      completion_tokens: completion,
      ms: Math.round(elapsed),
      gen_tps: round1(t?.predicted_per_second ?? (genMs > 0 ? (completion * 1000) / genMs : 0)),
      prompt_tps: round1(t?.prompt_per_second ?? 0),
    };
  }
}

/** The engine's messages in the shape llama.cpp's chat completion takes. */
function toWllama(message: EngineMessage): ChatCompletionMessage {
  if (message.role === 'tool') return { role: 'tool', content: message.content, tool_call_id: message.tool_call_id };
  if (message.role === 'assistant' && 'tool_calls' in message) {
    return { role: 'assistant', content: message.content, tool_calls: message.tool_calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) };
  }
  return { role: message.role, content: message.content };
}

function round1(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}
