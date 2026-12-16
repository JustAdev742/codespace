// The state of one answer while it is being made, as a pure reducer over the turn's events.
//
// The server sends: user → (retrieved) → plan → (loading) → stage → reasoning/text… → check…
// → (reset → stage → …) → done | error.
//
// `reset` always means "discard the text shown so far", for one of two reasons:
//   · routed turns: a check failed, and the draft is being corrected or handed to a larger
//     model. That is worth telling the user, so the reason is kept as a notice.
//   · agent turns (code studio): the assistant has finished a remark and is about to use a
//     tool; the reason is a progress line such as "Reading src/app.py". Nothing failed.

import type { Approval, ApprovalOutcome, Check, Conversation, Message, RouteCard, TurnEvent, TurnRequest } from '../api/types';

export type TurnPhase =
  | 'sending' // the request is on its way; nothing has come back yet
  | 'planning' // the message is stored; the route is being planned or sources looked up
  | 'loading' // a model is being loaded into memory
  | 'writing' // a model is generating
  | 'done'
  | 'error'
  | 'detached'; // the connection dropped; the server carries on and stores the answer

export interface LiveStage {
  /** Position in the plan's chain of models. Repairs repeat the same index. */
  index: number;
  modelId: string;
  name: string;
  strategy: string;
  attempt: number;
  checks: Check[];
  /** Set when this draft was withdrawn after a failed check, with the server's reason. */
  withdrawn: string | null;
  /** How many answer characters this stage has produced so far. */
  chars: number;
}

export interface LiveStep {
  name: string;
  arguments: string;
  /** Null until the tool has returned. */
  result: string | null;
  /** Agent turns: what the assistant wrote before using the tool. */
  said: string;
  /** Agent turns: the progress line for this step, e.g. "Reading src/app.py". */
  activity: string | null;
  /** Agent turns: `pending` while the user is being asked, then how it ended. */
  approval: 'pending' | ApprovalOutcome | null;
}

export interface TurnNotice {
  /** Index into `stages` of the stage whose draft was withdrawn. */
  stage: number;
  reason: string;
}

export interface LiveTurn {
  phase: TurnPhase;
  request: TurnRequest;
  /** The user's message as stored (from the `user` event). */
  user: Message | null;
  retrieved: { method: string; passages: number; documents: string[] } | null;
  /** The plan: a route card whose `stages` are still empty. */
  card: RouteCard | null;
  loading: { modelId: string; name: string } | null;
  stages: LiveStage[];
  /** The draft answer as shown. Emptied by `reset`. */
  text: string;
  reasoning: string;
  /** Drafts withdrawn after a failed check, with the reasons. */
  notices: TurnNotice[];
  /** Tool calls and their results, in order. */
  steps: LiveStep[];
  /** Agent turns: what the assistant is doing right now. */
  activity: string | null;
  /** Agent turns: the remark that will belong to the next tool call. */
  pendingSaid: string;
  approval: Approval | null;
  /** The stored answer. Null after `done` when the user stopped before anything was written. */
  result: Message | null;
  conversation: Conversation | null;
  error: { code: string; message: string } | null;
  stopRequested: boolean;
  startedAt: number;
}

export type TurnAction = TurnEvent | { type: 'stop_requested' } | { type: 'detached' };

export function startTurn(request: TurnRequest, startedAt: number): LiveTurn {
  return {
    phase: 'sending',
    request,
    user: null,
    retrieved: null,
    card: null,
    loading: null,
    stages: [],
    text: '',
    reasoning: '',
    notices: [],
    steps: [],
    activity: null,
    pendingSaid: '',
    approval: null,
    result: null,
    conversation: null,
    error: null,
    stopRequested: false,
    startedAt,
  };
}

export function isFinished(turn: LiveTurn): boolean {
  return turn.phase === 'done' || turn.phase === 'error' || turn.phase === 'detached';
}

/** The assistant is working in a workspace with tools, rather than answering through a route. */
export function isAgentTurn(turn: LiveTurn): boolean {
  const last = turn.stages[turn.stages.length - 1];
  if (last) return last.strategy.startsWith('agent');
  return turn.request.agent === true;
}

function updateLast<T>(items: T[], change: (item: T) => T): T[] {
  if (items.length === 0) return items;
  const next = items.slice();
  next[next.length - 1] = change(next[next.length - 1]!);
  return next;
}

export function reduceTurn(turn: LiveTurn, action: TurnAction): LiveTurn {
  // Once a turn has ended, late events (a stray token after `done`) change nothing.
  if (turn.phase === 'done' || turn.phase === 'error') return turn;

  switch (action.type) {
    case 'user':
      return { ...turn, user: action.message, phase: turn.phase === 'sending' ? 'planning' : turn.phase };

    case 'retrieved':
      return { ...turn, retrieved: { method: action.method, passages: action.passages, documents: action.documents }, phase: turn.phase === 'sending' ? 'planning' : turn.phase };

    case 'plan':
      return { ...turn, card: action.card, phase: turn.phase === 'sending' ? 'planning' : turn.phase };

    case 'loading':
      return { ...turn, loading: { modelId: action.model_id, name: action.name }, phase: 'loading' };

    case 'stage':
      return {
        ...turn,
        phase: 'writing',
        loading: null,
        stages: [...turn.stages, { index: action.index, modelId: action.model_id, name: action.name, strategy: action.strategy, attempt: action.attempt, checks: [], withdrawn: null, chars: 0 }],
      };

    case 'reasoning':
      return { ...turn, reasoning: turn.reasoning + action.text, phase: turn.phase === 'detached' ? turn.phase : 'writing' };

    case 'text':
      return {
        ...turn,
        text: turn.text + action.text,
        // New words from the assistant: the previous tool step is behind it.
        activity: null,
        stages: updateLast(turn.stages, (stage) => ({ ...stage, chars: stage.chars + action.text.length })),
        phase: turn.phase === 'detached' ? turn.phase : 'writing',
      };

    case 'reset':
      if (isAgentTurn(turn)) {
        // Not a failure: the assistant moved on to a tool. Its remark goes with that step.
        return { ...turn, pendingSaid: turn.text.trim(), text: '', reasoning: '', activity: action.reason };
      }
      // A check failed. What was shown is discarded, and the reason stays visible.
      return {
        ...turn,
        text: '',
        reasoning: '',
        notices: [...turn.notices, { stage: Math.max(0, turn.stages.length - 1), reason: action.reason }],
        stages: updateLast(turn.stages, (stage) => ({ ...stage, withdrawn: action.reason })),
      };

    case 'check':
      return { ...turn, stages: updateLast(turn.stages, (stage) => ({ ...stage, checks: [...stage.checks, action.check] })) };

    case 'tool_call':
      return {
        ...turn,
        pendingSaid: '',
        steps: [...turn.steps, { name: action.name, arguments: action.arguments, result: null, said: turn.pendingSaid, activity: turn.activity, approval: null }],
      };

    case 'tool_result': {
      // Attach to the most recent unanswered call of the same tool.
      let at = -1;
      for (let i = turn.steps.length - 1; i >= 0; i--) {
        const step = turn.steps[i]!;
        if (step.name === action.name && step.result === null) {
          at = i;
          break;
        }
      }
      if (at === -1) return { ...turn, steps: [...turn.steps, { name: action.name, arguments: '', result: action.result, said: '', activity: null, approval: null }] };
      const steps = turn.steps.slice();
      steps[at] = { ...steps[at]!, result: action.result };
      return { ...turn, steps };
    }

    case 'approval':
      return {
        ...turn,
        approval: action.request,
        // The request belongs to the tool call that is waiting for its result.
        steps: updateLast(turn.steps, (step) => (step.result === null ? { ...step, approval: 'pending' } : step)),
      };

    case 'approval_resolved': {
      const steps = turn.steps.slice();
      for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i]!.approval === 'pending') {
          steps[i] = { ...steps[i]!, approval: action.decision };
          break;
        }
      }
      return { ...turn, steps, approval: turn.approval?.id === action.id ? null : turn.approval };
    }

    case 'done':
      return { ...turn, phase: 'done', result: action.message, conversation: action.conversation, loading: null, approval: null, activity: null };

    case 'error':
      return { ...turn, phase: 'error', error: { code: action.code, message: action.message }, loading: null, approval: null, activity: null };

    case 'stop_requested':
      return { ...turn, stopRequested: true };

    case 'detached':
      return { ...turn, phase: 'detached', loading: null, approval: null };

    default:
      // An event type this build does not know: ignore it rather than break the stream.
      return turn;
  }
}

/** The stage that is generating now, if any. */
export function currentStage(turn: LiveTurn): LiveStage | null {
  if (turn.phase !== 'writing' || turn.stages.length === 0) return null;
  return turn.stages[turn.stages.length - 1]!;
}

/** One calm line saying what is happening right now. */
export function turnStatusText(turn: LiveTurn): string {
  if (turn.approval) return 'Waiting for your decision';
  if (turn.stopRequested && !isFinished(turn)) return 'Stopping';
  switch (turn.phase) {
    case 'sending':
      return 'Sending';
    case 'planning':
      return turn.card ? 'Starting' : 'Planning the route';
    case 'loading':
      return turn.loading ? `Loading ${turn.loading.name}` : 'Loading a model';
    case 'writing': {
      const stage = currentStage(turn);
      if (!stage) return 'Writing';
      if (isAgentTurn(turn)) {
        if (turn.activity) return turn.activity;
        return turn.text === '' && turn.reasoning !== '' ? `${stage.name} is thinking` : `${stage.name} is working`;
      }
      if (turn.text === '' && turn.reasoning !== '') return `${stage.name} is thinking`;
      if (stage.attempt > 0 || turn.notices.some((notice) => turn.stages[notice.stage]?.modelId === stage.modelId)) return `${stage.name} is correcting its answer`;
      return `${stage.name} is writing`;
    }
    case 'detached':
      return 'Still working on this device';
    case 'done':
      return turn.result ? 'Answer ready' : 'Stopped';
    case 'error':
      return 'This answer failed';
  }
}

/**
 * The message list after a turn's events so far. Regenerating and editing cut the thread:
 * everything from the answered user message onwards is replaced, exactly as the server does.
 */
export function messagesAfterTurn(messages: Message[], turn: LiveTurn): Message[] {
  let next = messages;
  if (turn.user) {
    const user = turn.user;
    next = next.filter((message) => message.seq < user.seq);
    next = [...next, user];
  } else if (turn.request.regenerate) {
    // Before the server confirms: hide the answer that is being replaced.
    let lastUser = -1;
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i]!.role === 'user') {
        lastUser = i;
        break;
      }
    }
    if (lastUser !== -1) next = next.slice(0, lastUser + 1);
  } else if (turn.request.edit_seq != null) {
    const seq = turn.request.edit_seq;
    next = next.filter((message) => message.seq < seq);
  }
  if (turn.result) {
    const result = turn.result;
    next = [...next.filter((message) => message.seq < result.seq), result];
  }
  return next;
}

/**
 * True while the user's text has to be shown from the request because the stored message
 * has not arrived. If the turn fails before that, the text stays visible as "not sent".
 */
export function showsOptimisticUser(turn: LiveTurn): boolean {
  return turn.user === null && !turn.request.regenerate && turn.request.text.trim() !== '';
}

/**
 * How far a growing answer can be read out without stopping mid-sentence. Returns the end
 * offset of the last complete sentence or line after `from`, or `from` when there is not yet
 * enough new text. Used to feed a polite live region in sentence-sized pieces instead of
 * announcing every token.
 */
export function announceBoundary(text: string, from: number, minChars = 60): number {
  if (text.length - from < minChars) return from;
  let boundary = from;
  for (let i = from; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\n') {
      boundary = i + 1;
    } else if ((ch === '.' || ch === '!' || ch === '?' || ch === ':' || ch === ';') && (i + 1 === text.length ? false : /\s/.test(text[i + 1]!))) {
      boundary = i + 1;
    }
  }
  return boundary - from >= minChars ? boundary : from;
}
