// Check 4: IST date maths. Every assertion runs under three device time zones and must agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, addMonths, comparisonRange, diffDays, eachDay, elapsedDays, formatDate, friendlyDay,
  istTimestamp, istToday, isValidDate, rangeFor, shiftAnchor,
} from '../public/shared/dates.js';

const ZONES = ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati'];
const original = process.env.TZ;

function inEveryZone(name, fn) {
  test(name, () => {
    try {
      for (const zone of ZONES) {
        process.env.TZ = zone;
        fn(zone);
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
}

inEveryZone('istToday switches at 18:30 UTC', () => {
  assert.equal(istToday(new Date('2026-12-06T18:29:59Z')), '2026-12-06');
  assert.equal(istToday(new Date('2026-12-06T18:30:00Z')), '2026-12-07');
  assert.equal(istToday(new Date('2026-12-31T18:30:00Z')), '2027-01-01');
});

inEveryZone('isValidDate accepts only real calendar dates', () => {
  assert.deepEqual(['2026-02-30', '2028-02-29', '2026-2-3', 20261207].map(isValidDate), [false, true, false, false]);
});

inEveryZone('addDays, diffDays and addMonths', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(diffDays('2026-12-01', '2026-12-31'), 30);
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-12-31', 2), '2027-02-28');
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
});

inEveryZone('rangeFor, shiftAnchor and eachDay', () => {
  assert.deepEqual(rangeFor('week', '2026-12-13'), { start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(rangeFor('week', '2027-01-01'), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(rangeFor('month', '2028-02-10'), { start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(rangeFor('day', '2026-12-07'), { start: '2026-12-07', end: '2026-12-07' });
  assert.equal(shiftAnchor('month', '2026-01-31', 1), '2026-02-28');
  assert.equal(shiftAnchor('week', '2026-12-07', -1), '2026-11-30');
  assert.equal(shiftAnchor('day', '2026-12-31', 1), '2027-01-01');
  assert.deepEqual(eachDay('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});

inEveryZone('elapsedDays', () => {
  const today = '2026-12-07';
  assert.equal(elapsedDays(rangeFor('month', '2026-12-01'), today), 7);
  assert.equal(elapsedDays(rangeFor('month', '2026-11-01'), today), 30);
  assert.equal(elapsedDays(rangeFor('month', '2027-01-01'), today), 0);
});

inEveryZone('comparisonRange', () => {
  assert.deepEqual(comparisonRange('month', rangeFor('month', '2026-12-01'), '2026-12-07'), { start: '2026-11-01', end: '2026-11-30', cut: '2026-11-07' });
  assert.deepEqual(comparisonRange('month', rangeFor('month', '2026-12-01'), '2026-12-31'), { start: '2026-11-01', end: '2026-11-30', cut: null });
  assert.deepEqual(comparisonRange('month', rangeFor('month', '2027-03-01'), '2027-03-30'), { start: '2027-02-01', end: '2027-02-28', cut: null });
  assert.deepEqual(comparisonRange('week', rangeFor('week', '2026-12-07'), '2026-12-09'), { start: '2026-11-30', end: '2026-12-06', cut: '2026-12-02' });
  assert.deepEqual(comparisonRange('day', rangeFor('day', '2026-12-07'), '2026-12-07'), { start: '2026-12-06', end: '2026-12-06', cut: null });
  assert.equal(comparisonRange('month', rangeFor('month', '2027-01-01'), '2026-12-07'), null);
  assert.deepEqual(comparisonRange('month', rangeFor('month', '2027-03-01'), '2027-03-15'), { start: '2027-02-01', end: '2027-02-28', cut: '2027-02-15' });
  assert.equal(comparisonRange('week', rangeFor('week', '2026-12-07'), '2026-12-13').cut, null);
});

inEveryZone('formatDate styles and friendlyDay', () => {
  const styles = ['short', 'day', 'long', 'month', 'heading', 'weekday', 'ddmmyyyy'];
  assert.deepEqual(styles.map((s) => formatDate('2026-12-07', s)),
    ['7 Dec', 'Mon, 7 Dec', 'Mon, 7 Dec, 2026', 'December 2026', 'Monday, 7 Dec', 'Mon', '07/12/2026']);
  assert.equal(friendlyDay('2026-12-07', '2026-12-07'), 'Today');
  assert.equal(friendlyDay('2026-12-06', '2026-12-07'), 'Yesterday');
  assert.equal(friendlyDay('2026-12-01', '2026-12-07'), 'Tuesday, 1 Dec');
});

inEveryZone('istTimestamp', () => {
  assert.equal(istTimestamp('2026-12-06T18:45:12Z'), '07/12/2026 00:15');
  assert.equal(istTimestamp('2026-12-06T18:45:12Z', 'iso'), '2026-12-07 00:15');
});
