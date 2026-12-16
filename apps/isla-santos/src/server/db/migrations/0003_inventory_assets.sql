-- Inventory, owned properties, owned vehicles and businesses.
--
-- Catalogue ids (weapon:, ammo:, item:, property:, vehicle:) reference
-- src/shared/services/catalog*.ts. Prices are copied from the server-side catalogue at
-- purchase time (never from a client). Per-catalogue limits (ammo/item maximums, property
-- counts per kind, garage capacity) are checked by the server inside the purchasing
-- transaction while it holds the character's row lock; the constraints below are the
-- structural backstop.

CREATE TABLE inventory_weapons (
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  weapon_id     TEXT NOT NULL CHECK (weapon_id ~ '^weapon:[a-z0-9_]{1,40}$'),
  attachments   JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attachments) = 'object'),
  acquired_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, weapon_id)
);

CREATE TABLE inventory_ammo (
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  ammo_id       TEXT NOT NULL CHECK (ammo_id ~ '^ammo:[a-z0-9_]{1,40}$'),
  quantity      INT NOT NULL CHECK (quantity BETWEEN 0 AND 100000),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, ammo_id)
);

CREATE TABLE inventory_items (
  character_id  BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  item_id       TEXT NOT NULL CHECK (item_id ~ '^item:[a-z0-9_]{1,40}$'),
  quantity      INT NOT NULL CHECK (quantity BETWEEN 0 AND 100000),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (character_id, item_id)
);

-- Properties are instanced: many characters may own the same listing, each at most once.
CREATE TABLE owned_properties (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id    BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  property_id     TEXT NOT NULL CHECK (property_id ~ '^property:[a-z0-9_]{1,60}$'),
  purchase_price  BIGINT NOT NULL CHECK (purchase_price >= 0),
  purchased_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT owned_properties_character_property_key UNIQUE (character_id, property_id),
  -- lets owned_vehicles reference (character, property) so a car can only sit in its
  -- owner's garage
  CONSTRAINT owned_properties_id_character_key UNIQUE (id, character_id)
);

CREATE TABLE owned_vehicles (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id        BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  catalogue_id        TEXT NOT NULL CHECK (catalogue_id ~ '^vehicle:[a-z0-9_]{1,60}$'),
  plate               TEXT NOT NULL CHECK (plate ~ '^[A-Z0-9]{8}$'),
  tuning              JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(tuning) = 'object'),
  -- 1 = pristine .. 0 = wrecked
  condition           REAL NOT NULL DEFAULT 1 CHECK (condition BETWEEN 0 AND 1),
  -- stored: in its garage slot; out: spawned in a game session; destroyed: needs an
  -- insurance claim; impounded: removed by police
  state               TEXT NOT NULL DEFAULT 'stored' CHECK (state IN ('stored', 'out', 'destroyed', 'impounded')),
  -- garage that stores it; NULL = the character's free street-parking slot(s)
  garage_property_id  BIGINT,
  garage_slot         SMALLINT NOT NULL CHECK (garage_slot BETWEEN 0 AND 63),
  insured             BOOLEAN NOT NULL DEFAULT true,
  destroyed_at        TIMESTAMPTZ,
  purchase_price      BIGINT NOT NULL CHECK (purchase_price >= 0),
  -- game session that has it spawned (state = 'out')
  out_session_id      TEXT CHECK (char_length(out_session_id) <= 64),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT owned_vehicles_plate_key UNIQUE (plate),
  CONSTRAINT owned_vehicles_garage_fk FOREIGN KEY (garage_property_id, character_id)
    REFERENCES owned_properties (id, character_id) ON DELETE RESTRICT,
  -- one vehicle per slot (street parking included: NULLS NOT DISTINCT)
  CONSTRAINT owned_vehicles_slot_key UNIQUE NULLS NOT DISTINCT (character_id, garage_property_id, garage_slot),
  CONSTRAINT owned_vehicles_destroyed_ck CHECK ((state = 'destroyed') = (destroyed_at IS NOT NULL)),
  CONSTRAINT owned_vehicles_out_ck CHECK ((state = 'out') = (out_session_id IS NOT NULL))
);
CREATE INDEX owned_vehicles_character_idx ON owned_vehicles (character_id);
-- At most one personal vehicle out per character.
CREATE UNIQUE INDEX owned_vehicles_one_out_idx ON owned_vehicles (character_id) WHERE state = 'out';

CREATE TABLE businesses (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  character_id        BIGINT NOT NULL REFERENCES characters (id) ON DELETE RESTRICT,
  business_type       TEXT NOT NULL CHECK (business_type IN ('nightclub', 'cargo_warehouse', 'vehicle_workshop', 'counterfeit_press')),
  owned_property_id   BIGINT NOT NULL,
  supplies            INT NOT NULL DEFAULT 0 CHECK (supplies BETWEEN 0 AND 100000),
  stock               INT NOT NULL DEFAULT 0 CHECK (stock BETWEEN 0 AND 100000),
  upgrades            TEXT[] NOT NULL DEFAULT '{}' CHECK (upgrades <@ ARRAY['equipment', 'staff', 'security']::text[]),
  -- production has been computed up to this instant (rules.ts simulateBusiness)
  last_production_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  total_earned        BIGINT NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT businesses_property_key UNIQUE (owned_property_id),
  CONSTRAINT businesses_property_fk FOREIGN KEY (owned_property_id, character_id)
    REFERENCES owned_properties (id, character_id) ON DELETE RESTRICT
);
CREATE INDEX businesses_character_idx ON businesses (character_id);
