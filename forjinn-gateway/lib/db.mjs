import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.mjs';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS users (
    username     TEXT PRIMARY KEY,
    display_name TEXT,
    status       TEXT NOT NULL DEFAULT 'active',
    is_admin     INTEGER NOT NULL DEFAULT 0,
    first_seen   INTEGER,
    last_seen    INTEGER,
    login_count  INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,
    username    TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    last_active INTEGER NOT NULL,
    ip          TEXT,
    user_agent  TEXT
  );

  CREATE TABLE IF NOT EXISTS events (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    type     TEXT NOT NULL,
    username TEXT,
    ts       INTEGER NOT NULL,
    meta     TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_events_type_ts ON events (type, ts);
  CREATE INDEX IF NOT EXISTS idx_sessions_last_active ON sessions (last_active);
`);

const now = () => Date.now();

// ---- settings ----------------------------------------------------------------

const _getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const _setSetting = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
);

export function getSetting(key) {
  const row = _getSetting.get(key);
  return row ? row.value : undefined;
}

export function setSetting(key, value) {
  _setSetting.run(key, value);
}

const LDAP_KEY = 'ldap';

export function getLdapSettings() {
  const raw = getSetting(LDAP_KEY);

  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveLdapSettings(settings) {
  // Never echo the service password back out; keep the stored one if a blank is submitted.
  const existing = getLdapSettings() || {};
  const merged = { ...existing, ...settings };

  if (!settings.servicePassword) {
    merged.servicePassword = existing.servicePassword || '';
  }

  setSetting(LDAP_KEY, JSON.stringify(merged));

  return merged;
}

/** Seed LDAP settings from env on first boot only (admin edits win thereafter). */
export function seedLdapSettings(seed) {
  if (!getSetting(LDAP_KEY)) {
    setSetting(LDAP_KEY, JSON.stringify(seed));
  }
}

// ---- users -------------------------------------------------------------------

const _getUser = db.prepare('SELECT * FROM users WHERE username = ?');
const _insertUser = db.prepare(`
  INSERT INTO users (username, display_name, status, is_admin, first_seen, last_seen, login_count)
  VALUES (@username, @display_name, 'active', @is_admin, @ts, @ts, 1)
`);
const _touchLogin = db.prepare(`
  UPDATE users SET display_name = @display_name, last_seen = @ts, is_admin = @is_admin,
                   login_count = login_count + 1
  WHERE username = @username
`);
const _setStatus = db.prepare('UPDATE users SET status = ? WHERE username = ?');
const _listUsers = db.prepare('SELECT * FROM users ORDER BY last_seen DESC');

export function getUser(username) {
  return _getUser.get(username);
}

export function recordLogin(username, displayName, isAdmin) {
  const existing = _getUser.get(username);
  const ts = now();

  if (!existing) {
    _insertUser.run({ username, display_name: displayName || username, is_admin: isAdmin ? 1 : 0, ts });
  } else {
    _touchLogin.run({ username, display_name: displayName || existing.display_name || username, is_admin: isAdmin ? 1 : 0, ts });
  }

  recordEvent('login', username);
}

export function setUserStatus(username, status) {
  _setStatus.run(status, username);
}

export function listUsers() {
  return _listUsers.all();
}

export function isBlocked(username) {
  const u = _getUser.get(username);
  return !!u && u.status === 'blocked';
}

// ---- sessions ----------------------------------------------------------------

const _createSession = db.prepare(
  'INSERT INTO sessions (id, username, created_at, last_active, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
);
const _getSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
const _touchSession = db.prepare('UPDATE sessions SET last_active = ? WHERE id = ?');
const _deleteSession = db.prepare('DELETE FROM sessions WHERE id = ?');
const _deleteUserSessions = db.prepare('DELETE FROM sessions WHERE username = ?');

export function createSession(id, username, ip, userAgent) {
  const ts = now();
  _createSession.run(id, username, ts, ts, ip || '', userAgent || '');
}

export function getSession(id) {
  return _getSession.get(id);
}

export function touchSession(id) {
  _touchSession.run(now(), id);
}

export function deleteSession(id) {
  _deleteSession.run(id);
}

export function deleteUserSessions(username) {
  _deleteUserSessions.run(username);
}

// ---- events / metrics --------------------------------------------------------

const _recordEvent = db.prepare('INSERT INTO events (type, username, ts, meta) VALUES (?, ?, ?, ?)');

export function recordEvent(type, username, meta) {
  try {
    _recordEvent.run(type, username || null, now(), meta ? JSON.stringify(meta) : null);
  } catch {
    // metrics must never break a request
  }
}

const _countUsers = db.prepare('SELECT COUNT(*) AS n FROM users');
const _countEventsSince = db.prepare('SELECT COUNT(*) AS n FROM events WHERE type = ? AND ts >= ?');
const _countEvents = db.prepare('SELECT COUNT(*) AS n FROM events WHERE type = ?');
const _activeSessions = db.prepare('SELECT DISTINCT username FROM sessions WHERE last_active >= ?');
const _topUsers = db.prepare(`
  SELECT username, COUNT(*) AS interactions
  FROM events WHERE type = 'chat' GROUP BY username ORDER BY interactions DESC LIMIT 10
`);

function startOfTodayMs() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);

  return d.getTime();
}

export function getMetrics() {
  const activeCutoff = now() - config.activeWindowSeconds * 1000;
  const activeUsernames = _activeSessions.all(activeCutoff).map((r) => r.username);

  return {
    totalUsers: _countUsers.get().n,
    activeUsers: activeUsernames.length,
    activeSessions: activeUsernames.length,
    loginsToday: _countEventsSince.get('login', startOfTodayMs()).n,
    totalLogins: _countEvents.get('login').n,
    aiInteractions: _countEvents.get('chat').n,
    aiInteractionsToday: _countEventsSince.get('chat', startOfTodayMs()).n,
    deployments: _countEvents.get('deploy').n,
    topUsers: _topUsers.all(),
    activeWindowSeconds: config.activeWindowSeconds,
    generatedAt: now(),
  };
}

export default db;
