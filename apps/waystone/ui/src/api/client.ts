// Same-origin access to the local API. Nothing in this file (or anywhere in the app) talks
// to another host: every request goes to the server that served this page.
//
// The web build (VITE_WAYSTONE_TARGET=web) has no server: the same API is answered inside this
// browser by src/local, which is loaded on first use. The desktop build never includes it.

import { readSse, type SseSink } from './sse';

/** True in the web build: the API runs in this browser instead of on a local server. */
export const IN_BROWSER = import.meta.env.VITE_WAYSTONE_TARGET === 'web';

function transport(path: string, init: RequestInit): Promise<Response> {
  if (IN_BROWSER) return import('../local').then((local) => local.localFetch(path, init));
  return fetch(path, init);
}

const TOKEN_KEY = 'waystone.token';

let token: string | null = null;
const unauthorizedListeners = new Set<() => void>();

/**
 * Take the session token from the URL fragment (the server prints
 * `http://127.0.0.1:PORT/#token=…`), keep it for this tab only, and take it out of the
 * address bar so that it is not copied, bookmarked or left in history.
 */
export function bootstrapToken(location: Pick<Location, 'hash' | 'pathname' | 'search'> = window.location): string | null {
  const fromHash = readTokenFromHash(location.hash);
  if (fromHash) {
    token = fromHash;
    try {
      sessionStorage.setItem(TOKEN_KEY, fromHash);
    } catch {
      // Storage can be unavailable (private mode); the token still works for this page load.
    }
    try {
      history.replaceState(history.state, '', location.pathname + location.search);
    } catch {
      // Not fatal: the token just stays visible in the address bar.
    }
    return token;
  }
  try {
    token = sessionStorage.getItem(TOKEN_KEY);
  } catch {
    token = null;
  }
  return token;
}

export function readTokenFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!text) return null;
  for (const part of text.split('&')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq) === 'token') {
      const value = safeDecode(part.slice(eq + 1));
      return value || null;
    }
  }
  return null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function hasToken(): boolean {
  // The web build has no server to authenticate to.
  return IN_BROWSER || !!token;
}

export function forgetToken(): void {
  token = null;
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

/** Called when the server answers 401: the token is missing, wrong, or from an earlier run. */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  /** The route itself does not exist in this build (as opposed to "that item was not found"). */
  readonly unavailable: boolean;

  constructor(code: string, message: string, status: number, unavailable = false) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.unavailable = unavailable;
  }
}

export const UNAVAILABLE_MESSAGE = 'This is not available in this build of Waystone.';

/** A message fit to show to a person, whatever was thrown. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof DOMException && error.name === 'AbortError') return 'Stopped.';
  if (error instanceof TypeError) return 'Waystone is not answering. Check that it is still running on this device.';
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}

export function isUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.unavailable;
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function toApiError(response: Response): Promise<ApiError> {
  const status = response.status;
  let text = '';
  try {
    text = await response.text();
  } catch {
    // ignore: fall through to the generic message
  }
  if (text) {
    try {
      const parsed = JSON.parse(text) as { error?: { code?: unknown; message?: unknown } };
      if (parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error.message === 'string') {
        const code = typeof parsed.error.code === 'string' ? parsed.error.code : 'error';
        return new ApiError(code, parsed.error.message, status);
      }
    } catch {
      // Not the API's error shape: handled below.
    }
  }
  // A 404 or 405 without the API's error shape means the route does not exist in this build.
  if (status === 404 || status === 405) return new ApiError('not_found', UNAVAILABLE_MESSAGE, status, true);
  if (status === 401) return new ApiError('unauthorized', 'The session token is missing or wrong. Open Waystone from the link it printed at start-up.', status);
  if (status === 413) return new ApiError('invalid', 'That file is too large. Waystone accepts files up to 64 MB.', status);
  return new ApiError('error', `Waystone answered with an error (${status}).`, status);
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as multipart form data (uploads). */
  form?: FormData;
  signal?: AbortSignal;
}

async function send(path: string, options: RequestOptions, accept: string): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const response = await transport(path, {
    method: options.method ?? 'GET',
    headers,
    body,
    signal: options.signal,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) {
    const error = await toApiError(response);
    if (response.status === 401) unauthorizedListeners.forEach((listener) => listener());
    throw error;
  }
  return response;
}

/** A JSON request. Paths are always same-origin and start with `/api/`. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options, 'application/json');
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('error', 'Waystone sent a reply this interface could not read.', response.status);
  }
}

/** A streaming request: each server-sent event is handed to `sink` as it arrives. */
export async function apiStream<T>(path: string, options: RequestOptions, sink: SseSink<T>): Promise<void> {
  const response = await send(path, options, 'text/event-stream');
  if (!response.body) throw new ApiError('error', 'Waystone sent an empty stream.', response.status);
  sink.onOpen?.();
  await readSse<T>(response.body, sink, options.signal);
}

/** Fetch a file (an export) with the token and return it with the name the server chose. */
export async function apiDownload(path: string): Promise<{ blob: Blob; filename: string | null }> {
  const response = await send(path, {}, '*/*');
  const blob = await response.blob();
  return { blob, filename: filenameFromDisposition(response.headers.get('content-disposition')) };
}

export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const quoted = /filename="([^"]+)"/i.exec(header);
  if (quoted?.[1]) return quoted[1];
  const bare = /filename=([^;]+)/i.exec(header);
  return bare?.[1]?.trim() || null;
}

/** Hand a blob to the browser's own save dialog. The blob URL never leaves this page. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
