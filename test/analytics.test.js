import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANALYTICS, analyze, incomeCounts, incomeForMonth, monthsBack, toMonth } from '../public/shared/analytics.js';
import { addDays, diffDays } from '../public/shared/dates.js';

// Three steady months (Dec to Feb: rent ₹25,000 on the 1st, groceries ₹300 every day), then March
// to the 10th with groceries at ₹450 a day.
function rows() {
  const out = [];
  const month = (start, days, groceries) => {
    out.push({ expense_date: start, user_name: 'Husband', category: 'Home & Rent', amount_paise: 2_500_000, n: 1 });
    for (let i = 0; i < days; i += 1) {
      out.push({ expense_date: addDays(start, i), user_name: 'Wife', category: 'Groceries', amount_paise: groceries, n: 1 });
    }
  };
  month('2025-12-01', 31, 30_000);
  month('2026-01-01', 31, 30_000);
  month('2026-02-01', 28, 30_000);
  month('2026-03-01', 10, 45_000);
  return out;
}

const INCOMES = [
  { id: 1, user_name: 'Husband', description: 'Salary', amount_paise: 6_000_000, kind: 'monthly', start_date: '2025-12-01', end_date: null },
  { id: 2, user_name: 'Wife', description: 'Salary', amount_paise: 4_000_000, kind: 'monthly', start_date: '2026-01-01', end_date: null },
  { id: 3, user_name: 'Wife', description: 'Bonus', amount_paise: 1_000_000, kind: 'one_off', start_date: '2026-03-05', end_date: null },
];
const TOP = [{ description: 'Rent', amount_paise: 2_500_000, expense_date: '2026-03-01', category: 'Home & Rent', user_name: 'Husband' }];

test('months and income entries', () => {
  assert.equal(toMonth('2026-03'), '2026-03-01');
  assert.equal(toMonth('2026-03-17'), '2026-03-01');
  assert.deepEqual(monthsBack('2026-02-01', 3), ['2025-12-01', '2026-01-01', '2026-02-01']);
  const salary = { kind: 'monthly', start_date: '2026-01-01', end_date: '2026-03-01' };
  assert.equal(incomeCounts(salary, '2025-12-01'), false);
  assert.equal(incomeCounts(salary, '2026-01-01'), true);
  assert.equal(incomeCounts(salary, '2026-03-01'), true);
  assert.equal(incomeCounts(salary, '2026-04-01'), false);
  assert.equal(incomeCounts({ kind: 'one_off', start_date: '2026-03-31' }, '2026-03-01'), true);
  assert.equal(incomeCounts({ kind: 'one_off', start_date: '2026-04-01' }, '2026-03-01'), false);
  const march = incomeForMonth(INCOMES, '2026-03-01');
  assert.deepEqual(
    { total: march.total_paise, monthly: march.monthly_paise, oneOff: march.one_off_paise, byUser: march.by_user },
    { total: 11_000_000, monthly: 10_000_000, oneOff: 1_000_000, byUser: { Husband: 6_000_000, Wife: 5_000_000 } },
  );
});

test('the month in progress: projection blends usual pace, safe daily spend and the goal', () => {
  const a = analyze({ rows: rows(), incomes: INCOMES, goalPaise: 8_000_000, month: '2026-03', today: '2026-03-10', top: TOP });
  assert.equal(a.status, 'current');
  assert.equal(a.elapsed_days, 10);
  assert.deepEqual(a.baseline_months, ['2025-12-01', '2026-01-01', '2026-02-01']);
  assert.deepEqual(a.spend, { total_paise: 2_950_000, fixed_paise: 2_500_000, everyday_paise: 450_000, count: 11, by_user: { Husband: 2_500_000, Wife: 450_000 } });
  // (4,500 + 300 x 7) / (10 + 7) a day for the 21 days left, plus the usual rent.
  const rate = (450_000 + 30_000 * ANALYTICS.SMOOTHING_DAYS) / (10 + ANALYTICS.SMOOTHING_DAYS);
  assert.equal(a.projection.daily_rate_paise, Math.round(rate));
  assert.equal(a.projection.everyday_paise, 450_000 + Math.round(rate * 21));
  assert.equal(a.projection.spend_paise, 3_765_294);
  assert.equal(a.projection.savings_paise, 11_000_000 - 3_765_294);
  assert.equal(a.projection.uses_history, true);
  // (1,10,000 income - 80,000 goal - 29,500 spent) / 21 days, rounded down to the rupee.
  assert.equal(a.projection.safe_daily_paise, 2_300);
  assert.equal(a.goal.gap_paise, 11_000_000 - 3_765_294 - 8_000_000);
  assert.equal(a.saved_paise, 11_000_000 - 2_950_000);

  const groceries = a.categories.find((c) => c.category === 'Groceries');
  assert.deepEqual(groceries, {
    category: 'Groceries', paise: 450_000, by_user: { Husband: 0, Wife: 450_000 },
    usual_paise: 300_000, diff_paise: 150_000, diff_pct: 0.5,
  });
  assert.deepEqual(a.history.map((h) => [h.month, h.income_paise, h.spend_paise, h.saved_paise, h.partial]), [
    ['2025-10-01', 0, 0, null, false],
    ['2025-11-01', 0, 0, null, false],
    ['2025-12-01', 6_000_000, 3_430_000, 2_570_000, false],
    ['2026-01-01', 10_000_000, 3_430_000, 6_570_000, false],
    ['2026-02-01', 10_000_000, 3_340_000, 6_660_000, false],
    ['2026-03-01', 11_000_000, 2_950_000, 8_050_000, true],
  ]);
  assert.deepEqual(a.insights.map((i) => [i.tone, i.text]), [
    ['warn', "At this pace you'll save ₹72,347, ₹7,653 short of your ₹80,000 goal. Keep everyday spending under ₹23 a day to make it."],
    ['warn', 'Groceries is ₹1,500 (50%) above usual for this point in the month.'],
    ['info', 'Husband brings in 55% of income and 85% of spending. Wife: 45% and 15%.'],
    ['info', 'Biggest expense: Rent, ₹25,000.'],
  ]);
});

test('a past month reports what was saved against the month before and the goal', () => {
  const a = analyze({ rows: rows(), incomes: INCOMES, goalPaise: 6_000_000, month: '2026-02', today: '2026-03-10' });
  assert.equal(a.status, 'past');
  assert.equal(a.projection, null);
  assert.deepEqual(a.baseline_months, ['2025-12-01', '2026-01-01']);
  assert.equal(a.saved_paise, 6_660_000);
  assert.equal(a.savings_rate, 0.666);
  assert.deepEqual(a.insights.slice(0, 2).map((i) => i.text), [
    'You saved ₹66,600, 67% of income, up from 66% the month before.',
    'That beat your ₹60,000 goal by ₹6,600.',
  ]);
});

test('without income the tab still projects spending and asks for income', () => {
  const a = analyze({ rows: rows(), incomes: [], month: '2026-03', today: '2026-03-10' });
  assert.equal(a.saved_paise, null);
  assert.equal(a.savings_rate, null);
  assert.equal(a.projection.savings_paise, null);
  assert.equal(a.projection.safe_daily_paise, null);
  assert.equal(a.projection.spend_paise, 3_765_294);
  assert.equal(a.insights[0].key, 'no_income');
});

test('with no history the projection uses this month alone, and a future month is empty', () => {
  const only = rows().filter((r) => r.expense_date >= '2026-03-01');
  const a = analyze({ rows: only, incomes: INCOMES, month: '2026-03', today: '2026-03-10' });
  assert.equal(a.projection.uses_history, false);
  assert.equal(a.projection.everyday_paise, 450_000 + 45_000 * 21);
  assert.equal(a.projection.fixed_paise, 2_500_000);
  assert.ok(a.categories.every((c) => c.usual_paise === null));
  const future = analyze({ rows: only, incomes: INCOMES, month: '2026-04', today: '2026-03-10' });
  assert.equal(future.status, 'future');
  assert.equal(future.elapsed_days, 0);
  assert.deepEqual(future.insights, []);
});

test('weekends are called out once there are four weeks of data', () => {
  const out = [];
  const start = '2026-02-02'; // a Monday
  for (let d = start; d <= '2026-03-08'; d = addDays(d, 1)) {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    out.push({ expense_date: d, user_name: 'Wife', category: 'Dining Out', amount_paise: day === 0 || day === 6 ? 120_000 : 40_000, n: 1 });
  }
  const a = analyze({ rows: out, incomes: [], month: '2026-03', today: '2026-03-08' });
  assert.equal(a.weekday_span_days, diffDays(start, '2026-03-08') + 1);
  assert.equal(a.weekdays.find((w) => w.day === 'Sat').avg_paise, 120_000);
  assert.equal(a.weekdays.find((w) => w.day === 'Mon').avg_paise, 40_000);
  assert.ok(a.insights.some((i) => i.text === 'A weekend day costs 3× a weekday on everyday spending.'), JSON.stringify(a.insights));
});
