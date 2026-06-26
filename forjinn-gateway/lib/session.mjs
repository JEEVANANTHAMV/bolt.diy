import crypto from 'node:crypto';
import * as cookie from 'cookie';
import { config } from './config.mjs';

/**
 * Stateless, signed session token: base64url(payloadJson).base64url(hmac).
 * The payload carries a random session id (sid) that is also tracked in SQLite for
 * active-session metrics and revocation (block user).
 */

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sign(payloadB64) {
  return crypto.createHmac('sha256', config.sessionSecret).update(payloadB64).digest('base64url');
}

export function createToken({ username, admin }) {
  const sid = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + config.sessionTtlSeconds;
  const payload = { sid, u: username, a: !!admin, exp };
  const payloadB64 = b64url(JSON.stringify(payload));
  const token = `${payloadB64}.${sign(payloadB64)}`;

  return { token, sid, payload };
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return null;
  }

  const [payloadB64, mac] = token.split('.');
  const expected = sign(payloadB64);

  // constant-time comparison
  const a = Buffer.from(mac || '');
  const b = Buffer.from(expected);

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  let payload;

  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!payload?.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }

  return payload;
}

export function readCookie(req) {
  const header = req.headers?.cookie;

  if (!header) {
    return undefined;
  }

  return cookie.parse(header)[config.cookieName];
}

export function setSessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    cookie.serialize(config.cookieName, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookie,
      path: '/',
      maxAge: config.sessionTtlSeconds,
    }),
  );
}

export function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    cookie.serialize(config.cookieName, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookie,
      path: '/',
      maxAge: 0,
    }),
  );
}
