// Logs a test in to a Worker running in Miniflare.
import assert from 'node:assert/strict';
import { sha256 } from '../public/shared/auth.js';

export const SETUP_CODE = 'TEST-0WNE-RSET-VPC0-DE00';
export const AUTH_BINDINGS = { OWNER_SETUP_SHA256: await sha256(SETUP_CODE.replaceAll('-', '')) };
export const testKey = (password) => sha256(`test:${password}`);

/** POSTs JSON and returns { status, data, cookie }. */
export async function post(mf, path, body, headers = {}) {
  const res = await mf.dispatchFetch(`http://localhost${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}),
  });
  const set = res.headers.get('Set-Cookie');
  return { status: res.status, data: await res.json(), setCookie: set, cookie: set ? set.split(';')[0] : null };
}

/** Uses the setup code and returns the session cookie. */
export async function claim(mf, { email = 'wife@example.com', person = 'Wife', password = 'a password' } = {}) {
  const res = await post(mf, '/api/auth/join', { code: SETUP_CODE, email, person, key: await testKey(password) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.cookie;
}
