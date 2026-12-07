// Money helpers. All arithmetic is in integer paise. Rupee floats exist only at the edges:
// the parser's `amount` and the legacy `amount` request field.

export function toPaise(rupees) {
  return Math.round(rupees * 100);
}

const WHOLE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const EXACT = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "₹480", "₹1,850.50": no decimals for whole rupees, otherwise exactly two. */
export function formatMoney(paise) {
  const p = Math.round(Number(paise) || 0);
  return p % 100 === 0 ? WHOLE.format(p / 100) : EXACT.format(p / 100);
}

function oneDecimal(value) {
  return String(Math.round(value * 10) / 10);
}

/**
 * Compact money for chart axis ticks only: "₹950", "₹1.5K", "₹25K", "₹1.5L", "₹1Cr".
 * Built by hand so every phone prints the same letters.
 */
export function formatMoneyCompact(paise) {
  const rupees = Math.round(Number(paise) || 0) / 100;
  const sign = rupees < 0 ? '-' : '';
  const r = Math.abs(rupees);
  if (r >= 10_000_000) return `${sign}₹${oneDecimal(r / 10_000_000)}Cr`;
  if (r >= 100_000) return `${sign}₹${oneDecimal(r / 100_000)}L`;
  if (r >= 1000) return `${sign}₹${oneDecimal(r / 1000)}K`;
  return `${sign}₹${Math.round(r)}`;
}

/** Paise from a typed amount such as "480", "₹1,250.50" or " 1 250 ", or null. */
export function parseAmountInput(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const s = String(value).replace(/[₹,\s]/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const paise = toPaise(Number(s));
  return paise > 0 ? paise : null;
}
