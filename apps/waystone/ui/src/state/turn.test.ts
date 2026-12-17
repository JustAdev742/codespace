import { describe, expect, it } from 'vitest';
import type { Message, TurnEvent } from '../api/types';
import { card, check, ev, message, stage } from './fixtures';
import { announceBoundary, currentStage, isAgentTurn, isFinished, messagesAfterTurn, reduceTurn, showsOptimisticUser, startTurn, turnStatusText, type LiveTurn, type TurnAction } from './turn';

function run(actions: TurnAction[], request = { text: 'What is 6 * 4?' }): LiveTurn {
  return actions.reduce(reduceTurn, startTurn(request, 0));
}

const answer = (seq: number, content: string): Message => message({ seq, role: 'assistant', content, route: card({ stages: [stage()], verified: null }) });

describe('reduceTurn: a plain answer', () => {
  const events: TurnEvent[] = [ev.user(1), ev.plan(), ev.loading(), ev.stage(0, 'm-pebble', 'Pebble'), ev.text('2'), ev.text('4'), ev.check('complete', true), ev.check('arithmetic', true, '1 calculation re-computed, all correct')];

  it('walks sending → planning → loading → writing', () => {
    expect(run([]).phase).toBe('sending');
    expect(run(events.slice(0, 1)).phase).toBe('planning');
    expect(run(events.slice(0, 2)).phase).toBe('planning');
    const loading = run(events.slice(0, 3));
    expect(loading.phase).toBe('loading');
    expect(loading.loading).toEqual({ modelId: 'm-pebble', name: 'Pebble' });
    const writing = run(events.slice(0, 4));
    expect(writing.phase).toBe('writing');
    expect(writing.loading).toBeNull();
  });

  it('appends text fragments in order and counts them on the stage', () => {
    const turn = run(events.slice(0, 6));
    expect(turn.text).toBe('24');
    expect(currentStage(turn)?.chars).toBe(2);
  });

  it('attaches checks to the stage that produced the draft', () => {
    const turn = run(events);
    expect(turn.stages).toHaveLength(1);
    expect(turn.stages[0]!.checks.map((c) => [c.name, c.passed])).toEqual([
      ['complete', true],
      ['arithmetic', true],
    ]);
  });

  it('ends on done with the stored message and ignores anything after it', () => {
    const stored = answer(2, '24');
    const done = run([...events, ev.done(stored)]);
    expect(done.phase).toBe('done');
    expect(done.result).toBe(stored);
    expect(isFinished(done)).toBe(true);
    const late = reduceTurn(done, ev.text('!'));
    expect(late).toBe(done);
  });
});

describe('reduceTurn: reset', () => {
  const failed = [
    ev.user(1),
    ev.plan(),
    ev.stage(0, 'm-pebble', 'Pebble'),
    ev.reasoning('six fours…'),
    ev.text('6 * 4 = 26'),
    ev.check('arithmetic', false, '6 * 4 is 24, not 26'),
    ev.reset('A check failed (6 * 4 is 24, not 26); Pebble is correcting its answer.'),
  ];

  it('discards the visible draft and its reasoning, and keeps the reason', () => {
    const turn = run(failed);
    expect(turn.text).toBe('');
    expect(turn.reasoning).toBe('');
    expect(turn.notices).toEqual([{ stage: 0, reason: 'A check failed (6 * 4 is 24, not 26); Pebble is correcting its answer.' }]);
    expect(turn.stages[0]!.withdrawn).toContain('correcting');
    // The failed check stays on the stage: the trail must still show it.
    expect(turn.stages[0]!.checks).toEqual([check('arithmetic', false, '6 * 4 is 24, not 26')]);
  });

  it('starts a fresh draft for the repair attempt on the same model', () => {
    const turn = run([...failed, ev.stage(0, 'm-pebble', 'Pebble', 1), ev.text('6 * 4 = 24'), ev.check('arithmetic', true)]);
    expect(turn.text).toBe('6 * 4 = 24');
    expect(turn.stages).toHaveLength(2);
    expect(turn.stages[1]!.attempt).toBe(1);
    expect(turn.stages[1]!.withdrawn).toBeNull();
    expect(turn.stages[1]!.checks).toEqual([check('arithmetic', true)]);
  });

  it('follows an escalation to the next model, loading it first', () => {
    const turn = run([
      ...failed.slice(0, 6),
      ev.reset('A check failed (6 * 4 is 24, not 26); handing the task to Cobble.'),
      ev.loading('m-cobble', 'Cobble'),
    ]);
    expect(turn.phase).toBe('loading');
    expect(turnStatusText(turn)).toBe('Loading Cobble');
    const next = reduceTurn(turn, ev.stage(1, 'm-cobble', 'Cobble'));
    expect(next.phase).toBe('writing');
    expect(next.stages.map((s) => s.modelId)).toEqual(['m-pebble', 'm-cobble']);
    expect(next.text).toBe('');
  });

  it('handles a reset before any stage without throwing', () => {
    const turn = run([ev.user(1), ev.reset('Pebble could not finish; trying Cobble.')]);
    expect(turn.notices).toEqual([{ stage: 0, reason: 'Pebble could not finish; trying Cobble.' }]);
    expect(turn.stages).toEqual([]);
  });
});

describe('reduceTurn: error', () => {
  it('ends the turn with the server message and keeps what was stored', () => {
    const turn = run([ev.user(3), ev.plan(), ev.error('memory', 'None of the installed models fits in memory right now.')]);
    expect(turn.phase).toBe('error');
    expect(turn.error).toEqual({ code: 'memory', message: 'None of the installed models fits in memory right now.' });
    expect(turn.user?.seq).toBe(3);
    expect(turnStatusText(turn)).toBe('This answer failed');
  });

  it('can fail before the message was stored', () => {
    const turn = run([ev.error('invalid', 'Write a message first.')]);
    expect(turn.phase).toBe('error');
    expect(turn.user).toBeNull();
    expect(showsOptimisticUser(turn)).toBe(true);
  });

  it('clears a pending approval and the loading marker', () => {
    const turn = run([
      ev.user(1),
      ev.loading(),
      { type: 'approval', request: { id: 'apr_1', conversation_id: 'cnv_1', workspace_id: 'w', kind: 'run', title: 'Run tests', path: null, diff: null, command: 'pytest', destructive: false, reason: '' } },
      ev.error('engine', 'The model stopped unexpectedly.'),
    ]);
    expect(turn.approval).toBeNull();
    expect(turn.loading).toBeNull();
  });
});

describe('reduceTurn: stop', () => {
  const writing = [ev.user(1), ev.plan(), ev.stage(0, 'm-pebble', 'Pebble'), ev.text('Twenty')];

  it('marks the request and keeps accepting tokens until the server confirms', () => {
    const stopping = run([...writing, { type: 'stop_requested' }, ev.text('-four')]);
    expect(stopping.stopRequested).toBe(true);
    expect(stopping.phase).toBe('writing');
    expect(stopping.text).toBe('Twenty-four');
    expect(turnStatusText(stopping)).toBe('Stopping');
  });

  it('keeps the partial answer when the server stored one', () => {
    const stored = answer(2, 'Twenty');
    const turn = run([...writing, { type: 'stop_requested' }, ev.done(stored)]);
    expect(turn.phase).toBe('done');
    expect(turn.result?.content).toBe('Twenty');
  });

  it('ends with no message when nothing had been written', () => {
    const turn = run([ev.user(1), ev.plan(), ev.loading(), { type: 'stop_requested' }, ev.done(null)]);
    expect(turn.phase).toBe('done');
    expect(turn.result).toBeNull();
    expect(turnStatusText(turn)).toBe('Stopped');
  });
});

describe('reduceTurn: tools, approvals, detaching', () => {
  const blank = { said: '', activity: null, approval: null };

  it('pairs a tool result with the most recent open call of that tool', () => {
    const turn = run([
      ev.stage(0, 'm-pebble', 'Pebble'),
      { type: 'tool_call', name: 'calculator', arguments: '{"expression":"6*4"}' },
      { type: 'tool_call', name: 'read_file', arguments: '{"path":"a.py"}' },
      { type: 'tool_result', name: 'calculator', result: '24' },
    ]);
    expect(turn.steps).toEqual([
      { name: 'calculator', arguments: '{"expression":"6*4"}', result: '24', ...blank },
      { name: 'read_file', arguments: '{"path":"a.py"}', result: null, ...blank },
    ]);
  });

  it('keeps a result that arrives without a call', () => {
    const turn = run([{ type: 'tool_result', name: 'calculator', result: '24' }]);
    expect(turn.steps).toEqual([{ name: 'calculator', arguments: '', result: '24', ...blank }]);
  });

  it('holds an approval request until it is resolved by id', () => {
    const request = { id: 'apr_1', conversation_id: 'cnv_1', workspace_id: 'w', kind: 'edit' as const, title: 'Edit a.py', path: 'a.py', diff: '--- a\n+++ b\n', command: null, destructive: false, reason: '' };
    const waiting = run([ev.stage(0, 'm-pebble', 'Pebble'), { type: 'approval', request }]);
    expect(turnStatusText(waiting)).toBe('Waiting for your decision');
    expect(reduceTurn(waiting, { type: 'approval_resolved', id: 'other', decision: 'allow' }).approval).toBe(request);
    expect(reduceTurn(waiting, { type: 'approval_resolved', id: 'apr_1', decision: 'allow' }).approval).toBeNull();
  });

  it('detaches when the connection drops, and still accepts a late done', () => {
    const detached = run([ev.user(1), ev.stage(0, 'm-pebble', 'Pebble'), ev.text('par'), { type: 'detached' }]);
    expect(detached.phase).toBe('detached');
    expect(isFinished(detached)).toBe(true);
    expect(turnStatusText(detached)).toBe('Still working on this device');
    expect(reduceTurn(detached, ev.done(null)).phase).toBe('done');
  });

  it('ignores event types it does not know', () => {
    const before = run([ev.user(1)]);
    const after = reduceTurn(before, { type: 'something_new' } as unknown as TurnEvent);
    expect(after).toBe(before);
  });
});

describe('reduceTurn: an agent turn in a workspace', () => {
  const request = { id: 'apr_9', conversation_id: 'cnv_1', workspace_id: 'wsp_1', kind: 'edit' as const, title: 'Edit src/app.py', path: 'src/app.py', diff: '-a\n+b\n', command: null, destructive: false, reason: 'The assistant wants to change a file.' };
  const start = [ev.user(1, 'Fix the failing test'), ev.plan(), ev.stage(0, 'm-pebble', 'Pebble', 0, 'agent')];
  const firstTool = [...start, ev.text('I will read the file first.'), ev.reset('Reading src/app.py'), { type: 'tool_call' as const, name: 'read_file', arguments: '{"path":"src/app.py"}' }];

  it('knows it is an agent turn from the stage, or from the request before any stage', () => {
    expect(isAgentTurn(run(start))).toBe(true);
    expect(isAgentTurn(run([], { text: 'x', agent: true } as never))).toBe(true);
    expect(isAgentTurn(run([ev.stage(0, 'm-pebble', 'Pebble')]))).toBe(false);
  });

  it('treats reset as moving on to a tool: no notice, nothing withdrawn', () => {
    const turn = run(firstTool.slice(0, 5));
    expect(turn.text).toBe('');
    expect(turn.notices).toEqual([]);
    expect(turn.stages[0]!.withdrawn).toBeNull();
    expect(turn.activity).toBe('Reading src/app.py');
    expect(turn.pendingSaid).toBe('I will read the file first.');
    expect(turnStatusText(turn)).toBe('Reading src/app.py');
  });

  it('gives the remark and the progress line to the tool call that follows', () => {
    const turn = run(firstTool);
    expect(turn.steps).toEqual([{ name: 'read_file', arguments: '{"path":"src/app.py"}', result: null, said: 'I will read the file first.', activity: 'Reading src/app.py', approval: null }]);
    expect(turn.pendingSaid).toBe('');
  });

  it('marks the waiting step when approval is asked, and records how it ended', () => {
    const asked = run([...firstTool, { type: 'tool_result', name: 'read_file', result: 'def add(a, b): return a - b' }, ev.text('The bug is the minus sign.'), ev.reset('Editing src/app.py'), { type: 'tool_call', name: 'edit_file', arguments: '{}' }, { type: 'approval', request }]);
    expect(asked.steps[0]!.approval).toBeNull();
    expect(asked.steps[1]!.approval).toBe('pending');
    expect(asked.approval).toBe(request);
    const allowed = reduceTurn(asked, { type: 'approval_resolved', id: 'apr_9', decision: 'allow' });
    expect(allowed.approval).toBeNull();
    expect(allowed.steps[1]!.approval).toBe('allow');
    const withdrawn = reduceTurn(asked, { type: 'approval_resolved', id: 'apr_9', decision: 'withdrawn' });
    expect(withdrawn.steps[1]!.approval).toBe('withdrawn');
  });

  it('clears the progress line when the assistant speaks again, and keeps the closing text', () => {
    const turn = run([...firstTool, { type: 'tool_result', name: 'read_file', result: 'ok' }, ev.text('Done: the test passes now.')]);
    expect(turn.activity).toBeNull();
    expect(turn.text).toBe('Done: the test passes now.');
    expect(turn.steps[0]!.result).toBe('ok');
    expect(turnStatusText(turn)).toBe('Pebble is working');
  });
});

describe('turnStatusText', () => {
  it('says thinking while only reasoning has arrived, then writing', () => {
    const thinking = run([ev.stage(0, 'm-pebble', 'Pebble'), ev.reasoning('hmm')]);
    expect(turnStatusText(thinking)).toBe('Pebble is thinking');
    expect(turnStatusText(reduceTurn(thinking, ev.text('24')))).toBe('Pebble is writing');
  });

  it('says correcting on a repair attempt', () => {
    const turn = run([ev.stage(0, 'm-pebble', 'Pebble'), ev.text('26'), ev.check('arithmetic', false), ev.reset('A check failed'), ev.stage(0, 'm-pebble', 'Pebble', 1), ev.text('2')]);
    expect(turnStatusText(turn)).toBe('Pebble is correcting its answer');
  });
});

describe('messagesAfterTurn', () => {
  const thread = [message({ seq: 1, content: 'q1' }), answer(2, 'a1'), message({ seq: 3, content: 'q2' }), answer(4, 'a2')];

  it('appends a new question and its answer', () => {
    const started = run([ev.user(5, 'q3')], { text: 'q3' });
    expect(messagesAfterTurn(thread, started).map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
    const done = reduceTurn(started, ev.done(answer(6, 'a3')));
    expect(messagesAfterTurn(thread, done).map((m) => m.content)).toEqual(['q1', 'a1', 'q2', 'a2', 'q3', 'a3']);
  });

  it('hides the old answer as soon as a regenerate is requested', () => {
    const turn = startTurn({ text: '', regenerate: true }, 0);
    expect(messagesAfterTurn(thread, turn).map((m) => m.seq)).toEqual([1, 2, 3]);
    const done = run([{ type: 'user', message: thread[2]! }, ev.done(answer(4, 'a2 again'))], { text: '', regenerate: true } as never);
    expect(messagesAfterTurn(thread, done).map((m) => m.content)).toEqual(['q1', 'a1', 'q2', 'a2 again']);
  });

  it('cuts the thread at an edited message', () => {
    const turn = startTurn({ text: 'q1 edited', edit_seq: 1 }, 0);
    expect(messagesAfterTurn(thread, turn)).toEqual([]);
    expect(showsOptimisticUser(turn)).toBe(true);
    const stored = reduceTurn(turn, ev.user(1, 'q1 edited'));
    expect(messagesAfterTurn(thread, stored).map((m) => m.content)).toEqual(['q1 edited']);
    expect(showsOptimisticUser(stored)).toBe(false);
  });

  it('is idempotent', () => {
    const done = run([ev.user(5, 'q3'), ev.done(answer(6, 'a3'))]);
    const once = messagesAfterTurn(thread, done);
    expect(messagesAfterTurn(once, done)).toEqual(once);
  });
});

describe('announceBoundary', () => {
  it('waits for a complete sentence of reasonable length', () => {
    expect(announceBoundary('Short.', 0)).toBe(0);
    const text = 'The committee agreed to repaint the waymarks on the northern path before June. The budget';
    const boundary = announceBoundary(text, 0);
    expect(text.slice(0, boundary)).toBe('The committee agreed to repaint the waymarks on the northern path before June.');
  });

  it('continues from where it stopped and treats a newline as a boundary', () => {
    const text = 'First sentence that is long enough to be read out on its own, certainly.\nSecond line, also long enough to be read out on its own without waiting\nrest';
    const first = announceBoundary(text, 0);
    expect(text.slice(first)).toBe('rest');
    expect(announceBoundary(text, first)).toBe(first);
  });

  it('does not treat a decimal point as the end of a sentence', () => {
    const text = 'The measured speed on this device was 10.3 tokens per second over the whole of the run';
    expect(announceBoundary(text, 0)).toBe(0);
  });
});
