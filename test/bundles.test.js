import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUNDLE_PAISE, findDate, formatBundles, isBundleNote, parseBundleNote, resolveBundle, summarizeBundles,
} from '../public/shared/bundles.js';

const TODAY = '2026-12-08'; // a Tuesday
const p = (text) => parseBundleNote(text, TODAY);
const L = 10_000_000; // one lakh in paise

test('a bundle is ₹50,000', () => {
  assert.equal(BUNDLE_PAISE, 5_000_000);
});

test('bundle notes are told apart from expenses', () => {
  for (const t of ['took out 2 bundles', '3 bands', 'one bundle', 'gaddi 2', 'Bundle from locker', 'two BANDS yesterday']) {
    assert.equal(isBundleNote(t), true, t);
  }
  for (const t of ['rubber band 20', 'Swiggy dinner 480', 'hair band 50', 'watch band 900', '1 lakh on 5 Dec', 'wedding band 12000']) {
    assert.equal(isBundleNote(t), false, t);
  }
});

test('counts of bundles, in digits, words and Hindi fractions', () => {
  const cases = {
    'took out 2 bundles': 2,
    'two bands': 2,
    'a bundle': 1,
    'half a bundle': 0.5,
    '2 and a half bundles': 2.5,
    'dedh bundle': 1.5,
    'dhai bundles': 2.5,
    'bundles: 4': 4,
    'gaddi 2': 2,
    '3 bundles of 50k each': 3,
    '3': 3,
  };
  for (const [text, n] of Object.entries(cases)) {
    const r = p(text);
    assert.equal(r.bundles, n, text);
    assert.equal(r.amount_paise, n * BUNDLE_PAISE, text);
    assert.equal(r.mismatch, false, text);
  }
});

test('total amounts in digits, Indian scale words and spoken words', () => {
  const cases = {
    '1 lakh': L,
    'one lakh fifty thousand': 1.5 * L,
    'two lakh fifty thousand': 2.5 * L,
    '2 lakh 50 thousand': 2.5 * L,
    '1.5 lakh': 1.5 * L,
    'dedh lakh': 1.5 * L,
    'dhai lakh nikale': 2.5 * L,
    '150000': 1.5 * L,
    '₹1,00,000': L,
    'rs 2,50,000': 2.5 * L,
    '100k': L,
  };
  for (const [text, paise] of Object.entries(cases)) {
    assert.equal(p(text).amount_paise, paise, text);
  }
  assert.equal(p('1 lakh').bundles, 2);
  assert.equal(p('1.25 lakh').bundles, 2.5);
});

test('a count and an amount that disagree keep the amount and flag it', () => {
  const r = p('took out 3 bundles 1 lakh');
  assert.equal(r.amount_paise, L);
  assert.equal(r.bundles, 2);
  assert.equal(r.mismatch, true);
  assert.equal(p('2 bundles 1 lakh').mismatch, false);
});

test('dates: written, numeric, relative and weekdays; never in the future', () => {
  const cases = {
    'took out 2 bundles yesterday': '2026-12-07',
    'day before yesterday 1 bundle': '2026-12-06',
    '1 lakh on 5 Dec': '2026-12-05',
    'two bundles 5th december': '2026-12-05',
    '2 bundles on 3rd of Nov 2026': '2026-11-03',
    'Dec 1 2 bundles': '2026-12-01',
    'december 31 two bundles': '2025-12-31',
    'one lakh fifty thousand on 3/12': '2026-12-03',
    '₹1,00,000 on 01/12/2026': '2026-12-01',
    '1 bundle 15-11-26': '2026-11-15',
    '1 bundle 15.11.2026': '2026-11-15',
    'bundles: 4 on monday': '2026-12-07',
    'last tuesday 1 bundle': '2026-12-01',
    'tuesday 1 bundle': '2026-12-08',
    'four bundles on the 2nd': '2026-12-02',
    '1 bundle on the 20th': '2026-11-20',
    '2 bundles': TODAY,
  };
  for (const [text, date] of Object.entries(cases)) {
    assert.equal(p(text).withdrawn_on, date, text);
  }
  // "2.5 bundles" is a count, not a date.
  assert.equal(p('2.5 bundles').withdrawn_on, TODAY);
  assert.equal(p('2.5 bundles').bundles, 2.5);
  assert.equal(findDate('31/02 1 bundle', TODAY).date, null);
});

test('whatever is left becomes the note', () => {
  assert.equal(p('a bundle from locker for wedding shopping').note, 'Locker for wedding shopping');
  assert.equal(p('withdrew 1.5 lakh on 25 nov from SBI').note, 'SBI');
  assert.equal(p('took out 2 bundles yesterday').note, '');
  assert.equal(p('3 bundles of 50k each').note, '');
});

test('resolveBundle: explicit fields win and errors are clear', () => {
  const base = { text: 'took out 2 bundles yesterday for Diwali', today: TODAY };
  const r = resolveBundle(base);
  assert.equal(r.ok, true);
  assert.deepEqual(
    [r.fields.amount_paise, r.fields.bundles, r.fields.withdrawn_on, r.fields.note],
    [2 * BUNDLE_PAISE, 2, '2026-12-07', 'Diwali'],
  );
  assert.equal(resolveBundle({ ...base, bundles: 3 }).fields.amount_paise, 3 * BUNDLE_PAISE);
  assert.equal(resolveBundle({ ...base, amount_paise: 7_500_000 }).fields.bundles, 1.5);
  assert.equal(resolveBundle({ ...base, withdrawn_on: '2026-12-01' }).fields.withdrawn_on, '2026-12-01');
  assert.equal(resolveBundle({ ...base, note: '  Gold  ' }).fields.note, 'Gold');
  assert.equal(resolveBundle({ text: 'from the locker', today: TODAY }).code, 'bundle_amount_missing');
  assert.equal(resolveBundle({ ...base, withdrawn_on: '2026-12-09' }).code, 'invalid_date');
  assert.equal(resolveBundle({ ...base, bundles: 1000 }).code, 'amount_too_large');
});

test('formatting and totals', () => {
  assert.equal(formatBundles(1), '1 bundle');
  assert.equal(formatBundles(2), '2 bundles');
  assert.equal(formatBundles(0.5), '½ bundle');
  assert.equal(formatBundles(2.5), '2.5 bundles');
  const s = summarizeBundles([
    { user_name: 'Husband', amount_paise: 2 * BUNDLE_PAISE, withdrawn_on: '2026-12-01' },
    { user_name: 'Wife', amount_paise: BUNDLE_PAISE, withdrawn_on: '2026-11-20' },
  ]);
  assert.equal(s.bundles, 3);
  assert.deepEqual(s.by_month, { '2026-12': 2 * BUNDLE_PAISE, '2026-11': BUNDLE_PAISE });
  assert.deepEqual(s.by_user, { Husband: 2 * BUNDLE_PAISE, Wife: BUNDLE_PAISE });
});
