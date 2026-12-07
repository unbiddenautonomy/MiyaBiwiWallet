// resolveExpense(): the only place a draft becomes the fields that get stored.
// The Worker calls it before an insert and the page calls it for the preview pill,
// so the pill always shows what a save would store.

import { DEFAULT_CATEGORY, LIMITS } from './constants.js';
import { addDays, isValidDate } from './dates.js';
import { toPaise } from './money.js';
import { categorize, normalizeCategory, parseExpenseText } from './parser.js';

export const RESOLVE_ERRORS = {
  amount_missing: { field: 'amount_paise', message: 'Add an amount, for example "Swiggy dinner 480".' },
  amount_too_large: { field: 'amount_paise', message: 'That amount is too large. The limit is ₹1,00,00,000.' },
  amount_needs_confirmation: { field: 'amount_paise', message: 'Amounts above ₹1,00,000 need a confirmation.' },
  invalid_category: { field: 'category', message: 'Pick one of the nine categories.' },
  invalid_date: { field: 'expense_date', message: 'Pick a date from 01/01/2020 up to tomorrow.' },
};

/** NFKC, single spaces, trimmed and cut to DESCRIPTION_MAX. Rewrites nothing else. */
export function tidyDescription(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, LIMITS.DESCRIPTION_MAX).trim();
}

/** A real calendar date from MIN_DATE up to today + FUTURE_DAYS. */
export function isAllowedDate(value, today) {
  return isValidDate(value) && value >= LIMITS.MIN_DATE && value <= addDays(today, LIMITS.FUTURE_DAYS);
}

const present = (value) => value !== undefined && value !== null && value !== '';

/**
 * input: { text, description, amount_paise, category, expense_date, today, confirm_large }.
 * Every key but `today` (an IST date) is optional.
 * Returns { ok: true, fields, parsed } or { ok: false, code, field, message, fields, parsed }.
 * A failed result still carries every value that did resolve; one that could not is null.
 */
export function resolveExpense(input = {}) {
  const today = input.today;
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, LIMITS.TEXT_MAX) : '';
  const hasAmount = Number.isSafeInteger(input.amount_paise) && input.amount_paise > 0;
  const parsed = text ? parseExpenseText(text, { preferAmount: hasAmount ? input.amount_paise / 100 : undefined }) : null;

  let code = null;
  const fail = (c) => { if (!code) code = c; };

  let amountPaise = null;
  if (hasAmount) amountPaise = input.amount_paise;
  else if (parsed && parsed.amount !== null) amountPaise = toPaise(parsed.amount);
  if (amountPaise === null) fail('amount_missing');
  else if (amountPaise > LIMITS.AMOUNT_MAX_PAISE) fail('amount_too_large');
  else if (amountPaise > LIMITS.CONFIRM_ABOVE_PAISE && input.confirm_large !== true) fail('amount_needs_confirmation');

  let description = tidyDescription(input.description) || (parsed ? parsed.description : '') || '';

  let category;
  let isAuto;
  if (present(input.category)) {
    category = normalizeCategory(input.category);
    isAuto = 0;
    if (!category) fail('invalid_category');
  } else {
    category = categorize(`${description} ${text}`).category;
    isAuto = 1;
  }

  if (!description) description = category && category !== DEFAULT_CATEGORY ? category : 'Expense';

  let expenseDate;
  if (present(input.expense_date)) {
    expenseDate = isAllowedDate(input.expense_date, today) ? input.expense_date : null;
    if (!expenseDate) fail('invalid_date');
  } else {
    expenseDate = addDays(today, parsed ? parsed.date_offset_days : 0);
  }

  const fields = {
    description,
    amount_paise: amountPaise,
    category: category || null,
    is_auto_categorized: isAuto,
    expense_date: expenseDate,
    raw_text: text || null,
  };
  if (!code) return { ok: true, fields, parsed };
  return { ok: false, code, field: RESOLVE_ERRORS[code].field, message: RESOLVE_ERRORS[code].message, fields, parsed };
}
