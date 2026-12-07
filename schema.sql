-- MiyaBiwiWallet D1 schema, migration 1.
-- Later changes live in migrations/ (0002_sync_fields.sql adds client_id, version and deleted_at).
-- The Worker applies every migration automatically on first use and records each one in
-- schema_migrations (src/migrate.js), so no manual step is needed.
-- This file is idempotent: safe to run any number of times.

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
