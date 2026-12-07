// The database, laid out the way the server used to keep it in DATA_DIR: db.json, a
// state-<uid>.json per profile, equipment.json, coach.json, coach/<uid>.json, coach-auth-<uid>.json,
// vapid.json and audit.log. Three users:
//
//   - the first-boot import (legacy-import.js) reads back what it wrote, inside its own
//     transaction, and compares it with the files before committing;
//   - scripts/export-json.mjs writes it to a directory, as a way back to a server that predates
//     the database and as a copy anyone can read;
//   - the tests, which assert on it instead of on files.
//
// Neither the session secret nor the uploads are here: both stay on disk, in DATA_DIR.
import fs from 'node:fs';
import path from 'node:path';
import { TABLES } from './accounts.js';

// instance_keys names that are files of their own in the old layout
export const KEY_VAPID = 'vapid';
export const KEY_DB_EXTRA = 'db.json';   // top-level fields of db.json besides the five lists

/** Everything, as data. `q` is a pool or a client inside a transaction. */
export async function exportData(q) {
  const one = async (sql, args) => (await q.query(sql, args)).rows;
  const keys = new Map((await one('SELECT name, doc FROM instance_keys')).map(r => [r.name, r.doc]));
  const db = { ...(keys.get(KEY_DB_EXTRA) || {}) };
  for (const t of TABLES) db[t.list] = (await one(`SELECT doc FROM ${t.table} ORDER BY seq`)).map(r => r.doc);
  const byUser = async table => new Map((await one(`SELECT user_id, doc FROM ${table} ORDER BY user_id`)).map(r => [r.user_id, r.doc]));
  return {
    db,
    states: await byUser('athlete_state'),
    equipment: (await one('SELECT doc FROM equipment WHERE id = 1'))[0]?.doc ?? null,
    coach: (await one('SELECT doc FROM coach_config WHERE id = 1'))[0]?.doc ?? null,
    coachUsers: await byUser('coach_users'),
    coachAuth: await byUser('coach_profile_auth'),
    vapid: keys.get(KEY_VAPID) ?? null,
    audit: (await one('SELECT doc FROM audit_events ORDER BY id')).map(r => r.doc)
  };
}

/**
 * What the file layout has no place for: professional links, codes and the access record (B3).
 * They live only in the database. The account's `professional` mark is part of its record and does
 * travel. Counts, so the export can say what it left behind; zeros when the tables are not there
 * (a database older than migration 002).
 */
export async function omittedFromExport(q) {
  const out = {};
  for (const [key, table] of [['links', 'professional_links'], ['codes', 'professional_codes'], ['access', 'professional_access_log']]) {
    const there = (await q.query('SELECT to_regclass($1) IS NOT NULL AS t', [table])).rows[0].t;
    out[key] = there ? (await q.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n : 0;
  }
  return out;
}

/** The same data as files: relative path -> text, formatted as the server wrote each one. */
export function toFiles(data) {
  const files = new Map();
  files.set('db.json', JSON.stringify(data.db, null, 2));
  for (const [uid, S] of data.states) files.set(`state-${uid}.json`, JSON.stringify(S));
  if (data.equipment) files.set('equipment.json', JSON.stringify(data.equipment, null, 2));
  if (data.coach) files.set('coach.json', JSON.stringify(data.coach, null, 2));
  for (const [uid, rec] of data.coachUsers) files.set(`coach/${uid}.json`, JSON.stringify(rec));
  for (const [uid, rec] of data.coachAuth) files.set(`coach-auth-${uid}.json`, JSON.stringify(rec, null, 2));
  if (data.vapid) files.set('vapid.json', JSON.stringify(data.vapid));
  if (data.audit.length) files.set('audit.log', data.audit.map(r => JSON.stringify(r)).join('\n') + '\n');
  return files;
}

/** Writes `files` under `dir`, refusing a directory that already holds a db.json. */
export function writeFiles(dir, files) {
  if (fs.existsSync(path.join(dir, 'db.json'))) throw new Error(`${dir} already holds a db.json — export to an empty directory`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, text] of files) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, text, { mode: 0o600 });
  }
}
