/**
 * Client-side cost of remote players: ONE real browser client (headless Chromium running the
 * real game in online mode) in a public session with N headless bot players moving around it.
 *
 *   npx tsx tests/load/client-remotes.ts --bots 0,8,16,31 --warmup 8 --window 20
 *
 * Needs tools/dev-services.sh up. Starts the throwaway game server
 * (src/server/testing/e2eServer.ts: fresh schema in the TEST database) on --port (8792) and
 * Vite on --vite (5191) unless something already answers there.
 *
 * For each N:
 *   1. N bots (headless GameClients: real WebSockets, the real binary protocol) sign up as
 *      guests, create characters and matchmake: they share one public session. Each walks or
 *      jogs a circle of 6-30 m radius near its arrival point at 1.5-6 m/s (seeded), sending a
 *      Move every 50 ms (20 Hz, like the real client) and acknowledging corrections;
 *   2. a fresh browser context signs up through the debug API (onlineRegister, netCharacter)
 *      and quick-joins the same session;
 *   3. after --warmup seconds, --window seconds of measurement in the browser:
 *      - net-replication system CPU per frame (the engine profiler's smoothed per-system ms,
 *        sampled every 500 ms and averaged), the whole frame's CPU (frameCpuMs) and render
 *        submission CPU;
 *      - draw calls and triangles (renderer counters) and JS heap;
 *      - application bytes in/out per second (connection counters: WebSocket payloads,
 *        without TCP/WebSocket framing), snapshots per second, remote players seen, RTT,
 *        estimated snapshot loss;
 *   4. everyone leaves the session explicitly (no held characters linger into the next N).
 *
 * Output: a markdown table on stdout and JSON in --out (default
 * tests/load/results/client-remotes.json). Software rendering (SwiftShader, no GPU here):
 * frame rates are meaningless and are NOT reported; CPU milliseconds of our own systems,
 * draw calls and bandwidth are.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { GameClient, createCharacter, guestLogin } from '../../src/server/testing/gameClient';
import { Rng } from '../../src/shared/math/rng';
import { WS_PATH } from '../../src/shared/net/protocol';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values: args } = parseArgs({
  options: {
    bots: { type: 'string', default: '0,8,16,31' },
    warmup: { type: 'string', default: '8' },
    window: { type: 'string', default: '20' },
    port: { type: 'string', default: '8792' },
    vite: { type: 'string', default: '5191' },
    seed: { type: 'string', default: '7' },
    out: { type: 'string' },
  },
});
const COUNTS = args.bots.split(',').map(Number).filter((n) => n >= 0);
const WARMUP_S = Number(args.warmup);
const WINDOW_S = Number(args.window);
const PORT = Number(args.port);
const VITE = Number(args.vite);
const HTTP = `http://127.0.0.1:${PORT}`;
const OUT = args.out ?? join(APP_ROOT, 'tests', 'load', 'results', 'client-remotes.json');

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function up(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1_000) })).ok;
  } catch {
    return false;
  }
}

// --- bots ------------------------------------------------------------------------------------------

interface Bot {
  client: GameClient;
  timer: NodeJS.Timeout | null;
}

async function startBot(i: number, rng: Rng): Promise<Bot> {
  const g = await guestLogin(HTTP);
  await createCharacter(HTTP, g.token, `Bot ${String(i + 1).padStart(2, '0')}`);
  const client = await GameClient.connect(`ws://127.0.0.1:${PORT}${WS_PATH}`);
  await client.hello(g.token);
  const j = await client.join({ mode: 'matchmake' });
  const [sx, sy, sz] = j.spawn.p;
  const r = 6 + rng.next() * 24;
  const speed = 1.5 + rng.next() * 4.5;
  const dir = rng.next() < 0.5 ? 1 : -1;
  const a0 = rng.next() * Math.PI * 2;
  // a circle through the arrival point, so the first Move is where the server put the bot
  const cx = sx - Math.sin(a0) * r;
  const cz = sz + Math.cos(a0) * r;
  const w = (dir * speed) / r;
  const t0 = performance.now();
  const bot: Bot = { client, timer: null };
  bot.timer = setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const a = a0 + w * t;
    const x = cx + Math.sin(a) * r;
    const z = cz - Math.cos(a) * r;
    const vx = Math.cos(a) * w * r;
    const vz = Math.sin(a) * w * r;
    client.sendMove({ x, y: sy, z, heading: Math.atan2(vx, -vz), vx, vy: 0, vz, mode: 'onfoot', vehicle: null });
  }, 50);
  return bot;
}

async function stopBot(b: Bot): Promise<void> {
  if (b.timer) clearInterval(b.timer);
  await b.client.leave().catch(() => undefined);
  b.client.close();
}

// --- browser ---------------------------------------------------------------------------------------

async function call<T>(page: Page, expr: string): Promise<T> {
  return (await page.evaluate(expr)) as T;
}

interface NetState {
  sessionId: string | null;
  remoteCount: number;
  rttMs: number;
  loss: number;
  stats: { bytesIn: number; bytesOut: number; snapshots: number; snapshotErrors: number; corrections: number };
}

interface Stats {
  systemsMs: Record<string, number>;
  render: { drawCalls: number; triangles: number };
  heapMB: number | null;
  custom: Record<string, number>;
}

interface Row {
  bots: number;
  remotesSeen: number;
  replicationMs: number;
  replicationMsMax: number;
  frameCpuMs: number;
  renderCpuMs: number;
  drawCalls: number;
  triangles: number;
  heapMB: number | null;
  kbpsIn: number;
  kbpsOut: number;
  snapshotsPerS: number;
  rttMs: number;
  loss: number;
  corrections: number;
  snapshotErrors: number;
}

async function measure(browser: Browser, n: number, stamp: string): Promise<Row> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${VITE}/?quality=low&mode=online&nohub&server=${encodeURIComponent(`http://localhost:${PORT}`)}`);
  await page.waitForFunction('window.__ISLA__?.ready === true || !!window.__ISLA__?.error', undefined, { timeout: 120_000 });
  const user = `cl_${stamp}_${n}`;
  await call(page, `window.__ISLA__.call('onlineRegister', '${user}', 'measure-remotes-1')`);
  await call(page, `window.__ISLA__.call('netCharacter', 'Observer')`);
  const joined = await call<{ sessionId?: string; error?: string }>(page, `window.__ISLA__.call('quickJoin')`);
  if (!joined.sessionId) throw new Error(`browser could not join: ${JSON.stringify(joined)}`);
  await sleep(WARMUP_S * 1000);
  const net = () => call<NetState>(page, `window.__ISLA__.call('netState')`);
  const stats = () => call<Stats>(page, `window.__ISLA__.call('stats')`);
  const a = await net();
  const t0 = performance.now();
  const rep: number[] = [];
  const frame: number[] = [];
  const render: number[] = [];
  const seen: number[] = [];
  let last: Stats | null = null;
  while (performance.now() - t0 < WINDOW_S * 1000) {
    await sleep(500);
    const s = await stats();
    last = s;
    rep.push(s.systemsMs['net-replication'] ?? 0);
    render.push(s.systemsMs['render'] ?? 0);
    frame.push(s.custom['frameCpuMs'] ?? 0);
    seen.push((await net()).remoteCount);
  }
  const b = await net();
  const dt = (performance.now() - t0) / 1000;
  const avg = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / Math.max(1, xs.length);
  await call(page, `window.__ISLA__.call('netLeave')`);
  await ctx.close();
  if (errors.length) console.warn(`[client-remotes] page errors with ${n} bots:\n${errors.join('\n')}`);
  return {
    bots: n,
    remotesSeen: Math.round(avg(seen) * 10) / 10,
    replicationMs: round(avg(rep), 3),
    replicationMsMax: round(Math.max(...rep), 3),
    frameCpuMs: round(avg(frame), 2),
    renderCpuMs: round(avg(render), 3),
    drawCalls: last?.render.drawCalls ?? 0,
    triangles: last?.render.triangles ?? 0,
    heapMB: last?.heapMB === null || last?.heapMB === undefined ? null : round(last.heapMB, 1),
    kbpsIn: round(((b.stats.bytesIn - a.stats.bytesIn) * 8) / dt / 1000, 1),
    kbpsOut: round(((b.stats.bytesOut - a.stats.bytesOut) * 8) / dt / 1000, 1),
    snapshotsPerS: round((b.stats.snapshots - a.stats.snapshots) / dt, 1),
    rttMs: b.rttMs,
    loss: b.loss,
    corrections: b.stats.corrections - a.stats.corrections,
    snapshotErrors: b.stats.snapshotErrors,
  };
}

function round(v: number, d: number): number {
  const k = 10 ** d;
  return Math.round(v * k) / k;
}

// --- main ------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  const owned: ChildProcess[] = [];
  if (await up(`${HTTP}/health`)) throw new Error(`port ${PORT} is busy: stop that server or pass --port`);
  const server = spawn(join(APP_ROOT, 'node_modules/.bin/tsx'), ['src/server/testing/e2eServer.ts'], {
    cwd: APP_ROOT,
    env: { ...process.env, SERVER_PORT: String(PORT), LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
  });
  owned.push(server);
  if (!(await up(`http://localhost:${VITE}/`))) {
    owned.push(spawn('npx', ['vite', '--port', String(VITE), '--strictPort'], { cwd: APP_ROOT, stdio: 'ignore', detached: true }));
  }
  const stop = () => {
    for (const p of owned) if (p.pid) {
      try {
        process.kill(-p.pid, 'SIGTERM');
      } catch {
        // gone
      }
    }
  };
  process.on('SIGINT', () => {
    stop();
    process.exit(130);
  });
  try {
    for (let i = 0; i < 120 && !(await up(`${HTTP}/health`)); i++) await sleep(500);
    for (let i = 0; i < 120 && !(await up(`http://localhost:${VITE}/`)); i++) await sleep(500);
    const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    const rows: Row[] = [];
    const stamp = Date.now().toString(36).slice(-5);
    try {
      for (const n of COUNTS) {
        const rng = new Rng(Number(args.seed) + n);
        const bots: Bot[] = [];
        for (let i = 0; i < n; i++) bots.push(await startBot(i, rng));
        const row = await measure(browser, n, stamp);
        rows.push(row);
        console.log(`[client-remotes] ${n} bots: ${JSON.stringify(row)}`);
        for (const b of bots) await stopBot(b);
        await sleep(1_000);
      }
    } finally {
      await browser.close();
    }
    const table = [
      '| bots | remotes seen | net-replication ms/frame (avg / max sample) | frame CPU ms | render CPU ms | draw calls | triangles | heap MB | kbit/s in | kbit/s out | snapshots/s | RTT ms | corrections |',
      '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...rows.map(
        (r) =>
          `| ${r.bots} | ${r.remotesSeen} | ${r.replicationMs} / ${r.replicationMsMax} | ${r.frameCpuMs} | ${r.renderCpuMs} | ${r.drawCalls} | ${r.triangles} | ${r.heapMB ?? '-'} | ${r.kbpsIn} | ${r.kbpsOut} | ${r.snapshotsPerS} | ${r.rttMs} | ${r.corrections} |`,
      ),
    ].join('\n');
    console.log(`\n${table}\n`);
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(
      OUT,
      JSON.stringify(
        { at: new Date().toISOString(), machine: { cpus: cpus().length, model: cpus()[0]?.model ?? null, platform: platform(), release: release() }, warmupS: WARMUP_S, windowS: WINDOW_S, rows },
        null,
        2,
      ),
    );
    console.log(`[client-remotes] wrote ${OUT}`);
  } finally {
    stop();
  }
}

await main();
