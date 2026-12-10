// Password hashing and session tokens. Nothing here logs or returns a secret.
//
// Passwords: scrypt with a random per-user salt. The stored string carries its
// own parameters (`scrypt$N$r$p$salt$hash`), so the cost can be raised later
// and old hashes still verify. Comparison is constant-time.
//
// Sessions: a random 32-byte token goes to the client; only its SHA-256 is
// stored, so a leaked database cannot be replayed as logins.

import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export interface ScryptParams {
  /** CPU/memory cost, a power of two */
  N: number;
  r: number;
  p: number;
}

/** N = 2^15, r = 8 is 32 MiB per hash and roughly 80 ms on one core. */
export const DEFAULT_SCRYPT: ScryptParams = { N: 1 << 15, r: 8, p: 2 };

const KEY_LEN = 32;
const SALT_LEN = 16;
// scrypt needs 128 * N * r bytes; node's default cap (32 MiB) is exactly the default cost
const maxmemFor = (s: ScryptParams) => 128 * s.N * s.r * 2 + 16 * 1024 * 1024;

// hashing runs on the libuv pool: bound how many run at once and how many wait,
// so a flood of logins queues briefly and then gets a 503 instead of eating memory
const MAX_CONCURRENT = 3;
const MAX_QUEUE = 24;
let running = 0;
const waiting: (() => void)[] = [];

export class Busy extends Error {
  constructor() {
    super("hashing queue is full");
  }
}

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_QUEUE) throw new Busy();
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next(); // hand the slot over
    else running -= 1;
  }
}

function derive(password: string, salt: Buffer, s: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LEN, { N: s.N, r: s.r, p: s.p, maxmem: maxmemFor(s) }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  return slot(async () => {
    const salt = randomBytes(SALT_LEN);
    const key = await derive(password, salt, params);
    return ["scrypt", params.N, params.r, params.p, salt.toString("base64"), key.toString("base64")].join("$");
  });
}

function parse(stored: string): { s: ScryptParams; salt: Buffer; key: Buffer } | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  // refuse parameters that would let a corrupted record exhaust memory
  if (!Number.isInteger(N) || N < 2 || N > 1 << 20 || (N & (N - 1)) !== 0) return null;
  if (!Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 16) return null;
  const salt = Buffer.from(parts[4], "base64");
  const key = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || key.length !== KEY_LEN) return null;
  return { s: { N, r, p }, salt, key };
}

/** Constant-time check of a password against a stored hash. A malformed hash never matches. */
export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const rec = parse(stored);
  if (!rec) return Promise.resolve(false);
  return slot(async () => {
    const key = await derive(password, rec.salt, rec.s);
    return key.length === rec.key.length && timingSafeEqual(key, rec.key);
  });
}

let dummy: Promise<string> | null = null;
/** A valid hash nobody knows the password to: logins for unknown names verify against it, so they cost the same as real ones. */
export function dummyHash(params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  dummy ??= hashPassword(randomBytes(24).toString("base64"), params);
  return dummy;
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newId(): string {
  return randomBytes(12).toString("base64url");
}
