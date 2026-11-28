-- Адмінка: рекомендації на головній, сесії адміна, журнал входів, події аналітики, захист від перетину дат при редагуванні броней.
ALTER TABLE properties ADD COLUMN featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0,1));
ALTER TABLE properties ADD COLUMN featured_order INTEGER NOT NULL DEFAULT 0;
UPDATE properties SET featured=1, featured_order=id;   -- наявні оселі лишаються в рекомендаціях

CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,                 -- HMAC токена; сам токен лише в cookie
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  ip_hash    TEXT
);
CREATE TABLE admin_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  event      TEXT NOT NULL,
  ok         INTEGER NOT NULL DEFAULT 0,
  ip_hash    TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_admin_log_time ON admin_log(created_at);

CREATE TABLE events (                          -- аналітика воронки (без cookie, без IP): sid живе лише у sessionStorage
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  sid           TEXT NOT NULL,
  type          TEXT NOT NULL,                 -- pv | search | view_property | book_start | book_ok | dur
  path          TEXT,
  property_slug TEXT,
  meta          TEXT,                          -- JSON з дозволених полів
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_events_type_time ON events(type, created_at);
CREATE INDEX idx_events_sid ON events(sid);

CREATE TRIGGER trg_bookings_no_overlap_upd
BEFORE UPDATE OF property_id, check_in, check_out, status ON bookings
WHEN NEW.status IN ('pending','confirmed') AND (
  EXISTS (SELECT 1 FROM bookings b WHERE b.id <> NEW.id AND b.property_id = NEW.property_id AND b.status IN ('pending','confirmed')
          AND b.check_in < NEW.check_out AND b.check_out > NEW.check_in)
  OR EXISTS (SELECT 1 FROM availability_blocks k WHERE k.property_id = NEW.property_id AND k.start_date < NEW.check_out AND k.end_date > NEW.check_in)
)
BEGIN
  SELECT RAISE(ABORT, 'dates_unavailable');
END;
