// The connection to PostgreSQL: one pool for the whole process, opened at start-up.
//
// The server will not start without it, and says why in a way an operator can act on: which
// variable is missing, which host did not answer, which version it found. The password is never
// part of any of it — every message names the target through describeTarget(), which drops it.
//
// Once the pool has read the connection settings, DATABASE_URL, every PG* variable and
// POSTGRES_PASSWORD (what the Kubernetes manifests build the URL from) are removed
// from this process's environment. Nothing else in the server needs them, and a child process that
// inherited the environment by mistake (a Coach runtime, see coach/adapters/spawn.js) would carry
// the database's password with it.
import pg from 'pg';

// int8 comes back as a string by default, so a JavaScript number cannot be lost to overflow. What
// this server stores as bigint is milliseconds and audit ids, both far below 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, v => Number(v));

export const MIN_SERVER_VERSION = 170000;
const RETRY_MS = 500;

/** `host:port/database` of a connection string, without the user or the password. */
export function describeTarget(url) {
  try {
    const u = new URL(url);
    const host = u.searchParams.get('host') || u.hostname || 'localhost';
    return `${host}:${u.port || 5432}${u.pathname && u.pathname !== '/' ? u.pathname : ''}`;
  } catch { return '(a DATABASE_URL that does not parse)'; }
}

/** null when `server_version_num` is one this server runs on, otherwise why not. */
export function versionProblem(num) {
  const n = Number(num);
  if (!Number.isInteger(n) || n <= 0) return `could not read the PostgreSQL version (${String(num).slice(0, 20)})`;
  if (n < MIN_SERVER_VERSION) return `PostgreSQL ${Math.floor(n / 10000)} found, openGym needs PostgreSQL ${MIN_SERVER_VERSION / 10000} or later`;
  return null;
}

// Errors that mean "not up yet": refused or unreachable, a name that does not resolve yet (a
// container still starting), or a server that is starting, shutting down or in recovery.
const TRANSIENT = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', '57P03', '57P01']);
const transient = e => TRANSIENT.has(e?.code) || /terminated|timeout|Connection terminated/i.test(e?.message || '');

export class StartupError extends Error {}

function scrubEnv() {
  for (const k of Object.keys(process.env)) if (k === 'DATABASE_URL' || k === 'POSTGRES_PASSWORD' || /^PG[A-Z]/.test(k)) delete process.env[k];
}

/**
 * The pool, connected and checked: the server answers, and runs a version this code supports.
 * Retries while the server is not up yet, for `timeoutMs` at most; anything else (a wrong
 * password, a database that does not exist) fails at once. Throws StartupError with a message
 * meant for the operator.
 */
export async function connect({
  url = process.env.DATABASE_URL,
  max = Math.max(1, +(process.env.DATABASE_POOL_MAX || 10) || 10),
  timeoutMs = Math.max(0, +(process.env.DATABASE_CONNECT_TIMEOUT_MS || 30000) || 0),
  log = console
} = {}) {
  if (!url) throw new StartupError('DATABASE_URL is not set. openGym keeps its data in PostgreSQL; see docs/SELF_HOSTING.md for how to point it at one.');
  const target = describeTarget(url);
  scrubEnv();
  const pool = new pg.Pool({ connectionString: url, max, connectionTimeoutMillis: 5000 });
  // An idle client that loses its connection (the database restarted) emits here; without a
  // listener that is an uncaught error that takes the process down.
  pool.on('error', e => log.error('database: idle connection lost:', e.message));
  const deadline = Date.now() + timeoutMs;
  let said = false;
  for (;;) {
    try {
      const { rows } = await pool.query("SELECT current_setting('server_version_num') AS v");
      const problem = versionProblem(rows[0].v);
      if (problem) { await pool.end(); throw new StartupError(`${problem} (at ${target}).`); }
      return pool;
    } catch (e) {
      if (e instanceof StartupError) throw e;
      if (!transient(e) || Date.now() >= deadline) {
        await pool.end().catch(() => {});
        const why = e.code ? `${e.code}: ${e.message}` : e.message;
        throw new StartupError(transient(e)
          ? `cannot reach PostgreSQL at ${target} after ${Math.round(timeoutMs / 1000)} s (${why}). Is the database running, and is DATABASE_URL right?`
          : `PostgreSQL at ${target} refused the connection (${why}).`);
      }
      if (!said) { log.log(`database: waiting for PostgreSQL at ${target}…`); said = true; }
      await new Promise(r => setTimeout(r, RETRY_MS));
    }
  }
}

/** `fn(client)` inside one transaction: committed if it returns, rolled back if it throws. */
export async function withTx(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// /api/health asks this on every call, and that route needs no session: one real query per
// window, the same five seconds the data-directory probe uses (modules/system.js).
const HEALTH_MS = 5000;
export function healthCheck(pool, { windowMs = HEALTH_MS } = {}) {
  let last = { at: 0, ok: false, pending: null };
  return async () => {
    const now = Date.now();
    if (last.at && now - last.at < windowMs) return last.ok;
    if (last.pending) return last.pending;
    last.pending = pool.query('SELECT 1').then(() => true, e => { console.error('health: database not answering:', e.message); return false; })
      .then(ok => { last = { at: Date.now(), ok, pending: null }; return ok; });
    return last.pending;
  };
}
