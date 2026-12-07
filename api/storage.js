// Where the server keeps its data: PostgreSQL (db/), with two things left on disk in DATA_DIR —
// the session secret, which never goes into the database (a dump of it alone must not be enough to
// forge a session or decrypt a stored Coach credential), and the uploads (modules/media.js).
// Every other module reads and writes through here.
//
// openStorage() runs once at start-up, before any route: it connects, migrates, makes sure this is
// the only server on the database, moves an instance that still has its data in files over
// (db/legacy-import.js), and loads the accounts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite as durableWrite } from './durable.js';
import { DATA } from './config.js';
import { connect } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { holdWriterLock } from './db/writer-lock.js';
import { legacyImport } from './db/legacy-import.js';
import { createAccountStore } from './db/accounts.js';
import { createStateStore, UNREADABLE } from './db/state.js';
import { createProfessionalStore } from './db/professional.js';

fs.mkdirSync(DATA, { recursive: true });
/* The secret is locked down as a file rather than by sealing the whole directory.
 *
 * A blanket `chmod 0700` on DATA looks stronger and is worse: ./data is a host bind mount and
 * this container runs as root, so it lands on the host as root-owned 0700 and anything else
 * the owner runs against their own data directory — a backup script, their own `jq` — gets
 * EACCES on files that are theirs. Locking the file that actually holds the secret keeps the
 * Coach runtime out of it without taking the directory hostage.
 *
 * Best-effort: a bind-mounted host filesystem may refuse chmod, and that is not a reason to
 * refuse to boot. The privilege drop in adapters/spawn.js is the control that does fail closed. */
try { fs.chmodSync(path.join(DATA, 'secret'), 0o600); } catch { /* not present yet, or host says no */ }

const secretFile = path.join(DATA, 'secret');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(secretFile, 'utf8').trim();

// The accounts, filled in by openStorage(): users, creds, subs, invites, deviceLinks — the shape
// and order db.json had. Read and changed synchronously; every change is followed by
// `await saveDb()` before the route answers (db/accounts.js, design.md §4).
const db = {};
let pool = null, accounts = null, states = null, professional = null;

async function openStorage({ log = console } = {}) {
  const url = process.env.DATABASE_URL;
  pool = await connect({ log });
  await migrate(pool, { log });
  await holdWriterLock(url, { log });
  await legacyImport(pool, DATA, { log });
  professional = createProfessionalStore(pool);
  accounts = createAccountStore(pool, db);
  await accounts.load();
  states = createStateStore(pool, {
    // Ten minutes and 64 profiles; the tests shorten the age.
    ttlMs: Math.max(50, +(process.env.STATE_CACHE_TTL_MS || 600000) || 600000)
  });
  return pool;
}
const database = () => pool;
// Professional links, codes and the access record (db/professional.js): rows of their own, read
// and written straight on the pool rather than through the in-memory `db`.
const professionalStore = () => professional;

const saveDb = () => accounts.save();

// For writes to DATA_DIR that are still files (the uploads, and what has not moved yet): flushed
// before and after the rename (durable.js), so a host reset cannot bring back the old file.
function atomicWrite(file, content, mode) { durableWrite(file, content, mode); }

// When a profile last fetched its document (GET /api/data). The document's own `_ts` moves only
// on a push, so a device that only ever read — a second phone, a profile that trains elsewhere
// and just looks — showed "last sync never" in the admin dashboard (QA 1.3.9). Kept on the user
// record and written at most every ten minutes per profile, since every foreground return pulls.
const PULL_NOTE_MS = 10 * 60 * 1000;
function notePull(user, now = Date.now()) {
  if (user.lastPull && now - user.lastPull < PULL_NOTE_MS) return;
  user.lastPull = now;
  saveDb().catch(e => console.error('db save failed', e.message));
}
// The later of the last push and the last pull.
const lastSyncOf = (u, S) => Math.max(S?._ts || 0, u?.lastPull || 0) || null;
// A stored document as a client gets it: without the server's own notes `_unstamped` and `_prior`.
function forClient(S) {
  if (!S || typeof S !== 'object' || !('_unstamped' in S || '_prior' in S)) return S;
  const { _unstamped, _prior, ...rest } = S;
  return rest;
}
// An entry is an object a reader can dereference, and `records` is every entry of a stored
// list. PUT /api/data drops the rest on the way in — a null workout, a routine that is a
// number — and refuses a list that is not an array at all, but a document written before it did
// answers to nobody, and the readers below walk those lists (`r.id`, `w.d`, `.slice()`). One
// throw inside an admin route is a 500 for that whole profile: the drill-down never leaves
// "Loading…", the Disable button lives inside it, and the account an operator opened the
// dashboard to stop is exactly the one they then cannot. Answering with the entries that are
// there is the honest reading of such a document — what was dropped carried nothing to show.
const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const records = v => (Array.isArray(v) ? v.filter(record) : []);

/* The state of a profile, the way every route and timer reads and writes it (db/state.js).
   getState answers null for a document it cannot read; getStateStrict tells that apart
   (UNREADABLE), so GET and PUT /api/data can answer 503 instead of handing out, or replacing, an
   empty profile. getStateCached reuses the parsed copy while the revision has not moved, and
   getStateRev reads only the revision and the write id. stateTx(uid, fn) is the one way to
   replace a document: fn gets { read, write }, and no other write to that profile runs in
   between. */
const getState = uid => states.get(uid);
const getStateStrict = uid => states.getStrict(uid);
const getStateCached = uid => states.getCached(uid);
const getStateRev = uid => states.rev(uid);
const stateTx = (uid, fn) => states.tx(uid, fn);
// A key the instance makes for itself once (the VAPID pair): `make()` runs only when there is none
// yet, and of two starts racing to make it the first one written is the one both get.
async function instanceKey(name, make) {
  await pool.query('INSERT INTO instance_keys (name, doc) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [name, JSON.stringify(make())]);
  return (await pool.query('SELECT doc FROM instance_keys WHERE name = $1', [name])).rows[0].doc;
}
// Every profile that has synced a document.
async function listStateUsers() {
  return (await pool.query('SELECT user_id FROM athlete_state ORDER BY user_id')).rows.map(r => r.user_id);
}

export {
  SECRET, db, openStorage, database, professionalStore, saveDb, atomicWrite, notePull, lastSyncOf, UNREADABLE, forClient,
  record, records, getState, getStateStrict, getStateCached, getStateRev, stateTx, listStateUsers, instanceKey
};
