import { pino, type Logger } from 'pino';

/**
 * Structured JSON logging (pino). One root logger per server process; subsystems log through
 * child loggers carrying `mod` (db, redis, auth, game, rpc, http...), plus ids such as
 * accountId/sessionId where relevant. Never log secrets, tokens or passwords.
 */
export type Log = Logger;

export function createLogger(level: string, base: Record<string, unknown> = {}): Log {
  return pino({
    level,
    base: { ...base },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: ['password', 'token', 'refreshToken', 'accessToken', '*.password', '*.token'], censor: '[redacted]' },
    formatters: { level: (label) => ({ level: label }) },
  });
}

/** A logger that discards everything (tests). */
export function silentLogger(): Log {
  return pino({ level: 'silent' });
}
