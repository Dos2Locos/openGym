/* Two writes to one profile at once are put one after the other (specs/data-sync): of two PUTs
   over the same revision exactly one is stored and the other is told about it with a 409 — and a
   write to another profile is not held up meanwhile. Real server.js in a child. */
import { pgTest as test, serverDb } from './helpers.mjs';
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

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-conc-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'u1', name: 'One' }, { id: 'u2', name: 'Two' }], creds: [], subs: [], invites: []
  }));
  const url = await serverDb(dataDir);
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: url, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  const put = async (uid, body) => {
    const r = await fetch(`${base}/api/data`, { method: 'PUT', headers: { Cookie: `gymsid=${mint(uid)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { put, url };
}

test('two devices writing over the same revision: one is stored, the other gets a 409 with it — every time', async t => {
  const { put } = await startServer(t);
  let rev = 0;
  for (let i = 0; i < 20; i++) {
    const [a, b] = await Promise.all([
      put('u1', { state: { _ts: i, workouts: [{ id: `a${i}` }], routines: [] }, baseRev: rev, stamped: true }),
      put('u1', { state: { _ts: i, workouts: [{ id: `b${i}` }], routines: [] }, baseRev: rev, stamped: true })
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], `round ${i}: ${a.status} ${b.status}`);
    const [won, lost] = a.status === 200 ? [a, b] : [b, a];
    assert.equal(won.body.rev, rev + 1);
    assert.equal(lost.body.rev, rev + 1, 'the 409 carries the revision the other write made');
    assert.deepEqual(lost.body.state.workouts, [{ id: (won === a ? 'a' : 'b') + i }], 'and its document');
    rev = won.body.rev;
  }
});

test('a profile whose write is held up does not hold up anyone else', async t => {
  const { put, url } = await startServer(t);
  // Hold u1's lock from outside, the way a slow write of its own would.
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  t.after(() => c.end());
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', ['u1']);
  let held = true;
  const blocked = put('u1', { state: { _ts: 1, workouts: [], routines: [] }, baseRev: 0 }).then(r => { assert.equal(held, false, 'u1 waited for its lock'); return r; });

  const t0 = Date.now();
  const other = await put('u2', { state: { _ts: 1, workouts: [], routines: [] }, baseRev: 0 });
  assert.equal(other.status, 200);
  assert.ok(Date.now() - t0 < 2000, `u2 was not held up (${Date.now() - t0} ms)`);

  held = false;
  await c.query('COMMIT');
  assert.equal((await blocked).status, 200);
});
