// The HTTP server: CORS and Private Network Access preflights, the route lookup, the CSRF and
// throttle checks, and the mapping of what a handler throws onto an answer.
import http from 'node:http';
import { ORIGIN } from './config.js';
import { json, HttpError, csrfOk, bodyDeadline, APP_ORIGINS } from './http.js';
import { THROTTLED, AUTH_BURST, ADDR_FAILS, limitAddress, tooMany } from './throttle.js';
import { MediaError } from './media.js';
import { BusyError } from './password.js';
import { auditPending, runRequest } from './modules/audit.js';

// One table, every key in it from exactly one module: two modules claiming the same route is a
// mistake the server refuses to start with, rather than one of them silently losing it.
export function mergeRoutes(modules) {
  const routes = {};
  for (const m of modules) {
    for (const [key, handler] of Object.entries(m.routes)) {
      if (key in routes) throw new Error(`route ${key} is declared by two modules`);
      routes[key] = handler;
    }
  }
  return routes;
}

// The templated keys of a route table, compiled once per table. `{name}` is one non-empty path
// segment, percent-decoded; a segment that does not decode matches nothing.
const templates = new WeakMap();
function matchTemplate(routes, method, pathname) {
  let list = templates.get(routes);
  if (!list) {
    list = Object.keys(routes).filter(k => k.includes('{') && !k.endsWith(' /api/media/{hash}')).map(key => {
      const [m, tpl] = key.split(' ');
      const names = [];
      const re = new RegExp('^' + tpl.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
      return { key, m, re, names };
    });
    templates.set(routes, list);
  }
  for (const { key, m, re, names } of list) {
    if (m !== method) continue;
    const x = re.exec(pathname);
    if (!x) continue;
    try { return { key, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(x[i + 1])])) }; }
    catch { return null; }
  }
  return null;
}

// An answer goes out once the activity-log events of its request are written (modules/audit.js):
// the old log was a synchronous append made before the route answered, and whoever reads the log
// right after an answer still finds the event in it. A database that is slow to take them holds
// the answer up for AUDIT_WAIT_MS at most — the log must never be what stops sign-in.
const AUDIT_WAIT_MS = 2000;
function holdForAudit(res) {
  const end = res.end.bind(res);
  res.end = (...args) => {
    let timer;
    const late = new Promise(r => { timer = setTimeout(r, AUDIT_WAIT_MS); timer.unref(); });
    Promise.race([auditPending(), late]).then(() => { clearTimeout(timer); end(...args); });
    return res;
  };
}

// SQLSTATE classes 08 (connection), 53 (resources), 57 (operator intervention) and 55000 (the
// database refusing connections), and the socket failing outright.
const storageDown = e => /^(08|53|57)/.test(e?.code || '') || e?.code === '55000'
  || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(e?.code) || /Connection terminated/.test(e?.message || '');

export function createServer(routes) {
  const server = http.createServer((req, res) => runRequest(() => serve(req, res)));
  async function serve(req, res) {
    holdForAudit(res);
    bodyDeadline(req);
    // Same-origin (the deployed nginx-proxied web app) never triggers CORS, so this only matters
    // for the paired mobile app calling in from its own WebView origin. It carries no cookie
    // (auth is the Authorization header instead), so Allow-Credentials is deliberately never set —
    // reflecting the origin here can't expose the cookie session to anyone.
    const origin = req.headers.origin;
    if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    if (req.method === 'OPTIONS') {
      // Chrome's Private Network Access asks before a page reaches a LAN address (a phone pairing
      // with 192.168.x.x); an answer without this header is refused like a CORS failure (#329).
      // Only the app's own WebView origins get it, so an arbitrary website still can't reach a
      // LAN-only instance through the visitor's browser.
      const pna = String(req.headers['access-control-request-private-network'] || '').toLowerCase() === 'true'
        && APP_ORIGINS.has(origin);
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        // The CF-Access-* pair: a phone's Cloudflare Access service token (frontend lib/cf-access.js),
        // for an Access application that passes OPTIONS through to the origin.
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret',
        'Access-Control-Max-Age': '86400',
        ...(pna ? { 'Access-Control-Allow-Private-Network': 'true' } : {})
      });
      return res.end();
    }
    // A target that does not parse (`//`, `//api%2Fhealth`) is a bad request, not a server error —
    // and the try below only covers the route handler, so it is refused here.
    let url;
    try { url = new URL(req.url, 'http://x'); }
    catch { return json(res, 400, { error: 'bad request' }); }
    let key = req.method + ' ' + url.pathname;
    // The one route with a parameter in its path. Mapped onto its template key here so the table
    // above stays a plain lookup, and so csrfOk and the catch-all see one name for every file.
    const mm = /^\/api\/media\/([0-9a-f]{64})$/.exec(url.pathname);
    if (mm) { key = req.method + ' /api/media/{hash}'; req.mediaHash = mm[1]; }
    // Templated routes (`DELETE /api/pro/links/{id}`): a segment in braces matches one path
    // segment and lands in req.params. Only tried when no plain key matched.
    if (!(key in routes)) {
      const hit = matchTemplate(routes, req.method, url.pathname);
      if (hit) { key = hit.key; req.params = hit.params; }
    }
    const handler = routes[key];
    if (!handler) return json(res, 404, { error: 'not found' });
    if (!csrfOk(req, key)) {
      // Logged, not audited: this is reachable without a session, and an audit entry per attempt
      // would let anyone fill the log. An operator who has genuinely mis-set ORIGIN needs to see
      // the mismatch, and the container log is where they will look.
      console.warn('refused cross-origin', key, 'origin=' + req.headers.origin, 'expected=' + ORIGIN);
      return json(res, 403, { error: 'cross-origin request refused' });
    }
    // After the origin check, so a forged request spends nobody's budget. The password routes only
    // (see the sign-in throttle above).
    if (key in THROTTLED) {
      const addr = limitAddress(req);
      const kind = THROTTLED[key];
      const wait = AUTH_BURST.take(addr) || (kind ? ADDR_FAILS.retryAfter(kind + '|' + addr) : 0);
      if (wait) return tooMany(res, wait);
    }
    try { await handler(req, res); }
    catch (e) {
      if (e?.clientGone) { console.warn(key, 'client went away mid-body:', e.message); return; }
      if (e instanceof HttpError) {
        if (!res.headersSent) json(res, e.status, { error: e.message });
        return;
      }
      // A refused upload or a missing file: the caller's to act on, never a logged 500.
      if (e instanceof MediaError) {
        if (!res.headersSent) json(res, e.status, { error: e.message, code: e.code, ...e.extra }, e.headers);
        return;
      }
      // Every scrypt slot and the short queue behind them are taken (password.js).
      if (e instanceof BusyError) {
        if (!res.headersSent) json(res, 503, { error: 'the server is busy, try again in a moment', code: 'busy' }, { 'Retry-After': '2' });
        return;
      }
      // The database not answering (down, restarting, refusing connections) is the server's
      // trouble, not a bug in the route: one line, and a 503 the client retries later.
      if (storageDown(e)) {
        console.error(key, 'storage unavailable:', e.message);
        if (!res.headersSent) json(res, 503, { error: 'storage unavailable' }, { 'Retry-After': '5' });
        return;
      }
      console.error(key, e);
      if (!res.headersSent) json(res, 500, { error: 'server error' });
    }
  }
  // Node's default of 300 s for a whole request would answer 408 to a 40 MB video on a ~1 Mbit/s
  // uplink. Half an hour covers that; a stalled upload is cut much sooner by its own 60 s idle
  // timer in media.js, a client that never finishes its headers still meets headersTimeout, and
  // every other route's body still has to arrive within five minutes (bodyDeadline above).
  server.requestTimeout = 30 * 60000;
  server.headersTimeout = 60000;
  return server;
}
