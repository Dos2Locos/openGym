#!/usr/bin/env node
/* Writes the database out in the layout the server used before it had one (db.json,
   state-<uid>.json, equipment.json, coach.json, coach/<uid>.json, coach-auth-<uid>.json,
   vapid.json, audit.log), into a directory that must not already hold a db.json.

     DATABASE_URL=postgres://… node scripts/export-json.mjs --out /data-export

   With the server stopped, so nothing changes while it is read. Neither the session secret nor
   the uploads are written: both are already files in DATA_DIR — copy `secret` and `uploads/`
   next to the export to run an older server on it (docs/SELF_HOSTING.md, "Going back"). */
import pg from 'pg';
import { exportData, toFiles, writeFiles } from '../db/legacy-export.js';
import { describeTarget } from '../db/pool.js';

const i = process.argv.indexOf('--out');
const out = i > 0 ? process.argv[i + 1] : null;
if (!out) { console.error('usage: node scripts/export-json.mjs --out <empty directory>'); process.exit(2); }
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }

pg.types.setTypeParser(pg.types.builtins.INT8, v => Number(v));
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const files = toFiles(await exportData(client));
  await client.query('COMMIT');
  writeFiles(out, files);
  const states = [...files.keys()].filter(f => f.startsWith('state-')).length;
  console.log(`exported ${describeTarget(url)} to ${out}: ${files.size} file(s), ${states} profile state(s)`);
} catch (e) {
  console.error('export failed: ' + e.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
