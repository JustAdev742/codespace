// The top bar every screen shares, and the frame for the plain pages (Models, Settings, …).

import { useEffect, useId, type ReactNode } from 'react';
import { DeviceIndicator } from './DeviceIndicator';

/** `dense`: the bar also carries a screen's own controls, so on a phone the device indicator shows its icon only. */
export function TopBar({ title, lead, actions, subtitle, dense }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; subtitle?: ReactNode; dense?: boolean }) {
  return (
    <header className={`topbar${dense ? ' topbar--dense' : ''}`}>
      {lead}
      <div className="topbar__titles">
        <h1 className="topbar__title">{title}</h1>
        {subtitle && <div className="topbar__subtitle">{subtitle}</div>}
      </div>
      <div className="topbar__actions">
        {actions}
        <DeviceIndicator />
      </div>
    </header>
  );
}

/** Set the document title for the current screen. */
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · Waystone` : 'Waystone';
  }, [title]);
}

export function Page({ title, intro, actions, children, wide }: { title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  useTitle(title);
  return (
    <div className="page">
      <TopBar title={title} actions={actions} />
      <main className="page__scroll" id="main" tabIndex={-1}>
        <div className={`page__inner${wide ? ' page__inner--wide' : ''}`}>
          {intro && <div className="page__intro">{intro}</div>}
          {children}
        </div>
      </main>
    </div>
  );
}

export function Section({ title, children, aside, id }: { title: string; children: ReactNode; aside?: ReactNode; id?: string }) {
  const auto = useId();
  const headingId = id ?? auto;
  return (
    <section className="section" aria-labelledby={headingId}>
      <div className="section__head">
        <h2 className="section__title" id={headingId}>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
