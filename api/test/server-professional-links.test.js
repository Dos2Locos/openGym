/* B3 group 3: the athlete's side (accept, change scopes, decline, break) and the professional's
   own portfolio. Only the athlete grants a scope; nobody sees another professional's athletes.
   Real server.js in a child (test/pro-harness.mjs). */
import { pgTest as test, storedAudit } from './helpers.mjs';
import assert from 'node:assert/strict';
import { start, ADMIN, PRO, PRO2, ATH, ATH2, PLAIN, SECRET_WORKOUT } from './pro-harness.mjs';

test('an athlete sees the request, accepts it with the scopes they pick, and none is ticked for them', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH);
  const mine = (await h.call('GET', '/api/me/pro', ATH)).body;
  assert.deepEqual(mine.links.map(x => [x.id, x.status, x.scopes, x.requestedBy, x.professional.name]), [[l.id, 'pending', [], 'admin', 'Paula Pro']]);
  const r = await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: ['training'] });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.link.status, r.body.link.scopes], ['active', ['training']]);
  assert.ok(r.body.link.consentedAt);
  const ev = (await storedAudit(h.dataDir)).find(e => e.ev === 'pro.link.accept');
  assert.deepEqual([ev.uid, ev.tgt, ev.msg], [ATH, PRO, 'training']);
});

test('accepting with an empty list shares nothing; an unknown scope is refused and changes nothing', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH);
  assert.equal((await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: ['training', 'everything'] })).status, 400);
  assert.equal((await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: 'training' })).status, 400);
  assert.equal((await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, {})).status, 400);
  assert.equal((await h.links())[0].status, 'pending');
  const r = await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: [] });
  assert.deepEqual([r.body.link.status, r.body.link.scopes], ['active', []]);
});

test('removing a scope keeps the link; adding it back is the athlete\'s alone', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH, ['training', 'health']);
  let r = await h.call('PATCH', `/api/me/pro/links/${l.id}`, ATH, { scopes: ['health'] });
  assert.deepEqual([r.status, r.body.link.status, r.body.link.scopes], [200, 'active', ['health']]);
  // Neither the professional nor an admin can widen it: 403, and the scopes stay as they were.
  for (const uid of [PRO, ADMIN, ATH2, PLAIN]) {
    r = await h.call('PATCH', `/api/me/pro/links/${l.id}`, uid, { scopes: ['training', 'health'] });
    assert.equal(r.status, 403, uid);
  }
  assert.deepEqual((await h.links())[0].scopes, ['health']);
  assert.equal((await h.call('PATCH', `/api/me/pro/links/${l.id}`, null, { scopes: [] })).status, 401);
  assert.ok((await storedAudit(h.dataDir)).some(e => e.ev === 'pro.link.scopes' && e.uid === ATH));
});

test('a link of someone else and a link that does not exist get the same answer from the athlete routes', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH, ['training']);
  for (const [m, body] of [['PATCH', { scopes: [] }], ['DELETE', undefined]]) {
    const foreign = await h.call(m, `/api/me/pro/links/${l.id}`, ATH2, body);
    const missing = await h.call(m, '/api/me/pro/links/does-not-exist', ATH2, body);
    assert.deepEqual([foreign.status, foreign.raw], [missing.status, missing.raw], m);
    assert.equal(foreign.status, 403);
  }
  assert.equal((await h.links())[0].status, 'active');
});

test('declining a request and breaking a link both end it for good, and the next one starts from nothing', async t => {
  const h = await start(t);
  const a = await h.link(PRO, ATH);
  assert.equal((await h.call('DELETE', `/api/me/pro/links/${a.id}`, ATH)).status, 200);
  assert.equal((await h.links())[0].status, 'revoked');
  assert.equal((await h.call('DELETE', `/api/me/pro/links/${a.id}`, ATH)).status, 404, 'already ended');
  assert.equal((await h.call('PATCH', `/api/me/pro/links/${a.id}`, ATH, { scopes: ['training'] })).status, 404, 'a revoked link is never reopened');
  const b = await h.link(PRO, ATH, ['training']);
  assert.notEqual(b.id, a.id);
  assert.equal((await h.call('DELETE', `/api/me/pro/links/${b.id}`, ATH)).status, 200);
  const mineNow = (await h.call('GET', '/api/me/pro', ATH)).body;
  assert.deepEqual([mineNow.links, mineNow.ended], [[], []], 'what the athlete ended is not repeated back');
  const c = await h.link(PRO, ATH);
  assert.deepEqual((await h.call('GET', '/api/me/pro', ATH)).body.links.map(x => [x.id, x.scopes]), [[c.id, []]]);
  const ev = (await storedAudit(h.dataDir)).map(e => e.ev).filter(e => e.startsWith('pro.link'));
  assert.deepEqual(ev, ['pro.link.decline', 'pro.link.accept', 'pro.link.revoke']);
});

test('the athlete is told when the professional ends a link', async t => {
  const h = await start(t);
  const l = await h.link(PRO, ATH, ['training']);
  assert.equal((await h.call('DELETE', `/api/pro/links/${l.id}`, PRO)).status, 200);
  const mine = (await h.call('GET', '/api/me/pro', ATH)).body;
  assert.deepEqual(mine.links, []);
  assert.deepEqual(mine.ended.map(x => [x.id, x.status, x.professional.name]), [[l.id, 'revoked', 'Paula Pro']]);
});

test('a professional\'s portfolio holds their own active athletes, with names and scopes and nothing else', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  await h.link(PRO, ATH2);                       // pending: not in the portfolio yet
  await h.link(PRO2, ATH2, ['training', 'health']);
  const mine = await h.call('GET', '/api/pro/athletes', PRO);
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.athletes.map(a => [a.athlete.name, a.scopes]), [['Ana Athlete', ['training']]]);
  assert.ok(mine.body.athletes[0].since);
  assert.ok(!mine.raw.includes(SECRET_WORKOUT) && !/workouts|exercises/.test(mine.raw));
  const theirs = await h.call('GET', '/api/pro/athletes', PRO2);
  assert.deepEqual(theirs.body.athletes.map(a => a.athlete.name), ['Alex Athlete']);
  assert.ok(!theirs.raw.includes('Ana Athlete'), 'no trace of the other portfolio, nor of a pending request of someone else\'s');
  assert.ok(!mine.raw.includes('Alex Athlete'));
});

test('a professional with no athletes gets an empty list; anyone else is refused and it is logged', async t => {
  const h = await start(t);
  assert.deepEqual((await h.call('GET', '/api/pro/athletes', PRO)).body, { athletes: [] });
  assert.equal((await h.call('GET', '/api/pro/athletes', null)).status, 401);
  for (const uid of [PLAIN, ATH, ADMIN]) assert.equal((await h.call('GET', '/api/pro/athletes', uid)).status, 403, uid);
  const denied = (await storedAudit(h.dataDir)).filter(e => e.ev === 'pro.denied');
  assert.equal(denied.length, 3);
  assert.ok(denied.every(e => e.ok === false && e.msg === 'not-professional'));
});

test('retiring the mark ends the professional\'s access on the very next request', async t => {
  const h = await start(t);
  await h.link(PRO, ATH, ['training']);
  assert.equal((await h.call('GET', '/api/pro/athletes', PRO)).status, 200);
  await h.call('PUT', `/api/admin/users/${PRO}/professional`, ADMIN, { professional: false });
  assert.equal((await h.call('GET', '/api/pro/athletes', PRO)).status, 403);
  await h.call('PUT', `/api/admin/users/${PRO}/professional`, ADMIN, { professional: true });
  assert.equal((await h.call('GET', '/api/pro/athletes', PRO)).body.athletes.length, 1, 'the link was only dormant');
});

test('a professional breaks their own link, or takes back a pending one; a foreign or missing id gets one answer', async t => {
  const h = await start(t);
  const live = await h.link(PRO, ATH, ['training']);
  const pending = await h.link(PRO, ATH2);
  const other = await h.link(PRO2, ATH2, ['training']);
  const foreign = await h.call('DELETE', `/api/pro/links/${other.id}`, PRO);
  const missing = await h.call('DELETE', '/api/pro/links/does-not-exist', PRO);
  assert.deepEqual([foreign.status, foreign.raw], [missing.status, missing.raw]);
  assert.equal(foreign.status, 403);
  assert.equal((await h.links()).find(l => l.id === other.id).status, 'active', 'the other portfolio is untouched');
  assert.equal((await h.call('DELETE', `/api/pro/links/${live.id}`, PRO)).status, 200);
  const row = (await h.links()).find(l => l.id === live.id);
  assert.deepEqual([row.status, row.revoked_by], ['revoked', PRO]);
  assert.equal((await h.call('DELETE', `/api/pro/links/${live.id}`, PRO)).status, 404);
  assert.equal((await h.call('DELETE', `/api/pro/links/${pending.id}`, PRO)).status, 200);
  assert.equal((await h.links()).some(l => l.id === pending.id), false, 'a pending request taken back is gone');
  assert.equal((await h.call('DELETE', `/api/pro/links/${live.id}`, ADMIN)).status, 403, 'an admin who is not a professional has no say');
  assert.equal((await h.call('DELETE', `/api/pro/links/${live.id}`, null)).status, 401);
  const denied = (await storedAudit(h.dataDir)).filter(e => e.ev === 'pro.denied' && e.uid === PRO);
  assert.equal(denied.length, 2);
  assert.ok(denied.every(e => e.msg === 'no-link'));
  assert.equal(h.stackFrames(), 0, h.log);
});

test('CORS lets the paired app use PATCH', async t => {
  const h = await start(t);
  const r = await fetch(h.api + '/api/me/pro/links/x', { method: 'OPTIONS', headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'PATCH' } });
  assert.equal(r.status, 204);
  assert.match(r.headers.get('access-control-allow-methods'), /PATCH/);
});
