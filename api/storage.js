// Where the server keeps its data: db.json (accounts, passkeys, push subscriptions, invites,
// device links) and one state-<uid>.json per profile, under DATA_DIR. Every other module reads
// and writes through here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite as durableWrite } from './durable.js';
import { DATA } from './config.js';

fs.mkdirSync(DATA, { recursive: true });
/* The secrets are locked down file by file rather than by sealing the whole directory.
 *
 * A blanket `chmod 0700` on DATA looks stronger and is worse: ./data is a host bind mount and
 * this container runs as root, so it lands on the host as root-owned 0700 and anything else
 * the owner runs against their own data directory — a backup script, the MCP server in #19,
 * their own `jq` — gets EACCES on files that are theirs. Locking the four files that actually
 * hold secrets keeps the Coach runtime out of them without taking the directory hostage.
 *
 * Best-effort throughout: a bind-mounted host filesystem may refuse chmod, and that is not a
 * reason to refuse to boot. The privilege drop in adapters/spawn.js is the control that does
 * fail closed. */
const lock = f => { try { fs.chmodSync(path.join(DATA, f), 0o600); } catch { /* not present yet, or host says no */ } };
['secret', 'db.json', 'coach.json'].forEach(lock);

/* ---------- secret + db ---------- */
const secretFile = path.join(DATA, 'secret');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(secretFile, 'utf8').trim();

const dbFile = path.join(DATA, 'db.json');
// Every account, passkey and invite. Only a missing file starts empty: an unreadable one (a write
// cut short by a power loss, a damaged restore) used to boot with no users at all, and the first
// save then replaced it — every profile locked out, every training history orphaned, and with
// FIRST_USER_ADMIN the first visitor made admin. Now the damaged file is kept aside and the copy
// saveDb keeps of each version it writes (db.json.bak) is used; with neither readable the server
// refuses to start, saying why, rather than start as a new instance.
function loadDb() {
  let raw;
  try { raw = fs.readFileSync(dbFile, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return { users: [], creds: [], subs: [], invites: [] }; throw e; }
  const parse = text => { const v = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
  try { return parse(raw); } catch (err) {
    const aside = `${dbFile}.unreadable-${Date.now()}`;
    try { fs.copyFileSync(dbFile, aside); } catch { /* the original stays where it is anyway */ }
    console.error(`db.json cannot be read (${err.message}); kept a copy as ${path.basename(aside)}`);
    try {
      const bak = parse(fs.readFileSync(dbFile + '.bak', 'utf8'));
      console.error('db.json: using db.json.bak, the copy of the last save');
      return bak;
    } catch {
      console.error('db.json: no readable db.json.bak either. Refusing to start: restore db.json from a backup.');
      process.exit(1);
    }
  }
}
let db = loadDb();
db.users = db.users || [];
db.creds = db.creds || [];
db.subs = db.subs || [];
db.invites = db.invites || [];
db.deviceLinks = db.deviceLinks || [];   // unused one-time device links, hashed (device-link.js)
// 0600: db.json holds passkey credential material. It used to be covered by a blanket 0700 on
// the whole directory; now that the directory stays traversable, the file carries its own mode.
// Once the new version is on disk, a second copy of it goes to db.json.bak, the same durable
// way: loadDb falls back to it. A copy of the version being replaced, as it used to be, lost
// whatever the last save wrote (a profile just created) when db.json was later found unreadable.
// A write cut short leaves the previous db.json.bak whole (temporary file and rename).
// Async like the database one that replaces it (design.md §4): every caller awaits it before it
// answers, so a write that failed is a 5xx rather than a 200 for a change that was lost.
//
// A profile that is gone from db.users takes its state with it once the save is through — what
// the database does by itself with ON DELETE CASCADE, and in the same order: nothing of it is
// removed unless the account's removal was saved.
let savedUsers = new Set(db.users.map(u => u.id));
async function saveDb() {
  const text = JSON.stringify(db, null, 2);
  atomicWrite(dbFile, text, 0o600);
  try { atomicWrite(dbFile + '.bak', text, 0o600); }
  catch (e) { console.error('db.json.bak could not be written', e.message); }
  const now = new Set(db.users.map(u => u.id));
  for (const id of savedUsers) {
    if (now.has(id)) continue;
    try { fs.unlinkSync(stateFile(id)); } catch { /* never synced */ }
    stateCache.delete(id);
  }
  savedUsers = now;
}
// Flushed before and after the rename (durable.js): a host reset must not bring back the file
// the client was told had been replaced.
function atomicWrite(file, content, mode) { durableWrite(file, content, mode); }
const stateFile = uid => path.join(DATA, 'state-' + uid.replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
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
function readState(uid) {
  try { return JSON.parse(fs.readFileSync(stateFile(uid), 'utf8')); } catch { return null; }
}
// GET and PUT /api/data tell a profile with no state yet from one whose file cannot be read: the
// second answers 503 instead of an empty profile, which a device would adopt, or a write would
// replace, losing what a restore could still bring back.
const UNREADABLE = Symbol('unreadable');
function readStateStrict(uid) {
  let raw;
  try { raw = fs.readFileSync(stateFile(uid), 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? null : UNREADABLE; }
  try { return JSON.parse(raw); } catch { return UNREADABLE; }
}
// A stored document as a client gets it: without the server's own notes `_unstamped` and `_prior`.
function forClient(S) {
  if (!S || typeof S !== 'object' || !('_unstamped' in S || '_prior' in S)) return S;
  const { _unstamped, _prior, ...rest } = S;
  return rest;
}
// An entry is an object a reader can dereference, and `records` is every entry of a stored
// list. PUT /api/data drops the rest on the way in — a null workout, a routine that is a
// number — and refuses a list that is not an array at all, but a file written before it did
// answers to nobody, and the readers below walk those lists (`r.id`, `w.d`, `.slice()`). One
// throw inside an admin route is a 500 for that whole profile: the drill-down never leaves
// "Loading…", the Disable button lives inside it, and the account an operator opened the
// dashboard to stop is exactly the one they then cannot. Answering with the entries that are
// there is the honest reading of such a file — what was dropped carried nothing to show.
const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const records = v => (Array.isArray(v) ? v.filter(record) : []);

// The tick reads every subscribed user's state file every 10 s. Most of those files do not
// change between ticks; a stat is far cheaper than a read and a parse of a state that can be
// megabytes, and it keeps the tick short — a slow tick was one more way to miss the minute.
//
// What it holds is a whole parsed state per user, and a state can be megabytes, so the two
// bounds below are what keep it a cache rather than a leak on an instance with more than one
// person on it: an entry nobody has touched for ten minutes is dropped, and the map never holds
// more than STATE_CACHE_MAX users. Map iteration order is insertion order, so re-inserting on
// every hit makes the first key the least recently hit one — which is the one to evict.
const STATE_CACHE_MAX = 64;
// Ten minutes: far longer than the gap between a client's polls (30 s) or the reminder tick's
// (10 s), so nobody who is actually using the instance is ever evicted by age; the tests shorten
// it, as they do REMINDER_TICK_MS.
const STATE_CACHE_TTL_MS = Math.max(50, +(process.env.STATE_CACHE_TTL_MS || 600000) || 600000);
const stateCache = new Map(); // uid -> { mtimeMs, size, hitAt, S }
function readStateCached(uid) {
  let st;
  try { st = fs.statSync(stateFile(uid)); } catch { stateCache.delete(uid); return null; }
  const now = Date.now();
  for (const [k, v] of stateCache) if (now - v.hitAt > STATE_CACHE_TTL_MS) stateCache.delete(k);
  const hit = stateCache.get(uid);
  stateCache.delete(uid);                       // re-inserted below, so the map stays in hit order
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    hit.hitAt = now;
    stateCache.set(uid, hit);
    return hit.S;
  }
  const S = readState(uid);
  stateCache.set(uid, { mtimeMs: st.mtimeMs, size: st.size, hitAt: now, S });
  while (stateCache.size > STATE_CACHE_MAX) stateCache.delete(stateCache.keys().next().value);
  return S;
}

/* The state of a profile, the way every route and timer reads and writes it. Async, like the
   database that replaces the files (design.md §5); for now the files, as before. */
const getState = async uid => readState(uid);
const getStateStrict = async uid => readStateStrict(uid);
const getStateCached = async uid => readStateCached(uid);
// Every profile that has synced a document.
async function listStateUsers() {
  try { return fs.readdirSync(DATA).filter(f => /^state-[a-zA-Z0-9_-]+\.json$/.test(f)).map(f => f.slice(6, -5)); }
  catch { return []; }
}
// Only the revision and the write id: what GET /api/data/rev answers with.
async function getStateRev(uid) {
  const S = readStateCached(uid);
  return { rev: S?._rev || 0, wid: S?._wid || null };
}

// The one way to replace a profile's document: `fn` gets { read, write } and runs with no other
// write to the same profile in between (another profile's is not held up). `read()` is the stored
// document (null, or UNREADABLE); `write(doc, text)` stores it, `text` being its JSON. What `fn`
// returns is handed back once the write is durable.
const stateLocks = new Map();     // uid -> the promise of the last write queued for it
async function stateTx(uid, fn) {
  const prev = stateLocks.get(uid) || Promise.resolve();
  let release;
  const mine = new Promise(r => { release = r; });
  const chained = prev.then(() => mine);
  stateLocks.set(uid, chained);
  await prev;
  try {
    return await fn({
      read: async () => readStateStrict(uid),
      async write(doc, text) {
        atomicWrite(stateFile(uid), text ?? JSON.stringify(doc));
        // The stat cache cannot see this write on its own: mtime granularity is 4 ms here (ext4 on
        // this kernel — 3901 of 3999 back-to-back same-size writes shared one timestamp), and a
        // `_rev` going from 7 to 8 does not change the file's size, so two writes inside one 4 ms
        // tick are the same (mtimeMs, size) key. A reader that sampled between them would then serve
        // the old revision until some later write happened to land on a different tick. This is the
        // only writer of a state file in the tree, so evicting here is the whole fix.
        stateCache.delete(uid);
      }
    });
  } finally {
    release();
    if (stateLocks.get(uid) === chained) stateLocks.delete(uid);
  }
}

export {
  SECRET, db, saveDb, atomicWrite, stateFile, notePull, lastSyncOf, readState, readStateStrict,
  UNREADABLE, forClient, record, records, readStateCached, stateCache,
  getState, getStateStrict, getStateCached, getStateRev, stateTx, listStateUsers
};
