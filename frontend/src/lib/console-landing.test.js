import { describe, expect, it } from 'vitest'
import { startsInConsole, consoleHomeId, consoleEntryHref, consoleStartOn, consoleHomePref } from './console-landing.js'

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

describe('startsInConsole, the user setting', () => {
  it('does not open the console when the user turned it off', () => {
    expect(startsInConsole({ ...base, start: false })).toBe(false)
    expect(startsInConsole({ ...base, start: true })).toBe(true)
    expect(startsInConsole({ ...base })).toBe(true)
  })
})

describe('consoleHomeId', () => {
  it('an admin opens on the Overview and a professional on Students', () => {
    expect(consoleHomeId({ admin: true })).toBe('overview')
    expect(consoleHomeId({ professional: true })).toBe('pro-students')
  })
  it('both: automatic and an unknown value open on Students, the preference otherwise', () => {
    const both = { admin: true, professional: true }
    expect(consoleHomeId({ ...both, home: 'auto' })).toBe('pro-students')
    expect(consoleHomeId({ ...both, home: 'nonsense' })).toBe('pro-students')
    expect(consoleHomeId({ ...both })).toBe('pro-students')
    expect(consoleHomeId({ ...both, home: 'admin' })).toBe('overview')
    expect(consoleHomeId({ ...both, home: 'pro' })).toBe('pro-students')
  })
  it('a preference naming a role the account lacks falls to the role it has', () => {
    expect(consoleHomeId({ admin: true, home: 'pro' })).toBe('overview')
    expect(consoleHomeId({ professional: true, home: 'admin' })).toBe('pro-students')
  })
  it('neither role has no console', () => {
    expect(consoleHomeId({ home: 'admin' })).toBe(null)
  })
})

describe('consoleEntryHref and the settings read-back', () => {
  it('turns the choice into a route', () => {
    expect(consoleEntryHref({ admin: true }, {})).toBe('/console')
    expect(consoleEntryHref({ professional: true }, {})).toBe('/console/pro/students')
    expect(consoleEntryHref({ admin: true, professional: true }, { consoleHome: 'admin' })).toBe('/console')
    expect(consoleEntryHref({ admin: true, professional: true }, {})).toBe('/console/pro/students')
    expect(consoleEntryHref({ id: 'x' }, {})).toBe(null)
    expect(consoleEntryHref(null, {})).toBe(null)
  })
  it('reads a state saved before the settings as on and automatic, and junk as automatic', () => {
    expect(consoleStartOn({})).toBe(true)
    expect(consoleStartOn(undefined)).toBe(true)
    expect(consoleStartOn({ consoleStart: false })).toBe(false)
    expect(consoleStartOn({ consoleStart: 0 })).toBe(true)
    expect(consoleHomePref({})).toBe('auto')
    expect(consoleHomePref({ consoleHome: 'pro' })).toBe('pro')
    expect(consoleHomePref({ consoleHome: 7 })).toBe('auto')
  })
})
