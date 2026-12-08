import { describe, expect, it } from 'vitest'
import { startsInConsole } from './console-landing.js'

const base = { user: { id: 'u', admin: true }, setupDone: true, isGuest: false, pathname: '/home', landed: false }

describe('startsInConsole', () => {
  it('sends an admin, and a professional, from Home or the root', () => {
    expect(startsInConsole(base)).toBe(true)
    expect(startsInConsole({ ...base, pathname: '/' })).toBe(true)
    expect(startsInConsole({ ...base, user: { id: 'p', professional: true } })).toBe(true)
  })
  it('does it once per session: after the console, Home stays Home', () => {
    expect(startsInConsole({ ...base, landed: true })).toBe(false)
  })
  it('leaves everyone else, and every other page, alone', () => {
    expect(startsInConsole({ ...base, user: { id: 'u' } })).toBe(false)
    expect(startsInConsole({ ...base, user: null })).toBe(false)
    expect(startsInConsole({ ...base, isGuest: true })).toBe(false)
    expect(startsInConsole({ ...base, pathname: '/plan' })).toBe(false)
    expect(startsInConsole({ ...base, pathname: '/workout' })).toBe(false)
  })
  it('waits for the first setup to be through', () => {
    expect(startsInConsole({ ...base, setupDone: false })).toBe(false)
  })
})
