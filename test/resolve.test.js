// Check 4: resolveExpense, the one place a draft becomes stored fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveExpense } from '../public/shared/resolve.js';

const today = '2026-12-07';
const resolve = (input) => resolveExpense({ today, ...input });

test('a missing amount fails but still resolves everything else', () => {
  const r = resolve({ text: 'Swiggy dinner' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'amount_missing');
  assert.equal(r.field, 'amount_paise');
  assert.equal(r.fields.description, 'Swiggy dinner');
  assert.equal(r.fields.category, 'Dining Out');
  assert.equal(r.fields.expense_date, '2026-12-07');
  assert.equal(r.fields.amount_paise, null);
});

test('text with a relative date', () => {
  const r = resolve({ text: 'yesterday uber 220' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.fields, {
    description: 'Uber', amount_paise: 22000, category: 'Transport & Fuel', is_auto_categorized: 1,
    expense_date: '2026-12-06', raw_text: 'yesterday uber 220',
  });
});

test('an amount from the caller picks which number leaves the description', () => {
  const r = resolve({ text: 'Dolo 650 30', amount_paise: 65000 });
  assert.equal(r.ok, true);
  assert.equal(r.fields.amount_paise, 65000);
  assert.equal(r.fields.description, 'Dolo 30');
});

test('an explicit description is tidied, never rewritten', () => {
  const r = resolve({ description: '  Paid   the maid ', amount_paise: 50000 });
  assert.equal(r.ok, true);
  assert.equal(r.fields.description, 'Paid the maid');
  assert.equal(r.fields.raw_text, null);
});

test('a chosen category is not auto', () => {
  const r = resolve({ text: 'chai 20', category: 'groceries' });
  assert.equal(r.ok, true);
  assert.equal(r.fields.category, 'Groceries');
  assert.equal(r.fields.is_auto_categorized, 0);
});

test('large amounts need a confirmation and have a ceiling', () => {
  const big = resolve({ text: 'car 150000' });
  assert.equal(big.ok, false);
  assert.equal(big.code, 'amount_needs_confirmation');
  assert.equal(big.fields.amount_paise, 15000000);
  assert.equal(resolve({ text: 'car 150000', confirm_large: true }).ok, true);
  assert.equal(resolve({ amount_paise: 10000000, description: 'TV' }).ok, true);
  assert.equal(resolve({ amount_paise: 1000000001, description: 'x', confirm_large: true }).code, 'amount_too_large');
});

test('category and date rules', () => {
  const cat = resolve({ text: 'chai 20', category: 'Snacks' });
  assert.equal(cat.code, 'invalid_category');
  assert.equal(cat.field, 'category');
  assert.equal(resolve({ text: 'chai 20', expense_date: '2026-12-08' }).ok, true);
  for (const date of ['2026-12-09', '2019-12-31']) {
    const r = resolve({ text: 'chai 20', expense_date: date });
    assert.equal(r.code, 'invalid_date');
    assert.equal(r.field, 'expense_date');
  }
});

test('a description falls back to the category, or "Expense"', () => {
  const plain = resolve({ amount_paise: 12000 });
  assert.equal(plain.ok, true);
  assert.equal(plain.fields.description, 'Expense');
  assert.equal(plain.fields.category, 'Other');
  assert.equal(resolve({ amount_paise: 12000, category: 'Groceries' }).fields.description, 'Groceries');
});

test('a trailing "done" leaves the description', () => {
  const r = resolve({ text: 'Swiggy 480 done' });
  assert.equal(r.ok, true);
  assert.equal(r.fields.amount_paise, 48000);
  assert.equal(r.fields.description, 'Swiggy');
});

test('the first failure wins and unresolved values are null', () => {
  const r = resolve({ text: 'chai', category: 'Snacks', expense_date: '2026-02-30' });
  assert.equal(r.code, 'amount_missing');
  assert.equal(r.fields.category, null);
  assert.equal(r.fields.expense_date, null);
});
