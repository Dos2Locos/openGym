/* B3 groups 5 and 6: every read of an athlete by a professional is authorized on that request,
   recorded in the same transaction, and shows a projection of the training, never the document.
   Real server.js in a child (test/pro-harness.mjs). */
import { pgTest as test, storedAudit, plantState, readStoredState } from './helpers.mjs';
import assert from 'node:assert/strict';
import { start, ADMIN, PRO, PRO2, ATH, ATH2, PLAIN, SECRET_WORKOUT } from './pro-harness.mjs';

const read = (h, uid, ath = ATH) => h.call('GET', `/api/pro/athletes/${ath}/training`, uid);
const log = h => h.pool.query('SELECT * FROM professional_access_log ORDER BY id').then(r => r.rows);
const denials = async h => (await storedAudit(h.dataDir)).filter(e => e.ev === 'pro.denied');

test('with a link and the scope, a professional reads the training — as a projection', async t => {
  const h = await start(t);
  await plantState(h.dataDir, ATH, {
    unit: 'kg', _rev: 3,
    bodyweight: [{ d: '2026-02-01', w: 71.5 }], measurements: [{ d: '2026-02-01', waist: 80 }],
    routines: [{ id: 'r1', name: 'Push', ex: [{ id: 'bench', sets: 3, reps: 5 }] }],
    workouts: [{ id: 'w1', d: '2026-03-01', note: SECRET_WORKOUT, bw: 71.5, entries: [{ id: 'bench', note: SECRET_WORKOUT, sets: [{ w: 60, r: 5, done: true }] }] }]
  });
  await h.link(PRO, ATH, ['training']);
  const r = await read(h, PRO);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.athlete, { id: ATH, name: 'Ana Athlete' });
  assert.equal(r.body.routines[0].name, 'Push');
  assert.deepEqual(r.body.workouts[0].entries[0].sets, [{ done: true, phase: 'work', w: 60, r: 5, sec: 0, min: 0, speed: 0 }]);
  for (const secret of [SECRET_WORKOUT, '71.5', 'waist', 'bodyweight', 'measurements']) assert.ok(!r.raw.includes(secret), secret);
  assert.equal((await read(h, PRO, ATH)).status, 200);
  assert.equal(h.stackFrames(), 0, h.log);
});

test('an athlete who never synced gives an empty reading, which is still an access', async t => {
  const h = await start(t);
  await h.link(PRO, ATH2, ['training']);
  const r = await read(h, PRO, ATH2);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.routines, r.body.workouts], [[], []]);
  assert.equal((await log(h)).length, 1);
});

test('no session, no mark, no link, a pending link and a missing scope are each refused — alike for an athlete who does not exist', async t => {
  const h = await start(t);
  await h.link(PRO, ATH);                           // pending
  await h.link(PRO2, ATH2, ['health']);             // active, but not training
  assert.equal((await read(h, null)).status, 401);
  const refusals = [];
  for (const [uid, ath] of [[PLAIN, ATH], [ATH, ATH2], [PRO, ATH], [PRO, 'nobody'], [PRO2, ATH2], [PRO2, ATH], [ADMIN, ATH]]) {
    const r = await read(h, uid, ath);
    refusals.push([uid + '→' + ath, r.status, r.raw]);
  }
  assert.ok(refusals.every(x => x[1] === 403 && x[2] === refusals[0][2]), JSON.stringify(refusals));
  assert.equal((await log(h)).length, 0, 'a refusal is not an access to data');
  const why = (await denials(h)).map(e => [e.uid, e.msg]);
  assert.deepEqual(why, [
    [PLAIN, 'not-professional'], [ATH, 'not-professional'], [PRO, 'no-link'], [PRO, 'no-link'],
    [PRO2, 'no-scope'], [PRO2, 'no-link'], [ADMIN, 'not-professional']
  ]);
});

test('an admin who is also a professional still needs a link to read anyone', async t => {
  const h = await start(t);
  await h.call('PUT', `/api/admin/users/${ADMIN}/professional`, ADMIN, { professional: true });
  assert.equal((await read(h, ADMIN)).status, 403);
  assert.equal((await h.call('GET', '/api/pro/athletes', ADMIN)).status, 200, 'the mark opens the portfolio, which is empty');
  assert.equal((await read(h, ADMIN, ADMIN)).status, 403, 'nor one\'s own data through this route');
  assert.equal((await denials(h)).at(-1).msg, 'no-link');
});

test('breaking the link, removing the scope or retiring the mark is felt on the very next request', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH, ['training', 'health']);
  assert.equal((await read(h, PRO)).status, 200);
  await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: ['health'] });
  assert.equal((await read(h, PRO)).status, 403);
  await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: ['training'] });
  assert.equal((await read(h, PRO)).status, 200, 'the athlete can give it back; nobody else can');
  await h.call('PUT', `/api/admin/users/${PRO}/professional`, ADMIN, { professional: false });
  assert.equal((await read(h, PRO)).status, 403, 'an old link does nothing without the mark');
  await h.call('PUT', `/api/admin/users/${PRO}/professional`, ADMIN, { professional: true });
  assert.equal((await read(h, PRO)).status, 200);
  await h.call('DELETE', `/api/me/pro/links/${l.id}`, ATH);
  assert.equal((await read(h, PRO)).status, 403);
  assert.equal((await denials(h)).map(e => e.msg).join(), 'no-scope,not-professional,no-link');
});

test('each reading leaves one entry: who, whom, scope, route, when, the names as they were — and no training', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  await read(h, PRO); await read(h, PRO);
  await h.call('GET', '/api/pro/athletes', PRO);          // the portfolio is not an access to data
  const rows = await log(h);
  assert.equal(rows.length, 2);
  const e = rows[0];
  assert.deepEqual([e.professional_id, e.athlete_id, e.professional_name, e.athlete_name, e.scope, e.route],
    [PRO, ATH, 'Paula Pro', 'Ana Athlete', 'training', 'GET /api/pro/athletes/{id}/training']);
  assert.ok(Math.abs(Date.now() - new Date(e.ts)) < 60000);
  assert.ok(!JSON.stringify(rows).includes(SECRET_WORKOUT));
});

test('if the entry cannot be written nothing is delivered', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  await h.pool.query(`CREATE FUNCTION refuse_log() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$`);
  await h.pool.query('CREATE TRIGGER refuse BEFORE INSERT ON professional_access_log FOR EACH ROW EXECUTE FUNCTION refuse_log()');
  const r = await read(h, PRO);
  assert.equal(r.status, 500);
  assert.ok(!r.raw.includes('Push') && !r.raw.includes('workouts') && !r.raw.includes(SECRET_WORKOUT));
  assert.equal((await log(h)).length, 0);
  await h.pool.query('DROP TRIGGER refuse ON professional_access_log');
  assert.equal((await read(h, PRO)).status, 200, 'and it works again once the table does');
});

test('emptying the activity log leaves the access record alone', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  await read(h, PRO);
  assert.equal((await h.call('POST', '/api/admin/audit/clear', ADMIN)).status, 200);
  assert.equal((await log(h)).length, 1);
});

test('a professional can only ever write their own state, and the athlete\'s stays as it was', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  const before = await readStoredState(h.url, ATH);
  const mine = { unit: 'kg', routines: [], workouts: [{ id: 'mine', d: '2026-04-01', entries: [] }] };
  assert.equal((await h.call('PUT', '/api/data', PRO, { state: mine })).status, 200);
  assert.deepEqual(await readStoredState(h.url, ATH), before, 'the athlete\'s document is untouched');
  assert.equal((await readStoredState(h.url, PRO)).workouts[0].id, 'mine');
  // There is no route through which the athlete's document can be addressed by anyone else.
  for (const [m, p] of [['PUT', `/api/pro/athletes/${ATH}/training`], ['POST', `/api/pro/athletes/${ATH}/training`], ['DELETE', `/api/pro/athletes/${ATH}/training`], ['PUT', `/api/data/${ATH}`]]) {
    assert.equal((await h.call(m, p, PRO, { state: mine })).status, 404, `${m} ${p}`);
  }
  assert.deepEqual(await readStoredState(h.url, ATH), before);
  // And the reading is not the owner's document: the owner's own sync is unchanged.
  const own = await h.call('GET', '/api/data', ATH);
  assert.equal(own.status, 200);
  assert.ok(own.raw.includes(SECRET_WORKOUT), 'the owner still gets everything, notes included');
});

test('sessions=N limits the reading, within bounds', async t => {
  const h = await start(t);
  await plantState(h.dataDir, ATH, { unit: 'kg', _rev: 1, workouts: Array.from({ length: 60 }, (_, i) => ({ id: 'w' + i, d: `2026-01-${String(i % 28 + 1).padStart(2, '0')}`, entries: [] })) });
  await h.link(PRO, ATH, ['training']);
  const n = async q => (await h.call('GET', `/api/pro/athletes/${ATH}/training${q}`, PRO)).body.workouts.length;
  assert.deepEqual([await n(''), await n('?sessions=3'), await n('?sessions=500'), await n('?sessions=junk')], [20, 3, 50, 20]);
});
