/* Shared scaffolding for the api tests.
 *
 * Every module under coach/ resolves DATA_DIR at import time (the same way server.js does),
 * so a test that wants its own data directory has to set the variable before the first
 * import. Hence dynamic imports everywhere below, and one helper that does it in the right
 * order. node:test runs each file in its own process, so one directory per file is enough.
 */
import crypto from 'node:crypto';
import { test as nodeTest, before as nodeBefore } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* The port a spawned server.js actually bound.
 *
 * Never pick one for it. Opening a listener on 0, reading the port, closing it and handing the
 * number to a child that binds it a process start later leaves a window the kernel re-issues
 * ephemeral ports inside -- 8 repeats in 400 open/close rounds on this box -- and a dozen test
 * files spawn servers at once, so two draw the same number, one child loses the bind and dies,
 * and the other file's server answers on it: a different data dir, a db.json without the test's
 * user, and a 401 where the answer belongs. It cost one unreproducible failure before anyone
 * looked.
 *
 * So the child picks its own port (PORT=0) and says which on its boot line. That line cannot be
 * printed before the socket is bound, which makes it the readiness signal as well -- no polling
 * /api/health, and no waiting on a server that died at boot either.
 *
 * `tail` supplies whatever the caller has collected of the child's output, for the message.
 */
export function boundPort(child, tail = () => '') {
  return new Promise((resolve, reject) => {
    let seen = '';
    const give = setTimeout(() => reject(new Error(`server never announced a port:\n${tail() || seen}`)), 20000);
    const look = d => {
      seen += d;
      const m = /gym-api on :(\d+)/.exec(seen);
      if (!m) return;
      clearTimeout(give);
      child.stdout.off('data', look);
      resolve(+m[1]);
    };
    child.stdout.on('data', look);
    child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${tail() || seen}`)); });
  });
}

export function tempData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-test-'));
  fs.writeFileSync(path.join(dir, 'secret'), 'a'.repeat(64), { mode: 0o600 });
  process.env.DATA_DIR = dir;
  return dir;
}

/** Where the Coach reads profiles' documents from in a test: the state files of `dir`. */
export function fileStateSource(dir) {
  return {
    async get(uid) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'state-' + uid + '.json'), 'utf8')); } catch { return null; } },
    async list() { return fs.readdirSync(dir).filter(f => /^state-[a-zA-Z0-9_-]+\.json$/.test(f)).map(f => f.slice(6, -5)); }
  };
}

export function writeState(dir, uid, S) {
  fs.writeFileSync(path.join(dir, 'state-' + uid + '.json'), JSON.stringify(S));
}

export const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

/** A profile that has consented and has some history — the usual starting point. */
export function sampleState(over = {}) {
  const recent = daysAgo(2);
  return {
    unit: 'kg', lang: 'en', effort: 'rpe', targetW: 80,
    coach: { consent: { agreedAt: new Date().toISOString(), version: 1 }, profile: { goal: 'muscle', daysPerWeek: 3, equipment: ['dumbbell'] } },
    routines: [{
      id: 'r1', name: 'Full body A', emoji: '💪', prog: 'linear',
      ex: [
        { id: '0001', sets: 3, reps: 10, mode: 'reps', weight: 20, prog: 'linear' },
        { id: '0007', sets: 3, sec: 45, mode: 'time' }
      ]
    }],
    week: { 1: 'r1', 3: 'r1', 5: 'r1' },
    dayPlan: {},
    exWeights: { '0001': { w: 20 } },
    bodyweight: [{ d: daysAgo(21), w: 78 }, { d: recent, w: 78.5 }],
    customEx: [],
    workouts: [{
      id: 'w1', d: recent, name: 'Full body A', start: 1000, end: 1000 + 45 * 60000, vol: 600, prs: [],
      entries: [{
        id: '0001', target: { sets: 3, reps: 10, weight: 20 },
        sets: [{ w: 20, r: 10, done: true, rpe: 9.5 }, { w: 20, r: 9, done: true, rpe: 10 }, { w: 20, r: 8, done: true, rpe: 10 }]
      }]
    }],
    ...over
  };
}

/* A PostgreSQL database of its own for one test file.
 *
 * TEST_DATABASE_URL names a server and a maintenance database the tests may create databases in
 * (`postgres://postgres:test@127.0.0.1:55432/postgres`, see test/README.md). Each call makes a
 * fresh `og_t_<random>` there and hands back its URL; `drop()` removes it, with FORCE so a server
 * the test spawned and did not stop cannot keep it alive.
 *
 * Without the variable the tests that need a database are skipped, loudly, so `npm test` on a
 * laptop with no PostgreSQL still runs everything else. In CI (`CI=true`, which GitHub and GitLab
 * both set) a missing variable is an error instead: a suite that quietly skips its database half
 * is a green run that tested nothing. */
export const NEEDS_PG = (() => {
  if (process.env.TEST_DATABASE_URL) return false;
  if (/^(1|true)$/i.test(process.env.CI || '')) throw new Error('TEST_DATABASE_URL is not set, and CI=true: the database tests must run in CI');
  const why = 'TEST_DATABASE_URL is not set — database tests skipped (see api/test/README.md)';
  console.warn(`\n  ⚠ ${why}\n`);
  return why;
})();

export async function testDb() {
  if (NEEDS_PG) throw new Error(NEEDS_PG);
  const { default: pg } = await import('pg');
  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  const name = 'og_t_' + crypto.randomBytes(6).toString('hex');
  try { await admin.query(`CREATE DATABASE ${name}`); } finally { await admin.end(); }
  const u = new URL(process.env.TEST_DATABASE_URL);
  u.pathname = '/' + name;
  return {
    name,
    url: u.toString(),
    async drop() {
      const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
      await c.connect();
      try { await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); } finally { await c.end(); }
    }
  };
}

/* The server the tests spawn keeps its data in PostgreSQL. `serverDb(dataDir)` is the database for
   one data directory: a test that starts a server twice over the same directory gets the same
   database the second time, the way a real restart would. They are dropped when the test process
   is done. The fixtures stay what they always were — db.json and state-<uid>.json in the data
   directory — and the server imports them on its first start (db/legacy-import.js). */
const serverDbs = new Map();
let dropping = false;
export async function serverDb(key = Symbol('db')) {
  if (serverDbs.has(key)) return serverDbs.get(key).url;
  const db = await testDb();
  serverDbs.set(key, db);
  if (!dropping) {
    dropping = true;
    process.once('beforeExit', async () => { for (const d of serverDbs.values()) await d.drop().catch(() => {}); });
  }
  return db.url;
}

/* `test` and `before` for files that start a server: skipped, with the warning NEEDS_PG prints,
   when there is no database to give it. */
export function pgTest(name, ...rest) {
  const fn = rest.pop();
  const opts = rest[0] || {};
  return nodeTest(name, { ...opts, skip: opts.skip || NEEDS_PG }, fn);
}
export const pgBefore = fn => nodeBefore(async (...a) => { if (!NEEDS_PG) return fn(...a); });

/* What the server has stored, in the shape the files had (db/legacy-export.js): `db` is db.json,
   `states` a Map of uid -> state document, and so on. For assertions that used to read the files. */
export async function readDb(url) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(pg.types.builtins.INT8, v => Number(v));
  const { exportData } = await import('../db/legacy-export.js');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await exportData(c); } finally { await c.end(); }
}
/** One profile's stored document, or null. */
export async function readStoredState(url, uid) {
  return (await readDb(url)).states.get(uid) ?? null;
}

/** db.json as the server for `dataDir` has it now. */
export async function storedDb(dataDir) { return (await readDb(await serverDb(dataDir))).db; }
/** One profile's document as the server for `dataDir` has it now, or null. */
export async function storedState(dataDir, uid) { return readStoredState(await serverDb(dataDir), uid); }
/** Puts a document in place behind the server's back — what writing state-<uid>.json used to do. */
export async function plantState(dataDir, uid, S) {
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: await serverDb(dataDir) });
  await c.connect();
  try {
    await c.query(`INSERT INTO athlete_state (user_id, rev, wid, doc) VALUES ($1, $2, $3, $4)
      ON CONFLICT (user_id) DO UPDATE SET rev = EXCLUDED.rev, wid = EXCLUDED.wid, doc = EXCLUDED.doc, updated_at = now()`,
      // A planted document gets a write id of its own when it brings none, so the server's
      // state cache (keyed by revision and write id) sees it changed, as it saw a new mtime.
      [uid, Number(S?._rev) || 0, typeof S?._wid === 'string' ? S._wid : 'planted-' + crypto.randomBytes(4).toString('hex'), JSON.stringify(S)]);
  } finally { await c.end(); }
}
/** The activity log as the server for `dataDir` has stored it, oldest first. */
export async function storedAudit(dataDir) { return (await readDb(await serverDb(dataDir))).audit; }
/** The same, one JSON object per line — what audit.log used to read like. */
export async function storedAuditText(dataDir) { return (await storedAudit(dataDir)).map(r => JSON.stringify(r)).join('\n'); }

/* Sign-up needs the declaration of being at least 14 (X1, design.md D12), and the server refuses a
   client that does not send it. Tests that register people are not about that, so the request
   helpers add it to a sign-up body; a test that is about it sets `age14` itself (even to
   `undefined`... as `null`, which the server reads as not declared) and is left alone. */
export function withAge14(route, body) {
  if (!/^\/api\/register\/(options|password)$/.test(route) || !body || typeof body !== 'object' || 'age14' in body) return body;
  return { ...body, age14: true };
}

/** `S` with the Coach's health consent given (X1): what a payload needs to carry health data. */
export function withHealthConsent(S, over = {}) {
  S.coach = { ...S.coach, consent: { ...S.coach?.consent, health: { agreedAt: new Date().toISOString(), version: 1, adult: true, ...over } } };
  return S;
}
