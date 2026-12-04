import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { getDb, getDashboardState, PROJECT_ROOT } from './db.mjs';
import { dispatchAppTool } from './tool_dispatch.mjs';

const PORT = Number(process.env.PORT || 4177);
const HTML_PATH = path.join(PROJECT_ROOT, 'dist', 'app.html');
const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MiB

const DEV_TOKEN = crypto.randomBytes(16).toString('hex');

const BLOCKED_OS_TOOLS = new Set([
  'app_install_scheduler',
  'app_uninstall_scheduler',
  'app_clipboard_copy',
  'app_clipboard_paste',
  'app_create_digest_draft',
  'app_fetch_gmail_receipts',
]);

function safeTokenEquals(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1.length !== s2.length || s1.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(s1, 'utf8'), Buffer.from(s2, 'utf8'));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', c => {
      if (aborted) return;
      totalBytes += c.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error('Payload too large (max 10 MiB)');
        err.statusCode = 413;
        req.resume();
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const s = Buffer.concat(chunks).toString('utf8');
        resolve(s ? JSON.parse(s) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', err => {
      if (!aborted) reject(err);
    });
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function injectDevTokenMeta(html, token) {
  const metaTag = `<meta name="agy-dev-token" content="${token}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${metaTag}`);
  }
  return `${metaTag}${html}`;
}

export function createDevServer(dbPath, opts = {}) {
  const requireToken = opts.requireToken !== false;

  const server = http.createServer(async (req, res) => {
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr?.port ? addr.port : PORT;
    const allowedHosts = new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`]);
    const allowedOrigins = new Set([`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`]);

    const hostHdr = String(req.headers.host || '').toLowerCase();
    if (!allowedHosts.has(hostHdr)) {
      sendJson(res, 403, { error: 'Forbidden Host header (DNS rebinding protection)' });
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${boundPort}`);
    const db = getDb(dbPath);

    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        if (!fs.existsSync(HTML_PATH)) {
          res.writeHead(503, { 'Content-Type': 'text/plain' });
          res.end('dist/app.html not built yet. Run npm run build:ui');
          return;
        }
        const html = injectDevTokenMeta(fs.readFileSync(HTML_PATH, 'utf8'), DEV_TOKEN);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      const getDevBlockedTools = () => (process.env.AGY_DEV_ALLOW_OS === '1' ? [] : Array.from(BLOCKED_OS_TOOLS));

      if (req.method === 'GET' && url.pathname === '/api/caps') {
        if (requireToken) {
          const hdrToken = req.headers['x-agy-token'];
          const queryToken = url.searchParams.get('token');
          if (!safeTokenEquals(hdrToken, DEV_TOKEN) && !safeTokenEquals(queryToken, DEV_TOKEN)) {
            sendJson(res, 401, { error: 'Unauthorized: missing or invalid X-AGY-Token' });
            return;
          }
        }
        sendJson(res, 200, {
          ok: true,
          dev_blocked_tools: getDevBlockedTools(),
          allow_os_tools: process.env.AGY_DEV_ALLOW_OS === '1',
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        if (requireToken) {
          const hdrToken = req.headers['x-agy-token'];
          const queryToken = url.searchParams.get('token');
          if (!safeTokenEquals(hdrToken, DEV_TOKEN) && !safeTokenEquals(queryToken, DEV_TOKEN)) {
            sendJson(res, 401, { error: 'Unauthorized: missing or invalid X-AGY-Token' });
            return;
          }
        }
        const month = url.searchParams.get('month') || undefined;
        const startDate = url.searchParams.get('start_date') || undefined;
        const endDate = url.searchParams.get('end_date') || undefined;
        const tag = url.searchParams.get('tag') || undefined;
        const state = getDashboardState(db, { month, startDate, endDate, tag });
        sendJson(res, 200, { ...state, dev_blocked_tools: getDevBlockedTools() });
        return;
      }

      if (req.method === 'POST' && url.pathname.startsWith('/api/tool/')) {
        const originHdr = req.headers.origin;
        if (originHdr && !allowedOrigins.has(String(originHdr).toLowerCase())) {
          sendJson(res, 403, { error: 'Forbidden Origin header' });
          return;
        }

        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        if (!contentType.startsWith('application/json')) {
          sendJson(res, 415, { error: 'Content-Type must be application/json' });
          return;
        }

        if (!safeTokenEquals(req.headers['x-agy-token'], DEV_TOKEN)) {
          sendJson(res, 401, { error: 'Unauthorized: missing or invalid X-AGY-Token' });
          return;
        }

        const toolName = decodeURIComponent(url.pathname.slice('/api/tool/'.length));
        if (BLOCKED_OS_TOOLS.has(toolName) && process.env.AGY_DEV_ALLOW_OS !== '1') {
          sendJson(res, 403, { error: `OS-exec tool "${toolName}" is blocked in dev server (set AGY_DEV_ALLOW_OS=1 to allow)` });
          return;
        }

        const body = await readBody(req);
        const allowOsExec = process.env.AGY_DEV_ALLOW_OS === '1';
        const out = await dispatchAppTool(db, toolName, body, { allowOsExec });
        sendJson(res, 200, out.isRaw ? out.data : out.state);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } catch (err) {
      const msg = String(err?.message || err);
      const status = err?.statusCode || (msg.startsWith('Unknown tool:') ? 404 : 400);
      sendJson(res, status, { error: msg });
    }
  });

  server.devToken = DEV_TOKEN;
  return server;
}

function isDirectEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

if (isDirectEntrypoint()) {
  const server = createDevServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`AGY Copilot local preview listening on http://127.0.0.1:${PORT}`);
  });
}
