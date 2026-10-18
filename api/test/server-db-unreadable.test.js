/* Damaged files at the move to the database. An unreadable db.json (a write cut short by a power
   loss, a damaged restore) once booted with zero users and the first save replaced it: every
   profile locked out, every history orphaned, the first visitor admin under FIRST_USER_ADMIN
   (QA 2026-10-06). The import must never do the equivalent: it uses db.json.bak where the old
   server would have, refuses to start rather than leave anything out, and never touches a file.
   Real server.js in a child. */
import { pgTest as test, serverDb, storedDb } from './helpers.mjs';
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
const cookie = uid => { const p = `${uid}:${Date.now() + 86400000}:0`; return `gymsid=${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`; };
const USERS = [{ id: 'u_a', name: 'Anna', created: new Date().toISOString() }, { id: 'u_b', name: 'Bruno', created: new Date().toISOString() }];

function dataDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-dbx-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(d, 'db.json'), JSON.stringify({ users: USERS, creds: [], subs: [], invites: [] }));
  return d;
}
async function start(t, d, env = {}) {
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: await serverDb(d), PORT: '0', DATA_DIR: d, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ...env } });
  const h = { log: '', child };
  child.stdout.on('data', x => h.log += x); child.stderr.on('data', x => h.log += x);
  h.exit = new Promise(r => child.on('exit', code => r(code)));
  t.after(() => child.kill('SIGKILL'));
  return h;
}
const listing = d => fs.readdirSync(d).sort();

test('db.json cut short with no copy beside it: the server refuses to start and touches nothing', async t => {
  const d = dataDir(t);
  const full = fs.readFileSync(path.join(d, 'db.json'), 'utf8');
  fs.writeFileSync(path.join(d, 'db.json'), full.slice(0, full.length >> 1));
  const before = listing(d);
  const h = await start(t, d);
  assert.equal(await h.exit, 1);
  assert.match(h.log, /cannot import .*nothing was imported/s);
  assert.match(h.log, /db\.json: .*db\.json\.bak is missing/);
  assert.doesNotMatch(h.log, /gym-api on :/);
  assert.equal(fs.readFileSync(path.join(d, 'db.json'), 'utf8'), full.slice(0, full.length >> 1), 'the file is as it was');
  assert.deepEqual(listing(d), before, 'and nothing was added beside it');
  assert.deepEqual((await storedDb(d)).users, [], 'and the database holds nothing of it');
});

test('db.json unreadable with a readable db.json.bak: the copy is imported and every account is there', async t => {
  const d = dataDir(t);
  fs.copyFileSync(path.join(d, 'db.json'), path.join(d, 'db.json.bak'));
  fs.writeFileSync(path.join(d, 'db.json'), '{"users":[{"id"');
  const h = await start(t, d);
  const base = `http://127.0.0.1:${await boundPort(h.child, () => h.log)}`;
  for (const uid of ['u_a', 'u_b']) {
    const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie(uid) } })).json();
    assert.equal(me.user?.id, uid);
  }
  assert.match(h.log, /imported db\.json\.bak/);
  assert.equal(fs.readFileSync(path.join(d, 'db.json'), 'utf8'), '{"users":[{"id"', 'the damaged file is left as it was');
});

test('an unreadable state file stops the import, by name, and is not replaced', async t => {
  const d = dataDir(t);
  fs.writeFileSync(path.join(d, 'state-u_a.json'), '{"_rev":7,"workouts":[{"id":"w1"');
  fs.writeFileSync(path.join(d, 'state-u_b.json'), '{"_rev":');
  const h = await start(t, d);
  assert.equal(await h.exit, 1);
  assert.match(h.log, /state-u_a\.json: /);
  assert.match(h.log, /state-u_b\.json: /, 'every unreadable file is listed, not only the first');
  assert.equal(fs.readFileSync(path.join(d, 'state-u_a.json'), 'utf8'), '{"_rev":7,"workouts":[{"id":"w1"');
  assert.deepEqual((await storedDb(d)).users, [], 'nothing of the instance was imported');
});
