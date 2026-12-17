// Runs the Trail tasks through the web app's own turn pipeline (src/local/answer.ts): the same
// classifier, strategies, calculator, checks and corrections a phone runs, with the same system
// prompt and context size. Only the engine differs: instead of llama.cpp compiled to WebAssembly
// in a browser, the same llama.cpp runs as llama-server on this machine, which is what makes a
// 101-task run take an hour here instead of days on a phone. Scores carry over; speeds do not.
//
// It is driven by eval/run_web.py, which starts llama-server, bundles this file, runs it and grades
// the answers with eval/graders.py. Each answer is written as one JSON line as soon as it exists.
//
//   node trail-web.mjs --url http://127.0.0.1:18100 --key KEY --entry entry.json --ctx 8192 \
//        --tasks ../eval/tasks/trail.json --out raw.jsonl [--mode balanced]

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import type { Conversation, Mode, RouteCard, TurnEvent } from '../src/api/types';
import { readSse } from '../src/api/sse';
import { LocalApi } from '../src/local/api';
import type { WebCatalogModel } from '../src/local/catalog';
import { MemoryDb } from '../src/local/db';
import type { Draft, Engine, EngineMessage, GenerateRequest, LoadedModel, LoadOptions } from '../src/local/engine';
import { catalogModel, fakeServer, PHONE } from '../src/local/fakes';
import { MemoryModelFiles } from '../src/local/files';
import { MemoryMarks } from '../src/local/runtime';

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i !== -1 && process.argv[i + 1] !== undefined) return process.argv[i + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`--${name} is required`);
}

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface Timings {
  cache_n?: number;
  prompt_per_second?: number;
  predicted_per_second?: number;
}

interface Completion {
  choices: Array<{
    finish_reason: string | null;
    message: { content?: string | null; reasoning_content?: string | null; tool_calls?: Array<{ id?: string; function: { name: string; arguments: string } }> };
  }>;
  usage?: Usage;
  timings?: Timings;
}

/** llama-server's OpenAI-compatible endpoint, asked exactly what the browser engine asks llama.cpp. */
class ServerEngine implements Engine {
  private current: LoadedModel | null = null;
  constructor(
    private readonly url: string,
    private readonly key: string,
    private readonly ctx: number,
  ) {}

  loaded(): LoadedModel | null {
    return this.current;
  }

  async load(modelId: string, _file: Blob, options: LoadOptions): Promise<LoadedModel> {
    // The app chose this context for the phone; llama-server must have been started with it.
    if (options.ctx !== this.ctx) throw new Error(`the app asked for a ${options.ctx}-token context, but llama-server runs with ${this.ctx}`);
    this.current = { modelId, ctx: this.ctx, loadMs: 0, threads: 4, multithread: true, build: 'llama-server', gpu: false };
    return this.current;
  }

  async unload(): Promise<void> {
    this.current = null;
  }

  async generate(request: GenerateRequest): Promise<Draft> {
    const started = performance.now();
    const body = {
      messages: request.messages.map(toOpenAi),
      ...(request.tools && request.tools.length > 0 ? { tools: request.tools.map((t) => ({ type: 'function', function: t })), tool_choice: 'auto' } : {}),
      max_tokens: request.maxTokens,
      temperature: request.sampling.temperature,
      top_p: request.sampling.top_p,
      top_k: request.sampling.top_k,
      presence_penalty: request.sampling.presence_penalty,
      cache_prompt: true,
      chat_template_kwargs: { enable_thinking: request.thinking },
      seed: 7,
    };
    const response = await fetch(`${this.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.key}` },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    if (!response.ok) throw new Error(`llama-server answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const d = (await response.json()) as Completion;
    const choice = d.choices[0]!;
    const content = choice.message.content ?? '';
    const reasoning = choice.message.reasoning_content ?? '';
    if (reasoning) request.onReasoning(reasoning);
    if (content) request.onText(content);
    return {
      content,
      reasoning,
      tool_calls: (choice.message.tool_calls ?? []).map((c, i) => ({ id: c.id || `call_${i}`, name: c.function.name, arguments: c.function.arguments })),
      finish: choice.finish_reason === 'length' ? 'length' : 'stop',
      prompt_tokens: d.usage?.prompt_tokens ?? 0,
      cached_tokens: d.timings?.cache_n ?? 0,
      completion_tokens: d.usage?.completion_tokens ?? 0,
      ms: Math.round(performance.now() - started),
      gen_tps: Math.round((d.timings?.predicted_per_second ?? 0) * 10) / 10,
      prompt_tps: Math.round((d.timings?.prompt_per_second ?? 0) * 10) / 10,
    };
  }
}

function toOpenAi(m: EngineMessage): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.tool_call_id };
  if (m.role === 'assistant' && 'tool_calls' in m) {
    return { role: 'assistant', content: m.content, tool_calls: m.tool_calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) };
  }
  return { role: m.role, content: m.content };
}

interface Task {
  id: string;
  cat: string;
  level: number;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
}

async function main(): Promise<void> {
  const url = arg('url');
  const key = arg('key');
  const ctx = Number(arg('ctx'));
  const out = arg('out');
  const mode = arg('mode', 'balanced') as Mode;
  // The model as the web catalog lists it; the file the app "installs" is a stand-in.
  const real = JSON.parse(readFileSync(arg('entry'), 'utf8')) as WebCatalogModel;
  const stub = new Uint8Array(4096);
  const { file: _file, url: _url, ...fields } = real;
  const model = catalogModel(real.id, stub, { ...fields, url: `https://huggingface.co/stand-in/resolve/main/${real.id}.gguf` });
  const server = fakeServer({ [model.url]: { bytes: stub } });
  const api = new LocalApi({
    db: new MemoryDb(),
    files: new MemoryModelFiles(server.fetch),
    engine: async () => new ServerEngine(url, key, ctx),
    catalog: async () => ({ version: 1, updated: 'trail', models: [model] }),
    device: () => PHONE,
    origin: 'https://trail.invalid',
    version: 'trail',
    runtimeLabel: () => 'llama-server',
    marks: new MemoryMarks(),
    today: () => new Date(),
  });
  const call = async (path: string, method: string, body?: unknown): Promise<Response> => api.handle(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const install = await call(`/api/models/${model.id}/install`, 'POST');
  if (install.status !== 202) throw new Error(`install answered ${install.status}: ${await install.text()}`);
  await api.models.settled(model.id);

  const done = new Set<string>();
  if (existsSync(out)) for (const line of readFileSync(out, 'utf8').split('\n')) if (line.trim()) done.add((JSON.parse(line) as { id: string }).id);
  const tasks = (JSON.parse(readFileSync(arg('tasks'), 'utf8')) as { tasks: Task[] }).tasks.filter((t) => !done.has(t.id));
  console.log(`[web] ${tasks.length} tasks to run (${done.size} already done), mode ${mode}`);

  for (const [i, task] of tasks.entries()) {
    const started = performance.now();
    const conversation = (await (await call('/api/conversations', 'POST', {})).json()) as Conversation;
    // Earlier turns of the task are the conversation so far.
    for (const m of task.messages.slice(0, -1)) await api.store.appendMessage(conversation.id, { role: m.role, content: m.content });
    const last = task.messages.at(-1)!;
    const response = await call(`/api/conversations/${conversation.id}/turn`, 'POST', { text: last.content, mode });
    const events: TurnEvent[] = [];
    await readSse<TurnEvent>(response.body!, { onEvent: (event) => events.push(event) });
    const end = events.at(-1);
    const record: Record<string, unknown> = { id: task.id, cat: task.cat, level: task.level, wall_s: Math.round(performance.now() - started) / 1000 };
    if (end?.type === 'done') {
      const card = end.message?.route as (RouteCard & { classified?: boolean }) | undefined;
      record.content = end.message?.content ?? '';
      record.calculator_calls = events.filter((e) => e.type === 'tool_call').length;
      if (card) {
        record.kind = card.kind;
        record.difficulty = card.difficulty;
        record.planned = card.planned.map((r) => [r.strategy, r.think_budget, r.repairs, r.max_tokens]);
        record.stages = card.stages.map((s) => ({ strategy: s.strategy, attempt: s.attempt, outcome: s.outcome, ms: s.ms, completion_tokens: s.completion_tokens, checks: s.checks.map((c) => [c.name, c.passed]) }));
        record.verified = card.verified;
        record.repairs = card.repairs;
        record.completion_tokens = card.completion_tokens;
      }
    } else {
      record.content = '';
      record.error = end?.type === 'error' ? `${end.code}: ${end.message}` : 'the turn ended without an answer';
    }
    appendFileSync(out, `${JSON.stringify(record)}\n`);
    console.log(`[web] ${i + 1}/${tasks.length} ${task.id.padEnd(14)} ${String(record.kind ?? '-').padEnd(9)} ${record.wall_s}s${record.error ? ` ${String(record.error)}` : ''}`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
