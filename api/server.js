/* opengym-api — passkey (WebAuthn) auth + per-user state storage for openGym
   No framework, PostgreSQL storage (db/), signed session cookies.

   This file only puts the server together. Each area is a module under modules/ that hands back
   its routes and, when it has timers or boot work, a start(); the shared pieces (config, storage,
   sessions, the HTTP helpers, the throttle) are the files beside this one. */
import { PORT, RP_ID, ORIGIN } from './config.js';
import { StartupError } from './db/pool.js';
import { openStorage } from './storage.js';
import { createServer, mergeRoutes } from './dispatch.js';
import * as audit from './modules/audit.js';
import * as system from './modules/system.js';
import * as auth from './modules/auth.js';
import * as passwords from './modules/passwords.js';
import * as passkeys from './modules/passkeys.js';
import * as sync from './modules/sync.js';
import * as push from './modules/push.js';
import * as presence from './modules/presence.js';
import * as equipment from './modules/equipment.js';
import * as admin from './modules/admin.js';
import * as professional from './modules/professional.js';
import * as coach from './modules/coach.js';
import * as media from './modules/media.js';

// The database: reachable, a version this code runs on, migrated, this process the only server
// using it, and an instance that still had its data in files moved over (storage.js). Each refusal
// is a message for the operator and an exit, not a stack trace.
try {
  await openStorage();
} catch (e) {
  if (!(e instanceof StartupError)) throw e;
  console.error('gym-api cannot start: ' + e.message);
  process.exit(1);
}

const modules = [audit, system, auth, passwords, passkeys, sync, push, presence, equipment, admin, professional, coach, media]
  .map(m => m.create());

const routes = mergeRoutes(modules);
// Boot work and timers; a start() may wait on the database (the VAPID pair, the audit retention).
for (const m of modules) await m.start?.();

const server = createServer(routes);
// The port is read back off the listener rather than echoed from PORT, so the line states the
// port that was actually bound: with PORT=0 the OS picks one, and a caller that did not choose it
// (the tests spawn the server that way, and so does anyone running two instances on one box) has
// no other way to learn it.
server.listen(PORT, () => console.log(`gym-api on :${server.address().port} (rpID=${RP_ID}, origin=${ORIGIN})`));
