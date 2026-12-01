-- Модерація відгуків: відгук без акаунта чекає схвалення. pending=1 означає «ще ніхто не вирішив», приховані адміном мають pending=0.
ALTER TABLE reviews ADD COLUMN pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0,1));
CREATE INDEX idx_reviews_pending ON reviews(pending) WHERE pending=1;
