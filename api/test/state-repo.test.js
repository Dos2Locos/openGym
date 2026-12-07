/* db/state.js: a profile's document stored whole and given back value for value, the revision
   readable without the document, and writes to one profile put one after the other. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { migrate } from '../db/migrate.js';
import { createStateStore } from '../db/state.js';

const quiet = { log() {}, error() {} };
const opts = { skip: NEEDS_PG };

async function setup(t) {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 6 });
  await migrate(pool, { log: quiet });
  await pool.query(`INSERT INTO users (doc) VALUES ('{"id":"u1"}'), ('{"id":"u2"}')`);
  t.after(async () => { await pool.end(); await db.drop(); });
  return { pool, st: createStateStore(pool) };
}

test('a document comes back value for value', opts, async t => {
  const { st } = await setup(t);
  const S = {
    _rev: 3, _wid: 'abcd', unit: 'kg', note: 'Sentadilla 💪 ñ', w: 82.5, tiny: 0.1 + 0.2, at: 1781234567890,
    nested: { deep: [[1, { x: null }], []] }, techniques: [{ id: 'ds', drops: [{ w: 40, r: 8 }] }], empty: {}
  };
  await st.tx('u1', tx => tx.write(S));
  assert.deepEqual(await st.get('u1'), S);
  assert.deepEqual(await st.rev('u1'), { rev: 3, wid: 'abcd' });
  assert.equal(await st.get('u2'), null);
  assert.deepEqual(await st.rev('u2'), { rev: 0, wid: null });
});

test('U+0000 and a lone surrogate are the only things changed, into U+FFFD', opts, async t => {
  const { st } = await setup(t);
  const S = { _rev: 1, notes: 'a\0b', bad: '\udc00', ['k\0']: 1 };
  await st.tx('u1', tx => tx.write(S, JSON.stringify(S)));
  assert.deepEqual(await st.get('u1'), { _rev: 1, notes: 'a�b', bad: '�', 'k�': 1 });
});

test('two writes to one profile run one after the other; another profile is not held up', opts, async t => {
  const { st } = await setup(t);
  const order = [];
  const slow = st.tx('u1', async tx => { order.push('a:read'); await new Promise(r => setTimeout(r, 300)); await tx.write({ _rev: 1 }); order.push('a:wrote'); });
  await new Promise(r => setTimeout(r, 50));
  const t0 = Date.now();
  const other = st.tx('u2', async tx => { await tx.write({ _rev: 1 }); order.push('other'); });
  const second = st.tx('u1', async tx => { const cur = await tx.read(); order.push('b:read ' + cur._rev); await tx.write({ _rev: cur._rev + 1 }); });
  await other;
  assert.ok(Date.now() - t0 < 250, 'the other profile wrote without waiting');
  await Promise.all([slow, second]);
  assert.deepEqual(order.filter(x => x !== 'other'), ['a:read', 'a:wrote', 'b:read 1']);
  assert.equal((await st.rev('u1')).rev, 2);
});

test('a write that throws keeps nothing', opts, async t => {
  const { st } = await setup(t);
  await st.tx('u1', tx => tx.write({ _rev: 1 }));
  await assert.rejects(st.tx('u1', async tx => { await tx.write({ _rev: 2 }); throw new Error('no'); }), /no/);
  assert.equal((await st.rev('u1')).rev, 1);
});

test('the cache serves the same document until the revision moves', opts, async t => {
  const { st } = await setup(t);
  await st.tx('u1', tx => tx.write({ _rev: 1, _wid: 'a' }));
  const one = await st.getCached('u1');
  assert.equal(await st.getCached('u1'), one, 'unchanged revision: the parsed copy');
  await st.tx('u1', tx => tx.write({ _rev: 2, _wid: 'b' }));
  assert.equal((await st.getCached('u1'))._rev, 2);
});

test('the cache holds at most `max` profiles, and the least recently read is the one dropped', opts, async t => {
  const { pool } = await setup(t);
  await pool.query(`INSERT INTO users (doc) SELECT jsonb_build_object('id', 'f' || n) FROM generate_series(1, 3) n`);
  const st = createStateStore(pool, { max: 3 });
  for (const uid of ['u1', 'f1', 'f2', 'f3']) await st.tx(uid, tx => tx.write({ _rev: 1, _wid: uid }));
  await st.getCached('u1');
  for (const uid of ['f1', 'f2']) await st.getCached(uid);
  assert.ok(st.cache.has('u1'), 'three profiles fit');
  await st.getCached('u1');               // read again: now the most recent
  await st.getCached('f3');               // a fourth pushes the least recent (f1) out
  assert.deepEqual([...st.cache.keys()].sort(), ['f2', 'f3', 'u1']);
});

test('an entry nobody has read for longer than the TTL is dropped', opts, async t => {
  const { pool } = await setup(t);
  const st = createStateStore(pool, { ttlMs: 100 });
  await st.tx('u1', tx => tx.write({ _rev: 1 }));
  await st.tx('u2', tx => tx.write({ _rev: 1 }));
  await st.getCached('u1');
  await new Promise(r => setTimeout(r, 150));
  await st.getCached('u2');
  assert.deepEqual([...st.cache.keys()], ['u2'], 'u1 aged out on the next read of anything');
});
