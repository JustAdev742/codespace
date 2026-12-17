// One turn on this device: store the message, read what kind of request it is, choose the model
// that fits, load it, stream the answer, check it, repair it once or twice when a check fails,
// store it with an honest route card. The events, their order, the classifier, the strategy for
// each kind of request and the checks are the desktop's (crates/core/src/turn.rs and route/), so
// the interface needs no second code path and the phone answers the way the desktop would with
// one model. The card says what really happened here and claims no check that did not run.

import type { Check, Conversation, Message, Mode, RouteCard, Stage, StageOutcome, Studio, TurnEvent, TurnRequest } from '../api/types';
import { audit, describe as describeAudit, repairFeedback, statesNumber } from './audit';
import { evaluateToString } from './calc';
import { KIND_LABEL, classify, earlierUserText, parseKind, type Classification, type Difficulty, type TaskKind } from './classify';
import { CHAT, CREATIVE, MIN_CTX, PRECISE, THINK, chooseModel, contextFor, memoryMb, type Budget, type Draft, type Engine, type EngineMessage, type Sampling, type ToolSpec } from './engine';
import { ApiFailure, toFailure } from './http';
import type { ModelManager } from './models';
import { formatDate, render, titleFrom, type ChatMessage, type Identity } from './prompt';
import { hostOf, isApiId, streamChat, type RemoteApis, type StoredApi } from './remote';
import type { Runtime } from './runtime';
import { NEW_TITLE, type LocalStore } from './store';

export interface TurnDeps {
  store: LocalStore;
  runtime: Runtime;
  models: ModelManager;
  /** Services the user added; only a conversation pinned to one sends anything to it. */
  apis?: RemoteApis;
  budget: () => Promise<Budget>;
  /** Wall clock for the system prompt's date. */
  today: () => Date;
  now: () => number;
  /** Serialises work on the one engine: turns in other conversations wait their turn. */
  exclusive: <T>(task: () => Promise<T>) => Promise<T>;
}

/** How one model answers one kind of request: the desktop's strategies, less the ones a browser cannot run. */
export interface Strategy {
  /** `calc`: the model gets the exact calculator as a tool. */
  name: 'direct' | 'calc';
  /** Tokens the model may think for before answering (0: no thinking). */
  think: number;
  /** Corrections allowed after a check fails with something to say. */
  repairs: number;
}

/**
 * The desktop's configure() (crates/core/src/route/plan.rs) for one model that cannot run code:
 * a calculation gets the calculator and a second look, a puzzle gets time to think, a quick
 * question gets a quick answer. Max mode thinks longer and allows more corrections.
 */
export function configure(kind: TaskKind, mode: Mode, difficulty: Difficulty, canThink: boolean, tools: boolean): Strategy {
  const think = (tokens: number): number => (canThink ? tokens : 0);
  const hard = difficulty === 'high';
  switch (kind) {
    case 'reason':
      if (mode === 'speed') return { name: 'direct', think: 0, repairs: 0 };
      if (mode === 'balanced') return { name: 'direct', think: think(hard ? 1024 : 640), repairs: 0 };
      // Max gives a puzzle answer whose written arithmetic is wrong one more look.
      return { name: 'direct', think: think(2048), repairs: 1 };
    case 'math':
      if (mode === 'speed') return { name: 'direct', think: 0, repairs: 0 };
      if (mode === 'balanced') return tools ? { name: 'calc', think: 0, repairs: 1 } : { name: 'direct', think: think(640), repairs: 1 };
      return tools ? { name: 'calc', think: think(1024), repairs: 2 } : { name: 'direct', think: think(2048), repairs: 2 };
    case 'code':
    case 'debug':
      return { name: 'direct', think: mode === 'max' ? think(1536) : 0, repairs: 0 };
    case 'grounded':
      return { name: 'direct', think: mode === 'max' ? think(768) : 0, repairs: 0 };
    case 'instruct':
      return { name: 'direct', think: mode === 'max' ? think(512) : 0, repairs: 0 };
    default:
      return { name: 'direct', think: 0, repairs: 0 };
  }
}

/** The desktop's length limit for an answer (thinking comes on top). */
export function answerCap(kind: TaskKind, difficulty: Difficulty): number {
  const base: Record<TaskKind, number> = {
    chat: 1024,
    reason: 1024,
    math: 1024,
    code: 2048,
    debug: 2048,
    create: 2048,
    instruct: 512,
    factual: 512,
    tools: 512,
    extract: 1024,
    grounded: 768,
    summarize: 768,
  };
  return difficulty === 'high' ? (base[kind] * 3) / 2 : base[kind];
}

function samplingFor(kind: TaskKind, thinking: boolean): Sampling {
  if (kind === 'create') return CREATIVE;
  if (kind === 'chat') return CHAT;
  return thinking ? THINK : PRECISE;
}

/** The exact calculator offered to models for arithmetic: the desktop's calculator_spec. */
export const CALCULATOR: ToolSpec = {
  name: 'calculator',
  description: "Evaluate an arithmetic expression exactly. Supports + - * / ^ %, parentheses, sqrt(), and percentages such as '18.5% of 2340'.",
  parameters: {
    type: 'object',
    properties: { expression: { type: 'string', description: 'The expression to evaluate, for example (3 * 18) + 2 * 45' } },
    required: ['expression'],
  },
};

const CALC_GUIDANCE = 'A calculator tool is available. Use it for every calculation instead of doing arithmetic yourself, then state the result.';

/** Rounds of calculator calls in one answer, as on the desktop. */
const CALC_ROUNDS = 6;

/** Run the calculator on the model's raw JSON arguments. Errors come back as text for the model. */
export function runCalculator(args: string): { text: string; expression: string | null } {
  let expression: unknown;
  try {
    expression = (JSON.parse(args) as { expression?: unknown } | null)?.expression;
  } catch {
    expression = undefined;
  }
  if (typeof expression !== 'string') return { text: 'error: pass the calculation as {"expression": "..."}', expression: null };
  const r = evaluateToString(expression);
  return r.ok ? { text: r.value, expression } : { text: `error: ${r.error}`, expression: null };
}

/** A draft and the calculations the calculator did for it. */
interface Attempt extends Draft {
  calculations: Array<[expression: string, result: string]>;
}

interface Verdict {
  checks: Check[];
  feedback: string | null;
}

/** Kinds whose answers are prose with working in it: their written arithmetic is re-computed (as on the desktop: not code, extraction, tools or creative writing). */
const AUDITED: ReadonlySet<TaskKind> = new Set(['chat', 'reason', 'math', 'instruct', 'grounded', 'summarize', 'factual']);

/** The desktop's checks that need nothing a browser lacks: complete, arithmetic, calculator. */
export function verify(kind: TaskKind, draft: Pick<Attempt, 'content' | 'finish' | 'calculations'>): Verdict {
  const text = draft.content;
  const checks: Check[] = [];
  let feedback: string | null = null;
  const empty = !text.trim();
  if (empty) checks.push({ name: 'complete', passed: false, detail: 'the model produced no answer' });
  else if (draft.finish === 'length') checks.push({ name: 'complete', passed: false, detail: 'the answer was cut off at the length limit' });
  else checks.push({ name: 'complete', passed: true, detail: 'the answer is complete' });
  if (empty) return { checks, feedback };

  // Arithmetic the model wrote down is re-computed, whatever the task.
  if (AUDITED.has(kind)) {
    const a = audit(text);
    if (a.checked > 0) {
      checks.push({ name: 'arithmetic', passed: a.mistakes.length === 0, detail: describeAudit(a) });
      if (a.mistakes.length > 0) feedback = repairFeedback(a);
    }
  }
  // A number the calculator computed, carried into the answer. One-sided: it says the arithmetic
  // was exact, not that the right calculation was set up, and it never fails.
  const stated = [...draft.calculations].reverse().find(([, result]) => statesNumber(text, result));
  if (stated) checks.push({ name: 'calculator', passed: true, detail: `the answer gives the calculator's exact result ${stated[1]} for ${stated[0]}` });
  return { checks, feedback };
}

function studioOf(value: string): Studio {
  return value === 'code' || value === 'research' || value === 'create' ? value : 'chat';
}

function times(n: number): string {
  return n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
}

/**
 * Run one turn. Every outcome is reported through `emit` (ending with `done` or `error`);
 * the promise never rejects. The answer is stored even if nobody is listening.
 */
export async function answer(deps: TurnDeps, conversationId: string, request: TurnRequest, emit: (event: TurnEvent) => void, signal: AbortSignal): Promise<void> {
  try {
    const { message, conversation } = await runTurn(deps, conversationId, request, emit, signal);
    emit({ type: 'done', message, conversation });
  } catch (error) {
    const failure = toFailure(error);
    emit({ type: 'error', code: failure.code, message: failure.message });
  }
}

async function runTurn(deps: TurnDeps, id: string, req: TurnRequest, emit: (event: TurnEvent) => void, signal: AbortSignal): Promise<{ message: Message | null; conversation: Conversation }> {
  const { store } = deps;
  let messages = await store.listMessages(id);
  await store.getConversation(id);

  // Which message is answered: the last one again, an edited one, or a new one.
  let user: Message;
  if (req.regenerate) {
    const pos = messages.map((m) => m.role).lastIndexOf('user');
    if (pos === -1) throw ApiFailure.invalid('There is no message to answer again.');
    user = messages[pos]!;
    await store.truncateMessages(id, user.seq + 1);
    messages = messages.slice(0, pos + 1);
  } else {
    const text = (req.text ?? '').trim();
    if (!text) throw ApiFailure.invalid('Write a message first.');
    if (req.attachments && req.attachments.length > 0) throw ApiFailure.invalid('Files cannot be attached in the web app yet.');
    if (req.edit_seq !== null && req.edit_seq !== undefined) {
      const seq = req.edit_seq;
      if (!messages.some((m) => m.seq === seq && m.role === 'user')) throw ApiFailure.invalid('Only your own messages can be edited.');
      await store.truncateMessages(id, seq);
      messages = messages.filter((m) => m.seq < seq);
    }
    user = await store.appendMessage(id, { role: 'user', content: text });
    messages.push(user);
  }
  emit({ type: 'user', message: user });
  if (req.agent) throw ApiFailure.invalid('The coding assistant works in the desktop app, which can open a project folder.');

  return deps.exclusive(async () => {
    const conv = await store.getConversation(id);
    const started = deps.now();
    const settings = await store.settings();
    const project = conv.project_id ? await store.getProject(conv.project_id).catch(() => null) : null;
    const studio = studioOf(conv.studio);
    const mode: Mode = req.mode ?? conv.mode ?? settings.mode;
    let pinned = req.model ?? conv.pinned_model;
    const earlier = messages.filter((m) => m.seq < user.seq);
    const history: ChatMessage[] = earlier.filter((m) => m.seq > conv.summary_upto && m.content.trim() !== '').map((m) => ({ role: m.role, content: m.content }));
    const memory = settings.memory_enabled ? await store.memoryFor(conv.project_id) : [];

    // What kind of request this is, read from its text as the desktop reads it.
    const previous = parseKind([...earlier].reverse().find((m) => m.role === 'assistant' && m.route)?.route?.kind);
    const classification: Classification = classify({
      text: user.content,
      studio,
      previous,
      earlier: earlierUserText(earlier.filter((m) => m.role === 'user').map((m) => m.content)),
    });
    const { kind, difficulty } = classification;
    let cap = answerCap(kind, difficulty);

    // A conversation the user pinned to a service they added: the one way a message leaves the device.
    if (isApiId(pinned)) {
      const api = deps.apis ? await deps.apis.get(pinned) : null;
      if (api) return answerRemote(deps, { id, user, conv, studio, project, history, classification, mode, api, offline: settings.offline, started, emit, signal });
      // The service was removed: the conversation goes back to the models on this device.
      pinned = null;
    }

    const budget = await deps.budget();
    const installed = await store.installedModels();
    const choice = chooseModel(installed, budget, mode, pinned, await deps.models.crashed());
    if ('error' in choice) {
      if (pinned) throw ApiFailure.notFound(choice.error);
      // Nothing installed, or only experimental models, which answer only when pinned: not a memory problem.
      if (installed.every((m) => m.entry.experimental)) throw new ApiFailure(409, 'no_model', choice.error);
      throw ApiFailure.memory(choice.error);
    }
    const model = choice.model;
    const entry = model.entry;
    const identity: Identity = { name: entry.name, base_model: entry.base, publisher: entry.publisher };
    const strategy = configure(kind, mode, difficulty, entry.capabilities.includes('thinking'), entry.capabilities.includes('tools'));
    // A model that reads its weights from storage writes a word every few seconds: one short attempt, no second look.
    const slow = entry.engine === 'pager';
    if (entry.max_answer_tokens) cap = Math.min(cap, entry.max_answer_tokens);
    if (slow) strategy.repairs = 0;
    let thinkBudget = strategy.think;
    const ctx = contextFor(entry, budget, settings.ctx_tokens);
    const wanted = Math.max(MIN_CTX, Math.min(settings.ctx_tokens ?? entry.default_ctx, entry.context_max || Number.MAX_SAFE_INTEGER));
    // The plan's key for the rung, as the desktop sends it with every stage event.
    const rungKey = `${strategy.name}${thinkBudget > 0 ? '+think' : ''}`;

    const card: RouteCard & { classified: boolean } = {
      kind,
      kind_label: KIND_LABEL[kind],
      difficulty,
      mode,
      signals: classification.signals,
      planned: [{ model_id: entry.id, name: entry.name, strategy: rungKey, think_budget: thinkBudget, repairs: strategy.repairs, max_tokens: cap, p: 0, evidence: 0, seconds: 0 }],
      considered: [],
      notes: [
        ...choice.notes,
        'One model writes each answer on this device; there is no larger model to hand it to. Its answer is checked for completeness, and any arithmetic written in it is re-computed exactly.',
        ...(strategy.name === 'calc' ? [`${entry.name} has an exact calculator for the arithmetic.`] : []),
        ...(thinkBudget > 0 ? [`${entry.name} may think for up to ${thinkBudget} tokens before answering.`] : []),
        ...(strategy.repairs > 0 ? [`If a check finds a mistake, ${entry.name} may correct its answer ${times(strategy.repairs)}.`] : []),
        ...(ctx < wanted ? [`${entry.name} runs with a ${ctx}-token context window here instead of ${wanted}, so that it fits in memory.`] : []),
        ...(slow ? [`${entry.name} is experimental: its weights stay in this browser's storage and are read as it writes, so it is slow. Its answers are kept to ${cap} tokens. Stop it at any time.`] : []),
      ],
      expected_p: 0,
      expected_seconds: 0,
      stages: [],
      answered_by: null,
      verified: null,
      escalations: 0,
      repairs: 0,
      total_ms: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      sources: [],
      retrieval: null,
      dropped_turns: 0,
      stopped: false,
      local: true,
      agent: null,
      classified: true,
    };
    emit({ type: 'plan', card: structuredClone(card) });

    if (signal.aborted) {
      // Stopped before anything ran.
      card.stopped = true;
      return finish(deps, id, user, null, card, started);
    }

    const options = { ctx, threads: settings.threads, useGpu: settings.use_gpu };
    if (!deps.runtime.isLoaded(entry.id, options)) emit({ type: 'loading', model_id: entry.id, name: entry.name });
    let loaded;
    try {
      loaded = await deps.runtime.ensure(model, options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw ApiFailure.engine(`${entry.name} could not be loaded in this browser (${message}).`);
    }
    let loadMs = loaded.loadedNow ? loaded.loaded.loadMs : 0;
    const engine = await deps.runtime.engineInstance();

    const rendered = render(
      { studio, instructions: project?.instructions ?? '', memory, summary: conv.summary, history, user: user.content, date: formatDate(deps.today()), guidance: strategy.name === 'calc' ? CALC_GUIDANCE : '' },
      identity,
      loaded.loaded.ctx,
      cap + thinkBudget + 32,
    );
    card.dropped_turns = rendered.dropped_turns;
    const base: EngineMessage[] = rendered.messages;
    let prompt: EngineMessage[] = base;

    let best: { draft: Attempt; score: number[] } | null = null;
    let retriedPlain = false;
    let fixes = 0;
    let attempt = 0;
    let stopped: boolean;
    for (;;) {
      emit({ type: 'stage', index: 0, model_id: entry.id, name: entry.name, strategy: rungKey, attempt });
      const draft = await generate(deps, engine, {
        messages: prompt,
        maxTokens: cap + thinkBudget,
        sampling: samplingFor(kind, thinkBudget > 0),
        thinking: thinkBudget > 0,
        calculator: strategy.name === 'calc',
        signal,
        emit,
      });
      stopped = draft.finish === 'cancelled';
      const verdict: Verdict = stopped ? { checks: [], feedback: null } : verify(kind, draft);
      for (const check of verdict.checks) emit({ type: 'check', check });
      const empty = !draft.content.trim();
      const accepted = verdict.checks.length > 0 && verdict.checks.every((c) => c.passed);
      const plainRetry = empty && thinkBudget > 0 && !retriedPlain;
      const correct = !accepted && fixes < strategy.repairs && verdict.feedback !== null;
      const outcome: StageOutcome = stopped ? 'stopped' : accepted ? 'accepted' : plainRetry || correct ? 'repair' : 'best_available';
      card.prompt_tokens += Math.max(0, draft.prompt_tokens - draft.cached_tokens);
      card.completion_tokens += draft.completion_tokens;
      const stage: Stage = {
        model_id: entry.id,
        name: entry.name,
        strategy: `${strategy.name}${thinkBudget > 0 ? '+think' : ''}`,
        attempt,
        think_budget: thinkBudget,
        load_ms: loadMs,
        ms: draft.ms,
        prompt_tokens: draft.prompt_tokens,
        cached_tokens: draft.cached_tokens,
        completion_tokens: draft.completion_tokens,
        gen_tps: draft.gen_tps,
        prompt_tps: draft.prompt_tps,
        confidence: null,
        checks: verdict.checks,
        outcome,
        note: null,
      };
      card.stages.push(stage);
      loadMs = 0;
      // Keep the best draft seen: complete beats cut off, fewer failed checks beat more, and a
      // later attempt wins ties.
      const failed = verdict.checks.filter((c) => !c.passed).length;
      const score = [empty ? 0 : 1, accepted ? 1 : 0, -failed, attempt];
      if (!best || compare(score, best.score) >= 0) best = { draft, score };
      if (!stopped && draft.completion_tokens >= 8) {
        await deps.models
          .recordSpeed(entry.id, { gen_tps: draft.gen_tps, prompt_tps: draft.prompt_tps, load_ms: card.stages[0]!.load_ms, ctx: loaded.loaded.ctx, threads: loaded.loaded.threads, held_mb: memoryMb(entry, loaded.loaded.ctx) })
          .catch(() => undefined);
      }
      if (outcome !== 'repair') break;
      card.repairs += 1;
      attempt += 1;
      if (plainRetry) {
        // The whole budget went into thinking: ask again without it, as the desktop does.
        retriedPlain = true;
        thinkBudget = 0;
        emit({ type: 'reset', reason: `${entry.name} used its whole budget thinking; asking again for a direct answer.` });
      } else {
        // A check found a mistake: show the model its answer and what is wrong with it.
        fixes += 1;
        const problem = verdict.checks.find((c) => !c.passed)?.detail ?? '';
        prompt = [...base, { role: 'assistant', content: draft.content }, { role: 'user', content: verdict.feedback! }];
        emit({ type: 'reset', reason: `A check failed (${problem}); ${entry.name} is correcting its answer.` });
      }
    }

    const chosen = best!.draft;
    const kept = verify(kind, chosen).checks;
    card.verified = stopped ? null : kept.some((c) => !c.passed) ? false : kept.some((c) => c.name !== 'complete') ? true : null;
    card.stopped = stopped;
    card.answered_by = { model_id: entry.id, name: entry.name, base_model: entry.base, publisher: entry.publisher };
    card.total_ms = Math.max(0, deps.now() - started);
    deps.runtime.scheduleIdle(settings.idle_unload_minutes);
    return finish(deps, id, user, chosen, card, started);
  });
}

interface RemoteTurn {
  id: string;
  user: Message;
  conv: Conversation;
  studio: Studio;
  project: { instructions: string } | null;
  history: ChatMessage[];
  classification: Classification;
  mode: Mode;
  api: StoredApi;
  offline: boolean;
  started: number;
  emit: (event: TurnEvent) => void;
  signal: AbortSignal;
}

/**
 * One answer from a service the user added and chose for this conversation. What is sent: this
 * conversation's messages (and its summary, if it has one), the project's instructions and
 * Waystone's own instructions. Saved memory is not sent. Every request is in the network ledger.
 */
async function answerRemote(deps: TurnDeps, t: RemoteTurn): Promise<{ message: Message | null; conversation: Conversation }> {
  const { api, classification, emit, signal } = t;
  const host = hostOf(api.base_url);
  const path = `${new URL(api.base_url).pathname}/chat/completions`;
  if (t.offline) {
    await deps.store.logEgress({ purpose: 'message to a service you added', host, path, allowed: false, status: null, bytes_received: 0 });
    throw ApiFailure.offline(`sending this message to ${host}`);
  }
  const { kind, difficulty } = classification;
  const identity: Identity = { name: api.name, base_model: api.model, publisher: host, service_host: host };
  const rendered = render(
    { studio: t.studio, instructions: t.project?.instructions ?? '', memory: [], summary: t.conv.summary, history: t.history, user: t.user.content, date: formatDate(deps.today()), guidance: '' },
    identity,
    131072,
    16384,
  );
  const card: RouteCard & { classified: boolean } = {
    kind,
    kind_label: KIND_LABEL[kind],
    difficulty,
    mode: t.mode,
    signals: classification.signals,
    planned: [{ model_id: api.id, name: api.name, strategy: 'service', think_budget: 0, repairs: 0, max_tokens: 0, p: 0, evidence: 0, seconds: 0 }],
    considered: [],
    notes: [`You chose ${api.name} (${api.model} at ${host}) for this conversation, so this message, the conversation before it and Waystone's instructions were sent to ${host}. Saved memory was not sent.`],
    expected_p: 0,
    expected_seconds: 0,
    stages: [],
    answered_by: null,
    verified: null,
    escalations: 0,
    repairs: 0,
    total_ms: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    sources: [],
    retrieval: null,
    dropped_turns: rendered.dropped_turns,
    stopped: false,
    local: false,
    agent: null,
    classified: true,
  };
  emit({ type: 'plan', card: structuredClone(card) });
  if (signal.aborted) {
    card.stopped = true;
    return finish(deps, t.id, t.user, null, card, t.started);
  }
  emit({ type: 'stage', index: 0, model_id: api.id, name: api.name, strategy: 'service', attempt: 0 });
  let status: number | null = null;
  let received = 0;
  let draft;
  try {
    draft = await streamChat(
      api,
      rendered.messages.map((m) => ({ role: m.role, content: m.content })),
      { signal, now: deps.now, onText: (text) => emit({ type: 'text', text }), onReasoning: (text) => emit({ type: 'reasoning', text }) },
    );
    status = draft.status;
    received = draft.bytes_received;
  } catch (error) {
    await deps.store.logEgress({ purpose: 'message to a service you added', host, path, allowed: true, status, bytes_received: received }).catch(() => undefined);
    throw error;
  }
  await deps.store.logEgress({ purpose: 'message to a service you added', host, path, allowed: true, status, bytes_received: received }).catch(() => undefined);
  const stopped = draft.finish === 'cancelled';
  const attempt: Attempt = { ...draft, calculations: [] };
  const checks = stopped ? [] : verify(kind, attempt).checks;
  for (const check of checks) emit({ type: 'check', check });
  card.prompt_tokens = draft.prompt_tokens;
  card.completion_tokens = draft.completion_tokens;
  const stage: Stage = {
    model_id: api.id,
    name: api.name,
    strategy: 'service',
    attempt: 0,
    think_budget: 0,
    load_ms: 0,
    ms: draft.ms,
    prompt_tokens: draft.prompt_tokens,
    cached_tokens: 0,
    completion_tokens: draft.completion_tokens,
    gen_tps: draft.gen_tps,
    prompt_tps: 0,
    confidence: null,
    checks,
    outcome: stopped ? 'stopped' : 'accepted',
    note: `Answered by ${host}`,
  };
  card.stages.push(stage);
  card.stopped = stopped;
  card.verified = stopped ? null : checks.some((c) => !c.passed) ? false : checks.some((c) => c.name !== 'complete') ? true : null;
  card.answered_by = { model_id: api.id, name: api.name, base_model: api.model, publisher: host };
  card.total_ms = Math.max(0, deps.now() - t.started);
  return finish(deps, t.id, t.user, attempt, card, t.started);
}

interface GenerateOptions {
  messages: EngineMessage[];
  maxTokens: number;
  sampling: Sampling;
  thinking: boolean;
  calculator: boolean;
  signal: AbortSignal;
  emit: (event: TurnEvent) => void;
}

/**
 * One draft. With the calculator, the model may call it several times: each call is evaluated
 * exactly and the result handed back, and the draft is what the model says once it stops calling.
 */
async function generate(deps: TurnDeps, engine: Engine, o: GenerateOptions): Promise<Attempt> {
  const run = (messages: EngineMessage[], tools: ToolSpec[] | undefined): Promise<Draft> =>
    deps.runtime.use(() =>
      engine.generate({
        messages,
        maxTokens: o.maxTokens,
        sampling: o.sampling,
        thinking: o.thinking,
        ...(tools ? { tools } : {}),
        signal: o.signal,
        onText: (text) => o.emit({ type: 'text', text }),
        onReasoning: (text) => o.emit({ type: 'reasoning', text }),
      }),
    );
  if (!o.calculator) return { ...(await run(o.messages, undefined)), calculations: [] };

  const messages = [...o.messages];
  const calculations: Attempt['calculations'] = [];
  let total: Attempt | null = null;
  let genMs = 0;
  for (let round = 0; round < CALC_ROUNDS; round++) {
    const d = await run(messages, [CALCULATOR]);
    if (d.gen_tps > 0) genMs += (d.completion_tokens * 1000) / d.gen_tps;
    total = total
      ? {
          ...d,
          reasoning: [total.reasoning, d.reasoning].filter(Boolean).join('\n'),
          prompt_tokens: total.prompt_tokens + d.prompt_tokens,
          cached_tokens: total.cached_tokens + d.cached_tokens,
          completion_tokens: total.completion_tokens + d.completion_tokens,
          ms: total.ms + d.ms,
          calculations,
        }
      : { ...d, calculations };
    const ours = d.tool_calls.filter((c) => c.name === CALCULATOR.name);
    // Done, stopped, or a call to a tool that does not exist: hand back what was written.
    if (d.finish === 'cancelled' || ours.length === 0 || ours.length !== d.tool_calls.length) break;
    messages.push({ role: 'assistant', content: d.content, tool_calls: d.tool_calls });
    for (const call of d.tool_calls) {
      const result = runCalculator(call.arguments);
      if (result.expression !== null) calculations.push([result.expression, result.text]);
      o.emit({ type: 'tool_call', name: call.name, arguments: call.arguments });
      o.emit({ type: 'tool_result', name: call.name, result: result.text });
      messages.push({ role: 'tool', content: result.text, tool_call_id: call.id });
    }
  }
  const draft = total!;
  if (genMs > 0) draft.gen_tps = Math.round((draft.completion_tokens * 10000) / genMs) / 10;
  // Calculator calls that were never answered are not part of the reply.
  draft.tool_calls = draft.tool_calls.filter((c) => c.name !== CALCULATOR.name);
  return draft;
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}

async function finish(deps: TurnDeps, id: string, user: Message, draft: Draft | null, card: RouteCard, started: number): Promise<{ message: Message | null; conversation: Conversation }> {
  const { store } = deps;
  if (!card.total_ms) card.total_ms = Math.max(0, deps.now() - started);
  const message = draft && draft.content.trim() ? await store.appendMessage(id, { role: 'assistant', content: draft.content, reasoning: draft.reasoning, route: card }) : null;
  let conversation = await store.getConversation(id);
  if (conversation.title === NEW_TITLE) conversation = { ...conversation, title: titleFrom(user.content) };
  conversation = await store.saveConversation(conversation);
  return { message, conversation };
}
