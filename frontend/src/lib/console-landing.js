// Where an admin or a professional starts: the console. Decided here, pure, so it is tested
// without mounting the app. `landed` is whether this browser session has already been sent there
// (App.jsx keeps it in sessionStorage): the first time only, so "Back to the app" stays in the app.
import { hasConsole } from '../views/console/sections.js'

export const startsInConsole = ({ user, setupDone, isGuest, pathname, landed }) =>
  !!user && !!setupDone && !isGuest && !landed
  && (pathname === '/' || pathname === '/home')
  && hasConsole({ admin: !!user.admin, professional: !!user.professional })
