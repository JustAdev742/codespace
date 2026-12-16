// Path routing on the History API. The server answers unknown non-file paths with
// index.html, so every screen has a real URL that survives a reload.

import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', emit);
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === window.location.pathname + window.location.search) return;
  if (options.replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  emit();
}

export function usePath(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => window.location.pathname,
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
    href: path,
    onClick(event: React.MouseEvent<HTMLAnchorElement>) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(path);
    },
  };
}
