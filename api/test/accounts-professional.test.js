/* The professional mark (B3 1.3): independent of admin, kept in the account record, shown to the client. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { migrate } from '../db/migrate.js';
import { createAccountStore } from '../db/accounts.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// accounts.js reaches storage.js, which makes DATA_DIR when it loads.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-acct-'));
const { isAdmin, isProfessional, publicUser } = await import('../accounts.js');

const quiet = { log() {}, error() {} };

test('isProfessional is its own mark and leaves isAdmin alone', () => {
  assert.equal(isProfessional(null), false);
  assert.equal(isProfessional({ id: 'a' }), false);
  assert.equal(isProfessional({ id: 'a', professional: 'yes' }), false, 'only true counts');
  assert.equal(isProfessional({ id: 'a', professional: true }), true);
  assert.equal(isAdmin({ id: 'a', professional: true }), false);
  assert.equal(isProfessional({ id: 'a', admin: true }), false);
  assert.deepEqual(publicUser({ id: 'a', name: 'A', professional: true }), { id: 'a', name: 'A', admin: false, professional: true });
  assert.deepEqual(publicUser({ id: 'b', name: 'B', admin: true }), { id: 'b', name: 'B', admin: true, professional: false });
});

test('the mark is saved and read back with the account', { skip: NEEDS_PG }, async t => {
  const d = await testDb();
  const pool = new pg.Pool({ connectionString: d.url, max: 2 });
  t.after(async () => { await pool.end(); await d.drop(); });
  await migrate(pool, { log: quiet });
  const a = createAccountStore(pool);
  await a.load();
  a.db.users.push({ id: 'u1', name: 'Ana', professional: true }, { id: 'u2', name: 'Bea' });
  await a.save();
  const b = createAccountStore(pool);
  await b.load();
  assert.equal(isProfessional(b.db.users[0]), true);
  assert.equal(isProfessional(b.db.users[1]), false);
  assert.equal('professional' in b.db.users[1], false);
});
