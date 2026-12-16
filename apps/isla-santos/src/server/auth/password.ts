import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Password hashing with scrypt (node:crypto) and a random 16-byte salt per password.
 *
 * Stored format: `scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>`; the parameters travel with
 * the hash, so they can be raised later and old hashes still verify (needsRehash() tells
 * the login path to upgrade them). Default cost N=2^15, r=8, p=1 (32 MiB): measured at about
 * 67 ms per hash on the 4-core development container, run on libuv's thread pool so it does
 * not block the event loop.
 *
 * Passwords are NFKC-normalised first, so the same password typed on keyboards that produce
 * different Unicode compositions still matches.
 */

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
  keyLen: number;
  saltLen: number;
}

export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 15, r: 8, p: 1, keyLen: 32, saltLen: 16 };

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

function derive(password: string, salt: Buffer, params: Pick<ScryptParams, 'N' | 'r' | 'p'>, keyLen: number): Promise<Buffer> {
  const opts: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: 256 * params.N * params.r + 1024 * 1024 };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, keyLen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  const salt = randomBytes(params.saltLen);
  const key = await derive(password, salt, params, params.keyLen);
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

interface Parsed {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  key: Buffer;
}

function parse(stored: string): Parsed | null {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/.exec(stored);
  if (!m) return null;
  const [N, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // refuse absurd parameters from a corrupted row instead of allocating gigabytes
  if (!Number.isInteger(Math.log2(N)) || N < 2 ** 10 || N > 2 ** 20 || r < 1 || r > 32 || p < 1 || p > 16) return null;
  const salt = Buffer.from(m[4]!, 'base64');
  const key = Buffer.from(m[5]!, 'base64');
  if (salt.length < 8 || key.length < 16) return null;
  return { N, r, p, salt, key };
}

/** Constant-time check of `password` against a stored hash. False for malformed hashes. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const h = parse(stored);
  if (!h) return false;
  const key = await derive(password, h.salt, h, h.key.length);
  return timingSafeEqual(key, h.key);
}

/** True if the stored hash uses weaker parameters than `params` (re-hash after login). */
export function needsRehash(stored: string, params: ScryptParams = DEFAULT_SCRYPT): boolean {
  const h = parse(stored);
  return !h || h.N < params.N || h.r < params.r || h.p < params.p || h.key.length < params.keyLen;
}

let dummy: Promise<string> | null = null;

/**
 * Spend the same time as a real verification. Called when the username does not exist (or
 * has no password), so response timing does not reveal which usernames are registered.
 */
export async function burnVerification(password: string): Promise<void> {
  dummy ??= hashPassword('isla-santos-timing-equaliser');
  await verifyPassword(password, await dummy);
}

/** Password policy. Returns a message for the user, or null if acceptable. */
export function passwordProblem(password: string, username: string): string | null {
  if (typeof password !== 'string') return 'password required';
  const n = [...password.normalize('NFKC')].length;
  if (n < PASSWORD_MIN) return `password must be at least ${PASSWORD_MIN} characters`;
  if (n > PASSWORD_MAX) return `password must be at most ${PASSWORD_MAX} characters`;
  if (password.trim().length === 0) return 'password cannot be blank';
  if (password.toLowerCase() === username.toLowerCase()) return 'password cannot be your username';
  if (/^(.)\1+$/.test(password)) return 'password cannot be one repeated character';
  return null;
}
