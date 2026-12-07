// What a professional with the `training` scope reads of an athlete: a projection of the synced
// document built from a whitelist. Only what is named here leaves the server; a field the app adds
// to the state tomorrow stays out until someone adds it here on purpose (design.md D7).
//
// In: routines (name, exercises with their targets) and the latest sessions (date, exercises, the
// sets and their loads). Out, always: free-text notes, photos and videos, body measurements,
// weigh-ins (a session's `bw` too), effort ratings, prescription notes, injury notes — anything of
// the `health` scope, and anything not listed below.
//
// Pure: no database, no clock. Tolerates a document of any shape (null entries, lists that are not
// lists, numbers where strings go): what cannot be read is left out, never thrown over.

export const DEFAULT_SESSIONS = 20;
export const MAX_SESSIONS = 50;

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const list = v => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : 0));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A load row: the numbers and whether it was done, nothing else. A one-sided row keeps each side. */
function setView(s) {
  const out = {
    done: s.done === true,
    phase: s.phase === 'warmup' || s.warmup === true ? 'warmup' : 'work',
    w: num(s.w), r: num(s.r), sec: num(s.sec), min: num(s.min), speed: num(s.speed)
  };
  if (isObj(s.sides) && isObj(s.sides.L) && isObj(s.sides.R)) {
    const side = x => ({ done: x.done === true, w: num(x.w), r: num(x.r) });
    out.sides = { L: side(s.sides.L), R: side(s.sides.R) };
  }
  return out;
}

const entryView = e => ({ id: str(e.id, 80), sets: list(e.sets).map(setView) });

function routineView(r) {
  return {
    id: str(r.id, 80), name: str(r.name, 80),
    exercises: list(r.ex).map(c => {
      const out = { id: str(c.id, 80), sets: num(c.sets) || 1 };
      for (const k of ['reps', 'repsMin', 'repsMax', 'weight', 'sec', 'min', 'speed']) if (c[k] != null) out[k] = num(c[k]);
      if (typeof c.sg === 'string' || typeof c.sg === 'number') out.sg = str(String(c.sg), 20);
      return out;
    })
  };
}

function workoutView(w) {
  return {
    id: str(w.id, 80), date: w.d, name: str(w.name, 80), routineId: str(w.routineId, 80),
    durationMs: num(w.end) > num(w.start) && num(w.start) > 0 ? num(w.end) - num(w.start) : null,
    entries: list(w.entries).map(entryView)
  };
}

/**
 * `S` is the athlete's stored document (or null if it never synced); `limit` how many of the
 * latest sessions to include, newest first.
 */
export function projectTraining(S, { limit = DEFAULT_SESSIONS } = {}) {
  const doc = isObj(S) ? S : {};
  const asked = Math.floor(Number(limit));
  const n = asked >= 1 ? Math.min(MAX_SESSIONS, asked) : DEFAULT_SESSIONS;
  const routines = list(doc.routines).map(routineView);
  const workouts = list(doc.workouts)
    .filter(w => typeof w.d === 'string' && DATE.test(w.d))
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0))
    .slice(0, n)
    .map(workoutView);
  // Names of the exercises the athlete made up, only those these two lists point at: a built-in
  // exercise is named by the reader's own library, and the rest of the custom library is not shared.
  const used = new Set([...routines.flatMap(r => r.exercises), ...workouts.flatMap(w => w.entries)].map(x => x.id));
  const customExercises = list(doc.customEx).filter(c => typeof c.id === 'string' && used.has(c.id)).map(c => ({ id: str(c.id, 80), name: str(c.n ?? c.name, 80) }));
  return { unit: doc.unit === 'lb' ? 'lb' : 'kg', routines, workouts, customExercises };
}
