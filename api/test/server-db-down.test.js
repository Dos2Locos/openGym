/* The database going away under a running server (specs/server-storage): the health check says
   so with a 503, a change that cannot be saved is a 5xx and is not kept in memory either, and once
   the database is back everything carries on. Real server.js in a child; "down" is this test's
   database refusing connections and dropping the ones it has, which is what a stopped server looks
   like from the API's side without stopping the PostgreSQL other test files share. */
import { pgTest as test, serverDb, storedDb } from './helpers.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => { const p = `${uid}:${Date.now() + 86400000}:0`; return `${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function admin(sql, args) {
  const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  try { return await c.query(sql, args); } finally { await c.end(); }
}
const name = url => new URL(url).pathname.slice(1);
async function down(url) {
  await admin(`ALTER DATABASE ${name(url)} ALLOW_CONNECTIONS false`);
  await admin('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [name(url)]);
}
const up = url => admin(`ALTER DATABASE ${name(url)} ALLOW_CONNECTIONS true`);

test('health, a failed save and the way back', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-dbdown-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'u_adm', name: 'Admin', admin: true }, { id: 'u_one', name: 'One' }], creds: [], subs: [], invites: []
  }));
  const url = await serverDb(dataDir);
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: url, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', AUDIT_LOG: '0' } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  let exited = null;
  child.on('exit', c => { exited = c; });
  t.after(async () => { child.kill('SIGKILL'); await up(url).catch(() => {}); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  const as = uid => ({ Cookie: `gymsid=${mint(uid)}`, 'Content-Type': 'application/json', Origin: 'http://localhost:8080' });
  const disable = () => fetch(`${base}/api/admin/user/disable`, { method: 'POST', headers: as('u_adm'), body: JSON.stringify({ id: 'u_one', disabled: true }) });
  const health = async () => { const r = await fetch(`${base}/api/health`); return { status: r.status, body: await r.json() }; };

  assert.deepEqual(await health(), { status: 200, body: { ok: true, users: 2, writable: true, database: true } });

  await down(url);
  await sleep(5200);   // past the health check's five-second window
  const h = await health();
  assert.equal(h.status, 503);
  assert.deepEqual(h.body, { ok: false, writable: true, database: false });

  const r = await disable();
  assert.equal(r.status, 503, "a change that cannot be saved is a 503");
  assert.deepEqual(await r.json(), { error: "storage unavailable" });
  const me = await fetch(`${base}/api/me`, { headers: as('u_one') });
  assert.equal(me.status, 200, 'and it is not kept in memory: the account still signs in');
  assert.equal(exited, null, `the server stays up:\n${log}`);

  await up(url);
  await sleep(5200);
  assert.equal(exited, null, `still up after the outage:\n${log}`);
  assert.equal((await health()).status, 200, "back once the database is");
  assert.equal((await disable()).status, 200);
  assert.equal((await storedDb(dataDir)).users.find(u => u.id === 'u_one').disabled, true);
  assert.equal((await fetch(`${base}/api/me`, { headers: as('u_one') })).status, 401);
});
