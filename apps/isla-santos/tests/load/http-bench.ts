/**
 * HTTP API benchmark against a RUNNING server: registration and login (scrypt-bound),
 * authenticated reads (access-token check + one indexed query), character creation.
 *
 *   # terminal 1: a server with rate limits lifted for the run (all requests come from one IP)
 *   SERVER_PORT=8791 RL_AUTH_IP=100000/1000000 RL_AUTH_ACCOUNT=100000/1000000 \
 *     RL_RPC_ACCOUNT=100000/1000000 LOG_LEVEL=warn npx tsx src/server/main.ts
 *   # terminal 2
 *   npx tsx tests/load/http-bench.ts --url http://127.0.0.1:8791 --users 64 --concurrency 16 --reads 5000
 *
 * Prints one JSON object: per phase the request count, wall time, throughput and latency
 * percentiles (client-side, includes HTTP over loopback), plus the server's own /metrics
 * process numbers after the run. Every request must succeed; the first failure aborts.
 */
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:8791' },
    users: { type: 'string', default: '64' },
    concurrency: { type: 'string', default: '16' },
    reads: { type: 'string', default: '5000' },
    'metrics-token': { type: 'string' },
  },
});
const BASE = args.url!;
const USERS = Number(args.users);
const CONCURRENCY = Number(args.concurrency);
const READS = Number(args.reads);
const PASSWORD = 'bench passphrase 2026';
const RUN = Date.now().toString(36).slice(-5);

interface Phase {
  requests: number;
  wallMs: number;
  perSecond: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

async function post(path: string, body: unknown, token?: string): Promise<any> {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = await r.json();
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${JSON.stringify(json)}`);
  return json;
}

async function get(path: string, token: string): Promise<any> {
  const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${token}` } });
  const json = await r.json();
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${JSON.stringify(json)}`);
  return json;
}

/** Run `n` jobs with at most `concurrency` in flight; returns latency stats. */
async function phase(n: number, job: (i: number) => Promise<unknown>): Promise<Phase> {
  const lat = new Float64Array(n);
  let next = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, n) }, async () => {
      for (let i = next++; i < n; i = next++) {
        const s = performance.now();
        await job(i);
        lat[i] = performance.now() - s;
      }
    }),
  );
  const wallMs = performance.now() - t0;
  lat.sort();
  const pct = (p: number) => Math.round(lat[Math.min(n - 1, Math.ceil((p / 100) * n) - 1)]! * 10) / 10;
  return { requests: n, wallMs: Math.round(wallMs), perSecond: Math.round((n / wallMs) * 10000) / 10, p50Ms: pct(50), p95Ms: pct(95), p99Ms: pct(99), maxMs: pct(100) };
}

const health = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
if (!health || health.status === 'down') throw new Error(`server at ${BASE} is not healthy: ${JSON.stringify(health)}`);

const names = Array.from({ length: USERS }, (_, i) => `b${RUN}_${i}`);
const access: string[] = new Array(USERS);
const characterIds: string[] = new Array(USERS);
const appearance = {
  bodyType: 'masculine', height: 0.5, build: 0.5, skinTone: 0.45, hairStyle: 1, hairColor: 0.15, facialHair: 0,
  outfit: { top: 1, topColor: '#2f3b4c', legs: 1, legsColor: '#1f2329', shoes: 1, shoesColor: '#d8d4cc', hat: 0, glasses: 0 },
};

const register = await phase(USERS, async (i) => {
  await post('/auth/register', { username: names[i], password: PASSWORD });
});
const login = await phase(USERS, async (i) => {
  access[i] = (await post('/auth/login', { username: names[i], password: PASSWORD })).accessToken;
});
const createCharacter = await phase(USERS, async (i) => {
  characterIds[i] = (await post('/characters', { name: `Bench Driver ${i % 1000}`, appearance }, access[i])).character.id;
});
const me = await phase(READS, async (i) => {
  await get('/auth/me', access[i % USERS]!);
});
const characterRead = await phase(Math.min(READS, 2000), async (i) => {
  await get(`/characters/${characterIds[i % USERS]}`, access[i % USERS]!);
});

const token = args['metrics-token'];
const metrics = await fetch(`${BASE}/metrics`, { headers: token ? { authorization: `Bearer ${token}` } : {} }).then((r) => r.json());
console.log(
  JSON.stringify(
    {
      url: BASE, users: USERS, concurrency: CONCURRENCY,
      phases: { register, login, createCharacter, authMe: me, characterRead },
      server: { process: metrics.process, db: metrics.db, http: metrics.http, auth: metrics.auth },
    },
    null,
    2,
  ),
);
