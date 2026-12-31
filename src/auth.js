// Logins: who is asking, and which household's data they may touch.
//
//   GET  /api/me            the login behind the cookie, or member: null for a guest
//   POST /api/auth/login    { email, key }
//   POST /api/auth/join     { code, email, key, person? }   a partner's invite, or the owners' setup code
//   POST /api/auth/signup   { email, key, person }          a new household; only when SIGNUPS is "open"
//   POST /api/auth/invite   a one-time code for the other person of this household
//   POST /api/auth/logout
//
// Every handler returns { data, status?, cookie? }.

import { USERS } from '../public/shared/constants.js';
import { AUTH, CODE_ALPHABET, formatCode, normalizeCode, normalizeEmail, sha256 } from '../public/shared/auth.js';
import { fail, readJson } from './http.js';

const DAY = 86_400;
const SESSION_DAYS = 180;
const RENEW_BELOW_DAYS = 150;
const NEVER = 253_402_300_799;
const WINDOW_SECONDS = 15 * 60;
const MAX_PER_ADDRESS = 30; // tries of any kind from one network address in a window
const MAX_PER_EMAIL = 20; // wrong passwords for one email in a window

const now = () => Math.floor(Date.now() / 1000);
const other = (person) => USERS.find((u) => u !== person);

function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(AUTH.INVITE_LENGTH)), (b) => CODE_ALPHABET[b % 32]).join('');
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Session cookie. SameSite=Strict keeps other sites from using it; the page itself is static.
// ---------------------------------------------------------------------------

const isHttps = (request) => new URL(request.url).protocol === 'https:';
const cookieName = (request) => (isHttps(request) ? '__Host-mbw_session' : 'mbw_session');

function cookie(request, value, maxAge) {
  return `${cookieName(request)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${isHttps(request) ? '; Secure' : ''}`;
}

function readToken(request) {
  const name = `${cookieName(request)}=`;
  const part = (request.headers.get('Cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name));
  const token = part ? part.slice(name.length) : '';
  return /^[0-9a-f]{64}$/.test(token) ? token : null;
}

/** The logged-in member, or null. */
export async function currentMember(request, env) {
  const token = readToken(request);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT m.id, m.household_id, m.person, m.email, s.expires_at
       FROM sessions s JOIN members m ON m.id = s.member_id
      WHERE s.token_hash = ?1 AND s.expires_at > ?2`,
  ).bind(tokenHash, now()).first();
  return row ? { ...row, token, token_hash: tokenHash } : null;
}

/** Stops a request without a login, and one from a page that still shows another household. */
export async function requireMember(request, env) {
  const member = await currentMember(request, env);
  if (!member) throw fail(401, 'login_required', 'Log in to use your wallet.');
  const shown = request.headers.get('X-Household');
  if (shown !== null && shown !== String(member.household_id)) {
    throw fail(401, 'other_login', 'This phone is now logged in to another wallet.');
  }
  return member;
}

const memberToApi = (m) => ({ id: m.id, household_id: m.household_id, person: m.person, email: m.email });

async function startSession(request, env, member) {
  const token = randomHex(32);
  const time = now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?1').bind(time),
    env.DB.prepare('DELETE FROM auth_attempts WHERE window_start <= ?1').bind(time - WINDOW_SECONDS),
    env.DB.prepare('INSERT INTO sessions (token_hash, member_id, expires_at) VALUES (?1, ?2, ?3)')
      .bind(await sha256(token), member.id, time + SESSION_DAYS * DAY),
  ]);
  return { data: { member: memberToApi(member) }, cookie: cookie(request, token, SESSION_DAYS * DAY) };
}

// ---------------------------------------------------------------------------
// Limits on guessing. Each try counts before it is checked, so parallel tries cannot slip past.
// ---------------------------------------------------------------------------

async function countTry(env, name, max) {
  const time = now();
  const row = await env.DB.prepare(
    `INSERT INTO auth_attempts (key, window_start, n) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET
       n = CASE WHEN window_start <= ?3 THEN 1 ELSE n + 1 END,
       window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
     RETURNING n`,
  ).bind(await sha256(name), time, time - WINDOW_SECONDS).first();
  if (row.n > max) throw fail(429, 'too_many_tries', 'Too many tries. Wait 15 minutes and try again.');
}

const countAddress = (request, env) => countTry(env, `ip:${request.headers.get('CF-Connecting-IP') || 'local'}`, MAX_PER_ADDRESS);

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function parseEmail(value) {
  const email = normalizeEmail(value);
  if (!email) throw fail(400, 'invalid_email', 'Enter a valid email address.', 'email');
  return email;
}

function parseKey(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw fail(400, 'invalid_key', 'Enter your password.', 'password');
  return value;
}

function parsePerson(value) {
  if (!USERS.includes(value)) throw fail(400, 'invalid_person', `Choose ${USERS.join(' or ')}.`, 'person');
  return value;
}

const emailTaken = () => fail(409, 'email_taken', 'That email already has a login. Log in instead.', 'email');

async function hashKey(key) {
  const salt = randomHex(16);
  return { salt, hash: await sha256(salt + key) };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

const signupsOpen = (env) => env.SIGNUPS === 'open';

async function me(request, env) {
  const member = await currentMember(request, env);
  if (!member) return { data: { member: null, signups_open: signupsOpen(env) } };
  const { results } = await env.DB.prepare('SELECT person, email FROM members WHERE household_id = ?1 AND id <> ?2')
    .bind(member.household_id, member.id).all();
  const out = { data: { member: memberToApi(member), partner: results[0] || null, signups_open: signupsOpen(env) } };
  if (member.expires_at < now() + RENEW_BELOW_DAYS * DAY) {
    await env.DB.prepare('UPDATE sessions SET expires_at = ?2 WHERE token_hash = ?1')
      .bind(member.token_hash, now() + SESSION_DAYS * DAY).run();
    out.cookie = cookie(request, member.token, SESSION_DAYS * DAY);
  }
  return out;
}

async function login(request, env) {
  const body = await readJson(request);
  const email = parseEmail(body.email);
  const key = parseKey(body.key);
  await countAddress(request, env);
  await countTry(env, `login:${email}`, MAX_PER_EMAIL);
  const row = await env.DB.prepare('SELECT * FROM members WHERE email = ?1').bind(email).first();
  const hash = await sha256((row ? row.pass_salt : '') + key);
  if (!row || !sameText(hash, row.pass_hash)) {
    throw fail(400, 'wrong_login', 'That email and password do not match.', 'password');
  }
  await env.DB.prepare('DELETE FROM auth_attempts WHERE key = ?1').bind(await sha256(`login:${email}`)).run();
  return startSession(request, env, row);
}

async function join(request, env) {
  const body = await readJson(request);
  const email = parseEmail(body.email);
  const key = parseKey(body.key);
  const code = normalizeCode(body.code);
  await countAddress(request, env);
  const badCode = () => fail(400, 'invalid_code', 'That code is wrong, already used or out of date.', 'code');
  if (code.length < AUTH.INVITE_LENGTH) throw badCode();
  const codeHash = await sha256(code);
  if (env.OWNER_SETUP_SHA256 && sameText(codeHash, String(env.OWNER_SETUP_SHA256))) {
    // The owners' setup code opens household 1. It is an invite like any other, so it works once.
    await env.DB.prepare('INSERT INTO invites (code_hash, household_id, expires_at) VALUES (?1, 1, ?2) ON CONFLICT DO NOTHING')
      .bind(codeHash, NEVER).run();
  }
  const time = now();
  const invite = await env.DB.prepare('SELECT * FROM invites WHERE code_hash = ?1 AND used_at IS NULL AND expires_at > ?2')
    .bind(codeHash, time).first();
  if (!invite) throw badCode();
  const person = invite.person || parsePerson(body.person);
  const holder = await env.DB.prepare('SELECT household_id, person FROM members WHERE email = ?1').bind(email).first();
  if (holder && (holder.household_id !== invite.household_id || holder.person !== person)) throw emailTaken();

  const used = await env.DB.prepare('UPDATE invites SET used_at = ?2 WHERE code_hash = ?1 AND used_at IS NULL RETURNING code_hash')
    .bind(codeHash, time).first();
  if (!used) throw badCode();
  const { salt, hash } = await hashKey(key);
  let member;
  try {
    // A code for someone who already has a login replaces it: that is how a lost password is reset.
    member = await env.DB.prepare(
      `INSERT INTO members (household_id, person, email, pass_salt, pass_hash) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (household_id, person) DO UPDATE SET
         email = excluded.email, pass_salt = excluded.pass_salt, pass_hash = excluded.pass_hash,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       RETURNING *`,
    ).bind(invite.household_id, person, email, salt, hash).first();
  } catch (err) {
    await env.DB.prepare('UPDATE invites SET used_at = NULL WHERE code_hash = ?1').bind(codeHash).run();
    if (/UNIQUE/i.test(String(err && err.message))) throw emailTaken();
    throw err;
  }
  await env.DB.prepare('DELETE FROM sessions WHERE member_id = ?1').bind(member.id).run();
  return { ...(await startSession(request, env, member)), status: 201 };
}

async function signup(request, env) {
  if (!signupsOpen(env)) throw fail(403, 'signups_closed', 'New wallets are not open yet.');
  const body = await readJson(request);
  const email = parseEmail(body.email);
  const key = parseKey(body.key);
  const person = parsePerson(body.person);
  await countAddress(request, env);
  if (await env.DB.prepare('SELECT id FROM members WHERE email = ?1').bind(email).first()) throw emailTaken();
  const { salt, hash } = await hashKey(key);
  const household = await env.DB.prepare('INSERT INTO households DEFAULT VALUES RETURNING id').first();
  let member;
  try {
    member = await env.DB.prepare(
      'INSERT INTO members (household_id, person, email, pass_salt, pass_hash) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING *',
    ).bind(household.id, person, email, salt, hash).first();
  } catch (err) {
    await env.DB.prepare('DELETE FROM households WHERE id = ?1').bind(household.id).run();
    if (/UNIQUE/i.test(String(err && err.message))) throw emailTaken();
    throw err;
  }
  return { ...(await startSession(request, env, member)), status: 201 };
}

async function invite(request, env) {
  const member = await requireMember(request, env);
  const person = other(member.person);
  const code = randomCode();
  await env.DB.batch([
    // Only the newest code works, and codes nobody used are cleared away.
    env.DB.prepare('DELETE FROM invites WHERE household_id = ?1 AND person IS NOT NULL AND used_at IS NULL').bind(member.household_id),
    env.DB.prepare('INSERT INTO invites (code_hash, household_id, person, expires_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(await sha256(code), member.household_id, person, now() + AUTH.INVITE_HOURS * 3600),
  ]);
  return { data: { code: formatCode(code), person, hours: AUTH.INVITE_HOURS }, status: 201 };
}

async function logout(request, env) {
  const token = readToken(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await sha256(token)).run();
  return { data: { logged_out: true }, cookie: cookie(request, '', 0) };
}

const ROUTES = {
  '/api/me': ['GET', me],
  '/api/auth/login': ['POST', login],
  '/api/auth/join': ['POST', join],
  '/api/auth/signup': ['POST', signup],
  '/api/auth/invite': ['POST', invite],
  '/api/auth/logout': ['POST', logout],
};

/** Answers a login route, or returns null when the path is not one. */
export async function authRoute(path, request, env) {
  const entry = Object.prototype.hasOwnProperty.call(ROUTES, path) ? ROUTES[path] : null;
  if (!entry) return null;
  if (request.method.toUpperCase() !== entry[0]) throw fail(405, 'method_not_allowed', 'Method not allowed.');
  return entry[1](request, env);
}
