/* What the Coach keeps lives in the database: an instance's coach.json and coach/<uid>.json come
   in with the first-boot import, a change an admin makes is in coach_config by the time the answer
   arrives, it is what the next start reads, and none of it is written back to DATA_DIR. Real
   server.js in a child. */
import { pgTest as test, serverDb, readDb } from './helpers.mjs';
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

async function start(t, dataDir) {
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: await serverDb(dataDir), PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  const exit = new Promise(r => child.on('exit', r));
  t.after(() => child.kill('SIGKILL'));
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  const as = { Cookie: `gymsid=${mint('u_adm')}`, 'Content-Type': 'application/json', Origin: 'http://localhost:8080' };
  return {
    stop: async () => { child.kill('SIGKILL'); await exit; },
    admin: async (method, p, body) => { const r = await fetch(`${base}${p}`, { method, headers: as, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; }
  };
}

test('imported, changed, read back after a restart — and never written to DATA_DIR', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-coachstore-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: 'u_adm', name: 'Admin', admin: true }], creds: [], subs: [], invites: [] }));
  const coachJson = JSON.stringify({ enabled: false, provider: 'fixture', caps: { perProfileDaily: 3, instanceDaily: 0 } });
  fs.writeFileSync(path.join(dataDir, 'coach.json'), coachJson);
  fs.mkdirSync(path.join(dataDir, 'coach'));
  fs.writeFileSync(path.join(dataDir, 'coach', 'u_adm.json'), JSON.stringify({ daily: null, current: null, pending: null, history: [], share: true }));

  let s = await start(t, dataDir);
  const before = (await s.admin('GET', '/api/admin/coach')).body;
  assert.equal(before.caps.perProfileDaily, 3, 'the imported configuration is the one in use');

  const r = await s.admin('POST', '/api/admin/coach/config', { enabled: true, caps: { perProfileDaily: 7 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const stored = await readDb(await serverDb(dataDir));
  assert.equal(stored.coach.enabled, true, 'stored by the time the answer came');
  assert.equal(stored.coach.caps.perProfileDaily, 7);
  assert.equal(stored.coachUsers.get('u_adm').share, true);

  await s.stop();
  s = await start(t, dataDir);
  const after = (await s.admin('GET', '/api/admin/coach')).body;
  assert.equal(after.enabled, true, 'what the next start reads');
  assert.equal(after.caps.perProfileDaily, 7);
  assert.equal(fs.readFileSync(path.join(dataDir, 'coach.json'), 'utf8'), coachJson, 'the imported file is left as it was');
});
