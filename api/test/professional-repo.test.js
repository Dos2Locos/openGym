/* db/professional.js and migration 002 (B3): one live link per pair, only the athlete consents,
   codes that cannot be spent twice, and cascades when either account goes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { migrate, readMigrations, MIGRATIONS_DIR } from '../db/migrate.js';
import { createProfessionalStore, HEALTH_NOTICE_VERSION, generateCode, CODE_ALPHABET, normalizeCode } from '../db/professional.js';

const quiet = { log() {}, error() {} };
const opts = { skip: NEEDS_PG };

async function setup(t) {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 6 });
  await migrate(pool, { log: quiet });
  for (const id of ['pro1', 'pro2', 'ath1', 'ath2']) await pool.query('INSERT INTO users (doc) VALUES ($1)', [{ id, name: id }]);
  t.after(async () => { await pool.end(); await db.drop(); });
  return { pool, pro: createProfessionalStore(pool) };
}

test('migration 001 is untouched and 002 follows it', () => {
  const [m1, m2] = readMigrations();
  assert.equal(m1.checksum, '22459b118d95aa388a508b1879c96a8b81e59854c3f9ab8596c42020511601f3');
  assert.equal(m2.file, '002-professional.sql');
  // Added by X1: an applied migration is never edited, so 002 keeps the checksum it was committed
  // with, and 003 follows it.
  assert.equal(m2.checksum, 'ae0bf60b5f445751a82684ef68b2862dbdfab729dbcc864b1cb9a4415677e38a');
  assert.equal(readMigrations()[2].file, '003-health-consent.sql');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(MIGRATIONS_DIR, m1.file), 'utf8')).digest('hex'), m1.checksum);
});

test('002 applies on an empty database and on one already at 001', opts, async t => {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 2 });
  t.after(async () => { await pool.end(); await db.drop(); });
  const only1 = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'gym-mig-'));
  fs.copyFileSync(path.join(MIGRATIONS_DIR, '001-initial.sql'), path.join(only1, '001-initial.sql'));
  assert.deepEqual(await migrate(pool, { dir: only1, log: quiet }), [1]);
  assert.deepEqual(await migrate(pool, { log: quiet }), [2, 3]);
  const tables = (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows.map(r => r.tablename);
  for (const n of ['professional_links', 'professional_codes', 'professional_access_log']) assert.ok(tables.includes(n), n);
});

test('a link is requested, accepted by the athlete with their scopes, and not duplicated', opts, async t => {
  const { pro } = await setup(t);
  const l = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'admin' });
  assert.equal(l.status, 'pending');
  assert.deepEqual(l.scopes, [], 'no scope by default');
  assert.equal(await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'admin' }), null, 'no duplicate');
  assert.equal(await pro.requestLink({ professionalId: 'pro1', athleteId: 'pro1', requestedBy: 'admin' }), null, 'not with oneself');
  assert.equal(await pro.accept(l.id, 'ath2', ['training']), null, 'only the athlete of the link');
  assert.equal(await pro.accept(l.id, 'pro1', ['training']), null, 'not the professional');
  const a = await pro.accept(l.id, 'ath1', ['training', 'nonsense', 'training']);
  assert.equal(a.status, 'active');
  assert.deepEqual(a.scopes, ['training']);
  assert.ok(a.consentedAt);
  assert.equal(await pro.accept(l.id, 'ath1', ['health']), null, 'accepting twice does not widen it');
});

test('removing a scope keeps the link; revoking ends it for good and a new one starts from nothing', opts, async t => {
  const { pro } = await setup(t);
  const l = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'athlete' });
  await pro.accept(l.id, 'ath1', ['training', 'health'], { noticeVersion: HEALTH_NOTICE_VERSION });
  assert.deepEqual((await pro.setScopes(l.id, 'ath1', ['training'])).scopes, ['training']);
  assert.equal(await pro.setScopes(l.id, 'pro1', ['training', 'health']), null, 'a professional cannot widen it');
  const r = await pro.revoke(l.id, 'ath1');
  assert.equal(r.status, 'revoked');
  assert.deepEqual(r.scopes, []);
  assert.equal(r.revokedBy, 'ath1');
  assert.equal(await pro.revoke(l.id, 'ath1'), null);
  assert.equal(await pro.liveLink('pro1', 'ath1'), null);
  const again = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'admin' });
  assert.notEqual(again.id, l.id);
  assert.deepEqual(again.scopes, []);
});

test('only a pending link can be withdrawn', opts, async t => {
  const { pro } = await setup(t);
  const a = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'admin' });
  const b = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath2', requestedBy: 'admin' });
  await pro.accept(b.id, 'ath2', ['training']);
  assert.equal(await pro.withdrawPending(b.id), null);
  assert.equal((await pro.getLink(b.id)).status, 'active');
  assert.equal((await pro.withdrawPending(a.id)).id, a.id);
  assert.equal(await pro.getLink(a.id), null);
});

test('deleting either account removes its links and codes; the access record stays', opts, async t => {
  const { pool, pro } = await setup(t);
  const l = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'admin' });
  await pro.requestLink({ professionalId: 'pro2', athleteId: 'ath1', requestedBy: 'admin' });
  await pro.createCode({ professionalId: 'pro1' });
  assert.deepEqual(await pro.countFor('pro1'), { links: 1, codes: 1 });
  assert.deepEqual(await pro.countFor('ath1'), { links: 2, codes: 0 });
  await pool.query('INSERT INTO professional_access_log (professional_id, athlete_id, professional_name, athlete_name, scope, route) VALUES ($1,$2,$3,$4,$5,$6)',
    ['pro1', 'ath1', 'Pro', 'Ath', 'training', '/x']);
  await pool.query('INSERT INTO professional_access_log (professional_id, athlete_id, professional_name, athlete_name, scope, route) VALUES ($1,$2,$3,$4,$5,$6)',
    ['pro1', 'ath2', 'Pro', 'Ath2', 'training', '/x']);
  await pool.query("DELETE FROM users WHERE id = 'ath1'");
  assert.equal(await pro.getLink(l.id), null);
  assert.deepEqual(await pro.forProfessional('pro2'), []);
  await pool.query("DELETE FROM users WHERE id = 'pro1'");
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM professional_codes')).rows[0].n, 0);
  // Deleting an athlete takes their entries with it (X1, migration 003); deleting a professional
  // leaves the entries of athletes who still exist.
  assert.deepEqual((await pool.query('SELECT athlete_id FROM professional_access_log')).rows, [{ athlete_id: 'ath2' }]);
});

test('codes: alphabet and length, only the hash is stored, lifetime is capped', opts, async t => {
  const { pool, pro } = await setup(t);
  const c = await pro.createCode({ professionalId: 'pro1' });
  assert.match(c.code, new RegExp(`^[${CODE_ALPHABET}]{12}$`));
  assert.equal(c.last4, c.code.slice(-4));
  assert.ok(Math.abs(new Date(c.expiresAt) - Date.now() - 14 * 86400000) < 5000);
  const stored = JSON.stringify((await pool.query('SELECT * FROM professional_codes')).rows);
  assert.ok(!stored.includes(c.code), 'the full value is not stored');
  assert.ok(!JSON.stringify(await pro.listCodes('pro1')).includes(c.code), 'nor listed');
  await assert.rejects(pro.createCode({ professionalId: 'pro1', days: 31 }), RangeError);
  await assert.rejects(pro.createCode({ professionalId: 'pro1', days: 0 }), RangeError);
  await assert.rejects(pro.createCode({ professionalId: 'pro1', maxUses: 0 }), RangeError);
  assert.equal(new Set(Array.from({ length: 200 }, generateCode)).size, 200);
  assert.equal(normalizeCode(' ab-cd o1il '), 'ABCD0111');
});

test('redeeming: the link is born active with the athlete\'s scopes, and unusable codes all give null', opts, async t => {
  const { pro } = await setup(t);
  const c = await pro.createCode({ professionalId: 'pro1', maxUses: 2 });
  const l = await pro.redeem(c.code.toLowerCase(), 'ath1', ['training']);
  assert.equal(l.status, 'active');
  assert.equal(l.requestedBy, 'athlete');
  assert.ok(l.consentedAt);
  assert.deepEqual(l.scopes, ['training']);
  assert.equal(await pro.redeem(c.code, 'pro1', ['training']), null, 'not one\'s own code');
  assert.equal((await pro.listCodes('pro1'))[0].uses, 1, 'a refused redemption spends nothing');
  assert.equal(await pro.redeem(c.code, 'ath1', ['training']), null, 'a pair with a live link');
  assert.equal((await pro.listCodes('pro1'))[0].uses, 1);
  assert.ok(await pro.redeem(c.code, 'ath2', []));
  assert.equal(await pro.redeem(c.code, 'ath2', []), null, 'spent');
  assert.equal(await pro.redeem('NOSUCHCODE12', 'ath1', []), null);
  const r = await pro.createCode({ professionalId: 'pro2' });
  await pro.revokeCode(r.id, 'pro2');
  assert.equal(await pro.redeem(r.code, 'ath1', []), null, 'revoked');
  const e = await pro.createCode({ professionalId: 'pro2', now: Date.now() - 20 * 86400000 });
  assert.equal(await pro.redeem(e.code, 'ath1', []), null, 'expired');
});

test('two simultaneous redemptions of a one-use code: one wins', opts, async t => {
  const { pro } = await setup(t);
  const c = await pro.createCode({ professionalId: 'pro1', maxUses: 1 });
  const got = await Promise.all(['ath1', 'ath2'].map(a => pro.redeem(c.code, a, ['training'])));
  assert.equal(got.filter(Boolean).length, 1);
  assert.equal((await pro.listCodes('pro1'))[0].uses, 1);
});

test('only the owner revokes a code', opts, async t => {
  const { pro } = await setup(t);
  const c = await pro.createCode({ professionalId: 'pro1' });
  assert.equal(await pro.revokeCode(c.id, 'pro2'), null);
  assert.ok((await pro.revokeCode(c.id, 'pro1')).revokedAt);
});

test('003 applies on a database already at 002, and on an empty one', opts, async t => {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 2 });
  t.after(async () => { await pool.end(); await db.drop(); });
  const upTo2 = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'gym-mig-'));
  for (const f of ['001-initial.sql', '002-professional.sql']) fs.copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(upTo2, f));
  assert.deepEqual(await migrate(pool, { dir: upTo2, log: quiet }), [1, 2]);
  assert.deepEqual(await migrate(pool, { log: quiet }), [3]);
  const rows = (await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version')).rows;
  assert.deepEqual(rows.map(r => r.version), [1, 2, 3]);
  assert.ok((await pool.query("SELECT 1 FROM pg_tables WHERE tablename = 'health_consents'")).rows.length);
});

/* X1: the `health` scope is read only under a standing grant of the current notice. */
test('a read of health needs a standing grant of the current notice; training does not', opts, async t => {
  const { pro, pool } = await setup(t);
  const l = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'athlete' });
  // A link that carries health from before the notice existed: the scope, no grant.
  await pool.query("UPDATE professional_links SET status = 'active', scopes = '{training,health}' WHERE id = $1", [l.id]);
  const read = scope => pro.readStateLogged({ professionalId: 'pro1', athleteId: 'ath1', scope, route: '/x' });
  assert.deepEqual(await read('health'), { denied: true });
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM professional_access_log')).rows[0].n, 0, 'a denial writes no access');
  assert.ok(!(await read('training')).denied);
  // Granted under the current notice: allowed, and recorded.
  await pro.setScopes(l.id, 'ath1', ['training', 'health'], { noticeVersion: HEALTH_NOTICE_VERSION });
  assert.ok(!(await read('health')).denied);
  assert.equal(await pro.healthGranted('ath1', 'pro1'), true);
  // The notice changes: the old grant stops counting, training goes on.
  assert.equal(await pro.healthGranted('ath1', 'pro1', pool, HEALTH_NOTICE_VERSION + 1), false);
  await pool.query("UPDATE health_consents SET notice_version = notice_version - 1");
  assert.deepEqual(await read('health'), { denied: true });
  assert.ok(!(await read('training')).denied);
  // Accepting again under the current text restores it; withdrawing ends it on the next read.
  await pro.setScopes(l.id, 'ath1', ['training', 'health'], { noticeVersion: HEALTH_NOTICE_VERSION });
  assert.ok(!(await read('health')).denied);
  await pro.setScopes(l.id, 'ath1', ['training']);
  assert.deepEqual(await read('health'), { denied: true });
  assert.deepEqual((await pool.query('SELECT action FROM health_consents ORDER BY id')).rows.map(r => r.action), ['grant', 'grant', 'revoke']);
});

test('granting health without the notice version fails the whole change', opts, async t => {
  const { pro, pool } = await setup(t);
  const l = await pro.requestLink({ professionalId: 'pro1', athleteId: 'ath1', requestedBy: 'athlete' });
  await assert.rejects(pro.accept(l.id, 'ath1', ['health']), /notice version/);
  assert.equal((await pro.getLink(l.id)).status, 'pending', 'the link did not move');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM health_consents')).rows[0].n, 0);
});

test('the access record is pruned only when a plazo is given, and by age', opts, async t => {
  const { pro, pool } = await setup(t);
  const put = (days) => pool.query(
    "INSERT INTO professional_access_log (ts, professional_id, athlete_id, scope, route) VALUES (now() - ($1 || ' days')::interval, 'pro1', 'ath1', 'training', '/x')", [String(days)]);
  for (const d of [1, 40, 100]) await put(d);
  assert.equal(await pro.pruneAccess(0), 0);
  assert.equal(await pro.pruneAccess(undefined), 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM professional_access_log')).rows[0].n, 3, 'no plazo: nothing is deleted');
  assert.equal(await pro.pruneAccess(30), 2);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM professional_access_log')).rows[0].n, 1);
  // With a fake clock a year on, even the recent one goes.
  assert.equal(await pro.pruneAccess(30, Date.now() + 365 * 86400000), 1);
  // The activity log is another table with another retention: emptying it leaves this one alone.
  await put(1);
  await pool.query('DELETE FROM audit_events');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM professional_access_log')).rows[0].n, 1);
});
