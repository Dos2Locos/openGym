/* X1 groups 2, 3 and 4b.1: the health notice and the athlete's consent log, the record of who read
   their data (see, download, retain, erase), and the declaration of age at sign-up. Real server.js
   in a child (test/pro-harness.mjs). */
import { pgTest as test, storedAudit } from './helpers.mjs';
import assert from 'node:assert/strict';
import { start, ADMIN, PRO, PRO2, ATH, ATH2, PLAIN } from './pro-harness.mjs';

const V = 1;
const consents = async h => (await h.pool.query('SELECT athlete_id, professional_id, action, notice_version FROM health_consents ORDER BY id')).rows;
const user = async (h, id) => (await h.pool.query('SELECT doc FROM users WHERE id = $1', [id])).rows[0]?.doc;
const patch = (h, link, uid, body) => h.call('PATCH', `/api/me/pro/links/${link.id}`, uid, body);

test('granting health needs the notice by version, and says so; nothing changes without it', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH);
  let r = await patch(h, l, ATH, { scopes: ['training', 'health'] });
  assert.deepEqual([r.status, r.body.code], [400, 'notice']);
  r = await patch(h, l, ATH, { scopes: ['health'], healthNotice: 0, adult: true });
  assert.deepEqual([r.status, r.body.code], [400, 'notice'], 'an old or invented version is not the notice');
  assert.equal((await h.links())[0].status, 'pending');
  assert.deepEqual(await consents(h), []);
  assert.equal((await user(h, ATH)).adult, undefined, 'a refused request records no declaration either');
});

test('the declaration of being of age is asked once, recorded with its date, and serves every link', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH);
  let r = await patch(h, l, ATH, { scopes: ['health'], healthNotice: V });
  assert.deepEqual([r.status, r.body.code], [400, 'adult']);
  assert.deepEqual(await consents(h), []);
  r = await patch(h, l, ATH, { scopes: ['training', 'health'], healthNotice: V, adult: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.link.scopes, ['training', 'health']);
  assert.match((await user(h, ATH)).adult, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(await consents(h), [{ athlete_id: ATH, professional_id: PRO, action: 'grant', notice_version: V }]);
  // Another professional, later: the notice again, the declaration not.
  const l2 = await h.link(PRO2, ATH);
  assert.equal((await patch(h, l2, ATH, { scopes: ['health'] })).body.code, 'notice');
  assert.equal((await patch(h, l2, ATH, { scopes: ['health'], healthNotice: V })).status, 200);
  assert.equal((await consents(h)).length, 2);
  const mine = (await h.call('GET', '/api/me/pro', ATH)).body;
  assert.deepEqual(mine.healthNotice, { version: V, adult: true });
  assert.deepEqual(mine.links.map(x => x.healthStanding), [true, true]);
  const ev = (await storedAudit(h.dataDir)).filter(e => e.ev === 'pro.health.grant');
  assert.equal(ev.length, 2);
});

test('training alone shows no notice, writes no consent and asks for no declaration', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH);
  assert.equal((await patch(h, l, ATH, { scopes: ['training'] })).status, 200);
  assert.deepEqual(await consents(h), []);
  assert.equal((await user(h, ATH)).adult, undefined);
});

test('granting and withdrawing leave two rows; keeping health asks nothing; breaking the link withdraws too', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH, ['training', 'health']);
  // Changing something else while health stays is not a new grant.
  assert.equal((await patch(h, l, ATH, { scopes: ['health'] })).status, 200);
  assert.equal((await consents(h)).length, 1);
  assert.equal((await patch(h, l, ATH, { scopes: ['training'] })).status, 200);
  assert.deepEqual((await consents(h)).map(c => c.action), ['grant', 'revoke']);
  // Granting it again is a new grant, and breaking the link withdraws it.
  assert.equal((await patch(h, l, ATH, { scopes: ['training', 'health'], healthNotice: V })).status, 200);
  assert.equal((await h.call('DELETE', `/api/me/pro/links/${l.id}`, ATH)).status, 200);
  assert.deepEqual((await consents(h)).map(c => c.action), ['grant', 'revoke', 'grant', 'revoke']);
  const ev = (await storedAudit(h.dataDir)).map(e => e.ev);
  assert.equal(ev.filter(e => e === 'pro.health.revoke').length, 2);
});

test('redeeming a code with health asks for the notice before the code is spent', async t => {
  const h = await start(t);
  const made = (await h.call('POST', '/api/pro/codes', PRO, {})).body.code;
  let r = await h.call('POST', '/api/me/pro/redeem', ATH, { code: made.code, scopes: ['health'] });
  assert.deepEqual([r.status, r.body.code], [400, 'notice']);
  r = await h.call('POST', '/api/me/pro/redeem', ATH, { code: made.code, scopes: ['health'], healthNotice: V });
  assert.deepEqual([r.status, r.body.code], [400, 'adult']);
  assert.equal((await h.call('GET', '/api/pro/codes', PRO)).body.codes[0].uses, 0, 'a refusal about the notice does not spend the code');
  r = await h.call('POST', '/api/me/pro/redeem', ATH, { code: made.code, scopes: ['health'], healthNotice: V, adult: true });
  assert.equal(r.status, 200);
  assert.deepEqual((await consents(h)).map(c => [c.athlete_id, c.professional_id, c.action]), [[ATH, PRO, 'grant']]);
});

test('the athlete sees their own accesses in pages and nobody else\'s', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  const other = await h.link(PRO2, ATH2, ['training']);
  assert.ok(other);
  assert.deepEqual((await h.call('GET', '/api/me/pro/access', ATH)).body, { entries: [], next: null }, 'nothing read yet');
  for (let i = 0; i < 3; i++) assert.equal((await h.call('GET', `/api/pro/athletes/${ATH}/training`, PRO)).status, 200);
  assert.equal((await h.call('GET', `/api/pro/athletes/${ATH2}/training`, PRO2)).status, 200);
  const p1 = (await h.call('GET', '/api/me/pro/access?limit=2', ATH)).body;
  assert.equal(p1.entries.length, 2);
  assert.ok(p1.next);
  assert.ok(p1.entries[0].id > p1.entries[1].id, 'newest first');
  assert.deepEqual(p1.entries.map(e => [e.professionalName, e.scope]), [['Paula Pro', 'training'], ['Paula Pro', 'training']]);
  const p2 = (await h.call('GET', `/api/me/pro/access?limit=2&before=${p1.next}`, ATH)).body;
  assert.deepEqual([p2.entries.length, p2.next], [1, null]);
  const theirs = (await h.call('GET', '/api/me/pro/access', ATH2)).body;
  assert.equal(theirs.entries.length, 1);
  assert.equal(theirs.entries[0].professionalName, 'Pablo Pro');
  // A parameter naming someone else is ignored, not obeyed.
  const sneaky = (await h.call('GET', `/api/me/pro/access?athlete=${ATH2}&athleteId=${ATH2}&uid=${ATH2}`, ATH)).body;
  assert.equal(sneaky.entries.length, 3);
  assert.equal((await h.call('GET', '/api/me/pro/access', null)).status, 401);
});

test('the download holds the athlete\'s accesses and consents and nothing of another account', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH, ['training', 'health']);
  await h.link(PRO2, ATH2, ['training', 'health']);
  await h.call('GET', `/api/pro/athletes/${ATH}/training`, PRO);
  await h.call('GET', `/api/pro/athletes/${ATH2}/training`, PRO2);
  await patch(h, l, ATH, { scopes: ['training'] });
  const r = await h.call('GET', '/api/me/pro/access/export', ATH);
  assert.equal(r.status, 200);
  assert.equal(r.body.athlete.id, ATH);
  assert.deepEqual(r.body.accesses.map(a => [a.professionalName, a.scope]), [['Paula Pro', 'training']]);
  assert.deepEqual(r.body.consents.map(c => [c.professionalName, c.action, c.noticeVersion]), [['Paula Pro', 'grant', V], ['Paula Pro', 'revoke', V]].map(([n, a, v]) => [n, a, v]));
  assert.ok(!r.raw.includes(ATH2) && !r.raw.includes('Pablo') && !r.raw.includes('Alex'), 'no trace of the other account');
  assert.equal((await h.call('GET', '/api/me/pro/access/export', null)).status, 401);
  assert.ok((await storedAudit(h.dataDir)).some(e => e.ev === 'pro.access.export' && e.uid === ATH));
});

test('deleting an athlete erases their record and consents with the account; deleting a professional keeps the entries', async t => {
  const h = await start(t);
  const a = await h.link(PRO, ATH, ['training', 'health']);
  const b = await h.link(PRO, ATH2, ['training']);
  assert.ok(a && b);
  await h.call('GET', `/api/pro/athletes/${ATH}/training`, PRO);
  await h.call('GET', `/api/pro/athletes/${ATH2}/training`, PRO);
  const count = async () => (await h.pool.query('SELECT athlete_id FROM professional_access_log ORDER BY id')).rows.map(r => r.athlete_id);
  assert.deepEqual(await count(), [ATH, ATH2]);
  assert.equal((await h.call('POST', '/api/admin/user/delete', ADMIN, { id: ATH })).status, 200);
  assert.deepEqual(await count(), [ATH2]);
  assert.deepEqual(await consents(h), []);
  assert.equal((await h.call('POST', '/api/admin/user/delete', ADMIN, { id: PRO })).status, 200);
  assert.deepEqual(await count(), [ATH2], 'Alex still sees what Paula read, under her name');
  const seen = (await h.call('GET', '/api/me/pro/access', ATH2)).body.entries;
  assert.deepEqual(seen.map(e => e.professionalName), ['Paula Pro']);
});

test('the operator\'s user card carries neither the record nor the consents of an athlete', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training', 'health']);
  await h.call('GET', `/api/pro/athletes/${ATH}/training`, PRO);
  const card = await h.call('GET', `/api/admin/user?id=${ATH}`, ADMIN);
  assert.equal(card.status, 200);
  assert.deepEqual(card.body.pro, { links: 1, codes: 0 }, 'only counts');
  assert.doesNotMatch(card.raw, /access|consent|health|Paula|route|notice/i);
  assert.doesNotMatch((await h.call('GET', '/api/admin/users', ADMIN)).raw, /consent|notice|"route"/i);
  assert.equal((await h.call('GET', `/api/admin/pro/links`, ADMIN)).status, 200);
  for (const route of ['/api/admin/pro/access', `/api/admin/pro/access?athlete=${ATH}`, `/api/admin/user/access?id=${ATH}`]) {
    assert.equal((await h.call('GET', route, ADMIN)).status, 404, route);
  }
});

test('sign-up without the declaration of being 14 is refused and creates nothing; with it, only that is kept', async t => {
  const h = await start(t, { env: { PASSWORD_LOGIN: '1' } });
  const before = (await h.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  for (const route of ['/api/register/password', '/api/register/options']) {
    for (const body of [{ name: 'Nina', password: 'correct horse battery staple' }, { name: 'Nina', password: 'correct horse battery staple', age14: false }, { name: 'Nina', password: 'correct horse battery staple', age14: 'true' }]) {
      const r = await h.call('POST', route, null, body);
      assert.deepEqual([r.status, r.body.code], [400, 'age14'], route + JSON.stringify(body));
    }
  }
  assert.equal((await h.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n, before);
  assert.ok((await storedAudit(h.dataDir)).some(e => e.ev === 'auth.register.denied' && e.msg === 'age-declaration-missing'));
  const ok = await h.call('POST', '/api/register/password', null, { name: 'Nina', password: 'correct horse battery staple', age14: true });
  assert.equal(ok.status, 200);
  const doc = (await h.pool.query("SELECT doc FROM users WHERE doc->>'name' = 'Nina'")).rows[0].doc;
  assert.match(doc.age14, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(doc).filter(k => /birth|dob|born|age$/i.test(k)), [], 'no date of birth');
  assert.equal(doc.adult, undefined, 'being of age is asked later, for health');
  assert.equal((await h.call('POST', '/api/register/options', null, { name: 'Nora', age14: true })).status, 200);
  const u = await user(h, PLAIN);
  assert.equal(u.age14, undefined, 'accounts from before the rule are untouched');
});

test('the declaration of being of age has its own route: idempotent, true only, and the Coach disclosure tells', async t => {
  const h = await start(t);
  assert.equal((await h.call('POST', '/api/me/adult', ATH, { adult: false })).status, 400);
  assert.equal((await h.call('POST', '/api/me/adult', null, { adult: true })).status, 401);
  assert.equal((await user(h, ATH)).adult, undefined);
  assert.equal((await h.call('POST', '/api/me/adult', ATH, { adult: true })).status, 200);
  const first = (await user(h, ATH)).adult;
  assert.match(first, /^\d{4}-/);
  assert.equal((await h.call('POST', '/api/me/adult', ATH, { adult: true })).status, 200);
  assert.equal((await user(h, ATH)).adult, first, 'the date of the first declaration is kept');
  assert.equal((await storedAudit(h.dataDir)).filter(e => e.ev === 'auth.adult.declare').length, 1);
  assert.equal((await h.call('GET', '/api/me/pro', ATH)).body.healthNotice.adult, true);
  assert.equal((await h.call('GET', '/api/me/pro', ATH2)).body.healthNotice.adult, false);
});
