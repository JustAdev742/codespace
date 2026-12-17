// One turn on this device: store the message, choose the model that fits, load it, stream the
// answer, check that it is complete, store it with an honest route card. The events and their
// order are the desktop's (crates/core/src/app/chat.rs and turn.rs), so the interface needs no
// second code path; the card says what really happened here and claims no check that did not run.

import type { Check, Conversation, Message, Mode, RouteCard, Stage, StageOutcome, Studio, TurnEvent, TurnRequest } from '../api/types';
import { CHAT, CREATIVE, MIN_CTX, PRECISE, THINK, chooseModel, contextFor, needMb, type Budget, type Draft, type Sampling } from './engine';
import { ApiFailure, toFailure } from './http';
import type { ModelManager } from './models';
import { formatDate, render, titleFrom, type ChatMessage, type Identity } from './prompt';
import type { Runtime } from './runtime';
import { NEW_TITLE, type LocalStore } from './store';

export interface TurnDeps {
  store: LocalStore;
  runtime: Runtime;
  models: ModelManager;
  budget: () => Promise<Budget>;
  /** Wall clock for the system prompt's date. */
  today: () => Date;
  now: () => number;
  /** Serialises work on the one engine: turns in other conversations wait their turn. */
  exclusive: <T>(task: () => Promise<T>) => Promise<T>;
}

/** Without a classifier on this device, the studio decides the kind of request. */
const STUDIO_KIND: Record<Studio, { kind: string; label: string; cap: number }> = {
  chat: { kind: 'chat', label: 'conversation', cap: 1024 },
  code: { kind: 'code', label: 'writing code', cap: 2048 },
  research: { kind: 'factual', label: 'factual recall', cap: 1024 },
  create: { kind: 'create', label: 'creative writing', cap: 2048 },
};

/** Max mode lets the model think first, with the desktop's budget for hard requests. */
const THINK_BUDGET = 1024;

function samplingFor(kind: string, thinking: boolean): Sampling {
  if (kind === 'create') return CREATIVE;
  if (kind === 'chat') return CHAT;
  return thinking ? THINK : PRECISE;
}

function completeCheck(draft: Draft): Check {
  if (!draft.content.trim()) return { name: 'complete', passed: false, detail: 'the model produced no answer' };
  if (draft.finish === 'length') return { name: 'complete', passed: false, detail: 'the answer was cut off at the length limit' };
  return { name: 'complete', passed: true, detail: 'the answer is complete' };
}

function studioOf(value: string): Studio {
  return value === 'code' || value === 'research' || value === 'create' ? value : 'chat';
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
    const { kind, label, cap } = STUDIO_KIND[studio];
    const mode: Mode = req.mode ?? conv.mode ?? settings.mode;
    const pinned = req.model ?? conv.pinned_model;
    const history: ChatMessage[] = messages
      .filter((m) => m.seq < user.seq && m.seq > conv.summary_upto && m.content.trim() !== '')
      .map((m) => ({ role: m.role, content: m.content }));
    const memory = settings.memory_enabled ? await store.memoryFor(conv.project_id) : [];

    const budget = await deps.budget();
    const choice = chooseModel(await store.installedModels(), budget, mode, pinned, await deps.models.crashed());
    if ('error' in choice) {
      if (pinned) throw ApiFailure.notFound(choice.error);
      if ((await store.installedModels()).length === 0) throw new ApiFailure(409, 'no_model', choice.error);
      throw ApiFailure.memory(choice.error);
    }
    const model = choice.model;
    const entry = model.entry;
    const identity: Identity = { name: entry.name, base_model: entry.base, publisher: entry.publisher };
    const canThink = entry.capabilities.includes('thinking');
    let thinkBudget = mode === 'max' && canThink ? THINK_BUDGET : 0;
    const ctx = contextFor(entry, budget, settings.ctx_tokens);
    const wanted = Math.max(MIN_CTX, Math.min(settings.ctx_tokens ?? entry.default_ctx, entry.context_max || Number.MAX_SAFE_INTEGER));

    const card: RouteCard & { classified: boolean } = {
      kind,
      kind_label: label,
      difficulty: 'medium',
      mode,
      signals: [`${studio} studio`],
      planned: [{ model_id: entry.id, name: entry.name, strategy: 'direct', think_budget: thinkBudget, repairs: 0, max_tokens: cap, p: 0, evidence: 0, seconds: 0 }],
      considered: [],
      notes: [
        ...choice.notes,
        'One model writes each answer on this device. The only check here is whether the answer is complete; there is no larger model to hand it to.',
        `Requests are not classified on this device: the ${studio} studio set the length limit and sampling.`,
        ...(ctx < wanted ? [`${entry.name} runs with a ${ctx}-token context window here instead of ${wanted}, so that it fits in memory.`] : []),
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
      classified: false,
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
      { studio, instructions: project?.instructions ?? '', memory, summary: conv.summary, history, user: user.content, date: formatDate(deps.today()), guidance: '' },
      identity,
      loaded.loaded.ctx,
      cap + thinkBudget + 32,
    );
    card.dropped_turns = rendered.dropped_turns;

    // The plan's key for the rung, as the desktop sends it with every stage event.
    const rungKey = thinkBudget > 0 ? 'direct+think' : 'direct';
    let best: { draft: Draft; score: number[] } | null = null;
    let retriedPlain = false;
    let attempt = 0;
    let stopped: boolean;
    for (;;) {
      const strategy = thinkBudget > 0 ? 'direct+think' : 'direct';
      emit({ type: 'stage', index: 0, model_id: entry.id, name: entry.name, strategy: rungKey, attempt });
      const draft = await deps.runtime.use(() =>
        engine.generate({
          messages: rendered.messages,
          maxTokens: cap + thinkBudget,
          sampling: samplingFor(kind, thinkBudget > 0),
          thinking: thinkBudget > 0,
          signal,
          onText: (text) => emit({ type: 'text', text }),
          onReasoning: (text) => emit({ type: 'reasoning', text }),
        }),
      );
      stopped = draft.finish === 'cancelled';
      const checks = stopped ? [] : [completeCheck(draft)];
      for (const check of checks) emit({ type: 'check', check });
      const empty = !draft.content.trim();
      const accepted = checks.length > 0 && checks.every((c) => c.passed);
      const outcome: StageOutcome = stopped ? 'stopped' : accepted ? 'accepted' : empty && thinkBudget > 0 && !retriedPlain ? 'repair' : 'best_available';
      card.prompt_tokens += Math.max(0, draft.prompt_tokens - draft.cached_tokens);
      card.completion_tokens += draft.completion_tokens;
      const stage: Stage = {
        model_id: entry.id,
        name: entry.name,
        strategy,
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
        checks,
        outcome,
        note: null,
      };
      card.stages.push(stage);
      loadMs = 0;
      const failed = checks.filter((c) => !c.passed).length;
      const score = [empty ? 0 : 1, accepted ? 1 : 0, -failed, attempt];
      if (!best || compare(score, best.score) >= 0) best = { draft, score };
      if (!stopped && draft.completion_tokens >= 8) {
        await deps.models
          .recordSpeed(entry.id, { gen_tps: draft.gen_tps, prompt_tps: draft.prompt_tps, load_ms: card.stages[0]!.load_ms, ctx: loaded.loaded.ctx, threads: loaded.loaded.threads, held_mb: needMb(entry.file.bytes, loaded.loaded.ctx, entry.kv_bytes_per_token) })
          .catch(() => undefined);
      }
      if (outcome === 'repair') {
        // The whole budget went into thinking: ask again without it, as the desktop does.
        card.repairs += 1;
        retriedPlain = true;
        thinkBudget = 0;
        attempt += 1;
        emit({ type: 'reset', reason: `${entry.name} used its whole budget thinking; asking again for a direct answer.` });
        continue;
      }
      break;
    }

    const chosen = best!.draft;
    const finalChecks = card.stages.at(-1)!.checks;
    card.verified = finalChecks.some((c) => !c.passed) ? false : null;
    card.stopped = stopped;
    card.answered_by = { model_id: entry.id, name: entry.name, base_model: entry.base, publisher: entry.publisher };
    card.total_ms = Math.max(0, deps.now() - started);
    deps.runtime.scheduleIdle(settings.idle_unload_minutes);
    return finish(deps, id, user, chosen, card, started);
  });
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
