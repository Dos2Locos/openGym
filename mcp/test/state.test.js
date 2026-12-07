// Tests for mcp/src/state.js against a real PostgreSQL: where the data comes from, which profile,
// that nothing can be written, that each call sees the last sync, and what a misconfiguration
// looks like. state.js reads its env at module load and caches module-globally, so each case
// stubs the env and imports a fresh copy, over a database of its own made with the api's own
// migrations. Without TEST_DATABASE_URL these are skipped (CI sets it).
import { describe, test, expect, afterEach, afterAll, beforeAll, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import pg from 'pg'

// The schema the api creates, applied straight from its migration files: this package does not
// install the api's dependencies, so it does not run the api's migrator either.
const MIGRATIONS = new URL('../../api/db/migrations/', import.meta.url)
const ADMIN_URL = process.env.TEST_DATABASE_URL
if (!ADMIN_URL && /^(1|true)$/i.test(process.env.CI || '')) throw new Error('TEST_DATABASE_URL is not set, and CI=true')
const run = ADMIN_URL ? describe : describe.skip

let dbUrl, dbName, pool
const loaded = []

async function admin(sql) {
  const c = new pg.Client({ connectionString: ADMIN_URL })
  await c.connect()
  try { return await c.query(sql) } finally { await c.end() }
}

// A fresh state.js bound to this test's database.
async function load(env = {}) {
  vi.resetModules()
  vi.stubEnv('OPENGYM_DATABASE_URL', dbUrl)
  vi.stubEnv('OPENGYM_UID', 'alex')
  vi.stubEnv('OPENGYM_DATA', '')
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  const m = await import('../src/state.js')
  loaded.push(m)
  return m
}
const users = async ids => {
  await pool.query('TRUNCATE users CASCADE')
  for (const [id, name] of ids) await pool.query('INSERT INTO users (doc) VALUES ($1)', [JSON.stringify({ id, name, created: '2026-01-01' })])
}
const sync = (uid, rev, doc) => pool.query(
  `INSERT INTO athlete_state (user_id, rev, wid, doc) VALUES ($1, $2, $3, $4)
   ON CONFLICT (user_id) DO UPDATE SET rev = EXCLUDED.rev, wid = EXCLUDED.wid, doc = EXCLUDED.doc`,
  [uid, rev, 'w' + rev, JSON.stringify({ _rev: rev, _wid: 'w' + rev, ...doc })])
const failure = async p => { try { await p } catch (e) { return e } throw new Error('expected a failure') }

run('state.js over the database', () => {
  beforeAll(async () => {
    dbName = 'og_t_' + crypto.randomBytes(6).toString('hex')
    await admin(`CREATE DATABASE ${dbName}`)
    const u = new URL(ADMIN_URL); u.pathname = '/' + dbName; dbUrl = u.toString()
    pool = new pg.Pool({ connectionString: dbUrl })
    for (const f of fs.readdirSync(MIGRATIONS).filter(f => /^\d{3}-.*\.sql$/.test(f)).sort()) {
      await pool.query(fs.readFileSync(new URL(f, MIGRATIONS), 'utf8'))
    }
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    while (loaded.length) await loaded.pop().close()
  })
  afterAll(async () => {
    await pool?.end()
    if (dbName) await admin(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
  })

  test('a profile that never synced reads as null; a sync shows on the next refresh, defaults merged in', async () => {
    await users([['alex', 'Alex']])
    const s = await load()
    await s.refresh()
    expect(s.getState()).toBeNull()
    expect(s.getUser()).toEqual({ id: 'alex', name: 'Alex', created: '2026-01-01' })

    await sync('alex', 1, { workouts: [{ id: 'w1', d: '2026-09-01' }] })
    await s.refresh()
    expect(s.getState().workouts.map(w => w.id)).toEqual(['w1'])
    expect(s.getState().unit).toBe('kg')                 // a default the stored document lacks

    await sync('alex', 2, { workouts: [{ id: 'w1', d: '2026-09-01' }, { id: 'w2', d: '2026-09-03' }] })
    await s.refresh()
    expect(s.getState().workouts.map(w => w.id)).toEqual(['w1', 'w2'])
  })

  test('the document is read again only when its revision moved', async () => {
    await users([['alex', 'Alex']])
    await sync('alex', 5, { workouts: [] })
    const s = await load()
    await s.refresh()
    const first = s.getState()
    await s.refresh()
    expect(s.getState()).toBe(first)
  })

  test('nothing can be written, whatever the role may do', async () => {
    await users([['alex', 'Alex']])
    const s = await load()
    await s.refresh()
    const e = await failure(s._readOnlyForTests(`UPDATE users SET doc = '{"id":"alex","name":"Changed"}'`))
    expect(e.message).toMatch(/read-only transaction/)
    const { rows } = await pool.query('SELECT doc FROM users')
    expect(rows[0].doc.name).toBe('Alex')
  })

  test('with one profile on the instance and no OPENGYM_UID, that profile is the one', async () => {
    await users([['alex', 'Alex']])
    const s = await load({ OPENGYM_UID: '' })
    await s.init()
    expect(s.getUser().id).toBe('alex')
  })

  test('several profiles and no OPENGYM_UID: a config error with no id in it; the ids go to stderr', async () => {
    await users([['alex', 'Alex'], ['secret-partner-uid', 'Someone Else'], ['third-account', 'Third']])
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = await load({ OPENGYM_UID: '' })
    const e = await failure(s.init())
    expect(e.code).toBe('EINVAL')
    expect(e.message).toMatch(/3 profiles/)
    expect(e.message).not.toMatch(/secret-partner-uid|third-account|alex/)
    expect(err.mock.calls.flat().join(' ')).toMatch(/secret-partner-uid/)
  })

  test('an OPENGYM_UID that names nobody, or is not an id at all, is a config error', async () => {
    await users([['alex', 'Alex']])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await failure((await load({ OPENGYM_UID: 'nobody' })).init())).code).toBe('EINVAL')
    expect((await failure((await load({ OPENGYM_UID: '../x' })).init())).code).toBe('EINVAL')
  })

  test('no OPENGYM_DATABASE_URL: the error says which variable, and that OPENGYM_DATA is gone', async () => {
    const plain = await failure((await load({ OPENGYM_DATABASE_URL: '' })).init())
    expect(plain.code).toBe('EINVAL')
    expect(plain.message).toMatch(/OPENGYM_DATABASE_URL is not set/)
    const old = await failure((await load({ OPENGYM_DATABASE_URL: '', OPENGYM_DATA: '/data' })).init())
    expect(old.message).toMatch(/OPENGYM_DATA is no longer read/)
    expect(old.message).toMatch(/mcp\/README\.md/)
  })

  test('a database that does not answer names where it looked, never the password', async () => {
    const e = await failure((await load({ OPENGYM_DATABASE_URL: 'postgres://u:hunter2@127.0.0.1:1/x' })).init())
    expect(e.code).toBe('EIO')
    expect(e.message).toMatch(/127\.0\.0\.1:1\/x/)
    expect(e.message).not.toMatch(/hunter2/)
  })
})
