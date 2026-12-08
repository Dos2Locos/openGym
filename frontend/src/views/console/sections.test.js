import { describe, expect, it } from 'vitest'
import { visibleSections, homeHref, sectionOf, hasConsole } from './sections.js'

const ids = ctx => visibleSections(ctx).map(s => s.id)
const admin = { admin: true, professional: false, config: {}, audit: true }
const pro = { admin: false, professional: true, config: {}, audit: null }
const both = { ...admin, professional: true }
const nobody = { admin: false, professional: false, config: {}, audit: null }

describe('the catalogue area', () => {
  it('admin and professional both get Gear and Exercises', () => {
    for (const ctx of [admin, pro, both]) {
      expect(ids(ctx)).toContain('equipment')
      expect(ids(ctx)).toContain('exercises')
    }
  })
  it('someone with neither mark gets neither, and no console at all', () => {
    expect(ids(nobody)).toEqual([])
    expect(hasConsole(nobody)).toBe(false)
  })
  it('a professional who is not an admin sees no administration section', () => {
    expect(ids(pro)).toEqual(['equipment', 'exercises', 'pro-students', 'pro-codes'])
  })
})

describe('where each user lands', () => {
  it('a professional opens on Students, never on the catalogue', () => {
    expect(homeHref(pro)).toBe('/console/pro/students')
  })
  it('an admin opens on the overview, one who is also a professional too', () => {
    expect(homeHref(admin)).toBe('/console')
    expect(homeHref(both)).toBe('/console')
  })
  it('nobody has nowhere to land', () => {
    expect(homeHref(nobody)).toBeNull()
  })
})

describe('sectionOf', () => {
  it('a catalogue detail page belongs to Exercises, and the old equipment path to Gear', () => {
    expect(sectionOf('/console/exercises/0027').id).toBe('exercises')
    expect(sectionOf('/console/exercises').id).toBe('exercises')
    expect(sectionOf('/console/equipment').id).toBe('equipment')
  })
})
