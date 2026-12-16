-- Friends, and mission / heist progress with server-recorded attempts.

CREATE TABLE friendships (
  requester_id  BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  addressee_id  BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at  TIMESTAMPTZ,
  PRIMARY KEY (requester_id, addressee_id),
  CONSTRAINT friendships_not_self_ck CHECK (requester_id <> addressee_id),
  CONSTRAINT friendships_responded_ck CHECK ((status = 'accepted') = (responded_at IS NOT NULL))
);
-- One relationship per pair, whoever asked first.
CREATE UNIQUE INDEX friendships_pair_idx ON friendships (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id));
CREATE INDEX friendships_addressee_idx ON friendships (addressee_id);

-- Per character and mission: completions, best time, last payout time (cooldown). Heist
-- preparation and finales are missions too (catalogMissions.ts kind/requires).
CREATE TABLE mission_progress (
  character_id       BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  mission_id         TEXT NOT NULL CHECK (mission_id ~ '^mission:[a-z0-9_]{1,60}$'),
  completions        INT NOT NULL DEFAULT 0 CHECK (completions >= 0),
  best_time_s        REAL CHECK (best_time_s > 0),
  last_completed_at  TIMESTAMPTZ,
  total_earned       BIGINT NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
  PRIMARY KEY (character_id, mission_id)
);

-- Every attempt the server started, with the checkpoints IT observed (from validated
-- movement): [{ "i": index, "t": ms since start }...] in order.
CREATE TABLE mission_attempts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id       BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  mission_id         TEXT NOT NULL CHECK (mission_id ~ '^mission:[a-z0-9_]{1,60}$'),
  session_id         TEXT CHECK (char_length(session_id) <= 64),
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'failed', 'abandoned', 'expired')),
  checkpoints        JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checkpoints) = 'array'),
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ,
  payout             BIGINT CHECK (payout >= 0),
  xp                 INT CHECK (xp >= 0),
  -- the ledger transaction that paid it (completed attempts only)
  ledger_tx_id       BIGINT REFERENCES ledger_transactions (id) ON DELETE RESTRICT,
  CONSTRAINT mission_attempts_finished_ck CHECK ((status = 'active') = (finished_at IS NULL)),
  CONSTRAINT mission_attempts_paid_ck CHECK ((status = 'completed') = (ledger_tx_id IS NOT NULL))
);
CREATE UNIQUE INDEX mission_attempts_one_active_idx ON mission_attempts (character_id) WHERE status = 'active';
CREATE INDEX mission_attempts_character_idx ON mission_attempts (character_id, started_at DESC);
