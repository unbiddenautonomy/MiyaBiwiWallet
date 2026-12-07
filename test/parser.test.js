import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES,
  categorize,
  cleanDescription,
  normalizeCategory,
  PROTECTED_NUMBER_PHRASES,
  parseExpenseText,
  wordsToDigits,
} from '../public/shared/parser.js';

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

// ---------------------------------------------------------------------------
// Check 1: the parser rules of the Audit & Upgrade Blueprint.
// [input, amount, description, category, flags]. Flags assert only what they name.
// ---------------------------------------------------------------------------

const AMB = { ambiguous: true };
const CLEAR = { ambiguous: false };
const blueprintCases = [
  ['₹450 chai', 450, 'Chai', 'Dining Out'],
  ['groceries 1,250.50', 1250.5, 'Groceries', 'Groceries'],
  ['chai two fifty', 250, 'Chai', 'Dining Out'],
  ['groceries twelve fifty', 1250, 'Groceries', 'Groceries'],
  ['eleven ninety nine recharge', 1199, 'Recharge', 'Bills & Utilities'],
  ['groceries twelve fifty point five zero', 1250.5, 'Groceries', 'Groceries'],
  ['groceries 1250 point 50', 1250.5, 'Groceries', 'Groceries'],
  ['one point five lakh deposit', 150000, 'Deposit', 'Home & Rent'],
  ['five five zero petrol', 550, 'Petrol', 'Transport & Fuel'],
  ['chai ५०', 50, 'Chai', 'Dining Out'],
  ['Chai point 50', 50, 'Chai point', 'Dining Out'],
  ['Dolo 650 30', 30, 'Dolo 650', 'Health & Medical', { ambiguous: true, candidates: [650, 30] }],
  ['Paid 50 for Dolo 650', 50, 'Dolo 650', 'Health & Medical', AMB],
  ['Swiggy 480 for 2', 480, 'Swiggy for 2', 'Dining Out', AMB],
  ['Dinner 1200 for 4', 1200, 'Dinner for 4', 'Dining Out', AMB],
  ['Order 4589123 swiggy 250', 250, '4589123 swiggy', 'Dining Out', CLEAR],
  ['Sector 62 auto 40', 40, 'Sector 62 auto', 'Transport & Fuel', AMB],
  ['bus 500 ticket 45', 45, 'Bus 500 ticket', 'Transport & Fuel', AMB],
  ['Diwali 2026 sweets 800', 800, 'Diwali 2026 sweets', 'Dining Out', AMB],
  ['rent 15000 dec 2026', 15000, 'Rent dec 2026', 'Home & Rent', CLEAR],
  ['Rent 25000 for flat 302', 25000, 'Rent for flat 302', 'Home & Rent', CLEAR],
  ['2 kg onions 80', 80, '2 kg onions', 'Groceries', CLEAR],
  ['coffee at starbucks 10:30 am 420', 420, 'Coffee at starbucks', 'Dining Out', CLEAR],
  ['Flight 6E 2045 seat 12 rs 5400', 5400, 'Flight 6E 2045 seat 12', 'Transport & Fuel', CLEAR],
  ['5k run registration 800', 800, '5k run registration', 'Other', AMB],
  ['Seven eleven 120', 120, 'Seven eleven', 'Other'],
  ['Hundred feet road parking 30', 30, 'Hundred feet road parking', 'Transport & Fuel'],
  ['One plus charger 900', 900, 'One plus charger', 'Shopping'],
  ['Two wheeler service 500', 500, 'Two wheeler service', 'Other'],
  ['five star 10', 10, 'Five star', 'Other'],
  ['tea 20, biscuits 10', 30, 'Tea, biscuits', 'Groceries', { isSum: true, ambiguous: true }],
  ['milk 60 and bread 45', 105, 'Milk and bread', 'Groceries', { isSum: true, ambiguous: true }],
  ['Rs 20 tea, Rs 10 biscuit', 30, 'Tea, biscuit', 'Groceries', { isSum: true }],
  ['auto 30 metro 40', 40, 'Auto 30 metro', 'Transport & Fuel', { ambiguous: true, candidates: [30, 40], sum: 70 }],
  ['uber 230 tip 20', 20, 'Uber 230 tip', 'Transport & Fuel', { ambiguous: true, candidates: [230, 20], sum: 250 }],
  ['Swiggy dinner 4 80', 80, 'Swiggy dinner 4', 'Dining Out', { ambiguous: true, joined: 480 }],
  ['chai 2 50', 50, 'Chai 2', 'Dining Out', { ambiguous: true, joined: 250 }],
  ['chai 2:50', 250, 'Chai', 'Dining Out', AMB],
  ['chicken biryani 280', 280, 'Chicken biryani', 'Dining Out'],
  ['mango shake 80', 80, 'Mango shake', 'Dining Out'],
  ['gas 950', 950, 'Gas', 'Bills & Utilities'],
  ['gas station 500', 500, 'Gas station', 'Transport & Fuel'],
  ['maggi noodles 14', 14, 'Maggi noodles', 'Groceries'],
  ['flowers 300', 300, 'Flowers', 'Other'],
  ['burgers 250', 250, 'Burgers', 'Dining Out'],
  ['chairs 4000', 4000, 'Chairs', 'Other'],
  ['Swiggy 480 done', 480, 'Swiggy', 'Dining Out'],
  ['Swiggy dinner 480 ok done', 480, 'Swiggy dinner', 'Dining Out'],
  ['milk 60 and note', 60, 'Milk', 'Groceries'],
  ['car service done 2500', 2500, 'Car service done', 'Transport & Fuel'],
  ['car service done', null, 'Car service done', 'Transport & Fuel'],
  ['500 work done', 500, 'Work', 'Other'],
];

for (const [input, amount, description, category, flags = {}] of blueprintCases) {
  test(`blueprint parse: "${input}"`, () => {
    const r = parseExpenseText(input);
    assert.equal(r.amount, amount);
    assert.equal(r.description, description);
    assert.equal(r.category, category);
    if ('ambiguous' in flags) assert.equal(r.amount_ambiguous, flags.ambiguous);
    if ('candidates' in flags) assert.deepEqual(r.amount_candidates, flags.candidates);
    if ('sum' in flags) assert.equal(r.amount_sum, flags.sum);
    if ('joined' in flags) assert.equal(r.amount_joined, flags.joined);
    if ('isSum' in flags) assert.equal(r.amount_is_sum, flags.isSum);
  });
}

const preferCases = [
  // [input, preferAmount, amount, description]
  ['Dolo 650 30', 650, 650, 'Dolo 30'],
  ['Dolo 650 30', 30, 30, 'Dolo 650'],
  ['Dolo 650 30', 45, 30, 'Dolo 650'],
  ['Swiggy dinner 4 80', 480, 480, 'Swiggy dinner'],
  ['Swiggy dinner 4 80', 80, 80, 'Swiggy dinner 4'],
  ['auto 30 metro 40', 70, 70, 'Auto metro'],
  ['auto 30 metro 40', 30, 30, 'Auto metro 40'],
  ['auto 30 metro 30', 30, 30, 'Auto 30 metro'],
  ['tea 20, biscuits 10', 20, 20, 'Tea, biscuits 10'],
  ['chai 2:50', 250, 250, 'Chai'],
  ['Swiggy dinner 480', 500, 480, 'Swiggy dinner'],
  ['uber 230 tip 20', 250, 250, 'Uber tip'],
];

for (const [input, preferAmount, amount, description] of preferCases) {
  test(`preferAmount ${preferAmount} for "${input}"`, () => {
    const r = parseExpenseText(input, { preferAmount });
    assert.equal(r.amount, amount);
    assert.equal(r.description, description);
  });
}

test('the parse result always carries the amount fields', () => {
  const empty = parseExpenseText('');
  assert.deepEqual(
    [empty.amount_candidates, empty.amount_sum, empty.amount_joined, empty.amount_ambiguous, empty.amount_is_sum],
    [[], null, null, false, false],
  );
  const one = parseExpenseText('Swiggy dinner 480');
  assert.deepEqual(
    [one.amount_candidates, one.amount_sum, one.amount_joined, one.amount_ambiguous, one.amount_is_sum],
    [[480], null, null, false, false],
  );
});

test('protected number phrases stay words', () => {
  assert.ok(PROTECTED_NUMBER_PHRASES.includes('seven eleven'));
  assert.equal(wordsToDigits('One Plus charger'), 'One Plus charger');
  assert.equal(wordsToDigits('fifty fifty split'), 'fifty fifty split');
  assert.equal(wordsToDigits('two fifty for the four wheeler wash'), '250 for the four wheeler wash');
});

test('spoken decimals and digit runs', () => {
  assert.equal(wordsToDigits('ninety nine point nine nine'), '99.99');
  assert.equal(wordsToDigits('ten point zero five'), '10.05');
  assert.equal(wordsToDigits('two point twenty five'), '2.25');
  assert.equal(wordsToDigits('two thousand and fifty'), '2050');
  assert.equal(wordsToDigits('twenty one'), '21');
  assert.equal(wordsToDigits('Chai point 50'), 'Chai point 50');
  assert.equal(parseExpenseText('petrol ૫૦૦').amount, 500);
});
