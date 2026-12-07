/* B3 group 2: what an admin can do about professionals — the mark, requesting links, withdrawing
   a pending one — and what they can never do (touch a live link, see an athlete's training).
   Real server.js in a child, same harness as server-admin-delete.test.js. */
import { pgTest as test, serverDb, storedAudit, plantState, boundPort } from './helpers.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const ADMIN = 'u_adm', PRO = 'u_pro', PRO2 = 'u_pro2', ATH = 'u_ath', ATH2 = 'u_ath2', PLAIN = 'u_plain';
const as = uid => ({ Cookie: `gymsid=${mint(uid)}`, 'Content-Type': 'application/json' });
const now = () => new Date().toISOString();
const SECRET_WORKOUT = 'Zercher squat to failure, felt a twinge';

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-proadm-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [
      { id: ADMIN, name: 'Adminna', created: now(), admin: true },
      { id: PRO, name: 'Paula Pro', created: now(), professional: true },
      { id: PRO2, name: 'Pablo Pro', created: now(), professional: true },
      { id: ATH, name: 'Ana Athlete', created: now() },
      { id: ATH2, name: 'Alex Athlete', created: now() },
      { id: PLAIN, name: 'Plain', created: now() }
    ], creds: [], subs: [], invites: []
  }));
  const url = await serverDb(dataDir);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: url, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
  });
  const h = { log: '', dataDir, url };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  t.after(async () => { child.kill('SIGKILL'); await pool.end(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.pool = pool;
  await plantState(dataDir, ATH, { unit: 'kg', workouts: [{ id: 'w1', d: '2026-01-01', note: SECRET_WORKOUT, exercises: [] }], _rev: 1 });
  h.call = async (method, route, uid, body) => {
    const r = await fetch(h.api + route, { method, headers: { ...(uid ? as(uid) : {}), Origin: 'http://localhost:8080', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const raw = await r.text();
    let b = null; try { b = JSON.parse(raw); } catch { /* not json */ }
    return { status: r.status, body: b, raw };
  };
  h.links = async () => (await pool.query('SELECT * FROM professional_links ORDER BY created_at')).rows;
  return h;
}

test('an admin designates and retires the professional mark, themselves included', async t => {
  const h = await start(t);
  let r = await h.call('PUT', `/api/admin/users/${ATH}/professional`, ADMIN, { professional: true });
  assert.deepEqual([r.status, r.body.professional], [200, true]);
  assert.equal((await h.call('GET', '/api/admin/user?id=' + ATH, ADMIN)).body.user.professional, true);
  assert.equal((await h.call('GET', '/api/admin/users', ADMIN)).body.users.find(u => u.id === ATH).professional, true);
  r = await h.call('PUT', `/api/admin/users/${ATH}/professional`, ADMIN, { professional: false });
  assert.equal(r.body.professional, false);
  // One account, both marks: the admin can practise and still be an admin.
  r = await h.call('PUT', `/api/admin/users/${ADMIN}/professional`, ADMIN, { professional: true });
  assert.equal(r.status, 200);
  const me = await h.call('GET', '/api/me', ADMIN);
  assert.deepEqual([me.body.user.admin, me.body.user.professional], [true, true]);
  const ev = (await storedAudit(h.dataDir)).map(e => e.ev);
  assert.deepEqual(ev.filter(e => e.startsWith('admin.professional')), ['admin.professional.grant', 'admin.professional.revoke', 'admin.professional.grant']);
});

test('anyone who is not an admin is refused, with 403 (401 without a session)', async t => {
  const h = await start(t);
  for (const uid of [PLAIN, PRO]) {
    const r = await h.call('PUT', `/api/admin/users/${PLAIN}/professional`, uid, { professional: true });
    assert.equal(r.status, 403, uid);
  }
  assert.equal((await h.call('PUT', `/api/admin/users/${PLAIN}/professional`, null, { professional: true })).status, 401);
  assert.equal((await h.call('GET', '/api/me', PLAIN)).body.user.professional, false, 'nothing changed');
  assert.equal((await h.call('PUT', `/api/admin/users/${PLAIN}/professional`, ADMIN, { professional: 'yes' })).status, 400);
  assert.equal((await h.call('PUT', '/api/admin/users/nobody/professional', ADMIN, { professional: true })).status, 404);
  for (const [m, p] of [['GET', '/api/admin/pro/links'], ['POST', '/api/admin/pro/links'], ['DELETE', '/api/admin/pro/links/x']]) {
    assert.equal((await h.call(m, p, PRO, m === 'POST' ? {} : undefined)).status, 403, m + ' ' + p);
  }
});

test('an admin requests a link: it is pending, empty-handed, not repeated, not with oneself', async t => {
  const h = await start(t);
  const ask = (pro, ath) => h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: pro, athleteId: ath });
  const r = await ask(PRO, ATH);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.link.status, r.body.link.scopes, r.body.link.requestedBy], ['pending', [], 'admin']);
  assert.deepEqual([r.body.link.professional.name, r.body.link.athlete.name], ['Paula Pro', 'Ana Athlete']);
  assert.equal((await ask(PRO, ATH)).status, 409);
  assert.equal((await ask(PRO, PRO)).status, 400);
  assert.equal((await ask(PLAIN, ATH)).status, 400, 'the one assigned must be a professional');
  assert.equal((await ask(PRO, 'nobody')).status, 404);
  assert.equal((await h.links()).length, 1);
  // A pending link gives no access: nothing of the athlete's reaches the professional's session.
  assert.equal((await h.call('GET', `/api/pro/athletes/${ATH}/training`, PRO)).status, 404, 'no read route is open yet, and a pending link opens none');
  const list = await h.call('GET', '/api/admin/pro/links', ADMIN);
  assert.equal(list.body.links.length, 1);
  assert.ok(!list.raw.includes(SECRET_WORKOUT), 'metadata only');
  assert.ok(!/workout|exercises/.test(list.raw));
  assert.ok((await storedAudit(h.dataDir)).some(e => e.ev === 'admin.pro.link.assign' && e.tgt === ATH && e.msg === 'Paula Pro'));
});

test('an admin can withdraw a pending link, never a live one', async t => {
  const h = await start(t);
  const a = (await h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: PRO, athleteId: ATH })).body.link;
  const b = (await h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: PRO, athleteId: ATH2 })).body.link;
  await h.pool.query("UPDATE professional_links SET status = 'active', scopes = '{training}', consented_at = now() WHERE id = $1", [b.id]);
  assert.equal((await h.call('DELETE', `/api/admin/pro/links/${b.id}`, ADMIN)).status, 403, 'a live link is not the operator\'s to break');
  assert.equal((await h.links()).find(l => l.id === b.id).status, 'active');
  assert.equal((await h.call('DELETE', `/api/admin/pro/links/${a.id}`, ADMIN)).status, 200);
  assert.equal((await h.call('DELETE', `/api/admin/pro/links/${a.id}`, ADMIN)).status, 404);
  assert.equal((await h.call('DELETE', '/api/admin/pro/links/nope', ADMIN)).status, 404);
  assert.ok((await storedAudit(h.dataDir)).some(e => e.ev === 'admin.pro.link.withdraw'));
});

test('retiring the mark leaves the links on file and the account untouched', async t => {
  const h = await start(t);
  await h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: PRO, athleteId: ATH });
  await h.call('PUT', `/api/admin/users/${PRO}/professional`, ADMIN, { professional: false });
  assert.equal((await h.links()).length, 1);
  assert.equal((await h.call('GET', '/api/me', PRO)).body.user.professional, false);
  // Giving the mark back does not make anything new: it is the same pending request.
  await h.call('PUT', `/api/admin/users/${PRO}/professional`, ADMIN, { professional: true });
  assert.equal((await h.links()).length, 1);
});

test('deleting an account says what goes with it, and takes its links and codes along', async t => {
  const h = await start(t);
  await h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: PRO, athleteId: ATH });
  await h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: PRO2, athleteId: ATH });
  await h.pool.query("INSERT INTO professional_codes (id, professional_id, code_hash, last4, expires_at) VALUES ('c1', $1, 'h', 'ABCD', now() + interval '1 day')", [PRO]);
  assert.deepEqual((await h.call('GET', '/api/admin/user?id=' + ATH, ADMIN)).body.pro, { links: 2, codes: 0 });
  assert.deepEqual((await h.call('GET', '/api/admin/user?id=' + PRO, ADMIN)).body.pro, { links: 1, codes: 1 });
  assert.equal((await h.call('POST', '/api/admin/user/delete', ADMIN, { id: PRO })).status, 200);
  assert.equal((await h.pool.query('SELECT count(*)::int AS n FROM professional_codes')).rows[0].n, 0);
  assert.equal((await h.links()).length, 1);
  assert.equal((await h.call('POST', '/api/admin/user/delete', ADMIN, { id: ATH })).status, 200);
  assert.equal((await h.links()).length, 0);
  assert.equal(h.log.split('\n').filter(l => /^\s+at /.test(l)).length, 0, h.log);
});
