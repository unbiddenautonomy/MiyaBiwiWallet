// analyze(): the numbers behind the Analytics tab. It is pure, so the Worker runs it for
// /api/analytics and the tests run it directly. Money is integer paise throughout.
//
// Income comes from two kinds of entry:
//   monthly  a take-home amount that counts every month from start_date (YYYY-MM-01) to end_date
//            (YYYY-MM-01, inclusive) or for as long as end_date is null
//   one_off  an amount received on start_date (YYYY-MM-DD), such as a bonus
//
// "Usual" always means the average of the BASELINE_MONTHS months before the chosen month that have
// any spending at all, so months before the app was in use do not drag the average down.

import { CATEGORIES, FIXED_CATEGORIES, USERS } from './constants.js';
import { addDays, addMonths, diffDays, rangeFor } from './dates.js';
import { formatMoney } from './money.js';

export const ANALYTICS = {
  HISTORY_MONTHS: 6,
  BASELINE_MONTHS: 3,
  // How many days of "usual" pace the projection blends in, so day 2 of a month is not taken at face value.
  SMOOTHING_DAYS: 7,
  // A category is called out when it is this far from usual, in percent and in paise.
  FLAG_PCT: 30,
  FLAG_MIN_PAISE: 50_000,
  // Weekday pattern: everyday spending over the last WEEKDAY_DAYS days, called out at this ratio.
  WEEKDAY_DAYS: 84,
  WEEKEND_RATIO: 1.5,
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const zeros = () => Object.fromEntries(USERS.map((u) => [u, 0]));
const monthOf = (date) => `${date.slice(0, 7)}-01`;
const monthEnd = (month) => rangeFor('month', month).end;
const daysIn = (month) => diffDays(month, monthEnd(month)) + 1;
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const pct = (part, whole) => (whole > 0 ? part / whole : null);
const isFixed = (category) => FIXED_CATEGORIES.includes(category);

/** The month (YYYY-MM-01) that `month` (YYYY-MM or YYYY-MM-DD) falls in. */
export function toMonth(month) {
  return monthOf(month.length === 7 ? `${month}-01` : month);
}

/** Months from `count - 1` months before `month` up to `month`, oldest first. */
export function monthsBack(month, count) {
  return Array.from({ length: count }, (_v, i) => addMonths(month, i - (count - 1)));
}

/** Does this income entry count in `month`? */
export function incomeCounts(income, month) {
  if (income.kind === 'monthly') return income.start_date <= month && (!income.end_date || income.end_date >= month);
  return monthOf(income.start_date) === month;
}

/** Income that counts in `month`: totals, per person, and the entries themselves. */
export function incomeForMonth(incomes, month) {
  const out = { total_paise: 0, monthly_paise: 0, one_off_paise: 0, by_user: zeros(), items: [] };
  for (const inc of incomes || []) {
    if (!incomeCounts(inc, month)) continue;
    const paise = Number(inc.amount_paise) || 0;
    out.total_paise += paise;
    if (inc.kind === 'monthly') out.monthly_paise += paise;
    else out.one_off_paise += paise;
    out.by_user[inc.user_name] = (out.by_user[inc.user_name] || 0) + paise;
    out.items.push(inc);
  }
  return out;
}

/**
 * Spending of one month from grouped rows ({ expense_date, user_name, category, amount_paise, n? }).
 * `until` (a day of the month, 1-based) keeps only days 1..until, for "same point in the month".
 */
function monthSpend(rows, month, until = null) {
  const end = monthEnd(month);
  const last = until === null ? end : addDays(month, until - 1);
  const out = { total_paise: 0, fixed_paise: 0, count: 0, by_user: zeros(), by_category: {}, by_day: {} };
  for (const r of rows) {
    if (r.expense_date < month || r.expense_date > last) continue;
    const paise = Number(r.amount_paise) || 0;
    out.total_paise += paise;
    out.count += Object.prototype.hasOwnProperty.call(r, 'n') ? Number(r.n) || 0 : 1;
    if (isFixed(r.category)) out.fixed_paise += paise;
    out.by_user[r.user_name] = (out.by_user[r.user_name] || 0) + paise;
    const cat = out.by_category[r.category] || (out.by_category[r.category] = { total_paise: 0, ...zeros() });
    cat.total_paise += paise;
    cat[r.user_name] = (cat[r.user_name] || 0) + paise;
    if (!isFixed(r.category)) out.by_day[r.expense_date] = (out.by_day[r.expense_date] || 0) + paise;
  }
  out.everyday_paise = out.total_paise - out.fixed_paise;
  return out;
}

const average = (values) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);

/**
 * Everything the Analytics tab shows for `month` (YYYY-MM-01).
 * rows: grouped spending covering at least HISTORY_MONTHS months up to the end of `month`.
 * incomes: every live income entry. goalPaise: the monthly savings goal, or null.
 * top: the month's biggest expenses ({ description, amount_paise, expense_date, category }).
 */
export function analyze({ rows = [], incomes = [], goalPaise = null, month, today, top = [] }) {
  const m = toMonth(month);
  const days = daysIn(m);
  const end = monthEnd(m);
  const status = today < m ? 'future' : today > end ? 'past' : 'current';
  const elapsed = status === 'future' ? 0 : status === 'past' ? days : diffDays(m, today) + 1;
  const daysLeft = days - elapsed;

  const spend = monthSpend(rows, m);
  const income = incomeForMonth(incomes, m);
  const hasIncome = income.total_paise > 0;

  // Baseline: the months before this one that have any spending.
  const baselineMonths = monthsBack(addMonths(m, -1), ANALYTICS.BASELINE_MONTHS)
    .filter((bm) => monthSpend(rows, bm).count > 0);
  const baselines = baselineMonths.map((bm) => ({
    month: bm,
    full: monthSpend(rows, bm),
    toDate: monthSpend(rows, bm, Math.min(Math.max(elapsed, 1), daysIn(bm))),
  }));

  // Projection, for the month in progress.
  let projection = null;
  if (status === 'current') {
    const usualDaily = average(baselines.map((b) => b.full.everyday_paise / daysIn(b.month)));
    const usualFixed = average(baselines.map((b) => b.full.fixed_paise));
    const k = usualDaily === null ? 0 : ANALYTICS.SMOOTHING_DAYS;
    const dailyRate = (spend.everyday_paise + (usualDaily || 0) * k) / (elapsed + k);
    const fixedExpected = Math.max(spend.fixed_paise, Math.round(usualFixed || 0));
    const everydayProjected = spend.everyday_paise + Math.round(dailyRate * daysLeft);
    const spendProjected = everydayProjected + fixedExpected;
    const fixedStillToCome = fixedExpected - spend.fixed_paise;
    let safeDaily = null;
    if (hasIncome && daysLeft > 0) {
      const room = income.total_paise - (goalPaise || 0) - spend.total_paise - fixedStillToCome;
      safeDaily = Math.max(0, Math.floor(room / daysLeft / 100) * 100);
    }
    projection = {
      spend_paise: spendProjected,
      everyday_paise: everydayProjected,
      fixed_paise: fixedExpected,
      fixed_still_to_come_paise: fixedStillToCome,
      daily_rate_paise: Math.round(dailyRate),
      uses_history: usualDaily !== null,
      savings_paise: hasIncome ? income.total_paise - spendProjected : null,
      savings_rate: hasIncome ? pct(income.total_paise - spendProjected, income.total_paise) : null,
      safe_daily_paise: safeDaily,
      days_left: daysLeft,
    };
  }

  const savedPaise = hasIncome ? income.total_paise - spend.total_paise : null;
  const goal = goalPaise
    ? {
      paise: goalPaise,
      // Past months compare what was saved; the current month compares the projection.
      gap_paise: hasIncome ? (projection ? projection.savings_paise : savedPaise) - goalPaise : null,
    }
    : null;

  // Six months of income against spending, oldest first.
  const history = monthsBack(m, ANALYTICS.HISTORY_MONTHS).map((hm) => {
    const s = monthSpend(rows, hm);
    const inc = incomeForMonth(incomes, hm).total_paise;
    return {
      month: hm,
      income_paise: inc,
      spend_paise: s.total_paise,
      saved_paise: inc > 0 ? inc - s.total_paise : null,
      savings_rate: inc > 0 ? pct(inc - s.total_paise, inc) : null,
      partial: hm === m && status === 'current',
    };
  });

  // Categories against usual at the same point in the month.
  const categories = CATEGORIES
    .map((category) => {
      const now = spend.by_category[category] || { total_paise: 0, ...zeros() };
      const usual = baselines.length ? average(baselines.map((b) => (b.toDate.by_category[category] || { total_paise: 0 }).total_paise)) : null;
      const usualPaise = usual === null ? null : Math.round(usual);
      const diff = usualPaise === null ? null : now.total_paise - usualPaise;
      return {
        category,
        paise: now.total_paise,
        by_user: Object.fromEntries(USERS.map((u) => [u, now[u] || 0])),
        usual_paise: usualPaise,
        diff_paise: diff,
        diff_pct: usualPaise ? diff / usualPaise : null,
      };
    })
    .filter((c) => c.paise > 0 || (c.usual_paise || 0) > 0)
    .sort((a, b) => b.paise - a.paise || (b.usual_paise || 0) - (a.usual_paise || 0));

  // Who earns and who spends.
  const people = Object.fromEntries(USERS.map((u) => {
    const cats = Object.entries(spend.by_category).filter(([, c]) => c[u] > 0).sort((a, b) => b[1][u] - a[1][u]);
    return [u, {
      income_paise: income.by_user[u] || 0,
      spend_paise: spend.by_user[u] || 0,
      income_share: pct(income.by_user[u] || 0, income.total_paise),
      spend_share: pct(spend.by_user[u] || 0, spend.total_paise),
      top_category: cats.length ? cats[0][0] : null,
    }];
  }));

  // Weekday pattern: average everyday spend per weekday over the last WEEKDAY_DAYS days with data.
  const patternEnd = status === 'current' ? today : end;
  const patternStart = addDays(patternEnd, -(ANALYTICS.WEEKDAY_DAYS - 1));
  const firstData = rows.reduce((min, r) => (r.expense_date >= patternStart && (min === null || r.expense_date < min) ? r.expense_date : min), null);
  const totals = Array(7).fill(0);
  const counts = Array(7).fill(0);
  if (firstData !== null) {
    for (let d = firstData; d <= patternEnd; d = addDays(d, 1)) counts[weekday(d)] += 1;
    for (const r of rows) {
      if (r.expense_date < firstData || r.expense_date > patternEnd || isFixed(r.category)) continue;
      totals[weekday(r.expense_date)] += Number(r.amount_paise) || 0;
    }
  }
  const spanDays = firstData === null ? 0 : diffDays(firstData, patternEnd) + 1;
  const weekdays = [1, 2, 3, 4, 5, 6, 0].map((i) => ({ day: DAY_NAMES[i], avg_paise: counts[i] ? Math.round(totals[i] / counts[i]) : 0 }));

  return {
    month: m,
    today,
    status,
    days_in_month: days,
    elapsed_days: elapsed,
    income: { total_paise: income.total_paise, monthly_paise: income.monthly_paise, one_off_paise: income.one_off_paise, by_user: income.by_user },
    spend: {
      total_paise: spend.total_paise,
      fixed_paise: spend.fixed_paise,
      everyday_paise: spend.everyday_paise,
      count: spend.count,
      by_user: spend.by_user,
    },
    saved_paise: savedPaise,
    savings_rate: hasIncome ? pct(savedPaise, income.total_paise) : null,
    projection,
    goal,
    history,
    baseline_months: baselines.map((b) => b.month),
    categories,
    people,
    weekdays,
    weekday_span_days: spanDays,
    top,
    insights: insights({ status, income, hasIncome, savedPaise, projection, goal, history, categories, people, weekdays, spanDays, top, spend }),
  };
}

// ---------------------------------------------------------------------------
// Insights: plain sentences, most useful first. Each has a tone: good, warn or info.
// ---------------------------------------------------------------------------

// Whole rupees read better in a sentence. Signs are carried by the wording, so the amount is absolute.
const money = (paise) => formatMoney(Math.round(Math.abs(paise) / 100) * 100);
const percent = (ratio) => `${Math.round(Math.abs(ratio) * 100)}%`;
const SHORT = {
  'Groceries': 'Groceries', 'Dining Out': 'Dining out', 'Transport & Fuel': 'Transport', 'Bills & Utilities': 'Bills',
  'Shopping': 'Shopping', 'Health & Medical': 'Health', 'Entertainment': 'Fun', 'Home & Rent': 'Home and rent', 'Other': 'Other',
};

function insights({ status, hasIncome, savedPaise, projection, goal, history, categories, people, weekdays, spanDays, top, spend }) {
  const out = [];
  if (status === 'future') return out;

  // 1. Savings
  if (!hasIncome) {
    out.push({ tone: 'info', key: 'no_income', text: 'Add your monthly income to see savings, a savings rate and a safe daily budget.' });
  } else if (projection) {
    const s = projection.savings_paise;
    if (goal) {
      if (goal.gap_paise >= 0) {
        out.push({ tone: 'good', key: 'goal', text: `On track to save ${money(s)} this month, ${money(goal.gap_paise)} more than your ${money(goal.paise)} goal.` });
      } else {
        const fix = projection.safe_daily_paise !== null && projection.days_left > 0
          ? ` Keep everyday spending under ${money(projection.safe_daily_paise)} a day to make it.` : '';
        out.push({ tone: 'warn', key: 'goal', text: `At this pace you'll ${s >= 0 ? `save ${money(s)}` : `overspend by ${money(s)}`}, ${money(-goal.gap_paise)} short of your ${money(goal.paise)} goal.${fix}` });
      }
    } else if (s >= 0) {
      out.push({ tone: 'good', key: 'pace', text: `At this pace you'll save ${money(s)} this month (${percent(projection.savings_rate)} of income).` });
    } else {
      out.push({ tone: 'warn', key: 'pace', text: `At this pace you'll spend ${money(s)} more than you earn this month.` });
    }
  } else {
    const prev = history.length > 1 ? history[history.length - 2] : null;
    const rate = history[history.length - 1].savings_rate;
    let tail = '';
    if (prev && prev.savings_rate !== null && rate !== null) {
      const diff = Math.round((rate - prev.savings_rate) * 100);
      if (diff !== 0) tail = `, ${diff > 0 ? 'up' : 'down'} from ${percent(prev.savings_rate)} the month before`;
    }
    out.push(savedPaise >= 0
      ? { tone: 'good', key: 'saved', text: `You saved ${money(savedPaise)}, ${percent(rate)} of income${tail}.` }
      : { tone: 'warn', key: 'saved', text: `You spent ${money(savedPaise)} more than you earned${tail}.` });
    if (goal) {
      out.push(goal.gap_paise >= 0
        ? { tone: 'good', key: 'goal', text: `That beat your ${money(goal.paise)} goal by ${money(goal.gap_paise)}.` }
        : { tone: 'warn', key: 'goal', text: `That was ${money(-goal.gap_paise)} short of your ${money(goal.paise)} goal.` });
    }
  }

  // 2. Categories running above or below usual
  const point = status === 'current' ? ' for this point in the month' : '';
  const flagged = categories.filter((c) => c.usual_paise !== null && c.usual_paise > 0
    && Math.abs(c.diff_paise) >= ANALYTICS.FLAG_MIN_PAISE && Math.abs(c.diff_pct) * 100 >= ANALYTICS.FLAG_PCT);
  flagged.filter((c) => c.diff_paise > 0).sort((a, b) => b.diff_paise - a.diff_paise).slice(0, 2).forEach((c) => {
    out.push({ tone: 'warn', key: `above:${c.category}`, text: `${SHORT[c.category]} is ${money(c.diff_paise)} (${percent(c.diff_pct)}) above usual${point}.` });
  });
  flagged.filter((c) => c.diff_paise < 0).sort((a, b) => a.diff_paise - b.diff_paise).slice(0, 1).forEach((c) => {
    out.push({ tone: 'good', key: `below:${c.category}`, text: `${SHORT[c.category]} is ${money(c.diff_paise)} (${percent(c.diff_pct)}) below usual${point}.` });
  });

  // 3. Weekends against weekdays, once there are four weeks of data
  if (spanDays >= 28) {
    const avg = (names) => average(weekdays.filter((w) => names.includes(w.day)).map((w) => w.avg_paise));
    const weekdayAvg = avg(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    const weekendAvg = avg(['Sat', 'Sun']);
    if (weekdayAvg > 0 && weekendAvg / weekdayAvg >= ANALYTICS.WEEKEND_RATIO) {
      out.push({ tone: 'info', key: 'weekend', text: `A weekend day costs ${(Math.round((weekendAvg / weekdayAvg) * 10) / 10).toString()}× a weekday on everyday spending.` });
    }
  }

  // 4. Who earns and who spends
  if (hasIncome && spend.total_paise > 0) {
    const [a, b] = USERS;
    const pa = people[a];
    if (pa.income_share !== null && pa.spend_share !== null && pa.income_share > 0 && pa.income_share < 1) {
      out.push({ tone: 'info', key: 'people', text: `${a} brings in ${percent(pa.income_share)} of income and ${percent(pa.spend_share)} of spending. ${b}: ${percent(1 - pa.income_share)} and ${percent(1 - pa.spend_share)}.` });
    }
  }

  // 5. Biggest expense
  if (top.length) {
    const t = top[0];
    out.push({ tone: 'info', key: 'top', text: `Biggest expense: ${t.description}, ${money(t.amount_paise)}.` });
  }
  return out;
}
