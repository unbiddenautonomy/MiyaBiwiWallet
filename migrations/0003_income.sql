-- 0003: earnings and a monthly savings goal, for the Analytics tab.
-- kind 'monthly': a take-home amount that counts every month from start_date (YYYY-MM-01) until
--                 end_date (YYYY-MM-01, inclusive), or for as long as end_date is NULL.
-- kind 'one_off': an amount received on start_date (YYYY-MM-DD), such as a bonus.
CREATE TABLE IF NOT EXISTS incomes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id    TEXT,
  user_name    TEXT    NOT NULL CHECK (user_name IN ('Husband', 'Wife')),
  description  TEXT    NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  kind         TEXT    NOT NULL CHECK (kind IN ('monthly', 'one_off')),
  start_date   TEXT    NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date     TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at   TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_incomes_client_id ON incomes (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_incomes_start ON incomes (start_date);
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
