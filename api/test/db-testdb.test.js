// The scaffolding every database test stands on: a database of its own, reachable, and gone
// afterwards. Skipped (with the warning helpers.mjs prints) when TEST_DATABASE_URL is not set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';

test('testDb makes a database of its own and drops it', { skip: NEEDS_PG }, async () => {
  const db = await testDb();
  const c = new pg.Client({ connectionString: db.url });
  await c.connect();
  const { rows } = await c.query('SELECT 1 AS one, current_database() AS name');
  await c.end();
  assert.equal(rows[0].one, 1);
  assert.equal(rows[0].name, db.name);
  await db.drop();
  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  const left = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [db.name]);
  await admin.end();
  assert.equal(left.rowCount, 0);
});
