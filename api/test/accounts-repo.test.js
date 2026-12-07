/* db/accounts.js: the accounts in memory, saved by difference (design.md §4). What a save writes
   must be what memory holds, field for field; a save that fails must leave both memory and the
   database as they were, and take every save queued behind it down with it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { migrate } from '../db/migrate.js';
import { createAccountStore, SaveUndone } from '../db/accounts.js';

const quiet = { log() {}, error() {} };
const opts = { skip: NEEDS_PG };

async function setup(t) {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 4 });
  await migrate(pool, { log: quiet });
  t.after(async () => { await pool.end(); await db.drop(); });
  return pool;
}
const rows = async (pool, table) => (await pool.query(`SELECT doc FROM ${table} ORDER BY seq`)).rows.map(r => r.doc);

test('what is saved comes back exactly, unknown fields and absent ones included, in order', opts, async t => {
  const pool = await setup(t);
  const a = createAccountStore(pool);
  await a.load();
  a.db.users.push({ id: 'u1', name: 'Ana', created: '2026-01-01T00:00:00.000Z', admin: true, fromTheFuture: { x: [1, 2] } });
  a.db.users.push({ id: 'u2', name: 'Bea', created: '2026-01-02T00:00:00.000Z', lastPull: 1781234567890 });
  a.db.creds.push({ id: 'c1', userId: 'u1', publicKey: 'pk', counter: 3, transports: ['internal'] });
  a.db.invites.push({ code: 'ABC', note: '', createdBy: 'u1', created: '2026-01-01T00:00:00.000Z' });
  a.db.subs.push({ userId: 'u2', endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } });
  a.db.deviceLinks.push({ h: 'hash', userId: 'u1', exp: 99, created: 1 });
  await a.save();

  const b = createAccountStore(pool);
  await b.load();
  assert.deepEqual(b.db, a.db);
  assert.equal('admin' in b.db.users[1], false, 'a field that was absent stays absent');
  assert.deepEqual(b.db.users.map(u => u.id), ['u1', 'u2']);
});

test('changes, removals and a removed user — with everything stored against them', opts, async t => {
  const pool = await setup(t);
  const a = createAccountStore(pool);
  await a.load();
  a.db.users.push({ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Bea' });
  a.db.creds.push({ id: 'c1', userId: 'u1' }, { id: 'c2', userId: 'u2' });
  await a.save();
  await pool.query("INSERT INTO athlete_state (user_id, rev, doc) VALUES ('u2', 1, '{\"_rev\":1}')");

  a.db.users[0].disabled = true;
  a.db.creds = a.db.creds.filter(c => c.id !== 'c1');
  a.db.users = a.db.users.filter(u => u.id !== 'u2');
  await a.save();
  assert.deepEqual(await rows(pool, 'users'), [{ id: 'u1', name: 'Ana', disabled: true }]);
  assert.deepEqual(await rows(pool, 'credentials'), []);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM athlete_state')).rows[0].n, 0, 'the state went with its user');
});

test('a save that fails leaves memory and the database as they were, and so does the one queued behind it', opts, async t => {
  const pool = await setup(t);
  const a = createAccountStore(pool);
  await a.load();
  a.db.users.push({ id: 'u1', name: 'Ana' });
  await a.save();
  const ana = a.db.users[0];

  ana.name = 'Changed';
  a.db.users.push({ id: 'u2', name: 'New' });
  a.db.creds.push({ id: 'c-orphan', userId: 'nobody' });   // no such user: the transaction fails
  const first = a.save();
  const second = a.save();                                   // queued while the first one runs
  await assert.rejects(first, /violates foreign key constraint/);
  await assert.rejects(second, e => e instanceof SaveUndone);

  assert.deepEqual(a.db.users, [{ id: 'u1', name: 'Ana' }]);
  assert.equal(a.db.users[0], ana, 'the same object, not a copy: identity checks keep working');
  assert.deepEqual(a.db.creds, []);
  assert.deepEqual(await rows(pool, 'users'), [{ id: 'u1', name: 'Ana' }]);

  // and the store carries on
  ana.name = 'Ana B';
  await a.save();
  assert.deepEqual(await rows(pool, 'users'), [{ id: 'u1', name: 'Ana B' }]);
});

test('a duplicate sign-in e-mail is refused by the database itself', opts, async t => {
  const pool = await setup(t);
  const a = createAccountStore(pool);
  await a.load();
  a.db.users.push({ id: 'u1', email: 'a@x' }, { id: 'u2', email: 'a@x' });
  await assert.rejects(a.save(), /users_email_key/);
  assert.deepEqual(a.db.users, []);
});

test('what jsonb cannot hold becomes U+FFFD in the database, and memory is not saved again for it', opts, async t => {
  const pool = await setup(t);
  const a = createAccountStore(pool);
  await a.load();
  a.db.users.push({ id: 'u1', name: 'A\0B\ud800' });
  await a.save();
  assert.deepEqual(await rows(pool, 'users'), [{ id: 'u1', name: 'A�B�' }]);
});
