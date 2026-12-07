/* opengym-mcp state — reads one profile's document and account from the openGym database
   (read-only). The api server writes athlete_state on every sync; refresh() asks for the revision
   before each tool call and reads the document again only when it moved, so a session the app
   just synced is visible on the next call without a restart.

   Every query runs in a READ ONLY transaction on a connection opened with
   default_transaction_read_only=on: nothing here can change a row, whatever role the URL names.
   A role that can only SELECT users and athlete_state is all it needs (mcp/README.md). */
import pg from 'pg'

const DATABASE_URL = process.env.OPENGYM_DATABASE_URL || ''

// null = no state yet (brand-new account); undefined = not yet loaded.
let _state = undefined
let _rev = null          // { rev, wid } of the document held in _state
let _user = null
let _uid = null
let _client = null

// Where the database is, for a message: host, port and database, never the user or the password.
function target() {
  try {
    const u = new URL(DATABASE_URL)
    return `${u.searchParams.get('host') || u.hostname || 'localhost'}:${u.port || 5432}${u.pathname}`
  } catch { return '(an OPENGYM_DATABASE_URL that does not parse)' }
}

function fault(message, code = 'EIO') {
  const err = new Error(message)
  err.code = code
  return err
}

async function client() {
  if (_client) return _client
  if (!DATABASE_URL) {
    throw fault(process.env.OPENGYM_DATA
      ? 'OPENGYM_DATA is no longer read: openGym keeps its data in PostgreSQL now. Set OPENGYM_DATABASE_URL to the instance\'s database (see mcp/README.md).'
      : 'OPENGYM_DATABASE_URL is not set — point it at the openGym database (see mcp/README.md)', 'EINVAL')
  }
  const c = new pg.Client({ connectionString: DATABASE_URL, options: '-c default_transaction_read_only=on' })
  // A connection that drops is forgotten, and the next call opens a new one.
  c.on('error', () => { if (_client === c) _client = null })
  try { await c.connect() } catch (e) {
    throw fault(`cannot reach the openGym database at ${target()}: ${e.code || e.name}`)
  }
  _client = c
  return c
}

async function readOnly(fn) {
  const c = await client()
  try {
    await c.query('BEGIN READ ONLY')
    const out = await fn(c)
    await c.query('COMMIT')
    return out
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    if (e.code === 'EINVAL' || e.code === 'EIO') throw e
    throw fault(`reading the openGym database failed: ${e.message}`)
  }
}

// Pick the uid: OPENGYM_UID, else the instance's only user. Throws, listing nothing, if ambiguous.
async function resolveUid(c) {
  const envUid = (process.env.OPENGYM_UID || '').trim()
  if (envUid) {
    if (!/^[a-zA-Z0-9_-]+$/.test(envUid)) throw fault(`OPENGYM_UID is not a profile id: ${JSON.stringify(envUid.slice(0, 64))}`, 'EINVAL')
    const { rowCount } = await c.query('SELECT 1 FROM users WHERE id = $1', [envUid])
    if (!rowCount) {
      console.error(`[opengym-mcp] no profile ${envUid} in the openGym database at ${target()}`)
      throw fault('OPENGYM_UID names no profile on this instance — check the id (the server\'s stderr says which one it looked for)', 'EINVAL')
    }
    return envUid
  }
  const { rows } = await c.query('SELECT id FROM users ORDER BY seq')
  if (rows.length === 1) return rows[0].id
  if (rows.length === 0) throw fault('no openGym users found in the database — sign in at least once on a device', 'EINVAL')
  throw ambiguousUid(rows.map(r => r.id))
}

// "Which profile?" is a config question for the operator, and this message travels as a tool
// result: into the model's context and into whatever transcript it lands in. Every account id on
// the box has no business there. The count and the setting to change are what the model can act
// on; the ids go to the server log on stderr, where the operator is already reading the startup line.
function ambiguousUid(ids) {
  console.error(`[opengym-mcp] ${ids.length} openGym profiles at ${target()}: ${ids.join(', ')} — set OPENGYM_UID to one of them`)
  return fault(`this openGym instance holds ${ids.length} profiles — set OPENGYM_UID to the one this server should read (the ids are on the server's stderr)`, 'EINVAL')
}

// Idempotent. Connects, picks the uid and loads the account.
export async function init() {
  if (_uid !== null) return
  await readOnly(async c => {
    const uid = await resolveUid(c)
    const { rows } = await c.query('SELECT doc FROM users WHERE id = $1', [uid])
    _user = rows[0]?.doc || null
    _uid = uid
  })
}

/** Brings the cached document up to the last synced revision. Called before every tool call. */
export async function refresh() {
  await init()
  if (_uid === 'test-uid') return    // seeded by a test
  await readOnly(async c => {
    const head = (await c.query('SELECT rev, wid FROM athlete_state WHERE user_id = $1', [_uid])).rows[0]
    if (!head) { _state = null; _rev = null; return }
    if (_state !== undefined && _rev && _rev.rev === head.rev && _rev.wid === head.wid) return
    const { rows } = await c.query('SELECT doc, rev, wid FROM athlete_state WHERE user_id = $1', [_uid])
    if (!rows.length) { _state = null; _rev = null; return }
    // Same shape the frontend builds on pullState — defaults merged with stored state so any
    // field the app added since the snapshot was last saved shows up undefined-safe.
    _state = Object.assign({}, defaultsShape(), rows[0].doc)
    _rev = { rev: rows[0].rev, wid: rows[0].wid }
  })
}

// The state object as of the last refresh(), or null for an account that never synced.
export function getState() {
  if (_state === undefined) throw fault('state not loaded yet — refresh() first')
  return _state
}

// Returns the user record (id + name). No passkey material, no VAPID keys, no push subs.
export function getUser() {
  if (_uid === null) throw fault('not initialised — init() first')
  const u = _user || { id: _uid, name: 'Profile', created: null }
  return { id: u.id, name: u.name, created: u.created || null }
}

/** Closes the connection (tests; the stdio process just exits). */
export async function close() {
  if (_client) { const c = _client; _client = null; await c.end().catch(() => {}) }
}

// Test-only: runs `sql` the way every read here runs, to show what a write meets.
export const _readOnlyForTests = sql => readOnly(c => c.query(sql))

// Test-only: work against a passed-in state, not the database.
export function _seedStateForTests(state) {
  _uid = 'test-uid'
  _user = { id: _uid, name: 'Test', created: '2026-07-26T00:00:00.000Z' }
  _state = state
  _rev = null
}

function defaultsShape() {
  return {
    unit: 'kg', restSec: 90, sound: true, lang: 'en',
    theme: 'dark', accent: 'lime', body: 'male', targetW: null,
    bodyweight: [], routines: [], week: {}, dayPlan: {},
    exWeights: {}, workouts: [], customEx: [], gifSize: 'full',
    reminder: { on: false, time: '08:00', tz: null }
  }
}
