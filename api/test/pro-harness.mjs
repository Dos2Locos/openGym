/* Shared by the B3 server tests: the real server.js in a child over a database of its own, a
   cast of six accounts (an admin, two professionals, two athletes and a plain one), and a `call`
   that speaks to it as any of them. */
import { serverDb, plantState, boundPort } from './helpers.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { HEALTH_NOTICE_VERSION } from '../db/professional.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
export const ADMIN = 'u_adm', PRO = 'u_pro', PRO2 = 'u_pro2', ATH = 'u_ath', ATH2 = 'u_ath2', PLAIN = 'u_plain';
export const SECRET_WORKOUT = 'Zercher squat to failure, felt a twinge';
export const as = uid => ({ Cookie: `gymsid=${mint(uid)}`, 'Content-Type': 'application/json' });
const now = () => new Date().toISOString();

export async function start(t, { env = {}, extraUsers = [] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-pro-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [
      { id: ADMIN, name: 'Adminna', created: now(), admin: true },
      { id: PRO, name: 'Paula Pro', created: now(), professional: true },
      { id: PRO2, name: 'Pablo Pro', created: now(), professional: true },
      { id: ATH, name: 'Ana Athlete', created: now() },
      { id: ATH2, name: 'Alex Athlete', created: now() },
      { id: PLAIN, name: 'Plain', created: now() },
      ...extraUsers
    ], creds: [], subs: [], invites: []
  }));
  const url = await serverDb(dataDir);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: url, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ...env }
  });
  const h = { log: '', dataDir, url };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  t.after(async () => { child.kill('SIGKILL'); await pool.end(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.pool = pool;
  await plantState(dataDir, ATH, { unit: 'kg', workouts: [{ id: 'w1', d: '2026-01-01', note: SECRET_WORKOUT, exercises: [] }], _rev: 1 });
  h.call = async (method, route, uid, body) => {
    const r = await fetch(h.api + route, { method, headers: { ...(uid ? as(uid) : {}), Origin: 'http://localhost:8080', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const raw = await r.text();
    let b = null; try { b = JSON.parse(raw); } catch { /* not json */ }
    return { status: r.status, body: b, raw };
  };
  h.links = async () => (await pool.query('SELECT * FROM professional_links ORDER BY created_at')).rows;
  /** A link between the pair, as the admin asks for it, and (when `scopes` is given) accepted by the athlete. */
  h.link = async (pro, ath, scopes) => {
    const l = (await h.call('POST', '/api/admin/pro/links', ADMIN, { professionalId: pro, athleteId: ath })).body.link;
    if (scopes) await h.call('PATCH', `/api/me/pro/links/${l.id}`, ath, { scopes, ...(scopes.includes('health') ? { healthNotice: HEALTH_NOTICE_VERSION, adult: true } : {}) });
    return l;
  };
  h.stackFrames = () => h.log.split('\n').filter(l => /^\s+at /.test(l)).length;
  return h;
}
