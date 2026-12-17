// The frame: a slim rail on wide screens, a bottom bar on phones, and the current screen.

import { BookOpenText, Bookmark, Ellipsis, Library, MessageSquare, PenLine, Settings, ShieldCheck, SquareTerminal, type LucideIcon } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { Sheet } from '../../components/overlay';
import { Spinner } from '../../components/ui';
import { useLayout } from '../../lib/hooks';
import { linkProps, type Route, type Section } from '../../lib/router';
import { Studio } from '../chat/Studio';
import { Waymark } from '../chat/Trail';
import { ApprovalBanner, ApprovalHost } from './Approvals';

const ModelsPage = lazy(() => import('../models/ModelsPage'));
const SettingsPage = lazy(() => import('../settings/SettingsPage'));
const PrivacyPage = lazy(() => import('../privacy/PrivacyPage'));
const LibraryPage = lazy(() => import('../library/LibraryPage'));
const MemoryPage = lazy(() => import('../memory/MemoryPage'));

/** Three stones: the icon for Models, drawn to sit beside the line icons. */
function StonesIcon({ className }: { className?: string; 'aria-hidden'?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      <path d="M3.5 18.6c0-1.8 2.2-2.9 8.5-2.9s8.5 1.1 8.5 2.9-2.2 2.4-8.5 2.4-8.5-.6-8.5-2.4Z" />
      <path d="M6.5 12.6c0-1.7 1.9-2.8 5.6-2.8s5.5 1.1 5.5 2.7-1.7 2.3-5.5 2.3-5.6-.6-5.6-2.2Z" />
      <path d="M9 6.6C9 4.7 10.3 3.2 12.3 3.2s3.1 1.5 3.1 3.3-1.2 2.1-3.2 2.1S9 8.3 9 6.6Z" />
    </svg>
  );
}

interface NavItem {
  section: Section;
  label: string;
  icon: LucideIcon | typeof StonesIcon;
}

const STUDIOS: NavItem[] = [
  { section: 'chat', label: 'Chat', icon: MessageSquare },
  { section: 'code', label: 'Code', icon: SquareTerminal },
  { section: 'research', label: 'Research', icon: BookOpenText },
  { section: 'create', label: 'Create', icon: PenLine },
];

const TOOLS: NavItem[] = [
  { section: 'library', label: 'Library', icon: Library },
  { section: 'models', label: 'Models', icon: StonesIcon },
  { section: 'memory', label: 'Memory', icon: Bookmark },
];

const SYSTEM: NavItem[] = [
  { section: 'privacy', label: 'Privacy', icon: ShieldCheck },
  { section: 'settings', label: 'Settings', icon: Settings },
];

function RailLink({ item, current }: { item: NavItem; current: Section }) {
  const Icon = item.icon;
  return (
    <li>
      <a className="rail__item" {...linkProps(`/${item.section}`)} aria-current={item.section === current ? 'page' : undefined}>
        <Icon className="icon icon--lg" aria-hidden />
        <span>{item.label}</span>
      </a>
    </li>
  );
}

function Rail({ current }: { current: Section }) {
  return (
    <nav className="rail" aria-label="Waystone">
      <a className="rail__brand" {...linkProps('/chat')} aria-label="Waystone, go to chat" title="Waystone">
        <Waymark size={30} />
      </a>
      <ul className="rail__group">
        {STUDIOS.map((item) => (
          <RailLink key={item.section} item={item} current={current} />
        ))}
      </ul>
      <ul className="rail__group rail__group--ruled">
        {TOOLS.map((item) => (
          <RailLink key={item.section} item={item} current={current} />
        ))}
      </ul>
      <div className="rail__spacer" />
      <ul className="rail__group">
        {SYSTEM.map((item) => (
          <RailLink key={item.section} item={item} current={current} />
        ))}
      </ul>
    </nav>
  );
}

function BottomNav({ current }: { current: Section }) {
  const [more, setMore] = useState(false);
  const inMore = [...TOOLS, ...SYSTEM].some((item) => item.section === current);
  return (
    <>
      <nav className="bottomnav" aria-label="Waystone">
        {STUDIOS.map((item) => {
          const Icon = item.icon;
          return (
            <a key={item.section} className="bottomnav__item" {...linkProps(`/${item.section}`)} aria-current={item.section === current ? 'page' : undefined}>
              <Icon className="icon icon--lg" aria-hidden />
              <span>{item.label}</span>
            </a>
          );
        })}
        <button type="button" className="bottomnav__item" onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more} data-current={inMore || undefined}>
          <Ellipsis className="icon icon--lg" aria-hidden />
          <span>More</span>
        </button>
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title="More" side="bottom">
        <ul className="morelist">
          {[...TOOLS, ...SYSTEM].map((item) => {
            const Icon = item.icon;
            const props = linkProps(`/${item.section}`);
            return (
              <li key={item.section}>
                <a
                  className="morelist__item"
                  href={props.href}
                  aria-current={item.section === current ? 'page' : undefined}
                  onClick={(event) => {
                    props.onClick(event);
                    setMore(false);
                  }}
                >
                  <Icon className="icon icon--lg" aria-hidden />
                  <span>{item.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

function Screen({ route }: { route: Route }) {
  switch (route.section) {
    case 'chat':
    case 'research':
    case 'create':
    case 'code':
      return <Studio key={route.section} studio={route.section} id={route.id} />;
    case 'models':
      return <ModelsPage />;
    case 'settings':
      return <SettingsPage />;
    case 'privacy':
      return <PrivacyPage />;
    case 'library':
      return <LibraryPage />;
    case 'memory':
      return <MemoryPage />;
  }
}

export function Shell({ route }: { route: Route }) {
  const layout = useLayout();
  return (
    <div className="app" data-layout={layout}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {layout !== 'phone' && <Rail current={route.section} />}
      <div className="app__body">
        <ApprovalBanner />
        <div className="app__screen">
          <Suspense
            fallback={
              <div className="page page--loading">
                <Spinner label="Opening" />
              </div>
            }
          >
            <Screen route={route} />
          </Suspense>
        </div>
      </div>
      {layout === 'phone' && <BottomNav current={route.section} />}
      <ApprovalHost />
    </div>
  );
}
