// Check 3: the dictation reducer, driven with a fake clock and a scripted recognizer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE, collectResults, finishMessage, initialVoice, shouldAutoAdd, voiceStep,
} from '../public/shared/voice-machine.js';
import { parseExpenseText } from '../public/shared/parser.js';
import { resolveExpense } from '../public/shared/resolve.js';

const ANDROID = { isAndroid: true, autoRestart: true, amountManual: false };
const DESKTOP = { isAndroid: false, autoRestart: true, amountManual: false };
const IOS = { isAndroid: false, autoRestart: false, amountManual: false };

const r = (transcript, { confidence = 0.9, isFinal = true } = {}) => ({ transcript, confidence, isFinal });

/**
 * A fake page: stores the reducer state, keeps a timer table from the timer effects and fires
 * timers in time order as the clock advances. With autoStart the recognizer fires `start` right
 * after start(); with autoEnd it fires `end` right after stop().
 */
function driver(ctx = DESKTOP, { autoStart = true, autoEnd = true } = {}) {
  const d = {
    state: initialVoice(),
    now: 0,
    timers: new Map(),
    counts: { start: 0, stop: 0, abort: 0, text: 0, finish: 0 },
    effects: [],
    finished: null,
    lastText: null,
  };
  const queue = [];
  const dispatch = (event) => {
    const isRecognizer = ['START_FAILED', 'ENGINE_START', 'ENGINE_RESULT', 'ENGINE_ERROR', 'ENGINE_END'].includes(event.type);
    const full = { now: d.now, ...(isRecognizer && event.session === undefined ? { session: d.state.session } : {}), ...event };
    const { v, fx } = voiceStep(d.state, full, ctx);
    d.state = v;
    for (const e of fx) {
      d.effects.push({ ...e, at: d.now });
      if (e.type in d.counts) d.counts[e.type] += 1;
      if (e.type === 'timer') d.timers.set(e.name, d.now + e.ms);
      else if (e.type === 'clearTimer') d.timers.delete(e.name);
      else if (e.type === 'clearTimers') d.timers.clear();
      else if (e.type === 'text') d.lastText = e.value;
      else if (e.type === 'finish') d.finished = e;
      else if (e.type === 'start' && autoStart) queue.push({ type: 'ENGINE_START', session: e.session });
      else if (e.type === 'stop' && autoEnd) queue.push({ type: 'ENGINE_END', session: d.state.session });
    }
    while (queue.length) dispatch(queue.shift());
  };
  d.send = dispatch;
  d.tap = (base = '') => dispatch({ type: 'MIC_TAP', base });
  d.results = (list) => dispatch({ type: 'ENGINE_RESULT', results: list });
  d.error = (error) => dispatch({ type: 'ENGINE_ERROR', error });
  d.end = () => dispatch({ type: 'ENGINE_END' });
  d.advanceTo = (target) => {
    for (;;) {
      let next = null;
      for (const [name, due] of d.timers) if (due <= target && (!next || due < next.due)) next = { name, due };
      if (!next) break;
      d.now = next.due;
      d.timers.delete(next.name);
      dispatch({ type: 'TIMER', name: next.name });
    }
    d.now = target;
  };
  d.advance = (ms) => d.advanceTo(d.now + ms);
  // "The next session is silent": wait for the restart, then let the silence timer run out.
  d.silentSession = () => {
    d.advance(VOICE.RESTART_DELAY_MS);
    d.advance(VOICE.SILENCE_MS);
  };
  return d;
}

function autoAdd(finished, ctx = DESKTOP) {
  const resolved = resolveExpense({ text: finished.text, today: '2026-12-07' });
  return shouldAutoAdd({ autoAdd: true, reason: finished.reason, heard: finished.heard, resolved, amountManual: ctx.amountManual });
}

test('A: Android ignores a confidence-0 final, keeps the words, and ends on silence', () => {
  const d = driver(ANDROID);
  d.tap('Swiggy dinner');
  d.results([r('480', { confidence: 0 })]);
  assert.equal(d.lastText, 'Swiggy dinner 480');
  assert.equal(d.state.sessionFinal, '');
  d.results([r('480', { confidence: 0 }), r('480', { confidence: 0.92 })]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.error('no-speech');
  d.end();
  assert.equal(d.finished.reason, 'silence');
  assert.equal(d.finished.text, 'Swiggy dinner 480');
  assert.equal(autoAdd(d.finished, ANDROID), true);
});

test('B: an untrusted "done" neither stops nor settles', () => {
  const d = driver(ANDROID);
  d.tap('');
  d.results([r('done', { confidence: 0 })]);
  assert.equal(d.counts.stop, 0);
  assert.equal(d.timers.has('settle'), false);
  d.results([r('done', { confidence: 0 }), r("don't forget milk 60", { confidence: 0.8 })]);
  d.end();
  d.silentSession();
  assert.equal(d.finished.text, "don't forget milk 60");
  assert.equal(d.finished.reason, 'silence');
});

test('B2: unconfirmed words are kept when the session closes', () => {
  const d = driver(ANDROID);
  d.tap('');
  d.results([r('milk 60', { confidence: 0 })]);
  d.end();
  d.silentSession();
  assert.equal(d.finished.text, 'milk 60');
});

test('B3: "done" said alone after a pause ends with a command, even at confidence 0', () => {
  const d = driver(ANDROID);
  d.tap('');
  d.results([r('car service')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.results([r('done', { confidence: 0 })]);
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'car service');
});

test('C1: words across a pause read as one amount and may auto-add', () => {
  const d = driver();
  d.tap('');
  d.results([r('Swiggy dinner four')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.results([r('eighty')]);
  d.end();
  d.silentSession();
  assert.equal(d.finished.text, 'Swiggy dinner four eighty');
  assert.equal(parseExpenseText(d.finished.text).amount, 480);
  assert.equal(autoAdd(d.finished), true);
});

test('C2: digits across a pause are ambiguous and never auto-add', () => {
  const d = driver();
  d.tap('');
  d.results([r('Swiggy dinner 4')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.results([r('80')]);
  d.end();
  d.silentSession();
  assert.equal(d.finished.text, 'Swiggy dinner 4 80');
  const p = parseExpenseText(d.finished.text);
  assert.equal(p.amount, 80);
  assert.equal(p.amount_joined, 480);
  assert.equal(p.amount_ambiguous, true);
  assert.deepEqual(p.amount_candidates, [4, 80]);
  assert.equal(autoAdd(d.finished), false);
});

test('D: two instant empty sessions give up as stalled', () => {
  const d = driver();
  d.tap('');
  d.advance(10);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.advance(10);
  d.end();
  assert.equal(d.counts.start, 2);
  assert.equal(d.finished.reason, 'error');
  assert.equal(d.finished.error, 'stalled');
});

test('E: the 60 s cap stops, then aborts when no end arrives', () => {
  const d = driver(DESKTOP, { autoEnd: false });
  d.tap('');
  for (let t = 500; t < 59000; t += 1000) {
    d.advanceTo(t);
    d.results([r('milk', { isFinal: false })]);
  }
  d.advanceTo(59999);
  assert.equal(d.counts.stop, 0);
  d.advanceTo(60000);
  assert.equal(d.counts.stop, 1);
  d.advanceTo(61999);
  assert.equal(d.counts.abort, 0);
  d.advanceTo(62000);
  assert.equal(d.counts.abort, 1);
  assert.equal(d.finished.reason, 'timeout');
  assert.equal(d.finished.text, 'milk');
  assert.equal(autoAdd(d.finished), false);
});

test('F: "done" mid-sentence keeps listening until an amount comes', () => {
  const d = driver();
  d.tap('');
  d.results([r('car service done')]);
  assert.equal(d.timers.has('settle'), false);
  d.end();
  assert.equal(d.state.phase, 'between');
  assert.equal(d.finished, null);
  d.advance(VOICE.RESTART_DELAY_MS);
  d.results([r('2500 done')]);
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'car service done 2500');
  assert.equal(autoAdd(d.finished), true);
});

test('G: "done" alone ends, but nothing is saved without an amount', () => {
  const d = driver();
  d.tap('');
  d.results([r('car service')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.results([r('done')]);
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'car service');
  assert.equal(autoAdd(d.finished), false);
});

test('H: iOS settles a heard "done" for 700 ms, then stops', () => {
  const d = driver(IOS);
  d.tap('');
  assert.equal(d.effects.find((e) => e.type === 'start').continuous, true);
  d.results([r('Swiggy dinner 480')]);
  assert.equal(d.timers.has('settle'), false);
  d.advance(500);
  d.results([r('Swiggy dinner 480'), r('done')]);
  assert.equal(d.timers.has('settle'), true);
  d.advance(699);
  assert.equal(d.counts.stop, 0);
  d.advance(1);
  assert.equal(d.counts.stop, 1);
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'Swiggy dinner 480');
  assert.equal(d.counts.start, 1);
});

test('H1: a new interim word cancels the settle timer', () => {
  const d = driver(IOS);
  d.tap('');
  d.results([r('Swiggy 480 done')]);
  assert.equal(d.timers.has('settle'), true);
  d.advance(300);
  d.results([r('Swiggy 480 done'), r('deal', { isFinal: false })]);
  assert.equal(d.timers.has('settle'), false);
  d.advance(1000);
  assert.equal(d.counts.stop, 0);
});

test('H2: on iOS a session that ends by itself finishes the dictation', () => {
  const d = driver(IOS);
  d.tap('');
  d.results([r('milk 60')]);
  d.end();
  assert.equal(d.finished.reason, 'silence');
  assert.equal(d.counts.start, 1);
});

test('H3: growing results are read once, and different numbers are kept apart', () => {
  assert.equal(collectResults([r('swiggy'), r('swiggy dinner'), r('swiggy dinner 480')]).finals, 'swiggy dinner 480');
  assert.equal(collectResults([r('20'), r('200 petrol')]).finals, '20 200 petrol');
});

test('H4: a lone "done" after a pause on iOS ends without saving', () => {
  const d = driver(IOS);
  d.tap('');
  d.results([r('car service')]);
  d.advance(900);
  d.results([r('car service'), r('done')]);
  const at = d.now;
  d.advance(VOICE.END_SETTLE_MS);
  assert.equal(d.effects.find((e) => e.type === 'stop').at, at + 700);
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'car service');
  assert.equal(autoAdd(d.finished), false);
});

test('H5: 4 s of silence after words stops on iOS', () => {
  const d = driver(IOS);
  d.tap('');
  d.results([r('milk 60')]);
  d.advance(3999);
  assert.equal(d.counts.stop, 0);
  d.advance(1);
  assert.equal(d.counts.stop, 1);
  assert.equal(d.finished.reason, 'silence');
  assert.equal(autoAdd(d.finished), true);
  assert.equal(d.counts.start, 1);
});

test('H6: 8 s of silence before any words stops with nothing heard', () => {
  const d = driver(IOS);
  d.tap('');
  d.advance(7999);
  assert.equal(d.counts.stop, 0);
  d.advance(1);
  assert.equal(d.counts.stop, 1);
  assert.equal(d.finished.reason, 'silence');
  assert.equal(d.finished.heard, false);
});

test('H7: a trigger heard only as an interim ends on silence as a command', () => {
  const d = driver(IOS);
  d.tap('');
  d.results([r('Swiggy 480 done', { isFinal: false })]);
  assert.equal(d.timers.has('settle'), false);
  d.advance(3999);
  assert.equal(d.counts.stop, 0);
  d.advance(1);
  assert.equal(d.counts.stop, 1);
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'Swiggy 480');
  assert.equal(autoAdd(d.finished), true);
});

test('I: events from an older session are ignored', () => {
  const d = driver();
  d.tap('');
  d.results([r('tea 20')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  assert.equal(d.state.session, 2);
  d.send({ type: 'ENGINE_RESULT', session: 1, results: [r('coffee 30')] });
  d.send({ type: 'ENGINE_END', session: 1 });
  assert.deepEqual(d.state.chunks, ['tea 20']);
  assert.equal(d.state.phase, 'listening');
});

test('J: a tap stops, and the dictation ends with reason tap', () => {
  const d = driver(DESKTOP, { autoEnd: false });
  d.tap('');
  d.results([r('petrol 500')]);
  d.tap();
  assert.equal(d.state.phase, 'stopping');
  d.end();
  assert.equal(d.finished.reason, 'tap');
  assert.equal(autoAdd(d.finished), false);
});

test('J2: a tap after a heard command still counts as the command', () => {
  const d = driver(DESKTOP, { autoEnd: false });
  d.tap('');
  d.results([r('petrol 500 done')]);
  d.tap();
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'petrol 500');
});

test('J3: a tap while the next session is starting aborts it once', () => {
  const d = driver(DESKTOP, { autoStart: false });
  d.tap('');
  d.send({ type: 'ENGINE_START' });
  d.results([r('milk 60')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  assert.equal(d.state.phase, 'starting');
  d.tap();
  assert.equal(d.counts.abort, 1);
  assert.equal(d.finished.reason, 'tap');
  assert.equal(d.finished.text, 'milk 60');
  const before = d.state;
  d.send({ type: 'ENGINE_START' });
  d.results([r('late words')]);
  d.end();
  assert.equal(d.state, before);
  assert.equal(d.counts.finish, 1);
});

test('K: a blocked microphone ends with its error and no timer left', () => {
  const d = driver(DESKTOP, { autoStart: false });
  d.tap('Swiggy');
  d.error('not-allowed');
  d.end();
  assert.equal(d.finished.reason, 'error');
  assert.equal(d.finished.error, 'not-allowed');
  assert.equal(d.finished.text, 'Swiggy');
  assert.equal(d.timers.size, 0);
});

test('L: a recognizer that never starts times out after 10 s', () => {
  const d = driver(DESKTOP, { autoStart: false });
  d.tap('');
  d.advanceTo(9999);
  assert.equal(d.counts.abort, 0);
  assert.equal(d.finished, null);
  d.advanceTo(10000);
  assert.equal(d.counts.abort, 1);
  assert.equal(d.finished.reason, 'error');
  assert.equal(d.finished.error, 'start-timeout');
});

test('L2: start() throwing finishes with start-failed and keeps the typed text', () => {
  const d = driver(DESKTOP, { autoStart: false });
  d.tap('tea');
  d.send({ type: 'START_FAILED' });
  assert.equal(d.finished.reason, 'error');
  assert.equal(d.finished.error, 'start-failed');
  assert.equal(d.finished.text, 'tea');
});

test('M: typing during dictation stops it and nothing more is written', () => {
  const d = driver(DESKTOP, { autoEnd: false });
  d.tap('');
  d.results([r('milk', { isFinal: false })]);
  const texts = d.counts.text;
  d.send({ type: 'TEXT_EDITED' });
  d.results([r('milk 60')]);
  assert.equal(d.counts.text, texts);
  d.end();
  assert.equal(d.finished.reason, 'edit');
  assert.equal(autoAdd(d.finished), false);
});

test('N: a network error ends the dictation and keeps the words', () => {
  const d = driver();
  d.tap('');
  d.results([r('uber 230')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  d.error('network');
  d.end();
  assert.equal(d.finished.reason, 'error');
  assert.equal(d.finished.error, 'network');
  assert.equal(d.finished.text, 'uber 230');
  assert.equal(autoAdd(d.finished), false);
});

test('N2: an aborted session ends with its error', () => {
  const d = driver();
  d.tap('');
  d.results([r('uber 230')]);
  d.error('aborted');
  d.end();
  assert.equal(d.finished.reason, 'error');
  assert.equal(d.finished.error, 'aborted');
  assert.equal(autoAdd(d.finished), false);
});

test('O: spoken punctuation applies only to the spoken part', () => {
  const d = driver();
  d.tap('coca dash typed');
  d.results([r('coca dash cola 40 full stop party done')]);
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'coca dash typed coca-cola 40. Party');
});

test('P: an amount set by hand lets "done" end at once', () => {
  const ctx = { ...DESKTOP, amountManual: true };
  const d = driver(ctx);
  d.tap('');
  d.results([r('Swiggy dinner done')]);
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'Swiggy dinner');
});

test('Q: nothing heard keeps the typed text and never saves', () => {
  const d = driver();
  d.tap('Swiggy 480');
  d.error('no-speech');
  d.end();
  assert.equal(d.finished.reason, 'silence');
  assert.equal(d.finished.heard, false);
  assert.equal(d.finished.text, 'Swiggy 480');
  assert.equal(autoAdd(d.finished), false);
});

test('Q2: an amount already typed lets "done" end the spoken part', () => {
  const d = driver();
  d.tap('Swiggy 480');
  d.results([r('dinner done')]);
  d.end();
  assert.equal(d.finished.reason, 'command');
  assert.equal(d.finished.text, 'Swiggy 480 dinner');
  assert.equal(autoAdd(d.finished), true);
});

test('R: the cap also ends a dictation waiting between sessions', () => {
  const d = driver();
  d.tap('');
  for (let t = 500; t < 59900; t += 1000) {
    d.advanceTo(t);
    d.results([r('milk', { isFinal: false })]);
  }
  d.advanceTo(59900);
  d.results([r('a 10')]);
  d.end();
  assert.equal(d.state.phase, 'between');
  d.advanceTo(60000);
  assert.equal(d.finished.reason, 'timeout');
  assert.equal(d.counts.start, 1);
});

test('S: a silent next session stops 4 s after it starts', () => {
  const d = driver();
  d.tap('');
  d.results([r('milk 60')]);
  d.end();
  d.advance(VOICE.RESTART_DELAY_MS);
  const started = d.now;
  d.advance(3999);
  assert.equal(d.counts.stop, 0);
  d.advance(1);
  assert.equal(d.effects.find((e) => e.type === 'stop').at, started + 4000);
  assert.equal(d.finished.reason, 'silence');
  assert.equal(autoAdd(d.finished), true);
});

test('T: hiding the page stops without saving', () => {
  const d = driver();
  d.tap('');
  d.results([r('milk 60')]);
  d.send({ type: 'PAGE_HIDDEN' });
  assert.equal(d.finished.reason, 'hidden');
  assert.equal(autoAdd(d.finished), false);
});

test('U: a double tap stops once, and a later tap starts again from the field', () => {
  const d = driver(DESKTOP, { autoEnd: false });
  d.tap('');
  d.results([r('milk 60')]);
  d.tap();
  d.tap();
  d.end();
  assert.equal(d.counts.stop, 1);
  assert.equal(d.counts.finish, 1);
  assert.equal(d.finished.reason, 'tap');
  d.tap(d.finished.text);
  assert.equal(d.state.base, 'milk 60');
  assert.notEqual(d.state.phase, 'idle');
  assert.equal(d.counts.start, 2);
});

test('finishMessage picks the first matching status line', () => {
  assert.match(finishMessage({ reason: 'error', error: 'not-allowed' }).message, /blocked for this site/);
  const home = finishMessage({ reason: 'error', error: 'not-allowed', isIOS: true, isStandalone: true });
  assert.equal(home.keyboardMode, true);
  assert.match(home.message, /Home Screen app/);
  assert.match(finishMessage({ reason: 'error', error: 'stalled' }).message, /Voice input stopped/);
  assert.match(finishMessage({ reason: 'silence', heard: false }).message, /Didn't hear anything/);
  assert.equal(finishMessage({ reason: 'timeout', heard: true }).message, 'Stopped after 60 seconds.');
  const missing = resolveExpense({ text: 'car service', today: '2026-12-07' });
  assert.match(finishMessage({ reason: 'command', heard: true, autoAdd: true, resolved: missing }).message, /No amount heard/);
  const ambiguous = resolveExpense({ text: 'Swiggy dinner 4 80', today: '2026-12-07' });
  assert.equal(finishMessage({ reason: 'silence', heard: true, autoAdd: true, resolved: ambiguous }).message, 'Pick the amount, then tap Add.');
  assert.equal(finishMessage({ reason: 'command', heard: true, autoAdd: false, resolved: ambiguous }).message, '');
});
