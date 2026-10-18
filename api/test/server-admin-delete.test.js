/* Issue #107: disabling locks an account out but deliberately leaves state-<uid>.json and the
   credential record in place, so "no data remains" was not reachable from the dashboard. Delete
   removes the user, their credentials, their push subscriptions, their training history and any
   Coach credential — and refuses the two cases nothing in the UI could undo afterwards. Real
   server.js in a child, same harness as server-admin-state.test.js. */
import { pgTest as test, serverDb, storedDb, storedState } from './helpers.mjs';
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
const mintSession = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const ADMIN = 'u_adm_1', ADMIN2 = 'u_adm_2', VICTIM = 'u_vic_1';
const as = uid => ({ Cookie: `gymsid=${mintSession(uid)}`, 'Content-Type': 'application/json' });
async function startServer(t, { twoAdmins = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-del-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  const users = [
    { id: ADMIN, name: 'Adminna', created: new Date().toISOString(), admin: true },
    { id: VICTIM, name: 'Mallory', created: new Date().toISOString(), invitedBy: 'CODE1' },
  ];
  if (twoAdmins) users.push({ id: ADMIN2, name: 'Second', created: new Date().toISOString(), admin: true });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users,
    creds: [{ id: 'c-victim', userId: VICTIM, publicKey: 'x' }, { id: 'c-admin', userId: ADMIN, publicKey: 'y' }],
    subs: [{ endpoint: 'https://push/victim', userId: VICTIM }, { endpoint: 'https://push/admin', userId: ADMIN }],
    invites: [{ code: 'CODE1', usedBy: VICTIM, usedAt: new Date().toISOString() }],
  }));
  fs.writeFileSync(path.join(dataDir, `state-${VICTIM}.json`), JSON.stringify({ unit: 'kg', workouts: [], _rev: 3 }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: await serverDb(dataDir), PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' },
  });
  const h = { api: '', log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  // The boot line carries the port the listener bound, so it is both the address and the
  // readiness signal — see boundPort in helpers.mjs for why the test does not pick one.
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  h.del = async (id, uid = ADMIN) => {
    const r = await fetch(`${h.api}/api/admin/user/delete`, { method: 'POST', headers: { ...as(uid), Origin: 'http://localhost:8080' }, body: JSON.stringify({ id }) });
    return { status: r.status, body: await r.json() };
  };
  h.db = async () => (await storedDb(h.dataDir));
  h.stackFrames = () => h.log.split('\n').filter(l => /^\s+at /.test(l)).length;
  return h;
}

test('removes the account and everything attached to it', async t => {
  const h = await startServer(t);
  assert.ok(((await storedState(h.dataDir, VICTIM)) !== null));
  const res = await h.del(VICTIM);
  assert.equal(res.status, 200);

  const db = await h.db();
  assert.deepEqual(db.users.map(u => u.id), [ADMIN], 'the user is gone');
  assert.deepEqual(db.creds.map(c => c.userId), [ADMIN], 'their passkeys are gone');
  assert.deepEqual(db.subs.map(s => s.userId), [ADMIN], 'their push subscriptions are gone');
  assert.equal(((await storedState(h.dataDir, VICTIM)) !== null), false, 'their history is gone');
  // The code they joined with stays burned: it was used, and freeing it would quietly widen
  // an invite-only instance.
  assert.equal(db.invites[0].usedBy, VICTIM);
  assert.equal(h.stackFrames(), 0, `no stack traces:\n${h.log}`);
});

test('their session stops working immediately', async t => {
  const h = await startServer(t);
  const before = await fetch(`${h.api}/api/me`, { headers: as(VICTIM) });
  assert.equal(before.status, 200);
  await h.del(VICTIM);
  const after = await fetch(`${h.api}/api/me`, { headers: as(VICTIM) });
  assert.equal(after.status, 401, 'a cookie for a deleted account is worthless');
});

test('refuses the two deletions that cannot be undone', async t => {
  const h = await startServer(t);
  const self = await h.del(ADMIN);
  assert.equal(self.status, 400);
  assert.match(self.body.error, /your own account/);

  const last = await h.del(ADMIN, ADMIN);   // ADMIN is also the only admin
  assert.equal(last.status, 400);
  assert.equal((await h.db()).users.length, 2, 'nothing was removed');
});

test('another admin can be deleted while one remains', async t => {
  const h = await startServer(t, { twoAdmins: true });
  const res = await h.del(ADMIN2);
  assert.equal(res.status, 200);
  assert.deepEqual((await h.db()).users.map(u => u.id).sort(), [ADMIN, VICTIM].sort());
});

test('says so plainly when the account is not there, and needs an admin', async t => {
  const h = await startServer(t);
  const missing = await h.del('nobody');
  assert.equal(missing.status, 404);
  const asVictim = await h.del(ADMIN, VICTIM);
  assert.equal(asVictim.status, 403, 'an ordinary user cannot delete anyone');
  assert.equal((await h.db()).users.length, 2);
});

test('a deletion the database refuses leaves the account, its history and its uploads in place', async t => {
  const h = await startServer(t);
  // An upload of theirs on disk, the folder media.js keeps per profile.
  const dir = path.join(h.dataDir, 'uploads', VICTIM);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a'.repeat(64) + '.jpg'), 'jpeg');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: await serverDb(h.dataDir) });
  await c.connect();
  t.after(() => c.end());
  await c.query(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$;
    CREATE TRIGGER refuse BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION refuse();`);

  const res = await h.del(VICTIM);
  assert.equal(res.status, 500);
  const db = await h.db();
  assert.deepEqual(db.users.map(u => u.id), [ADMIN, VICTIM], 'the account is still there');
  assert.ok(await storedState(h.dataDir, VICTIM), 'and so is their history');
  assert.ok(fs.existsSync(path.join(dir, 'a'.repeat(64) + '.jpg')), 'and their uploads');
  const me = await fetch(`${h.api}/api/me`, { headers: as(VICTIM) });
  assert.equal(me.status, 200, 'and the server still treats them as an account');

  await c.query('DROP TRIGGER refuse ON users');
  assert.equal((await h.del(VICTIM)).status, 200, 'once the database takes it, the deletion goes through');
  assert.equal(fs.existsSync(dir), false);
});
