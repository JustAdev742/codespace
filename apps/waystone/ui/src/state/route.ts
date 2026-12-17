// What the interface says about a route card. Everything here is derived from the card the
// server sent; nothing is invented. Pure functions, so the wording can be tested.

import type { Check, ModelView, RouteCard, Stage, StageOutcome, Tier } from '../api/types';
import { formatDuration, plural } from '../lib/format';
import type { LiveTurn } from './turn';

export type Verdict = 'checked' | 'unchecked' | 'failed' | 'stopped';

/**
 * The card's own verdict. `verified` is true when checks ran and passed, false when a check
 * failed and the answer is shown anyway, and null when nothing in the answer was checkable.
 */
export function verdictOf(card: RouteCard): Verdict {
  if (card.verified === true) return 'checked';
  if (card.verified === false) return 'failed';
  return card.stopped ? 'stopped' : 'unchecked';
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  checked: 'Checked',
  unchecked: 'Unchecked',
  failed: 'Check failed — shown anyway',
  stopped: 'Stopped — unchecked',
};

/** `complete` only says the answer was not cut off; it does not check what the answer says. */
export function isSpecificCheck(check: Check): boolean {
  return check.name !== 'complete';
}

/**
 * The stage whose draft is the answer on screen. The server keeps the best draft: a complete
 * one beats an empty one, passing beats failing, fewer failures beat more, later wins ties.
 */
export function answeringStageIndex(card: RouteCard): number | null {
  let best = -1;
  let bestScore: [number, number, number, number] | null = null;
  card.stages.forEach((stage, i) => {
    if (stage.outcome === 'skipped') return;
    if (card.answered_by && stage.model_id !== card.answered_by.model_id) return;
    const failed = stage.checks.filter((check) => !check.passed).length;
    const score: [number, number, number, number] = [stage.completion_tokens > 0 ? 1 : 0, failed === 0 ? 1 : 0, -failed, i];
    if (bestScore === null || compareScores(score, bestScore) >= 0) {
      best = i;
      bestScore = score;
    }
  });
  return best === -1 ? null : best;
}

function compareScores(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}

export interface CheckTotals {
  passed: number;
  failed: number;
  /** Checks other than `complete` — the ones that examine the content. */
  specific: number;
}

export function checkTotals(checks: Check[]): CheckTotals {
  let passed = 0;
  let failed = 0;
  let specific = 0;
  for (const check of checks) {
    if (check.passed) passed++;
    else failed++;
    if (isSpecificCheck(check)) specific++;
  }
  return { passed, failed, specific };
}

/** One sentence under the verdict, in plain words. */
export function verdictSentence(card: RouteCard): string {
  const verdict = verdictOf(card);
  const at = answeringStageIndex(card);
  const checks = at === null ? [] : card.stages[at]!.checks;
  const totals = checkTotals(checks);
  switch (verdict) {
    case 'checked': {
      const specific = checks.filter((check) => isSpecificCheck(check) && check.passed).length;
      return specific === 1 ? 'One check ran on this answer and passed.' : `${plural(specific, 'check')} ran on this answer and all passed.`;
    }
    case 'failed': {
      const more = card.stages.some((stage) => stage.outcome === 'best_available');
      const lead = totals.failed === 1 ? 'A check failed on this answer.' : `${plural(totals.failed, 'check')} failed on this answer.`;
      return more ? `${lead} No larger model was available, so the best draft is shown. Treat it with care.` : `${lead} It is shown anyway. Treat it with care.`;
    }
    case 'stopped':
      return 'You stopped this answer before it could be checked.';
    case 'unchecked':
      return 'Nothing in this answer could be checked mechanically. That is not a sign of a problem: no check applies to this kind of request.';
  }
}

const TIER_ORDER: Tier[] = ['pebble', 'cobble', 'boulder', 'summit'];

export function tierRank(tier: Tier): number {
  const at = TIER_ORDER.indexOf(tier);
  return at === -1 ? 0 : at;
}

/** The tier of a model: from the installed list when known, otherwise from its role name. */
export function tierOf(modelId: string, name: string, models: readonly Pick<ModelView, 'id' | 'tier'>[] | null | undefined): Tier {
  const known = models?.find((model) => model.id === modelId);
  if (known) return known.tier;
  const lower = name.toLowerCase();
  for (const tier of TIER_ORDER) {
    if (lower.startsWith(tier)) return tier;
  }
  return 'pebble';
}

export type StoneState =
  | 'passed' // content checks ran and passed
  | 'failed' // a check failed
  | 'plain' // generated, nothing checkable
  | 'skipped' // the model could not run
  | 'stopped' // the user stopped it
  | 'running' // generating now
  | 'planned'; // in the plan, not reached

export interface Stone {
  key: string;
  modelId: string;
  name: string;
  tier: Tier;
  /** Height on the path: one step up each time the task moves to another model. */
  level: number;
  state: StoneState;
  passed: number;
  failed: number;
  /** A further attempt by the same model after a failed check. */
  repair: boolean;
  /** This stage wrote the answer on screen. */
  answered: boolean;
  /** The draft from this stage was withdrawn (a check failed; corrected or handed on). */
  withdrawn: boolean;
}

function stoneStateFor(checks: Check[], outcome: StageOutcome | null): StoneState {
  if (outcome === 'skipped') return 'skipped';
  if (outcome === 'stopped') return 'stopped';
  const totals = checkTotals(checks);
  if (totals.failed > 0) return 'failed';
  if (totals.specific > 0) return 'passed';
  return 'plain';
}

type ModelList = readonly Pick<ModelView, 'id' | 'tier'>[] | null | undefined;

/** The stones of a finished route: one per stage, in order. */
export function stonesOfCard(card: RouteCard, models: ModelList): Stone[] {
  const answered = answeringStageIndex(card);
  const stones: Stone[] = [];
  let level = 0;
  card.stages.forEach((stage, i) => {
    const previous = card.stages[i - 1];
    if (previous && previous.model_id !== stage.model_id) level++;
    const totals = checkTotals(stage.checks);
    stones.push({
      key: `${i}-${stage.model_id}-${stage.attempt}`,
      modelId: stage.model_id,
      name: stage.name,
      tier: tierOf(stage.model_id, stage.name, models),
      level,
      state: stoneStateFor(stage.checks, stage.outcome),
      passed: totals.passed,
      failed: totals.failed,
      repair: !!previous && previous.model_id === stage.model_id,
      answered: answered === i,
      withdrawn: stage.outcome === 'repair' || stage.outcome === 'escalate',
    });
  });
  return stones;
}

/**
 * The stones of an answer in progress: the stages that have run, the one running now, then
 * the rest of the plan as outlines.
 */
export function stonesOfTurn(turn: LiveTurn, models: ModelList): Stone[] {
  const stones: Stone[] = [];
  let level = 0;
  const live = turn.phase === 'sending' || turn.phase === 'planning' || turn.phase === 'loading' || turn.phase === 'writing';
  turn.stages.forEach((stage, i) => {
    const previous = turn.stages[i - 1];
    if (previous && previous.modelId !== stage.modelId) level++;
    const totals = checkTotals(stage.checks);
    const isLast = i === turn.stages.length - 1;
    const running = isLast && live && stage.withdrawn === null && stage.checks.length === 0;
    stones.push({
      key: `${i}-${stage.modelId}-${stage.attempt}`,
      modelId: stage.modelId,
      name: stage.name,
      tier: tierOf(stage.modelId, stage.name, models),
      level,
      state: running ? 'running' : stoneStateFor(stage.checks, null),
      passed: totals.passed,
      failed: totals.failed,
      repair: !!previous && previous.modelId === stage.modelId,
      answered: false,
      withdrawn: stage.withdrawn !== null,
    });
  });
  if (!live) return stones;
  // What the plan still holds: rungs after the one reached so far.
  const planned = turn.card?.planned ?? [];
  const reached = turn.stages.length ? turn.stages[turn.stages.length - 1]!.index : -1;
  let lastModel = turn.stages.length ? turn.stages[turn.stages.length - 1]!.modelId : null;
  for (let i = reached + 1; i < planned.length; i++) {
    const rung = planned[i]!;
    if (lastModel !== null && lastModel !== rung.model_id) level++;
    const loadingThis = turn.loading?.modelId === rung.model_id && i === reached + 1;
    stones.push({
      key: `plan-${i}-${rung.model_id}`,
      modelId: rung.model_id,
      name: rung.name,
      tier: tierOf(rung.model_id, rung.name, models),
      level,
      state: loadingThis ? 'running' : 'planned',
      passed: 0,
      failed: 0,
      repair: false,
      answered: false,
      withdrawn: false,
    });
    lastModel = rung.model_id;
  }
  return stones;
}

const STRATEGY_LABEL: Record<string, string> = {
  direct: 'Answered directly',
  calc: 'Used the calculator',
  code_check: 'Wrote code and ran it in the sandbox',
  structured: 'Produced structured output',
  grounded: 'Answered from your sources',
  agent: 'Worked in the workspace with tools',
};

export function strategyLabel(strategy: string): string {
  const think = strategy.endsWith('+think');
  const base = think ? strategy.slice(0, -'+think'.length) : strategy;
  const label = STRATEGY_LABEL[base] ?? base;
  return think ? `${label}, after reasoning` : label;
}

const CHECK_LABEL: Record<string, string> = {
  complete: 'Complete',
  arithmetic: 'Arithmetic',
  calculator: 'Calculator',
  examples: 'Tests written from the request',
  program: 'Worked out again by a program',
  instructions: 'Stated requirements',
  runs: 'Code runs',
  tests: 'Build or tests',
  syntax: 'Syntax',
  json: 'Valid JSON',
  tool_call: 'Tool call',
  citations: 'Citations',
  confidence: 'Confidence',
};

export function checkLabel(name: string): string {
  return CHECK_LABEL[name] ?? name.replace(/_/g, ' ');
}

const OUTCOME_LABEL: Record<StageOutcome, string> = {
  accepted: 'Accepted',
  repair: 'Sent back for correction',
  escalate: 'Handed to the next model',
  best_available: 'Best available draft, shown despite the failed check',
  skipped: 'Could not run',
  stopped: 'Stopped',
};

export function outcomeLabel(outcome: StageOutcome): string {
  return OUTCOME_LABEL[outcome];
}

/** What became of a stage's draft. An escalation names the model that took over, when one did. */
export function stageOutcomeLine(card: RouteCard, index: number): string {
  const stage = card.stages[index];
  if (!stage) return '';
  let line = OUTCOME_LABEL[stage.outcome];
  if (stage.outcome === 'escalate') {
    const next = card.stages.slice(index + 1).find((later) => later.model_id !== stage.model_id && later.outcome !== 'skipped');
    if (next) line = `Handed to ${next.name}`;
  }
  const note = stage.note?.trim();
  return note ? `${line}. ${note}` : line;
}

const DIFFICULTY_LABEL: Record<RouteCard['difficulty'], string> = { low: 'Easy', medium: 'Moderate', high: 'Hard' };
export function difficultyLabel(difficulty: RouteCard['difficulty']): string {
  return DIFFICULTY_LABEL[difficulty] ?? difficulty;
}

const MODE_LABEL = { speed: 'Speed', balanced: 'Balanced', max: 'Max' } as const;
export function modeLabel(mode: keyof typeof MODE_LABEL): string {
  return MODE_LABEL[mode] ?? mode;
}

const RETRIEVAL_LABEL: Record<string, string> = {
  whole_document: 'The whole document was given to the model',
  keyword: 'Passages found by keyword search',
  hybrid: 'Passages found by keyword and meaning',
  workspace_files: 'Files read from the workspace',
};
export function retrievalLabel(method: string): string {
  return RETRIEVAL_LABEL[method] ?? method.replace(/_/g, ' ');
}

/** The quiet one-line summary under an answer: who answered and how long it took. */
export function routeSummary(card: RouteCard): string {
  const parts: string[] = [];
  if (card.answered_by) parts.push(card.answered_by.name);
  if (card.total_ms > 0) parts.push(formatDuration(card.total_ms));
  if (card.repairs > 0) parts.push(card.repairs === 1 ? 'corrected once' : `corrected ${card.repairs} times`);
  if (card.escalations > 0) parts.push(card.escalations === 1 ? 'handed up once' : `handed up ${card.escalations} times`);
  return parts.join(' · ');
}

/** Who really answered: the role name and the open model inside it. */
export function answeredByLine(card: RouteCard, models: readonly Pick<ModelView, 'id' | 'license'>[] | null | undefined): string | null {
  const by = card.answered_by;
  if (!by) return null;
  const license = models?.find((model) => model.id === by.model_id)?.license;
  return `${by.name} · ${by.base_model} by ${by.publisher}${license ? `, ${license}` : ''}`;
}

/** The route in one sentence, for screen readers. */
export function routeAriaSummary(card: RouteCard): string {
  const verdict = VERDICT_LABEL[verdictOf(card)].replace(' — ', ', ');
  const stages = card.stages.length;
  const by = card.answered_by ? ` Answered by ${card.answered_by.name}` : '';
  const time = card.total_ms > 0 ? ` in ${formatDuration(card.total_ms)}` : '';
  const steps = stages > 1 ? ` after ${plural(stages, 'stage')}` : '';
  return `${verdict}.${by}${time}${steps}.`;
}

export function citedCount(card: RouteCard): number {
  return card.sources.filter((source) => source.cited).length;
}

/** Tokens spent on the whole route, as the card reports them. */
export function tokenLine(card: RouteCard): string {
  return `${plural(card.prompt_tokens, 'prompt token')}, ${plural(card.completion_tokens, 'answer token')}`;
}

export function stageTokenLine(stage: Stage): string {
  const cached = stage.cached_tokens > 0 ? ` (${plural(stage.cached_tokens, 'token')} reused from before)` : '';
  return `${plural(stage.prompt_tokens, 'prompt token')}${cached}, ${plural(stage.completion_tokens, 'answer token')}`;
}
