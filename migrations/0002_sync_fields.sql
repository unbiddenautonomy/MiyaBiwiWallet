-- 0002: idempotent creates (client_id), optimistic concurrency (version), soft delete (deleted_at).
ALTER TABLE expenses ADD COLUMN client_id TEXT;
ALTER TABLE expenses ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE expenses ADD COLUMN deleted_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_client_id ON expenses (client_id) WHERE client_id IS NOT NULL;
