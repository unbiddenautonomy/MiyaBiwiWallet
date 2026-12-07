// Dictation as a pure reducer: voiceStep(state, event, ctx) returns { v, fx }.
// The page stores v, runs the effects in order and redraws the mic button. The reducer never
// touches the DOM, a timer or the recognizer, so every ending is decided here and can be tested
// without a microphone.
//
// Effects: start { session, continuous }, stop, abort, timer { name, ms }, clearTimer { name },
// clearTimers, text { value }, finish { reason, text, heard, error }.
// Timer names: start, restart, stop, max, settle, silence.

import { parseExpenseText } from './parser.js';
import { applySpokenPunctuation, detectEndCommand, joinChunks, normalizeSpoken } from './voice-commands.js';

export const VOICE = {
  MAX_LISTEN_MS: 60000,      // longest dictation, enforced by a real timer
  START_TIMEOUT_MS: 10000,   // longest wait for the recognizer to start (leaves time for a permission prompt)
  STOP_TIMEOUT_MS: 2000,     // longest wait for `end` after stop(); then the page calls abort()
  RESTART_DELAY_MS: 150,     // pause before the next session
  END_SETTLE_MS: 700,        // how long a heard trigger must stay unchanged before it stops an open session
  FIRST_SILENCE_MS: 8000,    // silence allowed before anything was heard
  SILENCE_MS: 4000,          // silence allowed once something was heard
  MAX_EMPTY_SESSIONS: 2,     // instant empty sessions in a row before giving up
  EMPTY_SESSION_MS: 1500,    // a session shorter than this that heard nothing counts as instant
  PREVIEW_THROTTLE_MS: 150,  // the page redraws the preview at most this often while words stream in
};

export function initialVoice() {
  return {
    phase: 'idle',         // idle | starting | listening | between | stopping
    session: 0,
    base: '',
    chunks: [],
    sessionFinal: '',
    interim: '',
    lastSaid: '',
    startedAt: 0,
    sessionStartedAt: 0,
    emptySessions: 0,
    endReason: null,
    error: null,
  };
}

const RECOGNIZER_EVENTS = new Set(['START_FAILED', 'ENGINE_START', 'ENGINE_RESULT', 'ENGINE_ERROR', 'ENGINE_END']);
const STOP_REASON = { MIC_TAP: 'tap', TEXT_EDITED: 'edit', PAGE_HIDDEN: 'hidden' };

/** Word-aware append: a piece that repeats the text so far and grows it replaces it. */
function addPiece(sofar, piece) {
  if (!sofar) return piece;
  if (piece === sofar || piece.startsWith(`${sofar} `)) return piece;
  return `${sofar} ${piece}`;
}

/**
 * Reads the whole result list of a session. A result is trusted when it is final and, on Android,
 * has a confidence above 0: Chrome on Android marks passing guesses as final with confidence 0.
 */
export function collectResults(results, ctx = {}) {
  let finals = '';
  let interim = '';
  let lastSaid = null;
  for (const r of results || []) {
    const t = normalizeSpoken(r && r.transcript);
    if (!t) continue;
    const trusted = r.isFinal === true && (!ctx.isAndroid || Number(r.confidence) > 0);
    if (trusted) {
      finals = addPiece(finals, t);
      interim = '';
      lastSaid = t;
    } else {
      interim = addPiece(interim, t);
    }
  }
  return { finals, interim, lastSaid };
}

function amountKnown(v, ctx) {
  return ctx.amountManual === true || parseExpenseText(v.base).amount !== null;
}

function endCommand(v, ctx, spoken) {
  return detectEndCommand(spoken, { lastChunk: v.lastSaid, amountKnown: amountKnown(v, ctx) });
}

function spokenText(v) {
  return joinChunks(v.base, applySpokenPunctuation(joinChunks(...v.chunks, v.sessionFinal, v.interim)));
}

function mergeSession(v) {
  const chunk = joinChunks(v.sessionFinal, v.interim);
  if (chunk) v.chunks = [...v.chunks, chunk];
  if (v.interim) v.lastSaid = v.interim;
  v.sessionFinal = '';
  v.interim = '';
  return chunk;
}

function startSession(v, fx, ctx, now) {
  v.session += 1;
  v.phase = 'starting';
  v.sessionStartedAt = now;
  v.sessionFinal = '';
  v.interim = '';
  v.endReason = null;
  v.error = null;
  fx.push({ type: 'start', session: v.session, continuous: !ctx.autoRestart });
  fx.push({ type: 'timer', name: 'start', ms: VOICE.START_TIMEOUT_MS });
}

function stop(v, fx, reason) {
  v.phase = 'stopping';
  v.endReason = reason;
  fx.push({ type: 'clearTimer', name: 'settle' }, { type: 'clearTimer', name: 'silence' });
  fx.push({ type: 'stop' });
  fx.push({ type: 'timer', name: 'stop', ms: VOICE.STOP_TIMEOUT_MS });
}

function finish(v, fx, ctx, reason, error = null) {
  const spoken = joinChunks(...v.chunks);
  const cmd = endCommand(v, ctx, spoken);
  let finalReason = reason;
  if (cmd.ended && (reason === 'silence' || reason === 'tap' || reason === 'timeout')) finalReason = 'command';
  const text = joinChunks(v.base, applySpokenPunctuation(cmd.ended ? cmd.text : spoken));
  const heard = v.chunks.length > 0;
  const session = v.session;
  Object.assign(v, initialVoice(), { session });
  fx.push({ type: 'clearTimers' });
  fx.push({ type: 'finish', reason: finalReason, text, heard, error: finalReason === 'error' ? error : null });
}

function abortAndFinish(v, fx, ctx, reason, error = null) {
  mergeSession(v);
  fx.push({ type: 'abort' });
  finish(v, fx, ctx, reason, error);
}

function sessionEnded(v, fx, ctx, now) {
  const chunk = mergeSession(v);
  if (v.error && v.error !== 'no-speech') return finish(v, fx, ctx, 'error', v.error);
  if (endCommand(v, ctx, joinChunks(...v.chunks)).ended) return finish(v, fx, ctx, 'command');
  if (now - v.startedAt >= VOICE.MAX_LISTEN_MS) return finish(v, fx, ctx, 'timeout');
  if (!ctx.autoRestart) return finish(v, fx, ctx, 'silence');
  if (!chunk) {
    if (v.error === 'no-speech' || now - v.sessionStartedAt >= VOICE.EMPTY_SESSION_MS) return finish(v, fx, ctx, 'silence');
    v.emptySessions += 1;
    if (v.emptySessions >= VOICE.MAX_EMPTY_SESSIONS) return finish(v, fx, ctx, 'error', 'stalled');
  } else {
    v.emptySessions = 0;
  }
  v.phase = 'between';
  v.error = null;
  fx.push({ type: 'clearTimer', name: 'start' }, { type: 'clearTimer', name: 'silence' }, { type: 'clearTimer', name: 'settle' });
  fx.push({ type: 'timer', name: 'restart', ms: VOICE.RESTART_DELAY_MS });
  return undefined;
}

function onResult(v, fx, ctx, event) {
  const fromStarting = v.phase === 'starting';
  const { finals, interim, lastSaid } = collectResults(event.results, ctx);
  v.sessionFinal = finals;
  v.interim = interim;
  if (lastSaid !== null) v.lastSaid = lastSaid;
  if (v.endReason !== 'edit') fx.push({ type: 'text', value: spokenText(v) });
  if (fromStarting) {
    v.phase = 'listening';
    fx.push({ type: 'clearTimer', name: 'start' });
  }
  if (v.phase !== 'listening') return;
  fx.push({ type: 'timer', name: 'silence', ms: VOICE.SILENCE_MS });
  const settle = finals && !interim && endCommand(v, ctx, joinChunks(...v.chunks, finals)).ended;
  fx.push(settle ? { type: 'timer', name: 'settle', ms: VOICE.END_SETTLE_MS } : { type: 'clearTimer', name: 'settle' });
}

/**
 * ctx: { isAndroid, autoRestart, amountManual }. Every event carries `now`; recognizer events
 * also carry `session`, and one from an older session is ignored.
 */
export function voiceStep(state, event, ctx = {}) {
  const v = { ...state, chunks: [...state.chunks] };
  const fx = [];
  const now = event.now ?? 0;
  const type = event.type;
  const unchanged = () => ({ v: state, fx: [] });

  if (RECOGNIZER_EVENTS.has(type) && event.session !== state.session) return unchanged();

  switch (v.phase) {
    case 'idle':
      if (type !== 'MIC_TAP') return unchanged();
      Object.assign(v, initialVoice(), { session: state.session });
      v.base = String(event.base ?? '').trim();
      v.startedAt = now;
      startSession(v, fx, ctx, now);
      fx.push({ type: 'timer', name: 'max', ms: VOICE.MAX_LISTEN_MS });
      break;

    case 'starting':
      if (type === 'ENGINE_START') {
        v.phase = 'listening';
        v.sessionStartedAt = now;
        fx.push({ type: 'clearTimer', name: 'start' });
        fx.push({ type: 'timer', name: 'silence', ms: v.chunks.length ? VOICE.SILENCE_MS : VOICE.FIRST_SILENCE_MS });
      } else if (type === 'START_FAILED') {
        abortAndFinish(v, fx, ctx, 'error', 'start-failed');
      } else if (type === 'TIMER' && event.name === 'start') {
        abortAndFinish(v, fx, ctx, 'error', 'start-timeout');
      } else if (STOP_REASON[type]) {
        abortAndFinish(v, fx, ctx, STOP_REASON[type]);
      } else if (type === 'TIMER' && event.name === 'max') {
        abortAndFinish(v, fx, ctx, 'timeout');
      } else if (type === 'ENGINE_RESULT') {
        onResult(v, fx, ctx, event);
      } else if (type === 'ENGINE_ERROR') {
        if (!(event.error === 'no-speech' && v.error)) v.error = event.error;
      } else if (type === 'ENGINE_END') {
        sessionEnded(v, fx, ctx, now);
      } else return unchanged();
      break;

    case 'listening':
      if (type === 'ENGINE_RESULT') onResult(v, fx, ctx, event);
      else if (type === 'ENGINE_ERROR') {
        if (!(event.error === 'no-speech' && v.error)) v.error = event.error;
      } else if (STOP_REASON[type]) stop(v, fx, STOP_REASON[type]);
      else if (type === 'TIMER' && event.name === 'settle') stop(v, fx, 'command');
      else if (type === 'TIMER' && event.name === 'silence') stop(v, fx, 'silence');
      else if (type === 'TIMER' && event.name === 'max') stop(v, fx, 'timeout');
      else if (type === 'ENGINE_END') sessionEnded(v, fx, ctx, now);
      else return unchanged();
      break;

    case 'stopping':
      if (type === 'ENGINE_RESULT') onResult(v, fx, ctx, event);
      else if (type === 'ENGINE_ERROR') {
        if (!(event.error === 'no-speech' && v.error)) v.error = event.error;
      } else if (type === 'ENGINE_END') {
        mergeSession(v);
        finish(v, fx, ctx, v.endReason, v.error);
      } else if (type === 'TIMER' && event.name === 'stop') {
        abortAndFinish(v, fx, ctx, v.endReason, v.error);
      } else return unchanged();
      break;

    case 'between':
      if (type === 'TIMER' && event.name === 'restart') startSession(v, fx, ctx, now);
      else if (STOP_REASON[type]) finish(v, fx, ctx, STOP_REASON[type]);
      else if (type === 'TIMER' && event.name === 'max') finish(v, fx, ctx, 'timeout');
      else return unchanged();
      break;

    default:
      return unchanged();
  }
  return { v, fx };
}

/**
 * True only when a voice dictation may save by itself: auto-add is on, something was spoken,
 * it ended by command or silence, the draft resolves, and the amount is not ambiguous
 * (or was picked by hand).
 */
export function shouldAutoAdd({ autoAdd, reason, heard, resolved, amountManual } = {}) {
  if (autoAdd !== true || heard !== true) return false;
  if (reason !== 'command' && reason !== 'silence') return false;
  if (!resolved || resolved.ok !== true) return false;
  const ambiguous = Boolean(resolved.parsed && resolved.parsed.amount_ambiguous);
  return !ambiguous || amountManual === true;
}

export const VOICE_MESSAGES = {
  listening: 'Listening. Say "done" to finish.',
  stopping: 'Finishing…',
  iosHomeScreen: "The mic button can't listen inside a Home Screen app on iPhone. Use the mic key on the keyboard, or open the app in Safari.",
  'not-allowed': "The microphone is blocked for this site. Allow it in the browser's site settings, then tap the mic again.",
  'service-not-allowed': 'Voice input is switched off on this phone. Turn on dictation in the phone\'s settings, or type the expense.',
  'audio-capture': 'No microphone found. Type the expense instead.',
  'language-not-supported': "Voice input for Indian English isn't available on this phone. Type the expense instead.",
  network: 'Voice needs an internet connection. Type the expense instead.',
  'start-failed': "Couldn't start the microphone. Tap the mic to try again.",
  'start-timeout': "Couldn't start the microphone. Tap the mic to try again.",
  otherError: 'Voice input stopped. Tap the mic to try again.',
  nothingHeard: "Didn't hear anything. Tap the mic to try again.",
  timeout: 'Stopped after 60 seconds.',
  noAmount: 'No amount heard. Say it or type it, then tap Add.',
  pickAmount: 'Pick the amount, then tap Add.',
  unsupported: "Voice input isn't available in this browser. Use the mic key on your keyboard.",
};

/**
 * The status line after a dictation finishes. Returns { message, keyboardMode }.
 * keyboardMode is true for the iPhone Home Screen case, where the page switches to keyboard mode.
 */
export function finishMessage({ reason, heard, error, isIOS, isStandalone, autoAdd, resolved, amountManual } = {}) {
  if (reason === 'error') {
    if ((error === 'not-allowed' || error === 'service-not-allowed') && isIOS && isStandalone) {
      return { message: VOICE_MESSAGES.iosHomeScreen, keyboardMode: true };
    }
    return { message: VOICE_MESSAGES[error] || VOICE_MESSAGES.otherError, keyboardMode: false };
  }
  if (reason === 'silence' && !heard) return { message: VOICE_MESSAGES.nothingHeard, keyboardMode: false };
  if (reason === 'timeout') return { message: VOICE_MESSAGES.timeout, keyboardMode: false };
  if (autoAdd && (reason === 'command' || reason === 'silence') && resolved) {
    if (resolved.code === 'amount_missing') return { message: VOICE_MESSAGES.noAmount, keyboardMode: false };
    if (resolved.parsed && resolved.parsed.amount_ambiguous && !amountManual) {
      return { message: VOICE_MESSAGES.pickAmount, keyboardMode: false };
    }
  }
  return { message: '', keyboardMode: false };
}
