-- MiyaBiwiWallet D1 schema.
-- Idempotent: safe to run any number of times. The Worker also applies it automatically on first use.
-- Manual apply: npx wrangler d1 execute miyabiwiwallet-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS expenses (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_name           TEXT    NOT NULL CHECK (user_name IN ('Husband', 'Wife')),
  description         TEXT    NOT NULL,
  amount_paise        INTEGER NOT NULL CHECK (amount_paise > 0),
  category            TEXT    NOT NULL DEFAULT 'Other',
  is_auto_categorized INTEGER NOT NULL DEFAULT 0 CHECK (is_auto_categorized IN (0, 1)),
  expense_date        TEXT    NOT NULL CHECK (expense_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  raw_text            TEXT,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Range queries (Day / Week / Month) filter on expense_date and sort by expense_date DESC, id DESC.
CREATE INDEX IF NOT EXISTS idx_expenses_date_id ON expenses (expense_date DESC, id DESC);

-- Per-person totals within a date range.
CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses (user_name, expense_date);
