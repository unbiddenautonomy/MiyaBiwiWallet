import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES,
  categorize,
  cleanDescription,
  normalizeCategory,
  parseExpenseText,
  wordsToDigits,
} from '../src/parser.js';

const cases = [
  // [input, amount, description, category, dateOffset]
  ['Swiggy dinner 480', 480, 'Swiggy dinner', 'Dining Out', 0],
  ['Paid 1200 for petrol', 1200, 'Petrol', 'Transport & Fuel', 0],
  ['Vegetables 250', 250, 'Vegetables', 'Groceries', 0],
  ['₹1,200 electricity bill', 1200, 'Electricity bill', 'Bills & Utilities', 0],
  ['rs.350 uber', 350, 'Uber', 'Transport & Fuel', 0],
  ['2 kg onions 80', 80, '2 kg onions', 'Groceries', 0],
  ['yesterday zomato 2.5k', 2500, 'Zomato', 'Dining Out', -1],
  ['four hundred eighty for swiggy', 480, 'Swiggy', 'Dining Out', 0],
  ['Uber eats 350', 350, 'Uber eats', 'Dining Out', 0],
  ['swiggy instamart 640', 640, 'Swiggy instamart', 'Groceries', 0],
  ['amazon prime 1499', 1499, 'Amazon prime', 'Entertainment', 0],
  ['Amazon order 2300', 2300, 'Amazon order', 'Shopping', 0],
  ['Rent 25000 for flat 302', 25000, 'Rent for flat 302', 'Home & Rent', 0],
  ['Paid 500 to maid', 500, 'Maid', 'Home & Rent', 0],
  ['Netflix 649', 649, 'Netflix', 'Entertainment', 0],
  ['Apollo pharmacy medicines 320 rs', 320, 'Apollo pharmacy medicines', 'Health & Medical', 0],
  ['spent two thousand five hundred on shoes at myntra', 2500, 'Shoes at myntra', 'Shopping', 0],
  ['coffee at starbucks 10:30 am 420', 420, 'Coffee at starbucks', 'Dining Out', 0],
  ['box8 lunch 299', 299, 'Box8 lunch', 'Dining Out', 0],
  ['mobile bill 599', 599, 'Mobile bill', 'Bills & Utilities', 0],
  ['1.5 lakh security deposit', 150000, 'Security deposit', 'Home & Rent', 0],
  ['Blinkit 1,234.50', 1234.5, 'Blinkit', 'Groceries', 0],
  ['Paid hundred rupees for chai', 100, 'Chai', 'Dining Out', 0],
  ['DMart 1,20,000', 120000, 'DMart', 'Groceries', 0],
  ['day before yesterday Ola to airport 650/-', 650, 'Ola to airport', 'Transport & Fuel', -2],
  ['Doctor consultation 800 yesterday', 800, 'Doctor consultation', 'Health & Medical', -1],
  ['Zepto milk and bread 156', 156, 'Zepto milk and bread', 'Groceries', 0],
  ['Bookmyshow movie tickets 750 for 3 tickets', 750, 'Bookmyshow movie tickets for 3 tickets', 'Entertainment', 0],
  ['Jio recharge 299', 299, 'Jio recharge', 'Bills & Utilities', 0],
  ['Indane gas cylinder 950', 950, 'Indane gas cylinder', 'Bills & Utilities', 0],
  ['Bigbasket 1800', 1800, 'Bigbasket', 'Groceries', 0],
  ['Random thing 75', 75, 'Random thing', 'Other', 0],
  ['Fastag recharge 500', 500, 'Fastag recharge', 'Transport & Fuel', 0],
  ['Gym membership 3000', 3000, 'Gym membership', 'Health & Medical', 0],
  ['Urban company cleaning 1499', 1499, 'Urban company cleaning', 'Home & Rent', 0],
  ['one fifty chai and samosa', 150, 'Chai and samosa', 'Dining Out', 0],
];

for (const [input, amount, description, category, offset] of cases) {
  test(`parses "${input}"`, () => {
    const r = parseExpenseText(input);
    assert.equal(r.amount, amount, 'amount');
    assert.equal(r.description, description, 'description');
    assert.equal(r.category, category, 'category');
    assert.equal(r.date_offset_days, offset, 'date offset');
  });
}

test('returns null amount when there is no number', () => {
  const r = parseExpenseText('dinner with friends');
  assert.equal(r.amount, null);
  assert.equal(r.description, 'Dinner with friends');
  assert.equal(r.category, 'Dining Out');
});

test('empty input', () => {
  const r = parseExpenseText('   ');
  assert.equal(r.amount, null);
  assert.equal(r.description, '');
  assert.equal(r.category, 'Other');
});

test('currency-tagged number wins over a larger untagged one', () => {
  const r = parseExpenseText('Flight 6E 2045 seat 12 rs 5400');
  assert.equal(r.amount, 5400);
});

test('wordsToDigits handles Indian and colloquial forms', () => {
  assert.equal(wordsToDigits('one lakh twenty thousand'), '120000');
  assert.equal(wordsToDigits('two thousand and fifty'), '2050');
  assert.equal(wordsToDigits('twenty one'), '21');
  assert.equal(wordsToDigits('four twenty'), '420');
  assert.equal(wordsToDigits('fifty and chips'), '50 and chips');
  assert.equal(wordsToDigits('nothing here'), 'nothing here');
});

test('categorize uses word boundaries', () => {
  assert.equal(categorize('Ola cab').category, 'Transport & Fuel');
  assert.equal(categorize('Coca cola').category, 'Groceries'); // a drink, not an Ola ride
  assert.ok(!categorize('Coca cola').matched.includes('ola'), '"ola" inside "cola" must not match');
  assert.equal(categorize('Pepsicola stand').category, 'Other');
  assert.equal(categorize('Parking at mall').category, 'Transport & Fuel');
});

test('cleanDescription strips fillers and currency words', () => {
  assert.equal(cleanDescription('paid rs for the petrol'), 'Petrol');
  assert.equal(cleanDescription('  spent on   groceries  '), 'Groceries');
  assert.equal(cleanDescription(''), '');
});

test('normalizeCategory is case-insensitive and rejects unknown names', () => {
  assert.equal(normalizeCategory('dining out'), 'Dining Out');
  assert.equal(normalizeCategory('TRANSPORT & FUEL'), 'Transport & Fuel');
  assert.equal(normalizeCategory('Snacks'), null);
  assert.equal(normalizeCategory(42), null);
  assert.equal(CATEGORIES.length, 9);
});

test('digits followed by a scale word', () => {
  assert.equal(parseExpenseText('5 hundred chai').amount, 500);
  assert.equal(parseExpenseText('2 thousand for rent').amount, 2000);
  assert.equal(parseExpenseText('1.5 lakh security deposit').amount, 150000);
});

const indianCases = [
  ['Toblerone 250', 'Groceries'],
  ['Ferrero rocher 600', 'Groceries'],
  ['Pav bhaji 180', 'Dining Out'],
  ['pao bhaji 160', 'Dining Out'],
  ['Vada pav 30', 'Dining Out'],
  ['Bhindi 40', 'Groceries'],
  ['Ringan 30', 'Groceries'],
  ['Tameta dungri 80', 'Groceries'],
  ['Kothmir marcha 20', 'Groceries'],
  ['Kela 60', 'Groceries'],
  ['Keri 300', 'Groceries'],
  ['Toor dal 160', 'Groceries'],
  ['Wagh bakri tea 280', 'Groceries'],
  ['Amul butter 56', 'Groceries'],
  ['Khakhra 120', 'Groceries'],
  ['Dhokla 100', 'Dining Out'],
  ['Fafda jalebi 200', 'Dining Out'],
  ['Aloo paratha 120', 'Dining Out'],
  ['Sev tameta 140', 'Dining Out'],
  ['Kaju katli 450', 'Dining Out'],
  ['Gajar halwa 250', 'Dining Out'],
  ['Swiggy pav bhaji 220', 'Dining Out'],
  ['Silk saree 4000', 'Shopping'],
  ['Pizza slice 150', 'Dining Out'],
  ['Dawai 300', 'Health & Medical'],
  ['Dhobi 150', 'Home & Rent'],
  ['Ghar bhada 15000', 'Home & Rent'],
  ['Riksha 40', 'Transport & Fuel'],
  ['Garba pass 500', 'Entertainment'],
];

for (const [input, category] of indianCases) {
  test(`categorizes Indian item "${input}"`, () => {
    assert.equal(parseExpenseText(input).category, category);
  });
}
