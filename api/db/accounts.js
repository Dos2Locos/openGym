// The accounts — users, passkeys, push subscriptions, invites and device links — as the server has
// always held them: one object, `db`, in memory, with the same lists in the same order db.json had.
// Routes read and change it synchronously, then `await save()` (design.md §4).
//
// save() writes what changed since the last save that went through, in one transaction: a row is
// the record exactly as it is in memory (its `doc`), so nothing of it — not even a field this code
// does not know — is lost on the way. Saves run one at a time, in the order they were asked for.
//
// A save that fails puts memory back the way the database has it: the same objects get their old
// fields back, removed rows return and new ones go. Every save that was already waiting fails with
// it, because what it was going to write has just been undone — no route answers 200 for a change
// that was lost.
import { withTx } from './pool.js';
import { cleanNul } from './nul.js';

// list in `db` -> its table and the field its key is read from
export const TABLES = [
  { list: 'users', table: 'users', key: 'id', col: 'id' },
  { list: 'invites', table: 'invites', key: 'code', col: 'code' },
  { list: 'creds', table: 'credentials', key: 'id', col: 'id' },
  { list: 'subs', table: 'push_subscriptions', key: 'endpoint', col: 'endpoint' },
  { list: 'deviceLinks', table: 'device_links', key: 'h', col: 'h' }
];
// Removed children first (a user's own go with it anyway, ON DELETE CASCADE), then the users;
// written users and invites first, so a new passkey's user exists when the passkey is written.
const CHILDREN = TABLES.filter(t => t.list !== 'users' && t.list !== 'invites');

export class SaveUndone extends Error {
  constructor(cause) { super('an earlier save failed, and this change was undone with it: ' + cause.message); this.cause = cause; }
}

// `db` is the object to fill: the server's own (storage.js), which every module holds on to.
export function createAccountStore(pool, db = {}) {
  for (const t of TABLES) db[t.list] = [];
  // list -> Map(key -> the JSON of the row as the database has it), in the database's order
  let saved = Object.fromEntries(TABLES.map(t => [t.list, new Map()]));
  let queue = Promise.resolve();
  let epoch = 0;

  async function load() {
    for (const t of TABLES) {
      const { rows } = await pool.query(`SELECT doc FROM ${t.table} ORDER BY seq`);
      db[t.list] = rows.map(r => r.doc);
      saved[t.list] = new Map(db[t.list].map(r => [r[t.key], JSON.stringify(r)]));
    }
    return db;
  }

  function diff() {
    const out = {};
    for (const t of TABLES) {
      const now = new Map();
      for (const row of db[t.list]) now.set(row?.[t.key], JSON.stringify(row));
      const before = saved[t.list];
      const upsert = [], remove = [];
      for (const [k, text] of now) if (before.get(k) !== text) upsert.push(text);
      for (const k of before.keys()) if (!now.has(k)) remove.push(k);
      out[t.list] = { now, upsert, remove };
    }
    return out;
  }

  async function write(d) {
    const changed = TABLES.some(t => d[t.list].upsert.length || d[t.list].remove.length);
    if (!changed) return;
    await withTx(pool, async c => {
      for (const t of CHILDREN) await removeRows(c, t, d[t.list].remove);
      await removeRows(c, TABLES[1], d.invites.remove);
      await removeRows(c, TABLES[0], d.users.remove);
      for (const t of TABLES) await upsertRows(c, t, d[t.list].upsert);
    });
  }

  // Put memory back to what the database holds, keeping every object that is still there.
  function restore() {
    for (const t of TABLES) {
      const live = new Map(db[t.list].map(r => [r?.[t.key], r]));
      db[t.list] = [...saved[t.list]].map(([k, text]) => {
        const was = JSON.parse(text);
        const obj = live.get(k);
        if (!obj || typeof obj !== 'object') return was;
        for (const f of Object.keys(obj)) delete obj[f];
        return Object.assign(obj, was);
      });
    }
  }

  function save() {
    const mine = epoch;
    const run = queue.then(async () => {
      if (mine !== epoch) throw lastFailure;
      const d = diff();
      try {
        await write(d);
      } catch (e) {
        epoch++;
        lastFailure = new SaveUndone(e);
        restore();
        throw e;
      }
      for (const t of TABLES) saved[t.list] = d[t.list].now;
    });
    queue = run.catch(() => {});
    return run;
  }
  let lastFailure = null;

  return { db, load, save };
}

async function removeRows(c, t, keys) {
  if (!keys.length) return;
  await c.query(`DELETE FROM ${t.table} WHERE ${t.col} = ANY($1::text[])`, [keys]);
}

// In the order they are in memory, so a new row lands after the ones before it (seq).
async function upsertRows(c, t, texts) {
  if (!texts.length) return;
  await c.query(
    `INSERT INTO ${t.table} (doc)
       SELECT value FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS r(value, n) ORDER BY n
     ON CONFLICT (${t.col}) DO UPDATE SET doc = EXCLUDED.doc`,
    ['[' + texts.map(cleanNul).join(',') + ']']
  );
}
