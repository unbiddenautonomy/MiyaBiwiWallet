// summarize(): the only code that adds money up. The Worker uses it for /api/report and the
// page uses it to draw KPIs and charts, so the two can never disagree.

import { FIXED_CATEGORIES, USERS } from './constants.js';

const userZeros = () => Object.fromEntries(USERS.map((u) => [u, 0]));

/**
 * Accepts raw rows ({ expense_date, user_name, category, amount_paise, is_auto_categorized })
 * or grouped rows (the same plus n and auto_n). Rows dated after `until` are skipped.
 */
export function summarize(rows, { until } = {}) {
  const out = {
    total_paise: 0,
    count: 0,
    auto_count: 0,
    by_user: userZeros(),
    by_category: {},
    by_day: {},
    fixed_paise: 0,
  };
  for (const r of rows || []) {
    if (until && r.expense_date > until) continue;
    const paise = Number(r.amount_paise) || 0;
    const grouped = Object.prototype.hasOwnProperty.call(r, 'n');
    const n = grouped ? Number(r.n) || 0 : 1;
    const autoN = grouped ? Number(r.auto_n) || 0 : (r.is_auto_categorized === true || r.is_auto_categorized === 1 ? 1 : 0);
    const user = r.user_name;
    const fixed = FIXED_CATEGORIES.includes(r.category);

    out.total_paise += paise;
    out.count += n;
    out.auto_count += autoN;
    out.by_user[user] = (out.by_user[user] || 0) + paise;

    const cat = out.by_category[r.category] || (out.by_category[r.category] = { total_paise: 0, ...userZeros(), count: 0 });
    cat.total_paise += paise;
    cat[user] = (cat[user] || 0) + paise;
    cat.count += n;

    const day = out.by_day[r.expense_date] || (out.by_day[r.expense_date] = { ...userZeros(), fixed: 0 });
    day[user] = (day[user] || 0) + paise;
    if (fixed) {
      day.fixed += paise;
      out.fixed_paise += paise;
    }
  }
  return out;
}
