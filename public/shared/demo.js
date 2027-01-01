// The guest demo: a made-up couple's wallet that lives in this page's memory and nowhere else.
// It answers the same paths as the API with the same shapes (test/demo.test.js compares the two), so
// a guest can add, edit and delete freely. It has no way to send or store anything, and a reload
// starts it over.

import { CATEGORIES, LIMITS, USERS } from './constants.js';
import { analyze, incomeCounts } from './analytics.js';
import { BUNDLE_ERRORS, bundlesToPaise, isAllowedBundleDate, paiseToBundles, resolveBundle } from './bundles.js';
import { addDays, addMonths, rangeFor } from './dates.js';
import { normalizeCategory } from './parser.js';
import { RESOLVE_ERRORS, isAllowedDate, resolveExpense, tidyDescription } from './resolve.js';
import { summarize } from './summary.js';

const HISTORY_DAYS = 200;

// [description, category, lowest and highest amount in rupees]
const EVERYDAY = [
  ['Blinkit vegetables', 'Groceries', 180, 620], ['DMart run', 'Groceries', 900, 2600], ['Milk and bread', 'Groceries', 90, 180],
  ['Swiggy dinner', 'Dining Out', 320, 780], ['Chai and samosa', 'Dining Out', 60, 140], ['Lunch with team', 'Dining Out', 250, 600],
  ['Uber to work', 'Transport & Fuel', 140, 380], ['Petrol', 'Transport & Fuel', 800, 1500], ['Metro recharge', 'Transport & Fuel', 200, 500],
  ['Amazon order', 'Shopping', 350, 2400], ['Pharmacy', 'Health & Medical', 120, 700], ['Movie tickets', 'Entertainment', 450, 900],
];
const WEEKEND = [
  ['Brunch at Social', 'Dining Out', 1200, 2400], ['Weekend groceries', 'Groceries', 1100, 2300],
  ['Myntra kurta', 'Shopping', 900, 2800], ['Bowling', 'Entertainment', 700, 1500],
];
// [day of the month, description, category, rupees, who]
const MONTHLY = [
  [1, 'Rent', 'Home & Rent', 28000, 'Husband'], [3, 'House help', 'Home & Rent', 3500, 'Wife'],
  [6, 'Electricity bill', 'Bills & Utilities', 2150, 'Wife'], [9, 'Airtel broadband', 'Bills & Utilities', 943, 'Husband'],
  [12, 'Netflix', 'Entertainment', 649, 'Wife'],
];
const TODAY = [
  ['Swiggy dinner', 'Dining Out', 480, 'Wife', 1], ['Uber to work', 'Transport & Fuel', 230, 'Husband', 0], ['Blinkit vegetables', 'Groceries', 345, 'Wife', 0],
];

/** A small seeded generator, so every guest sees the same couple. */
function generator(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleData(today) {
  const random = generator(20270101);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const expenses = [];
  const add = (date, description, category, rupees, user, auto = 0) => expenses.push({
    client_id: null, user_name: user, description, amount_paise: rupees * 100, category, is_auto_categorized: auto === 1, expense_date: date, raw_text: null,
  });
  for (let back = HISTORY_DAYS; back >= 0; back -= 1) {
    const date = addDays(today, -back);
    for (const [day, description, category, rupees, user] of MONTHLY) {
      if (Number(date.slice(8)) === day) add(date, description, category, rupees, user);
    }
    if (back === 0) break;
    const weekend = [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    const count = 1 + Math.floor(random() * 2.4);
    for (let i = 0; i < count; i += 1) {
      const [description, category, low, high] = pick(weekend && i === 0 ? WEEKEND : EVERYDAY);
      add(date, description, category, Math.round((low + random() * (high - low)) / 10) * 10, pick(USERS));
    }
  }
  for (const [description, category, rupees, user, auto] of TODAY) add(today, description, category, rupees, user, auto);

  const month = `${today.slice(0, 7)}-01`;
  const income = (user, description, rupees, kind, start) => ({
    client_id: null, user_name: user, description, amount_paise: rupees * 100, kind, start_date: start, end_date: null,
  });
  const bundle = (user, count, date, note) => ({
    client_id: null, user_name: user, amount_paise: bundlesToPaise(count), withdrawn_on: date, note, raw_text: null,
  });
  return {
    expenses,
    incomes: [
      income('Husband', 'Salary', 82000, 'monthly', addMonths(month, -8)),
      income('Wife', 'Salary', 91000, 'monthly', addMonths(month, -8)),
      income('Wife', 'Freelance project', 18000, 'one_off', addDays(month, -12)),
    ],
    bundles: [
      bundle('Husband', 2, addDays(today, -48), 'From the locker'),
      bundle('Wife', 1, addDays(today, -21), 'Wedding gift'),
      bundle('Husband', 0.5, addDays(today, -6), 'House repairs'),
    ],
    goal: 4_000_000,
  };
}

const has = (body, key) => Object.prototype.hasOwnProperty.call(body, key);
const present = (value) => value !== undefined && value !== null && value !== '';

class DemoError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.reply = { status, data: { error: message, code, ...extra } };
  }
}

const CONFLICT = 'Changed on the other phone. Check and save again.';
const RESOLVE_STATUS = { amount_missing: 422, amount_needs_confirmation: 422 };

/** today() gives the current IST date. seed: false starts empty (tests). */
export function createDemo({ today, seed = true }) {
  let lastId = 0;
  const tables = { expenses: [], incomes: [], bundles: [] };
  let goal = null;

  function insert(table, fields) {
    const stamp = new Date().toISOString();
    lastId += 1;
    const row = { id: lastId, ...fields, version: 1, created_at: stamp, updated_at: stamp, deleted_at: null };
    tables[table].push(row);
    return row;
  }
  if (seed) {
    const sample = sampleData(today());
    for (const table of Object.keys(tables)) sample[table].forEach((fields) => insert(table, fields));
    goal = sample.goal;
  }

  // The API gives deleted_at only for expenses, and two derived fields.
  const shape = {
    expenses: (row) => ({ ...row, amount: row.amount_paise / 100 }),
    incomes: ({ deleted_at: _gone, ...row }) => ({ ...row }),
    bundles: ({ deleted_at: _gone, ...row }) => ({ ...row, bundles: paiseToBundles(row.amount_paise) }),
  };
  const one = { expenses: 'expense', incomes: 'income', bundles: 'bundle' };
  const reply = (table, row, status = 200) => ({ status, data: { [one[table]]: shape[table](row) } });
  const live = (table) => tables[table].filter((r) => !r.deleted_at);

  const newestFirst = (dateKey) => (a, b) => (a[dateKey] === b[dateKey] ? b.id - a.id : (a[dateKey] < b[dateKey] ? 1 : -1));
  const expensesIn = (start, end) => live('expenses').filter((r) => r.expense_date >= start && r.expense_date <= end)
    .sort(newestFirst('expense_date')).map(shape.expenses);

  function find(table, id, deletedToo = false) {
    const row = tables[table].find((r) => r.id === id && (deletedToo || !r.deleted_at));
    if (!row) throw new DemoError(404, 'not_found', 'That entry no longer exists.');
    return row;
  }
  function checkVersion(table, row, body) {
    if (has(body, 'expected_version') && body.expected_version !== row.version) {
      throw new DemoError(409, 'version_conflict', CONFLICT, { [one[table]]: shape[table](row) });
    }
  }
  function change(row, fields) {
    Object.assign(row, fields, { version: row.version + 1, updated_at: new Date().toISOString() });
    return row;
  }
  const invalid = (code, message) => { throw new DemoError(400, code, message); };
  function checkAmount(paise) {
    if (!Number.isSafeInteger(paise) || paise < 1) invalid('invalid_amount', 'The amount must be a number above 0 with at most two decimals.');
    if (paise > LIMITS.AMOUNT_MAX_PAISE) invalid('amount_too_large', RESOLVE_ERRORS.amount_too_large.message);
    return paise;
  }

  // ---------------------------------------------------------------- expenses
  function createExpense(body) {
    const again = body.client_id && tables.expenses.find((r) => r.client_id === body.client_id);
    if (again) return { status: 200, data: { ...reply('expenses', again).data, duplicate: true } };
    const r = resolveExpense({
      text: body.text, description: body.description, amount_paise: body.amount_paise, category: body.category,
      expense_date: body.expense_date, today: today(), confirm_large: body.confirm_large === true,
    });
    if (!r.ok) throw new DemoError(RESOLVE_STATUS[r.code] || 400, r.code, r.message, { field: r.field });
    const row = insert('expenses', { client_id: body.client_id || null, user_name: body.user_name, ...r.fields, is_auto_categorized: r.fields.is_auto_categorized === 1 });
    const out = reply('expenses', row, 201);
    if (body.client_id) out.data.duplicate = false;
    return out;
  }
  function updateExpense(id, body) {
    const row = find('expenses', id);
    checkVersion('expenses', row, body);
    const next = {};
    if (has(body, 'category')) {
      next.category = normalizeCategory(body.category) || invalid('invalid_category', RESOLVE_ERRORS.invalid_category.message);
    }
    if (has(body, 'amount_paise')) {
      next.amount_paise = checkAmount(body.amount_paise);
      if (body.amount_paise > LIMITS.CONFIRM_ABOVE_PAISE && body.confirm_large !== true) {
        throw new DemoError(422, 'amount_needs_confirmation', RESOLVE_ERRORS.amount_needs_confirmation.message, { field: 'amount_paise', amount_paise: body.amount_paise });
      }
    }
    if (has(body, 'description')) {
      next.description = tidyDescription(body.description) || invalid('invalid_description', 'The description cannot be empty.');
    }
    if (has(body, 'expense_date')) {
      if (!isAllowedDate(body.expense_date, today())) invalid('invalid_date', RESOLVE_ERRORS.invalid_date.message);
      next.expense_date = body.expense_date;
    }
    if (has(body, 'user_name')) next.user_name = body.user_name;
    if (has(body, 'category') || body.confirm_category === true) next.is_auto_categorized = false;
    return reply('expenses', change(row, next));
  }
  function report(q) {
    const range = { start: q.get('start'), end: q.get('end') };
    const expenses = expensesIn(range.start, range.end);
    let previous = null;
    if (q.has('cmp_start')) {
      const compare = { start: q.get('cmp_start'), end: q.get('cmp_end') };
      const cut = q.get('cmp_cut');
      const rows = expensesIn(compare.start, compare.end);
      previous = {
        range: compare,
        summary: summarize(rows),
        to_date: cut ? { end: cut, summary: summarize(rows, { until: cut }) } : null,
      };
    }
    return { status: 200, data: { today: today(), range, expenses, summary: summarize(expenses), previous } };
  }
  function listExpenses(q) {
    const [start, end] = [q.get('start'), q.get('end')];
    const expenses = expensesIn(start, end);
    const s = summarize(expenses);
    return {
      status: 200,
      data: {
        start, end, count: expenses.length, total: s.total_paise / 100,
        totals_by_user: Object.fromEntries(Object.entries(s.by_user).map(([u, p]) => [u, p / 100])),
        expenses,
      },
    };
  }

  // ---------------------------------------------------------------- income, goal, analytics
  const sortedIncomes = () => live('incomes').sort((a, b) => (a.kind === b.kind ? newestFirst('start_date')(a, b) : (a.kind < b.kind ? -1 : 1)));
  const startOf = (kind, value) => {
    const date = kind === 'monthly' ? `${value}-01` : value;
    if (!isAllowedDate(date, today())) invalid('invalid_date', RESOLVE_ERRORS.invalid_date.message);
    return date;
  };
  const incomeLabel = (value, kind) => (present(value) && tidyDescription(value)) || (kind === 'monthly' ? 'Salary' : 'Extra income');
  function createIncome(body) {
    return reply('incomes', insert('incomes', {
      client_id: body.client_id || null, user_name: body.user_name, description: incomeLabel(body.description, body.kind),
      amount_paise: checkAmount(body.amount_paise), kind: body.kind, start_date: startOf(body.kind, body.start), end_date: null,
    }), 201);
  }
  function updateIncome(id, body) {
    const row = find('incomes', id);
    checkVersion('incomes', row, body);
    const next = {};
    if (has(body, 'amount_paise')) next.amount_paise = checkAmount(body.amount_paise);
    if (has(body, 'description')) next.description = incomeLabel(body.description, row.kind);
    if (has(body, 'user_name')) next.user_name = body.user_name;
    if (has(body, 'start')) next.start_date = startOf(row.kind, body.start);
    if (has(body, 'end_month')) next.end_date = body.end_month === null ? null : `${body.end_month}-01`;
    const start = next.start_date || row.start_date;
    const end = has(next, 'end_date') ? next.end_date : row.end_date;
    if (end && end < start) invalid('invalid_end', 'A monthly income cannot stop before it starts.');
    if (Object.keys(next).every((k) => next[k] === row[k])) invalid('nothing_to_update', 'Nothing to update.');
    const split = has(body, 'from_month') && row.kind === 'monthly' ? `${body.from_month}-01` : null;
    if (!split || split <= row.start_date || (row.end_date && split > row.end_date)) return reply('incomes', change(row, next));
    // A new amount from a later month keeps the months before it as they were.
    const created = insert('incomes', {
      client_id: null, user_name: row.user_name, description: row.description, amount_paise: row.amount_paise, kind: 'monthly',
      ...next, start_date: split, end_date: row.end_date,
    });
    const ended = change(row, { end_date: addMonths(split, -1) });
    return { status: 200, data: { income: shape.incomes(created), previous: shape.incomes(ended) } };
  }
  function putSettings(body) {
    goal = body.savings_goal_paise ? checkAmount(body.savings_goal_paise) : null;
    return { status: 200, data: { savings_goal_paise: goal } };
  }
  function analytics(q) {
    const month = `${(q.get('month') || today()).slice(0, 7)}-01`;
    const { end } = rangeFor('month', month);
    const incomes = sortedIncomes().map(shape.incomes);
    const top = expensesIn(month, end).sort((a, b) => b.amount_paise - a.amount_paise || b.id - a.id).slice(0, 3)
      .map(({ description, amount_paise, expense_date, category, user_name }) => ({ description, amount_paise, expense_date, category, user_name }));
    const result = analyze({ rows: expensesIn(addMonths(month, -5), end), incomes, goalPaise: goal, month, today: today(), top });
    return { status: 200, data: { ...result, incomes: incomes.filter((i) => incomeCounts(i, month)) } };
  }

  // ---------------------------------------------------------------- bundles
  function createBundle(body) {
    const r = resolveBundle({
      text: body.text || '', amount_paise: body.amount_paise, bundles: body.bundles, withdrawn_on: body.withdrawn_on, note: body.note, today: today(),
    });
    if (!r.ok) throw new DemoError(400, r.code, r.message, { field: r.field });
    const f = r.fields;
    return reply('bundles', insert('bundles', {
      client_id: body.client_id || null, user_name: body.user_name, amount_paise: f.amount_paise, withdrawn_on: f.withdrawn_on, note: f.note, raw_text: f.raw_text,
    }), 201);
  }
  function updateBundle(id, body) {
    const row = find('bundles', id);
    checkVersion('bundles', row, body);
    const next = {};
    if (has(body, 'amount_paise')) next.amount_paise = checkAmount(body.amount_paise);
    else if (has(body, 'bundles')) next.amount_paise = checkAmount(bundlesToPaise(body.bundles));
    if (has(body, 'withdrawn_on')) {
      if (!isAllowedBundleDate(body.withdrawn_on, today())) invalid('invalid_date', BUNDLE_ERRORS.invalid_date.message);
      next.withdrawn_on = body.withdrawn_on;
    }
    if (has(body, 'note')) next.note = tidyDescription(body.note || '');
    if (has(body, 'user_name')) next.user_name = body.user_name;
    return reply('bundles', change(row, next));
  }

  function remove(table, id) {
    change(find(table, id), { deleted_at: new Date().toISOString() });
    return { status: 200, data: { deleted: true, id } };
  }
  function restore(table, id) {
    const row = find(table, id, true);
    if (row.deleted_at) change(row, { deleted_at: null });
    return reply(table, row);
  }

  const collections = {
    expenses: { list: listExpenses, create: createExpense, update: updateExpense },
    incomes: { list: () => ({ status: 200, data: { incomes: sortedIncomes().map(shape.incomes) } }), create: createIncome, update: updateIncome },
    bundles: {
      list: () => ({ status: 200, data: { bundles: live('bundles').sort(newestFirst('withdrawn_on')).map(shape.bundles) } }),
      create: createBundle, update: updateBundle,
    },
  };

  function route(method, path, q, body) {
    if (path === '/report') return report(q);
    if (path === '/analytics') return analytics(q);
    if (path === '/settings') return method === 'PUT' ? putSettings(body) : { status: 200, data: { savings_goal_paise: goal } };
    if (path === '/categories') return { status: 200, data: { categories: CATEGORIES, users: USERS } };
    const match = path.match(/^\/(expenses|incomes|bundles)(?:\/(\d+)(\/restore)?)?$/);
    if (match) {
      const [, table, id, again] = match;
      if (!id) return method === 'POST' ? collections[table].create(body) : collections[table].list(q);
      if (again) return restore(table, Number(id));
      if (method === 'PATCH') return collections[table].update(Number(id), body);
      if (method === 'DELETE') return remove(table, Number(id));
    }
    throw new DemoError(404, 'not_found', 'Not found.');
  }

  return {
    /** Answers like the API: { status, data }. */
    request(path, { method = 'GET', body } = {}) {
      const [pathname, query = ''] = path.split('?');
      try {
        return structuredClone(route(method, pathname, new URLSearchParams(query), body || {}));
      } catch (err) {
        if (err instanceof DemoError) return err.reply;
        throw err;
      }
    },
  };
}
