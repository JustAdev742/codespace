import { describe, expect, it } from 'vitest';
import { card, check, ev, MODELS, stage } from './fixtures';
import {
  answeredByLine,
  answeringStageIndex,
  checkTotals,
  citedCount,
  routeAriaSummary,
  routeSummary,
  stageOutcomeLine,
  stonesOfCard,
  stonesOfTurn,
  strategyLabel,
  tierOf,
  VERDICT_LABEL,
  verdictOf,
  verdictSentence,
} from './route';
import { reduceTurn, startTurn, type TurnAction } from './turn';

const by = (model_id: string, name: string) => ({ model_id, name, base_model: 'Base', publisher: 'Publisher' });

describe('verdictOf', () => {
  it('reports checked only when the card says checks ran and passed', () => {
    expect(verdictOf(card({ verified: true }))).toBe('checked');
    expect(VERDICT_LABEL.checked).toBe('Checked');
  });

  it('reports unchecked when nothing was checkable, never as a pass', () => {
    const c = card({ verified: null, stages: [stage()] });
    expect(verdictOf(c)).toBe('unchecked');
    expect(verdictSentence(c)).toContain('Nothing in this answer could be checked');
  });

  it('reports a failed check that is shown anyway', () => {
    const c = card({ verified: false, answered_by: by('m-pebble', 'Pebble'), stages: [stage({ checks: [check('arithmetic', false, '6 * 4 is 24, not 26')], outcome: 'best_available' })] });
    expect(verdictOf(c)).toBe('failed');
    expect(VERDICT_LABEL.failed).toBe('Check failed — shown anyway');
    expect(verdictSentence(c)).toBe('A check failed on this answer. No larger model was available, so the best draft is shown. Treat it with care.');
  });

  it('reports stopped when the user stopped an unchecked answer, and failed wins over stopped', () => {
    expect(verdictOf(card({ verified: null, stopped: true }))).toBe('stopped');
    expect(verdictOf(card({ verified: false, stopped: true }))).toBe('failed');
  });
});

describe('verdictSentence', () => {
  it('counts only checks that examine the content', () => {
    const c = card({
      verified: true,
      answered_by: by('m-pebble', 'Pebble'),
      stages: [stage({ checks: [check('complete', true), check('arithmetic', true), check('confidence', true)] })],
    });
    expect(verdictSentence(c)).toBe('2 checks ran on this answer and all passed.');
  });

  it('uses the singular for one check', () => {
    const c = card({ verified: true, answered_by: by('m-pebble', 'Pebble'), stages: [stage({ checks: [check('complete', true), check('json', true)] })] });
    expect(verdictSentence(c)).toBe('One check ran on this answer and passed.');
  });
});

describe('answeringStageIndex', () => {
  it('picks the accepted repair, not the failed first attempt', () => {
    const c = card({
      answered_by: by('m-pebble', 'Pebble'),
      stages: [stage({ checks: [check('arithmetic', false)], outcome: 'repair' }), stage({ attempt: 1, checks: [check('arithmetic', true)], outcome: 'accepted' })],
    });
    expect(answeringStageIndex(c)).toBe(1);
  });

  it('keeps the earlier draft when a later one failed more checks', () => {
    const c = card({
      answered_by: by('m-pebble', 'Pebble'),
      stages: [
        stage({ checks: [check('arithmetic', false)], outcome: 'repair' }),
        stage({ attempt: 1, checks: [check('arithmetic', false), check('complete', false)], outcome: 'best_available' }),
      ],
    });
    expect(answeringStageIndex(c)).toBe(0);
  });

  it('ignores skipped stages and stages of other models', () => {
    const c = card({
      answered_by: by('m-cobble', 'Cobble'),
      stages: [stage({ checks: [check('arithmetic', false)], outcome: 'escalate' }), stage({ model_id: 'm-cobble', name: 'Cobble', checks: [], outcome: 'skipped', completion_tokens: 0 }), stage({ model_id: 'm-cobble', name: 'Cobble' })],
    });
    expect(answeringStageIndex(c)).toBe(2);
  });

  it('is null for a card without stages', () => {
    expect(answeringStageIndex(card())).toBeNull();
  });
});

describe('stonesOfCard', () => {
  it('gives one stone per stage, stepping up when the task moves to another model', () => {
    const c = card({
      verified: true,
      escalations: 1,
      repairs: 1,
      answered_by: by('m-cobble', 'Cobble'),
      stages: [
        stage({ checks: [check('arithmetic', false)], outcome: 'repair' }),
        stage({ attempt: 1, checks: [check('arithmetic', false)], outcome: 'escalate' }),
        stage({ model_id: 'm-cobble', name: 'Cobble', checks: [check('complete', true), check('arithmetic', true)], outcome: 'accepted' }),
      ],
    });
    const stones = stonesOfCard(c, MODELS);
    expect(stones.map((s) => [s.tier, s.level, s.state, s.repair, s.answered, s.withdrawn])).toEqual([
      ['pebble', 0, 'failed', false, false, true],
      ['pebble', 0, 'failed', true, false, true],
      ['cobble', 1, 'passed', false, true, false],
    ]);
  });

  it('shows a stage with only the completeness check as plain, not passed', () => {
    const stones = stonesOfCard(card({ answered_by: by('m-pebble', 'Pebble'), stages: [stage()] }), MODELS);
    expect(stones[0]!.state).toBe('plain');
    expect(stones[0]!.passed).toBe(1);
  });

  it('marks skipped and stopped stages', () => {
    const c = card({ stopped: true, stages: [stage({ outcome: 'skipped', checks: [], note: 'not enough memory' }), stage({ model_id: 'm-cobble', name: 'Cobble', outcome: 'stopped', checks: [] })] });
    expect(stonesOfCard(c, MODELS).map((s) => s.state)).toEqual(['skipped', 'stopped']);
  });

  it('falls back to the role name when the model is not in the list', () => {
    expect(tierOf('gone', 'Boulder Ternary', MODELS)).toBe('boulder');
    expect(tierOf('gone', 'Summit', null)).toBe('summit');
    expect(tierOf('gone', 'Something else', [])).toBe('pebble');
  });
});

describe('stonesOfTurn', () => {
  const run = (actions: TurnAction[]) => actions.reduce(reduceTurn, startTurn({ text: 'q' }, 0));

  it('shows the plan as outlines before any model runs', () => {
    const stones = stonesOfTurn(run([ev.user(1), ev.plan()]), MODELS);
    expect(stones.map((s) => [s.name, s.state, s.level])).toEqual([
      ['Pebble', 'planned', 0],
      ['Cobble', 'planned', 1],
    ]);
  });

  it('marks the model being loaded as active', () => {
    const stones = stonesOfTurn(run([ev.user(1), ev.plan(), ev.loading()]), MODELS);
    expect(stones.map((s) => s.state)).toEqual(['running', 'planned']);
  });

  it('shows the running stage, then its checks, then the repair', () => {
    const writing = run([ev.user(1), ev.plan(), ev.stage(0, 'm-pebble', 'Pebble'), ev.text('26')]);
    expect(stonesOfTurn(writing, MODELS).map((s) => s.state)).toEqual(['running', 'planned']);
    const failed = reduceTurn(reduceTurn(writing, ev.check('arithmetic', false)), ev.reset('A check failed'));
    expect(stonesOfTurn(failed, MODELS).map((s) => [s.state, s.withdrawn])).toEqual([
      ['failed', true],
      ['planned', false],
    ]);
    const repair = reduceTurn(failed, ev.stage(0, 'm-pebble', 'Pebble', 1));
    expect(stonesOfTurn(repair, MODELS).map((s) => [s.state, s.repair, s.level])).toEqual([
      ['failed', false, 0],
      ['running', true, 0],
      ['planned', false, 1],
    ]);
  });

  it('steps up after an escalation and drops the outlines once finished', () => {
    const turn = run([
      ev.user(1),
      ev.plan(),
      ev.stage(0, 'm-pebble', 'Pebble'),
      ev.check('arithmetic', false),
      ev.reset('handing the task to Cobble'),
      ev.stage(1, 'm-cobble', 'Cobble'),
      ev.check('arithmetic', true),
    ]);
    expect(stonesOfTurn(turn, MODELS).map((s) => [s.tier, s.level, s.state])).toEqual([
      ['pebble', 0, 'failed'],
      ['cobble', 1, 'passed'],
    ]);
    const ended = reduceTurn(run([ev.user(1), ev.plan(), ev.stage(0, 'm-pebble', 'Pebble')]), ev.error('engine', 'failed'));
    expect(stonesOfTurn(ended, MODELS).map((s) => s.state)).toEqual(['plain']);
  });
});

describe('labels and summaries', () => {
  it('describes strategies in plain words, including reasoning', () => {
    expect(strategyLabel('calc')).toBe('Used the calculator');
    expect(strategyLabel('code_check+think')).toBe('Wrote code and ran it in the sandbox, after reasoning');
    expect(strategyLabel('novel')).toBe('novel');
  });

  it('summarises who answered, how long it took and what it cost to get there', () => {
    const c = card({ answered_by: by('m-cobble', 'Cobble'), total_ms: 41_500, repairs: 1, escalations: 1 });
    expect(routeSummary(c)).toBe('Cobble · 42 s · corrected once · handed up once');
    expect(routeSummary(card())).toBe('');
  });

  it('names the open model inside the role, with its licence when known', () => {
    const c = card({ answered_by: { model_id: 'm-pebble', name: 'Pebble', base_model: 'Qwen3.5-2B', publisher: 'Alibaba Cloud (Qwen team)' } });
    expect(answeredByLine(c, MODELS)).toBe('Pebble · Qwen3.5-2B by Alibaba Cloud (Qwen team), Apache-2.0');
    expect(answeredByLine(c, [])).toBe('Pebble · Qwen3.5-2B by Alibaba Cloud (Qwen team)');
    expect(answeredByLine(card(), MODELS)).toBeNull();
  });

  it('gives screen readers the route in one sentence', () => {
    const c = card({ verified: false, answered_by: by('m-pebble', 'Pebble'), total_ms: 9400, stages: [stage(), stage({ attempt: 1 })] });
    expect(routeAriaSummary(c)).toBe('Check failed, shown anyway. Answered by Pebble in 9.4 s after 2 stages.');
  });

  it('counts checks and cited sources', () => {
    expect(checkTotals([check('complete', true), check('arithmetic', false), check('json', true)])).toEqual({ passed: 2, failed: 1, specific: 2 });
    const c = card({ sources: [{ n: 1, document_id: 'd', document: 'a.txt', chunk_id: 1, cited: true }, { n: 2, document_id: 'd', document: 'a.txt', chunk_id: 2, cited: false }] });
    expect(citedCount(c)).toBe(1);
  });
});

describe('stageOutcomeLine', () => {
  it('names the model an escalation went to, skipping a model that could not run', () => {
    const c = card({
      stages: [
        stage({ checks: [check('arithmetic', false)], outcome: 'escalate' }),
        stage({ model_id: 'm-cobble', name: 'Cobble', outcome: 'skipped', checks: [], note: 'not enough memory' }),
        stage({ model_id: 'm-boulder', name: 'Boulder', outcome: 'accepted' }),
      ],
    });
    expect(stageOutcomeLine(c, 0)).toBe('Handed to Boulder');
    expect(stageOutcomeLine(c, 1)).toBe('Could not run. not enough memory');
    expect(stageOutcomeLine(c, 2)).toBe('Accepted');
  });

  it('falls back to a general wording when no later model ran, and is empty for a missing stage', () => {
    const c = card({ stages: [stage({ checks: [check('arithmetic', false)], outcome: 'escalate' })] });
    expect(stageOutcomeLine(c, 0)).toBe('Handed to the next model');
    expect(stageOutcomeLine(c, 5)).toBe('');
  });
});
