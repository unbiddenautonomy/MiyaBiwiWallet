import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyVoiceCommands, joinChunks } from '../public/voice-commands.js';
import { parseExpenseText } from '../src/parser.js';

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
