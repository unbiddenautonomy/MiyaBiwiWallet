// MiyaBiwiWallet - Cloudflare Worker that serves the PWA (static assets) and a JSON API backed by D1.
//
// API routes:
//   GET    /api/health
//   GET    /api/categories
//   POST   /api/parse                     preview what the smart parser understands (nothing is saved)
//   GET    /api/expenses?start&end
//   GET    /api/report?start&end[&cmp_start&cmp_end[&cmp_cut]]   rows plus totals for a period and the one before
//   POST   /api/expenses                  idempotent on client_id
//   PATCH  /api/expenses/:id              optimistic concurrency with expected_version
//   DELETE /api/expenses/:id              soft delete
//   POST   /api/expenses/:id/restore      undo a delete
//
// Every error body is { error, code, field? }. The page, the Worker and the tests share the
// modules in public/shared/, so a preview and a saved row cannot disagree.

import { CATEGORIES, LIMITS, USERS } from '../public/shared/constants.js';
import { addDays, diffDays, istToday, isValidDate } from '../public/shared/dates.js';
import { parseAmountInput, toPaise } from '../public/shared/money.js';
import { normalizeCategory, parseExpenseText } from '../public/shared/parser.js';
import { RESOLVE_ERRORS, isAllowedDate, resolveExpense, tidyDescription } from '../public/shared/resolve.js';
import { summarize } from '../public/shared/summary.js';
import { migrate, schemaStatements } from './migrate.js';

export { USERS, schemaStatements };

const COLUMNS = `id, client_id, user_name, description, amount_paise, category, is_auto_categorized,
                 expense_date, raw_text, version, created_at, updated_at, deleted_at`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(status, code, message, { field, extra } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
    this.extra = extra;
  }
}

const fail = (status, code, message, field, extra) => new HttpError(status, code, message, { field, extra });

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
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Cf-Access-Jwt-Assertion',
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

async function readJson(request) {
  const type = request.headers.get('Content-Type') || '';
  if (!type.toLowerCase().includes('application/json')) {
    throw fail(415, 'unsupported_media_type', 'Send the body as JSON with Content-Type: application/json.');
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > LIMITS.BODY_MAX_BYTES) {
    throw fail(413, 'body_too_large', `The request body is larger than ${LIMITS.BODY_MAX_BYTES} bytes.`);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw fail(400, 'invalid_json', 'The request body must be a JSON object.');
  }
  return body;
}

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
  if (!Number.isSafeInteger(id) || id <= 0) throw fail(400, 'invalid_id', 'The expense id must be a positive whole number.');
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
      WHERE expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
      ORDER BY expense_date DESC, id DESC`,
  )
    .bind(start, end)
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
        WHERE expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
        ORDER BY expense_date DESC, id DESC`,
    ).bind(range.start, range.end),
  ];
  if (compare) {
    statements.push(env.DB.prepare(
      `SELECT expense_date, user_name, category,
              SUM(amount_paise)        AS amount_paise,
              COUNT(*)                 AS n,
              SUM(is_auto_categorized) AS auto_n
         FROM expenses
        WHERE expense_date BETWEEN ?1 AND ?2 AND deleted_at IS NULL
        GROUP BY expense_date, user_name, category`,
    ).bind(compare.start, compare.end));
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
      `INSERT INTO expenses (user_name, description, amount_paise, category, is_auto_categorized, expense_date, raw_text)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       RETURNING ${COLUMNS}`,
    ).bind(...values).first();
    return json(request, env, { expense: toApi(row) }, 201);
  }

  const [inserted, selected] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO expenses (client_id, user_name, description, amount_paise, category, is_auto_categorized, expense_date, raw_text)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT DO NOTHING`,
    ).bind(clientId, ...values),
    env.DB.prepare(`SELECT ${COLUMNS} FROM expenses WHERE client_id = ?1`).bind(clientId),
  ]);
  const created = inserted.meta.changes === 1;
  // The first write wins: a retry gets the stored row back, even if it was deleted since.
  return json(request, env, { expense: toApi(selected.results[0]), duplicate: !created }, created ? 201 : 200);
}

async function currentRow(env, id) {
  return env.DB.prepare(`SELECT ${COLUMNS} FROM expenses WHERE id = ?1`).bind(id).first();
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
  const assignments = sets.map(([column], k) => `${column} = ?${k + 3}`);
  if (has(body, 'category') || confirmCategory) assignments.push('is_auto_categorized = 0');
  const row = await env.DB.prepare(
    `UPDATE expenses
        SET ${assignments.join(', ')},
            version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND deleted_at IS NULL AND (?2 IS NULL OR version = ?2)
      RETURNING ${COLUMNS}`,
  ).bind(id, expectedVersion, ...sets.map(([, value]) => value)).first();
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
      WHERE id = ?1 AND deleted_at IS NULL
      RETURNING id`,
  ).bind(id).first();
  if (!row) throw notFound();
  return json(request, env, { deleted: true, id });
}

async function restoreExpense(request, env, id) {
  const row = await env.DB.prepare(
    `UPDATE expenses
        SET deleted_at = NULL,
            version = version + 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?1 AND deleted_at IS NOT NULL
      RETURNING ${COLUMNS}`,
  ).bind(id).first();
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
// Router
// ---------------------------------------------------------------------------

const methodNotAllowed = () => fail(405, 'method_not_allowed', 'Method not allowed.');

async function route(request, env, schema) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  if (path === '/api/health') {
    if (method !== 'GET') throw methodNotAllowed();
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses WHERE deleted_at IS NULL').first();
    return json(request, env, { ok: true, expenses: row.n, today: istToday(), schema_version: schema.version });
  }
  if (path === '/api/categories') {
    if (method !== 'GET') throw methodNotAllowed();
    return json(request, env, { categories: CATEGORIES, users: USERS });
  }
  if (path === '/api/parse') {
    if (method !== 'POST') throw methodNotAllowed();
    return previewParse(request, env);
  }
  if (path === '/api/report') {
    if (method !== 'GET') throw methodNotAllowed();
    return report(request, env, url);
  }
  if (path === '/api/expenses') {
    if (method === 'GET') return listExpenses(request, env, url);
    if (method === 'POST') return createExpense(request, env);
    throw methodNotAllowed();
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
