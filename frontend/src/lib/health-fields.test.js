// @vitest-environment happy-dom
// The catalogue of health data (api/coach/core/health-fields.js, X1): what it names, what the two
// functions do, and, the part that keeps it from going stale, that the known shape of the state
// has no field that sounds like health and is missing from it.
import { describe, expect, it } from 'vitest'
import { HEALTH_FIELDS, isHealthField, stripHealth } from '../../../api/coach/core/health-fields.js'
import { DEF } from '../store/useStore.js'

describe('isHealthField', () => {
  it('names the Coach profile limitations', () => {
    expect(isHealthField('coach.profile.limitations')).toBe(true)
    expect(isHealthField('coach.profile.goal')).toBe(false)
  })
  it('counts a day-note tag only when it says injured', () => {
    expect(isHealthField('dayNotes.2026-10-08.tag', 'injured')).toBe(true)
    expect(isHealthField('dayNotes.2026-10-08.tag', 'sick')).toBe(false)
    expect(isHealthField('dayNotes.2026-10-08.tag')).toBe(false)
    expect(isHealthField('dayNotes.2026-10-08.text', 'injured')).toBe(false)
  })
  it('does not match a longer or shorter path, or junk', () => {
    expect(isHealthField('coach.profile.limitations.x')).toBe(false)
    expect(isHealthField('coach.profile')).toBe(false)
    expect(isHealthField('')).toBe(false)
    expect(isHealthField(null)).toBe(false)
    expect(isHealthField(42)).toBe(false)
  })
  it('is frozen, so a caller cannot widen it', () => {
    expect(Object.isFrozen(HEALTH_FIELDS)).toBe(true)
    expect(() => { HEALTH_FIELDS.push({}) }).toThrow()
  })
})

describe('stripHealth', () => {
  const S = {
    unit: 'kg',
    coach: { consent: { agreedAt: 1 }, profile: { goal: 'strength', limitations: 'left knee' } },
    dayNotes: {
      '2026-10-08': { tag: 'injured', text: 'Ankle', _ts: 5 },
      '2026-10-09': { tag: 'sick', text: 'Flu', _ts: 6 },
      '2026-10-10': { _ts: 7 }
    }
  }
  it('removes the limitations and the injured tag and keeps the rest', () => {
    const out = stripHealth(S)
    expect(out.coach.profile).toEqual({ goal: 'strength' })
    expect(out.coach.consent).toEqual({ agreedAt: 1 })
    expect(out.dayNotes['2026-10-08']).toEqual({ text: 'Ankle', _ts: 5 })
    expect(out.dayNotes['2026-10-09']).toEqual({ tag: 'sick', text: 'Flu', _ts: 6 })
    expect(out.dayNotes['2026-10-10']).toEqual({ _ts: 7 })
    expect(out.unit).toBe('kg')
  })
  it('does not touch its input', () => {
    const before = JSON.stringify(S)
    stripHealth(S)
    expect(JSON.stringify(S)).toBe(before)
  })
  it('copes with a state that has none of it, or is not an object', () => {
    expect(stripHealth({ unit: 'lb' })).toEqual({ unit: 'lb' })
    expect(stripHealth({ coach: null, dayNotes: [] })).toEqual({ coach: null, dayNotes: [] })
    expect(stripHealth(null)).toBe(null)
    expect(stripHealth('x')).toBe('x')
  })
})

// ---- coherence with the shape of the state (tasks 1.2) -----------------------------------------
// Walks every key the app's default state declares, plus the nested shapes that default leaves
// empty (a profile, a day note, a workout entry), and fails on a name that sounds like health and
// is not in the catalogue. Declaring a health field is meant to stop depending on someone
// remembering: add the field to the state, and this test asks where it is in the catalogue.
const SOUNDS_LIKE_HEALTH = /pain|ache|sore|injur|limitation|rehab|physio|therap|diagnos|symptom|medic|illness|disease|condition|pregnan|\brom\b|range.?of.?motion|mobility|health/i

// The nested shapes DEF leaves empty, from their own modules: the Coach intake (api/coach/core/
// payload.js cleanProfile), a day note (lib/day-notes.js), a logged session and its sets.
const NESTED = {
  coach: { consent: { agreedAt: 0, version: 0 }, profile: { goal: '', experience: '', daysPerWeek: 0, preferredDays: [], sessionMin: 0, equipment: [], limitations: '', likes: '', dislikes: '', notes: '' } },
  dayNotes: { '2026-01-01': { tag: '', text: '', _ts: 0 } },
  workouts: [{ id: '', d: '', name: '', routineId: '', start: 0, end: 0, bw: 0, note: '', entries: [{ id: '', note: '', sets: [{ done: true, w: 0, r: 0, rir: 0, rpe: 0, warmup: false }] }] }]
}

function walk(node, path, out) {
  if (Array.isArray(node)) { node.forEach(n => walk(n, path, out)); return }
  if (!node || typeof node !== 'object') return
  for (const [k, v] of Object.entries(node)) {
    const p = path ? `${path}.${k}` : k
    out.push(p)
    walk(v, p, out)
  }
}
// A day-note tag is health data only when it says injured, so it is declared with that value.
const declared = p => isHealthField(p, p.endsWith('.tag') ? 'injured' : undefined)
const sounds = paths => paths.filter(p => SOUNDS_LIKE_HEALTH.test(p.split('.').pop())).filter(p => !declared(p))

describe('the catalogue against the state', () => {
  const paths = []
  walk(DEF, '', paths)
  walk(NESTED, '', paths)

  it('knows a field that sounds like health only if the catalogue declares it', () => {
    expect(sounds(paths), 'declare these in api/coach/core/health-fields.js, or rename them').toEqual([])
  })

  it('is not vacuous: it sees the declared fields, and a field called pain would fail it', () => {
    expect(paths).toContain('coach.profile.limitations')
    const withPain = []
    walk({ ...NESTED, workouts: [{ entries: [{ sets: [{ pain: 3 }] }] }] }, '', withPain)
    expect(sounds(withPain)).toEqual(['workouts.entries.sets.pain'])
  })

  it('every declared field is one the state really has', () => {
    for (const f of HEALTH_FIELDS) expect(paths, f.path).toContain(f.path.replace('*', '2026-01-01'))
  })
})
