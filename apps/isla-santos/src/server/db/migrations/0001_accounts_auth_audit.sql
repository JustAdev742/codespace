-- Accounts, login sessions with rotating refresh tokens, and the audit log.
--
-- Passwords are scrypt hashes with a per-user salt (src/server/auth/password.ts). Guest
-- accounts have no password and a reserved "guest_" username until they are upgraded.
-- Refresh tokens are stored only as SHA-256 digests. Each login on a device is one
-- auth_session (a refresh-token family): every refresh consumes the current token and issues
-- the next one; presenting an already-used token revokes the whole family (theft detection).
-- Accounts are never hard-deleted: their characters own ledger history (see 0002).

CREATE TABLE accounts (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       TEXT NOT NULL CHECK (username ~ '^[A-Za-z0-9_]{3,20}$'),
  -- scrypt$<N>$<r>$<p>$<salt b64>$<hash b64>; NULL only for guests
  password_hash  TEXT CHECK (password_hash ~ '^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$'),
  is_guest       BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at  TIMESTAMPTZ,
  banned_until   TIMESTAMPTZ,
  ban_reason     TEXT CHECK (char_length(ban_reason) <= 300),
  CONSTRAINT accounts_credentials_ck CHECK (is_guest OR password_hash IS NOT NULL),
  -- "guest_" names belong to guests only, and every guest has one
  CONSTRAINT accounts_guest_name_ck CHECK (is_guest = starts_with(lower(username), 'guest_'))
);
-- Usernames are unique case-insensitively ("Rosa" and "rosa" are the same account name).
CREATE UNIQUE INDEX accounts_username_lower_key ON accounts (lower(username));

-- One login (device/browser) = one refresh-token family.
CREATE TABLE auth_sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at     TIMESTAMPTZ,
  revoke_reason  TEXT CHECK (revoke_reason IN ('logout', 'logout_all', 'refresh_reuse', 'banned', 'password_changed', 'admin')),
  user_agent     TEXT CHECK (char_length(user_agent) <= 256),
  ip             INET,
  CONSTRAINT auth_sessions_revoked_ck CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE INDEX auth_sessions_account_idx ON auth_sessions (account_id, created_at DESC);

CREATE TABLE refresh_tokens (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id  UUID NOT NULL REFERENCES auth_sessions (id) ON DELETE CASCADE,
  -- SHA-256 of the token; the token itself is never stored
  token_hash  BYTEA NOT NULL CHECK (octet_length(token_hash) = 32),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  -- set when the token was exchanged for its successor
  used_at     TIMESTAMPTZ,
  CONSTRAINT refresh_tokens_hash_key UNIQUE (token_hash),
  CONSTRAINT refresh_tokens_expiry_ck CHECK (expires_at > created_at)
);
CREATE INDEX refresh_tokens_session_idx ON refresh_tokens (session_id);
-- Housekeeping (purge of expired tokens) scans by expiry.
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);

-- Security- and economy-relevant events. Append-mostly; old rows may be purged by age.
CREATE TABLE audit_log (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  account_id    BIGINT REFERENCES accounts (id) ON DELETE SET NULL,
  character_id  BIGINT,
  session_id    TEXT CHECK (char_length(session_id) <= 64),
  ip            INET,
  action        TEXT NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.]{1,63}$'),
  details       JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX audit_log_account_at_idx ON audit_log (account_id, at DESC);
CREATE INDEX audit_log_action_at_idx ON audit_log (action, at DESC);
CREATE INDEX audit_log_at_idx ON audit_log (at);
