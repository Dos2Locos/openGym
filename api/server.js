/* opengym-api — passkey (WebAuthn) auth + per-user state storage for openGym
   No framework, JSON-file storage, signed session cookies.

   This file only puts the server together. Each area is a module under modules/ that hands back
   its routes and, when it has timers or boot work, a start(); the shared pieces (config, storage,
   sessions, the HTTP helpers, the throttle) are the files beside this one. */
import { PORT, RP_ID, ORIGIN } from './config.js';
import { connect, StartupError } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { holdWriterLock } from './db/writer-lock.js';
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
import * as coach from './modules/coach.js';
import * as media from './modules/media.js';

// The database: reachable, a version this code runs on, migrated, and this process the only
// server using it. Each refusal is a message for the operator and an exit, not a stack trace.
const DATABASE_URL = process.env.DATABASE_URL;
if (DATABASE_URL) {
  try {
    const pool = await connect();
    await migrate(pool);
    await holdWriterLock(DATABASE_URL);
  } catch (e) {
    if (!(e instanceof StartupError)) throw e;
    console.error('gym-api cannot start: ' + e.message);
    process.exit(1);
  }
}

const modules = [audit, system, auth, passwords, passkeys, sync, push, presence, equipment, admin, coach, media]
  .map(m => m.create());

const routes = mergeRoutes(modules);
for (const m of modules) m.start?.();

const server = createServer(routes);
// The port is read back off the listener rather than echoed from PORT, so the line states the
// port that was actually bound: with PORT=0 the OS picks one, and a caller that did not choose it
// (the tests spawn the server that way, and so does anyone running two instances on one box) has
// no other way to learn it.
server.listen(PORT, () => console.log(`gym-api on :${server.address().port} (rpID=${RP_ID}, origin=${ORIGIN})`));
