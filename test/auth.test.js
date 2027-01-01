// Logins, and the wall between households and guests.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { deriveKey, formatCode, normalizeCode, normalizeEmail } from '../public/shared/auth.js';
import { AUTH_BINDINGS, SETUP_CODE, claim, post, testKey } from './helpers.js';

const start = (bindings = {}) => new Miniflare({
  modules: true,
  scriptPath: 'src/index.js',
  modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }, { type: 'Text', include: ['**/*.sql'] }],
  compatibilityDate: '2026-07-01',
  d1Databases: ['DB'],
  bindings: { ...AUTH_BINDINGS, SIGNUPS: 'open', ...bindings },
});

let mf;
let owner; // Wife of household 1
before(async () => { mf = start(); owner = await claim(mf); });
after(() => mf.dispose());

// Each test comes from its own address, so the limit on tries does not leak between tests.
let address = 0;
const from = () => { address += 1; return { 'CF-Connecting-IP': `10.0.0.${address}` }; };

async function call(method, path, body, cookie, headers = {}, worker = mf) {
  const res = await worker.dispatchFetch(`http://localhost${path}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json(), headers: res.headers };
}
const signup = async (email, person = 'Husband') => post(mf, '/api/auth/signup', { email, person, key: await testKey(email) }, from());

const PRIVATE = [
  ['GET', '/api/expenses?start=2026-01-01&end=2026-12-31'], ['GET', '/api/report?start=2026-01-01&end=2026-12-31'],
  ['POST', '/api/expenses'], ['PATCH', '/api/expenses/1'], ['DELETE', '/api/expenses/1'], ['POST', '/api/expenses/1/restore'],
  ['GET', '/api/incomes'], ['POST', '/api/incomes'], ['PATCH', '/api/incomes/1'], ['DELETE', '/api/incomes/1'],
  ['GET', '/api/bundles'], ['POST', '/api/bundles'], ['PATCH', '/api/bundles/1'], ['DELETE', '/api/bundles/1'], ['POST', '/api/bundles/1/restore'],
  ['GET', '/api/settings'], ['PUT', '/api/settings'], ['GET', '/api/analytics'], ['POST', '/api/auth/invite'],
];

test('without a login every private route answers 401 and stores nothing', async () => {
  const db = await mf.getD1Database('DB');
  const count = async () => (await db.prepare('SELECT (SELECT COUNT(*) FROM expenses) + (SELECT COUNT(*) FROM incomes) + (SELECT COUNT(*) FROM cash_bundles) + (SELECT COUNT(*) FROM settings) AS n').first()).n;
  const before = await count();
  for (const [method, path] of PRIVATE) {
    for (const cookie of [null, `mbw_session=${'0'.repeat(64)}`, 'mbw_session=x']) {
      const body = method === 'GET' || method === 'DELETE' ? undefined : { user_name: 'Wife', text: 'chai 20', savings_goal_paise: 100 };
      const res = await call(method, path, body, cookie);
      assert.equal(res.status, 401, `${method} ${path}`);
      assert.equal(res.data.code, 'login_required');
    }
  }
  assert.equal(await count(), before);
  assert.equal((await call('GET', '/api/me')).data.member, null);
});

test('the private route list above covers every route in the Worker', () => {
  const source = readFileSync('src/index.js', 'utf8');
  const guarded = source.slice(source.indexOf('await requireMember('));
  const open = source.slice(source.indexOf('async function route('), source.indexOf('await requireMember('));
  assert.deepEqual([...open.matchAll(/path === '([^']+)'/g)].map((m) => m[1]), ['/api/health', '/api/categories', '/api/parse']);
  for (const [, path] of guarded.matchAll(/path === '([^']+)'/g)) {
    assert.ok(PRIVATE.some(([, p]) => p.split('?')[0] === path), path);
  }
});

test('the setup code opens the original wallet once', async () => {
  const again = await post(mf, '/api/auth/join', { code: SETUP_CODE, email: 'thief@example.com', person: 'Husband', key: await testKey('x') }, from());
  assert.equal(again.status, 400);
  assert.equal(again.data.code, 'invalid_code');
  const me = await call('GET', '/api/me', undefined, owner);
  assert.equal(me.data.member.household_id, 1);
  assert.equal(me.data.member.person, 'Wife');
  assert.equal(me.data.partner, null);
});

test('login: right and wrong passwords, the cookie, and logout', async () => {
  const wrong = await post(mf, '/api/auth/login', { email: 'wife@example.com', key: await testKey('nope') }, from());
  assert.equal(wrong.status, 400);
  assert.equal(wrong.data.code, 'wrong_login');
  const unknown = await post(mf, '/api/auth/login', { email: 'nobody@example.com', key: await testKey('nope') }, from());
  assert.deepEqual([unknown.status, unknown.data], [wrong.status, wrong.data], 'an unknown email looks the same');

  const ok = await post(mf, '/api/auth/login', { email: ' Wife@Example.com ', key: await testKey('a password') }, from());
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await call('GET', '/api/settings', undefined, ok.cookie)).status, 200);
  await call('POST', '/api/auth/logout', undefined, ok.cookie);
  assert.equal((await call('GET', '/api/settings', undefined, ok.cookie)).status, 401);
  assert.equal((await call('GET', '/api/settings', undefined, owner)).status, 200, 'other phones stay logged in');

  const https = await mf.dispatchFetch('https://localhost/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...from() },
    body: JSON.stringify({ email: 'wife@example.com', key: await testKey('a password') }),
  });
  assert.match(https.headers.get('Set-Cookie'), /^__Host-mbw_session=[0-9a-f]{64}; Path=\/; .*; Secure$/);
});

test('an expired session is refused, and one running low is renewed', async () => {
  const db = await mf.getD1Database('DB');
  const { cookie } = await signup('expiry@example.com');
  const id = (await call('GET', '/api/me', undefined, cookie)).data.member.id;
  const set = (seconds) => db.prepare('UPDATE sessions SET expires_at = ?1 WHERE member_id = ?2').bind(Math.floor(Date.now() / 1000) + seconds, id).run();
  await set(86400);
  assert.ok((await call('GET', '/api/me', undefined, cookie)).headers.get('Set-Cookie'), 'renewed');
  assert.equal((await call('GET', '/api/me', undefined, cookie)).headers.get('Set-Cookie'), null, 'not on every visit');
  await set(-1);
  assert.equal((await call('GET', '/api/settings', undefined, cookie)).status, 401);
});

test('a partner joins with a one-time invite, shares the entries, and can be reset', async () => {
  const a = await signup('a@example.com', 'Husband');
  const invite = await call('POST', '/api/auth/invite', undefined, a.cookie);
  assert.equal(invite.status, 201);
  assert.equal(invite.data.person, 'Wife');
  const join = async (code, email, password) => post(mf, '/api/auth/join', { code, email, key: await testKey(password) }, from());

  const taken = await join(invite.data.code, 'a@example.com', 'p');
  assert.equal(taken.data.code, 'email_taken');
  const b = await join(invite.data.code.toLowerCase(), 'b@example.com', 'first');
  assert.equal(b.status, 201, 'a refused email does not use up the code');
  assert.equal(b.data.member.person, 'Wife');
  assert.equal((await join(invite.data.code, 'c@example.com', 'p')).data.code, 'invalid_code');

  await call('POST', '/api/expenses', { user_name: 'Husband', text: 'chai 20' }, a.cookie);
  const today = (await call('GET', '/api/health')).data.today;
  assert.equal((await call('GET', `/api/expenses?start=${today}&end=${today}`, undefined, b.cookie)).data.count, 1);

  const old = await call('POST', '/api/auth/invite', undefined, a.cookie);
  const reset = await call('POST', '/api/auth/invite', undefined, a.cookie);
  assert.equal((await join(old.data.code, 'b@example.com', 'p')).data.code, 'invalid_code', 'only the newest code works');
  assert.equal((await join(reset.data.code, 'b@example.com', 'second')).status, 201);
  assert.equal((await call('GET', '/api/settings', undefined, b.cookie)).status, 401, 'a reset logs the old phone out');
  const login = async (password) => (await post(mf, '/api/auth/login', { email: 'b@example.com', key: await testKey(password) }, from())).status;
  assert.deepEqual([await login('first'), await login('second')], [400, 200]);

  const db = await mf.getD1Database('DB');
  const late = await call('POST', '/api/auth/invite', undefined, a.cookie);
  await db.prepare('UPDATE invites SET expires_at = 1 WHERE used_at IS NULL').run();
  assert.equal((await join(late.data.code, 'b@example.com', 'p')).data.code, 'invalid_code', 'codes run out');
});

test('two parallel uses of one invite make one login', async () => {
  const a = await signup('race@example.com');
  const { data } = await call('POST', '/api/auth/invite', undefined, a.cookie);
  const key = await testKey('p');
  const tries = await Promise.all(['r1@example.com', 'r2@example.com', 'r3@example.com']
    .map((email) => post(mf, '/api/auth/join', { code: data.code, email, key }, from())));
  assert.equal(tries.filter((t) => t.status === 201).length, 1);
});

test('households never see or change each other\'s entries', async () => {
  const them = (await signup('them@example.com')).cookie;
  const us = owner;
  const today = (await call('GET', '/api/health')).data.today;
  const clientId = randomUUID();
  const make = (cookie, text) => Promise.all([
    call('POST', '/api/expenses', { client_id: clientId, user_name: 'Wife', text }, cookie),
    call('POST', '/api/incomes', { client_id: clientId, user_name: 'Wife', kind: 'one_off', start: today, amount_paise: 777 }, cookie),
    call('POST', '/api/bundles', { client_id: clientId, user_name: 'Wife', bundles: 1 }, cookie),
    call('PUT', '/api/settings', { savings_goal_paise: 5000 }, cookie),
  ]);
  const [expense, income, bundle] = (await make(us, 'secret 777')).map((r) => r.data);

  const views = ['/api/incomes', '/api/bundles', '/api/settings', '/api/analytics', `/api/expenses?start=${today}&end=${today}`,
    `/api/report?start=${today}&end=${today}&cmp_start=2026-01-01&cmp_end=2026-01-31`];
  for (const path of views) {
    const text = JSON.stringify((await call('GET', path, undefined, them)).data);
    assert.ok(!/secret|777|5000/.test(text), `${path}: ${text}`);
  }
  const targets = [`/api/expenses/${expense.expense.id}`, `/api/incomes/${income.income.id}`, `/api/bundles/${bundle.bundle.id}`];
  for (const path of targets) {
    assert.equal((await call('PATCH', path, { user_name: 'Husband' }, them)).status, 404, path);
    assert.equal((await call('DELETE', path, undefined, them)).status, 404, path);
    if (!path.includes('incomes')) assert.equal((await call('POST', `${path}/restore`, undefined, them)).status, 404, path);
  }
  // The same client_id in another household is a new entry there, not a way to read ours.
  const [mine] = await make(them, 'chai 20');
  assert.equal(mine.status, 201);
  assert.equal(mine.data.expense.amount_paise, 2000);
  await call('PUT', '/api/settings', { savings_goal_paise: null }, them);
  assert.equal((await call('GET', '/api/settings', undefined, us)).data.savings_goal_paise, 5000);
  const ours = await call('GET', `/api/expenses?start=${today}&end=${today}`, undefined, us);
  assert.deepEqual(ours.data.expenses.map((e) => [e.description.toLowerCase(), e.user_name]), [['secret', 'Wife']]);
});

test('a page still showing another household cannot write into this one', async () => {
  const body = { user_name: 'Wife', text: 'chai 20' };
  const wrong = await call('POST', '/api/expenses', body, owner, { 'X-Household': '99' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.code, 'other_login');
  assert.equal((await call('GET', '/api/settings', undefined, owner, { 'X-Household': '1' })).status, 200);
});

test('guessing is limited per email and per address', async () => {
  await signup('target@example.com');
  const key = await testKey('guess');
  const guess = (headers, email) => post(mf, '/api/auth/login', { email, key }, headers);
  let last;
  for (let i = 0; i < 21; i += 1) last = await guess(from(), 'target@example.com');
  assert.equal(last.status, 429, 'one email from many addresses');
  const one = from();
  for (let i = 0; i < 31; i += 1) last = await guess(one, `many${i}@example.com`);
  assert.equal(last.status, 429, 'many emails from one address');
});

test('new wallets need SIGNUPS = "open"', async () => {
  const closed = start({ SIGNUPS: 'closed' });
  try {
    const res = await post(closed, '/api/auth/signup', { email: 'x@example.com', person: 'Wife', key: await testKey('p') });
    assert.equal(res.status, 403);
    assert.equal((await call('GET', '/api/me', undefined, null, {}, closed)).data.signups_open, false);
  } finally {
    await closed.dispose();
  }
  assert.equal((await signup('dup@example.com')).status, 201);
  assert.equal((await signup('DUP@example.com')).data.code, 'email_taken');
});

test('emails, codes and the password key', async () => {
  assert.equal(normalizeEmail('  A@B.co '), 'a@b.co');
  assert.equal(normalizeEmail('nope'), null);
  assert.equal(normalizeCode('abcd-il0o 9'), 'ABCD11009');
  assert.equal(formatCode('ABCDEFGHJKMN'), 'ABCD-EFGH-JKMN');
  const key = await deriveKey('A@b.co', 'a password', 1000);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(key, await deriveKey('a@b.co ', 'a password', 1000));
  assert.notEqual(key, await deriveKey('c@b.co', 'a password', 1000));
});
