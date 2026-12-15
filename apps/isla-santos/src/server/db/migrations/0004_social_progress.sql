-- Friends, and mission / heist progress with server-recorded attempts.

CREATE TABLE friendships (
  requester_id  BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  addressee_id  BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at  TIMESTAMPTZ,
  PRIMARY KEY (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);
-- One relationship per pair, whoever asked first.
CREATE UNIQUE INDEX friendships_pair_idx ON friendships (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id));
CREATE INDEX friendships_addressee_idx ON friendships (addressee_id);

-- Per character and mission: completions, best time, cooldown reference. Heist preparation
-- and finales are missions too (catalogMissions.ts `requires`).
CREATE TABLE mission_progress (
  character_id       BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  mission_id         TEXT NOT NULL CHECK (mission_id ~ '^mission:[a-z0-9_]{1,60}$'),
  completions        INT NOT NULL DEFAULT 0 CHECK (completions >= 0),
  best_time_s        REAL,
  last_completed_at  TIMESTAMPTZ,
  total_earned       BIGINT NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
  PRIMARY KEY (character_id, mission_id)
);

-- Every attempt the server started, with the checkpoints IT observed (from validated movement).
CREATE TABLE mission_attempts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  mission_id    TEXT NOT NULL,
  session_id    TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'failed', 'abandoned')),
  checkpoints   JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  payout        BIGINT CHECK (payout >= 0),
  xp            INT CHECK (xp >= 0),
  CHECK ((status = 'active') = (finished_at IS NULL))
);
CREATE UNIQUE INDEX mission_attempts_one_active_idx ON mission_attempts (character_id) WHERE status = 'active';
CREATE INDEX mission_attempts_character_idx ON mission_attempts (character_id, started_at DESC);
