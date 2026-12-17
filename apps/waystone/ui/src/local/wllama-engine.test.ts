import { afterEach, describe, expect, it, vi } from 'vitest';

// wllama itself needs a browser: a stand-in records how each model load was asked for.
const state = vi.hoisted(() => ({
  loads: [] as Record<string, unknown>[],
  exits: 0,
  /** Loads that keep WebGPU on fail, as they do in WebKit 26.6. */
  gpuFails: false,
  /** Every load fails. */
  allFail: false,
  /** What createChatCompletion was asked, and the chunks it streams back. */
  completions: [] as Record<string, unknown>[],
  chunks: [] as unknown[],
}));

vi.mock('@wllama/wllama', () => {
  class WllamaAbortError extends Error {}
  class Wllama {
    static getLibllamaVersion() {
      return 'test';
    }
    setCompat() {}
    async loadModel(_files: Blob[], params: Record<string, unknown>) {
      state.loads.push(params);
      if (state.allFail) throw new Error('out of memory');
      if (state.gpuFails && params.n_gpu_layers !== 0) throw new TypeError('Member GPUBindGroupEntry.resource is required');
    }
    async exit() {
      state.exits++;
    }
    getLoadedContextInfo() {
      return { n_ctx: 4096 };
    }
    isMultithread() {
      return false;
    }
    getNumThreads() {
      return 1;
    }
    isSupportWebGPU() {
      return true;
    }
    async createChatCompletion(options: Record<string, unknown> & { onData: (chunk: unknown) => void }) {
      state.completions.push(options);
      for (const chunk of state.chunks) options.onData(chunk);
    }
  }
  return { Wllama, WllamaAbortError };
});

import { WllamaEngine } from './wllama-engine';

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const gpuOn = { ctx: 4096, threads: 0, useGpu: true };

function engine(userAgent: string): WllamaEngine {
  vi.stubGlobal('navigator', { userAgent });
  return new WllamaEngine({ main: '/wllama/wllama.wasm', compat: '/wllama/wllama-compat.wasm' });
}

const model = () => new Blob(['gguf']);

afterEach(() => {
  Object.assign(state, { loads: [], exits: 0, gpuFails: false, allFail: false, completions: [], chunks: [] });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WllamaEngine.load', () => {
  it('keeps WebGPU off in WebKit, where this llama.cpp build cannot use it', async () => {
    const loaded = await engine(SAFARI).load('pebble-lite', model(), gpuOn);
    expect(state.loads).toEqual([expect.objectContaining({ n_gpu_layers: 0 })]);
    expect(loaded.gpu).toBe(false);
  });

  it('lets llama.cpp use WebGPU in other browsers when the setting allows it', async () => {
    const loaded = await engine(CHROME).load('pebble-lite', model(), gpuOn);
    expect(state.loads).toHaveLength(1);
    expect(state.loads[0]).not.toHaveProperty('n_gpu_layers');
    expect(loaded.gpu).toBe(true);
  });

  it('never uses WebGPU when the setting is off', async () => {
    const loaded = await engine(CHROME).load('pebble-lite', model(), { ...gpuOn, useGpu: false });
    expect(state.loads).toEqual([expect.objectContaining({ n_gpu_layers: 0 })]);
    expect(loaded.gpu).toBe(false);
  });

  it('loads on the processor once more when loading with WebGPU fails, and frees the failed attempt', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.gpuFails = true;
    const loaded = await engine(CHROME).load('pebble-lite', model(), gpuOn);
    expect(state.loads.map((params) => params.n_gpu_layers)).toEqual([undefined, 0]);
    expect(state.exits).toBe(1);
    expect(loaded.gpu).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('reports the error when the processor load fails too', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.allFail = true;
    await expect(engine(CHROME).load('pebble-lite', model(), gpuOn)).rejects.toThrow('out of memory');
    expect(state.loads).toHaveLength(2);
    await expect(engine(SAFARI).load('pebble-lite', model(), gpuOn)).rejects.toThrow('out of memory');
    expect(state.loads).toHaveLength(3);
  });
});

describe('WllamaEngine.generate', () => {
  const request = (patch: Record<string, unknown> = {}) => ({
    messages: [{ role: 'user' as const, content: 'What is 17 * 23?' }],
    maxTokens: 256,
    sampling: { temperature: 0.3, top_p: 0.9, top_k: 20, presence_penalty: 0 },
    thinking: false,
    signal: new AbortController().signal,
    onText: () => {},
    onReasoning: () => {},
    ...patch,
  });

  it('offers tools in the OpenAI shape and rebuilds the calls the model streams in pieces', async () => {
    const e = engine(CHROME);
    await e.load('pebble', model(), { ctx: 4096, threads: 0, useGpu: false });
    const delta = (d: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });
    state.chunks = [
      delta({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'calcu', arguments: '' } }] }),
      delta({ tool_calls: [{ index: 0, function: { name: 'lator', arguments: '{"expression": ' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: '"17 * 23"}' } }] }, 'tool_calls'),
    ];
    const tools = [{ name: 'calculator', description: 'exact', parameters: { type: 'object' as const, properties: { expression: { type: 'string' } }, required: ['expression'] } }];
    const draft = await e.generate(request({ tools }));
    expect(draft.tool_calls).toEqual([{ id: 'call_a', name: 'calculator', arguments: '{"expression": "17 * 23"}' }]);
    expect(draft.content).toBe('');
    expect(draft.finish).toBe('stop');
    expect(state.completions[0]).toMatchObject({ tool_choice: 'auto', tools: [{ type: 'function', function: { name: 'calculator', description: 'exact', parameters: tools[0]!.parameters } }] });
  });

  it('sends tool calls and results back in the OpenAI shape, and offers no tools unless asked', async () => {
    const e = engine(CHROME);
    await e.load('pebble', model(), { ctx: 4096, threads: 0, useGpu: false });
    state.chunks = [{ choices: [{ index: 0, delta: { content: '391' }, finish_reason: 'stop' }] }];
    const draft = await e.generate(
      request({
        messages: [
          { role: 'user', content: 'What is 17 * 23?' },
          { role: 'assistant', content: '', tool_calls: [{ id: 'call_a', name: 'calculator', arguments: '{"expression": "17 * 23"}' }] },
          { role: 'tool', content: '391', tool_call_id: 'call_a' },
        ],
      }),
    );
    expect(draft).toMatchObject({ content: '391', tool_calls: [] });
    const sent = state.completions[0]!;
    expect(sent).not.toHaveProperty('tools');
    expect(sent).not.toHaveProperty('tool_choice');
    expect(sent.messages).toEqual([
      { role: 'user', content: 'What is 17 * 23?' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'calculator', arguments: '{"expression": "17 * 23"}' } }] },
      { role: 'tool', content: '391', tool_call_id: 'call_a' },
    ]);
  });
});
