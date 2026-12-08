// What a professional reads off a student's training without opening the student: pure functions,
// no clock and no network. They take the shape GET /api/pro/athletes/{id}/training returns
// (api/pro/training.js projectTraining), so the day a server aggregate replaces that reading
// only the caller changes (openspec change console-student-roster, design D1-D3).

const DAY = 86400000
export const WEEK = 7
export const CACHE_MS = 10 * 60 * 1000
export const MAX_IN_FLIGHT = 3

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x)
const arr = v => (Array.isArray(v) ? v.filter(isObj) : [])
const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** An ISO date or datetime as a day number at noon UTC, so neither a time zone nor a clock change moves a day. null if unreadable. */
export function dayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof iso === 'string' ? iso : '')
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3], 12) / DAY) : null
}
/** Whole days from `a` to `b` (ISO dates), or null. */
export function daysBetween(a, b) {
  const x = dayNumber(a), y = dayNumber(b)
  return x == null || y == null ? null : y - x
}

const isWork = s => s.phase !== 'warmup'
// A set by sides counts when both sides are done; any other set when it is.
const setDone = s => (isObj(s.sides) ? !!(s.sides.L?.done && s.sides.R?.done) : s.done === true)
const setVolume = s => (isObj(s.sides)
  ? ['L', 'R'].reduce((t, k) => t + (s.sides[k]?.done ? n(s.sides[k].w) * n(s.sides[k].r) : 0), 0)
  : (s.done === true ? n(s.w) * n(s.r) : 0))

/**
 * One session: sets done, sets planned (the sum of `sets` of the routine it was made from, as that
 * routine is today; null when it has no routine or the routine is gone), volume and whether it
 * ended short. A warm-up is not a set. Tolerates any shape.
 */
export function sessionSummary(workout, routines) {
  const sets = arr(workout?.entries).flatMap(e => arr(e.sets)).filter(isWork)
  const done = sets.filter(setDone).length
  const volume = Math.round(sets.reduce((t, s) => t + setVolume(s), 0) * 100) / 100
  const routine = workout?.routineId ? arr(routines).find(r => r.id === workout.routineId) : null
  const planned = routine ? arr(routine.exercises).reduce((t, e) => t + (n(e.sets) || 1), 0) : null
  return { done, planned, volume, incomplete: planned != null && done < planned }
}

/**
 * The signals of one student. `training` is the reading ({ routines, workouts }), `linkedSince`
 * the ISO date of the link, `today` an ISO date (injected: no clock here).
 * reason: 'inactive' (7 days or more since the last session), 'never' (no session, linked 7 days
 * or more ago), 'incomplete' (the last session ended short), or null.
 */
export function studentSignals(training, { linkedSince, today }) {
  const workouts = arr(training?.workouts).filter(w => dayNumber(w.date) != null)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const last = workouts[0] || null
  const lastDate = last ? last.date.slice(0, 10) : null
  const daysSince = lastDate ? Math.max(0, daysBetween(lastDate, today)) : null
  const sessions7 = workouts.filter(w => { const d = daysBetween(w.date, today); return d != null && d >= 0 && d < WEEK }).length
  const lastSummary = last ? sessionSummary(last, training.routines) : null
  const linkedDays = linkedSince ? daysBetween(linkedSince, today) : null
  let reason = null
  if (last && daysSince >= WEEK) reason = 'inactive'
  else if (!last && linkedDays != null && linkedDays >= WEEK) reason = 'never'
  else if (lastSummary?.incomplete) reason = 'incomplete'
  return { lastDate, daysSince, sessions7, lastSummary, reason, linkedDays: linkedDays == null ? null : Math.max(0, linkedDays) }
}

/**
 * The order "needs attention": those who stopped (inactive, or never started), longest first;
 * then those whose last session ended short; then everyone else by name; and last those that
 * could not be read or share no training. Ties by name, so the same readings in any order give
 * the same list. A row is { name, state: 'ok' | 'no-scope' | 'unreadable' | 'loading', signals }.
 */
export function attentionGroup(row) {
  if (row.state === 'no-scope' || row.state === 'unreadable') return 3
  const r = row.signals?.reason
  if (r === 'inactive' || r === 'never') return 0
  if (r === 'incomplete') return 1
  return 2
}
const stalled = s => (s.reason === 'never' ? s.linkedDays : s.daysSince) ?? 0
export function compareAttention(a, b) {
  const ga = attentionGroup(a), gb = attentionGroup(b)
  if (ga !== gb) return ga - gb
  if (ga === 0 && stalled(b.signals) !== stalled(a.signals)) return stalled(b.signals) - stalled(a.signals)
  return String(a.name).localeCompare(String(b.name))
}

/**
 * The state of the Health pill: 'none' (the student does not share it), 'stale' (shared, but the
 * consent no longer stands), 'unread' (stands, and the console cannot read it yet) or 'ready'.
 */
export function healthPillState({ scopes, healthStanding, readable }) {
  if (!Array.isArray(scopes) || !scopes.includes('health')) return 'none'
  if (healthStanding === false) return 'stale'
  return readable ? 'ready' : 'unread'
}

/**
 * Reads of students' training, kept for a while and never more than `max` at once. Each read is an
 * entry in the student's access record, so: one per student inside the window, `refresh` to force
 * another, a failure is not kept. `fetch(id)` and `now()` are injected.
 */
export function createReadCache({ fetch, now = Date.now, ttl = CACHE_MS, max = MAX_IN_FLIGHT }) {
  const kept = new Map()      // id -> { at, value }
  const running = new Map()   // id -> promise
  const waiting = []
  let busy = 0
  const pump = () => {
    while (busy < max && waiting.length) {
      const job = waiting.shift()
      busy++
      Promise.resolve().then(() => fetch(job.id)).then(job.ok, job.no).finally(() => { busy--; pump() })
    }
  }
  const fresh = id => { const e = kept.get(id); return e && now() - e.at < ttl ? e : null }
  return {
    /** The kept reading if it is still fresh, else undefined. Never reads. */
    peek: id => fresh(id)?.value,
    get(id, { refresh = false } = {}) {
      const hit = !refresh && fresh(id)
      if (hit) return Promise.resolve(hit.value)
      if (running.has(id)) return running.get(id)
      const p = new Promise((ok, no) => { waiting.push({ id, ok, no }); pump() })
        .then(value => { kept.set(id, { at: now(), value }); return value })
        .finally(() => running.delete(id))
      running.set(id, p)
      return p
    },
    clear() { kept.clear() }
  }
}
