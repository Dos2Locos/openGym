// @vitest-environment happy-dom
// Settings → Professionals: the athlete's side of B3. Accepting ticks nothing for them, offline
// sends nothing, and a throttled code shows the existing "too many attempts" wording.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ calls: [], sheets: [], toasts: [], confirm: null, me: null, fail: null }))
vi.mock('../lib/api.js', () => ({
  api: (path, init) => {
    mocks.calls.push({ path, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (init?.method === 'POST' && mocks.fail) return Promise.reject(mocks.fail)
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
  mocks.me = { links: [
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

  it('ticking Training sends it, and the health scope cannot be ticked', async () => {
    const h = await mount()
    await act(async () => { btn(h, 'Review').click() })
    const s = await sheet()
    const [training, health] = s.querySelectorAll('[role=switch]')
    expect(health.disabled).toBe(true)
    await act(async () => { training.click() })
    await act(async () => { btn(s, 'Accept').click() }); await settle()
    expect(writes()[0].body).toEqual({ scopes: ['training'] })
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
