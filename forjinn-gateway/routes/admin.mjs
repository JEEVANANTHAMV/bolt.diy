import express from 'express';
import { requireUser, requireAdmin } from '../lib/auth.mjs';
import {
  getMetrics,
  listUsers,
  setUserStatus,
  deleteUserSessions,
  getLdapSettings,
  saveLdapSettings,
} from '../lib/db.mjs';
import { testConnection } from '../lib/ldap.mjs';

function redactLdap(settings) {
  if (!settings) {
    return null;
  }

  const { servicePassword, ...rest } = settings;

  return { ...rest, hasServicePassword: !!servicePassword };
}

export function buildApiRoutes() {
  const router = express.Router();
  router.use(express.json());

  // Current user (used by the app shell / future UI hooks).
  router.get('/me', requireUser, (req, res) => {
    res.json({ username: req.forjinnUser.username, admin: req.forjinnUser.admin });
  });

  // ---- admin ----
  router.get('/admin/metrics', requireAdmin, (_req, res) => {
    res.json(getMetrics());
  });

  router.get('/admin/users', requireAdmin, (_req, res) => {
    res.json({ users: listUsers() });
  });

  router.post('/admin/users/:username/block', requireAdmin, (req, res) => {
    const { username } = req.params;
    setUserStatus(username, 'blocked');
    deleteUserSessions(username); // kick active sessions immediately
    res.json({ ok: true });
  });

  router.post('/admin/users/:username/unblock', requireAdmin, (req, res) => {
    setUserStatus(req.params.username, 'active');
    res.json({ ok: true });
  });

  router.get('/admin/ldap', requireAdmin, (_req, res) => {
    res.json({ ldap: redactLdap(getLdapSettings()) });
  });

  router.post('/admin/ldap', requireAdmin, (req, res) => {
    const saved = saveLdapSettings(req.body || {});
    res.json({ ok: true, ldap: redactLdap(saved) });
  });

  router.post('/admin/ldap/test', requireAdmin, async (req, res) => {
    const stored = getLdapSettings() || {};
    const candidate = { ...stored, ...(req.body || {}) };

    if (!req.body?.servicePassword) {
      candidate.servicePassword = stored.servicePassword || '';
    }

    const result = await testConnection(candidate);
    res.json(result);
  });

  return router;
}
