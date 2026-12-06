// MiyaBiwiWallet - Cloudflare Worker that serves the PWA (static assets) and a JSON API backed by D1.
//
// API routes:
//   GET    /api/health
//   GET    /api/categories
//   POST   /api/parse                 preview what the smart parser understands (nothing is saved)
//   GET    /api/expenses?start=YYYY-MM-DD&end=YYYY-MM-DD
//   POST   /api/expenses
//   PATCH  /api/expenses/:id
//   DELETE /api/expenses/:id

import {
  CATEGORIES,
  DEFAULT_CATEGORY,
  categorize,
  cleanDescription,
  normalizeCategory,
  parseExpenseText,
} from './parser.js';
import schemaSql from '../schema.sql';

export const USERS = ['Husband', 'Wife'];
const MAX_AMOUNT = 100000000; // 10 crore - guards against typos like an extra five zeros.
const MAX_RANGE_DAYS = 400;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Schema bootstrap: create tables/indexes once per isolate, so a fresh D1 database
// works on the very first request with no manual migration step.
// ---------------------------------------------------------------------------

export function schemaStatements(sql) {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((stmt) => stmt.trim())
    .filter(Boolean);
}

const SCHEMA_STATEMENTS = schemaStatements(schemaSql);
let schemaReady = null;

function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = db.batch(SCHEMA_STATEMENTS.map((stmt) => db.prepare(stmt))).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

// ---------------------------------------------------------------------------
// CORS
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
  return new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env),
    },
  });
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function daysBetween(start, end) {
  const toUtc = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(end) - toUtc(start)) / 86400000);
}

function todayIn(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function parseAmount(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).replace(/[,₹\s]/g, ''));
  if (!Number.isFinite(num) || num <= 0) throw new HttpError(400, 'amount must be a positive number');
  if (num > MAX_AMOUNT) throw new HttpError(400, 'amount is too large');
  const paise = Math.round(num * 100);
  if (paise <= 0) throw new HttpError(400, 'amount must be at least 0.01');
  return paise;
}

function parseUser(value, { required }) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `user_name is required (${USERS.join(' or ')})`);
    return null;
  }
  const match = USERS.find((u) => u.toLowerCase() === String(value).trim().toLowerCase());
  if (!match) throw new HttpError(400, `user_name must be ${USERS.join(' or ')}`);
  return match;
}

function parseId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid expense id');
  return id;
}

async function readJson(request) {
  const type = request.headers.get('Content-Type') || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'Content-Type must be application/json');
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw new HttpError(400, 'Request body must be a JSON object');
  }
}

function toApi(row) {
  return {
    id: row.id,
    user_name: row.user_name,
    description: row.description,
    amount: row.amount_paise / 100,
    category: row.category,
    is_auto_categorized: row.is_auto_categorized === 1,
    expense_date: row.expense_date,
    raw_text: row.raw_text,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function listExpenses(request, env, url) {
  const start = url.searchParams.get('start');
  const end = url.searchParams.get('end');
  if (!isValidDate(start) || !isValidDate(end)) {
    throw new HttpError(400, 'start and end query parameters are required as YYYY-MM-DD');
  }
  if (start > end) throw new HttpError(400, 'start must be on or before end');
  if (daysBetween(start, end) > MAX_RANGE_DAYS) {
    throw new HttpError(400, `Date range cannot exceed ${MAX_RANGE_DAYS} days`);
  }

  const { results } = await env.DB.prepare(
    `SELECT id, user_name, description, amount_paise, category, is_auto_categorized,
            expense_date, raw_text, created_at, updated_at
       FROM expenses
      WHERE expense_date BETWEEN ?1 AND ?2
      ORDER BY expense_date DESC, id DESC`,
  )
    .bind(start, end)
    .all();

  const expenses = results.map(toApi);
  const totalPaise = results.reduce((sum, r) => sum + r.amount_paise, 0);
  const byUser = Object.fromEntries(USERS.map((u) => [u, 0]));
  for (const r of results) byUser[r.user_name] = (byUser[r.user_name] || 0) + r.amount_paise;

  return json(request, env, {
    start,
    end,
    count: expenses.length,
    total: totalPaise / 100,
    totals_by_user: Object.fromEntries(Object.entries(byUser).map(([u, p]) => [u, p / 100])),
    expenses,
  });
}

/**
 * Work out the final expense fields from a POST body. Structured fields always win over what
 * the parser extracted from free text, so the UI's manual overrides are respected.
 */
function resolveNewExpense(body, env) {
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
  const parsed = text ? parseExpenseText(text) : null;

  const user = parseUser(body.user_name, { required: true });

  let amountPaise = parseAmount(body.amount);
  if (amountPaise === null && parsed && parsed.amount !== null) amountPaise = parseAmount(parsed.amount);
  if (amountPaise === null) {
    throw new HttpError(422, 'Could not find an amount. Include a number, e.g. "Swiggy dinner 480".');
  }

  let description = typeof body.description === 'string' ? cleanDescription(body.description) : '';
  if (!description && parsed) description = parsed.description;

  let category = null;
  let isAuto = 0;
  if (body.category !== undefined && body.category !== null && body.category !== '') {
    category = normalizeCategory(body.category);
    if (!category) throw new HttpError(400, `category must be one of: ${CATEGORIES.join(', ')}`);
  } else {
    category = categorize(`${description} ${text}`).category;
    isAuto = 1;
  }
  if (!description) description = category === DEFAULT_CATEGORY ? 'Expense' : category;

  let expenseDate;
  if (body.expense_date !== undefined && body.expense_date !== null && body.expense_date !== '') {
    if (!isValidDate(body.expense_date)) throw new HttpError(400, 'expense_date must be YYYY-MM-DD');
    expenseDate = body.expense_date;
  } else {
    // "today" lets the phone supply its own local date; otherwise use the app's time zone.
    const base = isValidDate(body.today) ? body.today : todayIn(env.APP_TIMEZONE);
    expenseDate = addDays(base, parsed ? parsed.date_offset_days : 0);
  }

  return {
    user_name: user,
    description,
    amount_paise: amountPaise,
    category,
    is_auto_categorized: isAuto,
    expense_date: expenseDate,
    raw_text: text || null,
  };
}

async function createExpense(request, env) {
  const body = await readJson(request);
  const e = resolveNewExpense(body, env);
  const row = await env.DB.prepare(
    `INSERT INTO expenses (user_name, description, amount_paise, category, is_auto_categorized, expense_date, raw_text)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     RETURNING id, user_name, description, amount_paise, category, is_auto_categorized,
               expense_date, raw_text, created_at, updated_at`,
  )
    .bind(e.user_name, e.description, e.amount_paise, e.category, e.is_auto_categorized, e.expense_date, e.raw_text)
    .first();
  return json(request, env, { expense: toApi(row) }, 201);
}

async function updateExpense(request, env, id) {
  const body = await readJson(request);
  const sets = [];
  const values = [];

  if (body.category !== undefined) {
    const category = normalizeCategory(body.category);
    if (!category) throw new HttpError(400, `category must be one of: ${CATEGORIES.join(', ')}`);
    sets.push('category = ?');
    values.push(category);
  }
  if (body.amount !== undefined) {
    const paise = parseAmount(body.amount);
    if (paise === null) throw new HttpError(400, 'amount must be a positive number');
    sets.push('amount_paise = ?');
    values.push(paise);
  }
  if (body.description !== undefined) {
    const description = typeof body.description === 'string' ? cleanDescription(body.description) : '';
    if (!description) throw new HttpError(400, 'description cannot be empty');
    sets.push('description = ?');
    values.push(description);
  }
  if (body.expense_date !== undefined) {
    if (!isValidDate(body.expense_date)) throw new HttpError(400, 'expense_date must be YYYY-MM-DD');
    sets.push('expense_date = ?');
    values.push(body.expense_date);
  }
  if (body.user_name !== undefined) {
    sets.push('user_name = ?');
    values.push(parseUser(body.user_name, { required: true }));
  }
  if (sets.length === 0) {
    throw new HttpError(400, 'Nothing to update. Send category, amount, description, expense_date or user_name.');
  }

  // Any human edit means the entry has been reviewed, so it is no longer "auto" categorized.
  sets.push('is_auto_categorized = 0', "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");
  values.push(id);

  const row = await env.DB.prepare(
    `UPDATE expenses SET ${sets.join(', ')} WHERE id = ?
     RETURNING id, user_name, description, amount_paise, category, is_auto_categorized,
               expense_date, raw_text, created_at, updated_at`,
  )
    .bind(...values)
    .first();
  if (!row) throw new HttpError(404, 'Expense not found');
  return json(request, env, { expense: toApi(row) });
}

async function deleteExpense(request, env, id) {
  const row = await env.DB.prepare('DELETE FROM expenses WHERE id = ?1 RETURNING id').bind(id).first();
  if (!row) throw new HttpError(404, 'Expense not found');
  return json(request, env, { deleted: true, id });
}

async function previewParse(request, env) {
  const body = await readJson(request);
  const text = typeof body.text === 'string' ? body.text.slice(0, 500) : '';
  const parsed = parseExpenseText(text);
  const base = isValidDate(body.today) ? body.today : todayIn(env.APP_TIMEZONE);
  return json(request, env, { ...parsed, expense_date: addDays(base, parsed.date_offset_days) });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  if (path === '/api/health' && method === 'GET') {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses').first();
    return json(request, env, { ok: true, expenses: row.n, today: todayIn(env.APP_TIMEZONE) });
  }
  if (path === '/api/categories' && method === 'GET') {
    return json(request, env, { categories: CATEGORIES, users: USERS });
  }
  if (path === '/api/parse' && method === 'POST') return previewParse(request, env);

  if (path === '/api/expenses') {
    if (method === 'GET') return listExpenses(request, env, url);
    if (method === 'POST') return createExpense(request, env);
    throw new HttpError(405, 'Method not allowed');
  }

  const match = path.match(/^\/api\/expenses\/([^/]+)$/);
  if (match) {
    const id = parseId(match[1]);
    if (method === 'PATCH') return updateExpense(request, env, id);
    if (method === 'DELETE') return deleteExpense(request, env, id);
    throw new HttpError(405, 'Method not allowed');
  }

  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    // Only /api/* is routed to the Worker by run_worker_first; anything else is a static asset.
    if (!pathname.startsWith('/api/') && pathname !== '/api' && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    try {
      if (!env.DB) throw new HttpError(500, 'D1 binding "DB" is not configured');
      if (request.method !== 'OPTIONS') await ensureSchema(env.DB);
      return await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) return json(request, env, { error: err.message }, err.status);
      console.error('Unhandled error', err && err.stack ? err.stack : err);
      return json(request, env, { error: 'Internal server error' }, 500);
    }
  },
};
