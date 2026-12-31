// Runs the real Worker in workerd (via Miniflare) against a local in-memory D1 database.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, istToday } from '../public/shared/dates.js';
import { summarize } from '../public/shared/summary.js';
import { AUTH_BINDINGS, claim } from './helpers.js';

let mf;
let cookie;
const BASE = 'http://localhost';

before(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: 'src/index.js',
    modulesRules: [
      { type: 'ESModule', include: ['**/*.js'] },
      { type: 'Text', include: ['**/*.sql'] },
    ],
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: 'http://localhost:5173', ...AUTH_BINDINGS },
  });
  await mf.ready;
  cookie = await claim(mf);
});

after(async () => {
  await mf.dispose();
});

async function call(method, path, body, headers = {}) {
  const res = await mf.dispatchFetch(`${BASE}${path}`, {
    method,
    headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

test('health creates the schema on first use', async () => {
  const { status, data } = await call('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.expenses, undefined, 'health counts nobody\'s entries');
  assert.match(data.today, /^\d{4}-\d{2}-\d{2}$/);
});

test('categories endpoint lists the nine categories', async () => {
  const { data } = await call('GET', '/api/categories');
  assert.deepEqual(data.categories, [
    'Groceries', 'Dining Out', 'Transport & Fuel', 'Bills & Utilities', 'Shopping',
    'Health & Medical', 'Entertainment', 'Home & Rent', 'Other',
  ]);
  assert.deepEqual(data.users, ['Husband', 'Wife']);
});

test('parse preview applies relative dates against the phone date', async () => {
  const { status, data } = await call('POST', '/api/parse', { text: 'yesterday swiggy 300', today: '2026-03-01' });
  assert.equal(status, 200);
  assert.equal(data.amount, 300);
  assert.equal(data.category, 'Dining Out');
  assert.equal(data.expense_date, '2026-02-28');
});

test('POST with raw text parses and auto-categorizes', async () => {
  const { status, data } = await call('POST', '/api/expenses', {
    text: 'Swiggy dinner 480', user_name: 'Husband', expense_date: '2026-12-01',
  });
  assert.equal(status, 201);
  assert.equal(data.expense.amount, 480);
  assert.equal(data.expense.description, 'Swiggy dinner');
  assert.equal(data.expense.category, 'Dining Out');
  assert.equal(data.expense.is_auto_categorized, true);
  assert.equal(data.expense.user_name, 'Husband');
  assert.equal(data.expense.expense_date, '2026-12-01');
  assert.equal(data.expense.raw_text, 'Swiggy dinner 480');
});

test('POST manual overrides win over parsed values', async () => {
  const { status, data } = await call('POST', '/api/expenses', {
    text: 'Paid 1200 for petrol', user_name: 'wife', amount: 1150.5, category: 'shopping', expense_date: '2026-12-02',
  });
  assert.equal(status, 201);
  assert.equal(data.expense.amount, 1150.5);
  assert.equal(data.expense.category, 'Shopping');
  assert.equal(data.expense.is_auto_categorized, false);
  assert.equal(data.expense.user_name, 'Wife');
});

test('POST structured fields without text', async () => {
  const { status, data } = await call('POST', '/api/expenses', {
    description: 'Vegetables', amount: '250', user_name: 'Wife', expense_date: '2026-12-07',
  });
  assert.equal(status, 201);
  assert.equal(data.expense.category, 'Groceries');
  assert.equal(data.expense.is_auto_categorized, true);
});

test('POST without expense_date uses the provided today plus the spoken offset', async () => {
  const today = istToday();
  const { data } = await call('POST', '/api/expenses', {
    text: 'yesterday uber 220', user_name: 'Husband', today,
  });
  assert.equal(data.expense.expense_date, addDays(today, -1));
  assert.equal(data.expense.category, 'Transport & Fuel');
  // Dated near today, which can fall inside the December range below: remove it again.
  assert.equal((await call('DELETE', `/api/expenses/${data.expense.id}`)).status, 200);
});

test('POST validation errors', async () => {
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner', user_name: 'Husband' })).status, 422);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200', user_name: 'Guest' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200', user_name: 'Wife', category: 'Snacks' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200', user_name: 'Wife', expense_date: '2026-02-30' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { amount: -5, user_name: 'Wife' })).status, 400);
  const notJson = await mf.dispatchFetch(`${BASE}/api/expenses`, { method: 'POST', headers: { Cookie: cookie }, body: 'x' });
  assert.equal(notJson.status, 415);
});

test('GET returns the range ordered by expense_date DESC, id DESC with totals', async () => {
  await call('POST', '/api/expenses', { text: 'Blinkit 99', user_name: 'Wife', expense_date: '2026-12-01' });
  const { status, data } = await call('GET', '/api/expenses?start=2026-12-01&end=2026-12-07');
  assert.equal(status, 200);
  const dates = data.expenses.map((e) => e.expense_date);
  assert.deepEqual(dates, ['2026-12-07', '2026-12-02', '2026-12-01', '2026-12-01']);
  const dec1 = data.expenses.filter((e) => e.expense_date === '2026-12-01');
  assert.ok(dec1[0].id > dec1[1].id, 'same-day rows are newest first');
  assert.equal(data.total, 480 + 1150.5 + 250 + 99);
  assert.deepEqual(data.totals_by_user, { Husband: 480, Wife: 1150.5 + 250 + 99 });
  assert.equal(data.count, 4);
});

test('GET validates the range', async () => {
  assert.equal((await call('GET', '/api/expenses')).status, 400);
  assert.equal((await call('GET', '/api/expenses?start=2026-12-07&end=2026-12-01')).status, 400);
  assert.equal((await call('GET', '/api/expenses?start=2020-01-01&end=2026-12-01')).status, 400);
});

test('PATCH category clears the auto flag', async () => {
  const created = await call('POST', '/api/expenses', { text: 'Zomato 350', user_name: 'Husband', expense_date: '2026-12-03' });
  assert.equal(created.data.expense.is_auto_categorized, true);
  const { status, data } = await call('PATCH', `/api/expenses/${created.data.expense.id}`, { category: 'Entertainment' });
  assert.equal(status, 200);
  assert.equal(data.expense.category, 'Entertainment');
  assert.equal(data.expense.is_auto_categorized, false);
  assert.equal(data.expense.amount, 350);
});

test('PATCH amount, description, date and user', async () => {
  const created = await call('POST', '/api/expenses', { text: 'Petrol 1000', user_name: 'Husband', expense_date: '2026-12-03' });
  const id = created.data.expense.id;
  const { status, data } = await call('PATCH', `/api/expenses/${id}`, {
    amount: 1100, description: 'Petrol for the car', expense_date: '2026-12-04', user_name: 'Wife',
  });
  assert.equal(status, 200);
  assert.equal(data.expense.amount, 1100);
  assert.equal(data.expense.description, 'Petrol for the car');
  assert.equal(data.expense.expense_date, '2026-12-04');
  assert.equal(data.expense.user_name, 'Wife');
  assert.equal(data.expense.is_auto_categorized, true);
  assert.equal(data.expense.category, 'Transport & Fuel');
});

test('PATCH errors', async () => {
  assert.equal((await call('PATCH', '/api/expenses/999999', { category: 'Other' })).status, 404);
  assert.equal((await call('PATCH', '/api/expenses/abc', { category: 'Other' })).status, 400);
  const created = await call('POST', '/api/expenses', { text: 'Tea 20', user_name: 'Wife', expense_date: '2026-12-05' });
  const id = created.data.expense.id;
  assert.equal((await call('PATCH', `/api/expenses/${id}`, {})).status, 400);
  assert.equal((await call('PATCH', `/api/expenses/${id}`, { category: 'Nope' })).status, 400);
  assert.equal((await call('PATCH', `/api/expenses/${id}`, { amount: 0 })).status, 400);
  assert.equal((await call('PATCH', `/api/expenses/${id}`, { description: '   ' })).status, 400);
});

test('DELETE removes the row and 404s afterwards', async () => {
  const created = await call('POST', '/api/expenses', { text: 'Movie 500', user_name: 'Wife', expense_date: '2026-12-06' });
  const id = created.data.expense.id;
  const del = await call('DELETE', `/api/expenses/${id}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.data, { deleted: true, id });
  assert.equal((await call('DELETE', `/api/expenses/${id}`)).status, 404);
  const list = await call('GET', '/api/expenses?start=2026-12-06&end=2026-12-06');
  assert.equal(list.data.expenses.some((e) => e.id === id), false);
});

test('CORS preflight and headers for allowed origins only', async () => {
  const pre = await mf.dispatchFetch(`${BASE}/api/expenses`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'PATCH' },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /PATCH/);

  const other = await mf.dispatchFetch(`${BASE}/api/categories`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
});

test('unknown routes and methods', async () => {
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('PUT', '/api/expenses')).status, 405);
  assert.equal((await call('GET', '/api/expenses/1')).status, 405);
});

// ---------------------------------------------------------------------------
// Check 5: payload contract. New rows use January and February 2026, so the December totals
// above do not move. Rows dated near today are deleted again before the test ends.
// ---------------------------------------------------------------------------

const BASE_CREATE = { user_name: 'Wife', expense_date: '2026-01-10' };
const create = (body) => call('POST', '/api/expenses', { ...BASE_CREATE, ...body });

async function expectError(promise, status, code, field) {
  const res = await promise;
  assert.equal(res.status, status, `status for ${code}: ${JSON.stringify(res.data)}`);
  assert.equal(res.data.code, code);
  assert.equal(typeof res.data.error, 'string');
  if (field !== undefined) assert.equal(res.data.field, field);
  return res;
}

async function rawPost(body, contentType = 'application/json') {
  const res = await mf.dispatchFetch(`${BASE}/api/expenses`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': contentType },
    body,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

test('POST with a client_id is idempotent and the first write wins', async () => {
  const id = 'A1B2C3D4-0000-4000-8000-00000000ABCD';
  const first = await create({ client_id: id, text: 'chai 20' });
  assert.equal(first.status, 201);
  assert.equal(first.data.duplicate, false);
  assert.equal(first.data.expense.client_id, id.toLowerCase());
  assert.equal(first.data.expense.version, 1);
  assert.equal(first.data.expense.amount_paise, 2000);
  assert.equal(first.data.expense.amount, 20);
  assert.equal(first.data.expense.deleted_at, null);

  const again = await create({ client_id: id.toLowerCase(), text: 'coffee 999' });
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.expense.id, first.data.expense.id);
  assert.equal(again.data.expense.amount_paise, 2000);

  const day = await call('GET', '/api/expenses?start=2026-01-10&end=2026-01-10');
  assert.equal(day.data.expenses.filter((e) => e.client_id === id.toLowerCase()).length, 1);
});

test('POST rejects a malformed client_id', async () => {
  await expectError(create({ client_id: 'abc', text: 'chai 20' }), 400, 'invalid_client_id', 'client_id');
  await expectError(create({ client_id: 42, text: 'chai 20' }), 400, 'invalid_client_id', 'client_id');
});

test('POST rejects amounts of the wrong shape without coercing them', async () => {
  for (const amount of ['0x10', [5], '1e3', 10.005, true, '12.345', '0', -5, 0]) {
    await expectError(create({ amount, description: 'x' }), 400, 'invalid_amount', 'amount_paise');
  }
  for (const amountPaise of [12.5, 0, -5, '100', [100]]) {
    await expectError(create({ amount_paise: amountPaise, description: 'x' }), 400, 'invalid_amount', 'amount_paise');
  }
});

test('POST accepts the legacy amount string and prefers amount_paise', async () => {
  const legacy = await create({ amount: '₹1,250.50', description: 'Groceries' });
  assert.equal(legacy.status, 201);
  assert.equal(legacy.data.expense.amount_paise, 125050);
  const both = await create({ amount_paise: 4800, amount: 'junk', description: 'Tea' });
  assert.equal(both.status, 201);
  assert.equal(both.data.expense.amount_paise, 4800);
});

test('POST size rules: confirmation above ₹1,00,000 and a ₹1 crore ceiling', async () => {
  const big = await expectError(create({ amount_paise: 458912300, description: 'Car' }), 422, 'amount_needs_confirmation', 'amount_paise');
  assert.equal(big.data.amount_paise, 458912300);
  const order = await expectError(create({ text: 'Order 4589123' }), 422, 'amount_needs_confirmation', 'amount_paise');
  assert.equal(order.data.amount_paise, 458912300);
  assert.equal((await create({ amount_paise: 458912300, description: 'Car', confirm_large: true })).status, 201);
  assert.equal((await create({ amount_paise: 10000000, description: 'TV' })).status, 201);
  await expectError(create({ amount_paise: 1000000001, description: 'x', confirm_large: true }), 400, 'amount_too_large', 'amount_paise');
  assert.equal((await create({ amount_paise: 1000000000, description: 'House', confirm_large: true })).status, 201);
});

test('POST amount from text, and a missing amount', async () => {
  await expectError(create({ text: 'Swiggy dinner' }), 422, 'amount_missing', 'amount_paise');
  const order = await create({ text: 'Order 4589123 swiggy 250' });
  assert.equal(order.status, 201);
  assert.equal(order.data.expense.amount_paise, 25000);
});

test('POST validates user, date, text, description and category', async () => {
  await expectError(create({ user_name: ['Wife'], text: 'chai 20' }), 400, 'invalid_user', 'user_name');
  await expectError(create({ user_name: 'Guest', text: 'chai 20' }), 400, 'invalid_user', 'user_name');
  await expectError(call('POST', '/api/expenses', { text: 'chai 20', expense_date: '2026-01-10' }), 400, 'invalid_user', 'user_name');
  for (const date of ['9999-12-31', '2026-02-30', '2019-12-31', '10/01/2026', 20260110, addDays(istToday(), 2)]) {
    await expectError(create({ text: 'chai 20', expense_date: date }), 400, 'invalid_date', 'expense_date');
  }
  const tomorrow = await create({ text: 'chai 20', expense_date: addDays(istToday(), 1) });
  assert.equal(tomorrow.status, 201);
  await expectError(create({ text: 42 }), 400, 'invalid_text', 'text');
  await expectError(create({ text: 'chai 20', description: ['x'] }), 400, 'invalid_description', 'description');
  await expectError(create({ text: 'chai 20', category: 'Snacks' }), 400, 'invalid_category', 'category');

  const stale = await call('POST', '/api/expenses', { text: 'chai 20', user_name: 'Wife', today: '1999-01-01' });
  assert.equal(stale.status, 201);
  assert.equal(stale.data.expense.expense_date, istToday());
  const nonsense = await call('POST', '/api/expenses', { text: 'yesterday chai 20', user_name: 'Wife', today: 'nonsense' });
  assert.equal(nonsense.status, 201);
  assert.equal(nonsense.data.expense.expense_date, addDays(istToday(), -1));

  // These three are dated around today: remove them so no other test counts them.
  for (const res of [tomorrow, stale, nonsense]) {
    assert.equal((await call('DELETE', `/api/expenses/${res.data.expense.id}`)).status, 200);
  }
});

test('POST stores an explicit description as typed, tidied only', async () => {
  const res = await create({ amount_paise: 50000, description: '  Paid   the maid ' });
  assert.equal(res.status, 201);
  assert.equal(res.data.expense.description, 'Paid the maid');
  assert.equal(res.data.expense.raw_text, null);
});

test('POST body limits and JSON shape', async () => {
  const base = { ...BASE_CREATE, amount_paise: 100, text: '' };
  const pad = 8192 - JSON.stringify(base).length;
  const exact = JSON.stringify({ ...base, text: 'a'.repeat(pad) });
  assert.equal(Buffer.byteLength(exact), 8192);
  const ok = await rawPost(exact);
  assert.equal(ok.status, 201);
  assert.equal(ok.data.expense.raw_text.length, 500);

  const over = JSON.stringify({ ...base, text: 'a'.repeat(pad + 1) });
  assert.equal(Buffer.byteLength(over), 8193);
  await expectError(rawPost(over), 413, 'body_too_large');

  const rupees = '₹'.repeat(2731);
  const wide = JSON.stringify({ ...BASE_CREATE, text: rupees });
  assert.ok(wide.length < 8192 && Buffer.byteLength(wide) > 8192);
  await expectError(rawPost(wide), 413, 'body_too_large');

  await expectError(rawPost(JSON.stringify(base), 'text/plain'), 415, 'unsupported_media_type');
  for (const body of ['{"user_name":', '[1,2]', 'null']) {
    await expectError(rawPost(body), 400, 'invalid_json');
  }
});

test('PATCH versions, keeps ✨ unless the category is set or confirmed, and reports conflicts', async () => {
  const created = await create({ text: 'Zomato 350', expense_date: '2026-01-20' });
  assert.equal(created.status, 201);
  assert.equal(created.data.expense.is_auto_categorized, true);
  assert.equal(created.data.expense.version, 1);
  const path = `/api/expenses/${created.data.expense.id}`;

  const amount = await call('PATCH', path, { amount_paise: 36000, expected_version: 1 });
  assert.equal(amount.status, 200);
  assert.equal(amount.data.expense.is_auto_categorized, true);
  assert.equal(amount.data.expense.version, 2);

  const conflict = await expectError(call('PATCH', path, { amount_paise: 99900, expected_version: 1 }), 409, 'version_conflict');
  assert.equal(conflict.data.expense.version, 2);
  assert.equal(conflict.data.expense.amount_paise, 36000);

  const confirmed = await call('PATCH', path, { confirm_category: true, expected_version: 2 });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.expense.is_auto_categorized, false);
  assert.equal(confirmed.data.expense.category, 'Dining Out');
  assert.equal(confirmed.data.expense.version, 3);

  const described = await call('PATCH', path, { description: 'Paid the maid' });
  assert.equal(described.status, 200);
  assert.equal(described.data.expense.description, 'Paid the maid');
  assert.equal(described.data.expense.version, 4);

  for (const body of [{}, { expected_version: 4 }, { confirm_category: 'yes' }]) {
    await expectError(call('PATCH', path, body), 400, 'nothing_to_update');
  }
  await expectError(call('PATCH', path, { category: 'Other', expected_version: '4' }), 400, 'invalid_version', 'expected_version');
  await expectError(call('PATCH', path, { amount_paise: 20000000 }), 422, 'amount_needs_confirmation', 'amount_paise');
  await expectError(call('PATCH', path, { expense_date: '9999-12-31' }), 400, 'invalid_date', 'expense_date');
  await expectError(call('PATCH', path, { description: null }), 400, 'invalid_description', 'description');
  await expectError(call('PATCH', '/api/expenses/0', { category: 'Other' }), 400, 'invalid_id');
  await expectError(call('PATCH', '/api/expenses/1.5', { category: 'Other' }), 400, 'invalid_id');

  const second = await create({ text: 'Swiggy 220', expense_date: '2026-01-20' });
  assert.equal(second.data.expense.is_auto_categorized, true);
  const recat = await call('PATCH', `/api/expenses/${second.data.expense.id}`, { category: 'entertainment', expected_version: 1 });
  assert.equal(recat.status, 200);
  assert.equal(recat.data.expense.category, 'Entertainment');
  assert.equal(recat.data.expense.is_auto_categorized, false);
});

test('DELETE is soft and restore brings the row back', async () => {
  const created = await create({ text: 'Movie 500', expense_date: '2026-01-25' });
  const { id } = created.data.expense;
  const del = await call('DELETE', `/api/expenses/${id}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.data, { deleted: true, id });
  const day = await call('GET', '/api/expenses?start=2026-01-25&end=2026-01-25');
  assert.equal(day.data.expenses.some((e) => e.id === id), false);

  await expectError(call('DELETE', `/api/expenses/${id}`), 404, 'not_found');
  await expectError(call('PATCH', `/api/expenses/${id}`, { category: 'Other' }), 404, 'not_found');

  const restored = await call('POST', `/api/expenses/${id}/restore`);
  assert.equal(restored.status, 200);
  assert.equal(restored.data.expense.deleted_at, null);
  assert.equal(restored.data.expense.version, 3);
  const again = await call('POST', `/api/expenses/${id}/restore`);
  assert.equal(again.status, 200);
  assert.equal(again.data.expense.version, 3);

  await expectError(call('POST', '/api/expenses/999999/restore'), 404, 'not_found');
  await expectError(call('GET', `/api/expenses/${id}/restore`), 405, 'method_not_allowed');

  const health = await call('GET', '/api/health');
  assert.equal(health.data.schema_version, 6);
});

test('GET /api/report returns the period, its totals and the period before', async () => {
  const seed = [
    { user_name: 'Husband', description: 'Rent', amount_paise: 2500000, category: 'Home & Rent', expense_date: '2026-02-01' },
    { user_name: 'Wife', description: 'Chai', amount_paise: 2000, category: 'Dining Out', expense_date: '2026-02-01' },
    { user_name: 'Wife', description: 'Zepto', amount_paise: 125050, category: 'Groceries', expense_date: '2026-02-03' },
    { user_name: 'Husband', description: 'Swiggy', amount_paise: 48000, category: 'Dining Out', expense_date: '2026-01-03' },
    { user_name: 'Wife', description: 'Wifi', amount_paise: 99900, category: 'Bills & Utilities', expense_date: '2026-01-20' },
  ];
  for (const body of seed) assert.equal((await call('POST', '/api/expenses', body)).status, 201);
  const gone = await call('POST', '/api/expenses', { user_name: 'Wife', description: 'Gone', amount_paise: 77700, expense_date: '2026-02-02' });
  assert.equal((await call('DELETE', `/api/expenses/${gone.data.expense.id}`)).status, 200);

  const full = await call('GET', '/api/report?start=2026-02-01&end=2026-02-28&cmp_start=2026-01-01&cmp_end=2026-01-31&cmp_cut=2026-01-07');
  assert.equal(full.status, 200);
  assert.equal(full.data.expenses.length, 3);
  assert.deepEqual(full.data.summary, summarize(full.data.expenses));
  assert.equal(full.data.summary.total_paise, 2627050);
  assert.equal(full.data.summary.fixed_paise, 2500000);
  assert.equal(full.data.previous.to_date.end, '2026-01-07');
  assert.equal(full.data.previous.to_date.summary.total_paise, 48000);
  const january = await call('GET', '/api/expenses?start=2026-01-01&end=2026-01-31');
  assert.deepEqual(full.data.previous.summary, summarize(january.data.expenses));
  assert.deepEqual(full.data.previous.range, { start: '2026-01-01', end: '2026-01-31' });

  const noCut = await call('GET', '/api/report?start=2026-02-01&end=2026-02-28&cmp_start=2026-01-01&cmp_end=2026-01-31');
  assert.equal(noCut.data.previous.to_date, null);
  const alone = await call('GET', '/api/report?start=2026-02-01&end=2026-02-28');
  assert.equal(alone.data.previous, null);
  assert.match(alone.data.today, /^\d{4}-\d{2}-\d{2}$/);

  const bad = [
    'start=2026-02-01&end=2026-02-28&cmp_start=2026-01-01&cmp_end=2026-02-01',
    'start=2026-02-01&end=2026-02-28&cmp_start=2026-01-01',
    'start=2026-02-01&end=2026-02-28&cmp_cut=2026-01-07',
    'start=2026-02-01&end=2026-02-28&cmp_start=2026-01-01&cmp_end=2026-01-31&cmp_cut=2026-02-01',
    'start=2026-02-28&end=2026-02-01',
    'start=2026-02-30&end=2026-02-28',
    'start=2024-01-01&end=2026-02-28',
    'end=2026-02-28',
  ];
  for (const query of bad) await expectError(call('GET', `/api/report?${query}`), 400, 'invalid_range');
});

test('migrations upgrade a database from before this release, once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbw-d1-'));
  const options = {
    modules: true,
    scriptPath: 'src/index.js',
    modulesRules: [
      { type: 'ESModule', include: ['**/*.js'] },
      { type: 'Text', include: ['**/*.sql'] },
    ],
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    d1Persist: dir,
    bindings: AUTH_BINDINGS,
  };
  const statements = readFileSync('schema.sql', 'utf8')
    .split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
    .split(';').map((s) => s.trim()).filter(Boolean);
  const health = async (m) => {
    const res = await m.dispatchFetch(`${BASE}/api/health`);
    return res.json();
  };
  try {
    const first = new Miniflare(options);
    const db = await first.getD1Database('DB');
    for (const stmt of statements) await db.prepare(stmt).run();
    await db.prepare(`INSERT INTO expenses (user_name, description, amount_paise, category, expense_date)
                      VALUES ('Wife', 'Old row', 12000, 'Other', '2027-01-02')`).run();
    const h1 = await health(first);
    assert.equal(h1.schema_version, 6);
    const versions = await db.prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version').all();
    assert.deepEqual(versions.results.map((r) => r.version), [1, 2, 3, 4, 5, 6]);
    const old = await db.prepare('SELECT version, client_id, deleted_at FROM expenses').first();
    assert.deepEqual(old, { version: 1, client_id: null, deleted_at: null });
    await first.dispose();

    const second = new Miniflare(options);
    const h2 = await health(second);
    assert.equal(h2.schema_version, 6);
    const db2 = await second.getD1Database('DB');
    const after = await db2.prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version').all();
    assert.deepEqual(after.results, versions.results);
    await second.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the fresh start hides every entry dated before 1 January 2027, once, and can be undone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbw-d1-'));
  const options = {
    modules: true,
    scriptPath: 'src/index.js',
    modulesRules: [
      { type: 'ESModule', include: ['**/*.js'] },
      { type: 'Text', include: ['**/*.sql'] },
    ],
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    d1Persist: dir,
    bindings: AUTH_BINDINGS,
  };
  const sql = (file) => readFileSync(file, 'utf8')
    .split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
    .split(';').map((s) => s.trim()).filter(Boolean);
  const STAMP = '2026-12-31T18:30:00.000Z';
  const clientId = '0b7a1f52-3c4d-4e5f-8a6b-7c8d9e0f1a2b';
  const TABLES = ['expenses', 'incomes', 'cash_bundles'];
  try {
    // A database exactly as version 4 leaves it, with entries on both sides of the cutoff.
    const first = new Miniflare(options);
    const db = await first.getD1Database('DB');
    const setup = [
      ...['schema.sql', 'migrations/0002_sync_fields.sql', 'migrations/0003_income.sql', 'migrations/0004_cash_bundles.sql'].flatMap(sql),
      'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT)',
      'INSERT INTO schema_migrations (version) VALUES (1), (2), (3), (4)',
      `INSERT INTO expenses (client_id, user_name, description, amount_paise, expense_date, deleted_at) VALUES
        ('${clientId}', 'Wife', 'Old', 100, '2026-12-31', NULL),
        (NULL, 'Wife', 'Binned by hand', 100, '2026-12-30', '2026-12-30T10:00:00.000Z'),
        (NULL, 'Husband', 'New year chai', 100, '2027-01-01', NULL)`,
      `INSERT INTO incomes (user_name, description, amount_paise, kind, start_date) VALUES
        ('Wife', 'Salary', 100, 'monthly', '2026-08-01'), ('Husband', 'Bonus', 100, 'one_off', '2026-12-31')`,
      `INSERT INTO cash_bundles (user_name, amount_paise, withdrawn_on) VALUES ('Wife', 5000000, '2026-12-31')`,
      `INSERT INTO settings (key, value) VALUES ('savings_goal_paise', '500')`,
    ];
    for (const stmt of setup) await db.prepare(stmt).run();
    const owner = await claim(first);
    const get = async (path, init = {}) => (await first.dispatchFetch(`${BASE}${path}`, { ...init, headers: { ...init.headers, Cookie: owner } })).json();
    const list = () => get('/api/expenses?start=2026-01-01&end=2027-01-31');

    assert.equal((await get('/api/health')).schema_version, 6);
    assert.deepEqual((await list()).expenses.map((e) => e.description), ['New year chai']);
    assert.deepEqual((await get('/api/incomes')).incomes, []);
    assert.deepEqual((await get('/api/bundles')).bundles, []);
    assert.equal((await get('/api/settings')).savings_goal_paise, 500);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM expenses').first()).n, 3);

    // A phone retrying an entry the server already had does not bring it back.
    const retry = await get('/api/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, user_name: 'Wife', amount_paise: 100, description: 'Old', expense_date: '2026-12-31' }),
    });
    assert.equal(retry.duplicate, true);
    assert.equal((await list()).count, 1);

    // The undo written in the migration brings back what it hid, and only that.
    for (const t of TABLES) {
      await db.prepare(`UPDATE ${t} SET deleted_at = NULL, version = version + 1 WHERE deleted_at = '${STAMP}'`).run();
    }
    await first.dispose();
    const second = new Miniflare(options);
    const again = async (path) => (await second.dispatchFetch(`${BASE}${path}`, { headers: { Cookie: owner } })).json();
    assert.deepEqual((await again('/api/expenses?start=2026-01-01&end=2027-01-31')).expenses.map((e) => e.description), ['New year chai', 'Old']);
    assert.equal((await again('/api/incomes')).incomes.length, 2);
    assert.equal((await again('/api/bundles')).bundles.length, 1);
    await second.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('income entries: monthly and one-off, validation, edits from a month, stop and delete', async () => {
  const salary = await call('POST', '/api/incomes', { user_name: 'Husband', kind: 'monthly', amount_paise: 6_000_000, start: '2026-01' });
  assert.equal(salary.status, 201);
  assert.deepEqual(
    { kind: salary.data.income.kind, start: salary.data.income.start_date, end: salary.data.income.end_date, description: salary.data.income.description },
    { kind: 'monthly', start: '2026-01-01', end: null, description: 'Salary' },
  );
  const clientId = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
  const bonus = await call('POST', '/api/incomes', { client_id: clientId, user_name: 'wife', kind: 'one_off', amount_paise: 1_000_000, start: '2026-03-05', description: '  Diwali   bonus ' });
  assert.equal(bonus.status, 201);
  assert.equal(bonus.data.income.user_name, 'Wife');
  assert.equal(bonus.data.income.description, 'Diwali bonus');
  const again = await call('POST', '/api/incomes', { client_id: clientId, user_name: 'Wife', kind: 'one_off', amount_paise: 5, start: '2026-03-06' });
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.income.id, bonus.data.income.id);

  await expectError(call('POST', '/api/incomes', { user_name: 'Husband', kind: 'weekly', amount_paise: 100, start: '2026-01' }), 400, 'invalid_kind');
  await expectError(call('POST', '/api/incomes', { user_name: 'Husband', kind: 'monthly', amount_paise: '100', start: '2026-01' }), 400, 'invalid_amount');
  await expectError(call('POST', '/api/incomes', { user_name: 'Husband', kind: 'monthly', amount_paise: 100, start: '2026-1' }), 400, 'invalid_month');
  await expectError(call('POST', '/api/incomes', { user_name: 'Husband', kind: 'monthly', amount_paise: 100, start: '2099-01' }), 400, 'invalid_month');
  await expectError(call('POST', '/api/incomes', { user_name: 'Husband', kind: 'one_off', amount_paise: 100, start: '2099-01-01' }), 400, 'invalid_date');
  await expectError(call('POST', '/api/incomes', { user_name: 'Someone', kind: 'one_off', amount_paise: 100, start: '2026-01-01' }), 400, 'invalid_user');

  // A raise from June keeps January to May at the old amount.
  const raise = await call('PATCH', `/api/incomes/${salary.data.income.id}`, { amount_paise: 7_000_000, from_month: '2026-06', expected_version: 1 });
  assert.equal(raise.status, 200);
  assert.deepEqual([raise.data.previous.start_date, raise.data.previous.end_date, raise.data.previous.amount_paise], ['2026-01-01', '2026-05-01', 6_000_000]);
  assert.deepEqual([raise.data.income.start_date, raise.data.income.end_date, raise.data.income.amount_paise], ['2026-06-01', null, 7_000_000]);
  await expectError(call('PATCH', `/api/incomes/${salary.data.income.id}`, { amount_paise: 1, expected_version: 1 }), 409, 'version_conflict');

  const newer = raise.data.income.id;
  await expectError(call('PATCH', `/api/incomes/${newer}`, { end_month: '2026-02' }), 400, 'invalid_end');
  const stopped = await call('PATCH', `/api/incomes/${newer}`, { end_month: '2026-09' });
  assert.equal(stopped.data.income.end_date, '2026-09-01');
  const resumed = await call('PATCH', `/api/incomes/${newer}`, { end_month: null });
  assert.equal(resumed.data.income.end_date, null);
  await expectError(call('PATCH', `/api/incomes/${bonus.data.income.id}`, { end_month: '2026-09' }), 400, 'invalid_end');
  await expectError(call('PATCH', `/api/incomes/${bonus.data.income.id}`, {}), 400, 'nothing_to_update');

  const list = await call('GET', '/api/incomes');
  assert.equal(list.data.incomes.length, 3);
  const del = await call('DELETE', `/api/incomes/${bonus.data.income.id}`);
  assert.equal(del.status, 200);
  await expectError(call('DELETE', `/api/incomes/${bonus.data.income.id}`), 404, 'not_found');
  assert.equal((await call('GET', '/api/incomes')).data.incomes.length, 2);
  await expectError(call('PUT', '/api/incomes'), 405, 'method_not_allowed');
});

test('savings goal setting and the analytics report', async () => {
  assert.deepEqual((await call('GET', '/api/settings')).data, { savings_goal_paise: null });
  assert.deepEqual((await call('PUT', '/api/settings', { savings_goal_paise: 2_000_000 })).data, { savings_goal_paise: 2_000_000 });
  assert.deepEqual((await call('GET', '/api/settings')).data, { savings_goal_paise: 2_000_000 });
  await expectError(call('PUT', '/api/settings', { savings_goal_paise: -5 }), 400, 'invalid_amount');
  await expectError(call('PUT', '/api/settings', {}), 400, 'nothing_to_update');

  await call('POST', '/api/expenses', { user_name: 'Wife', text: 'Zepto groceries 1500', expense_date: '2026-05-10' });
  await call('POST', '/api/expenses', { user_name: 'Husband', amount_paise: 2_500_000, description: 'Rent', category: 'Home & Rent', expense_date: '2026-05-01' });
  const { status, data } = await call('GET', '/api/analytics?month=2026-05');
  assert.equal(status, 200);
  assert.equal(data.month, '2026-05-01');
  assert.equal(data.status, 'past');
  assert.equal(data.income.total_paise, 6_000_000);
  assert.ok(data.spend.total_paise >= 2_650_000);
  assert.equal(data.saved_paise, data.income.total_paise - data.spend.total_paise);
  assert.equal(data.goal.paise, 2_000_000);
  assert.equal(data.history.length, 6);
  assert.equal(data.history[5].month, '2026-05-01');
  assert.deepEqual(data.incomes.map((i) => [i.kind, i.start_date, i.end_date]), [['monthly', '2026-01-01', '2026-05-01']]);
  assert.equal(data.top[0].description, 'Rent');
  assert.ok(data.insights.length >= 1);
  assert.deepEqual((await call('PUT', '/api/settings', { savings_goal_paise: null })).data, { savings_goal_paise: null });

  const current = await call('GET', '/api/analytics');
  assert.equal(current.status, 200);
  assert.equal(current.data.status, 'current');
  await expectError(call('GET', '/api/analytics?month=2099-01'), 400, 'invalid_month');
  await expectError(call('GET', '/api/analytics?month=May'), 400, 'invalid_month');
  await expectError(call('POST', '/api/analytics'), 405, 'method_not_allowed');
});

test('cash bundles: create from a note, list, edit, delete and undo', async () => {
  const today = istToday();
  const yesterday = addDays(today, -1);
  const clientId = '7a1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4c';
  const created = await call('POST', '/api/bundles', { client_id: clientId, user_name: 'husband', text: 'took out 2 bundles yesterday from locker', today });
  assert.equal(created.status, 201);
  const b = created.data.bundle;
  assert.deepEqual(
    [b.user_name, b.amount_paise, b.bundles, b.withdrawn_on, b.note, b.raw_text],
    ['Husband', 10_000_000, 2, yesterday, 'Locker', 'took out 2 bundles yesterday from locker'],
  );
  const again = await call('POST', '/api/bundles', { client_id: clientId, user_name: 'Husband', text: '9 bundles', today });
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.bundle.id, b.id);

  const lakh = await call('POST', '/api/bundles', { user_name: 'Wife', text: 'one lakh fifty thousand', today });
  assert.equal(lakh.data.bundle.bundles, 3);
  const explicit = await call('POST', '/api/bundles', { user_name: 'Wife', bundles: 1, withdrawn_on: '2026-01-15', note: 'Gold' });
  assert.deepEqual([explicit.data.bundle.amount_paise, explicit.data.bundle.withdrawn_on, explicit.data.bundle.note], [5_000_000, '2026-01-15', 'Gold']);

  await expectError(call('POST', '/api/bundles', { user_name: 'Wife', text: 'from the locker' }), 400, 'bundle_amount_missing');
  await expectError(call('POST', '/api/bundles', { user_name: 'Wife', bundles: 1, withdrawn_on: addDays(today, 1) }), 400, 'invalid_date');
  await expectError(call('POST', '/api/bundles', { user_name: 'Wife', bundles: '2' }), 400, 'invalid_bundles');
  await expectError(call('POST', '/api/bundles', { user_name: 'Wife', bundles: 5000 }), 400, 'amount_too_large');
  await expectError(call('POST', '/api/bundles', { user_name: 'Nobody', bundles: 1 }), 400, 'invalid_user');
  await expectError(call('POST', '/api/bundles', { user_name: 'Wife', bundles: 1, note: 5 }), 400, 'invalid_note');

  // Bundles never show up among expenses.
  const report = await call('GET', `/api/expenses?start=${yesterday}&end=${today}`);
  assert.equal(report.data.expenses.some((e) => /bundle|lakh/i.test(e.raw_text || '')), false);

  const list = await call('GET', '/api/bundles');
  assert.equal(list.status, 200);
  assert.equal(list.data.bundles.length, 3);
  assert.equal(list.data.bundles[list.data.bundles.length - 1].withdrawn_on, '2026-01-15');

  const edited = await call('PATCH', `/api/bundles/${b.id}`, { bundles: 2.5, note: ' Diwali ', user_name: 'Wife', expected_version: 1 });
  assert.equal(edited.status, 200);
  assert.deepEqual([edited.data.bundle.amount_paise, edited.data.bundle.note, edited.data.bundle.user_name, edited.data.bundle.version], [12_500_000, 'Diwali', 'Wife', 2]);
  const stale = await expectError(call('PATCH', `/api/bundles/${b.id}`, { bundles: 1, expected_version: 1 }), 409, 'version_conflict');
  assert.equal(stale.data.bundle.version, 2);
  await expectError(call('PATCH', `/api/bundles/${b.id}`, {}), 400, 'nothing_to_update');
  await expectError(call('PATCH', `/api/bundles/${b.id}`, { withdrawn_on: addDays(today, 1) }), 400, 'invalid_date');
  const moved = await call('PATCH', `/api/bundles/${b.id}`, { amount_paise: 15_000_000, withdrawn_on: '2026-02-01' });
  assert.deepEqual([moved.data.bundle.bundles, moved.data.bundle.withdrawn_on], [3, '2026-02-01']);

  assert.equal((await call('DELETE', `/api/bundles/${b.id}`)).status, 200);
  await expectError(call('DELETE', `/api/bundles/${b.id}`), 404, 'not_found');
  await expectError(call('PATCH', `/api/bundles/${b.id}`, { bundles: 1 }), 404, 'not_found');
  assert.equal((await call('GET', '/api/bundles')).data.bundles.length, 2);
  const restored = await call('POST', `/api/bundles/${b.id}/restore`);
  assert.equal(restored.status, 200);
  assert.equal(restored.data.bundle.id, b.id);
  assert.equal((await call('GET', '/api/bundles')).data.bundles.length, 3);
  await expectError(call('POST', '/api/bundles/99999/restore'), 404, 'not_found');
  await expectError(call('PUT', '/api/bundles'), 405, 'method_not_allowed');
  await expectError(call('GET', '/api/bundles/1/restore'), 405, 'method_not_allowed');
});
