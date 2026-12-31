// The guest demo must answer like the real API and must have no way to save anything.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { addDays, addMonths, istToday, rangeFor } from '../public/shared/dates.js';
import { createDemo } from '../public/shared/demo.js';
import { AUTH_BINDINGS, claim } from './helpers.js';

let mf;
let cookie;
before(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: 'src/index.js',
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }, { type: 'Text', include: ['**/*.sql'] }],
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    bindings: AUTH_BINDINGS,
  });
  cookie = await claim(mf);
});
after(() => mf.dispose());

test('the demo gives the same answers as the API', async () => {
  const today = istToday();
  const month = today.slice(0, 7);
  const lastMonth = addMonths(`${month}-01`, -1).slice(0, 7);
  const demo = createDemo({ today: istToday, seed: false });
  // Ids differ (the API counts per table) and so do timestamps, so rows are matched by name.
  const ids = { api: {}, demo: {} };
  const clean = (value) => JSON.parse(JSON.stringify(value, (key, v) => {
    if (key === 'id') return 'id';
    if (/^(created|updated|deleted)_at$/.test(key)) return v === null ? null : 'time';
    return v;
  }));
  async function both(method, path, body, name) {
    const fill = (side) => path.replace(/:(\w+)/, (_m, n) => ids[side][n]);
    const res = await mf.dispatchFetch(`http://localhost/api${fill('api')}`, {
      method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    const api = { status: res.status, data: await res.json() };
    const mine = demo.request(fill('demo'), { method, body });
    if (name) {
      const row = (d) => (d.expense || d.income || d.bundle).id;
      ids.api[name] = row(api.data);
      ids.demo[name] = row(mine.data);
    }
    if (api.status >= 400) {
      assert.deepEqual([mine.status, mine.data.code], [api.status, api.data.code], `${method} ${path}`);
    } else {
      assert.deepEqual(clean(mine), clean(api), `${method} ${path}`);
    }
  }
  const chai = randomUUID();
  await both('POST', '/expenses', { client_id: chai, user_name: 'Wife', text: 'yesterday swiggy dinner 480', today }, 'swiggy');
  await both('POST', '/expenses', { client_id: chai, user_name: 'Wife', text: 'yesterday swiggy dinner 480', today });
  await both('POST', '/expenses', { client_id: randomUUID(), user_name: 'Husband', text: 'rent 28000', category: 'Home & Rent', expense_date: `${lastMonth}-01`, today }, 'rent');
  await both('POST', '/expenses', { client_id: randomUUID(), user_name: 'Husband', text: 'uber 230', expense_date: today, today }, 'uber');
  await both('POST', '/expenses', { client_id: randomUUID(), user_name: 'Husband', text: 'dinner', today });
  await both('POST', '/expenses', { client_id: randomUUID(), user_name: 'Husband', text: 'car 250000', today });
  await both('PATCH', '/expenses/:uber', { category: 'Entertainment', expected_version: 1 });
  await both('PATCH', '/expenses/:uber', { amount_paise: 5000, expected_version: 1 });
  await both('PATCH', '/expenses/:uber', { amount_paise: 50_000_000 });
  await both('PATCH', '/expenses/:swiggy', { confirm_category: true, expected_version: 1 });
  await both('PATCH', '/expenses/:swiggy', { description: '  Late   dinner ', user_name: 'Husband', expense_date: today });
  await both('DELETE', '/expenses/:uber');
  await both('DELETE', '/expenses/:uber');
  await both('PATCH', '/expenses/:uber', { category: 'Other' });
  await both('POST', '/expenses/:uber/restore');
  await both('POST', '/incomes', { user_name: 'Wife', kind: 'monthly', amount_paise: 9_000_000, start: lastMonth }, 'salary');
  await both('POST', '/incomes', { user_name: 'Husband', kind: 'one_off', amount_paise: 500_000, start: today, description: 'Bonus' }, 'bonus');
  await both('PATCH', '/incomes/:bonus', { amount_paise: 600_000, expected_version: 1 });
  await both('PATCH', '/incomes/:salary', { amount_paise: 9_500_000, from_month: month, expected_version: 1 });
  await both('GET', '/incomes');
  await both('PUT', '/settings', { savings_goal_paise: 3_000_000 });
  await both('GET', '/settings');
  await both('POST', '/bundles', { client_id: randomUUID(), user_name: 'Wife', text: 'took out 2 bundles yesterday', today }, 'bands');
  await both('PATCH', '/bundles/:bands', { bundles: 1.5, note: 'locker', expected_version: 1 });
  await both('PATCH', '/bundles/:bands', { bundles: 1, expected_version: 1 });
  await both('GET', '/bundles');
  await both('DELETE', '/bundles/:bands');
  await both('GET', '/bundles');
  await both('POST', '/bundles/:bands/restore');
  for (const m of [month, lastMonth]) await both('GET', `/analytics?month=${m}`);
  await both('DELETE', '/incomes/:bonus');
  await both('GET', `/analytics?month=${month}`);
  const now = rangeFor('month', today);
  const then = rangeFor('month', `${lastMonth}-01`);
  await both('GET', `/report?start=${now.start}&end=${now.end}&cmp_start=${then.start}&cmp_end=${then.end}&cmp_cut=${then.start}`);
  await both('GET', `/report?start=${addDays(today, -1)}&end=${today}`);
  await both('GET', `/expenses?start=${then.start}&end=${now.end}`);
});

test('the sample couple fills every screen on any day of the year', () => {
  for (const today of ['2027-01-01', '2027-02-28', '2027-03-31', '2028-02-29']) {
    const demo = createDemo({ today: () => today });
    const day = demo.request(`/report?start=${today}&end=${today}`).data;
    assert.ok(day.expenses.length >= 3, today);
    const analytics = demo.request(`/analytics?month=${today.slice(0, 7)}`).data;
    assert.ok(analytics.incomes.length >= 2);
    assert.equal(demo.request('/bundles').data.bundles.length, 3);
    const range = demo.request(`/expenses?start=${addDays(today, -200)}&end=${today}`).data;
    assert.ok(range.count > 250, `${range.count} rows`);
    assert.ok(range.expenses.every((e) => e.amount_paise > 0 && e.expense_date <= today));
    assert.equal(range.expenses.find((e) => e.id === undefined), undefined);
  }
});

test('two guests share nothing, and replies are copies', () => {
  const today = () => '2027-01-15';
  const [a, b] = [createDemo({ today }), createDemo({ today })];
  const count = (d) => d.request('/expenses?start=2027-01-15&end=2027-01-15').data.count;
  a.request('/expenses', { method: 'POST', body: { user_name: 'Wife', text: 'chai 20' } });
  assert.equal(count(a), count(b) + 1);
  a.request('/bundles').data.bundles[0].note = 'changed outside';
  assert.notEqual(a.request('/bundles').data.bundles[0].note, 'changed outside');
});

test('the demo module has no way to send or store', () => {
  const source = readFileSync('public/shared/demo.js', 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(source, /fetch|XMLHttp|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|document|window|navigator|caches/);
});
