/* db/pool.js: the server's connection to PostgreSQL. It must refuse a version it does not run on,
   wait a bounded time for a database that is still starting, and say what went wrong without the
   password ever reaching the console. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { connect, describeTarget, versionProblem, healthCheck, StartupError, withTx } from '../db/pool.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const quiet = { log() {}, error() {} };

test('PostgreSQL 17 and later run, anything older is refused by name', () => {
  assert.equal(versionProblem('170002'), null);
  assert.equal(versionProblem(180000), null);
  assert.match(versionProblem('150004'), /PostgreSQL 15 found, openGym needs PostgreSQL 17/);
  assert.match(versionProblem('garbage'), /could not read the PostgreSQL version/);
});

test('a connection string is described without its user or password', () => {
  assert.equal(describeTarget('postgres://opengym:s3cret@db:5432/opengym'), 'db:5432/opengym');
  assert.equal(describeTarget('postgresql:///opengym?host=/run/postgresql'), '/run/postgresql:5432/opengym');
  assert.doesNotMatch(describeTarget('postgres://u:hunter2@x/y'), /hunter2/);
});

test('no DATABASE_URL is refused with the variable named', async () => {
  await assert.rejects(connect({ url: '', log: quiet }), e => e instanceof StartupError && /DATABASE_URL is not set/.test(e.message));
});

test('a database that never answers is given up on, naming host and port, never the password', async () => {
  const t0 = Date.now();
  await assert.rejects(
    connect({ url: 'postgres://u:hunter2@127.0.0.1:1/x', timeoutMs: 700, log: quiet }),
    e => e instanceof StartupError && /127\.0\.0\.1:1/.test(e.message) && !/hunter2/.test(e.message)
  );
  assert.ok(Date.now() - t0 >= 600, 'it retried for the whole wait');
});

test('the server itself exits with that message when the database cannot be reached', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-pool-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dir, DATABASE_URL: 'postgres://u:hunter2@127.0.0.1:1/x', DATABASE_CONNECT_TIMEOUT_MS: '300' }
  });
  let out = '';
  child.stdout.on('data', d => out += d);
  child.stderr.on('data', d => out += d);
  const code = await new Promise(r => child.on('exit', r));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.notEqual(code, 0);
  assert.match(out, /cannot start: cannot reach PostgreSQL at 127\.0\.0\.1:1/);
  assert.doesNotMatch(out, /hunter2/);
  assert.doesNotMatch(out, /gym-api on :/);
});

test('the server will not start without DATABASE_URL, and says which variable is missing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-pool-'));
  const env = { ...process.env, PORT: '0', DATA_DIR: dir };
  delete env.DATABASE_URL;
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env });
  let out = '';
  child.stdout.on('data', d => out += d);
  child.stderr.on('data', d => out += d);
  const code = await new Promise(r => child.on('exit', r));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.notEqual(code, 0);
  assert.match(out, /cannot start: DATABASE_URL is not set/);
  assert.match(out, /docs\/SELF_HOSTING\.md/);
});

test('connected: the connection settings leave the environment, and transactions commit or roll back', { skip: NEEDS_PG }, async () => {
  const db = await testDb();
  process.env.DATABASE_URL = db.url;
  process.env.PGPASSWORD = 'x';
  process.env.POSTGRES_PASSWORD = 'x';
  const pool = await connect({ log: quiet });
  try {
    assert.equal(process.env.DATABASE_URL, undefined);
    assert.equal(process.env.PGPASSWORD, undefined);
    assert.equal(process.env.POSTGRES_PASSWORD, undefined);
    await pool.query('CREATE TABLE t (n int)');
    await withTx(pool, c => c.query('INSERT INTO t VALUES (1)'));
    await assert.rejects(withTx(pool, async c => { await c.query('INSERT INTO t VALUES (2)'); throw new Error('no'); }), /no/);
    const { rows } = await pool.query('SELECT n FROM t');
    assert.deepEqual(rows, [{ n: 1 }]);
    // bigint comes back as a number, not a string
    assert.equal((await pool.query('SELECT 1781234567890::bigint AS v')).rows[0].v, 1781234567890);
    const healthy = healthCheck(pool, { windowMs: 50 });
    assert.equal(await healthy(), true);
  } finally {
    await pool.end();
    await db.drop();
  }
});
