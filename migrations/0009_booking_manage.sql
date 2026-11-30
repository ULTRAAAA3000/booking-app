-- Гість без акаунта керує бронюванням за посиланням із листа: у базі лише HMAC токена, сам токен тільки в листі.
ALTER TABLE bookings ADD COLUMN manage_token_hash TEXT;
CREATE UNIQUE INDEX idx_bookings_manage ON bookings(manage_token_hash) WHERE manage_token_hash IS NOT NULL;
