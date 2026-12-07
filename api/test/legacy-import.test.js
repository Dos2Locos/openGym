/* db/legacy-import.js against specs/legacy-data-import: the one-time move of an instance's files
   into the database — when it runs, what it brings, that it is whole or nothing and checked, that
   it refuses what it cannot be sure of, and that it never touches a file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { NEEDS_PG, testDb } from './helpers.mjs';
import { migrate } from '../db/migrate.js';
import { StartupError } from '../db/pool.js';
import { legacyImport, firstDifference } from '../db/legacy-import.js';
import { exportData, toFiles, writeFiles, omittedFromExport } from '../db/legacy-export.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const quiet = { log() {}, warn() {}, error() {} };
const opts = { skip: NEEDS_PG };
pg.types.setTypeParser(pg.types.builtins.INT8, v => Number(v));

async function setup(t) {
  const db = await testDb();
  const pool = new pg.Pool({ connectionString: db.url, max: 4 });
  await migrate(pool, { log: quiet });
  t.after(async () => { await pool.end(); await db.drop(); });
  return { pool, url: db.url };
}
function dir(t, files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-import-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  for (const [rel, v] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  }
  return d;
}
// Every file under `d` with its bytes and modification time.
function snapshot(d) {
  const out = {};
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(d, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) walk(r);
      else { const p = path.join(d, r); out[r] = { sha: crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'), mtime: fs.statSync(p).mtimeMs }; }
    }
  };
  walk('');
  return out;
}
const count = async (pool, table) => (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

// An instance as the files server kept it, with a bit of everything.
const INSTANCE = () => ({
  'db.json': {
    users: [
      { id: 'u_ana', name: 'Ana', created: '2026-01-01T00:00:00.000Z', admin: true, sv: 2, lastPull: 1781234567890, pw: { h: 'scrypt$x', set: '2026-02-01T00:00:00.000Z' }, email: 'ana@example.com', age14: '2026-01-01', adult: '2026-03-01' },
      { id: 'u_bea', name: 'Bea', created: '2026-01-02T00:00:00.000Z', invitedBy: 'INV1', lastReminder: '2026-10-01', age14: '2026-01-02', fromAFutureVersion: { keep: [1, 2] } }
    ],
    creds: [{ id: 'cred1', userId: 'u_ana', publicKey: 'pk', counter: 9, transports: ['internal'], created: '2026-01-01T00:00:00.000Z' }],
    subs: [{ userId: 'u_bea', endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' }, deviceId: 'dev_phone000', created: '2026-03-01T00:00:00.000Z' }],
    invites: [{ code: 'INV1', note: 'for Bea', createdBy: 'u_ana', created: '2026-01-01T00:00:00.000Z', usedBy: 'u_bea', usedAt: '2026-01-02T00:00:00.000Z' }, { code: 'INV2', note: '', createdBy: 'u_ana', created: '2026-05-01T00:00:00.000Z' }],
    deviceLinks: [{ h: 'linkhash', userId: 'u_ana', exp: 1900000000000, created: 1800000000000 }],
    aTopLevelFieldFromTheFuture: true
  },
  'state-u_ana.json': { _rev: 41, _wid: 'w41', _wids: ['w39', 'w40'], unit: 'kg', workouts: [{ id: 'w1', d: '2026-09-01', entries: [{ id: '0001', sets: [{ w: 82.5, r: 5, done: true }] }] }], routines: [], notes: 'Sentadilla 💪', techniques: [{ id: 'ds' }], _unstamped: { x: 1 } },
  'state-u_bea.json': { _rev: 3, workouts: [], routines: [{ id: 'r1', name: 'Full body', ex: [] }] },
  'equipment.json': { rev: 4, types: [{ id: 'x-sled', name: 'Sled', created: 1 }], needs: { '0001': ['x-sled'] }, proposals: [] },
  'coach.json': { enabled: true, provider: 'fixture', authMode: 'instance', log: [{ at: 1, outcome: 'ready' }] },
  'coach/u_ana.json': { daily: { date: '2026-10-01', count: 2 }, current: null, pending: null, history: [{ kind: 'review', outcome: 'ready', at: 5 }], share: true },
  'coach-auth-u_bea.json': { type: 'apikey', data: 'v1:iv:tag:ct' },
  'vapid.json': { publicKey: 'BPub', privateKey: 'priv' },
  'audit.log': [{ id: 1, ts: 1700000000000, ev: 'auth.login.ok', ok: true, uid: 'u_ana', name: 'Ana' }, { id: 2, ts: 1700000001000, ev: 'admin.invite.create', ok: true, msg: 'INV2' }]
    .map(r => JSON.stringify(r)).join('\n') + '\n{"id":3,"ts":17\n'
});

test('an existing instance is imported whole, value for value, and its files are left exactly as they were', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  const d = dir(t, files);
  const before = snapshot(d);
  assert.equal(await legacyImport(pool, d, { log: quiet }), 'imported');

  const got = await exportData(pool);
  const db = { ...files['db.json'] };
  assert.deepEqual(got.db, db, 'db.json, the field from a future version and the unknown top-level one included');
  assert.deepEqual(got.states.get('u_ana'), files['state-u_ana.json']);
  assert.deepEqual(got.states.get('u_bea'), files['state-u_bea.json']);
  assert.deepEqual(got.equipment, files['equipment.json']);
  assert.deepEqual(got.coach, files['coach.json']);
  assert.deepEqual(got.coachUsers.get('u_ana'), files['coach/u_ana.json']);
  assert.deepEqual(got.coachAuth.get('u_bea'), files['coach-auth-u_bea.json']);
  assert.deepEqual(got.vapid, files['vapid.json']);
  assert.deepEqual(got.audit.filter(r => r.ev !== 'admin.data.import').map(r => r.id), [1, 2], 'the torn last line of the log is left out, as the server always did');
  assert.ok(got.audit.some(r => r.ev === 'admin.data.import' && /imported 2 account/.test(r.msg)), 'and the import is in the activity log');
  assert.equal((await pool.query('SELECT rev, wid FROM athlete_state WHERE user_id = $1', ['u_ana'])).rows[0].rev, 41);

  assert.deepEqual(snapshot(d), before, 'no file changed, moved or appeared');
  const recorded = (await pool.query('SELECT file, bytes, sha256 FROM legacy_imports ORDER BY file')).rows;
  assert.deepEqual(recorded.map(r => r.file).sort(), Object.keys(before).sort());
  for (const r of recorded) assert.equal(r.sha256, before[r.file].sha, r.file);
});

test('a new instance imports nothing, and a second start does not import again', opts, async t => {
  const { pool } = await setup(t);
  assert.equal(await legacyImport(pool, dir(t, {}), { log: quiet }), 'none');
  assert.equal(await count(pool, 'legacy_imports'), 0);
  const d = dir(t, INSTANCE());
  assert.equal(await legacyImport(pool, d, { log: quiet }), 'imported');
  assert.equal(await legacyImport(pool, d, { log: quiet }), 'checked');
  assert.equal(await count(pool, 'users'), 2, 'nothing doubled');
});

test('an instance that never used the Coach or the equipment types imports fine', opts, async t => {
  const { pool } = await setup(t);
  const { 'db.json': db, 'state-u_bea.json': S } = INSTANCE();
  await legacyImport(pool, dir(t, { 'db.json': db, 'state-u_bea.json': S }), { log: quiet });
  const got = await exportData(pool);
  assert.equal(got.coach, null);
  assert.equal(got.equipment, null);
  assert.equal(got.coachUsers.size, 0);
});

test('a difference on reading back undoes everything and names the file and the place', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  // A number JSON can say and nothing can store: 1e400 parses as Infinity, which jsonb holds as null.
  files['state-u_bea.json'] = '{"_rev":3,"workouts":[],"routines":[],"w":1e400}';
  await assert.rejects(legacyImport(pool, dir(t, files), { log: quiet }),
    e => e instanceof StartupError && /did not read back the same, nothing was imported: state-u_bea\.json: \.w/.test(e.message));
  for (const table of ['users', 'athlete_state', 'audit_events', 'legacy_imports', 'coach_config']) assert.equal(await count(pool, table), 0, table);
});

test('a process killed in the middle leaves nothing behind, and the next start imports', opts, async t => {
  const { pool, url } = await setup(t);
  const d = dir(t, INSTANCE());
  // Hold the import inside its transaction long enough to kill it there.
  await pool.query(`CREATE FUNCTION slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(30); RETURN NEW; END $$;
    CREATE TRIGGER slow BEFORE INSERT ON audit_events FOR EACH STATEMENT EXECUTE FUNCTION slow();`);
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import pg from 'pg';
    import { legacyImport } from './db/legacy-import.js';
    const pool = new pg.Pool({ connectionString: process.env.U });
    console.log('started');
    await legacyImport(pool, process.env.D, { log: { log() {}, warn() {} } });
  `], { cwd: API, env: { ...process.env, U: url, D: d }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => child.stdout.once('data', r));
  let inside = false;
  for (let i = 0; i < 200 && !inside; i++) {
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE query LIKE 'INSERT INTO audit_events%' AND state = 'active'");
    inside = rows[0].n > 0;
    if (!inside) await new Promise(r => setTimeout(r, 50));
  }
  assert.ok(inside, 'the import reached its last inserts, inside the transaction');
  assert.ok(await count(pool, 'users') === 0, 'and what it wrote so far is not visible outside it');
  child.kill('SIGKILL');
  await new Promise(r => child.on('exit', r));
  await pool.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`);
  await pool.query('DROP TRIGGER slow ON audit_events');
  for (const table of ['users', 'athlete_state', 'legacy_imports']) assert.equal(await count(pool, table), 0, table);
  assert.equal(await legacyImport(pool, d, { log: quiet }), 'imported');
  assert.equal(await count(pool, 'users'), 2);
});

test('db.json damaged with a good db.json.bak: the copy is imported and the activity log says so', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  files['db.json.bak'] = files['db.json'];
  files['db.json'] = '{"users":[';
  assert.equal(await legacyImport(pool, dir(t, files), { log: quiet }), 'imported');
  assert.equal(await count(pool, 'users'), 2);
  const notes = (await exportData(pool)).audit.filter(r => r.ev === 'admin.data.import').map(r => r.msg);
  assert.ok(notes.some(m => /db\.json\.bak/.test(m)), notes.join(' | '));
});

test('unreadable files stop the import, every one of them listed, and nothing is imported', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  files['state-u_ana.json'] = '{"_rev":';
  files['coach.json'] = 'not json';
  const d = dir(t, files);
  const before = snapshot(d);
  await assert.rejects(legacyImport(pool, d, { log: quiet }), e => e instanceof StartupError
    && /state-u_ana\.json: /.test(e.message) && /coach\.json: /.test(e.message) && /nothing was imported/.test(e.message));
  assert.equal(await count(pool, 'users'), 0);
  assert.deepEqual(snapshot(d), before);
});

test('files changed after the import stop the server; LEGACY_IMPORT=ignore carries on and says so', opts, async t => {
  const { pool } = await setup(t);
  const d = dir(t, INSTANCE());
  await legacyImport(pool, d, { log: quiet });
  // An older server ran on the same files again and synced a workout.
  fs.writeFileSync(path.join(d, 'state-u_bea.json'), JSON.stringify({ _rev: 4, workouts: [{ id: 'later' }], routines: [] }));
  await assert.rejects(legacyImport(pool, d, { log: quiet }), e => e instanceof StartupError
    && /changed after they were imported: state-u_bea\.json/.test(e.message) && /LEGACY_IMPORT=ignore/.test(e.message));
  // A profile that synced for the first time on the old server, too.
  fs.writeFileSync(path.join(d, 'state-u_new.json'), '{}');
  await assert.rejects(legacyImport(pool, d, { log: quiet }), /state-u_new\.json \(new\)/);
  assert.equal(await legacyImport(pool, d, { mode: 'ignore', log: quiet }), 'ignored');
  assert.equal((await exportData(pool)).states.get('u_bea')._rev, 3, 'the database is as it was imported');
  assert.ok((await exportData(pool)).audit.some(r => r.ev === 'admin.data.import-ignored' && /changed after they were imported/.test(r.msg)));
});

test('a database with accounts and a db.json never imported into it: refused, unless told to ignore it', opts, async t => {
  const { pool } = await setup(t);
  await pool.query(`INSERT INTO users (doc) VALUES ('{"id":"already-here"}')`);
  const d = dir(t, INSTANCE());
  await assert.rejects(legacyImport(pool, d, { log: quiet }), e => e instanceof StartupError
    && /already has 1 account\(s\)/.test(e.message) && /never imported/.test(e.message));
  assert.equal(await count(pool, 'users'), 1, 'nothing was mixed in');
  assert.equal(await legacyImport(pool, d, { mode: 'ignore', log: quiet }), 'ignored');
  assert.equal(await count(pool, 'users'), 1);
});

test('data for a profile db.json does not list is kept, under a disabled account', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  files['state-u_gone.json'] = { _rev: 2, workouts: [{ id: 'kept' }] };
  await legacyImport(pool, dir(t, files), { log: quiet });
  const got = await exportData(pool);
  const orphan = got.db.users.find(u => u.id === 'u_gone');
  assert.equal(orphan.disabled, true);
  assert.deepEqual(got.states.get('u_gone').workouts, [{ id: 'kept' }]);
});

test('the export writes what an older server reads, and refuses a directory that has a db.json', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  await legacyImport(pool, dir(t, files), { log: quiet });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-export-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  writeFiles(out, toFiles(await exportData(pool)));
  const read = rel => JSON.parse(fs.readFileSync(path.join(out, rel), 'utf8'));
  assert.deepEqual(read('db.json'), files['db.json']);
  assert.deepEqual(read('state-u_ana.json'), files['state-u_ana.json']);
  assert.deepEqual(read('coach/u_ana.json'), files['coach/u_ana.json']);
  assert.deepEqual(read('vapid.json'), files['vapid.json']);
  assert.equal(fs.statSync(path.join(out, 'db.json')).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(path.join(out, 'secret')), false, 'the secret is not the export’s to carry');
  assert.throws(() => writeFiles(out, toFiles({ db: {}, states: new Map(), coachUsers: new Map(), coachAuth: new Map(), audit: [] })), /already holds a db\.json/);
});

test('the export keeps the professional mark, leaves out links, codes and the access record, and says so', opts, async t => {
  const { pool } = await setup(t);
  const files = INSTANCE();
  files['db.json'].users[1].professional = true;                       // Bea, a professional
  await legacyImport(pool, dir(t, files), { log: quiet });
  await pool.query("INSERT INTO professional_links (id, professional_id, athlete_id, status, scopes, requested_by) VALUES ('l1', 'u_bea', 'u_ana', 'active', '{training}', 'admin')");
  await pool.query("INSERT INTO professional_codes (id, professional_id, code_hash, last4, expires_at) VALUES ('c1', 'u_bea', 'h', 'ABCD', now() + interval '1 day')");
  await pool.query("INSERT INTO professional_access_log (professional_id, athlete_id, scope, route) VALUES ('u_bea', 'u_ana', 'training', '/x'), ('u_bea', 'u_ana', 'training', '/x')");
  assert.deepEqual(await omittedFromExport(pool), { links: 1, codes: 1, access: 2 });

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-export-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  writeFiles(out, toFiles(await exportData(pool)));
  const db = JSON.parse(fs.readFileSync(path.join(out, 'db.json'), 'utf8'));
  assert.equal(db.users[1].professional, true, 'the mark travels in the account record');
  assert.equal('professional' in db.users[0], false);
  const written = fs.readdirSync(out, { recursive: true }).join('\n');
  assert.ok(!/professional|link|code/i.test(written.replace(/coach|device/gi, '')), written);
  assert.ok(!JSON.stringify(db).includes('l1') && !('professionalLinks' in db), 'no link in db.json');

  // Back in: the mark survives and nothing is invented.
  const back = await setup(t);
  await legacyImport(back.pool, out, { log: quiet });
  assert.equal((await back.pool.query("SELECT doc->>'professional' AS p FROM users WHERE id = 'u_bea'")).rows[0].p, 'true');
  assert.deepEqual(await omittedFromExport(back.pool), { links: 0, codes: 0, access: 0 });
});

test('the export command prints what it did not export', opts, async t => {
  const { pool, url } = await setup(t);
  await legacyImport(pool, dir(t, INSTANCE()), { log: quiet });
  await pool.query("INSERT INTO professional_links (id, professional_id, athlete_id, status, requested_by) VALUES ('l1', 'u_bea', 'u_ana', 'pending', 'admin')");
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gym-export-')), 'export');
  t.after(() => fs.rmSync(path.dirname(out), { recursive: true, force: true }));
  const r = await new Promise(resolve => {
    const c = spawn(process.execPath, ['scripts/export-json.mjs', '--out', out], { cwd: API, env: { ...process.env, DATABASE_URL: url } });
    let o = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => o += d);
    c.on('close', code => resolve({ code, o }));
  });
  assert.equal(r.code, 0, r.o);
  assert.match(r.o, /not exported .*: 1 professional link\(s\), 0 professional code\(s\), 0 entries of the access record/);
});

test('firstDifference names the first place two values part', () => {
  assert.equal(firstDifference({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), null);
  assert.equal(firstDifference({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }), '.a[1].b');
  assert.equal(firstDifference({ a: 1 }, { a: 1, c: 0 }), '.c');
  assert.equal(firstDifference([1, 2], [1]), ' (length 2 ≠ 1)');
});
