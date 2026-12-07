// Check 4: summarize(), on the fixture it shares with the CSV test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../public/shared/summary.js';
import { rows } from './fixtures.js';

const expected = {
  total_paise: 2627050,
  count: 3,
  auto_count: 2,
  by_user: { Husband: 2500000, Wife: 127050 },
  by_category: {
    'Home & Rent': { total_paise: 2500000, Husband: 2500000, Wife: 0, count: 1 },
    'Dining Out': { total_paise: 2000, Husband: 0, Wife: 2000, count: 1 },
    Groceries: { total_paise: 125050, Husband: 0, Wife: 125050, count: 1 },
  },
  by_day: {
    '2026-12-01': { Husband: 2500000, Wife: 2000, fixed: 2500000 },
    '2026-12-03': { Husband: 0, Wife: 125050, fixed: 0 },
  },
  fixed_paise: 2500000,
};

test('summarize raw rows', () => {
  assert.deepEqual(summarize(rows), expected);
});

test('summarize grouped rows gives the same object', () => {
  const groups = rows.map(({ expense_date, user_name, category, amount_paise }, k) => ({
    expense_date, user_name, category, amount_paise, n: 1, auto_n: [1, 0, 1][k],
  }));
  assert.deepEqual(summarize(groups), expected);
});

test('summarize skips rows after until', () => {
  const s = summarize(rows, { until: '2026-12-01' });
  assert.equal(s.total_paise, 2502000);
  assert.equal(s.count, 2);
  assert.equal(s.auto_count, 1);
});

test('a group counts its n and auto_n', () => {
  const s = summarize([{ expense_date: '2026-12-01', user_name: 'Wife', category: 'Dining Out', amount_paise: 100000, n: 2, auto_n: 1 }]);
  assert.equal(s.count, 2);
  assert.equal(s.auto_count, 1);
});

test('a category outside the nine still gets its own key', () => {
  const s = summarize([{ expense_date: '2026-12-01', user_name: 'Wife', category: 'Snacks', amount_paise: 500, is_auto_categorized: 0 }]);
  assert.equal(s.by_category.Snacks.total_paise, 500);
  assert.equal(s.total_paise, 500);
});
