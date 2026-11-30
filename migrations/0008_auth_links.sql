-- Вхід за посиланням і відновлення пароля: таблиця magic_links (з 0001) отримує призначення посилання.
ALTER TABLE magic_links ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login' CHECK (purpose IN ('login','reset'));  -- login: вхід без пароля, reset: новий пароль
CREATE INDEX idx_magic_links_email ON magic_links(email, created_at);
