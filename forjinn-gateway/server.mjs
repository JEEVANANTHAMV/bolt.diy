import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

import { config, internalCommand } from './lib/config.mjs';
import { seedLdapSettings, recordEvent } from './lib/db.mjs';
import { requireUser, requireAdmin } from './lib/auth.mjs';
import { buildAuthRoutes } from './routes/auth.mjs';
import { buildApiRoutes } from './routes/admin.mjs';

const PUBLIC_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'public');

let appReady = false;

// Seed LDAP config from env on first boot (admin edits win afterwards).
seedLdapSettings(config.ldapSeed);

// ---------------------------------------------------------------------------
// 1. Launch the underlying bolt app (wrangler) as a child process.
// ---------------------------------------------------------------------------
function startInternalApp() {
  const env = {
    ...process.env,
    PATH: `${path.join(config.repoRoot, 'node_modules', '.bin')}:${process.env.PATH || ''}`,
  };

  const child = spawn('sh', ['-c', internalCommand()], {
    cwd: config.repoRoot,
    stdio: 'inherit',
    env,
  });

  child.on('exit', (code, signal) => {
    console.error(`[forjinn] internal app exited (code=${code}, signal=${signal}); shutting down gateway.`);
    process.exit(code ?? 1);
  });

  const forward = (sig) => {
    try {
      child.kill(sig);
    } catch {
      /* ignore */
    }

    process.exit(0);
  };

  process.on('SIGTERM', () => forward('SIGTERM'));
  process.on('SIGINT', () => forward('SIGINT'));

  return child;
}

function pingInternal() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: config.internalHost, port: config.internalPort, path: '/', timeout: 3000 },
      (res) => {
        res.resume();
        resolve(true);
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForInternalApp() {
  const deadline = Date.now() + 180000; // 3 min cold-start budget

  while (Date.now() < deadline) {
    if (await pingInternal()) {
      appReady = true;
      console.log('[forjinn] internal app is ready — proxying enabled.');

      return;
    }

    await new Promise((r) => setTimeout(r, 1000));
  }

  console.error('[forjinn] internal app did not become ready within the timeout.');
}

// ---------------------------------------------------------------------------
// 2. Gateway HTTP server.
// ---------------------------------------------------------------------------
const STARTING_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Forjinn — starting</title>
<meta http-equiv="refresh" content="3"><style>body{font-family:system-ui,sans-serif;background:#0A0A0A;color:#FFF7ED;
display:flex;align-items:center;justify-content:center;height:100vh;margin:0}.box{text-align:center}
.spin{width:38px;height:38px;border:3px solid #7C2D12;border-top-color:#F97316;border-radius:50%;margin:0 auto 16px;
animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}</style></head>
<body><div class="box"><div class="spin"></div><h2>Forjinn is starting…</h2><p>This page will refresh automatically.</p></div></body></html>`;

function recordMetrics(_proxyReq, req) {
  try {
    const user = req.forjinnUser?.username;

    if (!user) {
      return;
    }

    const p = req.path || '';

    if (req.method === 'POST' && p.startsWith('/api/chat')) {
      recordEvent('chat', user);
    } else if (req.method === 'POST' && p.includes('/api/') && /deploy/i.test(p)) {
      recordEvent('deploy', user, { path: p });
    }
  } catch {
    /* metrics must never break a request */
  }
}

const proxy = createProxyMiddleware({
  target: `http://${config.internalHost}:${config.internalPort}`,
  changeOrigin: false,
  ws: true,
  xfwd: true, // forward client IP so bolt's rate-limiter / logging see the real address
  proxyTimeout: 0, // never cut long streaming generations
  timeout: 0,
  logLevel: 'warn',
  onProxyReq: recordMetrics,
  onError(err, _req, res) {
    if (res && !res.headersSent && typeof res.status === 'function') {
      res.status(502).send('Bad gateway: the Forjinn app is not reachable.');
    }
  },
});

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

// Health check (unauthenticated) — used by Docker HEALTHCHECK.
app.get('/healthz', (_req, res) => {
  res.json({ status: appReady ? 'ok' : 'starting', appReady });
});

// Gateway's own branded assets (login/admin css + logo) — unauthenticated.
app.use('/forjinn-assets', express.static(PUBLIC_DIR, { maxAge: '1h' }));

// Auth (login/logout) — unauthenticated; has its own body parsers.
app.use(buildAuthRoutes());

// Forjinn JSON APIs (/me + admin/*) — gated inside the router.
app.use('/api/forjinn', buildApiRoutes());

// Admin dashboard page.
app.get('/admin', requireAdmin, (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// Everything else requires a valid session.
app.use(requireUser);

// While the underlying app is still booting, show a friendly "starting" page.
app.use((req, res, next) => {
  if (appReady) {
    next();
    return;
  }

  res.status(503).type('html').send(STARTING_HTML);
});

// Reverse proxy to the bolt app. IMPORTANT: no body parser / compression on this path so the
// streaming chat (SSE) and bolt's COEP/COOP headers pass through untouched.
app.use(proxy);

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`[forjinn] gateway listening on :${config.port} → app on :${config.internalPort}`);

  if (config.ephemeralSecret) {
    console.warn('[forjinn] FORJINN_SESSION_SECRET not set — using a random secret; sessions reset on restart.');
  }

  if (!config.adminPassword) {
    console.warn('[forjinn] FORJINN_ADMIN_PASSWORD not set — the bootstrap admin login is disabled.');
  }
});

// Support proxied WebSocket upgrades (harmless if unused in production).
server.on('upgrade', proxy.upgrade);

startInternalApp();
waitForInternalApp();
