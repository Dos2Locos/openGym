// A profile's synced document (PUT /api/data) in athlete_state: the document whole in `doc`, with
// `rev` and `wid` beside it so the revision poll never reads the document.
//
// Replacing one goes through tx(): a transaction holding a lock on that profile from the read to
// the write, so two devices writing at once are put one after the other, and a profile's write
// never waits on another profile's. The lock is an advisory one rather than FOR UPDATE because a
// profile that has never synced has no row yet to lock.
import { withTx } from './pool.js';
import { cleanNul } from './nul.js';

export const UNREADABLE = Symbol('unreadable');

// The reminder tick and the push routes read the same documents over and over, and most of them
// have not changed in between. A hit costs one indexed lookup of the revision; the document is
// parsed again only when that moved. Bounded like the file cache before it: entries nobody used
// for `ttlMs` go, and never more than `max` profiles are held — a state can be megabytes.
export function createStateStore(pool, { max = 64, ttlMs = 600000 } = {}) {
  const cache = new Map();   // uid -> { rev, wid, S, hitAt }, in hit order

  async function getStrict(uid) {
    try {
      const { rows } = await pool.query('SELECT doc FROM athlete_state WHERE user_id = $1', [uid]);
      return rows.length ? rows[0].doc : null;
    } catch (e) {
      console.error('state: could not read', uid, e.message);
      return UNREADABLE;
    }
  }

  async function get(uid) {
    const S = await getStrict(uid);
    return S === UNREADABLE ? null : S;
  }

  async function rev(uid) {
    const { rows } = await pool.query('SELECT rev, wid FROM athlete_state WHERE user_id = $1', [uid]);
    return rows.length ? { rev: rows[0].rev, wid: rows[0].wid } : { rev: 0, wid: null };
  }

  async function getCached(uid) {
    const now = Date.now();
    for (const [k, v] of cache) if (now - v.hitAt > ttlMs) cache.delete(k);
    let r;
    try { r = await rev(uid); } catch (e) { console.error('state: could not read', uid, e.message); return null; }
    const hit = cache.get(uid);
    cache.delete(uid);                       // re-inserted below, so the map stays in hit order
    if (hit && hit.rev === r.rev && hit.wid === r.wid) {
      hit.hitAt = now;
      cache.set(uid, hit);
      return hit.S;
    }
    const S = await get(uid);
    cache.set(uid, { rev: r.rev, wid: r.wid, S, hitAt: now });
    while (cache.size > max) cache.delete(cache.keys().next().value);
    return S;
  }

  // `fn({ read, write })`: read() is the stored document (or null); write(doc, text) replaces it,
  // `text` being its JSON. What fn returns comes back once the transaction is committed; if fn
  // throws, nothing it wrote is kept.
  async function tx(uid, fn) {
    const out = await withTx(pool, async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [uid]);
      return fn({
        async read() {
          const { rows } = await c.query('SELECT doc FROM athlete_state WHERE user_id = $1', [uid]);
          return rows.length ? rows[0].doc : null;
        },
        async write(doc, text) {
          await c.query(
            `INSERT INTO athlete_state (user_id, rev, wid, doc, updated_at) VALUES ($1, $2, $3, $4::jsonb, now())
             ON CONFLICT (user_id) DO UPDATE SET rev = EXCLUDED.rev, wid = EXCLUDED.wid, doc = EXCLUDED.doc, updated_at = now()`,
            [uid, Number(doc?._rev) || 0, typeof doc?._wid === 'string' ? doc._wid : null, cleanNul(text ?? JSON.stringify(doc))]
          );
        }
      });
    });
    cache.delete(uid);
    return out;
  }

  return { get, getStrict, getCached, rev, tx, cache };
}
