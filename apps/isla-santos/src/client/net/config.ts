import { WS_PATH } from '../../shared/net/protocol';

/**
 * Where the game server is. In order:
 *   1. `?server=http://host:port` in the page URL (tests, LAN play);
 *   2. VITE_GAME_SERVER at build time (deployments, see .env.example);
 *   3. the page's own host on port 8787 (the server's default SERVER_PORT).
 * The WebSocket URL is derived from the HTTP base (http -> ws, https -> wss) plus WS_PATH.
 */

export interface NetConfig {
  /** HTTP API base, no trailing slash. */
  http: string;
  /** WebSocket URL of the game socket. */
  ws: string;
}

export const DEFAULT_SERVER_PORT = 8787;

export function resolveNetConfig(params: URLSearchParams, loc: { protocol: string; hostname: string } = location): NetConfig {
  const fromEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_GAME_SERVER;
  // blank values (`?server=`, `VITE_GAME_SERVER=`) mean "not set"
  const raw = params.get('server') || fromEnv || `${loc.protocol === 'https:' ? 'https:' : 'http:'}//${loc.hostname}:${DEFAULT_SERVER_PORT}`;
  const http = raw.replace(/\/+$/, '');
  return { http, ws: wsUrlFor(http) };
}

/** ws(s) URL of the game socket for an HTTP(S) base. */
export function wsUrlFor(http: string): string {
  return `${http.replace(/^http/, 'ws')}${WS_PATH}`;
}
