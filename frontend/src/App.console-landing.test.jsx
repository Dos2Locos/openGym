// @vitest-environment happy-dom
// An admin or a professional who opens the app lands in the console (App.jsx), and the app mounts
// with no error on the way: a missing constant there left the screen black.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, vi, expect, beforeEach } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'
vi.mock('./lib/api.js', async o => ({ ...(await o()), api: vi.fn(() => Promise.resolve({ users: [], audit: false })), beacon: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
beforeEach(() => sessionStorage.clear())
const mount = async (user, over = {}) => {
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), ...over }, user, ready: true })
  window.location.hash = '#/home'
  const host = document.createElement('div'); document.body.appendChild(host)
  await act(async () => { createRoot(host).render(<App />) })
  for (let i = 0; i < 60; i++) await act(async () => { await new Promise(r => setTimeout(r, 20)) })
  return window.location.hash
}
const BOTH = { id: 'u', name: 'Cesar', admin: true, professional: true }

it('an admin who is also a professional opens on Students, or on the Overview when they chose it', async () => {
  expect(await mount(BOTH)).toBe('#/console/pro/students')
  sessionStorage.clear()
  expect(await mount(BOTH, { consoleHome: 'admin' })).toBe('#/console')
})
it('a professional opens on Students and an admin on the Overview', async () => {
  expect(await mount({ id: 'p', name: 'P', professional: true })).toBe('#/console/pro/students')
  sessionStorage.clear()
  expect(await mount({ id: 'a', name: 'A', admin: true })).toBe('#/console')
})
it('turning the start off keeps the app on Home', async () => {
  expect(await mount(BOTH, { consoleStart: false })).toBe('#/home')
})

it('an admin opening Home is sent to the console, once, with no error', async () => {
  const errs = []
  const orig = console.error; console.error = (...a) => { errs.push(String(a[0]).slice(0, 300)); }
  window.addEventListener('error', e => errs.push('window: ' + e.message))
  window.addEventListener('unhandledrejection', e => errs.push('rej: ' + e.reason))
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: { id: 'u', name: 'Cesar', admin: true, professional: true }, ready: true })
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), consoleHome: 'admin' } })
  window.location.hash = '#/home'
  const host = document.createElement('div'); document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => { root.render(<App />) })
  for (let i = 0; i < 100; i++) await act(async () => { await new Promise(r => setTimeout(r, 20)) })
  console.error = orig
  expect(errs.filter(e => /not defined|is not|Cannot|window:|rej:/.test(e))).toEqual([])
  expect(window.location.hash).toBe('#/console')
  expect(document.body.textContent).toContain('Overview')
  // Back to the app: Home stays Home for the rest of the session.
  await act(async () => { window.location.hash = '#/home'; window.dispatchEvent(new HashChangeEvent('hashchange')) })
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise(r => setTimeout(r, 20)) })
  expect(window.location.hash).toBe('#/home')
})
