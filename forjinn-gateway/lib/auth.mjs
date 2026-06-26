import { readCookie, verifyToken, clearSessionCookie } from './session.mjs';
import { getSession, touchSession, deleteSession, getUser } from './db.mjs';

/**
 * Resolve the current user from the signed session cookie.
 * Validates the HMAC + expiry, confirms the session row still exists, and that the user is not blocked.
 * @returns {{user:null, reason:string} | {user:{username:string, admin:boolean, sid:string}}}
 */
export function resolveUser(req) {
  const token = readCookie(req);

  if (!token) {
    return { user: null, reason: 'no_session' };
  }

  const payload = verifyToken(token);

  if (!payload) {
    return { user: null, reason: 'invalid_session' };
  }

  const session = getSession(payload.sid);

  if (!session) {
    return { user: null, reason: 'expired_session' };
  }

  const record = getUser(payload.u);

  if (record && record.status === 'blocked') {
    deleteSession(payload.sid);
    return { user: null, reason: 'blocked' };
  }

  touchSession(payload.sid);

  return { user: { username: payload.u, admin: !!payload.a, sid: payload.sid } };
}

function wantsHtml(req) {
  return req.method === 'GET' && (req.headers.accept || '').includes('text/html');
}

/** Gate normal app traffic: valid session required, else redirect (HTML) or 401 (assets/api). */
export function requireUser(req, res, next) {
  const { user, reason } = resolveUser(req);

  if (user) {
    req.forjinnUser = user;
    next();

    return;
  }

  if (reason === 'blocked') {
    clearSessionCookie(res);

    if (wantsHtml(req)) {
      res.redirect(302, '/login?error=blocked');
      return;
    }

    res.status(403).json({ error: 'account_blocked' });

    return;
  }

  if (wantsHtml(req)) {
    res.redirect(302, '/login');
    return;
  }

  res.status(401).json({ error: 'unauthenticated' });
}

/** Gate admin-only endpoints. */
export function requireAdmin(req, res, next) {
  const { user } = resolveUser(req);

  if (!user) {
    if (wantsHtml(req)) {
      res.redirect(302, '/login?next=/admin');
      return;
    }

    res.status(401).json({ error: 'unauthenticated' });

    return;
  }

  if (!user.admin) {
    if (wantsHtml(req)) {
      res.status(403).send('Forbidden: admin access required');
      return;
    }

    res.status(403).json({ error: 'forbidden' });

    return;
  }

  req.forjinnUser = user;
  next();
}
