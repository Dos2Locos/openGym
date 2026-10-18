// Versioned migrations: db/migrations/NNN-name.sql, applied in order at start-up, each in a
// transaction of its own and recorded with the checksum of its file.
//
// Two refusals, both before anything is touched: a database that has a migration this code does
// not know (it was migrated by a newer server — running an older one against it would write data
// in a shape the newer one does not expect), and a migration whose file changed after it was
// applied (the database is not in the state the file now describes). An advisory lock makes two
// processes starting at once take turns, so no migration runs twice.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StartupError } from './pool.js';

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
// pg_advisory_lock takes a bigint; any fixed number does, this one spells "ogmigrat".
const LOCK = '7954428656383959412';
const NAME = /^(\d{3})-([a-z0-9-]+)\.sql$/;

/** The migrations in `dir`, in order: { version, name, file, sql, checksum }. */
export function readMigrations(dir = MIGRATIONS_DIR) {
  const list = fs.readdirSync(dir).filter(f => NAME.test(f)).sort().map(file => {
    const [, v, name] = NAME.exec(file);
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    return { version: Number(v), name, file, sql, checksum: crypto.createHash('sha256').update(sql).digest('hex') };
  });
  for (let i = 0; i < list.length; i++) {
    if (list[i].version !== i + 1) throw new Error(`migration ${list[i].file} is out of sequence: expected ${String(i + 1).padStart(3, '0')}`);
  }
  return list;
}

/** Applies what is pending. Returns the versions it applied. Throws StartupError on a refusal. */
export async function migrate(pool, { dir = MIGRATIONS_DIR, log = console } = {}) {
  const migrations = readMigrations(dir);
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY, name text NOT NULL, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
    const known = new Map(migrations.map(m => [m.version, m]));
    const newest = migrations.length ? migrations[migrations.length - 1].version : 0;
    for (const r of rows) {
      const m = known.get(r.version);
      if (!m) {
        throw new StartupError(`the database schema is at version ${rows[rows.length - 1].version}, newer than this server, which knows up to ${newest}. ` +
          'It was migrated by a newer openGym: run that version, or restore a backup taken before the upgrade.');
      }
      if (m.checksum !== r.checksum) {
        throw new StartupError(`migration ${m.file} was changed after it was applied to this database (checksum differs). ` +
          'Restore the file as it was, or the database from a backup.');
      }
    }
    const done = new Set(rows.map(r => r.version));
    const applied = [];
    for (const m of migrations) {
      if (done.has(m.version)) continue;
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [m.version, m.name, m.checksum]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new StartupError(`migration ${m.file} failed: ${e.message}`);
      }
      log.log(`database: applied migration ${m.file}`);
      applied.push(m.version);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => {});
    client.release();
  }
}
