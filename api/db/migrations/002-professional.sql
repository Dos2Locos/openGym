-- Professionals (B3): who may read which athlete's training, and the record of every such read.
--
-- A link is a request or a grant between two accounts. Only the athlete turns it from `pending`
-- into `active`, and only the athlete chooses the scopes. A revoked link is never reopened: a new
-- one starts from nothing. At most one link per pair that has not been revoked.
CREATE TABLE professional_links (
  id              text PRIMARY KEY,
  professional_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  athlete_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status          text NOT NULL CHECK (status IN ('pending', 'active', 'revoked')),
  scopes          text[] NOT NULL DEFAULT '{}',
  requested_by    text NOT NULL CHECK (requested_by IN ('admin', 'athlete')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  consented_at    timestamptz,
  revoked_at      timestamptz,
  revoked_by      text,
  CHECK (professional_id <> athlete_id)
);
CREATE UNIQUE INDEX professional_links_pair ON professional_links (professional_id, athlete_id) WHERE status <> 'revoked';
CREATE INDEX professional_links_athlete ON professional_links (athlete_id);

-- A reusable code a professional hands out. Only the SHA-256 and the last four characters are
-- kept; the full value exists in the response that creates it.
CREATE TABLE professional_codes (
  id              text PRIMARY KEY,
  professional_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash       text NOT NULL UNIQUE,
  last4           text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  max_uses        integer CHECK (max_uses IS NULL OR max_uses > 0),
  uses            integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  revoked_at      timestamptz
);
CREATE INDEX professional_codes_professional ON professional_codes (professional_id);

-- One row per read of an athlete's data by a professional. No foreign keys on purpose: it must
-- outlive the deletion of either account, so it keeps the names as they were.
CREATE TABLE professional_access_log (
  id                bigserial PRIMARY KEY,
  ts                timestamptz NOT NULL DEFAULT now(),
  professional_id   text NOT NULL,
  athlete_id        text NOT NULL,
  professional_name text NOT NULL DEFAULT '',
  athlete_name      text NOT NULL DEFAULT '',
  scope             text NOT NULL,
  route             text NOT NULL
);
CREATE INDEX professional_access_log_athlete ON professional_access_log (athlete_id, ts);
CREATE INDEX professional_access_log_professional ON professional_access_log (professional_id, ts);
