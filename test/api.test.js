// Runs the real Worker in workerd (via Miniflare) against a local in-memory D1 database.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';

let mf;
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
    bindings: { APP_TIMEZONE: 'Asia/Kolkata', ALLOWED_ORIGINS: 'http://localhost:5173' },
  });
  await mf.ready;
});

after(async () => {
  await mf.dispose();
});

async function call(method, path, body, headers = {}) {
  const res = await mf.dispatchFetch(`${BASE}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

test('health creates the schema on first use', async () => {
  const { status, data } = await call('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.expenses, 0);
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
  const { data } = await call('POST', '/api/expenses', {
    text: 'yesterday uber 220', user_name: 'Husband', today: '2026-11-15',
  });
  assert.equal(data.expense.expense_date, '2026-11-14');
  assert.equal(data.expense.category, 'Transport & Fuel');
});

test('POST validation errors', async () => {
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner', user_name: 'Husband' })).status, 422);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200', user_name: 'Guest' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200', user_name: 'Wife', category: 'Snacks' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { text: 'dinner 200', user_name: 'Wife', expense_date: '2026-02-30' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { amount: -5, user_name: 'Wife' })).status, 400);
  const notJson = await mf.dispatchFetch(`${BASE}/api/expenses`, { method: 'POST', body: 'x' });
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
  assert.equal(data.expense.is_auto_categorized, false);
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
