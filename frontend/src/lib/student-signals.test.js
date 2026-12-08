import { describe, expect, it } from 'vitest'
import { compareAttention, createReadCache, dayNumber, daysBetween, healthPillState, sessionSummary, studentSignals } from './student-signals.js'

const set = (o = {}) => ({ done: true, phase: 'work', w: 50, r: 10, ...o })
const routines = [{ id: 'r1', name: 'A', exercises: [{ id: 'sq', sets: 3 }, { id: 'bp', sets: 2 }] }]
const session = (date, sets, over = {}) => ({ id: date, date, routineId: 'r1', entries: [{ id: 'sq', sets }], ...over })

describe('sessionSummary', () => {
  it('a complete session', () => {
    const w = session('2026-12-01', [set(), set(), set(), set(), set()])
    expect(sessionSummary(w, routines)).toEqual({ done: 5, planned: 5, volume: 2500, incomplete: false })
  })
  it('an incomplete one', () => {
    const w = session('2026-12-01', [set(), set(), set({ done: false })])
    expect(sessionSummary(w, routines)).toMatchObject({ done: 2, planned: 5, incomplete: true })
  })
  it('a warm-up is not a set', () => {
    const w = session('2026-12-01', [set({ phase: 'warmup', w: 20 }), set(), set(), set(), set(), set()])
    expect(sessionSummary(w, routines)).toMatchObject({ done: 5, volume: 2500, incomplete: false })
  })
  it('a set by sides counts when both are done, and adds both sides to the volume', () => {
    const side = (done, w, r) => ({ done, w, r })
    const both = set({ done: false, sides: { L: side(true, 10, 10), R: side(true, 10, 8) } })
    const half = set({ done: false, sides: { L: side(true, 10, 10), R: side(false, 10, 0) } })
    const s = sessionSummary(session('2026-12-01', [both, half]), routines)
    expect(s.done).toBe(1)
    expect(s.volume).toBe(180 + 100)
  })
  it('no routine, or one that is gone: planned unknown and never incomplete', () => {
    expect(sessionSummary(session('2026-12-01', [set()], { routineId: '' }), routines)).toMatchObject({ planned: null, incomplete: false })
    expect(sessionSummary(session('2026-12-01', [set()], { routineId: 'gone' }), routines)).toMatchObject({ planned: null, incomplete: false })
  })
  it('a timed set adds no volume', () => {
    expect(sessionSummary(session('2026-12-01', [set({ w: 0, r: 0, sec: 60 })]), routines).volume).toBe(0)
  })
  it('odd shapes do not throw', () => {
    expect(() => sessionSummary(null, null)).not.toThrow()
    expect(() => sessionSummary({ entries: [null, { sets: 'x' }, { sets: [null, 3, { sides: 'no' }] }] }, [null])).not.toThrow()
    expect(sessionSummary({}, [])).toEqual({ done: 0, planned: null, volume: 0, incomplete: false })
  })
})

describe('days', () => {
  it('counts calendar days at noon UTC, across a clock change', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2)   // spring forward in Europe
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2)   // fall back
    expect(daysBetween('2026-12-01T23:59:00Z', '2026-12-02')).toBe(1)
    expect(dayNumber('nope')).toBe(null)
    expect(daysBetween('x', '2026-12-01')).toBe(null)
  })
})

describe('studentSignals', () => {
  const today = '2026-12-08'
  const sig = (dates, over = {}) => studentSignals({ routines, workouts: dates.map(d => session(d, [set(), set(), set(), set(), set()])) }, { linkedSince: '2026-01-01T10:00:00Z', today, ...over })
  it('the seven-day window is today and the six before: the 2nd and the 8th count, the 1st does not', () => {
    expect(sig(['2026-12-02', '2026-12-08', '2026-12-01']).sessions7).toBe(2)
    expect(sig(['2026-12-02', '2026-12-08', '2026-12-01']).lastDate).toBe('2026-12-08')
  })
  it('a student with no sessions', () => {
    const s = sig([])
    expect(s).toMatchObject({ lastDate: null, daysSince: null, sessions7: 0, reason: 'never' })
  })
  it('a student just linked who has not trained does not go up', () => {
    expect(sig([], { linkedSince: '2026-12-05T10:00:00Z' }).reason).toBe(null)
    expect(sig([], { linkedSince: '2026-12-01T10:00:00Z' }).reason).toBe('never')
  })
  it('seven days without a session is inactive; six is not', () => {
    expect(sig(['2026-12-01']).reason).toBe('inactive')
    expect(sig(['2026-12-02']).reason).toBe(null)
  })
  it('the last session ending short is incomplete, an older one is not looked at', () => {
    const short = session('2026-12-07', [set()])
    const old = session('2026-12-01', [set()])
    expect(studentSignals({ routines, workouts: [old, short] }, { linkedSince: null, today }).reason).toBe('incomplete')
    expect(studentSignals({ routines, workouts: [session('2026-12-07', [set(), set(), set(), set(), set()]), old] }, { linkedSince: null, today }).reason).toBe(null)
  })
  it('an unreadable reading does not throw', () => {
    expect(() => studentSignals(null, { today })).not.toThrow()
    expect(studentSignals({ workouts: [{ date: 'x' }, null] }, { today }).lastDate).toBe(null)
  })
})

describe('compareAttention', () => {
  const row = (name, signals, state = 'ok') => ({ name, state, signals })
  const s = (reason, extra = {}) => ({ reason, daysSince: 0, linkedDays: 0, ...extra })
  const rows = [
    row('Marta', s(null)),
    row('Lucía', s('incomplete')),
    row('Javier', s('inactive', { daysSince: 12 })),
    row('Pablo', s('never', { linkedDays: 20 })),
    row('Elena', null, 'unreadable'),
    row('Ana', null, 'no-scope'),
    row('Sergio', s('inactive', { daysSince: 9 }))
  ]
  it('stalled first (longest first), then incomplete, then the rest, then the unreadable', () => {
    expect([...rows].sort(compareAttention).map(r => r.name)).toEqual(['Pablo', 'Javier', 'Sergio', 'Lucía', 'Marta', 'Ana', 'Elena'])
  })
  it('the same result whatever order the readings arrived in', () => {
    const a = [...rows].sort(compareAttention).map(r => r.name)
    for (const shuffled of [[...rows].reverse(), [rows[3], rows[0], rows[5], rows[1], rows[6], rows[2], rows[4]]]) {
      expect(shuffled.sort(compareAttention).map(r => r.name)).toEqual(a)
    }
  })
})

describe('healthPillState', () => {
  it('the four states', () => {
    expect(healthPillState({ scopes: ['training'] })).toBe('none')
    expect(healthPillState({ scopes: ['health'], healthStanding: false, readable: true })).toBe('stale')
    expect(healthPillState({ scopes: ['health'], healthStanding: true, readable: false })).toBe('unread')
    expect(healthPillState({ scopes: ['health'], healthStanding: true, readable: true })).toBe('ready')
    expect(healthPillState({})).toBe('none')
  })
})

describe('createReadCache', () => {
  const deferred = () => { let ok, no; const p = new Promise((a, b) => { ok = a; no = b }); return { p, ok, no } }
  it('does not read again inside the window, reads again after it or on refresh', async () => {
    let t = 0, calls = 0
    const c = createReadCache({ fetch: async id => { calls++; return id + calls }, now: () => t, ttl: 1000 })
    expect(await c.get('a')).toBe('a1')
    expect(await c.get('a')).toBe('a1')
    expect(c.peek('a')).toBe('a1')
    expect(await c.get('a', { refresh: true })).toBe('a2')
    t = 1500
    expect(c.peek('a')).toBe(undefined)
    expect(await c.get('a')).toBe('a3')
    c.clear()
    expect(c.peek('a')).toBe(undefined)
  })
  it('never more than three in flight, and a second ask for the same student shares the read', async () => {
    const gates = {}; let live = 0, peak = 0
    const c = createReadCache({ fetch: id => { live++; peak = Math.max(peak, live); gates[id] = deferred(); return gates[id].p.finally(() => { live-- }) } })
    const ids = ['a', 'b', 'c', 'd', 'e']
    const ps = ids.map(id => c.get(id))
    expect(c.get('a')).toBe(ps[0])
    await Promise.resolve(); await Promise.resolve()
    expect(live).toBe(3)
    for (const id of ids) { await new Promise(r => setTimeout(r, 0)); gates[id]?.ok(id.toUpperCase()) }
    for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)), ids.forEach(id => gates[id]?.ok(id.toUpperCase()))
    expect(await Promise.all(ps)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(peak).toBe(3)
  })
  it('a failure is not kept and does not stop the others', async () => {
    let calls = 0
    const c = createReadCache({ fetch: async id => { calls++; if (id === 'bad' && calls < 3) throw new Error('x'); return id } })
    const r = await Promise.allSettled([c.get('bad'), c.get('good')])
    expect(r.map(x => x.status)).toEqual(['rejected', 'fulfilled'])
    expect(c.peek('bad')).toBe(undefined)
    expect(await c.get('bad')).toBe('bad')
  })
})
