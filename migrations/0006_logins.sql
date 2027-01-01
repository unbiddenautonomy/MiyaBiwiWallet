-- 0006: logins. Every entry belongs to a household (one couple), and a household has at most one
-- login each for Husband and Wife. Everything recorded before logins existed belongs to household 1,
-- which its owners claim once with the setup code (OWNER_SETUP_SHA256 in wrangler.toml).
CREATE TABLE IF NOT EXISTS households (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO households (id) VALUES (1);
-- pass_hash is SHA-256(pass_salt + key), where key is the password stretched on the phone (PBKDF2,
-- public/shared/auth.js). The password itself never reaches the server.
CREATE TABLE IF NOT EXISTS members (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id INTEGER NOT NULL,
  person       TEXT    NOT NULL CHECK (person IN ('Husband', 'Wife')),
  email        TEXT    NOT NULL UNIQUE,
  pass_salt    TEXT    NOT NULL,
  pass_hash    TEXT    NOT NULL,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (household_id, person)
);
-- Times below are unix seconds. Tokens and codes are stored only as SHA-256 hashes.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,
  member_id  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_member ON sessions (member_id);
-- person is NULL for the setup code: whoever uses it says who they are.
CREATE TABLE IF NOT EXISTS invites (
  code_hash    TEXT    PRIMARY KEY,
  household_id INTEGER NOT NULL,
  person       TEXT,
  expires_at   INTEGER NOT NULL,
  used_at      INTEGER
);
CREATE TABLE IF NOT EXISTS auth_attempts (
  key          TEXT    PRIMARY KEY,
  window_start INTEGER NOT NULL,
  n            INTEGER NOT NULL
);
ALTER TABLE expenses ADD COLUMN household_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE incomes ADD COLUMN household_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE cash_bundles ADD COLUMN household_id INTEGER NOT NULL DEFAULT 1;
-- A client_id is unique within a household, so one couple's id can never hide or reveal another's row.
DROP INDEX IF EXISTS idx_expenses_client_id;
DROP INDEX IF EXISTS idx_incomes_client_id;
DROP INDEX IF EXISTS idx_cash_bundles_client_id;
CREATE UNIQUE INDEX idx_expenses_client_id ON expenses (household_id, client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX idx_incomes_client_id ON incomes (household_id, client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX idx_cash_bundles_client_id ON cash_bundles (household_id, client_id) WHERE client_id IS NOT NULL;
DROP INDEX IF EXISTS idx_expenses_date_id;
DROP INDEX IF EXISTS idx_expenses_user_date;
DROP INDEX IF EXISTS idx_incomes_start;
DROP INDEX IF EXISTS idx_cash_bundles_date;
CREATE INDEX idx_expenses_household_date ON expenses (household_id, expense_date DESC, id DESC);
CREATE INDEX idx_incomes_household ON incomes (household_id, start_date);
CREATE INDEX idx_cash_bundles_household ON cash_bundles (household_id, withdrawn_on DESC, id DESC);
CREATE TABLE settings_new (
  household_id INTEGER NOT NULL DEFAULT 1,
  key          TEXT    NOT NULL,
  value        TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (household_id, key)
);
INSERT INTO settings_new (household_id, key, value, updated_at) SELECT 1, key, value, updated_at FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;
