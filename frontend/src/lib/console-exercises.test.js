import { afterEach, describe, expect, it } from 'vitest'
import { _setLangState, exerciseNameOnly, exerciseNameFor } from './i18n-core.js'
import { CATALOGUE } from './exercises.js'
import { sortKey, listExercises, paginate, usageByEquipment, PAGE_SIZE } from './console-exercises.js'

const ex = (id, n, extra = {}) => ({ id, n, bp: 'chest', eq: 'barbell', ...extra })
const names = list => list.map(e => e.n)
const own = e => e.n

describe('sortKey', () => {
  it('ignores digits, signs and spaces before the first letter', () => {
    expect(sortKey('1 2 con palo')).toBe('con palo')
    expect(sortKey('3 leg dog pose')).toBe('leg dog pose')
    expect(sortKey('(Banded) row')).toBe('banded) row')
  })
  it('ignores accents and case', () => {
    expect(sortKey('Élévation')).toBe('elevation')
    expect(sortKey('Ñandú')).toBe('nandu')
  })
  it('sorts by the first letter of a non-Latin name', () => {
    expect(sortKey('2 ベンチプレス')).toBe('ベンチプレス')
  })
  it('a name with no letter keeps its own key, an empty name is empty', () => {
    expect(sortKey('123')).toBe('123')
    expect(sortKey('')).toBe('')
    expect(sortKey(null)).toBe('')
  })
})

describe('listExercises', () => {
  const all = [ex('1', '3 leg dog pose'), ex('2', '1 2 con palo'), ex('3', 'Zercher squat', { bp: 'upper legs' }),
    ex('4', 'bench press', { eq: 'dumbbell' }), ex('5', 'Arnold press', { bp: 'shoulders', eq: 'dumbbell' })]
  it('no name opens the list with a number', () => {
    expect(names(listExercises({ exercises: all, nameOf: own, locale: 'en' }))).toEqual(
      ['Arnold press', 'bench press', '1 2 con palo', '3 leg dog pose', 'Zercher squat'])
  })
  it('a combined filter keeps only what meets both', () => {
    const r = listExercises({ exercises: all, nameOf: own, bp: 'shoulders', eq: 'dumbbell', locale: 'en' })
    expect(names(r)).toEqual(['Arnold press'])
  })
  it('the muscle group alone and the equipment alone filter', () => {
    expect(listExercises({ exercises: all, nameOf: own, bp: 'upper legs', locale: 'en' })).toHaveLength(1)
    expect(listExercises({ exercises: all, nameOf: own, eq: 'dumbbell', locale: 'en' })).toHaveLength(2)
  })
  it('the text matches the shown name and the original English one', () => {
    _setLangState('es', {}, null, { 4: 'press de banca con mancuernas' })
    expect(names(listExercises({ exercises: all, query: 'banca', locale: 'es' }))).toEqual(['bench press'])
    expect(names(listExercises({ exercises: all, query: 'bench', locale: 'es' }))).toEqual(['bench press'])
  })
  it('every word has to be in the exercise: a looser match does not get in', () => {
    // The first version matched any letters in order, so "sentadilla" returned a sixth of the catalogue.
    const r = listExercises({ exercises: CATALOGUE, query: 'curl', locale: 'en' })
    expect(r.length).toBeGreaterThan(20)
    expect(r.slice(0, 50).every(e => /curl/i.test(e.n))).toBe(true)
  })
  it('a typed word ranks the exercises named by it ahead of the rest', () => {
    const r = listExercises({ exercises: CATALOGUE, query: 'squat', locale: 'en' })
    expect(r.slice(0, 20).every(e => /squat/i.test(e.n))).toBe(true)
    expect(r.length).toBeLessThan(CATALOGUE.length / 4)
  })
  it('with no text the list is by name, with text it is by relevance', () => {
    const none = listExercises({ exercises: CATALOGUE, locale: 'en' })
    expect(none).toHaveLength(CATALOGUE.length)
    const found = listExercises({ exercises: CATALOGUE, query: 'bench press', locale: 'en' })
    expect(found[0].n).toMatch(/bench press/)
    expect(names(found)).not.toEqual([...names(found)].sort())
  })
  it('an exercise needing an instance type is found by that equipment', () => {
    const inst = { types: [{ id: 'x-step', name: 'Step' }], needs: { 3: ['x-step'] } }
    expect(names(listExercises({ exercises: all, nameOf: own, eq: 'x-step', inst, locale: 'en' }))).toEqual(['Zercher squat'])
  })
  it('an impossible filter gives an empty list', () => {
    expect(listExercises({ exercises: all, nameOf: own, query: 'zzzzqx', locale: 'en' })).toEqual([])
  })
  it('an unknown locale falls back instead of throwing', () => {
    expect(listExercises({ exercises: all, nameOf: own, locale: 'not a locale' })).toHaveLength(5)
  })
})

describe('one name per row', () => {
  afterEach(() => _setLangState('en', {}, null, null))
  const ex = { id: '4', n: 'bench press', bp: 'chest', eq: 'dumbbell' }
  it('exerciseNameOnly never carries the English original in brackets', () => {
    _setLangState('es', {}, null, { 4: 'press de banca' }, true, false)
    expect(exerciseNameFor(ex)).toContain('(bench press)')
    expect(exerciseNameOnly(ex)).toBe('press de banca')
  })
  it('an exercise with no translation keeps its English name, without brackets', () => {
    _setLangState('es', {}, null, {}, true, false)
    expect(exerciseNameOnly(ex)).toBe('bench press')
  })
  it('with English names only it is the English title', () => {
    _setLangState('es', {}, null, { 4: 'press de banca' }, true, true)
    expect(exerciseNameOnly(ex)).toBe('bench press')
  })
})

describe('paginate', () => {
  const list = Array.from({ length: 120 }, (_, i) => i)
  it('first and last page', () => {
    expect(paginate(list, 1)).toMatchObject({ page: 1, pages: 3, total: 120 })
    expect(paginate(list, 1).rows).toHaveLength(PAGE_SIZE)
    expect(paginate(list, 3).rows).toEqual(list.slice(100))
  })
  it('a page out of range becomes the nearest one', () => {
    expect(paginate(list, 99).page).toBe(3)
    expect(paginate(list, 0).page).toBe(1)
    expect(paginate(list, 'x').page).toBe(1)
  })
  it('an empty list is one empty page', () => {
    expect(paginate([], 4)).toEqual({ rows: [], page: 1, pages: 1, total: 0 })
  })
  it('an exact multiple of the size has no extra page', () => {
    expect(paginate(Array.from({ length: 100 }, (_, i) => i), 2).pages).toBe(2)
  })
})

describe('usageByEquipment', () => {
  const list = [ex('1', 'barbell curl'), ex('2', 'dumbbell bench press', { eq: 'dumbbell' }), ex('3', 'dumbbell lunge', { eq: 'dumbbell' })]
  it('counts the exercise own equipment', () => {
    const u = usageByEquipment(list, null)
    expect(u.barbell).toBe(1)
    expect(u.dumbbell).toBe(2)
  })
  it('counts an accessory its name implies', () => {
    expect(usageByEquipment(list, null).bench).toBe(1)
  })
  it('counts an instance type an exercise needs, ignoring one that no longer exists', () => {
    const inst = { types: [{ id: 'x-step', name: 'Step' }], needs: { 3: ['x-step', 'x-gone'] } }
    const u = usageByEquipment(list, inst)
    expect(u['x-step']).toBe(1)
    expect(u['x-gone']).toBeUndefined()
  })
})
