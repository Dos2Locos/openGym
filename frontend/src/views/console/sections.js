import { t } from '../../lib/i18n.js'

// Every section of the console in one list: the navigation, the route guard and the default
// route are all read off it, so they cannot drift apart. A section belongs to an area (the
// group heading in the navigation); `visible(ctx)` decides whether this user, on this instance,
// gets it at all. The professional area (docs/dev/PROFESSIONAL_PLATFORM.md, B3/B4) is a second
// area beside Administration: an account that is both sees both, with their titles; one that is
// only a professional sees only its own and never makes a request to /api/admin/*.
//
// ctx = { admin, professional, config, audit }: whether the user is an admin, whether they carry
// the professional mark, GET /api/config, and whether the instance keeps an activity log (null
// until GET /api/admin/users has answered).
//
// Labels are functions so each t() call is a literal check-source-strings.mjs can see.

export const AREAS = [
  { id: 'admin', label: () => t('Administration') },
  // The instance's catalogue: the equipment types and the exercises. Shared by admins and
  // professionals, so it is not under Administration, which a professional does not have.
  { id: 'catalogue', label: () => t('Catalogue') },
  { id: 'pro', label: () => t('Professional') }
]

export const SECTIONS = [
  { id: 'overview', path: '', area: 'admin', icon: 'house', label: () => t('Overview'), visible: ctx => ctx.admin },
  { id: 'users', path: 'users', area: 'admin', icon: 'person', label: () => t('Users'), visible: ctx => ctx.admin },
  // The accounts that carry the professional mark and who they are linked to: metadata, never training.
  { id: 'professionals', path: 'professionals', area: 'admin', icon: 'personCircle', label: () => t('Professionals'), visible: ctx => ctx.admin },
  { id: 'invites', path: 'invites', area: 'admin', icon: 'key', label: () => t('Invite codes'), visible: ctx => ctx.admin },
  // GET /api/config carries `coach` only when the instance offers the Coach.
  { id: 'coach', path: 'coach', area: 'admin', icon: 'sparkles', label: () => t('AI Coach'), visible: ctx => ctx.admin && !!ctx.config?.coach },
  { id: 'activity', path: 'activity', area: 'admin', icon: 'list', label: () => t('Activity log'), visible: ctx => ctx.admin && ctx.audit === true },
  // Catalogue sections never land anyone (`home: false`): a professional who is not an admin opens
  // on Students, an admin on the overview. The id and path `equipment` stay so old links still open.
  { id: 'equipment', path: 'equipment', area: 'catalogue', home: false, icon: 'dumbbell', label: () => t('Gear'), visible: ctx => ctx.admin || ctx.professional },
  { id: 'exercises', path: 'exercises', area: 'catalogue', home: false, icon: 'figureStrength', label: () => t('Exercises'), visible: ctx => ctx.admin || ctx.professional },
  // `pro` in paths, ids and strings, never `coach`: that word is the AI Coach.
  { id: 'pro-students', path: 'pro/students', area: 'pro', icon: 'person', label: () => t('Students'), visible: ctx => ctx.professional },
  { id: 'pro-codes', path: 'pro/codes', area: 'pro', icon: 'qr', label: () => t('Link codes'), visible: ctx => ctx.professional }
]

export const visibleSections = ctx => SECTIONS.filter(s => s.visible(ctx))

/** Can this user open the console at all? Only if some section is theirs. */
export const hasConsole = ctx => visibleSections(ctx).length > 0

export const sectionHref = s => '/console' + (s.path ? '/' + s.path : '')

/**
 * Where this user lands: the first section they have that is a landing (`home !== false`), else
 * the first they have at all, or null when they have none.
 */
export const homeHref = ctx => {
  const all = visibleSections(ctx)
  const first = all.find(s => s.home !== false) || all[0]
  return first ? sectionHref(first) : null
}

/**
 * The section a console path belongs to (a detail page belongs to its list): the one with the
 * longest `path` that is the path or a parent of it, on a segment boundary. `pro/students/x`
 * is Athletes, `users/pro` is Users, `professionals` is not `pro`.
 */
export function sectionOf(pathname) {
  const rest = String(pathname || '').replace(/^\/console\/?/, '').replace(/\/+$/, '')
  let best = null
  for (const s of SECTIONS) {
    const hit = s.path === '' ? rest === '' : rest === s.path || rest.startsWith(s.path + '/')
    if (hit && (!best || s.path.length > best.path.length)) best = s
  }
  return best
}
