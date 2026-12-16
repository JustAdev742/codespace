import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { LIMITS } from '../../shared/net/protocol';
import { GameError, ErrorCode } from '../errors';

/**
 * Access tokens: compact JWTs signed with HMAC-SHA256 (TOKEN_SECRET, shared by every server
 * process of a deployment). They are short-lived (ACCESS_TOKEN_TTL_S, default 15 min) and
 * carry the login session id (`sid`), so a logout can be enforced before expiry by checking
 * that session (AuthService.authenticate).
 *
 * Verification is strict: the header must be exactly {"alg":"HS256","typ":"JWT"} (no `none`,
 * no algorithm confusion), the signature is compared in constant time, and issuer, audience,
 * expiry and issue time (60 s clock-skew allowance) are checked. During a key rotation
 * TOKEN_SECRET_PREVIOUS is accepted for verification only.
 *
 * Refresh tokens are opaque random strings ("rt_" + 43 base64url chars = 256 bits); the server
 * stores only their SHA-256 digest.
 */

export const TOKEN_ISSUER = 'isla-santos';
export const TOKEN_AUDIENCE = 'isla-santos-game';
const MAX_CLOCK_SKEW_S = 60;

const HEADER_B64 = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));

const ClaimsSchema = z.strictObject({
  iss: z.literal(TOKEN_ISSUER),
  aud: z.literal(TOKEN_AUDIENCE),
  /** account id */
  sub: z.string().regex(/^[1-9][0-9]{0,18}$/),
  /** username at issue time */
  usr: z.string().max(20),
  /** guest account */
  gst: z.boolean(),
  /** login session (refresh-token family) id */
  sid: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(),
});
export type AccessClaims = z.infer<typeof ClaimsSchema>;

export interface AccessSubject {
  accountId: string;
  username: string;
  guest: boolean;
  authSessionId: string;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export class AccessTokens {
  readonly #keys: Buffer[];

  constructor(
    secret: string,
    previousSecret: string | null,
    readonly ttlS: number,
    private readonly clock: () => number = Date.now,
  ) {
    if (secret.length < 32) throw new Error('[auth] token secret must be at least 32 characters');
    this.#keys = [Buffer.from(secret, 'utf8'), ...(previousSecret ? [Buffer.from(previousSecret, 'utf8')] : [])];
  }

  sign(s: AccessSubject): { token: string; expiresAtMs: number } {
    const iat = Math.floor(this.clock() / 1000);
    const claims: AccessClaims = {
      iss: TOKEN_ISSUER, aud: TOKEN_AUDIENCE, sub: s.accountId, usr: s.username, gst: s.guest, sid: s.authSessionId, iat, exp: iat + this.ttlS,
    };
    const body = `${HEADER_B64}.${b64url(Buffer.from(JSON.stringify(claims)))}`;
    const sig = b64url(createHmac('sha256', this.#keys[0]!).update(body).digest());
    return { token: `${body}.${sig}`, expiresAtMs: claims.exp * 1000 };
  }

  /** Verify signature and claims; throws unauthorized (or token_expired). */
  verify(token: unknown): AccessClaims {
    if (typeof token !== 'string' || token.length > LIMITS.maxTokenChars) throw new GameError(ErrorCode.Unauthorized, 'invalid token');
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== HEADER_B64) throw new GameError(ErrorCode.Unauthorized, 'invalid token');
    const body = `${parts[0]}.${parts[1]}`;
    const given = Buffer.from(parts[2]!, 'base64url');
    if (given.length !== 32 || b64url(given) !== parts[2]) throw new GameError(ErrorCode.Unauthorized, 'invalid token');
    const valid = this.#keys.some((k) => timingSafeEqual(createHmac('sha256', k).update(body).digest(), given));
    if (!valid) throw new GameError(ErrorCode.Unauthorized, 'invalid token');
    let claims: AccessClaims;
    try {
      claims = ClaimsSchema.parse(JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')));
    } catch {
      throw new GameError(ErrorCode.Unauthorized, 'invalid token');
    }
    const nowS = this.clock() / 1000;
    if (claims.iat > nowS + MAX_CLOCK_SKEW_S || claims.exp <= claims.iat) throw new GameError(ErrorCode.Unauthorized, 'invalid token');
    if (claims.exp <= nowS) throw new GameError(ErrorCode.TokenExpired, 'access token expired');
    return claims;
  }
}

const REFRESH_RE = /^rt_[A-Za-z0-9_-]{43}$/;

export function newRefreshToken(): { token: string; hash: Buffer } {
  const token = `rt_${b64url(randomBytes(32))}`;
  return { token, hash: hashRefreshToken(token)! };
}

/** SHA-256 digest of a well-formed refresh token, or null if the format is wrong. */
export function hashRefreshToken(token: unknown): Buffer | null {
  if (typeof token !== 'string' || !REFRESH_RE.test(token)) return null;
  return createHash('sha256').update(token).digest();
}
