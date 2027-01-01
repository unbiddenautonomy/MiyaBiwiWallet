// The error type and body reader shared by the API and the login routes.

import { LIMITS } from '../public/shared/constants.js';

export class HttpError extends Error {
  constructor(status, code, message, { field, extra } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
    this.extra = extra;
  }
}

export const fail = (status, code, message, field, extra) => new HttpError(status, code, message, { field, extra });

export async function readJson(request) {
  const type = request.headers.get('Content-Type') || '';
  if (!type.toLowerCase().includes('application/json')) {
    throw fail(415, 'unsupported_media_type', 'Send the body as JSON with Content-Type: application/json.');
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > LIMITS.BODY_MAX_BYTES) {
    throw fail(413, 'body_too_large', `The request body is larger than ${LIMITS.BODY_MAX_BYTES} bytes.`);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw fail(400, 'invalid_json', 'The request body must be a JSON object.');
  }
  return body;
}
