-- 0004: cash taken out in bundles ("bands") of ₹50,000, kept apart from expenses.
-- amount_paise is what was taken out; the number of bundles is amount_paise / 5000000.
CREATE TABLE IF NOT EXISTS cash_bundles (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id    TEXT,
  user_name    TEXT    NOT NULL CHECK (user_name IN ('Husband', 'Wife')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  withdrawn_on TEXT    NOT NULL CHECK (withdrawn_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  note         TEXT    NOT NULL DEFAULT '',
  raw_text     TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at   TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_bundles_client_id ON cash_bundles (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cash_bundles_date ON cash_bundles (withdrawn_on DESC, id DESC);
