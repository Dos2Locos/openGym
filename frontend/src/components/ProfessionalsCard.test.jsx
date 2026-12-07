// @vitest-environment happy-dom
// Settings → Professionals: the athlete's side of B3. Accepting ticks nothing for them, offline
// sends nothing, and a throttled code shows the existing "too many attempts" wording.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ calls: [], sheets: [], toasts: [], confirm: null, me: null, fail: null, access: null }))
vi.mock('../lib/api.js', () => ({
  api: (path, init) => {
    mocks.calls.push({ path, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (init?.method === 'POST' && mocks.fail) return Promise.reject(mocks.fail)
    if (!init?.method && path.startsWith('/api/me/pro/access')) return Promise.resolve(typeof mocks.access === 'function' ? mocks.access(path) : mocks.access)
    if (!init?.method) return Promise.resolve(mocks.me)
    return Promise.resolve({ ok: true })
  }
}))
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: render => mocks.sheets.push(render) })
  const useUI = sel => (sel ? sel(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('../sheets.jsx', () => ({ confirmSheet: (...a) => mocks.confirm(...a) }))

const { default: ProfessionalsCard } = await import('./ProfessionalsCard.jsx')

const mounted = []
const settle = async () => { for (let i = 0; i < 3; i++) await act(() => new Promise(r => setTimeout(r, 0))) }
async function mount() {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host); mounted.push(root)
  act(() => root.render(<ProfessionalsCard />)); await settle()
  return host
}
const btn = (h, text) => [...h.querySelectorAll('button')].find(b => b.textContent.trim() === text)
// Mount the sheet the card asked for, apart from the card.
async function sheet(i = 0) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host); mounted.push(root)
  act(() => root.render(mocks.sheets[i](() => {}))); await settle()
  return host
}
const writes = () => mocks.calls.filter(c => c.method !== 'GET')

beforeEach(() => {
  document.body.innerHTML = ''
  Object.assign(mocks, { calls: [], sheets: [], toasts: [], confirm: vi.fn(), fail: null })
  mocks.access = { entries: [], next: null }
  mocks.me = { healthNotice: { version: 1, adult: false }, links: [
    { id: 'k1', status: 'pending', scopes: [], professional: { id: 'p1', name: 'Coach' } },
    { id: 'k2', status: 'active', scopes: ['training'], professional: { id: 'p2', name: 'Trainer' } }
  ], ended: [] }
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})
afterEach(() => { act(() => { mounted.splice(0).forEach(r => r.unmount()) }) })

describe('Settings → Professionals', () => {
  it('lists the request and the active link with what it shares', async () => {
    const h = await mount()
    expect(h.textContent).toContain('Coach asks to link with you')
    expect(h.textContent).toContain('Trainer')
    expect(h.textContent).toContain('Training')
  })

  it('accepting with nothing ticked sends an empty list of scopes', async () => {
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    const s = await sheet()
    expect([...s.querySelectorAll('[role=switch]')].every(x => x.getAttribute('aria-checked') === 'false')).toBe(true)
    await act(async () => { btn(s, 'Accept').click() }); await settle()
    expect(writes()).toEqual([{ path: '/api/me/pro/links/k1', method: 'PATCH', body: { scopes: [] } }])
  })

  it('ticking Training sends it, with no notice and no declaration', async () => {
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    const s = await sheet()
    const [training] = s.querySelectorAll('[role=switch]')
    await act(async () => { training.click() })
    expect(s.textContent).not.toContain('Sharing health data with')
    await act(async () => { btn(s, 'Accept').click() }); await settle()
    expect(writes()[0].body).toEqual({ scopes: ['training'] })
  })

  it('ticking Health shows the notice, with every tick empty; Accept waits for both, and sends the version and the declaration', async () => {
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    const s = await sheet()
    const [, health] = s.querySelectorAll('[role=switch]')
    expect(health.disabled).toBe(false)
    await act(async () => { health.click() })
    expect(s.textContent).toContain('Sharing health data with Coach')
    expect(s.textContent).toContain('does not write rehabilitation programmes')
    const boxes = [...s.querySelectorAll('[role=checkbox]')]
    expect(boxes.map(b => b.getAttribute('aria-checked'))).toEqual(['false', 'false'])
    expect(btn(s, 'Accept').disabled).toBe(true)
    await act(async () => { boxes[0].click() })
    expect(btn(s, 'Accept').disabled).toBe(true)
    await act(async () => { boxes[1].click() })
    expect(btn(s, 'Accept').disabled).toBe(false)
    await act(async () => { btn(s, 'Accept').click() }); await settle()
    expect(writes()).toEqual([{ path: '/api/me/pro/links/k1', method: 'PATCH', body: { scopes: ['health'], healthNotice: 1, adult: true } }])
  })

  it('rejecting the notice leaves the link with the other scopes: unticking Health takes the notice away', async () => {
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    const s = await sheet()
    const [training, health] = s.querySelectorAll('[role=switch]')
    await act(async () => { training.click(); health.click() })
    expect(btn(s, 'Accept').disabled).toBe(true)
    await act(async () => { health.click() })
    expect(s.textContent).not.toContain('Sharing health data with')
    await act(async () => { btn(s, 'Accept').click() }); await settle()
    expect(writes()[0].body).toEqual({ scopes: ['training'] })
  })

  it('an account that already declared being of age is not asked again', async () => {
    mocks.me.healthNotice.adult = true
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    const s = await sheet()
    await act(async () => { s.querySelectorAll('[role=switch]')[1].click() })
    expect(s.querySelectorAll('[role=checkbox]')).toHaveLength(1)
    await act(async () => { s.querySelector('[role=checkbox]').click() })
    await act(async () => { btn(s, 'Accept').click() }); await settle()
    expect(writes()[0].body).toEqual({ scopes: ['health'], healthNotice: 1 })
  })

  it('a link that shares Health under the current notice changes without the notice; one that does not asks again', async () => {
    mocks.me.links[1] = { id: 'k2', status: 'active', scopes: ['training', 'health'], healthStanding: true, professional: { id: 'p2', name: 'Trainer' } }
    let h = await mount()
    expect(h.textContent).not.toContain('waiting for your agreement')
    await act(async () => { btn(h, 'Change').click() })
    let s = await sheet()
    expect(s.textContent).not.toContain('Sharing health data with')
    await act(async () => { btn(s, 'Save').click() }); await settle()
    expect(writes()[0].body).toEqual({ scopes: ['training', 'health'] })
    // The notice changed since: the scope stays, the agreement is pending.
    document.body.innerHTML = ''; mocks.calls = []; mocks.sheets = []
    mocks.me.links[1] = { id: 'k2', status: 'active', scopes: ['training', 'health'], healthStanding: false, professional: { id: 'p2', name: 'Trainer' } }
    h = await mount()
    expect(h.textContent).toContain('Health: waiting for your agreement')
    await act(async () => { btn(h, 'Review').click() })   // the first Review is the pending request
    await act(async () => { mocks.sheets.length = 0; [...h.querySelectorAll('button')].filter(b => b.textContent === 'Review')[1].click() })
    s = await sheet(mocks.sheets.length - 1)
    expect(s.textContent).toContain('Sharing health data with Trainer')
    expect(btn(s, 'Save').disabled).toBe(true)
  })

  it('taking Health back is one button and one short confirmation, and leaves Training', async () => {
    mocks.me.links[1] = { id: 'k2', status: 'active', scopes: ['training', 'health'], healthStanding: true, professional: { id: 'p2', name: 'Trainer' } }
    const h = await mount()
    await act(async () => { btn(h, 'Stop sharing health').click() })
    const c = mocks.confirm.mock.calls[0][0]
    expect(c.title).toBe('Stop sharing health data with Trainer?')
    expect(c.message).toMatch(/very next request/)
    expect(writes()).toEqual([])
    await c.onConfirm()
    expect(writes()).toEqual([{ path: '/api/me/pro/links/k2', method: 'PATCH', body: { scopes: ['training'] } }])
    expect(mocks.toasts).toContain('Health data is no longer shared')
  })

  it('a link without Health has no stop button', async () => {
    const h = await mount()
    expect(btn(h, 'Stop sharing health')).toBeUndefined()
  })

  it('ending an active link asks first and DELETEs it', async () => {
    const h = await mount()
    await act(async () => { btn(h, 'End').click() })
    expect(mocks.confirm.mock.calls[0][0].title).toContain('Trainer')
    await mocks.confirm.mock.calls[0][0].onConfirm()
    expect(writes()).toEqual([{ path: '/api/me/pro/links/k2', method: 'DELETE', body: null }])
  })

  it('offline, nothing opens and nothing is sent', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    expect(mocks.sheets).toHaveLength(0)
    expect(mocks.toasts).toContain('This needs a connection.')
    expect(writes()).toEqual([])
  })

  it('Who has seen my data: the readings in words, newest first, more on request, and a download', async () => {
    mocks.access = path => path.includes('before=7')
      ? { entries: [{ id: 5, ts: '2026-01-01T10:00:00Z', professionalName: 'Old Pro', scope: 'training', route: 'GET /api/pro/athletes/{id}/training' }], next: null }
      : { entries: [{ id: 9, ts: '2026-02-01T10:00:00Z', professionalName: 'Trainer', scope: 'training', route: 'GET /api/pro/athletes/{id}/training' },
                    { id: 7, ts: '2026-01-15T10:00:00Z', professionalName: 'Trainer', scope: 'health', route: 'GET /api/pro/athletes/{id}/health' }], next: 7 }
    const h = await mount()
    const row = [...h.querySelectorAll('*')].find(e => e.textContent === 'Who has seen my data' && e.children.length === 0)
    await act(async () => { row.closest('button, [role=button], .lrow').click() })
    const s = await sheet(mocks.sheets.length - 1)
    expect(s.textContent).toContain('Trainer')
    expect(s.textContent).toContain('Read your routines and latest sessions')
    expect(s.textContent).toContain('Read your health data')
    expect(mocks.calls.at(-1)).toEqual({ path: '/api/me/pro/access', method: 'GET', body: null })
    await act(async () => { btn(s, 'Show more').click() }); await settle()
    expect(mocks.calls.at(-1).path).toBe('/api/me/pro/access?before=7')
    expect(s.textContent).toContain('Old Pro')
    expect(btn(s, 'Show more')).toBeUndefined()
    // The download asks the server for the file, and nothing else.
    const click = vi.fn(); const orig = document.createElement.bind(document)
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn()
    vi.spyOn(document, 'createElement').mockImplementation(tag => { const e = orig(tag); if (tag === 'a') e.click = click; return e })
    await act(async () => { btn(s, 'Download my record').click() }); await settle()
    expect(mocks.calls.at(-1).path).toBe('/api/me/pro/access/export')
    expect(click).toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('Who has seen my data: nobody yet says so, and offline it says it needs a connection', async () => {
    let h = await mount()
    const open = async host => { const row = [...host.querySelectorAll('*')].find(e => e.textContent === 'Who has seen my data' && e.children.length === 0); await act(async () => { row.closest('button, [role=button], .lrow').click() }) }
    await open(h)
    let s = await sheet(mocks.sheets.length - 1)
    expect(s.textContent).toContain('Nobody has read your data yet.')
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    mocks.calls = []
    s = await sheet(mocks.sheets.length - 1)
    expect(s.querySelector('[role=alert]').textContent).toBe('This needs a connection.')
    expect(mocks.calls).toEqual([])
  })

  it('a throttled code shows the existing wording', async () => {
    const h = await mount()
    const row = [...h.querySelectorAll('*')].find(e => e.textContent === 'Link with a code' && e.children.length === 0)
    await act(async () => { row.closest('button, [role=button], .lrow').click() })
    const s = await sheet(mocks.sheets.length - 1)
    const input = s.querySelector('input')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'ABCD')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    mocks.fail = Object.assign(new Error('x'), { status: 429, data: { retryAfter: 300 } })
    await act(async () => { btn(s, 'Link').click() }); await settle()
    expect(s.querySelector('[role=alert]').textContent).toMatch(/Too many attempts/)
  })
})
