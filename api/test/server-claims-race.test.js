/* What two requests must not both get, when they arrive together: the same one-time invite, the
   same sign-in e-mail, the admin role of an instance's first profile. Every one of them is
   decided in memory with nothing awaited between the check and the change (design.md §4), and the
   e-mail is backed by a UNIQUE constraint in the database. Sent here side by side, many times,
   against a real server. Password sign-up is the route used: it needs no authenticator, and its
   hash is the long await in the middle where a race would land. */
import { pgTest as test, serverDb, storedDb } from './helpers.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, withAge14 } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery 1';

async function startServer(t, { env = {}, invites = [] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-race-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  // Not empty, or there is nothing to import and FIRST_USER_ADMIN would see the instance as new:
  // the admin case below starts without this file.
  if (env.FIRST_USER_ADMIN !== '1') fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [], creds: [], subs: [], invites }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: await serverDb(dataDir), PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', PASSWORD_LOGIN: '1', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  let ip = 0;
  h.register = async body => {
    const r = await fetch(`${h.api}/api/register/password`, {
      method: 'POST',
      // A different address each, so the sign-up throttle never decides the outcome.
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': `198.51.100.${++ip % 250}` },
      body: JSON.stringify(withAge14('/api/register/password', { password: PASSWORD, ...body }))
    });
    return { status: r.status, body: await r.json() };
  };
  return h;
}
const ROUNDS = 5;

test('one invite code, two sign-ups at once: exactly one gets in', async t => {
  const invites = Array.from({ length: ROUNDS }, (_, i) => ({ code: `RACE${i}`, note: '', createdBy: 'x', created: new Date().toISOString() }));
  const h = await startServer(t, { env: { INVITE_ONLY: '1' }, invites });
  for (let i = 0; i < ROUNDS; i++) {
    const r = await Promise.all([h.register({ name: `A${i}`, code: `RACE${i}` }), h.register({ name: `B${i}`, code: `RACE${i}` })]);
    assert.deepEqual(r.map(x => x.status).sort(), [200, 403], JSON.stringify(r));
  }
  const db = await storedDb(h.dataDir);
  assert.equal(db.users.length, ROUNDS, 'one profile per code');
  for (const inv of db.invites) assert.ok(db.users.some(u => u.id === inv.usedBy && u.invitedBy === inv.code), inv.code);
});

test('one e-mail, two sign-ups at once: exactly one gets the address', async t => {
  const h = await startServer(t);
  for (let i = 0; i < ROUNDS; i++) {
    const email = `same${i}@example.com`;
    const r = await Promise.all([h.register({ name: `C${i}`, email }), h.register({ name: `D${i}`, email })]);
    assert.deepEqual(r.map(x => x.status).sort(), [200, 409], JSON.stringify(r));
  }
  const emails = (await storedDb(h.dataDir)).users.map(u => u.email).filter(Boolean);
  assert.equal(new Set(emails).size, emails.length, 'no address held twice');
  assert.equal(emails.length, ROUNDS);
});

test('FIRST_USER_ADMIN: of two profiles made at once on an empty instance, exactly one is the admin', async t => {
  const h = await startServer(t, { env: { FIRST_USER_ADMIN: '1' } });
  const r = await Promise.all([h.register({ name: 'First' }), h.register({ name: 'Second' })]);
  assert.deepEqual(r.map(x => x.status), [200, 200]);
  assert.deepEqual(r.map(x => x.body.user.admin).sort(), [false, true]);
  assert.equal((await storedDb(h.dataDir)).users.filter(u => u.admin).length, 1);
});
