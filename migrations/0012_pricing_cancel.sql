-- Сезонні ціни, знижки за тривалість і правила скасування.
-- price_rules: ціна за ніч на період (ночі від start_date до end_date включно); якщо періоди перетинаються, діє правило, додане пізніше (більший id).
CREATE TABLE price_rules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (end_date >= start_date)
);
CREATE INDEX idx_price_rules_property ON price_rules(property_id, end_date);
-- знижка у відсотках від суми: з 7 ночей і з 28 ночей (діє більша з тих, що підходять)
ALTER TABLE properties ADD COLUMN discount_week_pct  INTEGER NOT NULL DEFAULT 0 CHECK (discount_week_pct BETWEEN 0 AND 90);
ALTER TABLE properties ADD COLUMN discount_month_pct INTEGER NOT NULL DEFAULT 0 CHECK (discount_month_pct BETWEEN 0 AND 90);
-- скасування: безкоштовно, якщо до заїзду лишається не менше cancel_free_days діб; пізніше (але до заїзду) утримується cancel_fee_pct % суми.
-- За замовчуванням, як і раніше, безкоштовно до дня заїзду (до заїзду завжди лишається щонайменше 1 доба).
ALTER TABLE properties ADD COLUMN cancel_free_days INTEGER NOT NULL DEFAULT 1 CHECK (cancel_free_days BETWEEN 0 AND 60);
ALTER TABLE properties ADD COLUMN cancel_fee_pct   INTEGER NOT NULL DEFAULT 0 CHECK (cancel_fee_pct BETWEEN 0 AND 100);
-- сума, утримана при скасуванні за правилами оселі (оплати на сайті ще немає, власник розраховується з гостем сам)
ALTER TABLE bookings ADD COLUMN cancel_fee_minor INTEGER NOT NULL DEFAULT 0;
