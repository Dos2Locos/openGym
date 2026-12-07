// What the Coach keeps between jobs: its configuration (config.js), what it knows per profile —
// today's count, the job in hand, the pending proposal, the history, the cohort opt-in (jobs.js) —
// and each profile's own provider credential (config.js, per-profile mode).
//
// All of it is small and read on synchronous paths (a status poll, the cap check inside enqueue),
// so it is held in memory and every change goes to `persist` behind it: in order per record, and
// handed to `onWrite` so the request that made the change answers only once it is stored
// (modules/coach.js). Until useCoachStore() is called there is no `persist`: the store is memory
// only, which is what the Coach's own tests run on.
let config = null;
let users = new Map();       // uid -> record
let auth = new Map();        // uid -> credential record
let persist = { config: async () => {}, user: async () => {}, auth: async () => {} };
let onWrite = () => {};
const chains = new Map();     // key -> the last write queued for it

/**
 * `initial`: { config, users: Map, auth: Map } as stored. `persist`: { config(doc),
 * user(uid, rec | null), auth(uid, rec | null) }, each a promise; null removes the record.
 * `onWrite(promise)`: told of every write as it starts.
 */
export function useCoachStore({ initial = {}, persist: p = persist, onWrite: w = () => {} } = {}) {
  config = initial.config ?? null;
  users = new Map(initial.users || []);
  auth = new Map(initial.auth || []);
  persist = p;
  onWrite = w;
  chains.clear();
}

function write(key, fn) {
  const run = (chains.get(key) || Promise.resolve()).then(fn);
  const settled = run.catch(e => { console.error('coach: could not save', key, e.message); throw e; });
  chains.set(key, settled.catch(() => {}));
  onWrite(settled);
  return settled;
}

const copy = v => (v == null ? v : JSON.parse(JSON.stringify(v)));

export const getConfig = () => copy(config);
export function setConfig(doc) {
  config = copy(doc);
  const snapshot = copy(doc);
  return write('config', () => persist.config(snapshot));
}

export const getUser = uid => copy(users.get(uid)) ?? null;
export const userIds = () => [...users.keys()];
export function setUser(uid, rec) {
  if (rec == null) users.delete(uid); else users.set(uid, copy(rec));
  const snapshot = copy(rec);
  return write('user:' + uid, () => persist.user(uid, snapshot));
}

export const getAuth = uid => copy(auth.get(uid)) ?? null;
export function setAuth(uid, rec) {
  if (rec == null) auth.delete(uid); else auth.set(uid, copy(rec));
  const snapshot = copy(rec);
  return write('auth:' + uid, () => persist.auth(uid, snapshot));
}
