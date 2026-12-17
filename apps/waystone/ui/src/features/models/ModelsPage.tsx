// Models: what this device is, what the family of sizes means, and every model with what is
// really inside it, how it fits here, and what has been measured on this device.

import { CircleStop, Gauge, Power, PowerOff, Target, Trash2 } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { errorMessage, IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { CalibrationRow, LoadedInfo, ModelView, Status, Tier } from '../../api/types';
import { ConfirmDialog, DesktopOnly, Empty, ErrorNote, Progress, Spinner, UnavailableNote } from '../../components/ui';
import { capitalize, formatBytes, formatDate, formatDuration, formatMb, formatParamCount, heldMb, formatTps, plural } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { noteCalibration, refreshModels, refreshStatus, toast, useApp, useCapability, useInBrowser, type CalibrationProgress } from '../../state/app';
import { strategyLabel } from '../../state/route';
import { StoneGlyph } from '../chat/Trail';
import { Page, Section } from '../shell/Chrome';
import { ApisSection, HuggingFaceForm } from './AddCustom';
import { DeviceFacts, FitBadge, InstallControl, ModelInside, SourceLink, TIERS, VerifiedBadge, deviceClassLabel, isActiveDownload, speedLine, tierName, useDownload } from './parts';

// ---- what was measured: calibration rows, sorted into their three families ----

interface Measured {
  /** Graded calibration answers, by kind and approach. */
  graded: CalibrationRow[];
  /** Answers in everyday use that passed their checks. */
  usage: CalibrationRow[];
  /** How well the checks themselves did: wrong answers caught, right answers rejected. */
  caught: { n: number; passed: number } | null;
  rejected: { n: number; passed: number } | null;
  measuredAt: number;
}

export function measuredFor(rows: CalibrationRow[], modelId: string): Measured {
  const mine = rows.filter((row) => row.model_id === modelId);
  const sum = (strategy: string) => {
    const matching = mine.filter((row) => row.strategy === strategy);
    if (matching.length === 0) return null;
    return matching.reduce((total, row) => ({ n: total.n + row.n, passed: total.passed + row.passed }), { n: 0, passed: 0 });
  };
  return {
    graded: mine.filter((row) => !row.strategy.startsWith('usage:') && !row.strategy.startsWith('check:')),
    usage: mine.filter((row) => row.strategy.startsWith('usage:')),
    caught: sum('check:wrong'),
    rejected: sum('check:right'),
    measuredAt: mine.reduce((latest, row) => Math.max(latest, row.measured_at), 0),
  };
}

function kindName(kind: string, labels: Map<string, string>): string {
  return capitalize(labels.get(kind) ?? kind.replace(/_/g, ' '));
}

function ScoreTable({ rows, labels, caption, passedWord }: { rows: CalibrationRow[]; labels: Map<string, string>; caption: string; passedWord: string }) {
  return (
    <div className="tablewrap">
      <table className="table table--compact">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Kind of task</th>
            <th scope="col">Approach</th>
            <th scope="col" className="num">
              {passedWord}
            </th>
            <th scope="col" className="num">
              Mean time
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.kind}:${row.strategy}`}>
              <th scope="row">{kindName(row.kind, labels)}</th>
              <td>{strategyLabel(row.strategy.replace(/^usage:/, ''))}</td>
              <td className="num">
                {row.passed} of {row.n}
              </td>
              <td className="num">{row.mean_ms > 0 ? formatDuration(row.mean_ms) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CalibrationBlock({ model, measured, labels, progress, other, unavailable }: { model: ModelView; measured: Measured; labels: Map<string, string>; progress: CalibrationProgress | null; other: ModelView | null; unavailable: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = progress?.state === 'running';
  const has = measured.graded.length > 0 || measured.usage.length > 0 || measured.caught !== null || measured.rejected !== null;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const started = await ep.calibrateModel(model.id);
      noteCalibration({ model_id: model.id, done: 0, total: started.total, state: 'running', message: null });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      await ep.stopCalibration(model.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (unavailable) return null;
  return (
    <details className="calib" open={running || undefined}>
      <summary className="calib__summary">
        <Target className="icon icon--sm" aria-hidden />
        <span>
          Calibration
          <span className="calib__state">
            {running ? ` · running, ${progress.done} of ${progress.total} tasks` : has ? (measured.measuredAt > 0 ? ` · measured ${formatDate(measured.measuredAt)}` : ' · measured on this device') : ' · not measured yet'}
          </span>
        </span>
      </summary>
      <div className="calib__body">
        <p className="calib__lede">
          Calibration runs 50 built-in tasks with known answers on this model. The router then knows what {model.name} gets right on this device, instead of estimating it. It takes roughly 5 to 40 minutes on a processor and runs in the background;
          answers are slower while it runs.
        </p>
        {running && progress && (
          <div className="calib__run" role="group" aria-label={`Calibration of ${model.name}`}>
            <Progress value={progress.total > 0 ? progress.done / progress.total : null} label={`Calibration of ${model.name}`} />
            <div className="row row--between">
              <span className="num" role="status">
                {progress.done} of {progress.total} tasks done{progress.message ? ` · ${progress.message}` : ''}
              </span>
              <button type="button" className="btn btn--sm" onClick={() => void stop()} disabled={busy}>
                <CircleStop className="icon icon--sm" aria-hidden />
                Stop
              </button>
            </div>
          </div>
        )}
        {!running && progress?.state === 'stopped' && (
          <p className="calib__note" role="status">
            Stopped after {progress.done} of {progress.total} tasks. What was measured so far is kept.
          </p>
        )}
        {!running && progress?.state === 'failed' && <ErrorNote>{progress.message || 'The calibration did not finish.'}</ErrorNote>}
        {error && <ErrorNote>{error}</ErrorNote>}
        {!running && (
          <div className="row row--wrap">
            <button type="button" className="btn btn--sm" onClick={() => void start()} disabled={busy || other !== null}>
              <Target className="icon icon--sm" aria-hidden />
              {has ? 'Calibrate again' : 'Calibrate'}
            </button>
            {other && <span className="muted">{other.name} is being calibrated. One model at a time.</span>}
          </div>
        )}
        {measured.graded.length > 0 && (
          <>
            <h4 className="calib__h">Graded answers, by kind of task</h4>
            <ScoreTable rows={measured.graded} labels={labels} caption={`Graded calibration answers of ${model.name}`} passedWord="Right" />
          </>
        )}
        {(measured.caught || measured.rejected) && (
          <p className="calib__checks">
            <strong>The checks:</strong>{' '}
            {measured.caught ? `they caught ${measured.caught.passed} of ${plural(measured.caught.n, 'wrong answer')}` : ''}
            {measured.caught && measured.rejected ? ', and ' : ''}
            {measured.rejected ? `wrongly rejected ${measured.rejected.passed} of ${plural(measured.rejected.n, 'right answer')}` : ''}.
          </p>
        )}
        {measured.usage.length > 0 && (
          <>
            <h4 className="calib__h">In everyday use: answers that passed their checks</h4>
            <ScoreTable rows={measured.usage} labels={labels} caption={`Answers of ${model.name} in everyday use`} passedWord="Passed" />
          </>
        )}
      </div>
    </details>
  );
}

// ---- one model ----

function SpeedFacts({ model }: { model: ModelView }) {
  const speed = model.speed;
  return (
    <div className="modelcard__speed">
      <Gauge className="icon icon--sm" aria-hidden />
      <span>
        <strong>{speedLine(model.assessment)}</strong>
        {speed && (
          <span className="muted">
            {' '}
            · reads the prompt at {formatTps(speed.prompt_tps)} · loads in {formatDuration(speed.load_ms)}
            {heldMb(speed) !== null ? ` · holds ${formatMb(heldMb(speed)!)}` : ''}
            {speed.samples ? ` · from ${plural(speed.samples, 'recent answer')}` : ''}
            {speed.measured_at > 0 ? ` · ${formatDate(speed.measured_at)}` : ''}
          </span>
        )}
      </span>
    </div>
  );
}

interface ModelCardProps {
  model: ModelView;
  status: Status;
  measured: Measured;
  labels: Map<string, string>;
  calibration: CalibrationProgress | null;
  calibrating: ModelView | null;
  calibrationUnavailable: boolean;
  /** The heading level that fits where the card sits. */
  heading: 'h3' | 'h4';
}

function ModelCard({ model, status, measured, labels, calibration, calibrating, calibrationUnavailable, heading: Heading }: ModelCardProps) {
  const loadingNow = useApp((state) => state.loadingModels.includes(model.id));
  const canMeasure = useCapability('measure');
  // Files the app downloaded itself are deleted with the model; a file added from a path stays.
  const ownsFile = !useCapability('import_model') || Boolean(model.path && status.models_dir && model.path.startsWith(status.models_dir));
  const download = useDownload(model);
  const [removing, setRemoving] = useState(false);
  const headingId = useId();
  const load = useAction(async () => {
    await ep.loadModel(model.id);
    await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
  });
  const unload = useAction(async () => {
    await ep.unloadModel(model.id);
    await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
  });
  const measure = useAction(async () => {
    await ep.measureModel(model.id);
    await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
    toast(`Measured ${model.name} on this device.`, 'success');
  });
  const loaded = model.loaded;
  const busy = load.busy || unload.busy || measure.busy || loadingNow;
  const error = load.error ?? unload.error ?? measure.error;
  const context = model.context_max > 0 ? `up to ${new Intl.NumberFormat().format(model.context_max)} tokens` : null;

  return (
    <li className={`modelcard${model.installed ? ' modelcard--installed' : ''}`}>
      <article aria-labelledby={headingId}>
        <header className="modelcard__head">
          <span className="modelcard__glyph">
            <StoneGlyph tier={model.tier} scale={1.5} />
          </span>
          <div className="modelcard__titles">
            <Heading className="modelcard__name" id={headingId}>
              {model.name}
            </Heading>
            <p className="modelcard__inside">
              <ModelInside model={model} />
            </p>
          </div>
          <div className="modelcard__badges">
            {model.recommended && !model.installed && <span className="badge badge--clay">Suggested for this device</span>}
            {model.experimental && <span className="badge badge--outline">Experimental</span>}
            {loaded && <span className="badge badge--lichen">{loaded.busy ? 'Working now' : 'Loaded'}</span>}
            <VerifiedBadge model={model} />
            {!model.installed && <FitBadge assessment={model.assessment} />}
            {model.installed && model.assessment.fit !== 'good' && <FitBadge assessment={model.assessment} />}
          </div>
        </header>

        {model.summary && <p className="modelcard__summary">{model.summary}</p>}

        <dl className="facts">
          <dt>Parameters</dt>
          <dd>
            {formatParamCount(model.params_b)}
            {model.active_params_b && model.active_params_b !== model.params_b ? ` (${formatParamCount(model.active_params_b)} active per token)` : ''}
          </dd>
          <dt>Quantisation</dt>
          <dd>{model.quant || 'Not stated'}</dd>
          <dt>{model.installed ? 'File size' : 'Download size'}</dt>
          <dd>{formatBytes(model.file.bytes)}</dd>
          <dt>Memory when loaded</dt>
          <dd>
            about {formatMb(model.assessment.need_mb)} on the {model.assessment.device === 'gpu' ? 'graphics processor' : 'processor'}
          </dd>
          {context && (
            <>
              <dt>Context</dt>
              <dd>{context}</dd>
            </>
          )}
          {model.packager && (
            <>
              <dt>Packaged by</dt>
              <dd>{model.packager}</dd>
            </>
          )}
        </dl>

        <p className="modelcard__fit">{model.assessment.reason}</p>
        {model.role === 'chat' && <SpeedFacts model={model} />}
        {model.installed && model.path && (
          <p className="modelcard__path">
            <span className="sr-only">File: </span>
            <span className="mono break">{model.path}</span>
          </p>
        )}

        {!model.installed && <InstallControl model={model} primary={model.recommended} />}
        {!model.installed && !model.in_catalog && !isActiveDownload(download) && (
          <div className="modelcard__actions">
            <span className="grow" />
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setRemoving(true)}>
              <Trash2 className="icon icon--sm" aria-hidden />
              Remove from the list
            </button>
          </div>
        )}

        {model.installed && (
          <div className="modelcard__actions">
            {loaded ? (
              <button type="button" className="btn btn--sm" onClick={() => void unload.run()} disabled={busy || loaded.busy} title={loaded.busy ? 'This model is answering right now' : undefined}>
                <PowerOff className="icon icon--sm" aria-hidden />
                {unload.busy ? 'Unloading…' : 'Unload'}
              </button>
            ) : (
              <button type="button" className="btn btn--sm" onClick={() => void load.run()} disabled={busy}>
                <Power className="icon icon--sm" aria-hidden />
                {load.busy || loadingNow ? 'Loading…' : 'Load now'}
              </button>
            )}
            {model.role === 'chat' && canMeasure && (
              <button type="button" className="btn btn--sm" onClick={() => void measure.run()} disabled={busy}>
                <Gauge className="icon icon--sm" aria-hidden />
                {measure.busy ? 'Measuring…' : model.assessment.tps_is_measured ? 'Measure again' : 'Measure speed'}
              </button>
            )}
            <span className="grow" />
            <button type="button" className="btn btn--sm btn--danger" onClick={() => setRemoving(true)} disabled={busy || isActiveDownload(download)}>
              <Trash2 className="icon icon--sm" aria-hidden />
              Remove
            </button>
          </div>
        )}
        {measure.busy && (
          <p className="modelcard__working" role="status">
            <Spinner /> Loading {model.name} and timing a short passage. This takes a little while on a processor.
          </p>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}

        {model.installed && model.role === 'chat' && <CalibrationBlock model={model} measured={measured} labels={labels} progress={calibration} other={calibrating && calibrating.id !== model.id ? calibrating : null} unavailable={calibrationUnavailable} />}

        <footer className="modelcard__foot">
          <SourceLink model={model} />
          {model.file.sha256 && (
            <span className="modelcard__sha" title={`SHA-256 ${model.file.sha256}`}>
              SHA-256 <span className="mono">{model.file.sha256.slice(0, 12)}…</span>
            </span>
          )}
        </footer>
      </article>

      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Remove ${model.name}?`}
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          await ep.removeModel(model.id);
          await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
        }}
      >
        {ownsFile ? `The file (${formatBytes(model.file.bytes)}) is deleted from this device. You can download it again later.` : 'Waystone forgets this file. The file itself stays where it is on this device.'}
        {loaded ? ' The model is loaded now; it is unloaded first.' : ''}
      </ConfirmDialog>
    </li>
  );
}

// ---- loaded now ----

function LoadedList({ loaded, models, idleMinutes }: { loaded: LoadedInfo[]; models: ModelView[]; idleMinutes: number }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const unload = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await ep.unloadModel(id);
      await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  if (loaded.length === 0) {
    return (
      <p className="section__lede">
        No model is in memory. Waystone loads one when you ask something{idleMinutes > 0 ? ` and frees it after ${plural(idleMinutes, 'minute')} without use` : ''}.
      </p>
    );
  }
  return (
    <>
      <div className="tablewrap">
        <table className="table">
          <caption className="sr-only">Models in memory</caption>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col" className="num">
                Memory in use
              </th>
              <th scope="col" className="num">
                Context
              </th>
              <th scope="col">State</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {loaded.map((info) => {
              const model = models.find((item) => item.id === info.model_id);
              return (
                <tr key={info.model_id}>
                  <th scope="row">
                    {model?.name ?? info.model_id}
                    {info.embedding ? <span className="table__sub">For searching documents by meaning</span> : model ? <span className="table__sub">{model.base}</span> : null}
                  </th>
                  <td className="num">{heldMb(info) !== null ? formatMb(heldMb(info)!) : `about ${formatMb(info.estimate_mb)}`}</td>
                  <td className="num">{new Intl.NumberFormat().format(info.ctx)} tokens</td>
                  <td>{info.busy ? 'Working now' : info.idle_s >= 60 ? `Idle for ${formatDuration(info.idle_s * 1000)}` : 'Ready'}</td>
                  <td className="table__actions">
                    <button type="button" className="btn btn--sm" onClick={() => void unload(info.model_id)} disabled={busy === info.model_id || info.busy}>
                      Unload
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  );
}

// ---- add a file ----

function ImportForm() {
  const [path, setPath] = useState('');
  const id = useId();
  const action = useAction(async () => {
    const added = await ep.importModel(path.trim());
    await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
    setPath('');
    toast(`${added.name} was added.`, 'success');
  });
  return (
    <form
      className="importform"
      onSubmit={(event) => {
        event.preventDefault();
        if (path.trim()) void action.run();
      }}
    >
      <div className="field grow">
        <label className="field__label" htmlFor={id}>
          Full path to a GGUF file on this device
        </label>
        <input id={id} className="input input--mono" value={path} onChange={(event) => setPath(event.target.value)} placeholder="/home/you/models/model.gguf" autoComplete="off" spellCheck={false} autoCapitalize="off" />
        <p className="field__hint">
          The file stays where it is and nothing is downloaded. If its checksum matches a catalog entry it is marked as a verified file; otherwise it is labelled “added by you” and Waystone cannot vouch for what it contains.
        </p>
      </div>
      <button type="submit" className="btn importform__go" disabled={action.busy || path.trim() === ''}>
        {action.busy ? 'Adding…' : 'Add model file'}
      </button>
      {action.error && (
        <div className="importform__error">
          <ErrorNote>{action.error}</ErrorNote>
        </div>
      )}
    </form>
  );
}

// ---- the page ----

const TIER_ORDER: Tier[] = ['pebble', 'cobble', 'boulder', 'summit', 'tool'];

export default function ModelsPage() {
  const status = useApp((state) => state.status);
  const inBrowser = useInBrowser();
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  const canCalibrate = useCapability('calibration');
  const canImport = useCapability('import_model');
  const canAddFromHub = useCapability('custom_models');
  const canAddApis = useCapability('custom_apis');
  const models = useApp((state) => state.models);
  const modelsError = useApp((state) => state.modelsError);
  const calibration = useApp((state) => state.calibration);
  const calibrationRev = useApp((state) => state.calibrationRev);
  const rows = useLoad(() => ep.getCalibration(), [calibrationRev]);

  const labels = useMemo(() => {
    const map = new Map<string, string>();
    for (const model of models ?? []) for (const score of model.scores) if (score.label) map.set(score.kind, score.label);
    return map;
  }, [models]);

  if (!status) return null;
  const all = models ?? [];
  const installed = all.filter((model) => model.installed);
  const available = all.filter((model) => !model.installed);
  const runningId = Object.values(calibration).find((progress) => progress.state === 'running')?.model_id ?? null;
  const calibrating = runningId ? (all.find((model) => model.id === runningId) ?? null) : null;
  const card = (model: ModelView, heading: 'h3' | 'h4') => (
    <ModelCard
      key={model.id}
      heading={heading}
      model={model}
      status={status}
      measured={measuredFor(rows.data ?? [], model.id)}
      labels={labels}
      calibration={calibration[model.id] ?? null}
      calibrating={calibrating}
      calibrationUnavailable={rows.unavailable || !canCalibrate}
    />
  );

  return (
    <Page
      title="Models"
      wide
      intro={
        <p>
          Waystone's model names are roles. Each one is an open-weight model that runs on this device, and every card says which model that is, who published it and under what licence. Downloads come from huggingface.co and only when you start
          them.
        </p>
      }
    >
      <Section title="This device">
        <p className="section__lede">
          Waystone sees {deviceClassLabel(status.hardware)}. Models up to the {tierName(status.recommended_tier)} size are a good fit here.
        </p>
        <DeviceFacts hardware={status.hardware} />
        {!status.engine.found && (
          <div className="notice notice--caution" role="status">
            <div>
              The program that runs the models ({status.engine.runtime}) was not found{status.engine.path ? ` at ${status.engine.path}` : ''}. Models can be downloaded, but nothing can be answered until it is installed.
            </div>
          </div>
        )}
      </Section>

      <Section title="In memory now">
        <LoadedList loaded={status.loaded} models={all} idleMinutes={status.settings.idle_unload_minutes} />
      </Section>

      <Section title="The family of sizes">
        {web ? (
          <p className="section__lede">
            In the web app one model answers each message: Speed mode uses the smallest installed model, Balanced the largest that fits comfortably in memory, and Max the largest that fits at all. Checking a draft and moving up a size when the
            check fails, measuring speed and calibration need the desktop app.
          </p>
        ) : (
          <p className="section__lede">For each request the router starts with the smallest model that is likely to succeed, checks the draft, and moves up a size only when a check fails.</p>
        )}
        <ul className="tiers">
          {TIERS.map((entry) => (
            <li key={entry.tier} className={`tier${entry.tier === status.recommended_tier ? ' tier--here' : ''}`}>
              <span className="tier__glyph">
                <StoneGlyph tier={entry.tier} scale={1.6} />
              </span>
              <span className="tier__name">{entry.name}</span>
              <span className="tier__device">{entry.device}</span>
              <span className="tier__text">{entry.text}</span>
              {entry.tier === status.recommended_tier && <span className="badge badge--outline tier__badge">Largest good fit here</span>}
            </li>
          ))}
        </ul>
      </Section>

      {modelsError && !models && <ErrorNote onRetry={() => void refreshModels()}>{modelsError}</ErrorNote>}
      {!models && !modelsError && <Spinner label="Reading the model list" />}
      {rows.unavailable && canCalibrate && models && <UnavailableNote what="Calibration" />}

      {models && (
        <>
          <Section title="On this device" aside={<span className="section__count num">{plural(installed.length, 'model')}</span>}>
            {installed.length === 0 ? (
              <Empty title="No model is installed yet" left>
                Choose one below. The models suggested for this device are marked. Nothing is downloaded until you press Install.
              </Empty>
            ) : (
              <ul className="modelgrid">{installed.map((model) => card(model, 'h3'))}</ul>
            )}
          </Section>

          <Section title="Available to install">
            {available.length === 0 ? (
              <p className="section__lede">Every model in the catalog is installed.</p>
            ) : (
              TIER_ORDER.map((tier) => {
                const group = available.filter((model) => model.tier === tier);
                if (group.length === 0) return null;
                return (
                  <div key={tier} className="tiergroup">
                    <h3 className="tiergroup__title">{tier === 'tool' ? 'Tools' : tierName(tier)}</h3>
                    {tier === 'tool' && <p className="section__lede">Small models that do one job. The embeddings model lets the library find passages by meaning as well as by keyword.</p>}
                    <ul className="modelgrid">{group.map((model) => card(model, 'h4'))}</ul>
                  </div>
                );
              })
            )}
          </Section>

          <Section title={canAddFromHub && !canImport ? 'Add a model from Hugging Face' : 'Add a model file of your own'}>
            {canImport ? (
              <ImportForm />
            ) : canAddFromHub ? (
              <HuggingFaceForm />
            ) : (
              <DesktopOnly title="Adding a model file of your own needs the desktop app.">The web app installs the catalog's models, each checked against its published SHA-256 while it downloads.</DesktopOnly>
            )}
          </Section>

          {canAddApis && (
            <Section title="Services you add">
              <ApisSection />
            </Section>
          )}
        </>
      )}
    </Page>
  );
}
