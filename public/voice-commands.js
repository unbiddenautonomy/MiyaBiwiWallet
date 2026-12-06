// Spoken commands for voice dictation.
//   "full stop" / "fullstop"            -> "."
//   "comma"                             -> ","
//   "hyphen"                            -> "-"  (joins the words either side: "coca hyphen cola" -> "coca-cola")
//   "done" / "end note" said at the end -> finish dictation
// Pure functions so they can be unit-tested in Node and used by the page.

const END_COMMAND = /(?:^|\s)(?:done|end[\s-]*note)[\s.,!?]*$/i;
const FULL_STOP = /\s*(?<![\p{L}\p{N}])full[\s-]*stop(?![\p{L}\p{N}])[\s.]*/giu;
const COMMA = /\s*(?<![\p{L}\p{N}])comma(?![\p{L}\p{N}])[\s,]*/giu;
const HYPHEN = /\s*(?<![\p{L}\p{N}])hyphen(?![\p{L}\p{N}])\s*/giu;

/**
 * Apply spoken punctuation and detect the end command.
 * Returns { text, ended } where text has commands applied and ended is true when the
 * dictation finished with "done" or "end note".
 */
export function applyVoiceCommands(raw) {
  let text = String(raw || '').replace(/\s+/g, ' ').trim();
  let ended = false;
  if (END_COMMAND.test(text)) {
    ended = true;
    text = text.replace(END_COMMAND, '').trim();
  }
  text = text
    .replace(FULL_STOP, '. ')
    .replace(COMMA, ', ')
    .replace(HYPHEN, '-')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/,{2,}/g, ',')
    .replace(/,\./g, '.')
    .replace(/^[.,\s-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Capitalize the first letter of each sentence after a spoken full stop.
  text = text.replace(/([.!?]\s+)(\p{Ll})/gu, (_m, sep, ch) => sep + ch.toUpperCase());
  return { text, ended };
}

/** Join dictated chunks with single spaces. */
export function joinChunks(...chunks) {
  return chunks.map((c) => String(c || '').trim()).filter(Boolean).join(' ');
}
