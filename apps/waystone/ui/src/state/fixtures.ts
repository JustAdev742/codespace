// Builders for tests. Shapes follow docs/API.md; values are arbitrary test data and are
// never shown in the interface.

import type { Check, Conversation, Message, RouteCard, Stage, TurnEvent } from '../api/types';

export function conversation(over: Partial<Conversation> = {}): Conversation {
  return { id: 'cnv_1', project_id: null, title: 'Test', studio: 'chat', mode: null, pinned_model: null, workspace_id: null, summary: '', summary_upto: 0, created_at: 1, updated_at: 1, ...over };
}

export function message(over: Partial<Message> = {}): Message {
  return { id: `msg_${over.seq ?? 1}`, conversation_id: 'cnv_1', seq: 1, role: 'user', content: 'hello', reasoning: '', tool_calls: [], tool_call_id: null, attachments: [], route: null, created_at: 1, ...over };
}

export function check(name: string, passed: boolean, detail = ''): Check {
  return { name, passed, detail };
}

export function stage(over: Partial<Stage> = {}): Stage {
  return {
    model_id: 'm-pebble',
    name: 'Pebble',
    strategy: 'direct',
    attempt: 0,
    think_budget: 0,
    load_ms: 0,
    ms: 1000,
    prompt_tokens: 100,
    cached_tokens: 0,
    completion_tokens: 20,
    gen_tps: 10,
    prompt_tps: 50,
    confidence: null,
    checks: [check('complete', true, 'the answer is complete')],
    outcome: 'accepted',
    note: null,
    ...over,
  };
}

export function card(over: Partial<RouteCard> = {}): RouteCard {
  return {
    kind: 'math',
    kind_label: 'calculation',
    difficulty: 'medium',
    mode: 'balanced',
    signals: ['numbers to work out'],
    planned: [
      { model_id: 'm-pebble', name: 'Pebble', strategy: 'calc', think_budget: 0, repairs: 1, max_tokens: 1024, p: 0.6, evidence: 6, seconds: 10 },
      { model_id: 'm-cobble', name: 'Cobble', strategy: 'calc', think_budget: 0, repairs: 1, max_tokens: 1024, p: 0.8, evidence: 0, seconds: 40 },
    ],
    considered: [
      { model_id: 'm-pebble', name: 'Pebble', p: 0.6, evidence: 6, seconds: 10, fits: true, chosen: true, note: null },
      { model_id: 'm-cobble', name: 'Cobble', p: 0.8, evidence: 0, seconds: 40, fits: true, chosen: true, note: null },
    ],
    notes: [],
    expected_p: 0.9,
    expected_seconds: 20,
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
    ...over,
  };
}

export const MODELS = [
  { id: 'm-pebble', tier: 'pebble' as const, license: 'Apache-2.0' },
  { id: 'm-cobble', tier: 'cobble' as const, license: 'Apache-2.0' },
  { id: 'm-boulder', tier: 'boulder' as const, license: 'Apache-2.0' },
];

export const ev = {
  user: (seq: number, content = 'What is 6 * 4?'): TurnEvent => ({ type: 'user', message: message({ seq, content }) }),
  plan: (over: Partial<RouteCard> = {}): TurnEvent => ({ type: 'plan', card: card(over) }),
  loading: (model_id = 'm-pebble', name = 'Pebble'): TurnEvent => ({ type: 'loading', model_id, name }),
  stage: (index: number, model_id: string, name: string, attempt = 0, strategy = 'calc'): TurnEvent => ({ type: 'stage', index, model_id, name, strategy, attempt }),
  text: (text: string): TurnEvent => ({ type: 'text', text }),
  reasoning: (text: string): TurnEvent => ({ type: 'reasoning', text }),
  reset: (reason: string): TurnEvent => ({ type: 'reset', reason }),
  check: (name: string, passed: boolean, detail = ''): TurnEvent => ({ type: 'check', check: check(name, passed, detail) }),
  done: (msg: Message | null): TurnEvent => ({ type: 'done', message: msg, conversation: conversation() }),
  error: (code: string, msg: string): TurnEvent => ({ type: 'error', code, message: msg }),
};
