import * as coachJobs from '../coach/jobs.js';
import { coachRoutes } from '../coach/routes.js';
import { startCadence } from '../coach/cadence.js';
import { startWarmup } from '../coach/warmup.js';
import { useCoachStore } from '../coach/store.js';
import { db, database, getState, listStateUsers } from '../storage.js';
import { json, readBody } from '../http.js';
import { isAdult } from '../accounts.js';
import { readSession, requireAdmin } from '../session.js';
import { sendPush, userNow } from './push.js';
import { holdResponseFor } from './audit.js';

// The Coach reads profiles' documents the way every other part of the server does.
coachJobs.useStateSource({ get: getState, list: listStateUsers });
// Whether the account declared being of age: the Coach's health consent counts only with it (X1).
coachJobs.useAccountSource(uid => isAdult(db.users.find(u => u.id === uid)));

const routes = {
  /* ---------- AI Coach ---------- */
  // Routes live in coach/routes.js and are handed the helpers above rather than importing
  // them: they are closures over db and SECRET, and passing them in keeps that module free of
  // a cycle. Every one of them is inert while the feature is unconfigured.
  ...coachRoutes({ json, readBody, readSession, requireAdmin }),
};

// What the Coach keeps (coach/store.js) lives in three tables: its configuration, one record per
// profile, and per-profile credentials. Read whole at start-up; every change is written behind
// the in-memory copy, and the request that made it answers once it is stored.
async function loadStore() {
  const q = database();
  const rows = async sql => (await q.query(sql)).rows;
  const config = (await rows('SELECT doc FROM coach_config WHERE id = 1'))[0]?.doc ?? null;
  const users = (await rows('SELECT user_id, doc FROM coach_users')).map(r => [r.user_id, r.doc]);
  const auth = (await rows('SELECT user_id, doc FROM coach_profile_auth')).map(r => [r.user_id, r.doc]);
  const put = table => (uid, rec) => rec == null
    ? q.query(`DELETE FROM ${table} WHERE user_id = $1`, [uid])
    // A profile the admin deleted meanwhile takes its rows with it (ON DELETE CASCADE); a write
    // that lands after that has nobody to belong to and is dropped, not an error.
    : q.query(`INSERT INTO ${table} (user_id, doc) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM users WHERE id = $1)
               ON CONFLICT (user_id) DO UPDATE SET doc = EXCLUDED.doc`, [uid, JSON.stringify(rec)]);
  useCoachStore({
    initial: { config, users, auth },
    persist: {
      config: doc => q.query('INSERT INTO coach_config (id, doc) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc', [JSON.stringify(doc)]),
      user: put('coach_users'),
      auth: put('coach_profile_auth')
    },
    onWrite: holdResponseFor
  });
}

async function start() {
  await loadStore();
  /* ---------- Coach: boot recovery, notifications, scheduled reviews ---------- */
  // A job that was running when the process died is not coming back; say so rather than leaving
  // a spinner that never resolves.
  coachJobs.recoverOnBoot();
  // A ready proposal is the one Coach event worth a notification. Failures and "nothing to
  // change" stay silent on purpose (FR-38/E4).
  coachJobs.setProposalHook((uid, pending) => {
    const n = (pending?.changes || []).length;
    if (!n) return;
    sendPush(uid, {
      title: 'Your Coach has been reading',
      body: n === 1 ? '1 suggestion after this week' : `${n} suggestions after this week`,
      tag: 'coach-proposal', url: '#/coach'
    });
  });
  startCadence({ users: () => db.users, userNow });
  startWarmup();
}

export const create = () => ({ routes, start });
