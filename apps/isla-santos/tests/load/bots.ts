/**
 * Game-server load test: N bot players against ONE server process; the bots run in THIS
 * process, the server in a child process, so their CPU is measured apart.
 *
 *   npx tsx tests/load/bots.ts --bots 8,16,32,64 --layout downtown --warmup 15 --window 60
 *
 * For each N:
 *   1. a throwaway schema in the TEST database (migrated) and a Redis key prefix (db 15);
 *   2. the real server (`node --import tsx src/server/main.ts`, or with --server bundle the
 *      deploy bundle dist/server/main.mjs) on port 8791 with production rates (30 Hz tick,
 *      20 Hz snapshots, interest 250 m / 900 m) and SESSION_CAPACITY 64;
 *   3. N guests signed up over HTTP, their characters placed on the downtown street grid
 *      (saved position), N headless GameClients (real WebSockets, the real binary protocol)
 *      that say Hello and matchmake: they all land in one public session;
 *   4. the bots play: ~60 % pedestrians walk, jog or run the sidewalks and wait at crossings,
 *      draw a pistol and fire three shots every ~20 s; ~40 % drivers take their starter car
 *      out of the garage, get in and drive the lanes at 12-22 m/s (accelerating at 3 m/s^2,
 *      braking for turns and red lights). Every bot reports its state at 20 Hz, acknowledges
 *      corrections like the real client, calls character.state every ~30 s and chats every
 *      ~45 s. All randomness is seeded (--seed), so runs are repeatable;
 *   5. after --warmup seconds, a --window second measurement: server tick time p50/p95/p99/max
 *      (GET /metrics, whose percentile window is the last 60 s: keep --window 60), server CPU
 *      (utime+stime from /proc/<pid>/stat; 100 % = one core), memory (VmRSS, VmHWM, V8 heap),
 *      bytes per second per client (server payload counters and the bots' TCP socket
 *      counters, which include WebSocket framing), snapshots per second, players visible per
 *      bot, moves accepted/rejected, every correction an honest bot received (expected: 0)
 *      and this process's own CPU (to show the load generator was not the bottleneck).
 *
 * Output: a markdown table on stdout and JSON in --out (default tests/load/results/).
 * Requires tools/dev-services.sh up. Linux only (/proc).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { saveCharacterState } from '../../src/server/db/repo/characters';
import { MapCollision } from '../../src/server/game/collision';
import { GameClient, createCharacter, guestLogin, idemKey } from '../../src/server/testing/gameClient';
import { openTestDb, openTestRedis, type TestDb, type TestRedis } from '../../src/server/testing/testEnv';
import { Rng } from '../../src/shared/math/rng';
import { WS_PATH } from '../../src/shared/net/protocol';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const { values: args } = parseArgs({
  options: {
    bots: { type: 'string', default: '8,16,32,64' },
    layout: { type: 'string', default: 'downtown' },
    drivers: { type: 'string', default: '0.4' },
    warmup: { type: 'string', default: '15' },
    window: { type: 'string', default: '60' },
    port: { type: 'string', default: '8791' },
    seed: { type: 'string', default: '1' },
    capacity: { type: 'string', default: '64' },
    out: { type: 'string' },
    logs: { type: 'string', default: '/tmp/isla-load' },
    /** tsx: src/server/main.ts through tsx; bundle: dist/server/main.mjs (node deploy/build-server.mjs first). */
    server: { type: 'string', default: 'tsx' },
  },
});

const COUNTS = args.bots.split(',').map(Number).filter((n) => n > 0);
const LAYOUTS = { downtown: 4, hotspot: 1 } as const;
type Layout = keyof typeof LAYOUTS;
if (!(args.layout in LAYOUTS)) throw new Error(`--layout must be one of ${Object.keys(LAYOUTS).join(', ')}`);
const LAYOUT = args.layout as Layout;
const DRIVER_SHARE = Number(args.drivers);
const WARMUP_S = Number(args.warmup);
const WINDOW_S = Number(args.window);
const PORT = Number(args.port);
const SEED = Number(args.seed);
const CAPACITY = Number(args.capacity);
const OUT = args.out ?? join(APP_ROOT, 'tests', 'load', 'results', `bots-${LAYOUT}.json`);
const LOG_DIR = args.logs;
if (args.server !== 'tsx' && args.server !== 'bundle') throw new Error('--server must be tsx or bundle');
const SERVER_CMD = args.server === 'bundle' ? ['--enable-source-maps', 'dist/server/main.mjs'] : ['--import', 'tsx', 'src/server/main.ts'];

const MOVE_INTERVAL_MS = 50;
const PISTOL = 'weapon:viper_9mm';
const CLK_TCK = 100;
/** Downtown street grid (data/world/isla-santos.map.json: downtown, grid, 115 m blocks, seed 0,0). */
const BLOCK_M = 115;
const GROUND_Y = 40;
const CHAT_LINES = [
  'anyone near the plaza?',
  'traffic on 3rd is a nightmare',
  'meet at the Banning docks later',
  'who parked a Civica on the sidewalk',
  'heading downtown',
  'lunch at the food trucks',
] as const;

// --- street-grid routes ---------------------------------------------------------------------

/** 0 north (-z), 1 east (+x), 2 south (+z), 3 west (-x): heading = dir * PI/2. */
const DIRS: ReadonlyArray<readonly [number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];

interface Waypoint {
  x: number;
  z: number;
  /** Speed to arrive at (m/s). */
  vEnd: number;
  /** Seconds to wait there (crossing, red light). */
  wait: number;
}

/**
 * Lane-following route on the grid: lane points sit `offset` m to the right of the street
 * centre line and are inset at corners, so turns are short diagonal hops (no jumps).
 */
class Route {
  i: number;
  j: number;
  dir: number;
  constructor(
    readonly range: number,
    readonly offset: number,
    readonly rng: Rng,
    readonly speeds: () => number,
    readonly kind: 'walker' | 'driver',
  ) {
    this.i = rng.int(-range, range);
    this.j = rng.int(-range, range);
    this.dir = this.#validDirs(this.i, this.j, -1)[0]!;
  }

  #validDirs(i: number, j: number, from: number): number[] {
    const out: number[] = [];
    for (let d = 0; d < 4; d++) {
      const ni = i + DIRS[d]![0];
      const nj = j + DIRS[d]![1];
      if (Math.abs(ni) > this.range || Math.abs(nj) > this.range) continue;
      if (from >= 0 && d === (from + 2) % 4) continue; // no U-turns unless stuck
      out.push(d);
    }
    if (out.length === 0) out.push((from + 2) % 4);
    return this.rng.shuffle(out);
  }

  lanePoint(i: number, j: number, dir: number, atEnd: boolean): { x: number; z: number } {
    const [ux, uz] = DIRS[dir]!;
    const rx = -uz;
    const rz = ux;
    const o = this.offset;
    const s = atEnd ? -o : o;
    return { x: i * BLOCK_M + rx * o + ux * s, z: j * BLOCK_M + rz * o + uz * s };
  }

  /** Waypoints for the next block (lane start, lane end) and the choice of the next turn. */
  next(cruise: number): Waypoint[] {
    const [dx, dz] = DIRS[this.dir]!;
    const ni = this.i + dx;
    const nj = this.j + dz;
    // prefer straight on, then a turn
    const options = this.#validDirs(ni, nj, this.dir);
    const straight = options.includes(this.dir) && this.rng.chance(0.55);
    const nextDir = straight ? this.dir : options.find((d) => d !== this.dir) ?? options[0]!;
    const turning = nextDir !== this.dir;
    const start = this.lanePoint(this.i, this.j, this.dir, false);
    const end = this.lanePoint(ni, nj, this.dir, true);
    let vEnd: number;
    let wait = 0;
    if (this.kind === 'driver') {
      const red = this.rng.chance(0.25);
      vEnd = red ? 0 : turning ? 5 : cruise;
      if (red) wait = this.rng.range(2, 6);
    } else {
      const cross = this.rng.chance(0.35);
      vEnd = cross ? 0 : cruise;
      if (cross) wait = this.rng.range(0.5, 4);
    }
    this.i = ni;
    this.j = nj;
    this.dir = nextDir;
    return [
      { x: start.x, z: start.z, vEnd: this.kind === 'driver' && turning ? 5 : cruise, wait: 0 },
      { x: end.x, z: end.z, vEnd, wait },
    ];
  }
}

/** Follows waypoints with bounded acceleration and braking; heading follows the motion. */
class Mover {
  x = 0;
  z = 0;
  heading = 0;
  v = 0;
  cruise: number;
  waitUntil = 0;
  readonly path: Waypoint[] = [];

  constructor(
    readonly route: Route,
    readonly accel: number,
    readonly brake: number,
  ) {
    this.cruise = route.speeds();
    this.#refill();
    const first = this.path[0]!;
    this.x = first.x;
    this.z = first.z;
    this.path.shift();
    this.heading = this.#headingTo(this.path[0]!);
  }

  #headingTo(w: Waypoint): number {
    return Math.atan2(w.x - this.x, -(w.z - this.z));
  }

  #refill(): void {
    while (this.path.length < 4) {
      this.cruise = this.route.speeds();
      this.path.push(...this.route.next(this.cruise));
    }
  }

  /** Highest speed from which every waypoint ahead can still be met. */
  #vLimit(): number {
    let dist = 0;
    let px = this.x;
    let pz = this.z;
    let lim = this.cruise;
    for (let k = 0; k < 3 && k < this.path.length; k++) {
      const w = this.path[k]!;
      dist += Math.hypot(w.x - px, w.z - pz);
      px = w.x;
      pz = w.z;
      lim = Math.min(lim, Math.sqrt(w.vEnd * w.vEnd + 2 * this.brake * dist));
      if (w.wait > 0) break;
    }
    return lim;
  }

  step(dt: number, now: number): void {
    if (now < this.waitUntil) {
      this.v = 0;
      return;
    }
    const target = this.#vLimit();
    this.v = this.v < target ? Math.min(target, this.v + this.accel * dt) : Math.max(target, this.v - 2 * this.brake * dt);
    let travel = this.v * dt;
    while (travel > 0 && this.path.length) {
      const w = this.path[0]!;
      const dx = w.x - this.x;
      const dz = w.z - this.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-6) this.heading = Math.atan2(dx, -dz);
      if (d > travel) {
        this.x += (dx / d) * travel;
        this.z += (dz / d) * travel;
        break;
      }
      this.x = w.x;
      this.z = w.z;
      travel -= d;
      this.path.shift();
      this.#refill();
      if (w.wait > 0) {
        this.waitUntil = now + w.wait * 1000;
        this.v = 0;
        break;
      }
    }
  }

  /** Adopt a server-authoritative position (correction or seat change). */
  adopt(x: number, z: number): void {
    this.x = x;
    this.z = z;
    this.v = 0;
  }
}

// --- bots -----------------------------------------------------------------------------------

interface BotStats {
  moves: number;
  corrections: Record<string, number>;
  shots: number;
  rpcErrors: number;
  chats: number;
}

class Bot {
  client!: GameClient;
  token = '';
  characterId = '';
  readonly mover: Mover;
  readonly stats: BotStats = { moves: 0, corrections: {}, shots: 0, rpcErrors: 0, chats: 0 };
  nextMoveAt = 0;
  lastStepAt = 0;
  nextShotAt = 0;
  shotsLeft = 0;
  holsterAt = 0;
  armed = false;
  nextStateAt = 0;
  nextChatAt = 0;
  seenCorrections = 0;
  joinMs = 0;
  sessionId = '';
  ready = false;

  constructor(
    readonly index: number,
    readonly role: 'walker' | 'driver',
    readonly rng: Rng,
    range: number,
  ) {
    const speeds =
      role === 'driver'
        ? () => rng.range(12, 22)
        : () => {
            const r = rng.next();
            return r < 0.7 ? rng.range(1.3, 1.8) : r < 0.9 ? rng.range(3, 4) : rng.range(5, 6.5);
          };
    const route = new Route(range, role === 'driver' ? 3 : 8, rng, speeds, role);
    this.mover = role === 'driver' ? new Mover(route, 3, 5) : new Mover(route, 4, 6);
  }

  /** Called by the scheduler every few ms; sends a Move when one is due. */
  pump(now: number): void {
    const c = this.client;
    if (!this.ready || !c.open) return;
    if (c.corrections.length !== this.seenCorrections) {
      for (let k = this.seenCorrections; k < c.corrections.length; k++) {
        const r = c.corrections[k]!.reason;
        this.stats.corrections[r] = (this.stats.corrections[r] ?? 0) + 1;
      }
      this.seenCorrections = c.corrections.length;
      this.mover.adopt(c.pos.x, c.pos.z);
    }
    if (now < this.nextMoveAt) return;
    this.nextMoveAt = Math.max(this.nextMoveAt + MOVE_INTERVAL_MS, now + MOVE_INTERVAL_MS / 2);
    const dt = Math.min(0.5, (now - this.lastStepAt) / 1000);
    this.lastStepAt = now;
    const m = this.mover;
    m.step(dt, now);
    const vx = Math.sin(m.heading) * m.v;
    const vz = -Math.cos(m.heading) * m.v;
    if (this.role === 'driver') {
      c.sendMove({ x: m.x, y: GROUND_Y, z: m.z, heading: m.heading, vx, vy: 0, vz, mode: 'vehicle', vehicle: { heading: m.heading, speed: m.v, throttle: m.v < m.cruise ? 0.7 : 0.25, steer: 0 } });
    } else {
      let weapon: string | null | undefined;
      if (this.shotsLeft > 0 && !this.armed) {
        weapon = PISTOL;
        this.armed = true;
      } else if (this.armed && this.shotsLeft === 0 && now >= this.holsterAt) {
        weapon = null;
        this.armed = false;
      }
      c.sendMove({ x: m.x, y: GROUND_Y, z: m.z, heading: m.heading, vx, vy: 0, vz, mode: 'onfoot', weapon });
    }
    this.stats.moves++;
    this.#actions(now);
  }

  #actions(now: number): void {
    const c = this.client;
    const m = this.mover;
    if (this.role === 'walker') {
      if (this.shotsLeft === 0 && now >= this.nextShotAt) {
        this.shotsLeft = 3;
        this.nextShotAt = now + 100;
      } else if (this.shotsLeft > 0 && now >= this.nextShotAt && this.armed) {
        const pitch = 0.35;
        c.fire({
          w: PISTOL,
          o: [m.x, GROUND_Y + 1.5, m.z],
          d: [Math.sin(m.heading) * Math.cos(pitch), Math.sin(pitch), -Math.cos(m.heading) * Math.cos(pitch)],
        });
        this.stats.shots++;
        this.shotsLeft--;
        this.nextShotAt = this.shotsLeft > 0 ? now + 250 : now + this.rng.range(17_000, 23_000);
        if (this.shotsLeft === 0) this.holsterAt = now + 2_000;
      }
    }
    if (now >= this.nextStateAt) {
      this.nextStateAt = now + this.rng.range(25_000, 35_000);
      c.rpc('character.state').then(
        (r) => {
          if (!r.ok) this.stats.rpcErrors++;
        },
        () => this.stats.rpcErrors++,
      );
    }
    if (now >= this.nextChatAt) {
      this.nextChatAt = now + this.rng.range(40_000, 50_000);
      c.chat(this.rng.pick(CHAT_LINES));
      this.stats.chats++;
    }
  }

  /** Drop what the client keeps for tests (events, chats...) so memory stays flat. */
  trim(): void {
    const c = this.client;
    c.events.length = 0;
    c.chats.length = 0;
    c.playersJoined.length = 0;
    c.playersLeft.length = 0;
    c.errors.length = 0;
    if (c.corrections.length > 1000) {
      c.corrections.length = 0;
      this.seenCorrections = 0;
    }
  }
}

/** TCP payload bytes on a client's socket (WebSocket frames incl. headers, and the upgrade). */
function socketBytes(c: GameClient): { read: number; written: number } {
  const s = (c.ws as unknown as { _socket?: { bytesRead: number; bytesWritten: number } })._socket;
  return { read: s?.bytesRead ?? 0, written: s?.bytesWritten ?? 0 };
}

// --- server process -------------------------------------------------------------------------

interface ProcSample {
  cpuTicks: number;
  rssMb: number;
  hwmMb: number;
}

function procSample(pid: number): ProcSample {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  // fields after "(comm)": state is index 0, utime index 11, stime index 12
  const cpuTicks = Number(f[11]) + Number(f[12]);
  const status = readFileSync(`/proc/${pid}/status`, 'utf8');
  const kb = (key: string) => Number(/\s(\d+) kB/.exec(status.split('\n').find((l) => l.startsWith(key)) ?? '')?.[1] ?? 0);
  return { cpuTicks, rssMb: kb('VmRSS:') / 1024, hwmMb: kb('VmHWM:') / 1024 };
}

interface ServerProc {
  child: ChildProcess;
  http: string;
  ws: string;
  metrics(): Promise<any>;
  stop(): Promise<number | null>;
}

async function startServerProcess(env: TestDb, redis: TestRedis, logFile: string): Promise<ServerProc> {
  const metricsToken = randomBytes(18).toString('base64url');
  const childEnv: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (k !== 'NODE_OPTIONS' && !k.startsWith('TSX')) childEnv[k] = v;
  Object.assign(childEnv, {
    NODE_ENV: 'test',
    LOG_LEVEL: 'warn',
    SERVER_HOST: '127.0.0.1',
    SERVER_PORT: String(PORT),
    SERVER_ID: `load-${PORT}`,
    METRICS_TOKEN: metricsToken,
    SHUTDOWN_GRACE_MS: '5000',
    DB_SCHEMA: env.schema,
    DB_MIGRATE_ON_START: 'false',
    DB_POOL_MAX: '10',
    REDIS_URL: redis.cfg.redis.url,
    REDIS_KEY_PREFIX: redis.prefix,
    TOKEN_SECRET: randomBytes(32).toString('hex'),
    TICK_HZ: '30',
    SNAPSHOT_HZ: '20',
    SESSION_CAPACITY: String(CAPACITY),
    MAX_SESSIONS: '64',
    INTEREST_NEAR_M: '250',
    INTEREST_FAR_M: '900',
    INTEREST_FAR_DIVISOR: '4',
    BLIP_INTERVAL_MS: '2000',
    AUTOSAVE_S: '30',
    WORLD_COLLISION: 'map',
    STARTING_CASH: '2500',
    STARTING_BANK: '12500',
    GUEST_ACCOUNTS: 'true',
    RL_AUTH_IP: '100000/1000000',
    RL_GUEST_IP: '100000/1000000',
    RL_CONNECT_IP: '100000/1000000',
    // every bot connects from 127.0.0.1
    MAX_CONNECTIONS_PER_IP: '100000',
  });
  const child = spawn(process.execPath, SERVER_CMD, { cwd: APP_ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(logFile);
  child.stdout!.pipe(log);
  child.stderr!.pipe(log);
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  const http = `http://127.0.0.1:${PORT}`;
  const deadline = performance.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode} (see ${logFile})`);
    try {
      const r = await fetch(`${http}/health`);
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (performance.now() > deadline) throw new Error(`server did not become healthy (see ${logFile})`);
    await sleep(200);
  }
  return {
    child,
    http,
    ws: `ws://127.0.0.1:${PORT}${WS_PATH}`,
    async metrics() {
      const r = await fetch(`${http}/metrics`, { headers: { authorization: `Bearer ${metricsToken}` } });
      if (!r.ok) throw new Error(`/metrics: HTTP ${r.status}`);
      return r.json();
    },
    async stop() {
      if (child.exitCode === null) child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
      const code = await exited;
      clearTimeout(timer);
      log.end();
      return code;
    },
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function pool<T>(items: readonly T[], concurrency: number, fn: (t: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      for (let i = next++; i < items.length; i = next++) await fn(items[i]!);
    }),
  );
}

function pct(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

// --- one run --------------------------------------------------------------------------------

async function run(n: number): Promise<Record<string, unknown>> {
  const env = await openTestDb();
  if (!env) throw new Error('PostgreSQL unavailable: bash tools/dev-services.sh up');
  const redis = await openTestRedis();
  if (!redis) {
    await env.drop();
    throw new Error('Redis unavailable: bash tools/dev-services.sh up');
  }
  mkdirSync(LOG_DIR, { recursive: true });
  const logFile = join(LOG_DIR, `server-${LAYOUT}-${n}.log`);
  let server: ServerProc | null = null;
  const bots: Bot[] = [];
  let timer: NodeJS.Timeout | null = null;
  try {
    server = await startServerProcess(env, redis, logFile);
    const srv = server;
    const rng = new Rng(SEED * 7919 + n);
    const range = LAYOUTS[LAYOUT];
    const water = new MapCollision();
    for (let i = -range; i <= range; i++) {
      for (let j = -range; j <= range; j++) {
        if (water.waterLevel(i * BLOCK_M, j * BLOCK_M) !== null) throw new Error(`grid point ${i},${j} is in water`);
      }
    }
    const drivers = Math.round(n * DRIVER_SHARE);
    for (let i = 0; i < n; i++) bots.push(new Bot(i, i < drivers ? 'driver' : 'walker', rng.fork(i), range));

    // sign up and place every character (setup, not measured)
    const tSetup = performance.now();
    await pool(bots, 8, async (b) => {
      const g = await guestLogin(srv.http);
      b.token = g.token;
      b.characterId = await createCharacter(srv.http, g.token, `Load Bot ${b.index}`);
      const m = b.mover;
      await saveCharacterState(env.db, b.characterId, { position: { x: m.x, y: GROUND_Y, z: m.z, heading: m.heading }, health: 100, armor: 0, sessionId: null });
    });
    // connect, Hello, matchmake
    await pool(bots, 8, async (b) => {
      b.client = await GameClient.connect(srv.ws);
      const t0 = performance.now();
      await b.client.hello(b.token);
      const j = await b.client.join({ mode: 'matchmake' });
      b.joinMs = performance.now() - t0;
      b.sessionId = j.sessionId;
      b.mover.adopt(b.client.pos.x, b.client.pos.z);
    });
    // walkers buy a pistol; drivers take the starter car out and get in
    await pool(bots, 8, async (b) => {
      const c = b.client;
      if (b.role === 'walker') {
        await c.call('shop.buyWeapon', { weaponId: PISTOL }, idemKey());
      } else {
        const list = await c.call<{ vehicles: Array<{ id: string }> }>('garage.list');
        const out = await c.call<{ netId: string }>('garage.retrieve', { vehicleId: list.vehicles[0]!.id });
        await c.call('vehicle.enter', { netId: Number(out.netId) });
        await c.waitFor(() => c.corrections.some((x) => x.reason === 'seat'), 5_000, 'seat change');
      }
    });
    const setupS = (performance.now() - tSetup) / 1000;
    const sessions = new Set(bots.map((b) => b.sessionId)).size;

    // play
    const start = performance.now();
    bots.forEach((b, i) => {
      b.seenCorrections = 0;
      b.stats.corrections = {};
      b.lastStepAt = start;
      b.nextMoveAt = start + (i * MOVE_INTERVAL_MS) / n;
      b.nextShotAt = start + b.rng.range(2_000, 20_000);
      b.nextStateAt = start + b.rng.range(1_000, 30_000);
      b.nextChatAt = start + b.rng.range(5_000, 45_000);
      b.ready = true;
    });
    timer = setInterval(() => {
      const now = performance.now();
      for (const b of bots) b.pump(now);
    }, 5);
    const trimmer = setInterval(() => bots.forEach((b) => b.trim()), 5_000);
    process.stdout.write(`[load] ${n} bots (${drivers} drivers) in ${sessions} session(s), setup ${r1(setupS)} s; warm-up ${WARMUP_S} s\n`);
    await sleep(WARMUP_S * 1000);

    // measured window
    const pid = srv.child.pid!;
    const m0 = await srv.metrics();
    const p0 = procSample(pid);
    const c0 = process.cpuUsage();
    const t0 = performance.now();
    const s0 = bots.map((b) => ({ sock: socketBytes(b.client), snaps: b.client.snapshots, snapBytes: b.client.snapshotBytes, bytesIn: b.client.bytesIn, bytesOut: b.client.bytesOut, moves: b.stats.moves }));
    const corr0 = bots.map((b) => ({ ...b.stats.corrections }));
    const shots0 = bots.reduce((a, b) => a + b.stats.shots, 0);
    let peakRss = p0.rssMb;
    let visibleSum = 0;
    let visibleSamples = 0;
    const cpuPerSecond: number[] = [];
    let prev = p0;
    let prevAt = t0;
    for (let s = 0; s < WINDOW_S; s++) {
      await sleep(1000);
      const p = procSample(pid);
      const at = performance.now();
      cpuPerSecond.push(((p.cpuTicks - prev.cpuTicks) / CLK_TCK / ((at - prevAt) / 1000)) * 100);
      prev = p;
      prevAt = at;
      peakRss = Math.max(peakRss, p.rssMb);
      for (const b of bots) {
        const f = b.client.decoder.latest;
        if (f) {
          visibleSum += f.pCount;
          visibleSamples++;
        }
      }
    }
    const m1 = await srv.metrics();
    const p1 = procSample(pid);
    const c1 = process.cpuUsage(c0);
    const wallS = (performance.now() - t0) / 1000;
    clearInterval(timer);
    timer = null;
    clearInterval(trimmer);

    const per = bots.map((b, i) => {
      const s = s0[i]!;
      const sock = socketBytes(b.client);
      return {
        downTcp: (sock.read - s.sock.read) / wallS,
        upTcp: (sock.written - s.sock.written) / wallS,
        down: (b.client.bytesIn - s.bytesIn) / wallS,
        up: (b.client.bytesOut - s.bytesOut) / wallS,
        snapsPerS: (b.client.snapshots - s.snaps) / wallS,
        snapBytes: (b.client.snapshotBytes - s.snapBytes) / Math.max(1, b.client.snapshots - s.snaps),
        movesPerS: (b.stats.moves - s.moves) / wallS,
        open: b.client.open,
      };
    });
    const avg = (f: (x: (typeof per)[number]) => number) => per.reduce((a, x) => a + f(x), 0) / per.length;
    const min = (f: (x: (typeof per)[number]) => number) => Math.min(...per.map(f));
    const max = (f: (x: (typeof per)[number]) => number) => Math.max(...per.map(f));
    const corrections: Record<string, number> = {};
    bots.forEach((b, i) => {
      for (const [k, v] of Object.entries(b.stats.corrections)) corrections[k] = (corrections[k] ?? 0) + v - (corr0[i]![k] ?? 0);
    });
    for (const k of Object.keys(corrections)) if (corrections[k] === 0) delete corrections[k];
    const joinSorted = bots.map((b) => b.joinMs).sort((a, b) => a - b);
    const cpuSorted = [...cpuPerSecond].sort((a, b) => a - b);
    const result = {
      server: args.server,
      bots: n,
      drivers,
      layout: LAYOUT,
      sessions,
      serverSessions: m1.sessions.local,
      serverPlayers: m1.players.local,
      setupS: r1(setupS),
      joinMs: { p50: Math.round(pct(joinSorted, 50)), p95: Math.round(pct(joinSorted, 95)), max: Math.round(pct(joinSorted, 100)) },
      windowS: r1(wallS),
      tickMs: { p50: m1.tick.p50Ms, p95: m1.tick.p95Ms, p99: m1.tick.p99Ms, mean: m1.tick.meanMs, max: m1.tick.windowMaxMs, samples: m1.tick.samples },
      ticksInWindow: m1.tick.ticks - m0.tick.ticks,
      lateTicks: m1.tick.late - m0.tick.late,
      snapshotBuildMs: m1.game.snapshotMs,
      serverCpuPercent: r1(((p1.cpuTicks - p0.cpuTicks) / CLK_TCK / wallS) * 100),
      serverCpuPeak1sPercent: r1(pct(cpuSorted, 100)),
      serverRssMb: { end: Math.round(p1.rssMb), peakInWindow: Math.round(peakRss), hwm: Math.round(p1.hwmMb) },
      serverHeapUsedMb: m1.process.heapUsedMb,
      eventLoopDelayMs: m1.process.eventLoopDelayMs,
      serverPayloadOutBps: Math.round((m1.net.bytesOutTotal - m0.net.bytesOutTotal) / wallS),
      serverPayloadInBps: Math.round((m1.net.bytesInTotal - m0.net.bytesInTotal) / wallS),
      perClient: {
        downPayloadBps: Math.round(avg((x) => x.down)),
        upPayloadBps: Math.round(avg((x) => x.up)),
        downTcpBps: { avg: Math.round(avg((x) => x.downTcp)), min: Math.round(min((x) => x.downTcp)), max: Math.round(max((x) => x.downTcp)) },
        upTcpBps: Math.round(avg((x) => x.upTcp)),
        snapshotsPerS: r2(avg((x) => x.snapsPerS)),
        snapshotBytes: Math.round(avg((x) => x.snapBytes)),
        movesPerS: r2(avg((x) => x.movesPerS)),
      },
      visiblePlayersAvg: r1(visibleSamples ? visibleSum / visibleSamples : 0),
      movesAccepted: m1.game.movesAccepted - m0.game.movesAccepted,
      movesRejected: m1.game.movesRejected - m0.game.movesRejected,
      snapshotsSent: m1.game.snapshotsSent - m0.game.snapshotsSent,
      snapshotsSkipped: m1.game.snapshotsSkipped - m0.game.snapshotsSkipped,
      shotsFired: bots.reduce((a, b) => a + b.stats.shots, 0) - shots0,
      shotsAccepted: m1.game.shotsAccepted - m0.game.shotsAccepted,
      shotsRejected: m1.game.shotsRejected - m0.game.shotsRejected,
      rpcCalls: m1.game.rpcCalls - m0.game.rpcCalls,
      rpcErrors: m1.game.rpcErrors - m0.game.rpcErrors,
      chatMessages: m1.game.chatMessages - m0.game.chatMessages,
      protocolErrors: m1.game.protocolErrors - m0.game.protocolErrors,
      botCorrections: corrections,
      botsDisconnected: per.filter((x) => !x.open).length,
      botProcessCpuPercent: r1(((c1.user + c1.system) / 1e6 / wallS) * 100),
      dbPool: m1.db.pool,
    };
    return result;
  } finally {
    if (timer) clearInterval(timer);
    for (const b of bots) b.client?.close();
    await sleep(500);
    const code = server ? await server.stop() : null;
    if (code !== null && code !== 0) process.stderr.write(`[load] server exited with ${code} (see ${logFile})\n`);
    await redis.drop();
    await env.drop();
  }
}

// --- main -----------------------------------------------------------------------------------

const machine = {
  cpus: cpus().length,
  cpuModel: cpus()[0]?.model ?? 'unknown',
  memGb: Math.round(totalmem() / 2 ** 30),
  os: `${platform()} ${release()}`,
  node: process.version,
};
const results: Array<Record<string, any>> = [];
for (const n of COUNTS) {
  const r = await run(n);
  results.push(r);
  process.stdout.write(`${JSON.stringify(r)}\n`);
}

const rows = results.map((r) =>
  [
    r.bots, r.sessions, r.tickMs.p50, r.tickMs.p95, r.tickMs.p99, r.tickMs.max, r.lateTicks, r.serverCpuPercent, r.serverRssMb.end,
    r.serverRssMb.hwm, r.serverHeapUsedMb, r.perClient.downTcpBps.avg, r.perClient.upTcpBps, r.perClient.snapshotsPerS, r.perClient.snapshotBytes,
    r.visiblePlayersAvg, `${r.movesRejected}/${r.movesAccepted + r.movesRejected}`, Object.values(r.botCorrections as Record<string, number>).reduce((a, b) => a + b, 0),
    r.botProcessCpuPercent,
  ].join(' | '),
);
const table = [
  '| bots | sessions | tick p50 ms | tick p95 ms | tick p99 ms | tick max ms | late ticks | server CPU % | RSS MB | peak RSS MB | heap MB | down B/s per client | up B/s per client | snapshots/s | snapshot B | visible players | moves rejected | bot corrections | bot process CPU % |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r} |`),
].join('\n');
process.stdout.write(`\n${table}\n`);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  `${JSON.stringify({ at: new Date().toISOString(), machine, args: { server: args.server, layout: LAYOUT, drivers: DRIVER_SHARE, warmupS: WARMUP_S, windowS: WINDOW_S, seed: SEED, capacity: CAPACITY }, results, table }, null, 2)}\n`,
);
process.stdout.write(`\n[load] wrote ${OUT}\n`);
