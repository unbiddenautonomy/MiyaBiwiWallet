// Check 4: money helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, formatMoneyCompact, parseAmountInput, toPaise } from '../public/shared/money.js';

test('formatMoney prints whole rupees or exactly two decimals', () => {
  assert.deepEqual([0, 5, 48000, 185050, 2500000, 15000000].map(formatMoney),
    ['₹0', '₹0.05', '₹480', '₹1,850.50', '₹25,000', '₹1,50,000']);
});

test('formatMoneyCompact uses K, L and Cr with one decimal at most', () => {
  assert.deepEqual([95000, 150000, 2500000, 15000000, 1000000000].map(formatMoneyCompact),
    ['₹950', '₹1.5K', '₹25K', '₹1.5L', '₹1Cr']);
});

test('parseAmountInput accepts plain rupee amounts only', () => {
  assert.deepEqual(['480', '₹1,250.50', ' 1 250 '].map(parseAmountInput), [48000, 125050, 125000]);
  for (const bad of ['12.345', '1e3', '0x10', '-5', '.5', '0', '', '1234567890']) {
    assert.equal(parseAmountInput(bad), null, bad);
  }
});

test('toPaise rounds to whole paise', () => {
  assert.deepEqual([1250.5, 19.99, 0.07].map(toPaise), [125050, 1999, 7]);
});
