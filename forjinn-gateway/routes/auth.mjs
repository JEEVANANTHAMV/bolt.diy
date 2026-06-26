import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { config } from '../lib/config.mjs';
import { createToken, setSessionCookie, clearSessionCookie } from '../lib/session.mjs';
import { resolveUser } from '../lib/auth.mjs';
import { createSession, deleteSession, recordLogin, isBlocked } from '../lib/db.mjs';
import { authenticate, isLdapEnabled } from '../lib/ldap.mjs';

const PUBLIC_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'public');

function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));

  if (ba.length !== bb.length) {
    return false;
  }

  return crypto.timingSafeEqual(ba, bb);
}

function sanitizeNext(next) {
  if (typeof next === 'string' && next.startsWith('/') && !next.startsWith('//')) {
    return next;
  }

  return '/';
}

export function buildAuthRoutes() {
  const router = express.Router();

  router.use(express.urlencoded({ extended: false }));
  router.use(express.json());

  // Already authenticated → skip the login page.
  router.get('/login', (req, res) => {
    const { user } = resolveUser(req);

    if (user) {
      res.redirect(302, sanitizeNext(req.query.next));
      return;
    }

    res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
  });

  router.post('/login', async (req, res) => {
    const username = (req.body?.username || '').trim();
    const password = req.body?.password || '';
    const next = sanitizeNext(req.body?.next || req.query?.next);

    const fail = (error) => res.redirect(302, `/login?error=${error}&next=${encodeURIComponent(next)}`);

    if (!username || !password) {
      fail('missing');
      return;
    }

    if (isBlocked(username)) {
      fail('blocked');
      return;
    }

    // 1) Bootstrap local admin (works even before LDAP is configured).
    if (config.adminPassword && timingSafeEqual(username, config.adminUsername) && timingSafeEqual(password, config.adminPassword)) {
      issueSession(res, { username, displayName: 'Administrator', admin: true }, req);
      res.redirect(302, next === '/' ? '/admin' : next);

      return;
    }

    // 2) LDAP.
    if (isLdapEnabled()) {
      try {
        const result = await authenticate(username, password);

        if (result.ok) {
          issueSession(res, { username: result.username, displayName: result.displayName, admin: result.isAdmin }, req);
          res.redirect(302, next);

          return;
        }

        fail(result.reason === 'not_authorized' ? 'not_authorized' : 'invalid');

        return;
      } catch {
        fail('ldap_error');
        return;
      }
    }

    // Reached only when local admin didn't match and LDAP is disabled.
    fail(config.adminPassword ? 'invalid' : 'no_auth');
  });

  router.post('/logout', (req, res) => {
    const { user } = resolveUser(req);

    if (user) {
      deleteSession(user.sid);
    }

    clearSessionCookie(res);
    res.redirect(302, '/login');
  });

  return router;
}

function issueSession(res, { username, displayName, admin }, req) {
  const { token, sid } = createToken({ username, admin });
  createSession(sid, username, req.ip, req.headers['user-agent']);
  recordLogin(username, displayName, admin);
  setSessionCookie(res, token);
}
