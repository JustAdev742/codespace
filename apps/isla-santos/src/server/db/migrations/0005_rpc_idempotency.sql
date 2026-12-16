-- Idempotency for game RPCs that change state without moving money (using an item...).
-- Money-moving RPCs are idempotent through ledger_transactions.idempotency_key; this table
-- gives the same guarantee to the rest: the first request with a key stores its result in
-- the same transaction as its effect, a retry with the key gets the stored result back.
-- Rows older than a day are purged by housekeeping.

CREATE TABLE rpc_results (
  idempotency_key  TEXT PRIMARY KEY CHECK (char_length(idempotency_key) <= 160),
  character_id     BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  method           TEXT NOT NULL CHECK (method ~ '^[a-z][a-zA-Z.]{1,47}$'),
  request_hash     TEXT NOT NULL CHECK (char_length(request_hash) = 64),
  result           JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rpc_results_created_idx ON rpc_results (created_at);
