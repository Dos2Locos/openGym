-- The first schema: everything the server kept in files under DATA_DIR, except the session secret
-- and the uploaded photos and videos, which stay on disk (docs/SELF_HOSTING.md).
--
-- The account tables keep each record exactly as db.json held it, in `doc`, and derive their
-- keys from it as generated columns: the round trip from db.json and back is exact (an absent
-- field stays absent, an unknown one survives), and the database still enforces the keys, the
-- cascades and the uniqueness of a sign-in e-mail. `seq` keeps the order the lists had.

CREATE TABLE legacy_imports (
  file        text PRIMARY KEY,
  bytes       bigint NOT NULL,
  sha256      text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  note        text
);

CREATE TABLE users (
  seq   bigint GENERATED ALWAYS AS IDENTITY,
  doc   jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  id    text GENERATED ALWAYS AS (doc->>'id') STORED PRIMARY KEY,
  email text GENERATED ALWAYS AS (doc->>'email') STORED UNIQUE
);

CREATE TABLE credentials (
  seq     bigint GENERATED ALWAYS AS IDENTITY,
  doc     jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  id      text GENERATED ALWAYS AS (doc->>'id') STORED PRIMARY KEY,
  user_id text GENERATED ALWAYS AS (doc->>'userId') STORED NOT NULL REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX credentials_user ON credentials (user_id);

CREATE TABLE push_subscriptions (
  seq      bigint GENERATED ALWAYS AS IDENTITY,
  doc      jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  endpoint text GENERATED ALWAYS AS (doc->>'endpoint') STORED PRIMARY KEY,
  user_id  text GENERATED ALWAYS AS (doc->>'userId') STORED NOT NULL REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);

CREATE TABLE invites (
  seq  bigint GENERATED ALWAYS AS IDENTITY,
  doc  jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  code text GENERATED ALWAYS AS (doc->>'code') STORED PRIMARY KEY
);

CREATE TABLE device_links (
  seq     bigint GENERATED ALWAYS AS IDENTITY,
  doc     jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  h       text GENERATED ALWAYS AS (doc->>'h') STORED PRIMARY KEY,
  user_id text GENERATED ALWAYS AS (doc->>'userId') STORED NOT NULL REFERENCES users (id) ON DELETE CASCADE
);

-- One document per profile, the shape the app syncs (PUT /api/data). `rev` and `wid` repeat
-- doc._rev and doc._wid so the revision poll and the row lock never have to read the document.
CREATE TABLE athlete_state (
  user_id    text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  rev        integer NOT NULL DEFAULT 0,
  wid        text,
  doc        jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_events (
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  id  bigint GENERATED ALWAYS AS ((doc->>'id')::bigint) STORED PRIMARY KEY,
  ts  bigint GENERATED ALWAYS AS ((doc->>'ts')::bigint) STORED NOT NULL,
  ev  text GENERATED ALWAYS AS (doc->>'ev') STORED NOT NULL
);
CREATE INDEX audit_events_ts ON audit_events (ts);
CREATE INDEX audit_events_ev ON audit_events (ev);

-- Single-row documents: the instance's equipment types (equipment.js) and the Coach's
-- configuration (coach/config.js), each read and written whole.
CREATE TABLE equipment (
  id  integer PRIMARY KEY CHECK (id = 1),
  doc jsonb NOT NULL
);
CREATE TABLE coach_config (
  id  integer PRIMARY KEY CHECK (id = 1),
  doc jsonb NOT NULL
);

-- What the Coach keeps per profile (coach/jobs.js) and a profile's own provider credential.
CREATE TABLE coach_users (
  user_id text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  doc     jsonb NOT NULL
);
CREATE TABLE coach_profile_auth (
  user_id text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  doc     jsonb NOT NULL
);

-- Keys the instance makes for itself once: the Web Push (VAPID) pair.
CREATE TABLE instance_keys (
  name text PRIMARY KEY,
  doc  jsonb NOT NULL
);
