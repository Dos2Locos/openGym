// @vitest-environment happy-dom
// The console's catalogue area: Gear (Material) and Exercises, with the exercise page, against a
// mocked API, for an admin and for a professional who is not one.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  answers: {}, calls: [], posts: [], confirm: null, toasts: [], refreshed: 0,
  store: { user: { id: 'adm', name: 'Admin', admin: true }, config: {}, guest: false }
}))
vi.mock('../../lib/api.js', () => ({
  api: (path, init) => {
    mocks.calls.push(path)
    if (init?.method === 'POST') mocks.posts.push({ path, body: JSON.parse(init.body) })
    const a = mocks.answers[path.split('?')[0]]
    if (typeof a === 'function') return a(path, init)
    if (a instanceof Error) return Promise.reject(a)
    return a === undefined ? Promise.reject(Object.assign(new Error('not found'), { status: 404 })) : Promise.resolve(a)
  }
}))
vi.mock('../../store/useStore.js', () => {
  const snap = () => ({ user: mocks.store.user, config: mocks.store.config, isGuest: () => mocks.store.guest, S: {} })
  const useStore = selector => selector ? selector(snap()) : snap()
  useStore.getState = snap
  return { useStore }
})
vi.mock('../../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: () => {} })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../../sheets.jsx', () => ({ confirmSheet: (...a) => mocks.confirm(...a) }))
vi.mock('../../lib/instance-equipment.js', async orig => ({ ...(await orig()), refreshInstanceEquipment: () => { mocks.refreshed++ } }))

const { default: ConsoleRoutes } = await import('./ConsoleRoutes.jsx')

let where = null
function Probe() { where = useLocation(); return null }
const mounted = []
function open(path) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(<MemoryRouter initialEntries={[path]}><ConsoleRoutes /><Routes><Route path="*" element={<Probe />} /></Routes></MemoryRouter>))
  return host
}
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await act(() => new Promise(r => setTimeout(r, 0))) }
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const type = (el, value) => act(() => {
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set
  set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const rowOf = (host, label) => [...host.querySelectorAll('.con-table tbody tr')].find(tr => tr.querySelector('td.primary')?.textContent === label)

const STEP = { id: 'x-step', name: 'Step', names: {} }
const EQ = (extra = {}) => ({ types: [STEP], needs: { '0336': ['x-step'] }, proposals: [], ...extra })
const PRO = { id: 'p1', name: 'Coach', professional: true }

beforeEach(() => {
  document.body.innerHTML = ''
  where = null
  mocks.calls.length = 0; mocks.posts.length = 0; mocks.toasts.length = 0; mocks.refreshed = 0
  mocks.confirm = vi.fn()
  mocks.store = { user: { id: 'adm', name: 'Admin', admin: true }, config: {}, guest: false }
  mocks.answers = {
    '/api/admin/users': { users: [], invite_only: false, audit: false, now: Date.now() },
    '/api/admin/equipment': EQ(),
    '/api/admin/equipment/types': { ok: true },
    '/api/admin/equipment/types/delete': { ok: true },
    '/api/admin/equipment/needs': { ok: true },
    '/api/admin/equipment/proposals/resolve': { ok: true },
    '/api/equipment': { types: [STEP], needs: {} },
    '/api/equipment/proposals': { proposals: [] }
  }
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('Gear', () => {
  it('lists catalogue and instance types with origin and how many exercises use each', async () => {
    const page = open('/console/equipment')
    await settle()
    expect(rowOf(page, 'Step').textContent).toContain('Instance')
    expect(rowOf(page, 'Step').querySelectorAll('td')[2].textContent).toBe('1')
    expect(rowOf(page, 'dumbbell').textContent).toContain('Catalogue')
  })

  it('View opens Exercises filtered by that gear', async () => {
    const page = open('/console/equipment')
    await settle()
    const link = rowOf(page, 'dumbbell').querySelector('a')
    expect(link.getAttribute('href')).toBe('/console/exercises?eq=dumbbell')
    await act(async () => { link.click() })
    await settle()
    expect(where.pathname).toBe('/console/exercises')
    expect(where.search).toBe('?eq=dumbbell')
  })

  it('a catalogue row offers no editing, an instance row does', async () => {
    const page = open('/console/equipment')
    await settle()
    expect([...rowOf(page, 'dumbbell').querySelectorAll('button')]).toEqual([])
    expect(rowOf(page, 'Step').querySelector('button').textContent).toBe('Edit')
  })

  it('an instance with no added types says what the catalogue covers', async () => {
    mocks.answers['/api/admin/equipment'] = EQ({ types: [], needs: {} })
    const page = open('/console/equipment')
    await settle()
    expect(page.textContent).toContain('covers most exercises')
    expect(button(page, 'Add')).toBeTruthy()
  })

  it('adds a type, reloads and refreshes this user\'s own list', async () => {
    const page = open('/console/equipment')
    await settle()
    expect(button(page, 'Add').disabled).toBe(true)
    type(page.querySelector('input[aria-label="New equipment type"]'), 'Roman chair')
    await act(async () => { button(page, 'Add').click() })
    await settle()
    expect(mocks.posts).toContainEqual({ path: '/api/admin/equipment/types', body: { name: 'Roman chair' } })
    expect(mocks.refreshed).toBe(1)
    expect(mocks.calls.filter(p => p === '/api/admin/equipment').length).toBe(2)
  })

  it('a duplicate name shows its error next to the field', async () => {
    mocks.answers['/api/admin/equipment/types'] = Object.assign(new Error('exists'), { status: 409 })
    const page = open('/console/equipment')
    await settle()
    type(page.querySelector('input[aria-label="New equipment type"]'), 'step')
    await act(async () => { button(page, 'Add').click() })
    await settle()
    const input = page.querySelector('input[aria-label="New equipment type"]')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(page.querySelector('#con-add-err').textContent).toContain('already exists')
  })

  it('renames an instance type from its panel', async () => {
    const page = open('/console/equipment')
    await settle()
    await act(async () => { rowOf(page, 'Step').querySelector('button').click() })
    type(page.querySelector('input[aria-label="Name"]'), 'Aerobic step')
    await act(async () => { button(page, 'Save').click() })
    await settle()
    expect(mocks.posts).toContainEqual({ path: '/api/admin/equipment/types', body: { id: 'x-step', name: 'Aerobic step' } })
  })

  it('deleting asks first and says how many exercises stop needing the type', async () => {
    const page = open('/console/equipment')
    await settle()
    await act(async () => { rowOf(page, 'Step').querySelector('button').click() })
    await act(async () => { button(page, 'Delete').click() })
    const arg = mocks.confirm.mock.calls[0][0]
    expect(arg.title).toContain('Step')
    expect(arg.message).toContain('1')
    await act(async () => { await arg.onConfirm() })
    expect(mocks.posts).toContainEqual({ path: '/api/admin/equipment/types/delete', body: { id: 'x-step' } })
  })

  it('an admin sees the waiting proposals and resolves them', async () => {
    mocks.answers['/api/admin/equipment'] = EQ({ proposals: [{ id: 'q1', name: 'Dip bar', status: 'pending', author: 'Ana', at: Date.now(), note: 'for dips' }] })
    const page = open('/console/equipment')
    await settle()
    expect(page.textContent).toContain('Proposals waiting · 1')
    await act(async () => { button(page, 'Reject').click() })
    expect(mocks.posts).toContainEqual({ path: '/api/admin/equipment/proposals/resolve', body: { id: 'q1', action: 'reject' } })
    await act(async () => { button(page, 'Approve').click() })
    await act(async () => { button(page, 'Add').click() })
    expect(mocks.posts.at(-1).body).toMatchObject({ id: 'q1', action: 'approve', name: 'Dip bar' })
  })

  it('a professional manages types but sees no proposals, and proposes instead', async () => {
    mocks.store.user = PRO
    mocks.answers['/api/equipment/proposals'] = { proposals: [{ id: 'm1', name: 'Dip bar', status: 'pending' }] }
    const page = open('/console/equipment')
    await settle()
    expect(page.textContent).not.toContain('Proposals waiting')
    expect(button(page, 'Approve')).toBeUndefined()
    expect(page.textContent).toContain('Pending')
    expect(mocks.calls.filter(p => p === '/api/admin/users')).toEqual([])
    type(page.querySelector('input[aria-label="Equipment name"]'), 'Cable crossover')
    await act(async () => { button(page, 'Send').click() })
    await settle()
    expect(mocks.posts.find(p => p.path === '/api/equipment/proposals').body).toMatchObject({ name: 'Cable crossover' })
  })

  it('an admin has no propose form', async () => {
    const page = open('/console/equipment')
    await settle()
    expect(page.querySelector('input[aria-label="Equipment name"]')).toBeNull()
  })
})

describe('Exercises', () => {
  const rows = page => [...page.querySelectorAll('.con-exlist a')]

  it('shows the whole catalogue first page with a counter and a page of 50', async () => {
    const page = open('/console/exercises')
    await settle()
    expect(rows(page)).toHaveLength(50)
    expect(page.querySelector('.con-count').textContent).toMatch(/^[\d.,\s]+ exercises$/)
    expect(page.querySelector('.con-pager').textContent).toContain('Page 1 of')
  })

  it('no name opens the list with a digit', async () => {
    const page = open('/console/exercises')
    await settle()
    expect(rows(page).map(a => a.querySelector('.con-row-t').textContent).some(n => /^\d/.test(n))).toBe(false)
  })

  it('filters by group and gear from the URL and counts both numbers', async () => {
    const page = open('/console/exercises?bp=chest&eq=dumbbell')
    await settle()
    expect(page.querySelector('.con-count').textContent).toMatch(/exercises · 94 filtered$/)
    expect(page.querySelector('select[aria-label="Muscle group"]').value).toBe('chest')
  })

  it('pages forward and keeps the page in the URL, and a page out of range lands on the last', async () => {
    const page = open('/console/exercises?bp=chest&eq=dumbbell')
    await settle()
    await act(async () => { button(page, 'Next').click() })
    expect(where.search).toContain('p=2')
    expect(page.querySelector('.con-pager').textContent).toContain('Page 2 of 2')
    const last = open('/console/exercises?bp=chest&eq=dumbbell&p=99')
    await settle()
    expect(last.querySelector('.con-pager').textContent).toContain('Page 2 of 2')
  })

  it('repeats the pager above the list and moves focus to the count after paging', async () => {
    const page = open('/console/exercises?bp=chest&eq=dumbbell')
    await settle()
    expect(page.querySelectorAll('.con-pager')).toHaveLength(2)
    expect(page.querySelector('.con-pager.top').nextElementSibling.className).toBe('con-exlist')
    await act(async () => { button(page.querySelector('.con-pager.top'), 'Next').click() })
    expect(document.activeElement).toBe(page.querySelector('.con-count'))
  })

  it('an exercise needing an added type is found under that gear', async () => {
    const page = open('/console/exercises?eq=x-step')
    await settle()
    expect(rows(page).map(a => a.getAttribute('href'))).toEqual([expect.stringContaining('/console/exercises/0336')])
  })

  it('nothing matching shows an empty state whose button clears the filters', async () => {
    const page = open('/console/exercises?q=zzzzqx')
    await settle()
    expect(page.textContent).toContain('No exercises match.')
    await act(async () => { button(page, 'Clear filters').click() })
    expect(where.search).toBe('')
    expect(rows(page)).toHaveLength(50)
  })

  it('back from a page keeps the filters: the row link carries them', async () => {
    const page = open('/console/exercises?bp=chest&eq=dumbbell&p=2')
    await settle()
    expect(rows(page)[0].getAttribute('href')).toContain('?bp=chest&eq=dumbbell&p=2')
  })

  it('rows are links with an accessible name and a keyboard path, and nothing carries aria-pressed', async () => {
    const page = open('/console/exercises')
    await settle()
    expect(rows(page)[0].tagName).toBe('A')
    expect(rows(page)[0].textContent.length).toBeGreaterThan(2)
    expect(page.querySelectorAll('.con-exlist [aria-pressed]')).toHaveLength(0)
    expect(page.querySelectorAll('div[aria-pressed]')).toHaveLength(0)
  })

  it('each row has a thumbnail that the name already describes, so it has no text of its own', async () => {
    const page = open('/console/exercises')
    await settle()
    const imgs = [...page.querySelectorAll('.con-exlist .con-exthumb')]
    expect(imgs).toHaveLength(50)
    expect(imgs.every(i => i.getAttribute('alt') === '' && i.getAttribute('loading') === 'lazy')).toBe(true)
  })

  it('a row shows the gear this instance added to that exercise', async () => {
    const page = open('/console/exercises?eq=x-step')
    await settle()
    expect(page.querySelector('.con-exlist .con-extra').textContent).toBe('+ Step')
    const none = open('/console/exercises?bp=chest')
    await settle()
    expect(none.querySelectorAll('.con-exlist .con-extra')).toHaveLength(0)
  })

  it('a professional opens it with no /api/admin/users call', async () => {
    mocks.store.user = PRO
    const page = open('/console/exercises')
    await settle()
    expect(rows(page)).toHaveLength(50)
    expect(mocks.calls.filter(p => p === '/api/admin/users')).toEqual([])
  })
})

describe('an exercise page', () => {
  it('shows the catalogue data read-only', async () => {
    const page = open('/console/exercises/0025')
    await settle()
    expect(page.querySelector('h1').textContent).toBe('barbell bench press')
    expect(page.textContent).toContain('chest')
    expect(page.textContent).toContain('barbell')
    expect(page.textContent).toContain('can’t be changed here')
    expect(page.querySelectorAll('input, textarea, select')).toHaveLength(0)
  })

  it('an unknown id goes to the list', async () => {
    open('/console/exercises/no-such-id')
    await settle()
    expect(where.pathname).toBe('/console/exercises')
  })

  it('reloading the page opens the same exercise', async () => {
    open('/console/exercises/0025')
    await settle()
    expect(where.pathname).toBe('/console/exercises/0025')
  })

  it('ticking a need saves the whole list, and unticking the last one clears it', async () => {
    const page = open('/console/exercises/0025')
    await settle()
    await act(async () => { button(page, 'Step').click() })
    expect(mocks.posts.at(-1)).toEqual({ path: '/api/admin/equipment/needs', body: { exId: '0025', types: ['x-step'] } })
    const lunge = open('/console/exercises/0336')
    await settle()
    const chip = [...lunge.querySelectorAll('.chips button')].find(b => b.textContent === 'Step')
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    await act(async () => { chip.click() })
    expect(mocks.posts.at(-1).body).toEqual({ exId: '0336', types: [] })
  })

  it('a professional can edit needs', async () => {
    mocks.store.user = PRO
    const page = open('/console/exercises/0025')
    await settle()
    await act(async () => { button(page, 'Step').click() })
    expect(mocks.posts.at(-1).path).toBe('/api/admin/equipment/needs')
  })

  it('with no added types it says so and links to Gear', async () => {
    mocks.answers['/api/admin/equipment'] = EQ({ types: [], needs: {} })
    const page = open('/console/exercises/0025')
    await settle()
    expect(page.textContent).toContain('hasn’t added any gear types')
    expect(page.querySelector('.con-panel a[href="/console/equipment"]')).toBeTruthy()
  })
})

describe('access', () => {
  it('someone with neither mark goes home without asking the server for anything', async () => {
    mocks.store.user = { id: 'u1', name: 'Mallory' }
    open('/console/exercises')
    await settle()
    expect(where.pathname).toBe('/home')
    expect(mocks.calls).toEqual([])
  })
})

describe('the settings gear manager stays out of the console', () => {
  it('no file under views/console imports EquipmentManager', () => {
    const dir = process.cwd() + '/src/views/console/'
    const bad = readdirSync(dir).filter(f => /\.(jsx?|mjs)$/.test(f) && !f.endsWith('.test.jsx'))
      .filter(f => /EquipmentManager/.test(readFileSync(dir + f, 'utf8')))
    expect(bad).toEqual([])
  })
})
