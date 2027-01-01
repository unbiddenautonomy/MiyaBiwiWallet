#!/usr/bin/env node
// Browser checks 6 and 7 of the upgrade blueprint (sync, resilience, voice and layout), plus check 8:
// interactive charts and the Analytics tab, and check 9: the Bundles tab (cash taken out in bundles).
//
// Run it while a local server with a fresh database is up:
//   npm run dev:check
//   node scripts/browser-check.mjs
//
// It is not part of `npm test` or the GitHub workflow. It uses the Playwright already installed
// on the machine (local or global), so package.json gains no dependency. Set MBW_BASE_URL to
// point it at another server, and MBW_ONLY=B3,L5 to run some rows only.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { AUTH, deriveKey } from '../public/shared/auth.js';
import { addDays, addMonths, formatDate, istToday, rangeFor } from '../public/shared/dates.js';

const BASE = (process.env.MBW_BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const ONLY = process.env.MBW_ONLY ? new Set(process.env.MBW_ONLY.split(',').map((s) => s.trim())) : null;
const PHONE = { width: 375, height: 812 };
const SMALL = { width: 360, height: 640 };
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
    return createRequire(path.join(root, 'noop.js'))('playwright');
  }
}

// ---------------------------------------------------------------------------
// Server helpers: seed and clean rows through the API, as another phone would
// ---------------------------------------------------------------------------
// The code behind the hash in `npm run dev:check`. It opens a local test database and nothing else.
const SETUP_CODE = 'TEST-0WNE-RSET-VPC0-DE00';
const WIFE = { email: 'wife@example.com', password: 'wife password' };
let member = null; // set by logIn(): what the server says about the test login
let sessionCookie = '';

/** Logs the script in as Wife of household 1, setting that login up on a fresh database. */
async function logIn() {
  const key = await deriveKey(WIFE.email, WIFE.password);
  const send = (route, body) => fetch(`${BASE}/api/auth/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let res = await send('join', { code: SETUP_CODE, person: 'Wife', email: WIFE.email, key });
  if (!res.ok) res = await send('login', { email: WIFE.email, key });
  assert.ok(res.ok, `log in: ${await res.clone().text()}`);
  sessionCookie = res.headers.get('Set-Cookie').split(';')[0];
  member = (await res.json()).member;
}

async function apiCall(method, urlPath, body) {
  const res = await fetch(`${BASE}/api${urlPath}`, {
    method,
    headers: { Cookie: sessionCookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

/** rows: [{ user, text, paise?, category?, date }]. Without a category the row is a suggested (auto) one. */
async function seed(rows) {
  const out = [];
  for (const r of rows) {
    const body = { client_id: randomUUID(), user_name: r.user || 'Wife', text: r.text, expense_date: r.date };
    if (r.paise !== undefined) body.amount_paise = r.paise;
    if (r.category) body.category = r.category;
    const { status, data } = await apiCall('POST', '/expenses', body);
    assert.equal(status, 201, `seed ${r.text}: ${JSON.stringify(data)}`);
    out.push(data.expense);
  }
  return out;
}

function wipeRanges() {
  const today = istToday();
  return [['2026-01-01', '2026-12-31'], [addDays(today, -395), addDays(today, 2)]];
}

async function serverRows() {
  const seen = new Map();
  for (const [start, end] of wipeRanges()) {
    const { status, data } = await apiCall('GET', `/expenses?start=${start}&end=${end}`);
    assert.equal(status, 200, `list ${start}..${end}`);
    for (const e of data.expenses) seen.set(e.id, e);
  }
  return [...seen.values()];
}

async function wipe() {
  for (const e of await serverRows()) await apiCall('DELETE', `/expenses/${e.id}`);
  const incomes = await apiCall('GET', '/incomes');
  for (const i of (incomes.data && incomes.data.incomes) || []) await apiCall('DELETE', `/incomes/${i.id}`);
  await apiCall('PUT', '/settings', { savings_goal_paise: null });
  const bundles = await apiCall('GET', '/bundles');
  for (const b of (bundles.data && bundles.data.bundles) || []) await apiCall('DELETE', `/bundles/${b.id}`);
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------
/** A scripted recognizer: counts start/stop/abort and lets the script fire result, error and end. */
function installMockRecognizer() {
  const sr = { starts: 0, stops: 0, aborts: 0, count: 0, autoEnd: true, current: null };
  window.__sr = sr;
  class MockRecognition extends EventTarget {
    constructor() {
      super();
      this.lang = '';
      this.continuous = false;
      this.interimResults = false;
      this.maxAlternatives = 1;
      this.list = [];
      this.started = false;
      this.ended = false;
      sr.count += 1;
      sr.current = this;
    }

    emit(type, props = {}) {
      const event = new Event(type);
      Object.assign(event, props);
      this.dispatchEvent(event);
      const handler = this[`on${type}`];
      if (typeof handler === 'function') handler.call(this, event);
    }

    start() {
      sr.starts += 1;
      setTimeout(() => { this.started = true; this.emit('start'); }, 0);
    }

    stop() {
      sr.stops += 1;
      if (sr.autoEnd) setTimeout(() => this.end(), 0);
    }

    abort() {
      sr.aborts += 1;
    }

    end() {
      if (this.ended) return;
      this.ended = true;
      this.emit('end');
    }

    say(transcript, isFinal = true) {
      const result = Object.assign([{ transcript, confidence: 0.9 }], { isFinal });
      this.list = this.list.filter((r) => r.isFinal).concat([result]);
      this.emit('result', { results: this.list, resultIndex: this.list.length - 1 });
    }

    fail(error) {
      this.emit('error', { error });
    }
  }
  window.SpeechRecognition = MockRecognition;
  window.webkitSpeechRecognition = MockRecognition;
}

let browser;

async function open({ size = PHONE, timezoneId = 'Asia/Kolkata', clockAt = null, voice = 'mock', storage = {}, before, guest = false } = {}) {
  const context = await browser.newContext({
    viewport: size, hasTouch: true, isMobile: true, locale: 'en-IN', timezoneId,
    serviceWorkers: 'block', acceptDownloads: true, deviceScaleFactor: 1,
  });
  if (!guest) {
    const [name, value] = sessionCookie.split('=');
    await context.addCookies([{ name, value, url: BASE, httpOnly: true, sameSite: 'Strict' }]);
    storage = { 'mbw.account': JSON.stringify(member), ...storage };
  }
  await context.addInitScript((extra) => {
    // Once per context: a page that logs in or out must find what it stored itself.
    if (localStorage.getItem('test.ready')) return;
    localStorage.setItem('test.ready', '1');
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, storage);
  if (voice === 'mock') await context.addInitScript(installMockRecognizer);
  if (voice === 'none') {
    await context.addInitScript(() => {
      delete window.SpeechRecognition;
      delete window.webkitSpeechRecognition;
    });
  }
  const page = await context.newPage();
  const log = { requests: [], failed: [], responses: [], errors: [] };
  page.on('request', (r) => {
    if (r.url().includes('/api/')) log.requests.push({ method: r.method(), url: r.url(), body: r.postData(), at: Date.now() });
  });
  page.on('requestfailed', (r) => {
    if (r.url().includes('/api/')) log.failed.push({ method: r.method(), url: r.url(), error: r.failure() && r.failure().errorText });
  });
  page.on('response', async (r) => {
    if (!r.url().includes('/api/expenses')) return;
    const entry = { method: r.request().method(), url: r.url(), status: r.status(), body: r.request().postData(), json: null };
    log.responses.push(entry);
    try { entry.json = await r.json(); } catch { /* no body */ }
  });
  page.on('pageerror', (err) => log.errors.push(err.message));
  if (clockAt) await page.clock.install({ time: clockAt });
  if (before) await before(page);
  await page.goto(`${BASE}/`);
  return { context, page, log };
}

const ready = (page) => page.waitForSelector('#kpis:not([hidden])', { timeout: 12000 });
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim());
const shown = (page, sel) => page.isVisible(sel);
const posts = (log) => log.requests.filter((r) => r.method === 'POST' && /\/api\/expenses$/.test(new URL(r.url).pathname));
const reports = (log) => log.requests.filter((r) => new URL(r.url).pathname === '/api/report');
const listed = (page) => page.$$eval('#expense-list li', (els) => els.map((el) => el.textContent.replace(/\s+/g, ' ').trim()));
const listedExpenses = (page) => page.$$eval('[data-expense]', (els) => els.map((el) => el.textContent.replace(/\s+/g, ' ').trim()));

async function waitFor(label, get, ok = Boolean, timeout = 6000) {
  const end = Date.now() + timeout;
  let value;
  for (;;) {
    try { value = await get(); } catch (err) { value = `error: ${err.message}`; }
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`${label}: got ${JSON.stringify(value)}`);
    await sleep(50);
  }
}
const waitText = (page, sel, expected, timeout) => waitFor(`${sel} should read ${JSON.stringify(expected)}`,
  () => text(page, sel), (v) => v === expected, timeout);

async function addText(page, value) {
  await page.fill('#quick-text', value);
  await page.click('#add-btn');
}

async function setAutoAdd(page) {
  await page.click('#profile-chip');
  await page.click('#auto-add-switch');
  assert.equal(await page.getAttribute('#auto-add-switch', 'aria-checked'), 'true');
  await page.keyboard.press('Escape');
}

const sr = (page, fn, arg) => page.evaluate(fn, arg);
const waitSession = (page, n) => page.waitForFunction((k) => window.__sr.count === k && window.__sr.current.started, n, { timeout: 5000 });

/** Runs one row in a fresh context and always closes it. */
async function withPage(options, fn) {
  const session = await open(options);
  try {
    await fn(session);
    assert.deepEqual(session.log.errors, [], 'uncaught page errors');
  } finally {
    await session.context.close();
  }
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------
const results = [];
async function row(id, fn) {
  if (ONLY && !ONLY.has(id) && !id.replace(/@.*/, '').split(',').some((part) => ONLY.has(part))) return;
  const started = Date.now();
  try {
    await wipe();
    await fn();
    results.push({ id, ok: true });
    console.log(`ok   ${id} (${Date.now() - started} ms)`);
  } catch (err) {
    results.push({ id, ok: false, err });
    console.log(`FAIL ${id}: ${err.message.split('\n').slice(0, 6).join('\n     ')}`);
  }
}

const TODAY = () => istToday();

const MARCH = [
  { user: 'Husband', text: 'Rent', paise: 2500000, category: 'Home & Rent', date: '2026-03-01' },
  { user: 'Wife', text: 'Groceries', paise: 425050, category: 'Groceries', date: '2026-03-03' },
  { user: 'Wife', text: 'Dinner out', paise: 368000, category: 'Dining Out', date: '2026-03-05' },
  { user: 'Husband', text: 'Rent', paise: 2500000, category: 'Home & Rent', date: '2026-02-01' },
  { user: 'Wife', text: 'Shoes', paise: 600000, category: 'Shopping', date: '2026-02-05' },
  { user: 'Husband', text: 'Team dinner', paise: 200000, category: 'Dining Out', date: '2026-02-20' },
];
const MARCH_CLOCK = new Date('2026-03-07T06:30:00Z');

async function checks() {
  // ---------------------------------------------------------------- Check 6
  await row('B1', async () => {
    await withPage({ before: (p) => p.route('**/api/report*', (r) => r.abort()) }, async ({ page }) => {
      await page.waitForSelector('#load-error:not([hidden])', { timeout: 12000 });
      assert.match(await text(page, '#load-error'), /Couldn't load this period/);
      assert.ok(await shown(page, '#load-error [data-retry]'), 'Retry shows');
      assert.equal(await shown(page, '#kpi-total'), false, '#kpi-total is hidden');
      assert.equal(await page.getByText('Nothing logged for this period.').count(), 0);
      await page.unroute('**/api/report*');
      await page.click('#load-error [data-retry]');
      await ready(page);
      assert.equal(await text(page, '#kpi-total'), '₹0');
    });
  });

  await row('B2', async () => {
    await seed([{ text: 'Swiggy dinner', paise: 48000, category: 'Dining Out', date: TODAY() }]);
    await withPage({ before: (p) => p.route('**/vendor/chart-*.js', (r) => r.abort()) }, async ({ page }) => {
      await ready(page);
      await page.click('.view-tab[data-view="week"]');
      await waitFor('week row listed', () => listedExpenses(page), (v) => v.length === 1);
      assert.equal(await text(page, '#kpi-total'), '₹480');
      assert.equal(await shown(page, '#charts'), false, '#charts is hidden');
      assert.equal(await shown(page, '#toast'), false, 'no toast');
    });
  });

  await row('B3', async () => {
    const hold = (p) => p.route('**/api/report*', async (route) => {
      await sleep(1500);
      try { await route.continue(); } catch { /* aborted by the page */ }
    });
    await withPage({ before: hold }, async ({ page, log }) => {
      await ready(page);
      const before = reports(log).length;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await addText(page, 'chai 77');
      await waitFor('chai listed after save', () => listedExpenses(page), (v) => v.some((t) => /chai/i.test(t) && t.includes('₹77')));
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const rows = await listed(page);
        assert.ok(rows.some((t) => /chai/i.test(t)), `chai disappeared: ${JSON.stringify(rows)}`);
        await sleep(100);
      }
      const after = reports(log).slice(before);
      assert.equal(after.length, 2, `report requests after online: ${after.length}`);
      assert.ok((await listedExpenses(page)).some((t) => /chai/i.test(t)));
    });
  });

  await row('B4', async () => {
    const today = TODAY();
    const week = rangeFor('week', today);
    const outside = addDays(week.start, -1);
    await seed([
      { text: 'Inweek', paise: 10000, category: 'Other', date: today },
      { text: 'Outside', paise: 20000, category: 'Other', date: outside },
    ]);
    const delay = (p) => p.route('**/api/report*', async (route) => {
      await sleep(300);
      try { await route.continue(); } catch { /* aborted by the page */ }
    });
    await withPage({ before: delay }, async ({ page, log }) => {
      await ready(page);
      await page.waitForSelector('#load-progress[hidden]', { state: 'attached' });
      const failedBefore = log.failed.length;
      const t0 = Date.now();
      await page.click('.view-tab[data-view="week"]');
      await page.click('.view-tab[data-view="month"]');
      await page.click('.view-tab[data-view="week"]');
      assert.ok(Date.now() - t0 < 200, `taps took ${Date.now() - t0} ms`);
      await sleep(1200);
      const label = `${formatDate(week.start, 'short')} to ${formatDate(week.end, 'short')}`;
      assert.equal(await text(page, '#period-label'), label);
      const rows = await listedExpenses(page);
      assert.ok(rows.some((t) => t.includes('Inweek')), `week rows: ${JSON.stringify(rows)}`);
      assert.ok(!rows.some((t) => t.includes('Outside')), `a row from outside the week is listed: ${JSON.stringify(rows)}`);
      const aborted = log.failed.slice(failedBefore).filter((f) => f.url.includes('/api/report'));
      assert.equal(aborted.length, 2, `aborted report requests: ${JSON.stringify(aborted)}`);
    });
  });

  await row('B5', async () => {
    const drop = (p) => p.route('**/api/expenses', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fetch();
      return route.abort();
    });
    await withPage({ before: drop }, async ({ page, log }) => {
      await ready(page);
      await addText(page, 'chai 20');
      await waitFor('row waits to sync', () => listed(page), (v) => v.some((t) => /chai/i.test(t) && t.includes('Waiting to sync')));
      await page.unroute('**/api/expenses');
      const sent = posts(log).length;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitFor('tag goes away', () => listed(page), (v) => v.length === 1 && /chai/i.test(v[0]) && !v[0].includes('Waiting'));
      await page.waitForSelector('[data-expense]');
      const ids = new Set(posts(log).map((r) => JSON.parse(r.body).client_id));
      assert.equal(ids.size, 1, 'every POST carries the same client_id');
      const retry = await waitFor('retry answered', () => log.responses.filter((r) => r.method === 'POST').slice(-1)[0], (r) => r && r.json);
      assert.ok(posts(log).length > sent, 'a retry was sent');
      assert.equal(retry.status, 200);
      assert.equal(retry.json.duplicate, true);
      const rows = (await serverRows()).filter((e) => e.description.toLowerCase().includes('chai'));
      assert.equal(rows.length, 1, 'the server holds one row');
    });
  });

  await row('B6', async () => {
    const block = (p) => p.route('**/api/expenses', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await withPage({ before: block }, async ({ page, log }) => {
      await ready(page);
      await addText(page, 'auto 40');
      await waitText(page, '#toast-text', 'Saved on this phone. It will sync when you are back online.');
      const checkWaiting = async () => {
        await waitFor('row waits to sync', () => listed(page), (v) => v.length === 1 && v[0].includes('Waiting to sync'));
        await waitText(page, '#sync-chip', '1 waiting');
        assert.equal(await text(page, '#kpi-total'), '₹40');
      };
      await checkWaiting();
      await page.reload();
      await ready(page);
      await checkWaiting();
      const settled = posts(log).length;
      await sleep(1500);
      assert.equal(posts(log).length, settled, 'failed retries do not loop');
      await page.unroute('**/api/expenses');
      const before = posts(log).length;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitFor('tag goes away', () => listed(page), (v) => v.length === 1 && !v[0].includes('Waiting') && !v[0].includes('Saving'));
      await page.waitForSelector('#sync-chip', { state: 'hidden' });
      await sleep(500);
      assert.equal(posts(log).length - before, 1, 'one POST after online');
      assert.equal((await serverRows()).length, 1);
    });
  });

  await row('B7', async () => {
    const never = (p) => p.route('**/api/expenses', (route) => (route.request().method() === 'POST' ? undefined : route.continue()));
    await withPage({ before: never, clockAt: new Date() }, async ({ page }) => {
      await ready(page);
      const now = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(now + 1000);
      await addText(page, 'tea 10');
      await waitFor('row saving', () => listed(page), (v) => v.length === 1 && v[0].includes('Saving'));
      await page.clock.runFor(11900);
      await sleep(100);
      assert.ok((await listed(page))[0].includes('Saving'), 'still Saving at 11.9 s');
      await page.clock.runFor(100);
      await waitFor('waiting at 12 s', () => listed(page), (v) => v.length === 1 && v[0].includes('Waiting to sync'), 2000);
    });
  });

  await row('B8', async () => {
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await page.fill('#quick-text', 'chai 20');
      await page.click('#add-btn');
      await page.click('#add-btn');
      await page.waitForSelector('[data-expense]');
      await sleep(600);
      assert.equal(posts(log).length, 1, 'one POST');
      assert.equal((await listed(page)).length, 1, 'one row listed');
    });
  });

  await row('B9', async () => {
    const [lunch] = await seed([{ text: 'Lunch', paise: 48000, category: 'Dining Out', date: TODAY() }]);
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await page.click(`[data-expense="${lunch.id}"] [data-action="edit"]`);
      await page.waitForSelector('#sheet:not([hidden])');
      const outside = await apiCall('PATCH', `/expenses/${lunch.id}`, { amount_paise: 52000 });
      assert.equal(outside.status, 200);
      await page.fill('#edit-description', 'Team lunch');
      await page.click('#sheet-form button[type="submit"]');
      await waitText(page, '#sheet-conflict', 'Changed on the other phone. Check and save again.');
      const patches = log.responses.filter((r) => r.method === 'PATCH');
      assert.equal(patches.length, 1);
      assert.deepEqual(JSON.parse(patches[0].body), { description: 'Team lunch', expected_version: 1 });
      assert.equal(patches[0].status, 409);
      assert.equal(await page.inputValue('#edit-amount'), '520');
      await page.fill('#edit-description', 'Team lunch');
      await page.click('#sheet-form button[type="submit"]');
      await waitFor('second save answered', () => log.responses.filter((r) => r.method === 'PATCH'), (v) => v.length === 2);
      assert.equal(log.responses.filter((r) => r.method === 'PATCH')[1].status, 200);
      await waitFor('row updated', () => listedExpenses(page), (v) => v.length === 1 && v[0].includes('Team lunch') && v[0].includes('₹520'));
    });
  });

  await row('B10', async () => {
    const [gone] = await seed([{ text: 'Snacks', paise: 9000, category: 'Groceries', date: TODAY() }]);
    await withPage({}, async ({ page }) => {
      await ready(page);
      assert.equal((await listedExpenses(page)).length, 1);
      assert.equal((await apiCall('DELETE', `/expenses/${gone.id}`)).status, 200);
      await page.click(`[data-expense="${gone.id}"] [data-action="edit"]`);
      await page.click('#sheet-delete');
      await waitFor('row leaves', () => listedExpenses(page), (v) => v.length === 0);
      await sleep(1500);
      assert.equal((await listedExpenses(page)).length, 0, 'row stays out');
      const toast = (await shown(page, '#toast')) ? await text(page, '#toast-text') : '';
      assert.ok(!/couldn|error|fail/i.test(toast), `no error: ${toast}`);
      assert.equal(await shown(page, '#load-error'), false);
    });
  });

  await row('B11', async () => {
    const [swiggy] = await seed([
      { text: 'Swiggy dinner 480', date: TODAY() },
      { text: 'Ola ride 150', date: TODAY() },
    ]);
    assert.equal(swiggy.is_auto_categorized, true);
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await waitText(page, '#review-chip', '2 to review');
      const sel = `[data-expense="${swiggy.id}"]`;
      await page.click(`${sel} [data-action="category"]`);
      await page.click(`${sel} [data-tray-category][aria-pressed="true"]`);
      await waitText(page, '#toast-text', 'Dining confirmed');
      await waitText(page, '#review-chip', '1 to review');
      const patches = log.requests.filter((r) => r.method === 'PATCH');
      assert.equal(patches.length, 1, 'one PATCH');
      assert.deepEqual(JSON.parse(patches[0].body), { confirm_category: true, expected_version: 1 });
      const rowText = await text(page, sel);
      assert.ok(!rowText.includes('Suggested'), `badge gone: ${rowText}`);
      assert.ok(rowText.includes('Dining'), `category stays: ${rowText}`);
    });
  });

  await row('B12', async () => {
    await seed([
      { text: 'Swiggy dinner 480', date: TODAY() },
      { text: 'Ola ride 150', date: TODAY() },
      { text: 'Zepto milk 60', date: TODAY() },
    ]);
    await withPage({}, async ({ page }) => {
      await ready(page);
      await page.click('#review-chip');
      for (let i = 0; i < 3; i += 1) {
        const tray = await page.waitForSelector('#expense-list li:first-child .tray', { timeout: 3000 });
        assert.ok(tray, `tray ${i + 1} is open`);
        await page.click('#expense-list li:first-child .tray [aria-pressed="true"]');
      }
      await page.getByText('All caught up. Every category is confirmed.').waitFor({ timeout: 4000 });
      await sleep(500);
      assert.equal((await serverRows()).filter((e) => e.is_auto_categorized).length, 0, 'three rows settled');
    });
  });

  await row('B13', async () => {
    const [moved] = await seed([{ text: 'Petrol', paise: 150000, category: 'Transport & Fuel', date: TODAY() }]);
    const yesterday = addDays(TODAY(), -1);
    await withPage({}, async ({ page }) => {
      await ready(page);
      await page.click(`[data-expense="${moved.id}"] [data-action="edit"]`);
      await page.fill('#edit-date', yesterday);
      await page.click('#sheet-form button[type="submit"]');
      await waitFor('row leaves', () => listedExpenses(page), (v) => v.length === 0);
      await waitText(page, '#toast-text', `Moved to ${formatDate(yesterday, 'short')}`);
      assert.equal(await text(page, '#toast-action'), 'View');
      await page.click('#toast-action');
      await waitText(page, '#period-label', 'Yesterday');
      await waitFor('row on that day', () => listedExpenses(page), (v) => v.length === 1 && v[0].includes('Petrol'));
    });
  });

  await row('B14', async () => {
    await withPage({ timezoneId: 'America/Los_Angeles', clockAt: new Date('2026-12-06T19:00:00Z') }, async ({ page, log }) => {
      await ready(page);
      assert.equal(await text(page, '#period-label'), 'Today');
      assert.equal(new URL(reports(log)[0].url).searchParams.get('start'), '2026-12-07');
      await addText(page, 'chai 20');
      await waitFor('POST sent', () => posts(log), (v) => v.length === 1);
      const body = JSON.parse(posts(log)[0].body);
      assert.equal(body.expense_date, '2026-12-07');
      assert.equal(body.today, '2026-12-07');
    });
  });

  await row('B15', async () => {
    await withPage({ clockAt: new Date('2026-12-07T18:28:50Z') }, async ({ page, log }) => {
      await ready(page);
      assert.equal(await text(page, '#period-label'), 'Today');
      await page.clock.pauseAt(new Date('2026-12-07T18:29:00Z'));
      await page.clock.runFor(120000);
      await waitText(page, '#period-label', 'Yesterday');
      assert.ok(await shown(page, '#today-btn'), '#today-btn shows');
      assert.equal(await page.inputValue('#explore-date'), '2026-12-07', 'the anchor has not moved');
      await page.fill('#quick-text', 'chai 20');
      await waitText(page, '#pill-date', 'Today');
      await page.click('#add-btn');
      await waitFor('POST answered', () => log.responses.filter((r) => r.method === 'POST'), (v) => v.length === 1 && v[0].json);
      const sent = log.responses.find((r) => r.method === 'POST');
      assert.equal(JSON.parse(sent.body).expense_date, '2026-12-08');
      assert.equal(sent.status, 201, JSON.stringify(sent.json));
      assert.equal(sent.json.expense.expense_date, '2026-12-08');
    });
  });

  await row('B16-B20', async () => {
    await seed(MARCH);
    await withPage({ clockAt: MARCH_CLOCK }, async ({ page }) => {
      await ready(page);
      await page.click('.view-tab[data-view="month"]');
      await waitText(page, '#period-label', 'March 2026');
      await waitText(page, '#kpi-total', '₹32,930.50');
      // B16
      const kpis = {};
      for (const id of ['kpi-count', 'kpi-delta', 'kpi-burn', 'kpi-pace', 'kpi-husband', 'kpi-husband-share', 'kpi-wife', 'kpi-wife-share']) {
        kpis[id] = await text(page, `#${id}`);
      }
      assert.deepEqual(kpis, {
        'kpi-count': '3 expenses',
        'kpi-delta': '▲ ₹1,930.50 more (6%) than 1 Feb to 7 Feb',
        'kpi-burn': '₹4,704 a day',
        'kpi-pace': 'on pace for ₹60,121',
        'kpi-husband': '₹25,000',
        'kpi-husband-share': '76%',
        'kpi-wife': '₹7,930.50',
        'kpi-wife-share': '24%',
      }, 'B16');

      // B17
      await page.waitForFunction(() => window.Chart && window.Chart.getChart(document.querySelector('#category-chart')));
      const rowPoint = () => page.evaluate(() => {
        const canvas = document.querySelector('#category-chart');
        const chart = window.Chart.getChart(canvas);
        const box = canvas.getBoundingClientRect();
        const el = chart.getDatasetMeta(0).data[0];
        return { x: box.left + (chart.chartArea.left + chart.chartArea.right) / 2, y: box.top + el.y };
      });
      await page.locator('#category-chart').scrollIntoViewIfNeeded();
      let p = await rowPoint();
      await page.mouse.click(p.x, p.y);
      await waitFor('B17 rent only', () => listedExpenses(page), (v) => v.length === 1 && v[0].includes('Rent'));
      assert.equal(await text(page, '#filter-summary'), 'Showing 1 of 3 · ₹25,000', 'B17 summary');
      assert.equal(await text(page, '.filter-chip'), 'Home ✕', 'B17 chip');
      assert.equal(await text(page, '#kpi-total'), '₹32,930.50', 'B17 KPIs unchanged');
      await sleep(700);
      await page.locator('#category-chart').scrollIntoViewIfNeeded();
      await sleep(300);
      p = await rowPoint();
      await page.mouse.click(p.x, p.y);
      await waitFor('B17 cleared', () => listedExpenses(page), (v) => v.length === 3);
      assert.equal(await shown(page, '#filter-chips'), false, 'B17 chips hidden');

      // B18
      await page.locator('#charts').scrollIntoViewIfNeeded();
      await page.click('.chart-tab[data-chart="trend"]');
      await page.waitForFunction(() => window.Chart.getChart(document.querySelector('#trend-chart')));
      await sleep(400);
      await page.locator('#trend-chart').scrollIntoViewIfNeeded();
      const col = await page.evaluate(() => {
        const canvas = document.querySelector('#trend-chart');
        const chart = window.Chart.getChart(canvas);
        const box = canvas.getBoundingClientRect();
        const el = chart.getDatasetMeta(1).data[2]; // Wife, 3 Mar
        return { x: box.left + el.x, y: box.top + (el.y + el.base) / 2 };
      });
      await page.mouse.click(col.x, col.y);
      await waitFor('B18 3 Mar only', () => listedExpenses(page), (v) => v.length === 1 && v[0].includes('Groceries'));
      assert.equal(await text(page, '.filter-chip'), '3 Mar ✕', 'B18 chip');

      // B19
      await page.click('#filter-clear');
      await page.locator('#everyday-toggle').scrollIntoViewIfNeeded();
      await page.click('#everyday-toggle');
      await waitText(page, '#kpi-title', 'Everyday spend');
      const everyday = {};
      for (const id of ['kpi-total', 'kpi-count', 'kpi-delta', 'kpi-burn', 'kpi-pace']) everyday[id] = await text(page, `#${id}`);
      assert.deepEqual(everyday, {
        'kpi-total': '₹7,930.50',
        'kpi-count': '2 expenses',
        'kpi-delta': '▲ ₹1,930.50 more (32%) than 1 Feb to 7 Feb',
        'kpi-burn': '₹1,133 a day',
        'kpi-pace': 'on pace for ₹35,121',
      }, 'B19');

      // B20
      await page.click('#everyday-toggle');
      await waitText(page, '#kpi-title', 'Total spend');
      await page.click('#export-btn');
      await page.waitForSelector('#export-sheet:not([hidden])');
      assert.equal(await page.getAttribute('[data-export-mode="view"]', 'aria-checked'), 'true');
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('#export-go')]);
      assert.equal(download.suggestedFilename(), 'miyabiwi-expenses_2026-03-01_to_2026-03-31.csv', 'B20 name');
      const csv = readFileSync(await download.path(), 'utf8');
      assert.ok(csv.startsWith('﻿'), 'B20 BOM');
      const lines = csv.slice(1).split('\r\n');
      assert.equal(lines.length, 5, `B20 four CRLF lines: ${JSON.stringify(lines)}`);
      assert.equal(lines[4], '', 'B20 ends with CRLF');
      assert.ok(!lines.slice(0, 4).some((l) => l.includes('\n')), 'B20 no bare LF');
      const dates = lines.slice(1, 4).map((l) => (l.match(/"(2026-\d\d-\d\d)"/) || [])[1]);
      assert.deepEqual(dates, ['2026-03-01', '2026-03-03', '2026-03-05'], 'B20 date order');
    });
  });

  await row('B21', async () => {
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await page.fill('#quick-text', 'Swiggy dinner');
      await page.click('#mic-btn');
      await waitSession(page, 1);
      await sr(page, () => { window.__sr.current.say('480'); window.__sr.current.end(); });
      await waitSession(page, 2);
      await sr(page, () => { window.__sr.current.fail('no-speech'); window.__sr.current.end(); });
      await waitFor('dictation ends', () => page.getAttribute('#mic-btn', 'aria-label'), (v) => v === 'Speak your expense');
      assert.equal(await page.inputValue('#quick-text'), 'Swiggy dinner 480');
      await waitText(page, '#pill-amount', '₹480');
      await sleep(400);
      assert.equal(posts(log).length, 0, 'nothing is sent');
    });
  });

  await row('B22', async () => {
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await setAutoAdd(page);
      await page.click('#mic-btn');
      await waitSession(page, 1);
      await sr(page, () => { window.__sr.current.say('Swiggy dinner four'); window.__sr.current.end(); });
      await waitSession(page, 2);
      await sr(page, () => { window.__sr.current.say('eighty'); window.__sr.current.end(); });
      await waitSession(page, 3);
      await sr(page, () => { window.__sr.current.fail('no-speech'); window.__sr.current.end(); });
      await waitFor('one POST', () => posts(log), (v) => v.length === 1);
      const body = JSON.parse(posts(log)[0].body);
      assert.equal(body.amount_paise, 48000);
      assert.equal(body.text, 'Swiggy dinner four eighty');
      await waitText(page, '#toast-text', 'Added ₹480 · Dining');
      assert.equal(await text(page, '#toast-action'), 'Undo');
      await sleep(300);
      assert.equal(posts(log).length, 1, 'exactly one POST');
    });
  });

  await row('B23', async () => {
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await setAutoAdd(page);
      await page.click('#mic-btn');
      await waitSession(page, 1);
      await sr(page, () => { window.__sr.current.say('Swiggy dinner 4'); window.__sr.current.end(); });
      await waitSession(page, 2);
      await sr(page, () => { window.__sr.current.say('80'); window.__sr.current.end(); });
      await waitSession(page, 3);
      await sr(page, () => { window.__sr.current.fail('no-speech'); window.__sr.current.end(); });
      await waitText(page, '#mic-status', 'Pick the amount, then tap Add.');
      assert.equal(posts(log).length, 0, 'no POST');
      const choices = await page.$$eval('#amount-choices .choice', (els) => els.map((el) => ({
        text: el.textContent.trim(), outlined: el.classList.contains('border-2'),
      })));
      assert.deepEqual(choices, [
        { text: '₹4', outlined: false }, { text: '₹80', outlined: true }, { text: '₹480', outlined: false },
      ]);
      await page.click('#amount-choices .choice[data-choice="480"]');
      await waitText(page, '#pill-description', 'Swiggy dinner');
      await page.click('#add-btn');
      await waitFor('POST sent', () => posts(log), (v) => v.length === 1);
      assert.equal(JSON.parse(posts(log)[0].body).amount_paise, 48000);
    });
  });

  await row('B24', async () => {
    await withPage({}, async ({ page }) => {
      await ready(page);
      await page.fill('#quick-text', 'Lunch');
      await page.click('#mic-btn');
      await waitSession(page, 1);
      await sr(page, () => { window.__sr.current.fail('not-allowed'); window.__sr.current.end(); });
      await waitText(page, '#mic-status', "The microphone is blocked for this site. Allow it in the browser's site settings, then tap the mic again.");
      assert.equal(await page.inputValue('#quick-text'), 'Lunch');
    });
  });

  await row('B25', async () => {
    await withPage({ voice: 'none' }, async ({ page }) => {
      await ready(page);
      assert.equal(await page.getAttribute('#mic-btn', 'aria-label'), 'Type the expense');
      assert.equal(await text(page, '#mic-status'), "Voice input isn't available in this browser. Use the mic key on your keyboard.");
      await page.click('#mic-btn');
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'quick-text');
    });
  });

  await row('B26', async () => {
    await withPage({ clockAt: new Date() }, async ({ page }) => {
      await ready(page);
      await sr(page, () => { window.__sr.autoEnd = false; });
      const now = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(now + 1000);
      await page.click('#mic-btn');
      let t = 0;
      const step = async (ms) => { await page.clock.runFor(ms); t += ms; };
      await step(1);
      await sr(page, () => window.__sr.current.say('Swiggy dinner', false));
      while (t + 2000 <= 58000) {
        await step(2000);
        await sr(page, () => window.__sr.current.say('Swiggy dinner', false));
      }
      await step(59900 - t);
      const counts = () => page.evaluate(() => ({ stops: window.__sr.stops, aborts: window.__sr.aborts }));
      assert.deepEqual(await counts(), { stops: 0, aborts: 0 }, 'nothing at 59.9 s');
      await step(100);
      assert.deepEqual(await counts(), { stops: 1, aborts: 0 }, 'stop() at 60 s');
      await sr(page, () => window.__sr.current.say('Swiggy dinner', false));
      await step(1900);
      assert.deepEqual(await counts(), { stops: 1, aborts: 0 }, 'no abort at 61.9 s');
      await step(100);
      assert.deepEqual(await counts(), { stops: 1, aborts: 1 }, 'abort() at 62 s');
      await waitText(page, '#mic-status', 'Stopped after 60 seconds.');
      assert.equal(await page.inputValue('#quick-text'), 'Swiggy dinner');
    });
  });

  await row('B27', async () => {
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await addText(page, 'Swiggy 480 done');
      await waitFor('POST answered', () => log.responses.filter((r) => r.method === 'POST'), (v) => v.length === 1 && v[0].json);
      const saved = log.responses.find((r) => r.method === 'POST').json.expense;
      assert.equal(saved.description, 'Swiggy');
      assert.equal(saved.amount_paise, 48000);
    });
  });

  // ---------------------------------------------------------------- Check 8: charts and Analytics
  await row('C1', async () => {
    // Spending charts: the readout follows the pointer, legend chips filter, Previous toggles.
    await seed(MARCH);
    await withPage({ clockAt: MARCH_CLOCK }, async ({ page }) => {
      await ready(page);
      await page.click('.view-tab[data-view="month"]');
      await waitText(page, '#period-label', 'March 2026');
      await page.waitForFunction(() => window.Chart && window.Chart.getChart(document.querySelector('#category-chart')));
      await page.locator('#charts').scrollIntoViewIfNeeded();
      await waitText(page, '#readout-label', 'Biggest: 🏠 Home & Rent');
      assert.equal(await text(page, '#readout-value'), '₹25,000');
      const rowAt = (i) => page.evaluate((k) => {
        const canvas = document.querySelector('#category-chart');
        const chart = window.Chart.getChart(canvas);
        const box = canvas.getBoundingClientRect();
        const meta = chart.getDatasetMeta(chart.data.datasets[0].data[k] !== null ? 0 : 1).data[k];
        return { x: box.left + (chart.chartArea.left + chart.chartArea.right) / 2, y: box.top + meta.y };
      }, i);
      let p = await rowAt(1);
      await page.mouse.move(p.x, p.y);
      await waitText(page, '#readout-label', '🛒 Groceries');
      assert.equal(await text(page, '#readout-value'), '₹4,250.50');
      assert.match(await text(page, '#readout-side'), /Wife ₹4,250.50/);
      await page.mouse.move(2, 2);
      await waitText(page, '#readout-label', 'Biggest: 🏠 Home & Rent');

      // Legend chip: Wife only, in the chart and the list, without scrolling away
      const before = await page.$eval('#scroll', (el) => el.scrollTop);
      await page.click('[data-legend-user="Wife"]');
      await waitText(page, '.filter-chip', 'Wife ✕');
      assert.equal(await page.getAttribute('[data-legend-user="Wife"]', 'aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => window.Chart.getChart(document.querySelector('#category-chart')).isDatasetVisible(0)), false, 'Husband bars hidden');
      await waitText(page, '#readout-label', 'Biggest: 🛒 Groceries');
      assert.equal(await page.$eval('#scroll', (el) => el.scrollTop), before, 'legend tap does not scroll');
      await page.click('[data-legend-user="Wife"]');
      await waitFor('filter cleared', () => shown(page, '#filter-chips'), (v) => v === false);

      // Tap a bar: the selection panel names it, Clear lifts it
      p = await rowAt(0);
      await page.mouse.click(p.x, p.y);
      await waitText(page, '#chart-selection-text', '🏠 Home · 1 expense · ₹25,000');
      await page.click('#chart-selection-clear');
      await waitFor('selection cleared', () => shown(page, '#chart-selection'), (v) => v === false);
      assert.equal(await shown(page, '#filter-chips'), false);

      // By day: the Previous line can be hidden
      await page.click('.chart-tab[data-chart="trend"]');
      await page.waitForSelector('[data-legend-previous]');
      assert.equal(await page.getAttribute('[data-legend-previous]', 'aria-checked'), 'true');
      await waitText(page, '#readout-label', 'Average a day');
      await page.click('[data-legend-previous]');
      await page.waitForSelector('[data-legend-previous][aria-checked="false"]');
      assert.equal(await page.evaluate(() => window.Chart.getChart(document.querySelector('#trend-chart')).isDatasetVisible(2)), false, 'Previous hidden');
    });
  });

  await row('C2', async () => {
    // Analytics: income through the sheet, a goal, a one-off, an edit, and month navigation.
    const today = TODAY();
    const month = today.slice(0, 7);
    const monthStart = `${month}-01`;
    const prevMonth = addMonths(monthStart, -1);
    await seed([
      { user: 'Husband', text: 'Rent', paise: 2000000, category: 'Home & Rent', date: monthStart },
      { user: 'Wife', text: 'Groceries', paise: 300000, category: 'Groceries', date: today },
    ]);
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await page.click('.app-tab[data-tab="analytics"]');
      await page.waitForSelector('#an-body:not([hidden])');
      assert.equal(await page.evaluate(() => window.location.hash), '#analytics');
      assert.equal(await shown(page, '#composer'), false, 'composer hidden on Analytics');
      assert.equal(await text(page, '#an-month-label'), formatDate(monthStart, 'month'));
      assert.equal(await text(page, '#an-hero-label'), 'Spent so far');
      assert.equal(await text(page, '#an-hero-value'), '₹23,000');
      assert.ok(await shown(page, '#an-income-empty'), 'empty income note');
      assert.match(await text(page, '#an-insight-list'), /Add your monthly income/);
      assert.equal(await page.isDisabled('#an-next'), true, 'no future months');

      // Monthly salary, for the profile on this phone (Wife)
      await page.click('#an-add-income');
      await page.waitForSelector('#income-sheet:not([hidden])');
      assert.equal(await page.getAttribute('.income-kind[data-income-kind="monthly"]', 'aria-checked'), 'true');
      assert.equal(await page.getAttribute('.income-user[data-income-user="Wife"]', 'aria-checked'), 'true');
      assert.equal(await page.inputValue('#income-when'), month);
      await page.fill('#income-amount', '85,000');
      await page.click('#income-save');
      await waitText(page, '#toast-text', 'Income added');
      const post = log.requests.find((r) => r.method === 'POST' && r.url.endsWith('/api/incomes'));
      const body = JSON.parse(post.body);
      assert.deepEqual({ ...body, client_id: typeof body.client_id }, {
        client_id: 'string', kind: 'monthly', user_name: 'Wife', amount_paise: 8500000, start: month,
      });
      await waitText(page, '#an-income', '₹85,000');
      assert.match(await text(page, '#an-hero-label'), /^On track to save$/);
      assert.match(await text(page, '#an-income-list'), /Salary Monthly since \w{3} \d{4} ₹85,000/);
      if (today !== addDays(addMonths(monthStart, 1), -1)) assert.ok(await shown(page, '#an-safe'), 'safe to spend shows');

      // Savings goal
      await page.click('#an-goal-btn');
      await page.waitForSelector('#goal-sheet:not([hidden])');
      await page.fill('#goal-amount', '30000');
      await page.click('#goal-form button[type="submit"]');
      await waitText(page, '#toast-text', 'Goal saved');
      await waitFor('goal text', () => text(page, '#an-goal-text'), (v) => v.startsWith('Goal ₹30,000'));
      assert.equal(await text(page, '#an-goal-btn'), 'Edit goal');

      // One-off
      await page.click('#an-add-income');
      await page.click('.income-kind[data-income-kind="one_off"]');
      assert.equal(await page.getAttribute('#income-when', 'type'), 'date');
      assert.equal(await page.inputValue('#income-when'), today);
      await page.fill('#income-amount', '5000');
      await page.fill('#income-description', 'Bonus');
      await page.click('#income-save');
      await waitText(page, '#an-income', '₹90,000');
      assert.equal(await page.locator('#an-income-list [data-income-id]').count(), 2);

      // Edit the salary in its first month: the whole entry changes
      await page.click('#an-income-list [data-income-id] >> text=Salary');
      await page.waitForSelector('#income-sheet:not([hidden])');
      assert.equal(await text(page, '#income-title'), 'Edit income');
      assert.equal(await shown(page, '#income-kind-row'), false);
      assert.equal(await page.inputValue('#income-amount'), '85000');
      await page.fill('#income-amount', '90000');
      await page.click('#income-save');
      await waitText(page, '#toast-text', 'Income updated');
      await waitText(page, '#an-income', '₹95,000');
      const patch = log.requests.find((r) => r.method === 'PATCH' && r.url.includes('/api/incomes/'));
      assert.deepEqual(JSON.parse(patch.body), { expected_version: 1, amount_paise: 9000000 });

      // The month before: the salary starts this month, so nothing counts there
      await page.click('#an-prev');
      await waitText(page, '#an-month-label', formatDate(prevMonth, 'month'));
      await page.waitForFunction(() => document.querySelector('#an-body').style.opacity === '');
      assert.ok(await shown(page, '#an-income-empty'), 'no income last month');
      assert.equal(await text(page, '#an-hero-label'), 'Spent');
      await page.click('#an-next');
      await waitText(page, '#an-month-label', formatDate(monthStart, 'month'));

      // Tap targets
      const small = await page.$$eval('#an-prev, #an-next, #an-month, #an-add-income, #an-goal-btn, #an-income-list [data-income-id], .app-tab',
        (els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length);
      assert.equal(small, 0, 'Analytics controls are at least 44 px');

      await page.click('.app-tab[data-tab="spending"]');
      await ready(page);
      assert.ok(await shown(page, '#composer'), 'composer back on Spending');
    });
  });

  await row('C3', async () => {
    // Analytics charts: a category opens its expenses on Spending; a month in the trend opens that month.
    const today = TODAY();
    const monthStart = `${today.slice(0, 7)}-01`;
    const prevMonth = addMonths(monthStart, -1);
    await seed([
      { user: 'Wife', text: 'Dinner out', paise: 240000, category: 'Dining Out', date: today },
      { user: 'Husband', text: 'Groceries', paise: 120000, category: 'Groceries', date: today },
      { user: 'Wife', text: 'Dinner out', paise: 90000, category: 'Dining Out', date: addDays(prevMonth, 2) },
    ]);
    await withPage({}, async ({ page }) => {
      await ready(page);
      await page.click('.app-tab[data-tab="analytics"]');
      await page.waitForSelector('#an-body:not([hidden])');
      await page.waitForFunction(() => window.Chart.getChart(document.querySelector('#an-cats-chart')));
      await page.locator('#an-cats-chart').scrollIntoViewIfNeeded();
      await waitFor('cats readout', () => text(page, '#an-cats-label'), (v) => v.includes('Dining Out'));
      const bar = await page.evaluate(() => {
        const canvas = document.querySelector('#an-cats-chart');
        const chart = window.Chart.getChart(canvas);
        const box = canvas.getBoundingClientRect();
        const el = chart.getDatasetMeta(0).data[0];
        return { x: box.left + (chart.chartArea.left + chart.chartArea.right) / 2, y: box.top + el.y };
      });
      await page.mouse.click(bar.x, bar.y);
      await ready(page);
      await waitText(page, '#period-label', formatDate(monthStart, 'month'));
      await waitText(page, '.filter-chip', 'Dining ✕');
      await waitFor('dining only', () => listedExpenses(page), (v) => v.length === 1 && v[0].includes('Dinner out'));

      await page.click('.app-tab[data-tab="analytics"]');
      await page.waitForFunction(() => window.Chart.getChart(document.querySelector('#an-trend-chart')));
      await page.locator('#an-trend-chart').scrollIntoViewIfNeeded();
      const col = await page.evaluate(() => {
        const canvas = document.querySelector('#an-trend-chart');
        const chart = window.Chart.getChart(canvas);
        const box = canvas.getBoundingClientRect();
        const el = chart.getDatasetMeta(2).data[4];
        return { x: box.left + el.x, y: box.top + chart.chartArea.bottom - 10 };
      });
      await page.mouse.click(col.x, col.y);
      await waitText(page, '#an-month-label', formatDate(prevMonth, 'month'));
      await page.waitForFunction(() => document.querySelector('#an-body').style.opacity === '');
      assert.equal(await text(page, '#an-hero-value'), '₹900');
    });
  });

  await row('C4', async () => {
    // Card colour: Mint by default, Peach or Sky from the menu, kept on this phone.
    const cardBg = (page) => page.$eval('#kpi-card', (el) => getComputedStyle(el).backgroundColor);
    await withPage({}, async ({ page }) => {
      await ready(page);
      assert.equal(await cardBg(page), 'rgb(216, 243, 230)', 'mint by default');
      await page.click('#profile-chip');
      await page.waitForSelector('#menu:not([hidden])');
      assert.equal(await page.getAttribute('[data-hero-option="mint"]', 'aria-checked'), 'true');
      const small = await page.$$eval('[data-hero-option]', (els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length);
      assert.equal(small, 0, 'colour options are at least 44 px');
      await page.click('[data-hero-option="peach"]');
      assert.equal(await page.getAttribute('[data-hero-option="peach"]', 'aria-checked'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await cardBg(page), 'rgb(255, 229, 217)', 'peach');
      await page.reload();
      await ready(page);
      assert.equal(await cardBg(page), 'rgb(255, 229, 217)', 'peach after a reload');
      await page.click('#profile-chip');
      await page.click('[data-hero-option="sky"]');
      await page.keyboard.press('Escape');
      assert.equal(await cardBg(page), 'rgb(220, 236, 255)', 'sky');
      await page.click('#profile-chip');
      await page.click('[data-hero-option="mint"]');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.hero), undefined);
    });
  });

  // ---------------------------------------------------------------- Check 9: Bundles
  await row('D1', async () => {
    // A bundle note typed on Spending goes to the Bundles tab, never to the expense list.
    await withPage({}, async ({ page, log }) => {
      await ready(page);
      await page.fill('#quick-text', 'took out 2 bundles yesterday from locker');
      await waitText(page, '#pill-amount', '2 bundles · ₹1,00,000');
      assert.match(await text(page, '#pill-category'), /Bundles/);
      assert.equal(await text(page, '#pill-date'), 'Yesterday');
      await page.click('#add-btn');
      await waitFor('toast', () => text(page, '#toast-text'), (t) => /Added 2 bundles · ₹1,00,000 to Bundles/.test(t));
      assert.equal(posts(log).length, 0, 'no expense was posted');
      assert.equal(await page.inputValue('#quick-text'), '');
      const saved = (await apiCall('GET', '/bundles')).data.bundles;
      assert.deepEqual(saved.map((b) => [b.bundles, b.withdrawn_on, b.note, b.user_name]), [[2, addDays(TODAY(), -1), 'Locker', 'Wife']]);

      // Tapping the Bundles chip keeps a note as an expense.
      await page.fill('#quick-text', '3 bands');
      await waitText(page, '#pill-amount', '3 bundles · ₹1,50,000');
      await page.click('#pill-category');
      await waitText(page, '#pill-amount', '₹3');

      // On the Bundles tab every note is a bundle note, with the totals and list on top.
      await page.fill('#quick-text', '');
      await page.click('.app-tab[data-tab="bundles"]');
      await page.waitForSelector('#bn-body:not([hidden])');
      assert.equal(await shown(page, '#composer'), true);
      assert.equal(await page.getAttribute('#quick-text', 'placeholder'), '2 bundles yesterday');
      await page.fill('#quick-text', 'one lakh fifty thousand');
      await waitText(page, '#pill-amount', '3 bundles · ₹1,50,000');
      assert.equal(await shown(page, '#pill-category'), false);
      await page.click('#add-btn');
      await waitFor('two rows', () => page.$$eval('[data-bundle-id]', (els) => els.length), (n) => n === 2);
      await waitText(page, '#bn-all', '5 bundles');

      // A count and an amount that disagree ask which one.
      await page.fill('#quick-text', 'took out 3 bundles 1 lakh');
      await page.waitForSelector('#amount-choices:not([hidden])');
      await page.click('#amount-choices [data-choice="150000"]');
      await waitText(page, '#pill-amount', '3 bundles · ₹1,50,000');
      await page.fill('#quick-text', '');

      // Edit: bundles and amount follow each other.
      await page.click('[data-bundle-id]');
      await page.waitForSelector('#bundle-sheet:not([hidden])');
      await page.fill('#bundle-count', '2.5');
      assert.equal(await page.inputValue('#bundle-amount'), '125000');
      await page.click('#bundle-save');
      await page.waitForSelector('#bundle-sheet', { state: 'hidden' });
      await waitText(page, '#bn-all', '4.5 bundles');

      // Delete with undo.
      await page.click('[data-bundle-id]');
      await page.click('#bundle-delete');
      await waitFor('one row', () => page.$$eval('[data-bundle-id]', (els) => els.length), (n) => n === 1);
      await page.click('#toast-action');
      await waitFor('two rows again', () => page.$$eval('[data-bundle-id]', (els) => els.length), (n) => n === 2);

      // The tab survives a reload through its address, and the header fits a 320 px phone.
      await page.reload();
      await page.waitForSelector('#bn-body:not([hidden])');
      await page.setViewportSize({ width: 320, height: 640 });
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(sw, 320, 'no sideways scroll at 320 px');
    });
  });

  // ---------------------------------------------------------------- Check 7
  for (const size of [PHONE, SMALL]) {
    const tag = `@${size.width}x${size.height}`;

    await row(`L1-L2,L5${tag}`, async () => {
      await seed([
        { text: 'Uber', paise: 22000, category: 'Transport & Fuel', date: TODAY() },
        { text: 'Zepto groceries', paise: 125050, date: TODAY() },
        { user: 'Husband', text: 'Swiggy dinner', paise: 48000, date: TODAY() },
      ]);
      await withPage({ size }, async ({ page }) => {
        await ready(page);
        await page.waitForSelector('[data-expense]');
        const m = await page.evaluate(() => {
          const composer = document.querySelector('#composer').getBoundingClientRect();
          const first = document.querySelector('[data-expense]').getBoundingClientRect();
          const root = document.documentElement;
          return {
            composerBottom: composer.bottom, composerTop: composer.top, firstTop: first.top,
            ih: window.innerHeight, iw: window.innerWidth, sh: root.scrollHeight, sw: root.scrollWidth,
          };
        });
        assert.equal(Math.round(m.composerBottom), m.ih, `L1 composer bottom ${JSON.stringify(m)}`);
        assert.equal(m.sh, m.ih, `L1 scrollHeight ${JSON.stringify(m)}`);
        assert.equal(m.sw, m.iw, `L1 scrollWidth ${JSON.stringify(m)}`);
        assert.ok(m.firstTop <= 480, `L2 first row at y=${m.firstTop}`);
        assert.ok(m.firstTop < m.composerTop, `L2 first row above the composer ${JSON.stringify(m)}`);

        await page.fill('#quick-text', 'Dolo 650 30');
        await page.waitForSelector('#amount-choices:not([hidden])');
        const c = await page.evaluate(() => {
          const r = document.querySelector('#composer').getBoundingClientRect();
          return { h: r.height, bottom: r.bottom, ih: window.innerHeight };
        });
        assert.ok(c.h <= 200, `L5 composer is ${c.h} px tall`);
        assert.equal(Math.round(c.bottom), c.ih, `L5 composer bottom ${JSON.stringify(c)}`);
      });
    });

    await row(`L3,L7-L11${tag}`, async () => {
      await seed([...MARCH, { text: 'Swiggy dinner 480', date: '2026-03-06' }]);
      await withPage({ size, clockAt: MARCH_CLOCK }, async ({ page }) => {
        await ready(page);
        await page.click('.view-tab[data-view="month"]');
        await waitText(page, '#period-label', 'March 2026');
        await page.waitForSelector('[data-expense]');
        await page.waitForFunction(() => window.Chart && window.Chart.getChart(document.querySelector('#category-chart')));

        // L3: every control at least 44 x 44, each made visible in turn
        const small = [];
        const measure = async (selector, expectAtLeast = 1) => {
          const found = await page.$$eval(selector, (els) => els
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { w: r.width, h: r.height, name: el.id || el.dataset.view || el.dataset.chart || el.dataset.action || el.textContent.trim().slice(0, 16) };
            }));
          assert.ok(found.length >= expectAtLeast, `L3 ${selector}: ${found.length} visible, want ${expectAtLeast}`);
          for (const f of found) if (f.w < 44 - 0.01 || f.h < 44 - 0.01) small.push(`${selector} ${f.name} ${f.w}x${f.h}`);
        };
        await measure('.view-tab', 3);
        for (const id of ['#prev-btn', '#next-btn', '#period-btn', '#profile-chip', '#quick-text', '#mic-btn', '#add-btn',
          '#filter-category', '#review-chip', '#export-btn', '#everyday-toggle']) await measure(id);
        await measure('.person-card', 2);
        await measure('.chart-tab', 2);
        await measure('.app-tab', 2);
        await measure('.legend-chip', 2);
        await measure('[data-expense] [data-action="edit"]', 4);
        await measure('[data-expense] [data-action="category"]', 4);
        await page.click('#prev-btn');
        await page.waitForSelector('#today-btn:not([hidden])');
        await measure('#today-btn');
        await page.click('#today-btn');
        await waitText(page, '#period-label', 'March 2026');
        await page.waitForSelector('[data-expense]');
        await page.click('#kpi-wife-card');
        await measure('.filter-chip', 1);
        await page.click('#filter-clear');
        const firstRow = page.locator('[data-expense]').first();
        await firstRow.locator('[data-action="category"]').click();
        await measure('.tray [data-tray-category]', 9);

        // L9 needs a tray open: check colours now
        const HUSBAND = 'rgb(37, 125, 224)';
        const WIFE = 'rgb(244, 114, 48)';
        const colours = await page.evaluate(() => {
          const bg = (el) => getComputedStyle(el).backgroundColor;
          const one = (sel) => bg(document.querySelector(sel));
          const all = (sel) => Array.from(document.querySelectorAll(sel)).map(bg);
          const paints = (el) => {
            const s = getComputedStyle(el);
            return [s.backgroundColor, s.color, s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor];
          };
          return {
            husbandDiscs: all('#expense-list .person-disc[aria-label="Husband"]'),
            wifeDiscs: all('#expense-list .person-disc[aria-label="Wife"]'),
            husbandDot: one('#kpi-husband-card .person-dot'),
            wifeDot: one('#kpi-wife-card .person-dot'),
            husbandSplit: one('#split-husband'),
            wifeSplit: one('#split-wife'),
            neutral: [
              ...Array.from(document.querySelectorAll('.tray [data-tray-category]')),
              document.querySelector('#pill-category'),
              ...Array.from(document.querySelectorAll('[data-expense] [data-action="category"]')),
            ].map(paints),
          };
        });
        assert.ok(colours.husbandDiscs.length > 0 && colours.husbandDiscs.every((c) => c === HUSBAND), `L9 Husband discs ${colours.husbandDiscs}`);
        assert.ok(colours.wifeDiscs.length > 0 && colours.wifeDiscs.every((c) => c === WIFE), `L9 Wife discs ${colours.wifeDiscs}`);
        assert.equal(colours.husbandDot, HUSBAND, 'L9 Husband dot');
        assert.equal(colours.wifeDot, WIFE, 'L9 Wife dot');
        assert.equal(colours.husbandSplit, HUSBAND, 'L9 Husband split');
        assert.equal(colours.wifeSplit, WIFE, 'L9 Wife split');
        assert.ok(colours.neutral.length >= 13, 'L9 neutral controls found');
        assert.ok(!colours.neutral.flat().some((c) => c === HUSBAND || c === WIFE), 'L9 categories never wear a person colour');
        await page.keyboard.press('Escape');

        // Pill and choices for L3, L7, L8
        await page.fill('#quick-text', 'Dolo 650 30');
        await page.waitForSelector('#amount-choices:not([hidden])');
        await measure('.pill-chip', 5);
        await measure('.choice', 3);
        if (small.length) assert.fail(`L3 under 44 px: ${small.join('; ')}`);

        await page.fill('#quick-text', 'chai 20');
        await waitText(page, '#pill-amount', '₹20');
        const numbers = await page.evaluate(() => {
          const els = ['#kpi-total', '#kpi-husband', '#kpi-wife', '#pill-amount'].map((s) => document.querySelector(s))
            .concat(Array.from(document.querySelectorAll('.row-amount, .day-total')));
          return els.map((el) => ({ text: el.textContent.trim(), tabular: getComputedStyle(el).fontVariantNumeric }));
        });
        assert.ok(numbers.length >= 10, 'L7 elements found');
        const badMoney = numbers.filter((n) => !/^₹[\d,]+(\.\d{2})?$/.test(n.text));
        assert.deepEqual(badMoney, [], 'L7 money format');
        const notTabular = numbers.filter((n) => !n.tabular.includes('tabular-nums'));
        assert.deepEqual(notTabular, [], 'L8 tabular numbers');

        // L10
        await page.click('.chart-tab[data-chart="category"]');
        const box = await page.evaluate(() => ({
          h: document.querySelector('#category-chart-box').getBoundingClientRect().height,
          label: document.querySelector('#category-chart').getAttribute('aria-label'),
        }));
        assert.equal(box.h, 130, 'L10 chart box height');
        assert.ok(box.label.startsWith('Spending by category.'), `L10 aria-label ${box.label}`);

        // L11
        const fontSize = (sel) => page.$eval(sel, (el) => parseFloat(getComputedStyle(el).fontSize));
        const sizes = { 'quick-text': await fontSize('#quick-text') };
        await page.click('#pill-amount');
        await page.waitForSelector('#draft-amount:not([hidden])');
        sizes['draft-amount'] = await fontSize('#draft-amount');
        await page.keyboard.press('Escape');
        await page.click('#pill-description');
        await page.waitForSelector('#draft-description:not([hidden])');
        sizes['draft-description'] = await fontSize('#draft-description');
        await page.keyboard.press('Escape');
        await page.locator('[data-expense] [data-action="edit"]').first().click();
        await page.waitForSelector('#sheet:not([hidden])');
        sizes['edit-amount'] = await fontSize('#edit-amount');
        for (const [id, px] of Object.entries(sizes)) assert.ok(px >= 16, `L11 #${id} is ${px} px`);
      });
    });
  }

  // ---------------------------------------------------------------- Check 10: logins and the guest demo
  const everything = async () => JSON.stringify([
    await serverRows(), (await apiCall('GET', '/incomes')).data, (await apiCall('GET', '/bundles')).data, (await apiCall('GET', '/settings')).data,
  ]);
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await row('G1', async () => {
    await seed([{ text: 'Secret dinner', paise: 77700, category: 'Dining Out', date: TODAY() }]);
    const before = await everything();
    await withPage({ guest: true }, async ({ context, page, log }) => {
      await ready(page);
      assert.ok(await shown(page, '#demo-bar'), 'the demo says it is one');
      assert.equal(await shown(page, '#login'), false, 'a new guest lands straight in the demo');
      assert.ok((await listedExpenses(page)).length >= 3, 'sample entries');
      assert.ok(!(await page.content()).includes('Secret dinner'));
      await addText(page, 'chai 77');
      await waitFor('guest entry listed', () => listedExpenses(page), (v) => v.some((t) => /chai/i.test(t) && t.includes('₹77')));
      await page.click('[data-tab="analytics"]');
      await page.waitForSelector('#an-hero', { state: 'visible' });
      await waitFor('analytics drawn', () => text(page, '#analytics-view'), (v) => v.includes('Salary'));
      await page.click('[data-tab="bundles"]');
      await waitFor('sample bundles', () => text(page, '#bundles-view'), (v) => v.includes('locker'));
      await addText(page, '2 bundles yesterday');
      await waitFor('guest bundle', () => text(page, '#toast-text'), (v) => v.includes('Added 2 bundles'));
      await page.click('[data-tab="spending"]');
      const paths = [...new Set(log.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`))];
      assert.deepEqual(paths, ['GET /api/me'], 'a guest sends nothing but the login check');
      assert.deepEqual(await context.cookies(), []);
      const stored = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
      assert.ok(!/chai|outbox/i.test(stored), stored);
      await page.reload();
      await ready(page);
      assert.ok(!(await listedExpenses(page)).some((t) => /chai/i.test(t)), 'a reload starts the demo over');
    });
    assert.equal(await everything(), before, 'the couple\'s data did not change');
  });

  await row('G2', async () => {
    // A phone from before logins, with an entry that was never sent.
    const id = randomUUID();
    const fields = { user_name: 'Wife', description: 'Old chai', amount_paise: 2000, category: 'Dining Out', is_auto_categorized: 1, expense_date: TODAY(), raw_text: 'old chai 20' };
    const outbox = [{ client_id: id, status: 'queued', attempts: 1, fields, payload: { client_id: id, user_name: 'Wife', text: 'old chai 20', today: TODAY() } }];
    await withPage({ guest: true, storage: { 'mbw.user': 'Wife', 'mbw.outbox.v1': JSON.stringify(outbox) } }, async ({ page }) => {
      await page.waitForSelector('#login:not([hidden])');
      await page.click('#login-demo');
      await addText(page, 'demo tea 11');
      await waitFor('demo entry', () => listedExpenses(page), (v) => v.some((t) => /demo tea/i.test(t)));
      assert.equal((await serverRows()).length, 0, 'the old entry waits for a login');
      await page.click('#demo-login');
      await page.fill('#login-email', WIFE.email);
      await page.fill('#login-password', 'not the password');
      await page.click('#login-submit');
      await waitText(page, '#login-error', 'That email and password do not match.', 15000);
      await page.fill('#login-password', WIFE.password);
      await page.click('#login-submit');
      await page.waitForSelector('#demo-bar', { state: 'hidden', timeout: 15000 });
      await waitFor('the old entry is sent', serverRows, (v) => v.length === 1 && v[0].description === 'Old chai');
      assert.ok(!(await listedExpenses(page)).some((t) => /demo tea|Swiggy/i.test(t)), 'nothing from the demo came along');
      // Log out: back to the demo, and nothing of theirs is left.
      await page.click('#profile-chip');
      assert.match(await text(page, '#account'), /Logged in as Wife wife@example.com/);
      await page.click('#logout-btn');
      await page.waitForSelector('#demo-bar:not([hidden])');
      await ready(page);
      assert.equal(await shown(page, '#login'), false);
      assert.ok(!(await listedExpenses(page)).some((t) => /old chai/i.test(t)));
    });
  });

  await row('G3', async () => {
    // A login that ended elsewhere: entries wait on the phone and go out after logging in again.
    await withPage({}, async ({ context, page }) => {
      await ready(page);
      await context.clearCookies();
      await addText(page, 'late chai 30');
      await page.waitForSelector('#login:not([hidden])');
      await page.click('#login [aria-label="Close"]');
      await waitText(page, '#banner-text', 'You are logged out on this phone.');
      await waitFor('entry waits', () => listed(page), (v) => v.some((t) => /late chai/i.test(t) && t.includes('Waiting to sync')));
      await page.click('#banner-action');
      await page.fill('#login-email', WIFE.email);
      await page.fill('#login-password', WIFE.password);
      await page.click('#login-submit');
      await waitFor('entry sent', serverRows, (v) => v.length === 1 && /late chai/i.test(v[0].description), 15000);
    });
  });

  await row('G4', async () => {
    // Invite the partner; they set a login up from the link on a second phone.
    await withPage({}, async ({ page }) => {
      await ready(page);
      await page.click('#profile-chip');
      await page.click('#invite-btn');
      await page.waitForSelector('#invite-box:not([hidden])');
      const code = await text(page, '#invite-code');
      assert.match(code, /^\w{4}-\w{4}-\w{4}$/);
      await withPage({ guest: true, size: SMALL }, async ({ page: other }) => {
        await ready(other);
        await other.goto(`${BASE}/#join=${code}`);
        await other.waitForSelector('#login:not([hidden])');
        assert.equal(await other.inputValue('#login-code'), code);
        assert.equal(await shown(other, '#login-person'), false, 'the invite says who they are');
        assert.ok(await noOverflow(other));
        await other.fill('#login-email', 'husband@example.com');
        await other.fill('#login-password', 'short');
        await other.click('#login-submit');
        await waitText(other, '#login-error', `Use at least ${AUTH.PASSWORD_MIN} characters.`);
        await other.fill('#login-password', 'husband password');
        await other.click('#login-submit');
        await other.waitForSelector('#demo-bar', { state: 'hidden', timeout: 15000 });
        await ready(other);
        await addText(other, 'petrol 500');
        await waitFor('his entry', serverRows, (v) => v.length === 1 && v[0].user_name === 'Husband');
        await other.click('#profile-chip');
        assert.match(await text(other, '#account'), /Logged in as Husband/);
      });
    });
  });

  await row('L4@360x640', async () => {
    await withPage({ size: SMALL, storage: { 'mbw.view': 'week' } }, async ({ page }) => {
      await ready(page);
      await page.fill('#explore-date', '2026-09-23');
      await waitFor('week of 21 Sept', () => page.inputValue('#explore-date'), (v) => v === '2026-09-23');
      await page.waitForSelector('#today-btn:not([hidden])');
      await page.waitForSelector('#load-progress[hidden]', { state: 'attached' });
      const label = await page.$eval('#period-label', (el) => ({ text: el.textContent, sw: el.scrollWidth, cw: el.clientWidth }));
      assert.match(label.text, /^21 Sep\S* to 27 Sep\S*$/, `L4 label ${label.text}`);
      assert.ok(label.sw <= label.cw, `L4 label is cut off: ${JSON.stringify(label)}`);
    });
  });

  await row('L6@375x420', async () => {
    await seed([{ text: 'Uber', paise: 22000, category: 'Transport & Fuel', date: TODAY() }]);
    await withPage({ size: { width: 375, height: 420 } }, async ({ page }) => {
      await ready(page);
      await page.focus('#quick-text');
      const m = await page.evaluate(() => {
        const c = document.querySelector('#composer').getBoundingClientRect();
        const q = document.querySelector('#quick-text').getBoundingClientRect();
        return { top: c.top, bottom: c.bottom, qTop: q.top, qBottom: q.bottom, ih: window.innerHeight };
      });
      assert.ok(m.top >= 0 && m.bottom <= m.ih + 0.5, `L6 composer inside the viewport ${JSON.stringify(m)}`);
      assert.ok(m.qTop >= 0 && m.qBottom <= m.ih, `L6 #quick-text visible ${JSON.stringify(m)}`);
      assert.ok(await page.isVisible('#quick-text'));
    });
  });
}

// ---------------------------------------------------------------------------
async function main() {
  const health = await apiCall('GET', '/health').catch(() => null);
  if (!health || health.status !== 200) {
    console.error(`No server at ${BASE}. Start one with: npm run dev:check`);
    process.exit(2);
  }
  await logIn();
  const { chromium } = await loadPlaywright();
  browser = await chromium.launch();
  try {
    await checks();
  } finally {
    await browser.close();
    await wipe().catch(() => {});
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} rows passed.`);
  if (failed.length) {
    console.log(`Failed: ${failed.map((r) => r.id).join(', ')}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
