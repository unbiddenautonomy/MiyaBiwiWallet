// CSV export: UTF-8 with a byte order mark (so Excel shows ₹ and Indian text), CRLF line ends,
// every field quoted, and text that could run as a spreadsheet formula defused.

import { istTimestamp } from './dates.js';

const HEADER = ['Date', 'Spent by', 'Description', 'Category', 'Auto-categorized', 'Amount (INR)', 'Note', 'Logged at (IST)'];

const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const guard = (value) => {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

export function toCsv(rows) {
  const sorted = [...(rows || [])].sort((a, b) => {
    if (a.expense_date !== b.expense_date) return a.expense_date < b.expense_date ? -1 : 1;
    return (a.id || 0) - (b.id || 0);
  });
  const lines = [HEADER.map(quote).join(',')];
  for (const r of sorted) {
    lines.push([
      r.expense_date,
      r.user_name,
      guard(r.description),
      r.category,
      r.is_auto_categorized === true || r.is_auto_categorized === 1 ? 'yes' : 'no',
      (r.amount_paise / 100).toFixed(2),
      r.raw_text ? guard(r.raw_text) : '',
      istTimestamp(r.created_at, 'iso'),
    ].map(quote).join(','));
  }
  return `\uFEFF${lines.map((line) => `${line}\r\n`).join('')}`;
}

export function csvFileName(start, end) {
  return `miyabiwi-expenses_${start}_to_${end}.csv`;
}
