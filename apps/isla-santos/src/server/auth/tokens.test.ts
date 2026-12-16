import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from './password';
import { AccessTokens, hashRefreshToken, newRefreshToken } from './tokens';

/** Token and password primitives (no services needed). */

const SECRET = 'a'.repeat(32) + '-test-secret';
const SUBJECT = { accountId: '42', username: 'rosa', guest: false, authSessionId: '7b0e5f2c-1d1a-4f53-9f0e-3f4a2b1c0d9e' };

describe('access tokens', () => {
  it('round-trips claims and expires on time', () => {
    let now = 1_800_000_000_000;
    const t = new AccessTokens(SECRET, null, 900, () => now);
    const { token, expiresAtMs } = t.sign(SUBJECT);
    expect(expiresAtMs).toBe(now + 900_000);
    expect(t.verify(token)).toMatchObject({ sub: '42', usr: 'rosa', gst: false, sid: SUBJECT.authSessionId });
    now += 899_000;
    expect(() => t.verify(token)).not.toThrow();
    now += 1_000;
    expect(() => t.verify(token)).toThrow(expect.objectContaining({ code: 'token_expired' }));
  });

  it('rejects tampering, other keys, alg=none and garbage', () => {
    const t = new AccessTokens(SECRET, null, 900);
    const { token } = t.sign(SUBJECT);
    const [h, p, s] = token.split('.') as [string, string, string];
    const forged = JSON.parse(Buffer.from(p, 'base64url').toString());
    forged.sub = '1';
    const tamperedPayload = `${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${s}`;
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const algNone = `${noneHeader}.${p}.`;
    const otherKey = new AccessTokens('b'.repeat(40), null, 900).sign(SUBJECT).token;
    // a correctly signed token with an extra claim is still refused (strict schema)
    const extra = Buffer.from(JSON.stringify({ ...forged, sub: '42', admin: true })).toString('base64url');
    const extraSig = createHmac('sha256', SECRET).update(`${h}.${extra}`).digest('base64url');
    for (const bad of [tamperedPayload, algNone, otherKey, `${h}.${extra}.${extraSig}`, '', 'a.b.c', 'x'.repeat(5000), 42, null]) {
      expect(() => t.verify(bad), String(bad).slice(0, 40)).toThrow(expect.objectContaining({ code: 'unauthorized' }));
    }
  });

  it('accepts tokens signed with the previous secret during a rotation, and only signs with the new one', () => {
    const old = new AccessTokens(SECRET, null, 900);
    const rotated = new AccessTokens('n'.repeat(40), SECRET, 900);
    expect(rotated.verify(old.sign(SUBJECT).token).sub).toBe('42');
    expect(() => old.verify(rotated.sign(SUBJECT).token)).toThrow();
  });

  it('makes 256-bit refresh tokens and hashes only well-formed ones', () => {
    const a = newRefreshToken();
    const b = newRefreshToken();
    expect(a.token).toMatch(/^rt_[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(hashRefreshToken(a.token)!.equals(a.hash)).toBe(true);
    expect(hashRefreshToken('rt_short')).toBeNull();
    expect(hashRefreshToken({})).toBeNull();
  });
});

describe('passwords', () => {
  const fast = { N: 2 ** 10, r: 8, p: 1, keyLen: 32, saltLen: 16 };

  it('hashes with a per-password salt and verifies in constant time', async () => {
    const h1 = await hashPassword('correct horse', fast);
    const h2 = await hashPassword('correct horse', fast);
    expect(h1).toMatch(/^scrypt\$1024\$8\$1\$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword('correct horse', h1)).toBe(true);
    expect(await verifyPassword('correct horsf', h1)).toBe(false);
    expect(await verifyPassword('correct horse', 'scrypt$999999999$8$1$AAAA$AAAA')).toBe(false);
    expect(await verifyPassword('x', 'plain')).toBe(false);
  });

  it('normalises Unicode (NFKC) so composed and decomposed input match', async () => {
    const h = await hashPassword('café-pass', fast);
    expect(await verifyPassword('café-pass', h)).toBe(true);
  });

  it('flags weaker hashes for re-hashing and enforces a password policy', async () => {
    expect(needsRehash(await hashPassword('whatever1', fast))).toBe(true);
    expect(needsRehash(await hashPassword('whatever1'))).toBe(false);
    expect(passwordProblem('short', 'rosa')).toMatch(/at least/);
    expect(passwordProblem('RosaRosa', 'rosarosa')).toMatch(/username/);
    expect(passwordProblem('aaaaaaaaaa', 'rosa')).toMatch(/repeated/);
    expect(passwordProblem('x'.repeat(129), 'rosa')).toMatch(/at most/);
    expect(passwordProblem('a decent passphrase', 'rosa')).toBeNull();
  });
});
