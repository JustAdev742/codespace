// The web app's notices, over whatever screen is showing: a new version is ready, how to install
// the app from Safari, and what happened when the system closed the page while a model loaded.
// Only in the web build (App.tsx loads this module lazily).

import { Ellipsis, MemoryStick, RefreshCw, Share, SquarePlus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { linkProps } from '../lib/router';
import { activeDownloads, useApp } from '../state/app';
import { CRASH_NOTICE_KEY, INSTALL_HINT_KEY } from './keys';
import { isStandalone, showInstallHint } from './platform';
import { applyUpdate, usePwa } from './pwa';

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage is optional: the notice just comes back next time.
  }
}

// ---- a new version ----

function UpdateBanner() {
  const ready = usePwa((state) => state.updateReady);
  const applying = usePwa((state) => state.applying);
  const applyError = usePwa((state) => state.applyError);
  const downloading = useApp((state) => activeDownloads(state).length > 0);
  const answering = useApp((state) => (state.status?.busy.length ?? 0) > 0);
  const [later, setLater] = useState(false);
  if (!ready || later) return null;
  // Reloading would stop these; the update waits for them.
  const wait = answering ? 'Reload once the answer is finished.' : downloading ? 'Reload once the download is finished, or cancel it first.' : null;
  return (
    <section className="webbanner webbanner--update" role="status" aria-labelledby="update-title">
      <RefreshCw className="icon webbanner__icon" aria-hidden />
      <div className="webbanner__body">
        <h2 className="webbanner__title" id="update-title">
          Update ready
        </h2>
        <p className="webbanner__text">A new version of Waystone is installed. Your conversations and models stay as they are.{wait ? ` ${wait}` : ''}</p>
        {applyError && <p className="webbanner__text">{applyError}</p>}
        <div className="webbanner__actions">
          <button type="button" className="btn btn--sm btn--primary" onClick={applyUpdate} disabled={applying || wait !== null}>
            {applying ? 'Reloading…' : 'Reload now'}
          </button>
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setLater(true)} disabled={applying}>
            Later
          </button>
        </div>
      </div>
    </section>
  );
}

// ---- install from Safari ----

function InstallHint() {
  const device = useMemo(() => {
    const dismissed = Number(readLocal(INSTALL_HINT_KEY));
    return showInstallHint({
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      standalone: isStandalone(),
      dismissedAt: Number.isFinite(dismissed) && dismissed > 0 ? dismissed : null,
      now: Date.now(),
    });
  }, []);
  const [open, setOpen] = useState(device !== null);
  if (!device || !open) return null;
  const dismiss = () => {
    writeLocal(INSTALL_HINT_KEY, String(Date.now()));
    setOpen(false);
  };
  const where = device === 'iphone' ? 'iPhone' : 'iPad';
  return (
    <section className="webbanner webbanner--install" aria-labelledby="install-title">
      <SquarePlus className="icon webbanner__icon" aria-hidden />
      <div className="webbanner__body">
        <h2 className="webbanner__title" id="install-title">
          Install Waystone on this {where}
        </h2>
        <ol className="webbanner__steps">
          <li>
            Tap the Share button <Share className="icon icon--sm webbanner__glyph" aria-hidden /> in Safari's toolbar. If it is not there, tap More <Ellipsis className="icon icon--sm webbanner__glyph" aria-hidden /> first.
          </li>
          <li>Choose Add to Home Screen, then Add.</li>
        </ol>
        <p className="webbanner__text">It opens like an app, works offline and updates itself. Install it before you download a model: the Home Screen app keeps its own storage, apart from Safari's.</p>
      </div>
      <button type="button" className="btn btn--ghost btn--icon btn--sm webbanner__close" onClick={dismiss} aria-label="Not now">
        <X className="icon icon--sm" aria-hidden />
      </button>
    </section>
  );
}

// ---- the page died while a model loaded ----

interface CrashNotice {
  model_id: string;
  name: string;
  at: number;
}

function readCrash(): CrashNotice | null {
  const raw = readLocal(CRASH_NOTICE_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<CrashNotice>;
    return typeof value.model_id === 'string' ? { model_id: value.model_id, name: typeof value.name === 'string' ? value.name : value.model_id, at: Number(value.at) || 0 } : null;
  } catch {
    return null;
  }
}

function CrashBanner() {
  const [notice, setNotice] = useState<CrashNotice | null>(readCrash);
  useEffect(() => {
    const update = () => setNotice(readCrash());
    window.addEventListener('waystone:crash-notice', update);
    return () => window.removeEventListener('waystone:crash-notice', update);
  }, []);
  if (!notice) return null;
  const dismiss = () => {
    writeLocal(CRASH_NOTICE_KEY, null);
    setNotice(null);
  };
  const models = linkProps('/models');
  return (
    <section className="webbanner webbanner--caution" role="alert" aria-labelledby="crash-title">
      <MemoryStick className="icon webbanner__icon" aria-hidden />
      <div className="webbanner__body">
        <h2 className="webbanner__title" id="crash-title">
          {notice.name} did not fit in memory
        </h2>
        <p className="webbanner__text">
          The browser closed Waystone while it was loading {notice.name}, which is what happens when a page asks for more memory than the device can give. Waystone will not choose it by itself again. Use a smaller model, or load this one by
          hand under Models to try again.
        </p>
        <div className="webbanner__actions">
          <a
            className="btn btn--sm"
            href={models.href}
            onClick={(event) => {
              models.onClick(event);
              dismiss();
            }}
          >
            Open Models
          </a>
          <button type="button" className="btn btn--sm btn--ghost" onClick={dismiss}>
            Dismiss
          </button>
        </div>
      </div>
    </section>
  );
}

export default function WebBanners() {
  const ref = useRef<HTMLDivElement>(null);
  // On a phone the notices float over the bottom of the screen. While one shows, the screen keeps
  // that much room free at its end (web.css), so nothing stays hidden under it.
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      if (height > 0) root.style.setProperty('--webbanners-space', `calc(${height}px + var(--s-3))`);
      else root.style.removeProperty('--webbanners-space');
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--webbanners-space');
    };
  }, []);
  return (
    <div className="webbanners" ref={ref}>
      <CrashBanner />
      <UpdateBanner />
      <InstallHint />
    </div>
  );
}
