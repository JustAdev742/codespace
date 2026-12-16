import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { isIP } from 'node:net';
import { ErrorCode, GameError, httpStatus, isUnavailableError } from '../errors';
import type { Log } from '../log';

/**
 * Minimal JSON-over-HTTP layer on node:http (no framework dependency): a route table with
 * `:param` segments, bounded JSON bodies, CORS for configured origins, client IP resolution
 * (X-Forwarded-For only when TRUST_PROXY is set), uniform error bodies and graceful close.
 *
 * Every error answers `{ "error": { "code", "message", ...detail } }` with the status from
 * errors.httpStatus(); 429 adds Retry-After. Unexpected errors are logged with the request
 * id and answer a generic 500 (no internals leak to clients). Database or Redis outages that
 * escape a handler answer 503 `unavailable`.
 */

export const MAX_JSON_BODY = 16 * 1024;

export interface HttpRequest {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly headers: IncomingHttpHeaders;
  /** Client address (validated IPv4/IPv6 text) or null. */
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** The JSON request body as an object ({} when there is no body). */
  json(): Promise<Record<string, unknown>>;
}

/** A handler result with an explicit status or headers; plain values answer 200. */
export class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Readonly<Record<string, string>> = {},
  ) {}
}

export type Handler = (req: HttpRequest) => Promise<unknown>;

interface Route {
  method: string;
  path: string;
  re: RegExp;
  keys: string[];
  handler: Handler;
}

export interface HttpOptions {
  corsOrigins: readonly string[];
  trustProxy: boolean;
  log: Log;
  maxBody?: number;
}

export class HttpApi {
  readonly server: Server;
  readonly counts = { requests: 0, status4xx: 0, status5xx: 0, inFlight: 0 };
  readonly #routes: Route[] = [];
  readonly #cors: Set<string>;
  readonly #anyOrigin: boolean;
  readonly #maxBody: number;
  readonly #sockets = new Set<Socket>();

  constructor(private readonly opts: HttpOptions) {
    this.#cors = new Set(opts.corsOrigins);
    this.#anyOrigin = this.#cors.has('*');
    this.#maxBody = opts.maxBody ?? MAX_JSON_BODY;
    this.server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000, keepAliveTimeout: 5_000, maxHeaderSize: 16 * 1024 }, (req, res) => {
      void this.#handle(req, res);
    });
    this.server.on('connection', (s: Socket) => {
      this.#sockets.add(s);
      s.once('close', () => this.#sockets.delete(s));
    });
    this.server.on('clientError', (err: NodeJS.ErrnoException, socket: Socket) => {
      if (err.code === 'ECONNRESET' || !socket.writable) return socket.destroy();
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    });
  }

  get(path: string, handler: Handler): this {
    return this.route('GET', path, handler);
  }

  post(path: string, handler: Handler): this {
    return this.route('POST', path, handler);
  }

  route(method: string, path: string, handler: Handler): this {
    const keys: string[] = [];
    const pattern = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:([a-zA-Z]+)/g, (_, k: string) => {
      keys.push(k);
      return '([^/]+)';
    });
    this.#routes.push({ method, path, re: new RegExp(`^${pattern}$`), keys, handler });
    return this;
  }

  listen(port: number, host: string): Promise<AddressInfo> {
    return new Promise((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      this.server.once('error', onError);
      this.server.listen(port, host, () => {
        this.server.off('error', onError);
        resolve(this.server.address() as AddressInfo);
      });
    });
  }

  /**
   * Stop accepting connections, let in-flight requests finish, close idle keep-alive
   * sockets, and force-close whatever is left after `graceMs`.
   */
  close(graceMs: number): Promise<void> {
    if (!this.server.listening) return Promise.resolve();
    return new Promise((resolve) => {
      const force = setTimeout(() => {
        this.opts.log.warn({ open: this.#sockets.size }, '[http] grace period over: closing remaining connections');
        this.server.closeAllConnections();
      }, graceMs);
      force.unref();
      this.server.close(() => {
        clearTimeout(force);
        resolve();
      });
      this.server.closeIdleConnections();
    });
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const t0 = performance.now();
    const id = randomUUID();
    this.counts.requests++;
    this.counts.inFlight++;
    const method = req.method ?? 'GET';
    let path = '/';
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      path = url.pathname;
      res.setHeader('X-Request-Id', id);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      this.#applyCors(req, res);
      if (method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        this.#send(res, 204, undefined);
        return;
      }
      const match = this.#match(method === 'HEAD' ? 'GET' : method, path);
      if (match === 'method_not_allowed') {
        res.setHeader('Allow', this.#routes.filter((r) => r.re.test(path)).map((r) => r.method).join(', '));
        throw new StatusError(405, ErrorCode.BadRequest, `method ${method} not allowed here`);
      }
      if (!match) throw new GameError(ErrorCode.NotFound, `no route for ${method} ${path}`);
      const request: HttpRequest = {
        id, method, path, params: match.params, query: url.searchParams, headers: req.headers,
        ip: this.#clientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 256) : null,
        json: () => readJson(req, this.#maxBody),
      };
      const out = await match.route.handler(request);
      if (out instanceof Reply) {
        for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
        this.#send(res, out.status, out.body, method === 'HEAD');
      } else {
        this.#send(res, 200, out, method === 'HEAD');
      }
    } catch (err) {
      const { status, body, headers } = this.#errorReply(err, id, method, path);
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      this.#send(res, status, body);
    } finally {
      this.counts.inFlight--;
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      if (res.statusCode >= 500) this.counts.status5xx++;
      else if (res.statusCode >= 400) this.counts.status4xx++;
      this.opts.log.debug({ reqId: id, method, path, status: res.statusCode, ms }, '[http] request');
    }
  }

  #match(method: string, path: string): { route: Route; params: Record<string, string> } | 'method_not_allowed' | null {
    let pathMatched = false;
    for (const route of this.#routes) {
      const m = route.re.exec(path);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params: Record<string, string> = {};
      try {
        route.keys.forEach((k, i) => {
          params[k] = decodeURIComponent(m[i + 1]!);
        });
      } catch {
        throw new GameError(ErrorCode.BadRequest, 'malformed URL');
      }
      return { route, params };
    }
    return pathMatched ? 'method_not_allowed' : null;
  }

  #applyCors(req: IncomingMessage, res: ServerResponse): void {
    const origin = req.headers.origin;
    if (typeof origin !== 'string') return;
    if (this.#anyOrigin || this.#cors.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Expose-Headers', 'Retry-After, X-Request-Id');
    }
    res.setHeader('Vary', 'Origin');
  }

  #clientIp(req: IncomingMessage): string | null {
    if (this.opts.trustProxy) {
      // The right-most entry is the address our own reverse proxy saw; entries to its left
      // were supplied by the client and can be forged.
      const xff = req.headers['x-forwarded-for'];
      const last = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').map((s) => s.trim()).filter(Boolean).pop();
      if (last && isIP(last)) return last;
    }
    const addr = req.socket.remoteAddress ?? null;
    if (!addr) return null;
    const v4 = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
    return isIP(v4) ? v4 : null;
  }

  #errorReply(err: unknown, reqId: string, method: string, path: string): { status: number; body: unknown; headers: Record<string, string> } {
    if (err instanceof GameError) {
      const detail = err.detail ?? {};
      const status = err instanceof StatusError ? err.status : httpStatus(err.code);
      const headers: Record<string, string> = {};
      if (err.code === ErrorCode.RateLimited && typeof detail.retryAfterMs === 'number') {
        headers['Retry-After'] = String(Math.max(1, Math.ceil(detail.retryAfterMs / 1000)));
      }
      if (err.code === ErrorCode.PayloadTooLarge) headers.Connection = 'close';
      return { status, headers, body: { error: { code: err.code, message: err.message, ...detail } } };
    }
    if (isUnavailableError(err)) {
      this.opts.log.warn({ reqId, method, path, err: errMessage(err) }, '[http] backend unavailable');
      return { status: 503, headers: { 'Retry-After': '5' }, body: { error: { code: ErrorCode.Unavailable, message: 'service temporarily unavailable', requestId: reqId } } };
    }
    this.opts.log.error({ reqId, method, path, err }, '[http] unhandled error');
    return { status: 500, headers: {}, body: { error: { code: ErrorCode.Internal, message: 'internal error', requestId: reqId } } };
  }

  #send(res: ServerResponse, status: number, body: unknown, headOnly = false): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.statusCode = status;
    if (body === undefined || status === 204) {
      res.end();
      return;
    }
    const text = JSON.stringify(body);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(text));
    res.end(headOnly ? undefined : text);
  }
}

/** A GameError answered with a specific HTTP status (405...). */
class StatusError extends GameError {
  constructor(
    readonly status: number,
    code: ConstructorParameters<typeof GameError>[0],
    message: string,
  ) {
    super(code, message);
  }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Read a JSON object body of at most `limit` bytes. */
export async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) throw new GameError(ErrorCode.PayloadTooLarge, `body larger than ${limit} bytes`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new GameError(ErrorCode.PayloadTooLarge, `body larger than ${limit} bytes`);
    chunks.push(chunk);
  }
  if (size === 0) return {};
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) throw new GameError(ErrorCode.BadRequest, 'content-type must be application/json');
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } catch {
    throw new GameError(ErrorCode.BadRequest, 'body is not valid JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new GameError(ErrorCode.BadRequest, 'body must be a JSON object');
  return value as Record<string, unknown>;
}
