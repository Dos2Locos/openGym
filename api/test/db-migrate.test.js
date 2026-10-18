/* db/migrate.js: migrations applied in order, once, each whole or not at all; a database the code
   does not recognise (newer, or migrated from a file that has since changed) is refused untouched. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { migrate, readMigrations } from '../db/migrate.js';
import { StartupError } from '../db/pool.js';

const quiet = { log() {}, error() {} };
const opts = { skip: NEEDS_PG };

async function fresh(t) {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 4 });
  t.after(async () => { await pool.end(); await db.drop(); });
  return pool;
}
function dirWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mig-'));
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql);
  return dir;
}
const tables = async pool => (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows.map(r => r.tablename);

test('the shipped migrations are numbered in sequence', () => {
  const list = readMigrations();
  assert.ok(list.length >= 1);
  assert.equal(list[0].file, '001-initial.sql');
});

test('an empty database gets every migration, in order, recorded with its checksum', opts, async t => {
  const pool = await fresh(t);
  assert.deepEqual(await migrate(pool, { log: quiet }), readMigrations().map(m => m.version));
  const rows = (await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version')).rows;
  assert.deepEqual(rows, readMigrations().map(m => ({ version: m.version, checksum: m.checksum })));
  for (const t of ['users', 'credentials', 'athlete_state', 'audit_events', 'legacy_imports']) assert.ok((await tables(pool)).includes(t), t);
  assert.deepEqual(await migrate(pool, { log: quiet }), [], 'a second start applies nothing');
});

test('a migration that fails leaves the ones before it applied and nothing of itself', opts, async t => {
  const pool = await fresh(t);
  const dir = dirWith({ '001-a.sql': 'CREATE TABLE a (n int);', '002-b.sql': 'CREATE TABLE b (n int); SELECT no_such_function();' });
  await assert.rejects(migrate(pool, { dir, log: quiet }), e => e instanceof StartupError && /002-b\.sql failed/.test(e.message));
  assert.deepEqual(await tables(pool), ['a', 'schema_migrations']);
  assert.deepEqual((await pool.query('SELECT version FROM schema_migrations')).rows, [{ version: 1 }]);
});

test('two servers starting at once apply each migration once', opts, async t => {
  const pool = await fresh(t);
  const dir = dirWith({ '001-a.sql': 'CREATE TABLE a (n int); SELECT pg_sleep(0.3);', '002-b.sql': 'CREATE TABLE b (n int);' });
  const [x, y] = await Promise.all([migrate(pool, { dir, log: quiet }), migrate(pool, { dir, log: quiet })]);
  assert.deepEqual([...x, ...y].sort(), [1, 2]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n, 2);
});

test('a database migrated by a newer server is refused without being touched', opts, async t => {
  const pool = await fresh(t);
  const dir = dirWith({ '001-a.sql': 'CREATE TABLE a (n int);' });
  await migrate(pool, { dir, log: quiet });
  await pool.query("INSERT INTO schema_migrations (version, name, checksum) VALUES (2, 'from-the-future', 'x')");
  const dir2 = dirWith({ '001-a.sql': 'CREATE TABLE a (n int);' });
  await assert.rejects(migrate(pool, { dir: dir2, log: quiet }), e => e instanceof StartupError && /schema is at version 2, newer than this server, which knows up to 1/.test(e.message));
});

test('a migration edited after it was applied is refused by name', opts, async t => {
  const pool = await fresh(t);
  await migrate(pool, { dir: dirWith({ '001-a.sql': 'CREATE TABLE a (n int);' }), log: quiet });
  const edited = dirWith({ '001-a.sql': 'CREATE TABLE a (n bigint);', '002-b.sql': 'CREATE TABLE b (n int);' });
  await assert.rejects(migrate(pool, { dir: edited, log: quiet }), e => e instanceof StartupError && /001-a\.sql was changed after it was applied/.test(e.message));
  assert.ok(!(await tables(pool)).includes('b'), 'nothing after the refusal ran');
});
