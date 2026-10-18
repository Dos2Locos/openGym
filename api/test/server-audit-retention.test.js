/* The activity log in the database keeps what the file did: AUDIT_DAYS and AUDIT_MAX applied at
   start-up and on read, ids that carry on from the highest one stored, and a clear that is itself
   the first event after it. Real server.js in a child, starting from an imported audit.log. */
import { pgTest as test, serverDb, storedAudit } from './helpers.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => { const p = `${uid}:${Date.now() + 86400000}:0`; return `${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`; };
const DAY = 86400000;

async function startServer(t, env, events) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-auditret-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: 'u_adm', name: 'Admin', admin: true }], creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'audit.log'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: await serverDb(dataDir), PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ...env } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  const as = { Cookie: `gymsid=${mint('u_adm')}`, 'Content-Type': 'application/json', Origin: 'http://localhost:8080' };
  return {
    dataDir,
    list: async (q = '') => (await fetch(`${base}/api/admin/audit${q}`, { headers: as })).json(),
    clear: () => fetch(`${base}/api/admin/audit/clear`, { method: 'POST', headers: as, body: '{}' }),
    logout: () => fetch(`${base}/api/logout`, { method: 'POST', headers: as, body: '{}' })
  };
}
const ev = (id, ts, e = 'auth.login.ok') => ({ id, ts, ev: e, ok: true, uid: 'u_adm', name: 'Admin' });

test('AUDIT_MAX keeps the newest events; new ones carry on from the highest id', async t => {
  const now = Date.now();
  const h = await startServer(t, { AUDIT_MAX: '4', AUDIT_DAYS: '0' }, Array.from({ length: 10 }, (_, i) => ev(i + 1, now - (10 - i) * 1000)));
  // the import adds its own note (id 11), so the newest four are 8, 9, 10 and that note
  assert.deepEqual((await storedAudit(h.dataDir)).map(r => r.id), [8, 9, 10, 11], 'pruned at start-up');
  await h.logout();
  const page = await h.list();
  assert.deepEqual(page.events.map(r => r.id), [12, 11, 10, 9], 'newest first, and never more than the cap');
  assert.equal(page.events[0].ev, 'auth.logout');
  assert.deepEqual(page.retention, { max: 4, days: 0 });
});

test('AUDIT_DAYS drops what is older, at start-up and on read', async t => {
  const now = Date.now();
  const h = await startServer(t, { AUDIT_DAYS: '7', AUDIT_MAX: '0' }, [ev(1, now - 30 * DAY), ev(2, now - 8 * DAY), ev(3, now - DAY), ev(4, now - 1000)]);
  const ids = (await h.list()).events.map(r => r.id);
  assert.ok(!ids.includes(1) && !ids.includes(2), `older than seven days: gone (${ids})`);
  assert.ok(ids.includes(3) && ids.includes(4));
  assert.ok(!(await storedAudit(h.dataDir)).some(r => r.id <= 2), 'and not only hidden: removed');
});

test('a clear empties the log, leaves the ids where they were, and is itself the first event after it', async t => {
  const now = Date.now();
  const h = await startServer(t, {}, [ev(1, now - 2000), ev(2, now - 1000)]);
  assert.equal((await h.clear()).status, 200);
  const rows = await storedAudit(h.dataDir);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ev, 'admin.audit.clear');
  assert.ok(rows[0].id > 3, `a visible gap in the ids (${rows[0].id})`);
});
