// Check 4: CSV export, on the fixture it shares with the summary test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvFileName, toCsv } from '../public/shared/csv.js';
import { rows } from './fixtures.js';

test('toCsv matches the export file byte for byte', () => {
  const file = '\uFEFF'
    + '"Date","Spent by","Description","Category","Auto-categorized","Amount (INR)","Note","Logged at (IST)"\r\n'
    + '"2026-12-01","Husband","\'=HYPERLINK(""http://x"",""rent"")","Home & Rent","no","25000.00","","2026-12-07 00:15"\r\n'
    + '"2026-12-01","Wife","\'-5 discount chai","Dining Out","yes","20.00","\'+91 chai 20","2026-12-01 08:30"\r\n'
    + '"2026-12-03","Wife","Zepto, ""big"" order","Groceries","yes","1250.50","zepto 1250.50\nsecond line","2026-12-03 10:40"\r\n';
  assert.equal(toCsv(rows), file);
});

test('csvFileName', () => {
  assert.equal(csvFileName('2026-12-01', '2026-12-31'), 'miyabiwi-expenses_2026-12-01_to_2026-12-31.csv');
});
