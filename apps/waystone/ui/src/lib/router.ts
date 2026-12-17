// Path routing on the History API. The server answers unknown non-file paths with
// index.html, so every screen has a real URL that survives a reload.
//
// The app may live under a sub-path: the desktop server serves it at '/', the web app on a
// static host at its build's base (e.g. '/codespace/app/'). Screens always speak in app paths
// ('/chat/…'); only the address bar and link targets carry the base.

import { useSyncExternalStore } from 'react';

/** A site path with a slash at both ends: '/', '/codespace/app/'. */
export function normaliseBase(base: string | undefined): string {
  const trimmed = (base ?? '/').trim().replace(/^\.?\/*/, '').replace(/\/*$/, '');
  return trimmed ? `/${trimmed}/` : '/';
}

const BASE = normaliseBase(import.meta.env.BASE_URL);

/** The app path ('/chat/…') of a URL path under the base. Paths outside it are returned unchanged. */
export function appPath(pathname: string, base: string = BASE): string {
  if (base === '/') return pathname || '/';
  if (pathname === base.slice(0, -1)) return '/';
  if (pathname.startsWith(base)) return `/${pathname.slice(base.length)}`;
  return pathname;
}

/** The URL path of an app path. */
export function urlFor(path: string, base: string = BASE): string {
  if (base === '/') return path;
  return `${base}${path.replace(/^\/+/, '')}`;
}

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', emit);
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const url = urlFor(path);
  if (url === window.location.pathname + window.location.search) return;
  if (options.replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  emit();
}

export function usePath(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => appPath(window.location.pathname),
    () => '/',
  );
}

export type Section = 'chat' | 'code' | 'research' | 'create' | 'library' | 'models' | 'memory' | 'privacy' | 'settings';

export const STUDIO_SECTIONS = ['chat', 'code', 'research', 'create'] as const;
const SECTIONS: readonly Section[] = ['chat', 'code', 'research', 'create', 'library', 'models', 'memory', 'privacy', 'settings'];

export interface Route {
  section: Section;
  /** Studio sections: a conversation id, `new`, or nothing (the list on small screens). */
  id: string | null;
  /** True when the path was not recognised and fell back to chat. */
  unknown: boolean;
}

export function parsePath(path: string): Route {
  const parts = path.split('/').filter(Boolean).map(safeDecode);
  const first = parts[0];
  if (!first) return { section: 'chat', id: null, unknown: false };
  if (!(SECTIONS as readonly string[]).includes(first)) return { section: 'chat', id: null, unknown: true };
  return { section: first as Section, id: parts[1] ?? null, unknown: false };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function pathFor(section: Section, id?: string | null): string {
  return id ? `/${section}/${encodeURIComponent(id)}` : `/${section}`;
}

/** Props for an in-app link: a real href (middle-click and copy work) handled without a reload. */
export function linkProps(path: string) {
  return {
    href: urlFor(path),
    onClick(event: React.MouseEvent<HTMLAnchorElement>) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(path);
    },
  };
}
