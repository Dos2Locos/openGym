/* X1 2.3: authorizeProfessional (session.js) lets a professional through to the `health` scope
   only on a standing grant of the current notice and an athlete who declared being of age;
   `training` needs neither. There is no health read route yet (A2 adds them), so this drives the
   function itself, in a child process (session-health-authorize.child.mjs) over a database of its own. */
import { pgTest as test, serverDb } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('health needs the grant and the declaration of age; training needs neither', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-auth-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const out = execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'session-health-authorize.child.mjs')], {
    env: { ...process.env, DATA_DIR: dataDir, DATABASE_URL: await serverDb(dataDir), ORIGIN: 'http://localhost:8080' }, encoding: 'utf8', timeout: 60000
  });
  const got = JSON.parse(out.split('\n').find(l => l.startsWith('RESULT ')).slice(7));
  assert.deepEqual(got, [
    ['training', 200],
    ['grant without the declaration of age', 403],
    ['grant and declaration', 200],
    ['older notice', 403],
    ['older notice, training', 200],
    ['accepted again', 200],
    ['withdrawn', 403]
  ]);
});
