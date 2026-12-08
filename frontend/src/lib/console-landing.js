// Where an admin or a professional starts: the console. Decided here, pure, so it is tested
// without mounting the app. `landed` is whether this browser session has already been sent there
// (App.jsx keeps it in sessionStorage): the first time only, so "Back to the app" stays in the app.
// `start` is the user's own setting (S.consoleStart): false means never open the console on start.
import { hasConsole, SECTIONS, sectionHref } from '../views/console/sections.js'

export const CONSOLE_HOMES = ['auto', 'admin', 'pro']

/** S.consoleStart read back: on unless it is exactly false (a state saved before the setting has no key). */
export const consoleStartOn = S => S?.consoleStart !== false

/** S.consoleHome read back: only auto | admin | pro, anything else is auto. */
export const consoleHomePref = S => (CONSOLE_HOMES.includes(S?.consoleHome) ? S.consoleHome : 'auto')

/**
 * The section this account opens on: an admin on the Overview, a professional on Students. One that
 * is both follows `home` ('admin' | 'pro'); on 'auto' it opens on Students, where the daily work is
 * and the Overview has no actions yet. A preference that names a role the account lacks falls to
 * the role it has. null when the account has neither.
 */
export const consoleHomeId = ({ admin, professional, home }) => {
  if (admin && !professional) return 'overview'
  if (professional && !admin) return 'pro-students'
  if (!admin && !professional) return null
  return home === 'admin' ? 'overview' : 'pro-students'
}

/** The route to open the console on for this user and state; null when they have no console. */
export const consoleEntryHref = (user, S) => {
  const id = user ? consoleHomeId({ admin: !!user.admin, professional: !!user.professional, home: consoleHomePref(S) }) : null
  const s = SECTIONS.find(x => x.id === id)
  return s ? sectionHref(s) : null
}

export const startsInConsole = ({ user, setupDone, isGuest, pathname, landed, start }) =>
  !!user && !!setupDone && !isGuest && !landed && start !== false
  && (pathname === '/' || pathname === '/home')
  && hasConsole({ admin: !!user.admin, professional: !!user.professional })
