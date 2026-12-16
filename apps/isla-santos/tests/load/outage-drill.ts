/**
 * Backend outage drill: what the real game server does while Redis, then PostgreSQL, goes
 * away for a while and comes back - with players in a session the whole time.
 *
 *   npx tsx tests/load/outage-drill.ts --outage 15
 *
 * The shared dev services are never stopped (other checkouts use them): the server reaches
 * Redis and PostgreSQL through two TCP proxies in this process, and an "outage" closes the
 * proxy's listening socket and resets every open connection through it, which is what the
 * server sees when a backend restarts (connections reset, new ones refused). "Restore"
 * listens again on the same port.
 *
 * Setup: a throwaway schema in the TEST database and a Redis key prefix (db 15), the real
 * server (`node --import tsx src/server/main.ts`, port 8791, AUTOSAVE_S=5) and 4 headless
 * players in one public session, each sending 20 moves/s on a slow walk.
 *
 * Each phase reports, for the players already in the session: snapshots received per second
 * (the simulation and replication must not stop), whether the server process is alive, what
 * a money RPC (wallet.deposit) answers, whether a new player can sign up and join, what
 * /health says, and after restore how long until a money RPC and an autosave succeed again.
 * At the end the ledger audit must be consistent and every player's last autosave must be
 * newer than the PostgreSQL restore.
 *
 * Prints a JSON report; exits 1 if an invariant failed. Requires tools/dev-services.sh up.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { createServer, connect as tcpConnect, type Server, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { getCharacter, saveCharacterState } from '../../src/server/db/repo/characters';
import { auditLedger } from '../../src/server/db/repo/ledger';
import { GameClient, createCharacter, guestLogin, idemKey } from '../../src/server/testing/gameClient';
import { openTestDb, openTestRedis } from '../../src/server/testing/testEnv';
import { WS_PATH } from '../../src/shared/net/protocol';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values: args } = parseArgs({
  options: {
    outage: { type: 'string', default: '15' },
    port: { type: 'string', default: '8791' },
    logs: { type: 'string', default: '/tmp/isla-drill' },
  },
});
const OUTAGE_S = Number(args.outage);
const PORT = Number(args.port);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A TCP forwarder that can play dead: cut() = backend restarting, restore() = back up. */
class FlakyProxy {
  readonly #sockets = new Set<Socket>();
  #server: Server | null = null;
  port = 0;

  constructor(
    readonly name: string,
    readonly targetHost: string,
    readonly targetPort: number,
  ) {}

  async listen(port = 0): Promise<void> {
    const server = createServer((client) => {
      const upstream = tcpConnect(this.targetPort, this.targetHost);
      this.#sockets.add(client);
      this.#sockets.add(upstream);
      const done = () => {
        client.destroy();
        upstream.destroy();
        this.#sockets.delete(client);
        this.#sockets.delete(upstream);
      };
      client.on('error', done).on('close', done);
      upstream.on('error', done).on('close', done);
      client.pipe(upstream);
      upstream.pipe(client);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
    this.#server = server;
    const addr = server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : port;
  }

  async cut(): Promise<void> {
    const s = this.#server;
    this.#server = null;
    for (const sock of this.#sockets) sock.resetAndDestroy();
    this.#sockets.clear();
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }

  restore(): Promise<void> {
    return this.listen(this.port);
  }
}

interface Player {
  client: GameClient;
  token: string;
  characterId: string;
  x: number;
  z: number;
  dir: number;
}

const env = await openTestDb();
const redis = await openTestRedis();
if (!env || !redis) process.exit(1);
mkdirSync(args.logs, { recursive: true });
const logFile = join(args.logs, `server-drill-${PORT}.log`);
const pgProxy = new FlakyProxy('postgres', env.cfg.db.host, env.cfg.db.port);
const redisUrl = new URL(redis.cfg.redis.url);
const redisProxy = new FlakyProxy('redis', redisUrl.hostname, Number(redisUrl.port || 6379));
await pgProxy.listen();
await redisProxy.listen();

const childEnv: NodeJS.ProcessEnv = {};
for (const [k, v] of Object.entries(process.env)) if (k !== 'NODE_OPTIONS' && !k.startsWith('TSX')) childEnv[k] = v;
Object.assign(childEnv, {
  NODE_ENV: 'test', LOG_LEVEL: 'info', SERVER_HOST: '127.0.0.1', SERVER_PORT: String(PORT), SERVER_ID: `drill-${PORT}`,
  DB_HOST: '127.0.0.1', DB_PORT: String(pgProxy.port), DB_SCHEMA: env.schema, DB_MIGRATE_ON_START: 'false', DB_POOL_MAX: '10',
  REDIS_URL: `redis://127.0.0.1:${redisProxy.port}${redisUrl.pathname}`, REDIS_KEY_PREFIX: redis.prefix,
  TOKEN_SECRET: randomBytes(32).toString('hex'), AUTOSAVE_S: '5', RECONNECT_GRACE_S: '60',
  RL_AUTH_IP: '100000/1000000', RL_GUEST_IP: '100000/1000000', RL_CONNECT_IP: '100000/1000000', MAX_CONNECTIONS_PER_IP: '1000',
});
const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/server/main.ts'], { cwd: APP_ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
const log = createWriteStream(logFile);
child.stdout!.pipe(log);
child.stderr!.pipe(log);
let exitCode: number | null = null;
child.once('exit', (code) => (exitCode = code));
const http = `http://127.0.0.1:${PORT}`;
const ws = `ws://127.0.0.1:${PORT}${WS_PATH}`;

const report: Record<string, unknown> = { outageS: OUTAGE_S, method: 'TCP proxies reset and refuse connections (shared services untouched)', serverLog: logFile };
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};

async function health(): Promise<{ status: number; body: any }> {
  try {
    const r = await fetch(`${http}/health`, { signal: AbortSignal.timeout(3_000) });
    return { status: r.status, body: await r.json() };
  } catch (err) {
    return { status: 0, body: String(err) };
  }
}

async function deposit(p: Player): Promise<{ ok: boolean; code?: string; ms: number }> {
  const t0 = performance.now();
  try {
    const r = await p.client.rpc('wallet.deposit', { amount: 1 }, idemKey());
    return { ok: r.ok, code: r.ok ? undefined : r.e.code, ms: Math.round(performance.now() - t0) };
  } catch (err) {
    return { ok: false, code: String(err), ms: Math.round(performance.now() - t0) };
  }
}

async function newPlayer(at: [number, number, number]): Promise<Player> {
  const g = await guestLogin(http);
  const characterId = await createCharacter(http, g.token, 'Drill Walker');
  if (at) await saveCharacterState(env!.db, characterId, { position: { x: at[0], y: at[1], z: at[2], heading: 0 }, health: 100, armor: 0, sessionId: null });
  const client = await GameClient.connect(ws);
  await client.hello(g.token);
  await client.join({ mode: 'matchmake' });
  client.pos.x = at[0];
  client.pos.y = at[1];
  client.pos.z = at[2];
  return { client, token: g.token, characterId, x: at[0], z: at[2], dir: 1 };
}

/** Walk every player back and forth at 2 m/s, 20 moves/s, until stop() is called. */
function walkAll(players: Player[]): () => void {
  let running = true;
  void (async () => {
    while (running) {
      await sleep(50);
      for (const p of players) {
        if (p.client.closeCode !== null) continue;
        p.x += p.dir * 0.1;
        if (Math.abs(p.x - p.client.pos.x) > 1) p.x = p.client.pos.x; // corrected
        if (p.x > 1250 || p.x < 1150) p.dir = -p.dir;
        p.client.sendMove({ x: p.x, y: p.client.pos.y, z: p.z, vx: p.dir * 2, vz: 0 });
      }
    }
  })();
  return () => {
    running = false;
  };
}

/** Snapshots per second per player over `ms`. */
async function snapshotRate(players: Player[], ms: number): Promise<number[]> {
  const before = players.map((p) => p.client.snapshots);
  await sleep(ms);
  return players.map((p, i) => Math.round(((p.client.snapshots - before[i]!) / (ms / 1000)) * 10) / 10);
}

async function until<T>(fn: () => Promise<T | null>, timeoutMs: number): Promise<{ value: T | null; ms: number }> {
  const t0 = performance.now();
  for (;;) {
    const v = await fn();
    if (v !== null) return { value: v, ms: Math.round(performance.now() - t0) };
    if (performance.now() - t0 > timeoutMs) return { value: null, ms: Math.round(performance.now() - t0) };
    await sleep(250);
  }
}

try {
  const up = await until(async () => ((await health()).status === 200 ? true : null), 30_000);
  if (!up.value) throw new Error(`server did not become healthy (see ${logFile})`);
  const players: Player[] = [];
  for (let i = 0; i < 4; i++) players.push(await newPlayer([1200 + i * 3, 40, -600]));
  const stop = walkAll(players);
  const sessionId = players[0]!.client.joined!.sessionId;
  check(players.every((p) => p.client.joined?.sessionId === sessionId), 'all players in one session');
  report.baseline = { snapshotsPerS: await snapshotRate(players, 3_000), deposit: await deposit(players[0]!) };

  // --- Redis -------------------------------------------------------------------------------
  await redisProxy.cut();
  const rStart = performance.now();
  await sleep(1_500);
  const rHealth = await health();
  const rDeposit = await deposit(players[1]!);
  let rJoin: unknown;
  try {
    const p = await newPlayer([1210, 40, -605]);
    players.push(p);
    rJoin = { ok: true, session: p.client.joined?.sessionId === sessionId ? 'same' : 'other' };
  } catch (err) {
    rJoin = { ok: false, err: String(err) };
  }
  const rRate = await snapshotRate(players.slice(0, 4), 3_000);
  await sleep(Math.max(0, OUTAGE_S * 1000 - (performance.now() - rStart)));
  await redisProxy.restore();
  const rBack = await until(async () => ((await health()).body?.redis?.status === 'up' ? true : null), 30_000);
  // the session ad is republished within SESSION_AD_MS (5 s) of the link coming back
  const rAd = await until(async () => ((await redis.link.client.exists(`${redis.prefix}session:${sessionId}`)) === 1 ? true : null), 15_000);
  report.redisOutage = {
    healthDuring: { status: rHealth.status, body: rHealth.body }, depositDuring: rDeposit, newPlayerDuring: rJoin, snapshotsPerSDuring: rRate,
    serverAlive: exitCode === null, healthUpAfterMs: rBack.ms, sessionAdBackAfterMs: rAd.value ? rAd.ms : null,
  };
  check(exitCode === null, 'server alive through the Redis outage');
  check(rRate.every((r) => r >= 18), 'snapshots kept flowing during the Redis outage');
  check(rDeposit.ok, 'money RPC worked during the Redis outage (PostgreSQL was up)');
  check(rAd.value === true, 'session ad republished to Redis after the outage');

  // --- PostgreSQL --------------------------------------------------------------------------
  await pgProxy.cut();
  const pgCutAt = Date.now();
  await sleep(1_500);
  const pHealth = await health();
  const pDeposit = await deposit(players[2]!);
  let pJoin: unknown;
  try {
    await newPlayer([1215, 40, -610]);
    pJoin = { ok: true };
  } catch (err) {
    pJoin = { ok: false, err: String(err).slice(0, 200) };
  }
  const pRate = await snapshotRate(players.slice(0, 4), 3_000);
  await sleep(Math.max(0, OUTAGE_S * 1000 - (Date.now() - pgCutAt)));
  await pgProxy.restore();
  const restoredAt = Date.now();
  const pBack = await until(async () => ((await deposit(players[3]!)).ok ? true : null), 30_000);
  // an autosave after the restore (AUTOSAVE_S=5): saved_at/updated_at newer than the restore
  const saved = await until(async () => {
    const { rows } = await env.db.query<{ n: string }>(
      'SELECT count(*) AS n FROM characters WHERE id = ANY($1::bigint[]) AND updated_at > $2',
      [players.slice(0, 4).map((p) => p.characterId), new Date(restoredAt)],
    );
    return Number(rows[0]!.n) === 4 ? true : null;
  }, 20_000);
  report.postgresOutage = {
    healthDuring: { status: pHealth.status, body: pHealth.body }, depositDuring: pDeposit, newPlayerDuring: pJoin, snapshotsPerSDuring: pRate,
    serverAlive: exitCode === null, moneyRpcBackAfterMs: pBack.value ? pBack.ms : null, autosavesBackAfterMs: saved.value ? saved.ms : null,
  };
  check(exitCode === null, 'server alive through the PostgreSQL outage');
  check(pRate.every((r) => r >= 18), 'snapshots kept flowing during the PostgreSQL outage');
  check(!pDeposit.ok && pDeposit.code === 'unavailable', 'money RPC answered unavailable during the PostgreSQL outage');
  check(pBack.value === true, 'money RPCs work again after PostgreSQL returns');
  check(saved.value === true, 'autosaves resume after PostgreSQL returns');

  // --- after -------------------------------------------------------------------------------
  report.after = { snapshotsPerS: await snapshotRate(players.slice(0, 4), 3_000) };
  stop();
  const audit = await auditLedger(env.db);
  report.ledgerAudit = { ok: audit.ok, transactions: audit.transactions, wallets: audit.wallets };
  check(audit.ok, 'ledger audit consistent');
  const c0 = await getCharacter(env.db, players[0]!.characterId);
  report.player0Saved = c0?.position ?? null;
  for (const p of players) p.client.close();
} catch (err) {
  failures.push(`drill aborted: ${err instanceof Error ? err.stack : String(err)}`);
} finally {
  if (child.exitCode === null) child.kill('SIGTERM');
  await new Promise<void>((r) => (child.exitCode !== null ? r() : child.once('exit', () => r())));
  log.end();
  await pgProxy.cut();
  await redisProxy.cut();
  report.failures = failures;
  console.log(JSON.stringify(report, null, 2));
  await redis.drop().catch(() => undefined);
  await env.drop().catch(() => undefined);
  process.exit(failures.length ? 1 : 0);
}
