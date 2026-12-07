/* B3 group 4: a professional's codes and an athlete redeeming one. The value is shown once, an
   unusable code always gets the same answer, guessing is throttled, and a redemption is the
   athlete's consent. Real server.js in a child (test/pro-harness.mjs). */
import { pgTest as test, storedAudit } from './helpers.mjs';
import assert from 'node:assert/strict';
import { start, ADMIN, PRO, PRO2, ATH, ATH2, PLAIN, SECRET_WORKOUT } from './pro-harness.mjs';

const make = (h, uid = PRO, body = {}) => h.call('POST', '/api/pro/codes', uid, body);
const redeem = (h, uid, code, scopes = ['training']) => h.call('POST', '/api/me/pro/redeem', uid, { code, scopes });

test('a code is shown once, then only its last four characters', async t => {
  const h = await start(t);
  const r = await make(h);
  assert.equal(r.status, 200);
  const { code } = r.body.code;
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{12}$/);
  assert.equal(r.body.code.last4, code.slice(-4));
  assert.equal(r.body.code.active, true);
  assert.ok(Math.abs(new Date(r.body.code.expiresAt) - Date.now() - 14 * 86400000) < 10000, '14 days by default');
  const list = await h.call('GET', '/api/pro/codes', PRO);
  assert.equal(list.body.codes.length, 1);
  assert.ok(!list.raw.includes(code), 'the list never carries the value');
  const stored = JSON.stringify((await h.pool.query('SELECT * FROM professional_codes')).rows);
  assert.ok(!stored.includes(code), 'nor does the database');
  const ev = (await storedAudit(h.dataDir)).find(e => e.ev === 'pro.code.create');
  assert.ok(ev.msg.endsWith(r.body.code.last4) && !JSON.stringify(ev).includes(code));
});

test('lifetime and uses are bounded; only a professional makes codes; the portfolios are separate', async t => {
  const h = await start(t);
  for (const days of [31, 0, -1, 'soon']) assert.equal((await make(h, PRO, { days })).status, 400, String(days));
  for (const maxUses of [0, -1, 1.5, '3']) assert.equal((await make(h, PRO, { maxUses })).status, 400, String(maxUses));
  assert.equal((await make(h, PRO, { days: 30, maxUses: 5 })).status, 200);
  assert.equal((await h.pool.query('SELECT count(*)::int AS n FROM professional_codes')).rows[0].n, 1, 'a refused request makes nothing');
  for (const uid of [PLAIN, ATH, ADMIN]) assert.equal((await make(h, uid)).status, 403, uid);
  assert.equal((await make(h, null)).status, 401);
  assert.equal((await h.call('GET', '/api/pro/codes', PRO2)).body.codes.length, 0);
});

test('redeeming creates an active link with the athlete\'s scopes in one step, and counts one use', async t => {
  const h = await start(t);
  const { code, id } = (await make(h)).body.code;
  const r = await redeem(h, ATH, code.toLowerCase(), ['training']);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.link.status, r.body.link.scopes, r.body.link.requestedBy, r.body.link.professional.name], ['active', ['training'], 'athlete', 'Paula Pro']);
  assert.ok(r.body.link.consentedAt);
  assert.equal((await h.call('GET', '/api/pro/codes', PRO)).body.codes.find(c => c.id === id).uses, 1);
  assert.deepEqual((await h.call('GET', '/api/pro/athletes', PRO)).body.athletes.map(a => [a.athlete.name, a.scopes]), [['Ana Athlete', ['training']]]);
  const ev = (await storedAudit(h.dataDir)).find(e => e.ev === 'pro.code.redeem');
  assert.deepEqual([ev.uid, ev.tgt, ev.msg], [ATH, PRO, 'training']);
});

test('the same code serves a whole gym, until its limit; each athlete picks their own scopes', async t => {
  const h = await start(t);
  const { code } = (await make(h, PRO, { maxUses: 2 })).body.code;
  assert.equal((await redeem(h, ATH, code, ['training'])).status, 200);
  assert.deepEqual((await redeem(h, ATH2, code, [])).body.link.scopes, [], 'sharing nothing is allowed');
  const spent = await redeem(h, PLAIN, code);
  assert.equal(spent.status, 400);
  assert.equal((await h.call('GET', '/api/pro/codes', PRO)).body.codes[0].active, false);
});

test('a code that never existed, expired, was revoked, ran out, is one\'s own or is already linked all answer alike', async t => {
  const h = await start(t);
  const ok = (await make(h, PRO, { maxUses: 1 })).body.code;
  assert.equal((await redeem(h, ATH, ok.code)).status, 200);                      // now spent
  const revoked = (await make(h)).body.code;
  assert.equal((await h.call('DELETE', `/api/pro/codes/${revoked.id}`, PRO)).status, 200);
  const old = (await make(h, PRO2)).body.code;
  await h.pool.query("UPDATE professional_codes SET expires_at = now() - interval '1 minute' WHERE id = $1", [old.id]);
  const own = (await make(h, PRO2)).body.code;
  const linked = (await make(h, PRO)).body.code;                                  // ATH is already linked to PRO
  const answers = [];
  for (const [uid, code] of [[ATH2, 'ZZZZZZZZZZZZ'], [ATH2, ok.code], [ATH2, revoked.code], [ATH2, old.code], [PRO2, own.code], [ATH, linked.code], [ATH2, 'short'], [ATH2, '']]) {
    const r = await redeem(h, uid, code);
    answers.push([r.status, r.raw]);
  }
  assert.ok(answers.every(a => a[0] === 400 && a[1] === answers[0][1]), JSON.stringify(answers));
  assert.deepEqual((await h.links()).map(l => l.athlete_id), [ATH], 'no link was made');
  const fails = (await storedAudit(h.dataDir)).filter(e => e.ev === 'pro.code.fail');
  assert.equal(fails.length, 8);
  assert.ok(fails.every(e => e.ok === false && !e.msg), 'a failure does not say whether the code existed');
});

test('a bad request does not spend a use', async t => {
  const h = await start(t);
  const { code, id } = (await make(h, PRO, { maxUses: 1 })).body.code;
  for (const body of [{ code, scopes: ['everything'] }, { code, scopes: 'training' }, { scopes: [] }, { code: 12345, scopes: [] }]) {
    assert.equal((await h.call('POST', '/api/me/pro/redeem', ATH, body)).status, 400);
  }
  assert.equal((await h.call('GET', '/api/pro/codes', PRO)).body.codes.find(c => c.id === id).uses, 0);
  assert.equal((await h.call('POST', '/api/me/pro/redeem', null, { code, scopes: [] })).status, 401);
});

test('revoking is immediate and only the owner can; a foreign code and a missing one get the same answer', async t => {
  const h = await start(t);
  const { code, id } = (await make(h)).body.code;
  const foreign = await h.call('DELETE', `/api/pro/codes/${id}`, PRO2);
  const missing = await h.call('DELETE', '/api/pro/codes/nope', PRO2);
  assert.deepEqual([foreign.status, foreign.raw], [missing.status, missing.raw]);
  assert.equal(foreign.status, 403);
  assert.equal((await redeem(h, ATH, code)).status, 200, 'still works after a stranger tried to revoke it');
  assert.equal((await h.call('DELETE', `/api/pro/codes/${id}`, PRO)).status, 200);
  assert.equal((await h.call('DELETE', `/api/pro/codes/${id}`, PRO)).status, 404);
  assert.equal((await redeem(h, ATH2, code)).status, 400, 'the very next redemption fails');
  assert.ok((await storedAudit(h.dataDir)).some(e => e.ev === 'pro.code.revoke'));
});

test('guessing is paused per account, and the pause is logged; a good code starts the count over', async t => {
  const h = await start(t);
  const { code } = (await make(h)).body.code;
  for (let i = 0; i < 4; i++) assert.equal((await redeem(h, ATH2, 'GUESS' + String(i).padStart(7, '0'))).status, 400);
  assert.equal((await redeem(h, ATH2, code)).status, 200, 'a good code between the misses');
  for (let i = 0; i < 5; i++) assert.equal((await redeem(h, ATH, 'GUESS' + String(i).padStart(7, '1'))).status, 400, 'five misses are free');
  const sixth = await redeem(h, ATH, 'GUESS000000X');
  assert.equal(sixth.status, 400, 'the sixth is answered, and starts the pause');
  const paused = await redeem(h, ATH, 'GUESS000000Y');
  assert.equal(paused.status, 429);
  assert.equal(paused.body.code, 'locked');
  // Even the right code waits: that is what stops a guesser from trying more.
  const { code: good } = (await make(h, PRO2)).body.code;
  assert.equal((await redeem(h, ATH, good)).status, 429);
  assert.equal((await redeem(h, PLAIN, good)).status, 200, 'another account is not held up by it');
  const ev = (await storedAudit(h.dataDir)).filter(e => e.ev === 'auth.throttled' && e.msg === 'code');
  assert.equal(ev.length, 1);
  assert.equal(h.stackFrames(), 0, h.log);
});
