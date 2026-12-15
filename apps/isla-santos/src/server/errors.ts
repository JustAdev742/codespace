import { ErrorCode } from '../shared/net/protocol';

/**
 * An expected, client-facing failure (bad input, not enough money, not allowed...). RPC and
 * message handlers turn it into an error reply with `code`; anything else is logged as an
 * internal error and the client only sees "internal".
 */
export class GameError extends Error {
  constructor(readonly code: (typeof ErrorCode)[keyof typeof ErrorCode], message?: string) {
    super(message ?? code);
    this.name = 'GameError';
  }
}

export { ErrorCode };
