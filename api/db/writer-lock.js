// One server per database. The accounts live in this process's memory between writes
// (db/accounts.js), so a second server against the same database would hand out sessions and
// accept writes from a copy the first one never sees. The second one refuses to start instead.
//
// The lock is a session-level advisory lock held on a connection of its own for as long as the
// process runs. If that connection drops (the database restarted), the lock goes with it: the
// server keeps answering (health reports the database) and takes the lock back as soon as it can
// reconnect. Finding it taken then means another server started meanwhile, and this one exits.
import pg from 'pg';
import { StartupError } from './pool.js';

// "ogwriter"
const LOCK = '7954428655786370418';

export async function holdWriterLock(url, { log = console, retryMs = 2000, onLost = () => process.exit(1) } = {}) {
  let client = null;
  let stopped = false;
  let retaking = false;
  const take = async () => {
    const c = new pg.Client({ connectionString: url });
    // A connection that fails on the way in emits too; its failure is the attempt's, not the lock's.
    c.on('error', e => {
      if (stopped || c !== client) return;
      // One dropped connection can say so more than once ("terminating connection", then
      // "Connection terminated"): only the first starts the way back.
      log.error('database: lost the connection that holds the writer lock:', e.message);
      client = null;
      retake();
    });
    try {
      await c.connect();
      const { rows } = await c.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK]);
      if (!rows[0].ok) { await c.end().catch(() => {}); return null; }
    } catch (e) { await c.end().catch(() => {}); throw e; }
    return c;
  };
  const retake = () => {
    if (stopped || retaking) return;
    retaking = true;
    const attempt = () => setTimeout(async () => {
      if (stopped) return;
      try {
        const c = await take();
        if (!c) { retaking = false; log.error('database: another openGym server took this database over while the connection was down. Stopping.'); return onLost(); }
        client = c;
        retaking = false;
        log.log('database: writer lock held again');
      } catch { attempt(); }
    }, retryMs).unref();
    attempt();
  };
  client = await take();
  if (!client) throw new StartupError('another openGym server is already running against this database. Only one may: stop the other one first.');
  return {
    async release() {
      stopped = true;
      if (client) await client.end().catch(() => {});
    }
  };
}
