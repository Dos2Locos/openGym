import * as coachJobs from '../coach/jobs.js';
import { coachRoutes } from '../coach/routes.js';
import { startCadence } from '../coach/cadence.js';
import { startWarmup } from '../coach/warmup.js';
import { db, getState, listStateUsers } from '../storage.js';
import { json, readBody } from '../http.js';
import { readSession, requireAdmin } from '../session.js';
import { sendPush, userNow } from './push.js';

// The Coach reads profiles' documents the way every other part of the server does.
coachJobs.useStateSource({ get: getState, list: listStateUsers });

const routes = {
  /* ---------- AI Coach ---------- */
  // Routes live in coach/routes.js and are handed the helpers above rather than importing
  // them: they are closures over db and SECRET, and passing them in keeps that module free of
  // a cycle. Every one of them is inert while the feature is unconfigured.
  ...coachRoutes({ json, readBody, readSession, requireAdmin }),
};

function start() {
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
