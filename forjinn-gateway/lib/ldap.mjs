import ldap from 'ldapjs';
import { getLdapSettings } from './db.mjs';

/**
 * LDAP authentication. Supports two modes (configured by the admin at runtime):
 *   1. Direct bind  — bindDnTemplate with a {{username}} placeholder.
 *   2. Search+bind  — bind as a service account, search for the user, then bind as the found DN.
 * Optional group restriction (allowedGroups) and admin elevation (adminGroup) via memberOf.
 */

function escapeFilter(value) {
  return String(value).replace(/[\\*()]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));
}

function tlsOptions(settings) {
  return { rejectUnauthorized: settings.tlsRejectUnauthorized !== false };
}

function makeClient(settings) {
  return ldap.createClient({
    url: settings.url,
    tlsOptions: tlsOptions(settings),
    connectTimeout: 8000,
    timeout: 10000,
    reconnect: false,
  });
}

function bindAsync(client, dn, password) {
  return new Promise((resolve, reject) => {
    client.bind(dn, password, (err) => (err ? reject(err) : resolve()));
  });
}

function searchAsync(client, base, options) {
  return new Promise((resolve, reject) => {
    const entries = [];
    client.search(base, options, (err, res) => {
      if (err) {
        reject(err);
        return;
      }

      res.on('searchEntry', (entry) => {
        const pojo = entry.pojo || entry.object || {};
        const attrs = {};

        if (Array.isArray(pojo.attributes)) {
          for (const a of pojo.attributes) {
            attrs[a.type] = a.values || a.vals || [];
          }
        }

        entries.push({ dn: pojo.objectName || entry.objectName || (entry.dn && entry.dn.toString()), attrs });
      });
      res.on('error', (e) => reject(e));
      res.on('end', () => resolve(entries));
    });
  });
}

function safeUnbind(client) {
  try {
    client.unbind(() => {});
  } catch {
    /* ignore */
  }
}

function firstVal(attrs, name) {
  const v = attrs?.[name];
  return Array.isArray(v) ? v[0] : v;
}

function groupMatches(memberOf, groups) {
  if (!groups) {
    return true;
  }

  const wanted = groups
    .split(',')
    .map((g) => g.trim().toLowerCase())
    .filter(Boolean);

  if (wanted.length === 0) {
    return true;
  }

  const mine = (memberOf || []).map((g) => String(g).toLowerCase());

  return wanted.some((w) => mine.some((m) => m === w || m.includes(`cn=${w}`) || m.split(',')[0] === `cn=${w}`));
}

export function isLdapEnabled() {
  const s = getLdapSettings();
  return !!(s && s.enabled && s.url);
}

/**
 * @returns {Promise<{ok:boolean, username?:string, displayName?:string, isAdmin?:boolean, reason?:string}>}
 */
export async function authenticate(username, password) {
  const settings = getLdapSettings();

  if (!settings || !settings.enabled || !settings.url) {
    return { ok: false, reason: 'ldap_disabled' };
  }

  if (!password) {
    return { ok: false, reason: 'invalid_credentials' };
  }

  let userDn = '';
  let attrs = {};

  // Resolve the user DN.
  if (settings.searchBase && settings.serviceDn) {
    const svc = makeClient(settings);

    try {
      await bindAsync(svc, settings.serviceDn, settings.servicePassword || '');

      const filter = (settings.userFilter || '(uid={{username}})').replace('{{username}}', escapeFilter(username));
      const found = await searchAsync(svc, settings.searchBase, {
        filter,
        scope: 'sub',
        attributes: ['dn', 'cn', 'displayName', 'memberOf'],
      });

      if (found.length === 0) {
        return { ok: false, reason: 'invalid_credentials' };
      }

      userDn = found[0].dn;
      attrs = found[0].attrs;
    } catch (err) {
      return { ok: false, reason: 'ldap_error', detail: String(err?.message || err) };
    } finally {
      safeUnbind(svc);
    }
  } else if (settings.bindDnTemplate) {
    userDn = settings.bindDnTemplate.replace('{{username}}', username);
  } else {
    return { ok: false, reason: 'ldap_misconfigured' };
  }

  // Bind as the user to verify the password.
  const client = makeClient(settings);

  try {
    await bindAsync(client, userDn, password);

    // Best-effort fetch of display name + groups (may require the user to read their own entry).
    if (!attrs.memberOf || !attrs.displayName) {
      try {
        const self = await searchAsync(client, userDn, {
          scope: 'base',
          attributes: ['cn', 'displayName', 'memberOf'],
        });

        if (self.length) {
          attrs = { ...self[0].attrs, ...attrs };
        }
      } catch {
        /* non-fatal */
      }
    }
  } catch {
    return { ok: false, reason: 'invalid_credentials' };
  } finally {
    safeUnbind(client);
  }

  const memberOf = attrs.memberOf || [];

  if (!groupMatches(memberOf, settings.allowedGroups)) {
    return { ok: false, reason: 'not_authorized' };
  }

  const isAdmin = settings.adminGroup ? groupMatches(memberOf, settings.adminGroup) : false;
  const displayName = firstVal(attrs, 'displayName') || firstVal(attrs, 'cn') || username;

  return { ok: true, username, displayName, isAdmin };
}

/** Test LDAP connectivity / service bind for the admin UI. */
export async function testConnection(settings) {
  if (!settings?.url) {
    return { ok: false, message: 'No LDAP URL configured' };
  }

  const client = makeClient(settings);

  return await new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (!settled) {
        settled = true;
        safeUnbind(client);
        resolve(result);
      }
    };

    client.on('error', (err) => done({ ok: false, message: String(err?.message || err) }));
    client.on('connectError', (err) => done({ ok: false, message: String(err?.message || err) }));
    client.on('connect', async () => {
      if (settings.serviceDn) {
        try {
          await bindAsync(client, settings.serviceDn, settings.servicePassword || '');
          done({ ok: true, message: 'Connected and service bind succeeded' });
        } catch (err) {
          done({ ok: false, message: `Connected, but service bind failed: ${String(err?.message || err)}` });
        }
      } else {
        done({ ok: true, message: 'Connected to LDAP server' });
      }
    });

    setTimeout(() => done({ ok: false, message: 'Connection timed out' }), 12000);
  });
}
