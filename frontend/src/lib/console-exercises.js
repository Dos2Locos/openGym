import { CATALOGUE, searchExercises } from './exercises.js'
import { exerciseNameOnly, getLang } from './i18n-core.js'
import { needsOf } from './equipment.js'

// What the console's Exercises section shows and in which order (views/console/Exercises.jsx):
// pure, so the order, the filters and the page numbers are checked by tests and not by clicking.
// The first version of this list sorted by the English name and showed "1 2 con palo" first.

export const PAGE_SIZE = 50

// Only the Latin combining accents go: stripping every mark would turn the Japanese ベ into ヘ.
const strip = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]+/g, '').normalize('NFC').toLowerCase()

/**
 * The key a name sorts by: accents gone, and whatever comes before the first letter (digits,
 * signs, spaces) ignored, so "3 leg dog pose" sorts under L. A name with no letter at all keeps
 * its whole self as the key.
 */
export function sortKey(name) {
  const s = strip(name).trim()
  const i = s.search(/\p{L}/u)
  return i < 0 ? s : s.slice(i)
}

/** Does this exercise need the equipment `eq` (its own, an accessory its name implies, or what the instance adds)? */
export const needsEquipment = (ex, eq, inst) => ex.eq === eq || needsOf(ex, inst).includes(eq)

/**
 * The catalogue as the section lists it: filtered by muscle group (`bp`) and equipment (`eq`),
 * then, with a `query`, by the app's own search (every word has to be in the exercise, the
 * shown name and the English one both count, typos only where nothing matches exactly) and in
 * its order of relevance; with no query, ordered by the shown name with the language's own
 * collation.
 */
export function listExercises({
  exercises = CATALOGUE, nameOf = exerciseNameOnly, query = '', bp = '', eq = '', inst = null, locale = getLang()
} = {}) {
  const base = exercises.filter(ex => (!bp || ex.bp === bp) && (!eq || needsEquipment(ex, eq, inst)))
  if (String(query || '').trim()) return searchExercises(base, query)
  let collator
  try { collator = new Intl.Collator(locale) } catch { collator = new Intl.Collator('en') }
  const keyed = base.map(ex => ({ ex, key: sortKey(nameOf(ex)) }))
  keyed.sort((a, b) => collator.compare(a.key, b.key) || (a.ex.id < b.ex.id ? -1 : a.ex.id > b.ex.id ? 1 : 0))
  return keyed.map(x => x.ex)
}

/** One page of a list; a page out of range becomes the nearest one. */
export function paginate(list, page = 1, size = PAGE_SIZE) {
  const total = list.length
  const pages = Math.max(1, Math.ceil(total / size))
  const p = Math.min(pages, Math.max(1, Math.trunc(Number(page)) || 1))
  return { rows: list.slice((p - 1) * size, p * size), page: p, pages, total }
}

/** How many exercises use each equipment id: as their own equipment, as an accessory, or as a need the instance adds. */
export function usageByEquipment(exercises = CATALOGUE, inst = null) {
  const out = {}
  for (const ex of exercises) {
    const ids = new Set(needsOf(ex, inst))
    if (ex.eq) ids.add(ex.eq)
    for (const id of ids) out[id] = (out[id] || 0) + 1
  }
  return out
}
