-- Characters, wallets and the double-entry money ledger.
--
-- Invariants enforced by the database itself (not only by application code):
--   * a wallet balance changes ONLY by inserting ledger entries (guard trigger);
--   * player wallet balances can never go negative (CHECK; an overdraft aborts the whole
--     SQL transaction, including any asset it was paying for);
--   * every ledger transaction balances: its entries sum to zero and there are at least two
--     (deferred constraint trigger, checked at COMMIT);
--   * every ledger transaction has a unique idempotency key and a reason;
--   * the ledger is append-only (no UPDATE, DELETE or TRUNCATE).
-- System wallets (system:mint, where money enters the economy: starting funds, payouts,
-- sales; system:vendor, where it leaves: purchases, fees) are unbounded sources/sinks. Their
-- balance column is not maintained (it would be a lock hotspot shared by every purchase);
-- their balance is SUM(entries) when needed.

CREATE TABLE characters (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id      BIGINT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
  slot            SMALLINT NOT NULL CHECK (slot BETWEEN 0 AND 1),
  name            TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 24),
  appearance      JSONB NOT NULL CHECK (jsonb_typeof(appearance) = 'object'),
  stats           JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(stats) = 'object'),
  rep_xp          BIGINT NOT NULL DEFAULT 0 CHECK (rep_xp >= 0),
  rep_level       INT NOT NULL DEFAULT 1 CHECK (rep_level BETWEEN 1 AND 500),
  health          REAL NOT NULL DEFAULT 100 CHECK (health BETWEEN 0 AND 100),
  armor           REAL NOT NULL DEFAULT 0 CHECK (armor BETWEEN 0 AND 100),
  -- last position, for resuming where the player left off (NULL = never played: first spawn)
  pos_x           DOUBLE PRECISION,
  pos_y           DOUBLE PRECISION,
  pos_z           DOUBLE PRECISION,
  heading         REAL,
  last_session_id TEXT CHECK (char_length(last_session_id) <= 64),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_played_at  TIMESTAMPTZ,
  CONSTRAINT characters_account_slot_key UNIQUE (account_id, slot),
  CONSTRAINT characters_position_ck CHECK (
    (pos_x IS NULL AND pos_y IS NULL AND pos_z IS NULL AND heading IS NULL)
    OR (pos_x IS NOT NULL AND pos_y IS NOT NULL AND pos_z IS NOT NULL AND heading IS NOT NULL)
  )
);

CREATE TABLE wallets (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id  BIGINT REFERENCES characters (id) ON DELETE RESTRICT,
  kind          TEXT NOT NULL CHECK (kind IN ('cash', 'bank', 'system')),
  code          TEXT UNIQUE CHECK (code ~ '^system:[a-z_]+$'),
  balance       BIGINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT wallets_owner_ck CHECK ((kind = 'system') = (character_id IS NULL)),
  CONSTRAINT wallets_code_ck CHECK ((kind = 'system') = (code IS NOT NULL)),
  CONSTRAINT wallets_balance_non_negative CHECK (kind = 'system' OR balance >= 0),
  CONSTRAINT wallets_character_kind_key UNIQUE (character_id, kind)
);

CREATE TABLE ledger_transactions (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- namespaced by the server: "<characterId>:<method>:<client key>" or "<purpose>:<id>"
  idempotency_key  TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 200),
  character_id     BIGINT REFERENCES characters (id) ON DELETE RESTRICT,
  reason           TEXT NOT NULL CHECK (reason ~ '^[a-z][a-z0-9_.]{1,63}$'),
  -- SHA-256 (hex) of the canonical request; a retry with the same key must match it
  request_hash     TEXT CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  -- the operation's result, returned again when a request is retried with the same key
  result           JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ledger_transactions_idempotency_key UNIQUE (idempotency_key)
);
CREATE INDEX ledger_transactions_character_idx ON ledger_transactions (character_id, created_at DESC);

CREATE TABLE ledger_entries (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id  BIGINT NOT NULL REFERENCES ledger_transactions (id) ON DELETE RESTRICT,
  wallet_id       BIGINT NOT NULL REFERENCES wallets (id) ON DELETE RESTRICT,
  amount          BIGINT NOT NULL CHECK (amount <> 0),
  -- wallet balance right after this entry (NULL for system wallets)
  balance_after   BIGINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_wallet_idx ON ledger_entries (wallet_id, id);
CREATE INDEX ledger_entries_transaction_idx ON ledger_entries (transaction_id);

-- Apply an entry to its wallet. The non-negative CHECK on wallets turns an overdraft into an
-- error that aborts the whole SQL transaction.
CREATE FUNCTION ledger_apply_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  w_kind TEXT;
BEGIN
  SELECT kind INTO w_kind FROM wallets WHERE id = NEW.wallet_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ledger: wallet % does not exist', NEW.wallet_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF w_kind = 'system' THEN
    NEW.balance_after := NULL;
    RETURN NEW;
  END IF;
  PERFORM set_config('isla.ledger_apply', 'on', true);
  UPDATE wallets SET balance = balance + NEW.amount, updated_at = now()
    WHERE id = NEW.wallet_id
    RETURNING balance INTO NEW.balance_after;
  PERFORM set_config('isla.ledger_apply', 'off', true);
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_entries_apply BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_apply_entry();

-- Balances change only through ledger_apply_entry, and wallets start empty.
CREATE FUNCTION wallets_guard_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.balance <> 0 THEN
      RAISE EXCEPTION 'wallets start at zero; fund them with a ledger transaction' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.balance IS DISTINCT FROM OLD.balance
        AND coalesce(current_setting('isla.ledger_apply', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'wallet balances change only through ledger entries' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wallets_guard_balance BEFORE INSERT OR UPDATE ON wallets
  FOR EACH ROW EXECUTE FUNCTION wallets_guard_balance();

-- Double entry: at commit, every transaction's entries must sum to zero (and there must be
-- at least two of them).
CREATE FUNCTION ledger_check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  total NUMERIC;
  n     INT;
BEGIN
  SELECT coalesce(sum(amount), 0), count(*) INTO total, n FROM ledger_entries WHERE transaction_id = NEW.transaction_id;
  IF total <> 0 OR n < 2 THEN
    RAISE EXCEPTION 'ledger: transaction % is unbalanced (sum %, % entries)', NEW.transaction_id, total, n
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();

-- A transaction without entries would escape the check above (it fires per entry), so every
-- transaction row is checked at commit too.
CREATE FUNCTION ledger_check_has_entries() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'ledger: transaction % has no entries', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_transactions_has_entries AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_has_entries();

-- Append-only ledger.
CREATE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger is append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER ledger_transactions_no_truncate BEFORE TRUNCATE ON ledger_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();

INSERT INTO wallets (kind, code) VALUES ('system', 'system:mint'), ('system', 'system:vendor');
