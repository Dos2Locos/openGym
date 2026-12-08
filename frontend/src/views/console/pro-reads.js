import { api } from '../../lib/api.js'
import { createReadCache } from '../../lib/student-signals.js'

// One cache of students' training readings for the console session of one professional. Every
// reading is an entry in that student's access record, so the list and the student page share it
// (a page opened from the list inside the window reads nothing new) and signing out, which changes
// the user, starts it empty. See openspec change console-student-roster, design D2.
let cache = null
let owner = null
export function readsFor(userId) {
  if (!cache || owner !== userId) {
    cache = createReadCache({ fetch: id => api('/api/pro/athletes/' + encodeURIComponent(id) + '/training') })
    owner = userId
  }
  return cache
}

/** Whether the console can read a student's health (it cannot yet: openspec change pro-health-read turns this on). */
export const HEALTH_READABLE = false

/** Forget every kept reading (tests, and nothing else: a user change already starts a new cache). */
export const resetReads = () => { cache = null; owner = null }
