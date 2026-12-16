import { App, redactUrl } from './app';
import { ConfigError, loadConfig, loadDotEnv } from './config';
import { createLogger } from './log';

/**
 * Isla Santos server process entry point (`npm run server`, or `node dist/server/main.mjs`
 * in the deploy image).
 *
 * Reads `.env` (real environment variables win), validates the configuration, starts the
 * App and turns SIGTERM/SIGINT into a graceful shutdown with a hard deadline of
 * SHUTDOWN_GRACE_MS + 5 s. A second signal exits immediately. Exit codes: 0 clean stop,
 * 1 startup failure or crash, 2 invalid configuration.
 */

loadDotEnv();
let cfg;
try {
  cfg = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(2);
  }
  throw err;
}

const log = createLogger(cfg.logLevel, { svc: 'isla-server', serverId: cfg.serverId });
log.info(
  { env: cfg.env, host: cfg.host, port: cfg.port, db: `${cfg.db.host}:${cfg.db.port}/${cfg.db.database}`, redis: redactUrl(cfg.redis.url) },
  '[server] starting',
);
const app = new App(cfg, log);
let exitCode = 0;
let signals = 0;

async function shutdown(reason: string, code: number): Promise<void> {
  exitCode = Math.max(exitCode, code);
  const deadline = setTimeout(() => {
    log.error({ reason }, '[server] shutdown deadline exceeded: exiting now');
    process.exit(1);
  }, cfg!.shutdownGraceMs + 5_000);
  deadline.unref();
  try {
    await app.stop(reason);
  } catch (err) {
    log.error({ err }, '[server] error during shutdown');
    exitCode = 1;
  }
  log.flush();
  process.exit(exitCode);
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    if (++signals > 1) {
      log.warn({ signal: sig }, '[server] second signal: exiting immediately');
      process.exit(1);
    }
    void shutdown(sig, 0);
  });
}
process.on('uncaughtException', (err) => {
  log.fatal({ err }, '[server] uncaught exception');
  void shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (err) => {
  log.fatal({ err }, '[server] unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});

try {
  await app.start();
} catch (err) {
  log.fatal({ err }, '[server] startup failed');
  await shutdown('startup failed', 1);
}
