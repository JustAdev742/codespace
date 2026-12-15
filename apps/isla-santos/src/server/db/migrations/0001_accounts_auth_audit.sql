-- Accounts, refresh tokens and the audit log.
-- Passwords are scrypt hashes (src/server/auth/password.ts); refresh tokens are stored only as
-- SHA-256 hashes and rotate on every use, grouped in families for reuse detection.

CREATE TABLE accounts (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       TEXT NOT NULL CHECK (username ~ '^[A-Za-z0-9_]{3,20}$'),
  password_hash  TEXT NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at  TIMESTAMPTZ,
  banned_until   TIMESTAMPTZ,
  ban_reason     TEXT
);
-- Usernames are unique case-insensitively ("Rosa" and "rosa" are the same account name).
CREATE UNIQUE INDEX accounts_username_lower_key ON accounts (lower(username));

CREATE TABLE auth_tokens (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id  BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  token_hash  BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  family_id   UUID NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  -- set when the token was exchanged for a new one (rotation)
  used_at     TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ,
  user_agent  TEXT,
  ip          INET,
  CHECK (expires_at > created_at)
);
CREATE INDEX auth_tokens_account_idx ON auth_tokens (account_id);
CREATE INDEX auth_tokens_family_idx ON auth_tokens (family_id);

CREATE TABLE audit_log (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  account_id    BIGINT REFERENCES accounts (id) ON DELETE SET NULL,
  character_id  BIGINT,
  session_id    TEXT,
  ip            INET,
  action        TEXT NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.]{1,63}$'),
  details       JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_log_account_at_idx ON audit_log (account_id, at DESC);
CREATE INDEX audit_log_action_at_idx ON audit_log (action, at DESC);
