import crypto from 'node:crypto';
import path from 'node:path';

/**
 * Gateway configuration, read from process.env. These are consumed by the Node gateway only
 * (LDAP/session/admin). The bolt app's model config (the FORJINN_FAST_ and FORJINN_POWERFUL_
 * variables) is delivered separately via Cloudflare bindings (bindings.sh) and is NOT read here.
 */

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

let sessionSecret = process.env.FORJINN_SESSION_SECRET;
let ephemeralSecret = false;

if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  ephemeralSecret = true;
}

export const config = {
  repoRoot,

  // Ports
  port: parseInt(process.env.PORT || '5173', 10),
  internalPort: parseInt(process.env.FORJINN_INTERNAL_PORT || '5174', 10),
  internalHost: '127.0.0.1',

  // Command used to launch the underlying bolt app (wrangler). Overridable for local testing.
  internalCmd:
    process.env.FORJINN_INTERNAL_CMD ||
    'bindings=$(./bindings.sh) && exec wrangler pages dev ./build/client $bindings --ip 127.0.0.1 --port {{PORT}} --no-show-interactive-dev-session',

  // Sessions
  sessionSecret,
  ephemeralSecret,
  sessionTtlSeconds: parseInt(process.env.FORJINN_SESSION_TTL || `${60 * 60 * 12}`, 10), // 12h
  cookieName: 'forjinn_sid',
  secureCookie: bool(process.env.FORJINN_SECURE_COOKIE, false),

  // Bootstrap local admin (works before LDAP is configured)
  adminUsername: process.env.FORJINN_ADMIN_USERNAME || 'admin',
  adminPassword: process.env.FORJINN_ADMIN_PASSWORD || '',

  // SQLite location (must be writable / a mounted volume to persist across restarts)
  dbPath: process.env.FORJINN_DB_PATH || path.join(repoRoot, 'forjinn-data', 'forjinn.db'),

  // Considered "active" if seen within this window
  activeWindowSeconds: parseInt(process.env.FORJINN_ACTIVE_WINDOW || '300', 10),

  // Initial LDAP settings, seeded into the DB on first boot. Editable later in the admin UI.
  ldapSeed: {
    enabled: bool(process.env.LDAP_ENABLED, false),
    url: process.env.LDAP_URL || '',
    bindDnTemplate: process.env.LDAP_BIND_DN_TEMPLATE || '', // e.g. uid={{username}},ou=people,dc=corp,dc=com
    searchBase: process.env.LDAP_SEARCH_BASE || '',
    userFilter: process.env.LDAP_USER_FILTER || '(uid={{username}})',
    serviceDn: process.env.LDAP_SERVICE_DN || '',
    servicePassword: process.env.LDAP_SERVICE_PASSWORD || '',
    allowedGroups: process.env.LDAP_ALLOWED_GROUPS || '', // comma separated CNs/DNs
    adminGroup: process.env.LDAP_ADMIN_GROUP || '',
    tlsRejectUnauthorized: bool(process.env.LDAP_TLS_REJECT_UNAUTHORIZED, true),
  },
};

export function internalCommand() {
  return config.internalCmd.replace('{{PORT}}', String(config.internalPort));
}
