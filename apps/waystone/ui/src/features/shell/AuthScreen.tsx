// What is shown when the page has no session key, the key is wrong, or the server is not
// answering. It explains what happened and what to do, and offers the two ways back in.

import { useId, useState } from 'react';
import { bootstrapToken, readTokenFromHash } from '../../api/client';
import { ErrorNote, Spinner } from '../../components/ui';
import { useAction } from '../../lib/hooks';
import { connect, useApp, type AuthState } from '../../state/app';
import { Waymark } from '../chat/Trail';

export function Splash() {
  return (
    <main className="gate" aria-busy="true">
      <div className="gate__card gate__card--quiet">
        <Waymark size={40} />
        <Spinner label="Opening Waystone" />
      </div>
    </main>
  );
}

const COPY: Record<'missing' | 'unauthorized' | 'unreachable', { title: string; body: string }> = {
  missing: {
    title: 'Open Waystone from the link it printed',
    body: 'This page was opened without a session key, so Waystone will not answer it. That is deliberate: only the page Waystone opens itself can use it.',
  },
  unauthorized: {
    title: 'This key is from an earlier session',
    body: 'The session key in this tab is not the one Waystone is using now. That usually means Waystone was restarted, which creates a new key.',
  },
  unreachable: {
    title: 'Waystone is not answering',
    body: 'The page loaded, but the Waystone program behind it did not reply. Check that it is still running on this device.',
  },
};

/** Accept a pasted link (…/#token=…) or the bare key. */
export function tokenFromInput(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const hash = text.indexOf('#');
  if (hash !== -1) return readTokenFromHash(text.slice(hash));
  if (text.startsWith('token=')) return readTokenFromHash(`#${text}`);
  return /^[\w.~-]+$/.test(text) ? text : null;
}

export function AuthScreen({ state }: { state: AuthState }) {
  const kind = state === 'unauthorized' ? 'unauthorized' : state === 'unreachable' ? 'unreachable' : 'missing';
  const copy = COPY[kind];
  const detail = useApp((app) => app.authMessage);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputId = useId();
  const hintId = useId();
  const retry = useAction(() => connect());

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const token = tokenFromInput(value);
    if (!token) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    bootstrapToken({ hash: `#token=${encodeURIComponent(token)}`, pathname: window.location.pathname, search: window.location.search });
    void retry.run();
  };

  return (
    <main className="gate">
      <div className="gate__card">
        <div className="gate__brand">
          <Waymark size={36} />
          <span className="brandname">Waystone</span>
        </div>
        <h1 className="gate__title">{copy.title}</h1>
        <p>{copy.body}</p>

        {kind === 'unreachable' ? (
          <div className="stack">
            {detail && <ErrorNote>{detail}</ErrorNote>}
            <div>
              <button type="button" className="btn btn--primary" onClick={() => void retry.run()} disabled={retry.busy}>
                {retry.busy ? 'Trying…' : 'Try again'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <ol className="gate__steps">
              <li>
                Find the line Waystone printed when it started. It looks like this:
                <code className="gate__link">http://127.0.0.1:PORT/#token=…</code>
              </li>
              <li>Open that link in this browser, or paste it below.</li>
            </ol>
            <form className="stack" onSubmit={submit} noValidate>
              <div className="field">
                <label className="field__label" htmlFor={inputId}>
                  Link or session key
                </label>
                <input
                  id={inputId}
                  className="input input--mono"
                  value={value}
                  onChange={(event) => {
                    setValue(event.target.value);
                    setInvalid(false);
                  }}
                  aria-invalid={invalid || undefined}
                  aria-describedby={hintId}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />
                <p id={hintId} className={invalid ? 'field__error' : 'field__hint'}>
                  {invalid ? 'That does not look like a Waystone link. Paste the whole line, including the part after #.' : 'The key stays in this tab and is removed from the address bar. It is never sent anywhere but to Waystone on this device.'}
                </p>
              </div>
              <div>
                <button type="submit" className="btn btn--primary" disabled={retry.busy || value.trim() === ''}>
                  {retry.busy ? 'Opening…' : 'Open Waystone'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
