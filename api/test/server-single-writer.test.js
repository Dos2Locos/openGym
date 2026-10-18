/* One server per database (db/writer-lock.js): the accounts are held in the server's memory between
   writes, so a second server on the same database is refused at start-up rather than allowed to
   work from a copy the first never sees. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEEDS_PG, testDb, boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function start(url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-writer-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dir, DATABASE_URL: url }
  });
  const h = { child, log: '', dir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  return h;
}

test('a second server against the same database refuses to start', { skip: NEEDS_PG }, async t => {
  const db = await testDb();
  const first = start(db.url);
  t.after(async () => { first.child.kill('SIGKILL'); fs.rmSync(first.dir, { recursive: true, force: true }); await db.drop(); });
  await boundPort(first.child, () => first.log);

  const second = start(db.url);
  const code = await new Promise(r => second.child.on('exit', r));
  fs.rmSync(second.dir, { recursive: true, force: true });
  assert.notEqual(code, 0);
  assert.match(second.log, /another openGym server is already running against this database/);
  assert.doesNotMatch(second.log, /gym-api on :/);

  // and once the first one is gone, a new one starts
  first.child.kill('SIGKILL');
  await new Promise(r => first.child.on('exit', r));
  const third = start(db.url);
  t.after(() => { third.child.kill('SIGKILL'); fs.rmSync(third.dir, { recursive: true, force: true }); });
  assert.ok(await boundPort(third.child, () => third.log));
});
