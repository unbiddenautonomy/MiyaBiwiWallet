// Versioned migrations for D1. Each migration runs as one batch (a transaction), so it applies
// fully or not at all, and is recorded in schema_migrations. Runs once per isolate.

import schemaSql from '../schema.sql';
import syncFieldsSql from '../migrations/0002_sync_fields.sql';
import incomeSql from '../migrations/0003_income.sql';
import bundlesSql from '../migrations/0004_cash_bundles.sql';
import freshStartSql from '../migrations/0005_fresh_start.sql';
import loginsSql from '../migrations/0006_logins.sql';

/** Statements of a .sql file: comment lines dropped, split on semicolons. */
export function schemaStatements(sql) {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((stmt) => stmt.trim())
    .filter(Boolean);
}

export const MIGRATIONS = [
  { version: 1, statements: schemaStatements(schemaSql) },
  { version: 2, statements: schemaStatements(syncFieldsSql) },
  { version: 3, statements: schemaStatements(incomeSql) },
  { version: 4, statements: schemaStatements(bundlesSql) },
  { version: 5, statements: schemaStatements(freshStartSql) },
  { version: 6, statements: schemaStatements(loginsSql) },
];
export const SCHEMA_VERSION = 6;

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
)`;
const CURRENT = 'SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations';

async function run(db) {
  const [, current] = await db.batch([db.prepare(CREATE_TABLE), db.prepare(CURRENT)]);
  let version = current.results[0].v;
  const applied = [];
  for (const m of MIGRATIONS) {
    if (m.version <= version) continue;
    try {
      await db.batch([
        ...m.statements.map((stmt) => db.prepare(stmt)),
        db.prepare('INSERT INTO schema_migrations (version) VALUES (?1)').bind(m.version),
      ]);
      applied.push(m.version);
      version = m.version;
    } catch (err) {
      // Another isolate may have applied it at the same moment.
      const row = await db.prepare(CURRENT).first();
      if (row && row.v >= m.version) {
        version = row.v;
        continue;
      }
      throw err;
    }
  }
  return { version, applied };
}

let ready = null;

/** Applies pending migrations once per isolate. A failure resets, so the next request retries. */
export function migrate(db) {
  if (!ready) {
    ready = run(db).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}
