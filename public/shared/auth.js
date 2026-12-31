// Login rules shared by the page, the Worker and the tests.

export const AUTH = {
  PASSWORD_MIN: 10,
  EMAIL_MAX: 254,
  KDF_ITERATIONS: 600_000,
  INVITE_LENGTH: 12, // a partner's code; anything longer is the owners' setup code
  INVITE_HOURS: 48,
};

// No I, L, O or U, so a code read aloud or off a screen cannot be mistyped into another one.
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.normalize('NFKC').trim().toLowerCase();
  return email.length <= AUTH.EMAIL_MAX && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Upper case, no spaces or dashes, and the look-alikes read as the digits they resemble. */
export function normalizeCode(value) {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').slice(0, 64);
}

export const formatCode = (code) => (code.match(/.{1,4}/g) || []).join('-');

const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256(text) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Stretches the password on the phone. Only this key is sent, so the server never sees the password. */
export async function deriveKey(email, password, iterations = AUTH.KDF_ITERATIONS) {
  const encoder = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const salt = encoder.encode(`miyabiwi-wallet:v1:${normalizeEmail(email)}`);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
}
