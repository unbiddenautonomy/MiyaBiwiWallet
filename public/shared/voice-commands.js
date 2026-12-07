// Spoken commands for voice dictation.
//   "full stop" / "fullstop"                  -> "."
//   "comma"                                   -> ","
//   "hyphen"                                  -> "-"  ("coca hyphen cola" -> "coca-cola")
//   "dash" between two words                  -> "-"  ("T dash shirt" -> "T-shirt", never "dash cam")
//   "done", "done done", "ok done", "okay done",
//   "end note", "endnote", "and note" at the end -> finish dictation, when it is safe to (see below)
// Pure functions so they can be unit-tested in Node and used by the page.

import { END_COMMAND, parseExpenseText } from './parser.js';

export { END_COMMAND };

// A trigger with nothing around it, said by itself after a pause.
const TRIGGER_ONLY = /^(?:(?:ok(?:ay)?\s+)?done(?:\s+done)*|(?:end|and)[\s-]*note)[\s.,!?]*$/iu;

const FULL_STOP = /\s*(?<![\p{L}\p{N}])full[\s-]*stop(?![\p{L}\p{N}])[\s.]*/giu;                 // becomes '. '
const COMMA     = /\s*(?<![\p{L}\p{N}])comma(?![\p{L}\p{N}])[\s,]*/giu;                          // becomes ', '
const HYPHEN    = /\s*(?<![\p{L}\p{N}])hyphen(?![\p{L}\p{N}])\s*/giu;                            // becomes '-'
const DASH      = /(?<=\p{L})\s+dash\s+(?=\p{L})(?!(?:cam|camera|board|cover)(?![\p{L}]))/giu;   // becomes '-'

/** NFKC, straight quotes, single spaces, trimmed. */
export function normalizeSpoken(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[‘’‚‛′ʼ]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Turns spoken punctuation into marks and capitalises each sentence after a full stop. */
export function applySpokenPunctuation(spoken) {
  let text = normalizeSpoken(spoken)
    .replace(FULL_STOP, '. ')
    .replace(COMMA, ', ')
    .replace(HYPHEN, '-')
    .replace(DASH, '-')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/,{2,}/g, ',')
    .replace(/,\./g, '.')
    .replace(/^[.,\s-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/([.!?]\s+)(\p{Ll})/gu, (_m, sep, ch) => sep + ch.toUpperCase());
  return text;
}

/**
 * Finds a trailing end command. It fires when there is nothing before it, when it was said by
 * itself after a pause (`lastChunk`), when the amount is already known, or when the words before
 * it hold an amount. Otherwise "car service done" is just words and dictation goes on.
 * Returns { ended, text }, where text drops the trigger when it fired.
 */
export function detectEndCommand(spoken, { lastChunk = '', amountKnown = false } = {}) {
  const text = normalizeSpoken(spoken);
  const match = text.match(END_COMMAND);
  if (!match) return { ended: false, text };
  const before = text.slice(0, match.index).trim();
  const fires = !before
    || TRIGGER_ONLY.test(normalizeSpoken(lastChunk))
    || amountKnown === true
    || parseExpenseText(applySpokenPunctuation(before)).amount !== null;
  return fires ? { ended: true, text: before } : { ended: false, text };
}

/** End command, then spoken punctuation. Returns { text, ended }. */
export function applyVoiceCommands(raw, options = {}) {
  const { ended, text } = detectEndCommand(raw, options);
  return { text: applySpokenPunctuation(text), ended };
}

/** Join dictated chunks with single spaces. */
export function joinChunks(...chunks) {
  return chunks.map((c) => String(c ?? '').trim()).filter(Boolean).join(' ');
}
