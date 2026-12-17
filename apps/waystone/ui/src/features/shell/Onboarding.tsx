// First run: what Waystone is, what this device is, and the models that suit it.

import { Check } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { errorMessage, IN_BROWSER } from '../../api/client';
import * as ep from '../../api/endpoints';
import type { ModelView } from '../../api/types';
import { ErrorNote, Spinner } from '../../components/ui';
import { useAction } from '../../lib/hooks';
import { navigate } from '../../lib/router';
import { chatModels, dismissSetup, refreshModels, refreshStatus, updateSettings, useApp, useCapability, useInBrowser } from '../../state/app';
import { StoneGlyph, TierScale, Waymark } from '../chat/Trail';
import { DeviceFacts, FitBadge, InstallControl, ModelInside, SourceLink, VerifiedBadge, deviceClassLabel, sizeLine, speedLine, tierName } from '../models/parts';

function SetupModel({ model }: { model: ModelView }) {
  return (
    <li className="setupmodel">
      <div className="setupmodel__glyph">
        <StoneGlyph tier={model.tier} scale={1.5} state={model.installed ? 'passed' : 'plain'} />
      </div>
      <div className="setupmodel__main">
        <div className="row row--wrap">
          <h3 className="setupmodel__name">{model.name}</h3>
          {model.installed ? <VerifiedBadge model={model} /> : <FitBadge assessment={model.assessment} />}
        </div>
        <p className="setupmodel__inside">
          <ModelInside model={model} />
        </p>
        <p className="setupmodel__facts">{sizeLine(model)}</p>
        <p className="setupmodel__facts">
          {model.assessment.reason} {speedLine(model.assessment)}.
        </p>
        {!model.installed && (
          <p className="setupmodel__facts">
            <SourceLink model={model} />
          </p>
        )}
        <InstallControl model={model} primary />
      </div>
    </li>
  );
}

function ImportByPath() {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState('');
  const id = useId();
  const action = useAction(async () => {
    await ep.importModel(path.trim());
    await Promise.all([refreshModels(), refreshStatus().catch(() => undefined)]);
    setPath('');
    setOpen(false);
  });
  if (!open) {
    return (
      <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
        Use a model file that is already on this device
      </button>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (path.trim()) void action.run();
      }}
    >
      <div className="field">
        <label className="field__label" htmlFor={id}>
          Full path to a GGUF file
        </label>
        <input id={id} className="input input--mono" value={path} onChange={(event) => setPath(event.target.value)} placeholder="/home/you/models/model.gguf" autoComplete="off" spellCheck={false} autoCapitalize="off" />
        <p className="field__hint">The file stays where it is. If it matches a catalog entry by checksum it is marked verified; otherwise it is labelled as added by you.</p>
      </div>
      {action.error && <ErrorNote>{action.error}</ErrorNote>}
      <div className="row">
        <button type="submit" className="btn" disabled={action.busy || path.trim() === ''}>
          {action.busy ? 'Adding…' : 'Add model file'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Onboarding() {
  const status = useApp((state) => state.status);
  const inBrowser = useInBrowser();
  // Fixed at build time, so the desktop build carries none of the web app's wording.
  const web = IN_BROWSER && inBrowser;
  const canImport = useCapability('import_model');
  const models = useApp((state) => state.models);
  const modelsError = useApp((state) => state.modelsError);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Set up Waystone';
  }, []);

  if (!status) return null;
  const chat = chatModels(models);
  const installed = chat.filter((model) => model.installed);
  const recommended = chat.filter((model) => model.recommended && !model.installed);
  const ready = installed.length > 0;

  const finish = async (withoutModel: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (!status.settings.onboarded) await updateSettings({ onboarded: true });
      if (withoutModel) dismissSetup();
      navigate('/chat', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="setup" id="main">
      <div className="setup__inner">
        <header className="setup__head">
          <div className="gate__brand">
            <Waymark size={40} />
            <span className="brandname brandname--lg">Waystone</span>
          </div>
          <h1 className="setup__title">Answers made on this device, and checked where they can be.</h1>
          {web ? (
            <p className="setup__lede">
              Waystone runs open language models entirely on this device, inside this browser, with no account, no cloud and no telemetry. One model answers each message: the one your answer mode and this device's memory allow.
            </p>
          ) : (
            <p className="setup__lede">
              Waystone runs open language models entirely on this device, with no account, no cloud and no telemetry. For each request it starts with the smallest model likely to get it right, checks the draft where a check exists, and moves to a
              larger model only when a check fails.
            </p>
          )}
        </header>

        <section className="setup__section" aria-labelledby="setup-device">
          <h2 id="setup-device" className="setup__h">
            This device
          </h2>
          <p className="setup__note">
            Waystone treats this as {deviceClassLabel(status.hardware)}. Models up to <strong>{tierName(status.recommended_tier)}</strong> suit it.
          </p>
          <div className="setup__scale">
            <TierScale highlight={status.recommended_tier} />
            <span className="muted">Pebble, Cobble, Boulder, Summit: smallest to largest.</span>
          </div>
          <div className="card card__body">
            <DeviceFacts hardware={status.hardware} />
          </div>
          {!status.engine.found && (
            <ErrorNote>
              The inference engine was not found at <span className="mono break">{status.engine.path || 'its expected place'}</span>. Models can be installed, but none can run until it is there.
            </ErrorNote>
          )}
        </section>

        <section className="setup__section" aria-labelledby="setup-models">
          <h2 id="setup-models" className="setup__h">
            Models for this device
          </h2>
          {web ? (
            <p className="setup__note">
              The names are roles. Each card says which open model is inside. Installing downloads the file from huggingface.co into this browser's storage. Apart from loading the app itself from its own site, that is the only time Waystone uses
              the network, and every download is listed under Privacy.
            </p>
          ) : (
            <p className="setup__note">
              The names are roles. Each card says which open model is inside. Installing downloads the file from huggingface.co; that is the only time Waystone uses the network, and every request is listed under Privacy.
            </p>
          )}
          {models === null && !modelsError && <Spinner label="Reading the model catalog" />}
          {modelsError && <ErrorNote onRetry={() => void refreshModels()}>{modelsError}</ErrorNote>}
          {installed.length > 0 && (
            <>
              <h3 className="setup__sub">
                <Check className="icon icon--sm" aria-hidden /> Already installed
              </h3>
              <ul className="setup__models">
                {installed.map((model) => (
                  <SetupModel key={model.id} model={model} />
                ))}
              </ul>
            </>
          )}
          {recommended.length > 0 && (
            <>
              <h3 className="setup__sub">{installed.length > 0 ? 'Recommended additions' : 'Recommended'}</h3>
              <ul className="setup__models">
                {recommended.map((model) => (
                  <SetupModel key={model.id} model={model} />
                ))}
              </ul>
            </>
          )}
          {models !== null && installed.length === 0 && recommended.length === 0 && (
            <p className="setup__note">
              {canImport ? 'The catalog has no recommendation for this device. You can add a model file of your own below, or choose from the full list under Models later.' : 'The catalog has no recommendation for this device. You can choose from the full list under Models.'}
            </p>
          )}
          {canImport && <ImportByPath />}
        </section>

        <footer className="setup__foot">
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="row row--wrap">
            <button type="button" className="btn btn--primary" onClick={() => void finish(false)} disabled={!ready || busy}>
              {busy ? 'Opening…' : 'Start using Waystone'}
            </button>
            {!ready && (
              <button type="button" className="btn btn--ghost" onClick={() => void finish(true)} disabled={busy}>
                Look around without a model
              </button>
            )}
          </div>
          <p className="setup__note" aria-live="polite">
            {ready ? 'More models can be added or removed at any time under Models.' : 'Install at least one model to start. Downloads keep going if you look around in the meantime.'}
          </p>
        </footer>
      </div>
    </main>
  );
}
