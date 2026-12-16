import { ErrorCode } from '../shared/net/protocol';

/**
 * Expected, client-facing failures. A GameError (bad input, not enough money, not allowed...)
 * carries a stable `code` from ErrorCode; HTTP routes and RPC handlers turn it into an error
 * reply. Anything else is an internal error: it is logged with its stack and the client only
 * sees "internal".
 */

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

export class GameError extends Error {
  constructor(
    readonly code: ErrorCodeValue,
    message?: string,
    /** Extra machine-readable detail for the client (e.g. retryAfterMs). Never secrets. */
    readonly detail?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'GameError';
  }
}

/** HTTP status for an error code. */
export function httpStatus(code: ErrorCodeValue): number {
  switch (code) {
    case ErrorCode.BadRequest:
    case ErrorCode.ProtocolMismatch:
    case ErrorCode.IdempotencyRequired:
      return 400;
    case ErrorCode.Unauthorized:
    case ErrorCode.InvalidCredentials:
    case ErrorCode.TokenExpired:
      return 401;
    case ErrorCode.Forbidden:
    case ErrorCode.Banned:
      return 403;
    case ErrorCode.NotFound:
    case ErrorCode.NoCharacter:
      return 404;
    case ErrorCode.Conflict:
    case ErrorCode.AlreadyOwned:
    case ErrorCode.IdempotencyMismatch:
    case ErrorCode.InvalidState:
    case ErrorCode.LimitReached:
    case ErrorCode.InsufficientFunds:
    case ErrorCode.SessionFull:
    case ErrorCode.NotInSession:
      return 409;
    case ErrorCode.PayloadTooLarge:
      return 413;
    case ErrorCode.RateLimited:
      return 429;
    case ErrorCode.Unavailable:
      return 503;
    case ErrorCode.Internal:
    default:
      return 500;
  }
}

export { ErrorCode };
