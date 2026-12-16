import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { isServiceError } from '../../../shared/services/api';

/**
 * Small hooks shared by the online screens (online team): async actions with pending/error
 * state, re-rendering on service change events, and player-facing error text.
 */

export interface Action<A extends unknown[], R> {
  run: (...a: A) => Promise<R | undefined>;
  pending: boolean;
  error: string | null;
  clear: () => void;
}

/** Wrap an async operation: one at a time, pending flag, friendly error text. */
export function useAction<A extends unknown[], R>(fn: (...a: A) => Promise<R>): Action<A, R> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const run = useCallback(
    async (...a: A): Promise<R | undefined> => {
      if (busy.current) return undefined;
      busy.current = true;
      setPending(true);
      setError(null);
      try {
        return await fn(...a);
      } catch (e) {
        if (alive.current) setError(errorText(e));
        return undefined;
      } finally {
        busy.current = false;
        if (alive.current) setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error, clear: () => setError(null) };
}

/** Re-render whenever `subscribe`'s listener fires. */
export function useChanges(subscribe: (fn: () => void) => () => void): number {
  const [v, setV] = useState(0);
  useEffect(() => subscribe(() => setV((n) => n + 1)), [subscribe]);
  return v;
}

/** Re-render every `ms` (countdowns, projected business stock). */
export function useTicker(ms: number): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setT((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'Wrong username or password.',
  conflict: 'That username is already taken.',
  rate_limited: 'Too many attempts in a short time. Wait a moment and try again.',
  unavailable: 'Cannot reach the game server right now.',
  timeout: 'The server did not answer in time. Try again.',
  session_full: 'That session is full.',
  not_in_session: 'Join a session first.',
  unauthorized: 'Your sign-in has expired. Sign in again.',
};

export function errorText(e: unknown): string {
  if (isServiceError(e)) {
    if (e.code === 'unavailable' && e.message && e.message !== 'not connected') return e.message;
    return MESSAGES[e.code] ?? capitalise(e.message || e.code.replace(/_/g, ' '));
  }
  if (e instanceof Error) return capitalise(e.message);
  return String(e);
}

function capitalise(s: string): string {
  const t = s.trim();
  if (!t) return 'Something went wrong.';
  const out = t[0]!.toUpperCase() + t.slice(1);
  return /[.!?]$/.test(out) ? out : `${out}.`;
}

/** A status reason as a sentence: capitalised, ending with a full stop ('' stays ''). */
export function sentence(s: string): string {
  const t = s.trim();
  if (!t) return '';
  const c = t[0]!.toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
}
