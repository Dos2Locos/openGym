/* The VAPID pair is made once per instance and kept in the database: two servers starting over
   the same database (one after the other, or racing) hand out the same public key, and nothing is
   written to DATA_DIR for it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEEDS_PG, testDb, boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function publicKey(url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-vapid-'));
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dir, DATABASE_URL: url } });
  let log = '';
  child.stdout.on('data', d => log += d); child.stderr.on('data', d => log += d);
  try {
    const port = await boundPort(child, () => log);
    const { key } = await (await fetch(`http://127.0.0.1:${port}/api/push/public-key`)).json();
    return { key, files: fs.readdirSync(dir).sort() };
  } finally {
    child.kill('SIGKILL');
    await new Promise(r => child.on('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('two starts over one database serve the same VAPID public key, and keep none of it on disk', { skip: NEEDS_PG }, async t => {
  const db = await testDb();
  t.after(() => db.drop());
  const a = await publicKey(db.url);
  const b = await publicKey(db.url);
  assert.match(a.key, /^[A-Za-z0-9_-]{80,}$/);
  assert.equal(b.key, a.key);
  assert.deepEqual(a.files, ['secret'], 'DATA_DIR holds the session secret and nothing else');
});
