// IST-safe date maths. A date is always a 'YYYY-MM-DD' string. All maths goes through Date.UTC and
// getUTC*, and a date string is formatted with timeZone 'UTC'. Only istToday and istTimestamp use
// Asia/Kolkata, so the answer is the same whatever the phone's own clock and time zone say.

export const APP_TIME_ZONE = 'Asia/Kolkata';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const TODAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

function partsToDate(parts) {
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Today in Asia/Kolkata. */
export function istToday(now = new Date()) {
  return partsToDate(TODAY_FMT.formatToParts(now));
}

function toUtc(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms) {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${String(y).padStart(4, '0')}-${m}-${d}`;
}

/** True only for a real calendar date written as YYYY-MM-DD. */
export function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDays(s, n) {
  return fromUtc(toUtc(s) + n * DAY_MS);
}

/** Whole days from a to b. */
export function diffDays(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

function daysInMonth(y, m0) {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
}

/** Same day in the target month, clamped to its last day. */
export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ty = Math.floor(total / 12);
  const tm = total - ty * 12;
  const day = Math.min(d, daysInMonth(ty, tm));
  return fromUtc(Date.UTC(ty, tm, day));
}

/** Monday of the week that holds s. */
function weekStart(s) {
  const dow = new Date(toUtc(s)).getUTCDay(); // 0 Sunday
  return addDays(s, -((dow + 6) % 7));
}

/** Day: that date. Week: Monday to Sunday. Month: first to last day. */
export function rangeFor(view, anchor) {
  if (view === 'week') {
    const start = weekStart(anchor);
    return { start, end: addDays(start, 6) };
  }
  if (view === 'month') {
    const [y, m] = anchor.split('-').map(Number);
    const start = `${anchor.slice(0, 7)}-01`;
    return { start, end: fromUtc(Date.UTC(y, m - 1, daysInMonth(y, m - 1))) };
  }
  return { start: anchor, end: anchor };
}

/** Moves the anchor by one day, seven days or one month. */
export function shiftAnchor(view, anchor, dir) {
  if (view === 'week') return addDays(anchor, 7 * dir);
  if (view === 'month') return addMonths(anchor, dir);
  return addDays(anchor, dir);
}

/** Every date in the range, inclusive. */
export function eachDay(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 0 before the range, its length after it, else days from its start to today inclusive. */
export function elapsedDays(range, today) {
  if (today < range.start) return 0;
  const length = diffDays(range.start, range.end) + 1;
  if (today > range.end) return length;
  return diffDays(range.start, today) + 1;
}

/**
 * The period before `range` as { start, end, cut }, or null when `range` starts after today.
 * Day: the day before. Week: the seven days before. Month: the calendar month before.
 * `cut` is set only while today lies inside `range` and before its last day.
 */
export function comparisonRange(view, range, today) {
  if (range.start > today) return null;
  let start;
  let end;
  if (view === 'month') {
    start = addMonths(range.start, -1);
    end = addDays(range.start, -1);
  } else if (view === 'week') {
    start = addDays(range.start, -7);
    end = addDays(range.start, -1);
  } else {
    start = addDays(range.start, -1);
    end = start;
  }
  let cut = null;
  if (today >= range.start && today < range.end) {
    const candidate = addDays(start, elapsedDays(range, today) - 1);
    cut = candidate < end ? candidate : null;
  }
  return { start, end, cut };
}

const fmt = (options) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...options });
const STYLES = {
  short:   fmt({ day: 'numeric', month: 'short' }),
  day:     fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
  long:    fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
  month:   fmt({ month: 'long', year: 'numeric' }),
  heading: fmt({ weekday: 'long', day: 'numeric', month: 'short' }),
  weekday: fmt({ weekday: 'short' }),
};

/**
 * short "7 Dec", day "Mon, 7 Dec", long "Mon, 7 Dec, 2026", month "December 2026",
 * heading "Monday, 7 Dec", weekday "Mon", ddmmyyyy "07/12/2026".
 */
export function formatDate(s, style = 'short') {
  if (!isValidDate(s)) return '';
  if (style === 'ddmmyyyy') return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
  const formatter = STYLES[style] || STYLES.short;
  return formatter.format(new Date(toUtc(s)));
}

/** "Today", "Yesterday", else the heading style. */
export function friendlyDay(s, today) {
  if (s === today) return 'Today';
  if (s === addDays(today, -1)) return 'Yesterday';
  return formatDate(s, 'heading');
}

const STAMP = new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIME_ZONE, day: '2-digit', month: '2-digit',
  year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** A stored UTC timestamp in IST: "07/12/2026 00:15", or "2026-12-07 00:15" in the iso style. */
export function istTimestamp(iso, style = 'default') {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const parts = STAMP.formatToParts(dt);
  const get = (type) => parts.find((p) => p.type === type).value;
  const hour = get('hour') === '24' ? '00' : get('hour');
  if (style === 'iso') return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}`;
  return `${get('day')}/${get('month')}/${get('year')} ${hour}:${get('minute')}`;
}
