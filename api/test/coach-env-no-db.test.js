/* A Coach job's process never carries the database's credentials (specs/server-storage): its
   environment is built from nothing (config.js jobEnv) and handed to the child as the whole of it
   (adapters/spawn.js run). Checked with the variables set in this process, on a real child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempData } from './helpers.mjs';

tempData();
process.env.DATABASE_URL = 'postgres://opengym:hunter2@db:5432/opengym';
process.env.PGPASSWORD = 'hunter2';
process.env.PGHOST = 'db';
process.env.PGUSER = 'opengym';
const cfg = await import('../coach/config.js');
const { run } = await import('../coach/adapters/spawn.js');

test('the environment a job gets has no database variable, and neither does the process it starts', async t => {
  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-env-'));
  t.after(() => fs.rmSync(jobDir, { recursive: true, force: true }));
  await cfg.save({ enabled: true, provider: 'anthropic', authMode: 'instance' });
  const env = cfg.jobEnv(jobDir, { ok: true, type: 'apikey', auth: { token: 'sk-test' } });
  const dbKeys = e => Object.keys(e).filter(k => k === 'DATABASE_URL' || /^PG/.test(k));
  assert.deepEqual(dbKeys(env), []);
  assert.ok(Object.values(env).every(v => !String(v).includes('hunter2')));

  const r = await run(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { env, asCoach: false, timeoutMs: 10000 });
  const childEnv = JSON.parse(r.stdout);
  assert.deepEqual(dbKeys(childEnv), [], 'the child sees none of them either');
  assert.doesNotMatch(r.stdout, /hunter2/);
});
