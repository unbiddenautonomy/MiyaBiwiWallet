-- 0005: fresh start on 1 January 2027. Hides every expense, income entry and cash bundle dated
-- before that day. Settings (savings goal) stay. Entries dated from 1 January on are kept.
-- Nothing is erased: the rows stay as soft deletes, all stamped with the one deleted_at value below
-- (midnight IST), which tells them apart from entries deleted by hand. To bring them back, run for
-- expenses, incomes and cash_bundles:
--   UPDATE <table> SET deleted_at = NULL, version = version + 1 WHERE deleted_at = '2026-12-31T18:30:00.000Z'
UPDATE expenses SET deleted_at = '2026-12-31T18:30:00.000Z', version = version + 1
 WHERE deleted_at IS NULL AND expense_date < '2027-01-01';
UPDATE incomes SET deleted_at = '2026-12-31T18:30:00.000Z', version = version + 1
 WHERE deleted_at IS NULL AND start_date < '2027-01-01';
UPDATE cash_bundles SET deleted_at = '2026-12-31T18:30:00.000Z', version = version + 1
 WHERE deleted_at IS NULL AND withdrawn_on < '2027-01-01';
