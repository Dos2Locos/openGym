// @vitest-environment happy-dom
// The professional's Students: the signals of the list, their order, the audited reads behind them,
// the student page, the Health states and the pending requests (openspec change console-student-roster).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _setLangState } from '../../lib/i18n-core.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  answers: {}, calls: [], writes: [], confirm: null, toasts: [],
  store: { user: { id: 'p1', name: 'Laura', professional: true }, config: {}, guest: false }
}))
vi.mock('../../lib/api.js', () => ({
  api: (path, init) => {
    mocks.calls.push(path)
    if (init?.method) mocks.writes.push({ method: init.method, path })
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

const { default: ConsoleRoutes } = await import('./ConsoleRoutes.jsx')
const { resetReads } = await import('./pro-reads.js')
const { todayISO } = await import('../../lib/format.js')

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
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await act(() => new Promise(r => setTimeout(r, 0))) }
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const names = host => [...host.querySelector('.con-table').querySelectorAll('tbody tr')].map(tr => tr.querySelector('td.primary span')?.textContent)
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})

const ago = n => { const d = new Date(todayISO() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }
const set = (o = {}) => ({ done: true, phase: 'work', w: 50, r: 8, ...o })
const ROUTINES = [{ id: 'r1', name: 'Push', exercises: [{ id: '1000', sets: 3 }, { id: 'mine', sets: 2 }] }]
const session = (date, sets) => ({ id: 'w' + date, date, name: 'Push', routineId: 'r1', entries: [{ id: '1000', sets }] })
const reading = workouts => ({ unit: 'kg', routines: ROUTINES, workouts, customExercises: [{ id: 'mine', name: 'Cable thing' }] })
const full = d => session(d, [set(), set(), set(), set(), set()])
const link = (id, name, scopes, extra = {}) => ({ linkId: 'k-' + id, status: 'active', athlete: { id, name }, scopes, since: '2026-01-01T10:00:00Z', ...extra })

const ATHLETES = {
  athletes: [
    link('u3', 'Marta', ['training']),
    link('u1', 'Lucía', ['training', 'health'], { healthStanding: true }),
    link('u2', 'Javier', ['training']),
    link('u4', 'Pablo', ['health'], { healthStanding: false }),
    link('u5', 'Elena', ['training'])
  ],
  pending: [{ linkId: 'k-u6', status: 'pending', athlete: { id: 'u6', name: 'Sergio' }, requestedBy: 'admin', since: '2026-12-01T10:00:00Z' }]
}
const trainingCalls = () => mocks.calls.filter(p => p.includes('/training'))

beforeEach(() => {
  document.body.innerHTML = ''
  where = null
  resetReads()
  mocks.calls.length = 0; mocks.writes.length = 0; mocks.toasts.length = 0
  mocks.confirm = vi.fn()
  mocks.store = { user: { id: 'p1', name: 'Laura', professional: true }, config: {}, guest: false }
  mocks.answers = {
    '/api/pro/athletes': ATHLETES,
    '/api/pro/athletes/u1/training': reading([session(ago(1), [set(), set()])]),            // 2/5: incomplete
    '/api/pro/athletes/u2/training': reading([full(ago(9))]),                                // 9 days ago
    '/api/pro/athletes/u3/training': reading([full(ago(1)), full(ago(3))]),                  // fine
    '/api/pro/athletes/u5/training': Object.assign(new Error('forbidden'), { status: 403 })  // withdrew the scope
  }
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }); _setLangState('en', {}, null, null) })

describe('the students list', () => {
  it('shows the signals, orders by needing attention and says why', async () => {
    const page = open('/console/pro/students')
    await settle()
    expect(names(page)).toEqual(['Javier', 'Lucía', 'Marta', 'Elena', 'Pablo'])
    const row = n => [...page.querySelectorAll('.con-table tbody tr')].find(tr => tr.querySelector('td.primary span')?.textContent === n)
    expect(row('Javier').textContent).toContain('9 days without training')
    expect(row('Lucía').textContent).toContain('Last session incomplete')
    expect(row('Lucía').textContent).toContain('Incomplete')
    expect(row('Marta').textContent).not.toMatch(/without training|incomplete/i)
    expect(row('Marta').querySelector('td[data-label="Sessions in 7 days"]').textContent).toBe('2')
    expect(row('Pablo').textContent).toContain('Does not share their training')
    expect(row('Elena').textContent).toContain('Could not be read')
    // The failure of one row leaves the others alone.
    expect(row('Lucía').querySelector('td[data-label="Sessions in 7 days"]').textContent).toBe('1')
  })

  it('reads only who shares training, once each, and says it is entered in the access record', async () => {
    const page = open('/console/pro/students')
    await settle()
    expect(trainingCalls().sort()).toEqual(['/api/pro/athletes/u1/training', '/api/pro/athletes/u2/training', '/api/pro/athletes/u3/training', '/api/pro/athletes/u5/training'])
    expect(page.textContent).toContain('Every reading is entered in the student’s access record.')
  })

  it('searching and sorting read nothing, and the order lives in the URL', async () => {
    const page = open('/console/pro/students')
    await settle()
    const before = mocks.calls.length
    await type(page.querySelector('input'), 'lu')
    expect(names(page)).toEqual(['Lucía'])
    await type(page.querySelector('input'), '')
    const sel = page.querySelector('select[aria-label="Sort by"]')
    await act(async () => { sel.value = 'name'; sel.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(names(page)).toEqual(['Elena', 'Javier', 'Lucía', 'Marta', 'Pablo'])
    expect(where.search).toContain('s=name')
    expect(mocks.calls.length).toBe(before)
    const again = open('/console/pro/students?s=name')
    await settle()
    expect(names(again)).toEqual(['Elena', 'Javier', 'Lucía', 'Marta', 'Pablo'])
  })

  it('the second opening inside the window uses the kept readings; Refresh reads each student again', async () => {
    mocks.answers['/api/pro/athletes/u5/training'] = reading([full(ago(2))])
    open('/console/pro/students')
    await settle()
    expect(trainingCalls()).toHaveLength(4)
    const page = open('/console/pro/students')
    await settle()
    expect(trainingCalls()).toHaveLength(4)
    await act(async () => { button(page, 'Refresh').click() })
    await settle()
    expect(trainingCalls()).toHaveLength(8)
  })

  it('a reading that failed is tried again on the next opening, the ones that worked are not', async () => {
    open('/console/pro/students')
    await settle()
    open('/console/pro/students')
    await settle()
    expect(trainingCalls().filter(p => p.includes('/u5/'))).toHaveLength(2)
    expect(trainingCalls().filter(p => p.includes('/u1/'))).toHaveLength(1)
  })

  it('a student with no sessions and one just linked', async () => {
    mocks.answers['/api/pro/athletes'] = { athletes: [
      link('u7', 'Nuria', ['training'], { since: '2026-01-01T00:00:00Z' }),
      link('u8', 'Óscar', ['training'], { since: new Date().toISOString() })
    ], pending: [] }
    mocks.answers['/api/pro/athletes/u7/training'] = reading([])
    mocks.answers['/api/pro/athletes/u8/training'] = reading([])
    const page = open('/console/pro/students')
    await settle()
    expect(names(page)).toEqual(['Nuria', 'Óscar'])
    const row = n => [...page.querySelectorAll('.con-table tbody tr')].find(tr => tr.querySelector('td.primary span')?.textContent === n)
    expect(row('Nuria').textContent).toContain('Has not trained since linking')
    expect(row('Nuria').textContent).toContain('No sessions')
    expect(row('Óscar').textContent).not.toContain('Has not trained since linking')
  })

  it('says "students", never "athletes", on the page', async () => {
    const page = open('/console/pro/students')
    await settle()
    expect(page.textContent).not.toMatch(/athlete/i)
  })
})

describe('Health states', () => {
  it('shared without a reader, and expired', async () => {
    const page = open('/console/pro/students')
    await settle()
    const row = n => [...page.querySelectorAll('.con-table tbody tr')].find(tr => tr.querySelector('td.primary span')?.textContent === n)
    expect(row('Lucía').textContent).toContain('Health shared · not readable yet')
    expect(row('Pablo').textContent).toContain('Health consent expired')
    expect(row('Marta').textContent).not.toMatch(/Health/)
    expect(mocks.calls.some(p => /health/.test(p))).toBe(false)
  })
})

describe('pending requests', () => {
  it('lists the pending apart, with who asked, and not among the students', async () => {
    const page = open('/console/pro/students')
    await settle()
    expect(names(page)).not.toContain('Sergio')
    const pending = page.querySelector('.con-pending')
    expect(pending.textContent).toContain('Sergio')
    expect(pending.textContent).toContain('Asked by the administrator')
    expect(mocks.calls.filter(p => p.includes('u6'))).toEqual([])
  })

  it('cancelling names the account, withdraws it and reloads', async () => {
    const page = open('/console/pro/students')
    await settle()
    mocks.answers['/api/pro/links/k-u6'] = { ok: true }
    await act(async () => { button(page.querySelector('.con-pending'), 'Cancel request').click() })
    const sheet = mocks.confirm.mock.calls[0][0]
    expect(sheet.title).toContain('Sergio')
    mocks.answers['/api/pro/athletes'] = { athletes: ATHLETES.athletes, pending: [] }
    await act(async () => { await sheet.onConfirm() })
    await settle()
    expect(mocks.writes).toEqual([{ method: 'DELETE', path: '/api/pro/links/k-u6?pending=1' }])
    expect(page.querySelector('.con-pending')).toBe(null)
  })

  it('a 404 on cancelling means the link changed: a notice and a reload', async () => {
    const page = open('/console/pro/students')
    await settle()
    mocks.answers['/api/pro/links/k-u6'] = Object.assign(new Error('no such link'), { status: 404 })
    await act(async () => { button(page.querySelector('.con-pending'), 'Cancel request').click() })
    const before = mocks.calls.filter(p => p === '/api/pro/athletes').length
    await act(async () => { await mocks.confirm.mock.calls[0][0].onConfirm() })
    await settle()
    expect(mocks.toasts.at(-1)).toContain('changed')
    expect(mocks.calls.filter(p => p === '/api/pro/athletes').length).toBe(before + 1)
  })

  it('a portfolio with only pending shows them and the no-students message', async () => {
    mocks.answers['/api/pro/athletes'] = { athletes: [], pending: ATHLETES.pending }
    const page = open('/console/pro/students')
    await settle()
    expect(page.textContent).toContain('No students yet')
    expect(page.querySelector('.con-pending').textContent).toContain('Sergio')
  })
})

describe('the student page', () => {
  it('opened from the list inside the window, reads nothing new; and asks for the list once', async () => {
    open('/console/pro/students')
    await settle()
    const reads = trainingCalls().length
    const page = open('/console/pro/students/u1')
    await settle()
    expect(trainingCalls()).toHaveLength(reads)
    expect(page.textContent).toContain('Push')
  })

  it('a direct URL asks for the list once and reads the student once', async () => {
    open('/console/pro/students/u1')
    await settle()
    expect(mocks.calls.filter(p => p === '/api/pro/athletes')).toHaveLength(1)
    expect(trainingCalls()).toHaveLength(1)
  })

  it('names exercises in the console language, the student\'s own by their name, and an unknown one as unknown', async () => {
    _setLangState('es', {}, null, { 1000: 'elevación de gemelos a una pierna' }, false, false)
    mocks.answers['/api/pro/athletes/u1/training'] = {
      unit: 'kg', routines: [{ id: 'r1', name: 'Push', exercises: [{ id: '1000', sets: 3 }, { id: 'mine', sets: 1 }, { id: 'zzz', sets: 1 }] }],
      workouts: [{ id: 'w1', date: ago(1), name: 'Push', routineId: 'r1', entries: [{ id: '1000', sets: [set()] }, { id: 'mine', sets: [set()] }] }],
      customExercises: [{ id: 'mine', name: 'Cable thing' }]
    }
    const page = open('/console/pro/students/u1')
    await settle()
    expect(page.textContent.toLowerCase()).toContain('elevación de gemelos a una pierna')
    expect(page.textContent.toLowerCase()).not.toContain('band single leg reverse calf raise')
    expect(page.textContent).toContain('Cable thing')
    expect(page.textContent).toContain('Unknown exercise')
  })

  it('sessions are native disclosures with a visible chevron, a summary and an incomplete mark', async () => {
    mocks.answers['/api/pro/athletes/u1/training'] = reading([session(ago(1), [set(), set(), set(), set(), set()]), session(ago(2), [set(), set()])])
    const page = open('/console/pro/students/u1')
    await settle()
    const items = [...page.querySelectorAll('details.con-sessions')]
    expect(items).toHaveLength(2)
    expect(items.every(d => d.querySelector('summary .chev'))).toBe(true)
    expect(items[0].querySelector('summary').textContent).toContain('5/5 sets')
    expect(items[0].querySelector('summary').textContent).toMatch(/2[,.]?000 kg/)
    expect(items[0].querySelector('summary').textContent).not.toContain('Incomplete')
    expect(items[1].querySelector('summary').textContent).toContain('2/5 sets')
    expect(items[1].querySelector('summary').textContent).toContain('Incomplete')
    expect(items[0].open).toBe(false)
  })

  it('Health: a notice and no tab, whatever the state', async () => {
    const page = open('/console/pro/students/u1')
    await settle()
    expect(page.textContent).toContain('Health shared · not readable yet')
    expect([...page.querySelectorAll('[role="tab"]')].map(t => t.textContent)).toEqual(['Training'])
    const expired = open('/console/pro/students/u4')
    await settle()
    expect(expired.textContent).toContain('Health consent expired')
    expect(mocks.calls.some(p => /health/.test(p))).toBe(false)
  })
})
