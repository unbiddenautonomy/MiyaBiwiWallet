import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyVoiceCommands, joinChunks } from '../public/shared/voice-commands.js';
import { parseExpenseText } from '../public/shared/parser.js';

const cases = [
  ['Swiggy dinner 480 done', 'Swiggy dinner 480', true],
  ['Swiggy dinner 480 end note', 'Swiggy dinner 480', true],
  ['Swiggy dinner 480 End Note.', 'Swiggy dinner 480', true],
  ['petrol 1200 endnote', 'petrol 1200', true],
  ['Swiggy dinner 480 full stop birthday treat done', 'Swiggy dinner 480. Birthday treat', true],
  ['vegetables 250 full stop', 'vegetables 250.', false],
  ['vegetables 250 fullstop', 'vegetables 250.', false],
  ['vegetables 250 full stop.', 'vegetables 250.', false],
  ['Swiggy dinner 480', 'Swiggy dinner 480', false],
  ['car service done 2500', 'car service done 2500', false], // "done" mid-sentence is just a word
  ['done', '', true],
  ['full stop', '', false],
  ['', '', false],
  ['milk comma bread comma eggs 240 done', 'milk, bread, eggs 240', true],
  ['coca hyphen cola 40', 'coca-cola 40', false],
  ['Swiggy dinner 480 comma', 'Swiggy dinner 480,', false],
  ['parle hyphen g biscuits 10 comma tea 20 full stop end note', 'parle-g biscuits 10, tea 20.', true],
  ['comma', '', false],
];

for (const [input, text, ended] of cases) {
  test(`voice: "${input}"`, () => {
    assert.deepEqual(applyVoiceCommands(input), { text, ended });
  });
}

test('joinChunks skips empty pieces', () => {
  assert.equal(joinChunks(' Swiggy dinner ', '', null, '480 '), 'Swiggy dinner 480');
});

test('dictated note with a full stop still parses cleanly', () => {
  const { text } = applyVoiceCommands('Swiggy dinner 480 full stop birthday treat end note');
  const r = parseExpenseText(text);
  assert.equal(r.amount, 480);
  assert.equal(r.category, 'Dining Out');
  assert.equal(r.description, 'Swiggy dinner. Birthday treat');
});

// ---------------------------------------------------------------------------
// Check 2: spoken commands of the Audit & Upgrade Blueprint. [spoken, options, text, ended]
// ---------------------------------------------------------------------------

const blueprintCases = [
  ['coca dash cola 40', {}, 'coca-cola 40', false],
  ['coca hyphen cola 40', {}, 'coca-cola 40', false],
  ['car dash cam 3000', {}, 'car dash cam 3000', false],
  ['door dash 500', {}, 'door dash 500', false],
  ['dash cam 3000', {}, 'dash cam 3000', false],
  ['T dash shirt 499', {}, 'T-shirt 499', false],
  ['bus full stop 20', {}, 'bus. 20', false],
  ['tea fullstop biscuits', {}, 'tea. Biscuits', false],
  ['Swiggy dinner 480 done', {}, 'Swiggy dinner 480', true],
  ['Swiggy 480 done done', {}, 'Swiggy 480', true],
  ['Swiggy 480 ok done', {}, 'Swiggy 480', true],
  ['Swiggy 480 okay done.', {}, 'Swiggy 480', true],
  ['petrol 1200 endnote', {}, 'petrol 1200', true],
  ['milk 60 end note', {}, 'milk 60', true],
  ['milk 60 and note', {}, 'milk 60', true],
  ['groceries twelve fifty done', {}, 'groceries twelve fifty', true],
  ['chai two fifty done', {}, 'chai two fifty', true],
  ['car service done 2500 done', {}, 'car service done 2500', true],
  ['Swiggy dinner 480 full stop birthday treat done', {}, 'Swiggy dinner 480. Birthday treat', true],
  ['milk comma bread comma eggs 240 done', {}, 'milk, bread, eggs 240', true],
  ['done', {}, '', true],
  ['end note', {}, '', true],
  ['car service done', {}, 'car service done', false],
  ['car service done', { lastChunk: 'done' }, 'car service', true],
  ['car service done', { amountKnown: true }, 'car service', true],
  ['car service done 2500', {}, 'car service done 2500', false],
  ['plumber work done', {}, 'plumber work done', false],
  ['haircut done', {}, 'haircut done', false],
  ['i am done', {}, 'i am done', false],
  ['pen and note', {}, 'pen and note', false],
  ['seven eleven done', {}, 'seven eleven done', false],
  ['work done 500', {}, 'work done 500', false],
];

for (const [spoken, options, text, ended] of blueprintCases) {
  test(`blueprint voice: "${spoken}" ${JSON.stringify(options)}`, () => {
    assert.deepEqual(applyVoiceCommands(spoken, options), { text, ended });
  });
}

test('curly quotes come back straight and the command still ends', () => {
  assert.deepEqual(applyVoiceCommands('“Swiggy” dinner 480 done'), { text: '"Swiggy" dinner 480', ended: true });
});
