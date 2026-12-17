// The route card: under every answer, how it was made. Collapsed it is the trail (one quiet
// line); opened it shows the classification, the plan, each stage and every check.
// Everything shown comes from the card the server stored with the answer.

import { Check, ChevronDown, CircleDashed, Square, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import * as ep from '../../api/endpoints';
import type { DocumentChunk, DocumentInfo, ModelView, RouteCard, SourceRef, Stage } from '../../api/types';
import { formatCount, formatDuration, formatPercent, formatSeconds, formatTps, logprobToPercent, plural } from '../../lib/format';
import { useApp } from '../../state/app';
import {
  VERDICT_LABEL,
  answeredByLine,
  answeringStageIndex,
  checkLabel,
  citedCount,
  difficultyLabel,
  modeLabel,
  stageOutcomeLine,
  retrievalLabel,
  routeAriaSummary,
  routeSummary,
  stageTokenLine,
  stonesOfCard,
  stonesOfTurn,
  strategyLabel,
  tierOf,
  tokenLine,
  verdictOf,
  verdictSentence,
  type Verdict,
} from '../../state/route';
import { isAgentTurn, isFinished, turnStatusText, type LiveTurn } from '../../state/turn';
import { AgentSteps, storedSteps } from './AgentSteps';
import { StoneGlyph, TrailSvg } from './Trail';

function VerdictIcon({ verdict }: { verdict: Verdict }) {
  if (verdict === 'checked') return <Check className="icon icon--sm" aria-hidden />;
  if (verdict === 'failed') return <TriangleAlert className="icon icon--sm" aria-hidden />;
  if (verdict === 'stopped') return <Square className="icon icon--sm" aria-hidden />;
  return <CircleDashed className="icon icon--sm" aria-hidden />;
}

export function VerdictLabel({ verdict }: { verdict: Verdict }) {
  return (
    <span className={`verdict verdict--${verdict}`}>
      <VerdictIcon verdict={verdict} />
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

/** The side panel's element id, for the controls that open a route card there. */
export const PANEL_ID = 'studio-panel';

/** The quiet line under an answer. A button: it opens the route card. */
export function TrailBar({ card, expanded, onToggle, controls }: { card: RouteCard; expanded: boolean; onToggle: () => void; controls: string }) {
  const models = useApp((state) => state.models);
  const verdict = verdictOf(card);
  const summary = routeSummary(card);
  return (
    <button type="button" className="trailbar" aria-expanded={expanded} aria-controls={controls} onClick={onToggle} aria-label={`${routeAriaSummary(card)} ${expanded ? 'Hide' : 'Show'} how this answer was made`}>
      <TrailSvg stones={stonesOfCard(card, models)} />
      <VerdictLabel verdict={verdict} />
      {summary && <span className="trailbar__summary num">{summary}</span>}
      <ChevronDown className="icon icon--sm trailbar__chev" aria-hidden />
    </button>
  );
}

// ---- sources ----

const documentCache = new Map<string, Promise<{ document: DocumentInfo; chunks: DocumentChunk[] }>>();

function loadDocument(id: string) {
  let pending = documentCache.get(id);
  if (!pending) {
    pending = ep.getDocument(id);
    documentCache.set(id, pending);
    pending.catch(() => documentCache.delete(id));
  }
  return pending;
}

function Passage({ source }: { source: SourceRef }) {
  const [state, setState] = useState<{ text: string | null; error: boolean }>({ text: null, error: false });
  useEffect(() => {
    let alive = true;
    loadDocument(source.document_id).then(
      (doc) => {
        if (!alive) return;
        const chunk = doc.chunks.find((item) => item.id === source.chunk_id);
        setState({ text: chunk ? chunk.text : '', error: false });
      },
      () => alive && setState({ text: null, error: true }),
    );
    return () => {
      alive = false;
    };
  }, [source.document_id, source.chunk_id]);
  if (state.error) return <p className="source__missing">The passage could not be read. The document may have been deleted.</p>;
  if (state.text === null) return <p className="source__missing">Reading the passage…</p>;
  if (state.text === '') return <p className="source__missing">This passage is no longer in the document.</p>;
  return <blockquote className="source__passage">{state.text}</blockquote>;
}

export function SourcesList({ card, focus, passages }: { card: RouteCard; focus?: number | null; passages: boolean }) {
  const refs = useRef(new Map<number, HTMLLIElement>());
  useEffect(() => {
    if (focus == null) return;
    const el = refs.current.get(focus);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.focus({ preventScroll: true });
  }, [focus]);

  if (card.sources.length === 0) {
    return <p className="routecard__muted">No documents were used for this answer. It comes from the model's own knowledge, which Waystone cannot check against anything.</p>;
  }
  const cited = citedCount(card);
  return (
    <div className="sources">
      <p className="routecard__muted">
        {card.retrieval ? `${retrievalLabel(card.retrieval)}. ` : ''}
        {plural(card.sources.length, 'passage')} supplied, {cited === 0 ? 'none cited' : `${formatCount(cited)} cited`} in the answer.
      </p>
      <ol className="sources__list">
        {card.sources.map((source) => (
          <li
            key={`${source.n}-${source.chunk_id}`}
            className={`source${source.cited ? ' source--cited' : ''}${focus === source.n ? ' source--focus' : ''}`}
            tabIndex={-1}
            ref={(el) => {
              if (el) refs.current.set(source.n, el);
              else refs.current.delete(source.n);
            }}
          >
            <div className="source__head">
              <span className="source__n num">{source.n}</span>
              <span className="source__doc">{source.document}</span>
              <span className={`badge ${source.cited ? 'badge--lichen' : 'badge--outline'}`}>{source.cited ? 'Cited' : 'Not cited'}</span>
            </div>
            {passages ? (
              <Passage source={source} />
            ) : (
              <details className="source__more">
                <summary>Show the passage</summary>
                <Passage source={source} />
              </details>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---- stages ----

function StageRow({ stage, index, answered, outcome, models }: { stage: Stage; index: number; answered: boolean; outcome: string; models: ModelView[] | null }) {
  const tier = tierOf(stage.model_id, stage.name, models);
  const failed = stage.checks.some((check) => !check.passed);
  const specific = stage.checks.some((check) => check.name !== 'complete');
  const state = stage.outcome === 'skipped' ? 'skipped' : stage.outcome === 'stopped' ? 'stopped' : failed ? 'failed' : specific ? 'passed' : 'plain';
  const speed = stage.gen_tps > 0 ? formatTps(stage.gen_tps) : null;
  return (
    <li className="stage">
      <div className="stage__glyph">
        <StoneGlyph tier={tier} state={state} scale={1.15} />
      </div>
      <div className="stage__main">
        <div className="stage__head">
          <span className="stage__name">
            <span className="sr-only">Stage {index + 1}: </span>
            {stage.name}
            {stage.attempt > 0 && <span className="stage__attempt"> · correction {stage.attempt}</span>}
          </span>
          <span className="stage__time num">{formatDuration(stage.ms)}</span>
        </div>
        <p className="stage__what">
          {strategyLabel(stage.strategy)}.{answered ? ' This draft is the answer shown.' : ''}
        </p>
        <p className="stage__meta num">
          {stageTokenLine(stage)}
          {speed ? ` · ${speed}` : ''}
          {stage.load_ms > 0 ? ` · loaded in ${formatDuration(stage.load_ms)}` : ''}
        </p>
        {stage.confidence && stage.confidence.tokens > 0 && (
          <p className="stage__meta num">
            Token confidence: {logprobToPercent(stage.confidence.mean_logprob)} on average, {logprobToPercent(stage.confidence.min_logprob)} at the least certain token.
          </p>
        )}
        {stage.checks.length === 0 ? (
          <p className="stage__nocheck">No check ran on this draft.</p>
        ) : (
          <ul className="checks">
            {stage.checks.map((check, i) => (
              <li key={i} className={`check check--${check.passed ? 'pass' : 'fail'}`}>
                {check.passed ? <Check className="icon icon--sm" aria-hidden /> : <X className="icon icon--sm" aria-hidden />}
                <span>
                  <span className="check__name">
                    {checkLabel(check.name)}
                    <span className="sr-only">{check.passed ? ' passed' : ' failed'}</span>
                  </span>
                  {check.detail && <span className="check__detail"> — {check.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="stage__outcome">{outcome}</p>
      </div>
    </li>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="routecard__part">
      <h4 className="routecard__h">{title}</h4>
      {children}
    </section>
  );
}

/** The whole card. `focusSource` scrolls to and marks a numbered source (from a citation). */
export function RouteDetails({ card, focusSource, passages = false }: { card: RouteCard; focusSource?: number | null; passages?: boolean }) {
  const models = useApp((state) => state.models);
  const verdict = verdictOf(card);
  const answered = answeringStageIndex(card);
  const by = answeredByLine(card, models);
  const agent = card.agent ?? null;
  const consideredId = useId();
  return (
    <div className="routecard">
      <header className={`routecard__verdict routecard__verdict--${verdict}`}>
        <TrailSvg stones={stonesOfCard(card, models)} scale={1.7} className="routecard__trail" />
        <div>
          <p className="routecard__verdictlabel">
            <VerdictLabel verdict={verdict} />
          </p>
          <p className="routecard__sentence">{verdictSentence(card)}</p>
        </div>
      </header>

      <dl className="facts routecard__facts">
        {by && (
          <>
            <dt>Answered by</dt>
            <dd>{by}</dd>
          </>
        )}
        {card.classified === false ? (
          <>
            {/* Not classified (the web app): the kind comes from the studio, and no difficulty was judged. */}
            <dt>Treated as</dt>
            <dd>
              {card.kind_label}, from the studio it was asked in · {modeLabel(card.mode)} mode
            </dd>
          </>
        ) : (
          <>
            <dt>Read as</dt>
            <dd>
              {card.kind_label} · {difficultyLabel(card.difficulty).toLowerCase()} · {modeLabel(card.mode)} mode
            </dd>
          </>
        )}
        <dt>Took</dt>
        <dd className="num">
          {formatDuration(card.total_ms)} · {tokenLine(card)}
        </dd>
        <dt>Where</dt>
        <dd>{card.local ? 'On this device. Nothing was sent anywhere.' : 'Not on this device.'}</dd>
      </dl>

      {card.signals.length > 0 && (
        <Part title="Why it was read this way">
          <ul className="signals">
            {card.signals.map((signal, i) => (
              <li key={i} className="badge badge--outline">
                {signal}
              </li>
            ))}
          </ul>
        </Part>
      )}

      <Part title="The plan">
        {card.notes.length > 0 ? (
          <ul className="routecard__notes">
            {card.notes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        ) : (
          <p className="routecard__muted">The router left no notes for this plan.</p>
        )}
        {card.classified !== false && card.expected_p > 0 && (
          <p className="routecard__muted num">
            Before starting, the plan was expected to succeed about {formatPercent(card.expected_p)} of the time in roughly {formatSeconds(card.expected_seconds)}.
          </p>
        )}
        {card.classified !== false && card.considered.length > 0 && (
          <>
            <p className="routecard__label" id={consideredId}>
              Models considered
            </p>
            <ul className="considered" aria-labelledby={consideredId}>
              {card.considered.map((model) => (
                <li key={model.model_id} className={`considered__row${model.chosen ? ' considered__row--chosen' : ''}`}>
                  <span className="considered__name">
                    <StoneGlyph tier={tierOf(model.model_id, model.name, models)} state={model.chosen ? 'plain' : 'planned'} />
                    {model.name}
                  </span>
                  <span className="considered__cell num">
                    <span className="considered__figure">{formatPercent(model.p)}</span> expected success
                    <span className="considered__sub">{model.evidence > 0 ? `from ${plural(model.evidence, 'measured task')}` : 'estimate, not yet measured'}</span>
                  </span>
                  <span className="considered__cell num">
                    <span className="considered__figure">{formatSeconds(model.seconds)}</span> expected
                  </span>
                  <span className="considered__cell considered__decision">
                    {model.chosen ? 'In the plan' : model.fits ? 'Not needed' : 'Does not fit in memory'}
                    {model.note && <span className="considered__sub">{model.note}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Part>

      <Part title="What happened">
        {card.stages.length === 0 ? (
          <p className="routecard__muted">No model ran.</p>
        ) : (
          <ol className="stages">
            {card.stages.map((stage, i) => (
              <StageRow key={i} stage={stage} index={i} answered={answered === i && card.stages.length > 1} outcome={stageOutcomeLine(card, i)} models={models} />
            ))}
          </ol>
        )}
        {card.dropped_turns > 0 && (
          <p className="routecard__muted">
            {card.dropped_turns === 1 ? 'One earlier turn was' : `${formatCount(card.dropped_turns)} earlier turns were`} left out because the conversation no longer fits in the model's context.
          </p>
        )}
      </Part>

      {agent && (
        <Part title="Work in the workspace">
          <p className="routecard__muted num">
            {plural(agent.steps.length, 'tool step')}
            {agent.rounds != null ? ` in ${plural(agent.rounds, 'model call')}` : ''}
            {agent.hit_limit ? '. The task ended at its step limit rather than by finishing.' : '.'}
          </p>
          {agent.changed_files.length > 0 && (
            <>
              <p className="routecard__label">Files changed</p>
              <ul className="filelist">
                {agent.changed_files.map((path) => (
                  <li key={path} className="mono">
                    {path}
                  </li>
                ))}
              </ul>
            </>
          )}
          <AgentSteps steps={storedSteps(agent.steps)} />
        </Part>
      )}

      {(card.sources.length > 0 || card.retrieval) && (
        <Part title="Sources">
          <SourcesList card={card} focus={focusSource} passages={passages} />
        </Part>
      )}
    </div>
  );
}

// ---- the trail of an answer in progress ----

function useElapsed(from: number, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return Math.max(0, now - from);
}

export function LiveTrail({ turn }: { turn: LiveTurn }) {
  const models = useApp((state) => state.models);
  const running = !isFinished(turn);
  const elapsed = useElapsed(turn.startedAt, running);
  const stones = stonesOfTurn(turn, models);
  const status = turnStatusText(turn);
  const agent = isAgentTurn(turn);
  const last = turn.stages[turn.stages.length - 1];
  const checks = last ? last.checks : [];
  return (
    <div className="livetrail">
      <div className="livetrail__line">
        {stones.length > 0 && <TrailSvg stones={stones} className="trail--live" />}
        <span className="livetrail__status">
          {status}
          {running && <span className="livetrail__dots" aria-hidden />}
        </span>
        {running && elapsed >= 1000 && <span className="livetrail__time num">{formatDuration(Math.floor(elapsed / 1000) * 1000)}</span>}
      </div>
      {/* Status changes are few (loading, writing, correcting), so they can be read out as they happen. */}
      <span className="sr-only" role="status">
        {status}
      </span>
      {checks.length > 0 && !agent && (
        <ul className="livetrail__checks">
          {checks.map((check, i) => (
            <li key={i} className={`check check--${check.passed ? 'pass' : 'fail'}`}>
              {check.passed ? <Check className="icon icon--sm" aria-hidden /> : <X className="icon icon--sm" aria-hidden />}
              <span>
                <span className="check__name">
                  {checkLabel(check.name)}
                  <span className="sr-only">{check.passed ? ' passed' : ' failed'}</span>
                </span>
                {check.detail && <span className="check__detail"> — {check.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
