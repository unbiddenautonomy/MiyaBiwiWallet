// MiyaBiwiWallet - Cloudflare Worker that serves the PWA (static assets) and a JSON API backed by D1.
//
// API routes:
//   GET    /api/health, /api/categories, POST /api/parse   open to everyone: they hold nobody's data
//   GET    /api/me, POST /api/auth/...    logins (src/auth.js)
// Everything below needs a login and only ever touches that login's household (env.household):
//   GET    /api/expenses?start&end
//   GET    /api/report?start&end[&cmp_start&cmp_end[&cmp_cut]]   rows plus totals for a period and the one before
//   POST   /api/expenses                  idempotent on client_id
//   PATCH  /api/expenses/:id              optimistic concurrency with expected_version
//   DELETE /api/expenses/:id              soft delete
//   POST   /api/expenses/:id/restore      undo a delete
//   GET    /api/incomes                   every live income entry
//   POST   /api/incomes                   a monthly take-home or a one-off earning
//   PATCH  /api/incomes/:id               edit; a monthly amount can change from a given month
//   DELETE /api/incomes/:id               soft delete
//   GET    /api/settings, PUT /api/settings   the monthly savings goal
//   GET    /api/analytics?month=YYYY-MM   savings, projection, trends and insights for a month
//   GET    /api/bundles                   every live cash-bundle record, newest first
//   POST   /api/bundles                   "took out 2 bundles yesterday"; idempotent on client_id
//   PATCH  /api/bundles/:id               edit, with expected_version
//   DELETE /api/bundles/:id               soft delete
//   POST   /api/bundles/:id/restore       undo a delete
//
// Every error body is { error, code, field? }. The page, the Worker and the tests share the
// modules in public/shared/, so a preview and a saved row cannot disagree.

import { CATEGORIES, LIMITS, USERS } from '../public/shared/constants.js';
import { ANALYTICS, analyze, incomeCounts } from '../public/shared/analytics.js';
import { BUNDLE_ERRORS, isAllowedBundleDate, paiseToBundles, resolveBundle } from '../public/shared/bundles.js';
import { addDays, addMonths, diffDays, istToday, isValidDate, rangeFor } from '../public/shared/dates.js';
import { parseAmountInput, toPaise } from '../public/shared/money.js';
import { normalizeCategory, parseExpenseText } from '../public/shared/parser.js';
import { RESOLVE_ERRORS, isAllowedDate, resolveExpense, tidyDescription } from '../public/shared/resolve.js';
import { summarize } from '../public/shared/summary.js';
import { authRoute, requireMember } from './auth.js';
import { HttpError, fail, readJson } from './http.js';
import { migrate, schemaStatements } from './migrate.js';

export { USERS, schemaStatements };

const COLUMNS = `id, client_id, user_name, description, amount_paise, category, is_auto_categorized,
                 expense_date, raw_text, version, created_at, updated_at, deleted_at`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// CORS and responses
// ---------------------------------------------------------------------------

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = allowedOrigins(env);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Household',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && (allowed.includes('*') || allowed.includes(origin))) {
    headers['Access-Control-Allow-Origin'] = allowed.includes('*') ? '*' : origin;
    if (!allowed.includes('*')) headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function json(request, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env),
    },
  });
}

function errorBody(err) {
  return { error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}), ...(err.extra || {}) };
}

// ---------------------------------------------------------------------------
// Request validation. Every rule fails closed: a value of the wrong type is rejected, never coerced.
// ---------------------------------------------------------------------------

const has = (body, key) => Object.prototype.hasOwnProperty.call(body, key);
// On a create, a key that is missing, null or an empty string counts as absent.
const presentOnCreate = (body, key) => has(body, key) && body[key] !== null && body[key] !== '';

function parseUser(value) {
  const match = typeof value === 'string' ? USERS.find((u) => u.toLowerCase() === value.trim().toLowerCase()) : null;
  if (!match) throw fail(400, 'invalid_user', `user_name must be ${USERS.join(' or ')}.`, 'user_name');
  return match;
}

function parseClientId(value) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw fail(400, 'invalid_client_id', 'client_id must be a UUID.', 'client_id');
  }
  return value.toLowerCase();
}

const invalidAmount = () => fail(400, 'invalid_amount', 'The amount must be a number above 0 with at most two decimals.', 'amount_paise');

/** amount_paise: a safe integer of 1 or more. */
function parsePaise(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw invalidAmount();
  return value;
}

/** Legacy amount in rupees: a finite number above 0 with at most two decimals, or a string parseAmountInput accepts. */
function parseLegacyAmount(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0 || Math.abs(value * 100 - Math.round(value * 100)) >= 1e-6) throw invalidAmount();
    const paise = toPaise(value);
    if (!Number.isSafeInteger(paise)) throw sizeError(paise);
    return paise;
  }
  if (typeof value === 'string') {
    const paise = parseAmountInput(value);
    if (paise === null) throw invalidAmount();
    return paise;
  }
  throw invalidAmount();
}

function sizeError(paise) {
  return fail(400, 'amount_too_large', RESOLVE_ERRORS.amount_too_large.message, 'amount_paise');
}

/** Checks the amount size rule for an explicit amount (an update, or before the resolver). */
function checkAmountSize(paise, confirmLarge) {
  if (paise > LIMITS.AMOUNT_MAX_PAISE) throw sizeError(paise);
  if (paise > LIMITS.CONFIRM_ABOVE_PAISE && confirmLarge !== true) {
    throw fail(422, 'amount_needs_confirmation', RESOLVE_ERRORS.amount_needs_confirmation.message, 'amount_paise', { amount_paise: paise });
  }
}

function parseId(raw) {
  const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw fail(400, 'invalid_id', 'The id must be a positive whole number.');
  return id;
}

/** The client's "today" is trusted only within TODAY_SKEW_DAYS of IST today. */
function pickToday(value) {
  const ist = istToday();
  if (isValidDate(value) && Math.abs(diffDays(ist, value)) <= LIMITS.TODAY_SKEW_DAYS) return value;
  return ist;
}

const invalidRange = (message) => fail(400, 'invalid_range', message);

function readRange(url, startKey = 'start', endKey = 'end') {
  const start = url.searchParams.get(startKey);
  const end = url.searchParams.get(endKey);
  if (!isValidDate(start) || !isValidDate(end)) throw invalidRange(`${startKey} and ${endKey} are required as YYYY-MM-DD.`);
  if (start > end) throw invalidRange(`${startKey} must be on or before ${endKey}.`);
  if (diffDays(start, end) > LIMITS.MAX_RANGE_DAYS) throw invalidRange(`A range cannot exceed ${LIMITS.MAX_RANGE_DAYS} days.`);
  return { start, end };
}

function toApi(row) {
  return {
    id: row.id,
    client_id: row.client_id ?? null,
    user_name: row.user_name,
    description: row.description,
    amount_paise: row.amount_paise,
    amount: row.amount_paise / 100,
    category: row.category,
    is_auto_categorized: row.is_auto_categorized === 1,
    expense_date: row.expense_date,
    raw_text: row.raw_text,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at ?? null,
  };
}

const RESOLVE_STATUS = {
  amount_missing: 422,
  amount_too_large: 400,
  amount_needs_confirmation: 422,
  invalid_category: 400,
  invalid_date: 400,
};

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function listExpenses(request, env, url) {
  const { start, end } = readRange(url);
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} FROM expenses
      WHERE household_id = ?3 AND expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
      ORDER BY expense_date DESC, id DESC`,
  )
    .bind(start, end, env.household)
    .all();
  const expenses = results.map(toApi);
  const s = summarize(expenses);
  return json(request, env, {
    start,
    end,
    count: expenses.length,
    total: s.total_paise / 100,
    totals_by_user: Object.fromEntries(Object.entries(s.by_user).map(([u, p]) => [u, p / 100])),
    expenses,
  });
}

async function report(request, env, url) {
  const range = readRange(url);
  const p = url.searchParams;
  const hasCmpStart = p.has('cmp_start');
  const hasCmpEnd = p.has('cmp_end');
  const hasCut = p.has('cmp_cut');
  let compare = null;
  if (hasCmpStart || hasCmpEnd) {
    if (!hasCmpStart || !hasCmpEnd) throw invalidRange('cmp_start and cmp_end go together.');
    compare = readRange(url, 'cmp_start', 'cmp_end');
    if (compare.end >= range.start) throw invalidRange('The comparison period must end before start.');
  }
  let cut = null;
  if (hasCut) {
    cut = p.get('cmp_cut');
    if (!compare) throw invalidRange('cmp_cut needs a comparison period.');
    if (!isValidDate(cut) || cut < compare.start || cut > compare.end) throw invalidRange('cmp_cut must lie inside the comparison period.');
  }

  const statements = [
    env.DB.prepare(
      `SELECT ${COLUMNS}
         FROM expenses
        WHERE household_id = ?3 AND expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
        ORDER BY expense_date DESC, id DESC`,
    ).bind(range.start, range.end, env.household),
  ];
  if (compare) {
    statements.push(env.DB.prepare(
      `SELECT expense_date, user_name, category,
              SUM(amount_paise)        AS amount_paise,
              COUNT(*)                 AS n,
              SUM(is_auto_categorized) AS auto_n
         FROM expenses
        WHERE household_id = ?3 AND expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
        GROUP BY expense_date, user_name, category`,
    ).bind(compare.start, compare.end, env.household));
  }
  // One batch, so both periods come from one snapshot.
  const [current, previous] = await env.DB.batch(statements);
  const expenses = current.results.map(toApi);
  const groups = previous ? previous.results : [];
  return json(request, env, {
    today: istToday(),
    range,
    expenses,
    summary: summarize(expenses),
    previous: compare
      ? {
        range: compare,
        summary: summarize(groups),
        to_date: cut ? { end: cut, summary: summarize(groups, { until: cut }) } : null,
      }
      : null,
  });
}

async function createExpense(request, env) {
  const body = await readJson(request);
  const user = parseUser(presentOnCreate(body, 'user_name') ? body.user_name : undefined);
  const clientId = presentOnCreate(body, 'client_id') ? parseClientId(body.client_id) : null;

  let amountPaise;
  if (presentOnCreate(body, 'amount_paise')) amountPaise = parsePaise(body.amount_paise);
  else if (presentOnCreate(body, 'amount')) amountPaise = parseLegacyAmount(body.amount);
  if (amountPaise !== undefined && amountPaise > LIMITS.AMOUNT_MAX_PAISE) throw sizeError(amountPaise);

  if (presentOnCreate(body, 'text') && typeof body.text !== 'string') {
    throw fail(400, 'invalid_text', 'text must be a string.', 'text');
  }
  if (presentOnCreate(body, 'description') && typeof body.description !== 'string') {
    throw fail(400, 'invalid_description', 'description must be a string.', 'description');
  }

  const today = pickToday(body.today);
  const result = resolveExpense({
    text: presentOnCreate(body, 'text') ? body.text : undefined,
    description: presentOnCreate(body, 'description') ? body.description : undefined,
    amount_paise: amountPaise,
    category: presentOnCreate(body, 'category') ? body.category : undefined,
    expense_date: presentOnCreate(body, 'expense_date') ? body.expense_date : undefined,
    today,
    confirm_large: body.confirm_large === true,
  });
  if (!result.ok) {
    const extra = result.code === 'amount_needs_confirmation' ? { amount_paise: result.fields.amount_paise } : undefined;
    throw fail(RESOLVE_STATUS[result.code], result.code, result.message, result.field, extra);
  }
  const f = result.fields;
  const values = [user, f.description, f.amount_paise, f.category, f.is_auto_categorized, f.expense_date, f.raw_text];

  if (!clientId) {
    // Pages cached before this release send no client_id.
    const row = await env.DB.prepare(
      `INSERT INTO expenses (user_name, description, amount_paise, category, is_auto_categorized, expense_date, raw_text, household_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       RETURNING ${COLUMNS}`,
    ).bind(...values, env.household).first();
    return json(request, env, { expense: toApi(row) }, 201);
  }

  const [inserted, selected] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO expenses (client_id, user_name, description, amount_paise, category, is_auto_categorized, expense_date, raw_text, household_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT DO NOTHING`,
    ).bind(clientId, ...values, env.household),
    env.DB.prepare(`SELECT ${COLUMNS} FROM expenses WHERE client_id = ?1 AND household_id = ?2`).bind(clientId, env.household),
  ]);
  const created = inserted.meta.changes === 1;
  // The first write wins: a retry gets the stored row back, even if it was deleted since.
  return json(request, env, { expense: toApi(selected.results[0]), duplicate: !created }, created ? 201 : 200);
}

async function currentRow(env, id) {
  return env.DB.prepare(`SELECT ${COLUMNS} FROM expenses WHERE id = ?1 AND household_id = ?2`).bind(id, env.household).first();
}

const notFound = () => fail(404, 'not_found', 'That expense no longer exists.');

async function updateExpense(request, env, id) {
  const body = await readJson(request);
  const sets = [];

  let expectedVersion = null;
  if (has(body, 'expected_version')) {
    if (!Number.isSafeInteger(body.expected_version) || body.expected_version < 1) {
      throw fail(400, 'invalid_version', 'expected_version must be a whole number of 1 or more.', 'expected_version');
    }
    expectedVersion = body.expected_version;
  }
  if (has(body, 'category')) {
    const category = normalizeCategory(body.category);
    if (!category) throw fail(400, 'invalid_category', RESOLVE_ERRORS.invalid_category.message, 'category');
    sets.push(['category', category]);
  }
  let paise;
  if (has(body, 'amount_paise')) paise = parsePaise(body.amount_paise);
  else if (has(body, 'amount')) paise = parseLegacyAmount(body.amount);
  if (paise !== undefined) {
    checkAmountSize(paise, body.confirm_large);
    sets.push(['amount_paise', paise]);
  }
  if (has(body, 'description')) {
    const description = tidyDescription(body.description);
    if (!description) throw fail(400, 'invalid_description', 'The description cannot be empty.', 'description');
    sets.push(['description', description]);
  }
  if (has(body, 'expense_date')) {
    if (!isAllowedDate(body.expense_date, istToday())) {
      throw fail(400, 'invalid_date', RESOLVE_ERRORS.invalid_date.message, 'expense_date');
    }
    sets.push(['expense_date', body.expense_date]);
  }
  if (has(body, 'user_name')) sets.push(['user_name', parseUser(body.user_name)]);

  const confirmCategory = body.confirm_category === true;
  if (sets.length === 0 && !confirmCategory) {
    throw fail(400, 'nothing_to_update', 'Nothing to update. Send category, amount_paise, description, expense_date or user_name.');
  }

  // Only a chosen or confirmed category clears the ✨ flag. Other edits leave it alone.
  const assignments = sets.map(([column], k) => `${column} = ?${k + 4}`);
  if (has(body, 'category') || confirmCategory) assignments.push('is_auto_categorized = 0');
  const row = await env.DB.prepare(
    `UPDATE expenses
        SET ${assignments.join(', ')},
            version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?3 AND deleted_at IS NULL AND (?2 IS NULL OR version = ?2)
      RETURNING ${COLUMNS}`,
  ).bind(id, expectedVersion, env.household, ...sets.map(([, value]) => value)).first();
  if (row) return json(request, env, { expense: toApi(row) });

  const current = await currentRow(env, id);
  if (!current || current.deleted_at) throw notFound();
  throw fail(409, 'version_conflict', 'Changed on the other phone. Check and save again.', undefined, { expense: toApi(current) });
}

async function deleteExpense(request, env, id) {
  const row = await env.DB.prepare(
    `UPDATE expenses
        SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
            version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NULL
      RETURNING id`,
  ).bind(id, env.household).first();
  if (!row) throw notFound();
  return json(request, env, { deleted: true, id });
}

async function restoreExpense(request, env, id) {
  const row = await env.DB.prepare(
    `UPDATE expenses
        SET deleted_at = NULL,
            version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NOT NULL
      RETURNING ${COLUMNS}`,
  ).bind(id, env.household).first();
  if (row) return json(request, env, { expense: toApi(row) });
  // A repeated undo is harmless: a live row comes back as it is.
  const current = await currentRow(env, id);
  if (!current) throw notFound();
  return json(request, env, { expense: toApi(current) });
}

async function previewParse(request, env) {
  const body = await readJson(request);
  const text = typeof body.text === 'string' ? body.text.slice(0, LIMITS.TEXT_MAX) : '';
  const parsed = parseExpenseText(text);
  // Nothing is saved here, so any valid "today" from the phone is trusted.
  const base = isValidDate(body.today) ? body.today : istToday();
  return json(request, env, { ...parsed, expense_date: addDays(base, parsed.date_offset_days) });
}

// ---------------------------------------------------------------------------
// Income, the savings goal and analytics
// ---------------------------------------------------------------------------

const INCOME_COLUMNS = `id, client_id, user_name, description, amount_paise, kind, start_date, end_date,
                        version, created_at, updated_at, deleted_at`;
const INCOME_KINDS = ['monthly', 'one_off'];
const MONTH_RE = /^\d{4}-\d{2}$/;

function incomeToApi(row) {
  return {
    id: row.id,
    client_id: row.client_id ?? null,
    user_name: row.user_name,
    description: row.description,
    amount_paise: row.amount_paise,
    kind: row.kind,
    start_date: row.start_date,
    end_date: row.end_date ?? null,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** A month as YYYY-MM, returned as its first day. It cannot be after the current IST month. */
function parseMonth(value, field) {
  const bad = () => fail(400, 'invalid_month', `${field} must be a month written YYYY-MM, from 2020-01 up to this month.`, field);
  if (typeof value !== 'string' || !MONTH_RE.test(value) || !isValidDate(`${value}-01`)) throw bad();
  const month = `${value}-01`;
  if (month < LIMITS.MIN_DATE || month > `${istToday().slice(0, 7)}-01`) throw bad();
  return month;
}

function parseIncomeDate(kind, value) {
  if (kind === 'monthly') return parseMonth(value, 'start');
  if (!isAllowedDate(value, istToday())) throw fail(400, 'invalid_date', RESOLVE_ERRORS.invalid_date.message, 'start');
  return value;
}

function parseIncomeDescription(value, kind) {
  if (value === undefined || value === null || value === '') return kind === 'monthly' ? 'Salary' : 'Extra income';
  if (typeof value !== 'string') throw fail(400, 'invalid_description', 'description must be a string.', 'description');
  const description = tidyDescription(value);
  if (!description) throw fail(400, 'invalid_description', 'The description cannot be empty.', 'description');
  return description;
}

function parseIncomeAmount(value) {
  const paise = parsePaise(value);
  if (paise > LIMITS.AMOUNT_MAX_PAISE) throw sizeError(paise);
  return paise;
}

const incomeNotFound = () => fail(404, 'not_found', 'That income entry no longer exists.');

async function listIncomes(request, env) {
  const { results } = await env.DB.prepare(
    `SELECT ${INCOME_COLUMNS} FROM incomes WHERE household_id = ?1 AND deleted_at IS NULL
      ORDER BY kind, start_date DESC, id DESC`,
  ).bind(env.household).all();
  return json(request, env, { incomes: results.map(incomeToApi) });
}

async function createIncome(request, env) {
  const body = await readJson(request);
  const user = parseUser(presentOnCreate(body, 'user_name') ? body.user_name : undefined);
  const clientId = presentOnCreate(body, 'client_id') ? parseClientId(body.client_id) : null;
  const kind = body.kind;
  if (!INCOME_KINDS.includes(kind)) throw fail(400, 'invalid_kind', 'kind must be monthly or one_off.', 'kind');
  const amount = parseIncomeAmount(body.amount_paise);
  const start = parseIncomeDate(kind, body.start);
  const description = parseIncomeDescription(body.description, kind);

  const [inserted, selected] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO incomes (client_id, user_name, description, amount_paise, kind, start_date, household_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT DO NOTHING
       RETURNING ${INCOME_COLUMNS}`,
    ).bind(clientId, user, description, amount, kind, start, env.household),
    env.DB.prepare(`SELECT ${INCOME_COLUMNS} FROM incomes WHERE client_id = ?1 AND household_id = ?2`).bind(clientId, env.household),
  ]);
  if (inserted.results.length) return json(request, env, { income: incomeToApi(inserted.results[0]) }, 201);
  return json(request, env, { income: incomeToApi(selected.results[0]), duplicate: true }, 200);
}

/**
 * Edits an income entry. A monthly amount changed with from_month after its first month keeps the
 * months before as they were: the entry ends the month before and a new one starts at from_month.
 * end_month stops a monthly entry after that month (null starts it again).
 */
async function updateIncome(request, env, id) {
  const body = await readJson(request);
  const current = await env.DB.prepare(`SELECT ${INCOME_COLUMNS} FROM incomes WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NULL`).bind(id, env.household).first();
  if (!current) throw incomeNotFound();
  if (has(body, 'expected_version')) {
    if (!Number.isSafeInteger(body.expected_version) || body.expected_version < 1) {
      throw fail(400, 'invalid_version', 'expected_version must be a whole number of 1 or more.', 'expected_version');
    }
    if (body.expected_version !== current.version) {
      throw fail(409, 'version_conflict', 'Changed on the other phone. Check and save again.', undefined, { income: incomeToApi(current) });
    }
  }
  const next = { ...current };
  if (has(body, 'amount_paise')) next.amount_paise = parseIncomeAmount(body.amount_paise);
  if (has(body, 'description')) next.description = parseIncomeDescription(body.description, current.kind);
  if (has(body, 'user_name')) next.user_name = parseUser(body.user_name);
  if (has(body, 'start')) next.start_date = parseIncomeDate(current.kind, body.start);
  if (has(body, 'end_month')) {
    if (current.kind !== 'monthly') throw fail(400, 'invalid_end', 'Only a monthly income can be stopped.', 'end_month');
    next.end_date = body.end_month === null ? null : parseMonth(body.end_month, 'end_month');
  }
  if (next.end_date && next.end_date < next.start_date) {
    throw fail(400, 'invalid_end', 'A monthly income cannot stop before it starts.', 'end_month');
  }
  const changed = ['amount_paise', 'description', 'user_name', 'start_date', 'end_date'].some((k) => next[k] !== current[k]);
  if (!changed) throw fail(400, 'nothing_to_update', 'Nothing to update.');

  let split = null;
  if (has(body, 'from_month') && current.kind === 'monthly') {
    split = parseMonth(body.from_month, 'from_month');
    if (split <= current.start_date || (current.end_date && split > current.end_date)) split = null;
  }
  const update = (row, version) => env.DB.prepare(
    `UPDATE incomes
        SET amount_paise = ?3, description = ?4, user_name = ?5, start_date = ?6, end_date = ?7,
            version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?8 AND version = ?2 AND deleted_at IS NULL
      RETURNING ${INCOME_COLUMNS}`,
  ).bind(id, version, row.amount_paise, row.description, row.user_name, row.start_date, row.end_date, env.household);

  if (!split) {
    const row = await update(next, current.version).first();
    if (!row) throw fail(409, 'version_conflict', 'Changed on the other phone. Check and save again.');
    return json(request, env, { income: incomeToApi(row) });
  }
  // The months before from_month keep the old entry; from_month onwards gets the new values.
  const before = { ...current, end_date: addMonths(split, -1) };
  const [ended, inserted] = await env.DB.batch([
    update(before, current.version),
    env.DB.prepare(
      `INSERT INTO incomes (user_name, description, amount_paise, kind, start_date, end_date, household_id)
       VALUES (?1, ?2, ?3, 'monthly', ?4, ?5, ?6)
       RETURNING ${INCOME_COLUMNS}`,
    ).bind(next.user_name, next.description, next.amount_paise, split, current.end_date, env.household),
  ]);
  if (!ended.results.length) throw fail(409, 'version_conflict', 'Changed on the other phone. Check and save again.');
  return json(request, env, { income: incomeToApi(inserted.results[0]), previous: incomeToApi(ended.results[0]) });
}

async function deleteIncome(request, env, id) {
  const row = await env.DB.prepare(
    `UPDATE incomes
        SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NULL
      RETURNING id`,
  ).bind(id, env.household).first();
  if (!row) throw incomeNotFound();
  return json(request, env, { deleted: true, id });
}

async function readGoal(env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE household_id = ?1 AND key = 'savings_goal_paise'`).bind(env.household).first();
  const n = row ? Number(row.value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function getSettings(request, env) {
  return json(request, env, { savings_goal_paise: await readGoal(env) });
}

async function putSettings(request, env) {
  const body = await readJson(request);
  if (!has(body, 'savings_goal_paise')) throw fail(400, 'nothing_to_update', 'Send savings_goal_paise.');
  const goal = body.savings_goal_paise;
  if (goal === null || goal === 0) {
    await env.DB.prepare(`DELETE FROM settings WHERE household_id = ?1 AND key = 'savings_goal_paise'`).bind(env.household).run();
    return json(request, env, { savings_goal_paise: null });
  }
  const paise = parseIncomeAmount(goal);
  await env.DB.prepare(
    `INSERT INTO settings (household_id, key, value) VALUES (?2, 'savings_goal_paise', ?1)
     ON CONFLICT (household_id, key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).bind(String(paise), env.household).run();
  return json(request, env, { savings_goal_paise: paise });
}

async function analytics(request, env, url) {
  const month = parseMonth(url.searchParams.get('month') || istToday().slice(0, 7), 'month');
  const end = rangeFor('month', month).end;
  const start = addMonths(month, -(ANALYTICS.HISTORY_MONTHS - 1));
  const [groups, incomes, goal, top] = await env.DB.batch([
    env.DB.prepare(
      `SELECT expense_date, user_name, category, SUM(amount_paise) AS amount_paise, COUNT(*) AS n
         FROM expenses
        WHERE household_id = ?3 AND expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
        GROUP BY expense_date, user_name, category`,
    ).bind(start, end, env.household),
    env.DB.prepare(
      `SELECT ${INCOME_COLUMNS} FROM incomes
        WHERE household_id = ?3 AND deleted_at IS NULL AND start_date <= ?2 AND (end_date IS NULL OR end_date >= ?1)
        ORDER BY kind, start_date DESC, id DESC`,
    ).bind(start, end, env.household),
    env.DB.prepare(`SELECT value FROM settings WHERE household_id = ?1 AND key = 'savings_goal_paise'`).bind(env.household),
    env.DB.prepare(
      `SELECT description, amount_paise, expense_date, category, user_name
         FROM expenses
        WHERE household_id = ?3 AND expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
        ORDER BY amount_paise DESC, id DESC
        LIMIT 3`,
    ).bind(month, end, env.household),
  ]);
  const goalValue = goal.results.length ? Number(goal.results[0].value) : NaN;
  const incomeRows = incomes.results.map(incomeToApi);
  const result = analyze({
    rows: groups.results,
    incomes: incomeRows,
    goalPaise: Number.isSafeInteger(goalValue) && goalValue > 0 ? goalValue : null,
    month,
    today: istToday(),
    top: top.results,
  });
  return json(request, env, { ...result, incomes: incomeRows.filter((i) => incomeCounts(i, month)) });
}

// ---------------------------------------------------------------------------
// Cash bundles: money taken out in ₹50,000 bundles, kept apart from expenses
// ---------------------------------------------------------------------------

const BUNDLE_COLUMNS = `id, client_id, user_name, amount_paise, withdrawn_on, note, raw_text, version,
                        created_at, updated_at, deleted_at`;
const bundleNotFound = () => fail(404, 'not_found', 'That bundle record no longer exists.');

function bundleToApi(row) {
  return {
    id: row.id,
    client_id: row.client_id ?? null,
    user_name: row.user_name,
    amount_paise: row.amount_paise,
    bundles: paiseToBundles(row.amount_paise),
    withdrawn_on: row.withdrawn_on,
    note: row.note,
    raw_text: row.raw_text ?? null,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const bundleFail = (code) => fail(400, code, BUNDLE_ERRORS[code].message, BUNDLE_ERRORS[code].field);

function parseBundleCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw fail(400, 'invalid_bundles', 'bundles must be a number above 0.', 'bundles');
  }
  if (value * 5_000_000 > LIMITS.AMOUNT_MAX_PAISE) throw sizeError();
  return value;
}

function parseBundleNoteField(value) {
  if (value === null) return '';
  if (typeof value !== 'string') throw fail(400, 'invalid_note', 'note must be a string.', 'note');
  return value;
}

async function listBundles(request, env) {
  const { results } = await env.DB.prepare(
    `SELECT ${BUNDLE_COLUMNS} FROM cash_bundles WHERE household_id = ?1 AND deleted_at IS NULL
      ORDER BY withdrawn_on DESC, id DESC LIMIT 5000`,
  ).bind(env.household).all();
  return json(request, env, { bundles: results.map(bundleToApi) });
}

async function createBundle(request, env) {
  const body = await readJson(request);
  const user = parseUser(presentOnCreate(body, 'user_name') ? body.user_name : undefined);
  const clientId = presentOnCreate(body, 'client_id') ? parseClientId(body.client_id) : null;
  if (has(body, 'text') && body.text !== null && typeof body.text !== 'string') {
    throw fail(400, 'invalid_text', 'text must be a string.', 'text');
  }
  const input = { text: body.text || '', today: pickToday(body.today) };
  if (presentOnCreate(body, 'amount_paise')) input.amount_paise = parseIncomeAmount(body.amount_paise);
  else if (presentOnCreate(body, 'bundles')) input.bundles = parseBundleCount(body.bundles);
  if (presentOnCreate(body, 'withdrawn_on')) {
    if (typeof body.withdrawn_on !== 'string') throw bundleFail('invalid_date');
    input.withdrawn_on = body.withdrawn_on;
  }
  if (has(body, 'note')) input.note = parseBundleNoteField(body.note);
  const r = resolveBundle(input);
  if (!r.ok) throw fail(400, r.code, r.message, r.field);
  // A date can never be after the real IST today, whatever the phone says.
  if (r.fields.withdrawn_on > istToday()) throw bundleFail('invalid_date');
  const f = r.fields;
  const [inserted, selected] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO cash_bundles (client_id, user_name, amount_paise, withdrawn_on, note, raw_text, household_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT DO NOTHING
       RETURNING ${BUNDLE_COLUMNS}`,
    ).bind(clientId, user, f.amount_paise, f.withdrawn_on, f.note, f.raw_text, env.household),
    env.DB.prepare(`SELECT ${BUNDLE_COLUMNS} FROM cash_bundles WHERE client_id = ?1 AND household_id = ?2`).bind(clientId, env.household),
  ]);
  if (inserted.results.length) return json(request, env, { bundle: bundleToApi(inserted.results[0]) }, 201);
  return json(request, env, { bundle: bundleToApi(selected.results[0]), duplicate: true }, 200);
}

async function updateBundle(request, env, id) {
  const body = await readJson(request);
  const current = await env.DB.prepare(`SELECT ${BUNDLE_COLUMNS} FROM cash_bundles WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NULL`).bind(id, env.household).first();
  if (!current) throw bundleNotFound();
  if (has(body, 'expected_version')) {
    if (!Number.isSafeInteger(body.expected_version) || body.expected_version < 1) {
      throw fail(400, 'invalid_version', 'expected_version must be a whole number of 1 or more.', 'expected_version');
    }
    if (body.expected_version !== current.version) {
      throw fail(409, 'version_conflict', 'Changed on the other phone. Check and save again.', undefined, { bundle: bundleToApi(current) });
    }
  }
  const next = {};
  if (has(body, 'amount_paise')) next.amount_paise = parseIncomeAmount(body.amount_paise);
  else if (has(body, 'bundles')) next.amount_paise = Math.round(parseBundleCount(body.bundles) * 50_000) * 100;
  if (has(body, 'withdrawn_on')) {
    if (!isAllowedBundleDate(body.withdrawn_on, istToday())) throw bundleFail('invalid_date');
    next.withdrawn_on = body.withdrawn_on;
  }
  if (has(body, 'note')) {
    next.note = parseBundleNoteField(body.note).normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, LIMITS.DESCRIPTION_MAX);
  }
  if (has(body, 'user_name')) next.user_name = parseUser(body.user_name);
  const keys = Object.keys(next);
  if (!keys.length) throw fail(400, 'nothing_to_update', 'Send at least one field to change.');
  const sets = keys.map((k, i) => `${k} = ?${i + 4}`).join(', ');
  const row = await env.DB.prepare(
    `UPDATE cash_bundles
        SET ${sets}, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?3 AND version = ?2 AND deleted_at IS NULL
      RETURNING ${BUNDLE_COLUMNS}`,
  ).bind(id, current.version, env.household, ...keys.map((k) => next[k])).first();
  if (!row) {
    const now = await env.DB.prepare(`SELECT ${BUNDLE_COLUMNS} FROM cash_bundles WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NULL`).bind(id, env.household).first();
    if (!now) throw bundleNotFound();
    throw fail(409, 'version_conflict', 'Changed on the other phone. Check and save again.', undefined, { bundle: bundleToApi(now) });
  }
  return json(request, env, { bundle: bundleToApi(row) });
}

async function deleteBundle(request, env, id) {
  const row = await env.DB.prepare(
    `UPDATE cash_bundles
        SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NULL
      RETURNING id`,
  ).bind(id, env.household).first();
  if (!row) throw bundleNotFound();
  return json(request, env, { deleted: true, id });
}

async function restoreBundle(request, env, id) {
  const row = await env.DB.prepare(
    `UPDATE cash_bundles
        SET deleted_at = NULL, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND household_id = ?2 AND deleted_at IS NOT NULL
      RETURNING ${BUNDLE_COLUMNS}`,
  ).bind(id, env.household).first();
  if (row) return json(request, env, { bundle: bundleToApi(row) });
  const current = await env.DB.prepare(`SELECT ${BUNDLE_COLUMNS} FROM cash_bundles WHERE id = ?1 AND household_id = ?2`).bind(id, env.household).first();
  if (!current) throw bundleNotFound();
  return json(request, env, { bundle: bundleToApi(current) });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const methodNotAllowed = () => fail(405, 'method_not_allowed', 'Method not allowed.');

async function route(request, bindings, schema) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  if (path === '/api/health') {
    if (method !== 'GET') throw methodNotAllowed();
    return json(request, bindings, { ok: true, today: istToday(), schema_version: schema.version });
  }
  if (path === '/api/categories') {
    if (method !== 'GET') throw methodNotAllowed();
    return json(request, bindings, { categories: CATEGORIES, users: USERS });
  }
  if (path === '/api/parse') {
    if (method !== 'POST') throw methodNotAllowed();
    return previewParse(request, bindings);
  }
  const auth = await authRoute(path, request, bindings);
  if (auth) {
    const res = json(request, bindings, auth.data, auth.status);
    if (auth.cookie) res.headers.append('Set-Cookie', auth.cookie);
    return res;
  }

  // From here on every route reads or writes a couple's data, so it needs a login. Each query filters
  // on env.household, which only the session can set.
  const member = await requireMember(request, bindings);
  const env = { DB: bindings.DB, ALLOWED_ORIGINS: bindings.ALLOWED_ORIGINS, household: member.household_id };

  if (path === '/api/report') {
    if (method !== 'GET') throw methodNotAllowed();
    return report(request, env, url);
  }
  if (path === '/api/expenses') {
    if (method === 'GET') return listExpenses(request, env, url);
    if (method === 'POST') return createExpense(request, env);
    throw methodNotAllowed();
  }
  if (path === '/api/incomes') {
    if (method === 'GET') return listIncomes(request, env);
    if (method === 'POST') return createIncome(request, env);
    throw methodNotAllowed();
  }
  const income = path.match(/^\/api\/incomes\/([^/]+)$/);
  if (income) {
    const id = parseId(income[1]);
    if (method === 'PATCH') return updateIncome(request, env, id);
    if (method === 'DELETE') return deleteIncome(request, env, id);
    throw methodNotAllowed();
  }
  if (path === '/api/bundles') {
    if (method === 'GET') return listBundles(request, env);
    if (method === 'POST') return createBundle(request, env);
    throw methodNotAllowed();
  }
  const bundleRestore = path.match(/^\/api\/bundles\/([^/]+)\/restore$/);
  if (bundleRestore) {
    if (method !== 'POST') throw methodNotAllowed();
    return restoreBundle(request, env, parseId(bundleRestore[1]));
  }
  const bundle = path.match(/^\/api\/bundles\/([^/]+)$/);
  if (bundle) {
    const id = parseId(bundle[1]);
    if (method === 'PATCH') return updateBundle(request, env, id);
    if (method === 'DELETE') return deleteBundle(request, env, id);
    throw methodNotAllowed();
  }
  if (path === '/api/settings') {
    if (method === 'GET') return getSettings(request, env);
    if (method === 'PUT') return putSettings(request, env);
    throw methodNotAllowed();
  }
  if (path === '/api/analytics') {
    if (method !== 'GET') throw methodNotAllowed();
    return analytics(request, env, url);
  }
  const restore = path.match(/^\/api\/expenses\/([^/]+)\/restore$/);
  if (restore) {
    if (method !== 'POST') throw methodNotAllowed();
    return restoreExpense(request, env, parseId(restore[1]));
  }
  const match = path.match(/^\/api\/expenses\/([^/]+)$/);
  if (match) {
    if (method !== 'PATCH' && method !== 'DELETE') throw methodNotAllowed();
    const id = parseId(match[1]);
    if (method === 'PATCH') return updateExpense(request, env, id);
    return deleteExpense(request, env, id);
  }
  throw fail(404, 'not_found', 'Not found.');
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    // Only /api/* is routed to the Worker by run_worker_first; anything else is a static asset.
    if (!pathname.startsWith('/api/') && pathname !== '/api' && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    try {
      if (!env.DB) throw new Error('D1 binding "DB" is not configured');
      const schema = await migrate(env.DB);
      return await route(request, env, schema);
    } catch (err) {
      if (err instanceof HttpError) return json(request, env, errorBody(err), err.status);
      console.error('Unhandled error', err && err.stack ? err.stack : err);
      return json(request, env, { error: 'Something went wrong on the server. Try again.', code: 'internal' }, 500);
    }
  },
};
