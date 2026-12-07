// The one-time move of an existing instance from its files in DATA_DIR into the database
// (specs/legacy-data-import, design.md §8).
//
// Everything goes in one transaction, and before it is committed everything is read back
// (legacy-export.js) and compared, value for value, with what the files held. Any file that cannot
// be read, any difference, and nothing is kept: the server says which file and stops. The files
// themselves are never written, moved or removed — they stay as they were, a snapshot of the
// instance before the move — and the checksum of each is recorded in legacy_imports.
//
// On every later start the checksums of db.json and the state files are checked again. Files that
// changed after the import mean an older server ran on them since (and those changes are not in
// the database), so the server stops and says so, unless LEGACY_IMPORT=ignore.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withTx, StartupError } from './pool.js';
import { TABLES } from './accounts.js';
import { exportData, KEY_VAPID, KEY_DB_EXTRA } from './legacy-export.js';
import { cleanValue } from './nul.js';

const STATE_FILE = /^state-([a-zA-Z0-9_-]+)\.json$/;
const COACH_FILE = /^([a-zA-Z0-9_-]+)\.json$/;
const COACH_AUTH_FILE = /^coach-auth-([a-zA-Z0-9_-]{1,64})\.json$/;
const LISTS = TABLES.map(t => t.list);
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
// An account the files hold data for but db.json does not list (a state file whose profile was
// removed by hand, say). Kept, as a locked account, so the data is not silently dropped.
const orphan = id => ({ id, name: 'Imported profile', disabled: true, importedWithoutAccount: true });

/** What DATA_DIR holds, read and checked, without touching the database. */
export function readLegacy(dir) {
  const files = [];      // { file, bytes, sha256, note }
  const errors = [];
  const notes = [];
  const read = (rel, { optional = true, parse = true } = {}) => {
    const p = path.join(dir, rel);
    let buf;
    try { buf = fs.readFileSync(p); }
    catch (e) {
      if (e.code === 'ENOENT' && optional) return undefined;
      errors.push(`${rel}: ${e.message}`);
      return undefined;
    }
    const rec = { file: rel, bytes: buf.length, sha256: sha(buf), note: null };
    files.push(rec);
    if (!parse) return buf.toString('utf8');
    try { return { value: JSON.parse(buf.toString('utf8')), rec }; }
    catch (e) { return { error: e.message, rec }; }
  };

  // db.json, or the copy the server kept of its last save, the way loadDb chose between them
  let db = null;
  const main = read('db.json');
  if (main && !main.error && isObj(main.value)) db = main.value;
  else {
    const bak = read('db.json.bak');
    if (bak && !bak.error && isObj(bak.value)) {
      db = bak.value;
      if (main) {
        main.rec.note = 'unreadable; db.json.bak was imported instead';
        notes.push(`db.json could not be read (${main.error || 'not an object'}); imported db.json.bak, the copy of its last save`);
      }
    } else if (main || bak) {
      errors.push(`db.json: ${main?.error || 'not an object'}, and db.json.bak is ${bak ? 'unreadable too' : 'missing'}`);
    }
  }
  if (!db && !main && !files.some(f => f.file === 'db.json.bak')) return { found: false };

  const data = { db: Object.fromEntries(LISTS.map(l => [l, []])), states: new Map(), equipment: null, coach: null, coachUsers: new Map(), coachAuth: new Map(), vapid: null, audit: [] };
  if (db) {
    for (const [k, v] of Object.entries(db)) if (!LISTS.includes(k)) data.db[k] = v;
    for (const l of LISTS) {
      if (db[l] != null && !Array.isArray(db[l])) errors.push(`db.json: "${l}" is not a list`);
      data.db[l] = Array.isArray(db[l]) ? db[l] : [];
      const t = TABLES.find(x => x.list === l);
      const seen = new Set();
      for (const [i, row] of data.db[l].entries()) {
        const k = row?.[t.key];
        if (!isObj(row) || typeof k !== 'string' || !k) { errors.push(`db.json: ${l}[${i}] has no ${t.key}`); continue; }
        if (seen.has(k)) errors.push(`db.json: two entries of ${l} share the ${t.key} ${k}`);
        seen.add(k);
      }
    }
  }

  let names;
  try { names = fs.readdirSync(dir); } catch (e) { errors.push(`${dir}: ${e.message}`); names = []; }
  for (const name of names.sort()) {
    const m = STATE_FILE.exec(name);
    if (!m) continue;
    const r = read(name);
    if (r?.error) errors.push(`${name}: ${r.error}`);
    else if (r) data.states.set(m[1], r.value);
  }
  const eq = read('equipment.json');
  if (eq?.error || (eq && !isObj(eq.value))) errors.push(`equipment.json: ${eq.error || 'not an object'}`);
  else if (eq) data.equipment = eq.value;
  const coach = read('coach.json');
  if (coach?.error || (coach && !isObj(coach.value))) errors.push(`coach.json: ${coach.error || 'not an object'}`);
  else if (coach) data.coach = coach.value;
  let coachNames = [];
  try { coachNames = fs.readdirSync(path.join(dir, 'coach')); } catch { /* no Coach data */ }
  for (const name of coachNames.sort()) {
    const m = COACH_FILE.exec(name);
    if (!m) continue;
    const r = read(path.join('coach', name));
    if (r?.error || (r && !isObj(r.value))) errors.push(`coach/${name}: ${r.error || 'not an object'}`);
    else if (r) data.coachUsers.set(m[1], r.value);
  }
  for (const name of names) {
    const m = COACH_AUTH_FILE.exec(name);
    if (!m) continue;
    const r = read(name);
    if (r?.error || (r && !isObj(r.value))) errors.push(`${name}: ${r.error || 'not an object'}`);
    else if (r) data.coachAuth.set(m[1], r.value);
  }
  const vapid = read('vapid.json');
  if (vapid?.error || (vapid && !isObj(vapid.value))) errors.push(`vapid.json: ${vapid.error || 'not an object'}`);
  else if (vapid) data.vapid = vapid.value;

  // The audit log is read the way the server read it: a line torn by a crash costs one event.
  const log = read('audit.log', { parse: false });
  if (typeof log === 'string') {
    const byId = new Map();
    let torn = 0;
    for (const line of log.split('\n')) {
      if (!line) continue;
      try { const r = JSON.parse(line); if (isObj(r) && Number.isInteger(+r.id) && +r.id > 0 && r.ev && Number.isFinite(+r.ts)) byId.set(+r.id, r); else torn++; }
      catch { torn++; }
    }
    data.audit = [...byId.values()].sort((a, b) => a.id - b.id);
    if (torn) notes.push(`audit.log: ${torn} unreadable line(s) left out`);
  }

  // Every account the other files speak of has to exist.
  const users = new Set(data.db.users?.map(u => u.id));
  for (const uid of [...data.states.keys(), ...data.coachUsers.keys(), ...data.coachAuth.keys()]) {
    if (users.has(uid)) continue;
    users.add(uid);
    data.db.users.push(orphan(uid));
    notes.push(`data for profile ${uid} without an account in db.json: imported as a disabled account`);
  }
  for (const l of ['creds', 'subs', 'deviceLinks']) {
    for (const row of data.db[l] || []) {
      if (isObj(row) && !users.has(row.userId)) errors.push(`db.json: ${l} entry ${String(row.id || row.endpoint || row.h).slice(0, 24)} belongs to no user (${row.userId})`);
    }
  }
  return { found: true, data, files, errors, notes };
}

/** The first differing place between two values, as a path, or null when they are equal. */
export function firstDifference(a, b, at = '') {
  if (Object.is(a, b)) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return at || '(the whole value)';
  if (Array.isArray(a) !== Array.isArray(b)) return at || '(the whole value)';
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${at} (length ${a.length} ≠ ${b.length})`;
    for (let i = 0; i < a.length; i++) { const d = firstDifference(a[i], b[i], `${at}[${i}]`); if (d) return d; }
    return null;
  }
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  for (const k of new Set([...ka, ...kb])) {
    if (!(k in a) || !(k in b)) return `${at}.${k}`;
    const d = firstDifference(a[k], b[k], `${at}.${k}`);
    if (d) return d;
  }
  return null;
}

async function insertAll(c, data) {
  const json = v => JSON.stringify(v);
  for (const t of TABLES) {
    const rows = data.db[t.list];
    if (!rows.length) continue;
    await c.query(`INSERT INTO ${t.table} (doc) SELECT value FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS r(value, n) ORDER BY n`,
      [json(cleanValue(rows))]);
  }
  const extra = Object.fromEntries(Object.entries(data.db).filter(([k]) => !LISTS.includes(k)));
  if (Object.keys(extra).length) await c.query('INSERT INTO instance_keys (name, doc) VALUES ($1, $2)', [KEY_DB_EXTRA, json(cleanValue(extra))]);
  for (const [uid, S] of data.states) {
    await c.query('INSERT INTO athlete_state (user_id, rev, wid, doc) VALUES ($1, $2, $3, $4)',
      [uid, Number(S?._rev) || 0, typeof S?._wid === 'string' ? S._wid : null, json(cleanValue(S))]);
  }
  if (data.equipment) await c.query('INSERT INTO equipment (id, doc) VALUES (1, $1)', [json(cleanValue(data.equipment))]);
  if (data.coach) await c.query('INSERT INTO coach_config (id, doc) VALUES (1, $1)', [json(cleanValue(data.coach))]);
  for (const [uid, rec] of data.coachUsers) await c.query('INSERT INTO coach_users (user_id, doc) VALUES ($1, $2)', [uid, json(cleanValue(rec))]);
  for (const [uid, rec] of data.coachAuth) await c.query('INSERT INTO coach_profile_auth (user_id, doc) VALUES ($1, $2)', [uid, json(cleanValue(rec))]);
  if (data.vapid) await c.query('INSERT INTO instance_keys (name, doc) VALUES ($1, $2)', [KEY_VAPID, json(cleanValue(data.vapid))]);
  for (let i = 0; i < data.audit.length; i += 1000) {
    await c.query('INSERT INTO audit_events (doc) SELECT value FROM jsonb_array_elements($1::jsonb)', [json(cleanValue(data.audit.slice(i, i + 1000)))]);
  }
}

// What the database must hold afterwards: the files' data as jsonb stores it.
function expected(data) {
  const sortMap = m => new Map([...m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, cleanValue(v)]));
  return {
    db: cleanValue(data.db),
    states: sortMap(data.states),
    equipment: cleanValue(data.equipment),
    coach: cleanValue(data.coach),
    coachUsers: sortMap(data.coachUsers),
    coachAuth: sortMap(data.coachAuth),
    vapid: cleanValue(data.vapid),
    audit: cleanValue(data.audit)
  };
}
const FILE_OF = {
  db: () => 'db.json', states: k => `state-${k}.json`, equipment: () => 'equipment.json', coach: () => 'coach.json',
  coachUsers: k => `coach/${k}.json`, coachAuth: k => `coach-auth-${k}.json`, vapid: () => 'vapid.json', audit: () => 'audit.log'
};
function verify(want, got) {
  for (const part of Object.keys(FILE_OF)) {
    const a = want[part], b = got[part];
    if (a instanceof Map) {
      const keys = [...new Set([...a.keys(), ...b.keys()])];
      for (const k of keys) {
        if (!b.has(k) || !a.has(k)) return `${FILE_OF[part](k)}: ${a.has(k) ? 'missing from' : 'not in the files but in'} the database`;
        const d = firstDifference(a.get(k), b.get(k));
        if (d) return `${FILE_OF[part](k)}: ${d}`;
      }
    } else {
      const d = firstDifference(a, b);
      if (d) return `${FILE_OF[part]()}: ${d}`;
    }
  }
  return null;
}

// db.json and the state files: what an older server would have changed had it run on them again.
const WATCHED = f => f === 'db.json' || f === 'db.json.bak' || STATE_FILE.test(f);
function changedSince(dir, recorded) {
  const known = new Map(recorded.filter(r => WATCHED(r.file)).map(r => [r.file, r.sha256]));
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names.filter(f => f === 'db.json' || STATE_FILE.test(f))) {
    let buf;
    try { buf = fs.readFileSync(path.join(dir, name)); } catch { continue; }
    const was = known.get(name);
    if (!was) out.push(`${name} (new)`);
    else if (was !== sha(buf)) out.push(name);
  }
  return out;
}

// An event in the activity log, which the admin console names: admin.data.import for the move and
// what it noticed on the way, admin.data.import-ignored for a start LEGACY_IMPORT=ignore let through.
async function note(q, msg, ev = 'admin.data.import') {
  const { rows } = await q.query('SELECT coalesce(max(id), 0) + 1 AS id FROM audit_events');
  await q.query('INSERT INTO audit_events (doc) VALUES ($1)', [JSON.stringify({ id: rows[0].id, ts: Date.now(), ev, ok: true, msg: String(msg).slice(0, 120) })]);
}

/**
 * Called once at start-up, after the migrations and before anything reads the database.
 * Returns what it did: 'imported', 'none' (nothing to import), 'checked' (imported before, files
 * unchanged) or 'ignored' (LEGACY_IMPORT=ignore let a refusal through). Throws StartupError for
 * every refusal.
 */
export async function legacyImport(pool, dir, { mode = process.env.LEGACY_IMPORT || '', log = console } = {}) {
  const ignore = /^ignore$/i.test(mode.trim());
  const recorded = (await pool.query('SELECT file, sha256 FROM legacy_imports')).rows;
  if (recorded.length) {
    const changed = changedSince(dir, recorded);
    if (!changed.length) return 'checked';
    const what = `files in ${dir} changed after they were imported: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}`;
    if (!ignore) {
      throw new StartupError(`${what}. An older openGym ran on them after the move to the database, and what it wrote is not in the database. ` +
        'Export what you need from those files, or start with LEGACY_IMPORT=ignore to carry on with the database as it is (docs/SELF_HOSTING.md).');
    }
    log.warn(`legacy import: ${what}; LEGACY_IMPORT=ignore, carrying on with the database`);
    await note(pool, what, 'admin.data.import-ignored');
    return 'ignored';
  }

  const hasDb = fs.existsSync(path.join(dir, 'db.json')) || fs.existsSync(path.join(dir, 'db.json.bak'));
  if (!hasDb) return 'none';
  const users = (await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  if (users > 0) {
    const what = `the database already has ${users} account(s), and ${dir} holds a db.json that was never imported into it`;
    if (!ignore) {
      throw new StartupError(`${what}. Not mixing the two: point DATABASE_URL at an empty database to import the files, ` +
        'or start with LEGACY_IMPORT=ignore to use the database and leave the files alone (docs/SELF_HOSTING.md).');
    }
    log.warn(`legacy import: ${what}; LEGACY_IMPORT=ignore, using the database`);
    await note(pool, 'db.json left unimported', 'admin.data.import-ignored');
    return 'ignored';
  }

  const t0 = Date.now();
  log.log(`legacy import: reading ${dir}…`);
  const legacy = readLegacy(dir);
  if (legacy.errors.length) {
    throw new StartupError(`cannot import ${dir}; nothing was imported. Fix or move aside:\n  - ${legacy.errors.join('\n  - ')}`);
  }
  const { data, files, notes } = legacy;
  const want = expected(data);
  await withTx(pool, async c => {
    try { await insertAll(c, data); }
    catch (e) { throw new StartupError(`import of ${dir} failed, nothing was imported: ${e.message}`); }
    const got = await exportData(c);
    const diff = verify(want, got);
    if (diff) throw new StartupError(`import of ${dir} did not read back the same, nothing was imported: ${diff}`);
    for (const f of files) {
      await c.query('INSERT INTO legacy_imports (file, bytes, sha256, note) VALUES ($1, $2, $3, $4)', [f.file, f.bytes, f.sha256, f.note]);
    }
    for (const n of notes) await note(c, n);
    await note(c, `imported ${data.db.users.length} account(s) and ${data.states.size} profile state(s) from ${files.length} file(s)`);
  });
  for (const n of notes) log.warn('legacy import: ' + n);
  log.log(`legacy import: ${data.db.users.length} account(s), ${data.states.size} profile state(s) imported and verified in ${((Date.now() - t0) / 1000).toFixed(1)} s; the files in ${dir} are left as they were`);
  return 'imported';
}
