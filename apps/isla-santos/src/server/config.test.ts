import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config';

/** Configuration parsing: the documented example, defaults, production requirements. */

const EXAMPLE = parseEnv(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.env.example'), 'utf8'));

function problems(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
    return [];
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
}

describe('server config', () => {
  it('accepts .env.example as is (blank values fall back to defaults)', () => {
    const cfg = loadConfig(EXAMPLE);
    expect(cfg.port).toBe(8787);
    expect(cfg.db.migrateOnStart).toBe(true);
    expect(cfg.db.schema).toBeNull();
    expect(cfg.metricsToken).toBeNull();
    expect(cfg.auth.tokenSecretEphemeral).toBe(true); // TOKEN_SECRET is blank in the example
    expect(cfg.rateLimits.authIp).toEqual({ burst: 20, perMinute: 30 });
    expect(cfg.rateLimits.guestIp).toEqual({ burst: 5, perMinute: 3 });
    expect(cfg.corsOrigins).toContain('http://localhost:5173');
  });

  it('uses the test database under NODE_ENV=test', () => {
    expect(loadConfig({ ...EXAMPLE, NODE_ENV: 'test' }).db.database).toBe('isla_santos_test');
    expect(loadConfig({ ...EXAMPLE, NODE_ENV: 'development' }).db.database).toBe('isla_santos');
  });

  it('requires real secrets and a public URL in production', () => {
    const p = problems({ ...EXAMPLE, NODE_ENV: 'production', SERVER_PUBLIC_URL: '' });
    expect(p.join('\n')).toMatch(/TOKEN_SECRET is required/);
    expect(p.join('\n')).toMatch(/DB_PASSWORD/);
    expect(p.join('\n')).toMatch(/SERVER_PUBLIC_URL/);
    const ok = loadConfig({
      ...EXAMPLE, NODE_ENV: 'production', TOKEN_SECRET: 'p'.repeat(40), DB_PASSWORD: 'pw', SERVER_PUBLIC_URL: 'wss://play.example.org/ws',
    });
    expect(ok.auth.tokenSecretEphemeral).toBe(false);
  });

  it('names every invalid variable', () => {
    const p = problems({
      ...EXAMPLE, SERVER_PORT: 'eighty', RL_AUTH_IP: '20 per minute', DB_SCHEMA: 'Bad-Schema', TOKEN_SECRET: 'short', TRUST_PROXY: 'maybe',
    });
    for (const k of ['SERVER_PORT', 'RL_AUTH_IP', 'DB_SCHEMA', 'TOKEN_SECRET', 'TRUST_PROXY']) expect(p.join('\n')).toContain(k);
    expect(problems({ ...EXAMPLE, TICK_HZ: '20', SNAPSHOT_HZ: '30' })).toEqual(['SNAPSHOT_HZ cannot exceed TICK_HZ']);
    expect(problems({ ...EXAMPLE, RL_RPC_ACCOUNT: '0/10' }).join()).toMatch(/burst and perMinute/);
  });
});
