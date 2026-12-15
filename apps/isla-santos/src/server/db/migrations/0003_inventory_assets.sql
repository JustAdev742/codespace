-- Inventory, owned properties, owned vehicles and businesses.
-- Catalogue ids (weapon:, ammo:, item:, property:, vehicle:) reference
-- src/shared/services/catalog*.ts; prices are never stored from the client.

CREATE TABLE inventory_weapons (
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  weapon_id     TEXT NOT NULL CHECK (weapon_id ~ '^weapon:[a-z0-9_]{1,40}$'),
  attachments   JSONB NOT NULL DEFAULT '{}'::jsonb,
  acquired_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, weapon_id)
);

CREATE TABLE inventory_ammo (
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  ammo_id       TEXT NOT NULL CHECK (ammo_id ~ '^ammo:[a-z0-9_]{1,40}$'),
  quantity      INT NOT NULL CHECK (quantity >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, ammo_id)
);

CREATE TABLE inventory_items (
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  item_id       TEXT NOT NULL CHECK (item_id ~ '^item:[a-z0-9_]{1,40}$'),
  quantity      INT NOT NULL CHECK (quantity >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, item_id)
);

CREATE TABLE owned_properties (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id    BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  property_id     TEXT NOT NULL CHECK (property_id ~ '^property:[a-z0-9_]{1,60}$'),
  purchase_price  BIGINT NOT NULL CHECK (purchase_price >= 0),
  purchased_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT owned_properties_character_property_key UNIQUE (character_id, property_id)
);

CREATE TABLE owned_vehicles (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id        BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  catalogue_id        TEXT NOT NULL CHECK (catalogue_id ~ '^vehicle:[a-z0-9_]{1,60}$'),
  plate               TEXT NOT NULL UNIQUE CHECK (plate ~ '^[A-Z0-9]{8}$'),
  tuning              JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(tuning) = 'object'),
  -- 1 = pristine .. 0 = wrecked
  condition           REAL NOT NULL DEFAULT 1 CHECK (condition BETWEEN 0 AND 1),
  -- stored: in its garage; out: spawned in a session; destroyed: needs an insurance claim
  state               TEXT NOT NULL DEFAULT 'stored' CHECK (state IN ('stored', 'out', 'destroyed', 'impounded')),
  -- garage that stores it; NULL = the free street-parking slot
  garage_property_id  BIGINT REFERENCES owned_properties (id) ON DELETE SET NULL,
  insured             BOOLEAN NOT NULL DEFAULT true,
  destroyed_at        TIMESTAMPTZ,
  purchase_price      BIGINT NOT NULL CHECK (purchase_price >= 0),
  -- server process/session that has it spawned (state = 'out')
  out_session_id      TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT owned_vehicles_destroyed_ck CHECK ((state = 'destroyed') = (destroyed_at IS NOT NULL)),
  CONSTRAINT owned_vehicles_out_ck CHECK ((state = 'out') = (out_session_id IS NOT NULL))
);
CREATE INDEX owned_vehicles_character_idx ON owned_vehicles (character_id);
-- At most one personal vehicle out per character.
CREATE UNIQUE INDEX owned_vehicles_one_out_idx ON owned_vehicles (character_id) WHERE state = 'out';

CREATE TABLE businesses (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id        BIGINT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  business_type       TEXT NOT NULL CHECK (business_type ~ '^[a-z_]{3,40}$'),
  owned_property_id   BIGINT NOT NULL UNIQUE REFERENCES owned_properties (id) ON DELETE CASCADE,
  supplies            INT NOT NULL DEFAULT 0 CHECK (supplies >= 0),
  stock               INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
  upgrades            TEXT[] NOT NULL DEFAULT '{}',
  last_production_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  total_earned        BIGINT NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX businesses_character_idx ON businesses (character_id);
