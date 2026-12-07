-- Consent to share health data with a professional (X1), and the athlete's right to erasure over
-- the record of who read their data.
--
-- One row per grant or withdrawal of the `health` scope on a link, append only: nothing here is
-- ever updated. The athlete's foreign key cascades, so the rows go with the account. There is no
-- foreign key on the professional, on purpose: a professional's deletion must not take the
-- athlete's history with it (professional_access_log makes the same choice in 002).
CREATE TABLE health_consents (
  id              bigserial PRIMARY KEY,
  athlete_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  professional_id text NOT NULL,
  action          text NOT NULL CHECK (action IN ('grant', 'revoke')),
  notice_version  integer NOT NULL,
  ts              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX health_consents_pair ON health_consents (athlete_id, professional_id, id);

-- professional_access_log has no foreign key (it outlives a professional), so deleting an athlete
-- would leave their rows behind. A trigger removes them inside the very transaction that deletes
-- the account, whichever code path deletes it. Rows kept about a deleted professional are those
-- whose athlete still exists, and they are untouched.
CREATE FUNCTION professional_access_log_erase() RETURNS trigger AS $$
BEGIN
  DELETE FROM professional_access_log WHERE athlete_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER users_erase_access_log AFTER DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION professional_access_log_erase();
