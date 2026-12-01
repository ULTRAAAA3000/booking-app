-- Кілька адміністраторів. Власник зі змінних Cloudflare (ADMIN_EMAIL_HASH, …) лишається завжди; решту додає власник в адмінці.
-- role: owner (усе, включно з керуванням адмінами та безпекою) або manager (усе, крім адмінів і безпеки).
-- totp_secret: власний код 2FA адміна (показується один раз при створенні), NULL = без 2FA.
CREATE TABLE admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'manager' CHECK (role IN ('owner','manager')),
  totp_secret   TEXT,
  disabled      INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1)),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);
-- чия сесія: NULL означає власника зі змінних Cloudflare
ALTER TABLE admin_sessions ADD COLUMN admin_id INTEGER REFERENCES admins(id) ON DELETE CASCADE;
CREATE INDEX idx_admin_sessions_admin ON admin_sessions(admin_id);
