import { AsyncLocalStorage } from 'node:async_hooks';
import { database } from '../storage.js';
import { json } from '../http.js';
import { requireAdmin } from '../session.js';

/* ---------- audit log ---------- */
// Who signed in, who tried and failed, and what an admin changed. One row per event in
// audit_events, the record itself in `doc` (the shape audit.log had, one JSON object per event).
// Written one row at a time, never rewritten: the login/register handshakes are unauthenticated
// and unthrottled by design (see SECURITY.md; only the optional password routes are throttled,
// below), so an event must cost one small insert and nothing more.
//
// On by default. It records strictly less than the instance already holds, and a security
// feature that ships switched off protects nobody. IP addresses are the exception: off unless you
// ask for them, because they are the one field here that says where somebody physically is.
const AUDIT_ON = !/^(0|false|no|off)$/i.test(process.env.AUDIT_LOG || '');
const AUDIT_MAX = Math.max(0, +(process.env.AUDIT_MAX || 5000) || 0);     // 0 = no count cap
const AUDIT_DAYS = Math.max(0, +(process.env.AUDIT_DAYS || 90) || 0);     // 0 = no age cap
const AUDIT_IP = /^full$/i.test(process.env.AUDIT_IP || '') ? 'full'
  : /^(1|true|yes|on|net)$/i.test(process.env.AUDIT_IP || '') ? 'net' : 'off';
let auditSeq = 0;      // never reset, not even by a clear — a wiped log leaves a visible id gap
let auditCount = 0;

// Which header holds the caller depends on what is in front of the API. CF-Connecting-IP comes
// first because a Cloudflare tunnel does NOT forward the client in X-Forwarded-For — that header
// then only carries the tunnel's own container, which looks like a valid answer and isn't. After
// that, the first entry of X-Forwarded-For is the client and everything behind it is our own hops.
// All three are only as trustworthy as the proxy in front: it has to overwrite them rather than
// pass a client-supplied one through. In 'net' mode only the network survives — enough to tell
// one source from another, not enough to point at a person.
function clientIp(req) {
  if (AUDIT_IP === 'off') return null;
  const raw = String(req.headers['cf-connecting-ip'] || '').trim()
    || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || String(req.headers['x-real-ip'] || '').trim()
    // Nothing in front at all: the socket peer is the client, and it cannot be forged. Behind
    // the bundled web container a header always wins before this is reached.
    || String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();
  const ip = raw.replace(/^\[|\]$/g, '').slice(0, 45);
  if (!/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return null;    // never store a header verbatim
  if (AUDIT_IP === 'full') return ip;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\.\d{1,3}$/, '.0/24');
  const g = ip.split(':').filter(Boolean).slice(0, 3).join(':');
  return g ? g + '::/48' : null;
}

// Retention is a cap, not an archive: age first, then the newest AUDIT_MAX of what's left. The
// rows it keeps, oldest first.
async function auditLines() {
  const cut = AUDIT_DAYS ? Date.now() - AUDIT_DAYS * 86400000 : 0;
  const { rows } = await database().query(
    `SELECT doc FROM (SELECT doc, id FROM audit_events WHERE ts >= $1 ORDER BY id DESC LIMIT $2) kept ORDER BY id`,
    [cut, AUDIT_MAX || null]);
  return rows.map(r => r.doc);
}
async function compactAudit() {
  try {
    const db = database();
    if (AUDIT_DAYS) await db.query('DELETE FROM audit_events WHERE ts < $1', [Date.now() - AUDIT_DAYS * 86400000]);
    if (AUDIT_MAX) await db.query('DELETE FROM audit_events WHERE id <= (SELECT id FROM audit_events ORDER BY id DESC OFFSET $1 LIMIT 1)', [AUDIT_MAX]);
    const { rows } = await db.query('SELECT count(*)::int AS n, coalesce(max(id), 0) AS top FROM audit_events');
    auditCount = rows[0].n;
    if (rows[0].top > auditSeq) auditSeq = rows[0].top;
  } catch (e) { console.error('audit compact failed', e.message); }
}

// The events a request records are written before its answer leaves (dispatch.js holds the
// response until they are in, as the old synchronous append did), so whoever got the answer can
// read the event back. Events from timers have no request to wait for them.
const requestScope = new AsyncLocalStorage();
const runRequest = (fn) => requestScope.run({ pending: [] }, fn);
/** A write the current request's answer should wait for, like its audit events (coach/store.js). */
function holdResponseFor(promise) {
  requestScope.getStore()?.pending.push(promise);
}
function auditPending() {
  const store = requestScope.getStore();
  return store ? Promise.allSettled(store.pending) : Promise.resolve();
}

// Never throws: a log that can't be written must not break signing in.
function audit(req, ev, f = {}) {
  if (!AUDIT_ON) return;
  const rec = { id: ++auditSeq, ts: Date.now(), ev, ok: f.ok !== false };
  if (f.user) { rec.uid = f.user.id; rec.name = String(f.user.name || '').slice(0, 40); }
  else {
    if (f.uid) rec.uid = f.uid;
    if (f.name) rec.name = String(f.name).slice(0, 40);
  }
  if (f.target) { rec.tgt = f.target.id; rec.tname = String(f.target.name || '').slice(0, 40); }
  if (f.msg) rec.msg = String(f.msg).slice(0, 120);
  // What a failed proof of ownership was guarding (proveOwner): 'email', 'passkey-add', …
  if (f.act) rec.act = String(f.act).slice(0, 40);
  const ip = clientIp(req);
  if (ip) rec.ip = ip;
  let write;
  try { write = database().query('INSERT INTO audit_events (doc) VALUES ($1)', [JSON.stringify(rec)]); }
  catch (e) { return console.error('audit write failed', e.message); }
  write = write.catch(e => console.error('audit write failed', e.message));
  requestScope.getStore()?.pending.push(write);
  // Amortized: a 5000-event cap prunes once per ~1250 events.
  if (AUDIT_MAX && ++auditCount > AUDIT_MAX * 1.25) write.then(compactAudit);
}

const routes = {
  /* ---------- activity log ---------- */
  // Newest first, paged by id. Not by offset: the log grows at the front of this view, so an
  // offset cursor would repeat a row whenever an event lands between two pages; and not by
  // timestamp, because two events can share a millisecond. The retention applies on read as well
  // as on the hourly compaction, so nothing past it is ever served.
  'GET /api/admin/audit': async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const q = new URL(req.url, 'http://x').searchParams;
    const limit = Math.max(1, Math.min(200, +q.get('limit') || 100));
    const before = +q.get('before') || Infinity;
    const cat = q.get('cat') || '';
    let rows = (await auditLines()).reverse();
    if (cat === 'fail') rows = rows.filter(r => !r.ok);
    else if (cat) rows = rows.filter(r => String(r.ev).startsWith(cat + '.'));
    const page = rows.filter(r => r.id < before).slice(0, limit);
    json(res, 200, {
      events: page,
      total: rows.length,
      nextBefore: page.length === limit ? page[page.length - 1].id : null,
      enabled: AUDIT_ON, ip_mode: AUDIT_IP,
      retention: { max: AUDIT_MAX, days: AUDIT_DAYS },
      now: Date.now()
    });
  },

  // Deleting the log is itself logged, and auditSeq is not reset — so a clear always leaves a
  // visible gap in the ids and can't be used to quietly erase a trace. There is no export route:
  // scripts/export-json.mjs writes audit.log, one JSON object per line, in a format jq reads.
  'POST /api/admin/audit/clear': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    await database().query('DELETE FROM audit_events');
    auditCount = 0;
    audit(req, 'admin.audit.clear', { user: admin });
    json(res, 200, { ok: true });
  },
};

async function start() {
  // The ids carry on from the highest one stored, even with the log off: the import, and an
  // instance that turns it back on, must never hand out an id twice.
  const { rows } = await database().query('SELECT coalesce(max(id), 0) AS top FROM audit_events');
  auditSeq = rows[0].top;
  if (AUDIT_ON) {
    await compactAudit();                          // prune on boot, seed auditCount
    setInterval(compactAudit, 3600000).unref();    // honour AUDIT_DAYS on an idle instance too
  }
}

export { audit, auditPending, holdResponseFor, runRequest, AUDIT_ON, AUDIT_IP, AUDIT_MAX, AUDIT_DAYS };
export const create = () => ({ routes, start });
