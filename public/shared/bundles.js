// Cash bundles ("bands"): notes like "took out 2 bundles yesterday" or "1 lakh on 5 Dec".
// One bundle is BUNDLE_RUPEES. The page (preview), the Worker (save) and the tests share this
// module, so the preview always shows what a save stores.

import { LIMITS } from './constants.js';
import { addDays, isValidDate } from './dates.js';
import { normalizeText, wordsToDigits } from './parser.js';

export const BUNDLE_RUPEES = 50_000;
export const BUNDLE_PAISE = BUNDLE_RUPEES * 100;
// A bare number below this is a count of bundles ("3"); from it up, rupees ("150000").
const COUNT_BELOW = 1000;
const MAX_BUNDLES = LIMITS.AMOUNT_MAX_PAISE / BUNDLE_PAISE;

export const BUNDLE_ERRORS = {
  bundle_amount_missing: { field: 'amount_paise', message: 'Say how many bundles or how much, for example "2 bundles" or "1 lakh".' },
  amount_too_large: { field: 'amount_paise', message: 'That amount is too large. The limit is ₹1,00,00,000.' },
  invalid_date: { field: 'withdrawn_on', message: 'Pick a date from 01/01/2020 up to today.' },
};

const BUNDLE_WORD = String.raw`(?:bundles?|bundals?|bandals?|bands?|gaddis?|gaddiyan|gaddiya|gaddiyaan)`;
// "rubber band 20", "watch band" and "wedding band" are expenses, not cash.
const NOT_CASH_BEFORE = /(?:rubber|hair|head|wrist|watch|resistance|music|rock|wedding|brass|boy|girl|elastic|arm|sweat|smart|fitness|jazz|marching|live)\s*$/iu;
const BUNDLE_WORD_RE = new RegExp(String.raw`(?<![\p{L}])${BUNDLE_WORD}(?![\p{L}])`, 'giu');

/** True when a note is about cash bundles rather than an expense. */
export function isBundleNote(text) {
  const src = normalizeText(text);
  for (const m of src.matchAll(BUNDLE_WORD_RE)) {
    if (!NOT_CASH_BEFORE.test(src.slice(0, m.index))) return true;
  }
  return false;
}

/** Bundles to paise, rounded to a whole rupee. */
export const bundlesToPaise = (n) => Math.round(n * BUNDLE_RUPEES) * 100;
/** Paise to bundles, kept to two decimals ("2.5"). */
export const paiseToBundles = (paise) => Math.round((paise / BUNDLE_PAISE) * 100) / 100;

/** "2 bundles", "1 bundle", "2.5 bundles", "½ bundle". */
export function formatBundles(n) {
  if (n === 0.5) return '½ bundle';
  const text = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return `${text} ${n === 1 ? 'bundle' : 'bundles'}`;
}

// ---------------------------------------------------------------------------
// Dates: "5 dec", "5th December 2026", "dec 5", "05/12", "05/12/2026", "yesterday", "last monday"
// ---------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const ORD = String.raw`(?:st|nd|rd|th)?`;
const YEAR = String.raw`(?:,?\s*(\d{4}))?`;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NOT_AFTER_DAY = String.raw`(?!\s*(?:${BUNDLE_WORD}|k|thousand|lakhs?|lacs?|crores?)(?![\p{L}]))`;

const pad = (n) => String(n).padStart(2, '0');
const monthIndex = (word) => MONTHS.indexOf(word.slice(0, 3).toLowerCase());

/** A date with no year is the latest one that is not after today. */
function buildDate(day, month0, year, today) {
  if (year !== undefined) {
    let y = Number(year);
    if (y < 100) y += 2000;
    const s = `${y}-${pad(month0 + 1)}-${pad(day)}`;
    return isValidDate(s) ? s : null;
  }
  const thisYear = Number(today.slice(0, 4));
  for (const y of [thisYear, thisYear - 1]) {
    const s = `${y}-${pad(month0 + 1)}-${pad(day)}`;
    if (isValidDate(s) && s <= today) return s;
  }
  return null;
}

function dayOfWeek(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const DATE_RULES = [
  {
    re: /(?<![\p{L}])day\s+before\s+yesterday(?![\p{L}])/iu,
    date: (m, today) => addDays(today, -2),
  },
  { re: /(?<![\p{L}])(?:yesterday|last\s+night)(?![\p{L}])/iu, date: (m, today) => addDays(today, -1) },
  { re: /(?<![\p{L}])(?:today|this\s+morning|tonight)(?![\p{L}])/iu, date: (m, today) => today },
  {
    // 05/12, 5-12-2026, 05.12.2026 (a dot needs the year, so "2.5" stays a number)
    re: /(?<![\p{N}.,])(\d{1,2})(?:([/-])(\d{1,2})(?:\2(\d{2}|\d{4}))?|\.(\d{1,2})\.(\d{2}|\d{4}))(?![\p{N}])/u,
    date: (m, today) => {
      const month = Number(m[3] ?? m[5]);
      if (month < 1 || month > 12) return null;
      return buildDate(Number(m[1]), month - 1, m[4] ?? m[6], today);
    },
  },
  {
    // 5 dec, 5th of December 2026
    re: new RegExp(String.raw`(?<![\p{N}.,])(\d{1,2})${ORD}\s*(?:of\s+)?${MONTH}(?![\p{L}])${YEAR}`, 'iu'),
    date: (m, today) => buildDate(Number(m[1]), monthIndex(m[2]), m[3], today),
  },
  {
    // dec 5, December 5th, 2026
    re: new RegExp(String.raw`(?<![\p{L}])${MONTH}\s+(\d{1,2})${ORD}(?![\p{N}])${NOT_AFTER_DAY}${YEAR}`, 'iu'),
    date: (m, today) => buildDate(Number(m[2]), monthIndex(m[1]), m[3], today),
  },
  {
    // last monday, on friday
    re: new RegExp(String.raw`(?<![\p{L}])(last\s+|this\s+)?(${WEEKDAYS.join('|')}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?![\p{L}])`, 'iu'),
    date: (m, today) => {
      const name = m[2].toLowerCase();
      const target = WEEKDAYS.findIndex((w) => w.startsWith(name.slice(0, 3)));
      let back = (dayOfWeek(today) - target + 7) % 7;
      if (back === 0 && m[1] && m[1].trim().toLowerCase() === 'last') back = 7;
      return addDays(today, -back);
    },
  },
  {
    // "on the 5th": a day of this month (or last month, if that day is still to come)
    re: /(?<![\p{L}\p{N}])(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?![\p{L}\p{N}])/iu,
    date: (m, today) => {
      const day = Number(m[1]);
      const [y, mo] = today.split('-').map(Number);
      const here = `${y}-${pad(mo)}-${pad(day)}`;
      if (isValidDate(here) && here <= today) return here;
      const prev = mo === 1 ? `${y - 1}-12-${pad(day)}` : `${y}-${pad(mo - 1)}-${pad(day)}`;
      return isValidDate(prev) ? prev : null;
    },
  },
];

/** The first date in the text: { date, start, end } or null. A date written but invalid gives date: null. */
export function findDate(text, today) {
  for (const rule of DATE_RULES) {
    const m = text.match(rule.re);
    if (m) return { date: rule.date(m, today), start: m.index, end: m.index + m[0].length };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Counts and amounts
// ---------------------------------------------------------------------------

// Hindi fractions people say for bundles: dedh (1½), dhai (2½), aadha (½), sawa (1¼), paune (¾).
const FRACTION_WORDS = { dedh: 1.5, dhai: 2.5, dhaai: 2.5, adha: 0.5, aadha: 0.5, aadhi: 0.5, sawa: 1.25, paune: 0.75 };
const COUNT_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])(?:(\d+(?:\.\d+)?)(?:\s+and\s+a\s+half)?|(a|an|one|half(?:\s+a)?|${Object.keys(FRACTION_WORDS).join('|')}))\s*(?:x\s*)?${BUNDLE_WORD}(?![\p{L}])`,
  'iu',
);
const COUNT_AFTER_RE = new RegExp(String.raw`${BUNDLE_WORD}\s*(?:[:x=-]\s*)?(\d+(?:\.\d+)?)(?![\p{N}]|\s*(?:k|thousand|lakhs?|lacs?|l|crores?|cr)(?![\p{L}]))`, 'iu');
const AMOUNT_RE = /(?<![\p{L}\p{N}.,])(₹|rs\.?|inr|rupees?)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|crores?|cr)?(?![\p{L}])(\s*(?:₹|rs\.?|inr|rupees?|\/-))?/giu;
const SCALE = { k: 1e3, thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, l: 1e5, crore: 1e7, crores: 1e7, cr: 1e7 };

function countFrom(m) {
  if (m[1] !== undefined) return Number(m[1]) + (/and\s+a\s+half/i.test(m[0]) ? 0.5 : 0);
  const w = m[2].toLowerCase();
  if (w === 'a' || w === 'an' || w === 'one') return 1;
  if (w.startsWith('half')) return 0.5;
  return FRACTION_WORDS[w];
}

/** Rupee amounts in the text, in order, with "1 lakh 50 thousand" joined into one. */
function findAmounts(text) {
  const out = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const [, prefix, raw, scale, suffix] = m;
    let value = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0) continue;
    if (scale) value *= SCALE[scale.toLowerCase()];
    const item = { value, start: m.index, end: m.index + m[0].length, scaled: Boolean(scale), currency: Boolean(prefix || suffix) };
    const last = out[out.length - 1];
    const joinable = last && last.value >= 1e5 && value >= 1e3 && value < last.value
      && last.value % 10 ** String(Math.round(value)).length === 0;
    if (joinable && /^\s*(?:and\s+)?$/i.test(text.slice(last.end, item.start))) {
      last.value += value;
      last.end = item.end;
      continue;
    }
    out.push(item);
  }
  return out;
}

const FILLERS = new RegExp(String.raw`(?<![\p{L}])(?:i|we|have|has|just|took|take|taken|taking|withdrew|withdrawn|withdraw|withdrawal|removed|remove|got|get|out|cash|of|worth|total|totalling|totaling|amount|nikala|nikale|nikali|liya|liye|li|${BUNDLE_WORD}|₹|rs\.?|inr|rupees?)(?![\p{L}])`, 'giu');
const EDGE = /^(?:on|of|for|from|and|the|a|an|at|in|to|-|–|:|,|\.)(?![\p{L}])\s*|\s*(?<![\p{L}])(?:on|of|for|from|and|the|a|an|at|in|to|-|–|:|,|\.)$/iu;

function cleanNote(text) {
  let s = text.replace(FILLERS, ' ').replace(/\s+/g, ' ').trim();
  for (let k = 0; k < 6; k += 1) {
    const next = s.replace(EDGE, '').trim();
    if (next === s) break;
    s = next;
  }
  if (!/[\p{L}]{2,}/u.test(s)) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function cut(text, spans) {
  let out = '';
  let pos = 0;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    out += `${text.slice(pos, a)} `;
    pos = Math.max(pos, b);
  }
  return out + text.slice(pos);
}

// "2 lakh", "1.5 lakh", "50k": digits with a scale word become plain rupees before number words
// are read, so "2 lakh fifty thousand" is 250000 and not 1 lakh plus 50000.
const DIGIT_SCALE_RE = /(?<![\p{L}\p{N}.,])(\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|crores?|cr)(?![\p{L}])/giu;
const FRACTION_SCALE_RE = new RegExp(String.raw`(?<![\p{L}])(${Object.keys(FRACTION_WORDS).join('|')})\s+(thousand|lakhs?|lacs?|crores?)(?![\p{L}])`, 'giu');
const scaleDigits = (s) => s
  .replace(FRACTION_SCALE_RE, (m, w, scale) => String(Math.round(FRACTION_WORDS[w.toLowerCase()] * SCALE[scale.toLowerCase()])))
  .replace(DIGIT_SCALE_RE, (m, n, scale) => String(Math.round(Number(n) * SCALE[scale.toLowerCase()])));

/**
 * parseBundleNote(text, today) → { bundles, count, amount_paise, withdrawn_on, date_found, note, mismatch }.
 * bundles and amount_paise are null when the note names neither. A count and an amount that
 * disagree keep the amount, with mismatch: true. "3 bundles of 50k each" is 3 bundles.
 */
export function parseBundleNote(input, today) {
  let text = scaleDigits(wordsToDigits(scaleDigits(normalizeText(input)))).replace(/\s+/g, ' ');

  const found = findDate(text, today);
  let withdrawnOn = today;
  if (found) {
    withdrawnOn = found.date;
    text = cut(text, [[found.start, found.end]]).replace(/\s+/g, ' ');
  }

  let count = null;
  let countSpan = null;
  const c = text.match(COUNT_RE);
  if (c) {
    count = countFrom(c);
    countSpan = [c.index, c.index + c[0].length];
  } else {
    const after = text.match(COUNT_AFTER_RE);
    if (after && Number(after[1]) < COUNT_BELOW) {
      count = Number(after[1]);
      countSpan = [after.index, after.index + after[0].length];
    }
  }
  const rest = countSpan ? cut(text, [countSpan]) : text;
  const amounts = findAmounts(rest);
  const spans = [];
  let amountPaise = null;
  const money = amounts.filter((a) => a.scaled || a.currency || a.value >= COUNT_BELOW);
  if (money.length) {
    const best = money.reduce((x, y) => (y.value > x.value ? y : x));
    amountPaise = Math.round(best.value * 100);
    spans.push(...money.map((a) => [a.start, a.end]));
  } else if (count === null) {
    const bare = amounts.find((a) => a.value < COUNT_BELOW);
    if (bare) {
      count = bare.value;
      spans.push([bare.start, bare.end]);
    }
  }

  let mismatch = false;
  if (count !== null && amountPaise !== null) {
    // "3 bundles of 50k each": the amount is the size of one bundle.
    if (amountPaise === BUNDLE_PAISE && count !== 1) amountPaise = bundlesToPaise(count);
    else mismatch = bundlesToPaise(count) !== amountPaise;
  } else if (count !== null) {
    amountPaise = bundlesToPaise(count);
  }
  if (amountPaise !== null && amountPaise <= 0) amountPaise = null;

  const note = cleanNote(cut(rest, spans).replace(/(?<![\p{L}])each(?![\p{L}])/giu, ' ')).slice(0, LIMITS.DESCRIPTION_MAX);
  return {
    bundles: amountPaise !== null ? paiseToBundles(amountPaise) : null,
    count,
    amount_paise: amountPaise,
    withdrawn_on: withdrawnOn,
    date_found: Boolean(found),
    note,
    mismatch,
  };
}

const present = (v) => v !== undefined && v !== null && v !== '';

/** A real calendar date from MIN_DATE up to today. Cash already taken out cannot be in the future. */
export function isAllowedBundleDate(value, today) {
  return isValidDate(value) && value >= LIMITS.MIN_DATE && value <= today;
}

/**
 * resolveBundle({ text, amount_paise, bundles, withdrawn_on, note, today }): the one place a
 * bundle draft becomes stored fields. Explicit fields win over the text.
 * Returns { ok, fields, parsed } or { ok: false, code, field, message, fields, parsed }.
 */
export function resolveBundle(input = {}) {
  const today = input.today;
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, LIMITS.TEXT_MAX) : '';
  const parsed = text ? parseBundleNote(text, today) : null;
  let code = null;
  const fail = (c) => { if (!code) code = c; };

  let amountPaise = null;
  if (Number.isSafeInteger(input.amount_paise) && input.amount_paise > 0) amountPaise = input.amount_paise;
  else if (typeof input.bundles === 'number' && Number.isFinite(input.bundles) && input.bundles > 0) {
    amountPaise = input.bundles <= MAX_BUNDLES ? bundlesToPaise(input.bundles) : LIMITS.AMOUNT_MAX_PAISE + 1;
  } else if (parsed && parsed.amount_paise !== null) amountPaise = parsed.amount_paise;
  if (amountPaise === null || amountPaise <= 0) fail('bundle_amount_missing');
  else if (amountPaise > LIMITS.AMOUNT_MAX_PAISE) fail('amount_too_large');

  let withdrawnOn;
  if (present(input.withdrawn_on)) {
    withdrawnOn = isAllowedBundleDate(input.withdrawn_on, today) ? input.withdrawn_on : null;
  } else {
    withdrawnOn = parsed ? parsed.withdrawn_on : today;
    if (withdrawnOn && !isAllowedBundleDate(withdrawnOn, today)) withdrawnOn = null;
  }
  if (!withdrawnOn) fail('invalid_date');

  const note = typeof input.note === 'string'
    ? input.note.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, LIMITS.DESCRIPTION_MAX)
    : (parsed ? parsed.note : '');

  const fields = {
    amount_paise: amountPaise,
    bundles: amountPaise ? paiseToBundles(amountPaise) : null,
    withdrawn_on: withdrawnOn,
    note: note || '',
    raw_text: text || null,
  };
  if (!code) return { ok: true, fields, parsed };
  return { ok: false, code, field: BUNDLE_ERRORS[code].field, message: BUNDLE_ERRORS[code].message, fields, parsed };
}

/** Totals for a list of bundle rows: { count, amount_paise, bundles, by_user, by_month }. */
export function summarizeBundles(rows) {
  const byUser = {};
  const byMonth = {};
  let total = 0;
  for (const r of rows) {
    total += r.amount_paise;
    byUser[r.user_name] = (byUser[r.user_name] || 0) + r.amount_paise;
    const m = r.withdrawn_on.slice(0, 7);
    byMonth[m] = (byMonth[m] || 0) + r.amount_paise;
  }
  return { count: rows.length, amount_paise: total, bundles: paiseToBundles(total), by_user: byUser, by_month: byMonth };
}
