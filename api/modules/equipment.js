import { createEquipmentStore } from '../equipment.js';
import { db, database } from '../storage.js';
import { json, readBody, text } from '../http.js';
import { readSession, requireAdmin } from '../session.js';
import { isAdmin, isProfessional } from '../accounts.js';
import { audit } from './audit.js';

// Equipment types the instance adds, their proposals and the needs on catalogue exercises
// (equipment.js): one document, the single row of the equipment table. Read at start-up.
let EQUIPMENT = null;
async function start() {
  const { rows } = await database().query('SELECT doc FROM equipment WHERE id = 1');
  EQUIPMENT = createEquipmentStore({
    initial: rows[0]?.doc ?? null,
    persist: doc => database().query(
      'INSERT INTO equipment (id, doc) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc', [JSON.stringify(doc)])
  });
}

// The list of types and the needs on catalogue exercises are what a professional prescribes from,
// so they keep it with the admin. The proposals (who asked for what) and their resolution stay
// the admin's. Same 401/403 as requireAdmin, and the same record of a refusal.
function requireCurator(req, res) {
  const user = readSession(req);
  if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
  if (!isAdmin(user) && !isProfessional(user)) { audit(req, 'admin.denied', { ok: false, user }); json(res, 403, { error: 'forbidden' }); return null; }
  return user;
}

const routes = {
  /* ---------- equipment types ---------- */
  // The instance's added equipment types and the extra kit catalogue exercises need. Behind a
  // session, unlike /api/config: an invite-only instance shows nothing of itself to strangers.
  'GET /api/equipment': async (req, res) => {
    if (!readSession(req)) return json(res, 401, { error: 'not signed in' });
    json(res, 200, EQUIPMENT.view());
  },

  'GET /api/equipment/proposals': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { proposals: EQUIPMENT.proposalsOf(user.id) });
  },

  // A type the user would like on the list: pending until an admin resolves it.
  'POST /api/equipment/proposals': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const r = await EQUIPMENT.propose(user.id, await readBody(req));
    if (r.error) return json(res, r.status, { error: r.error });
    json(res, 201, { proposal: r.proposal });
  },

  /* ---------- equipment types (admin) ---------- */
  'GET /api/admin/equipment': async (req, res) => {
    const user = requireCurator(req, res); if (!user) return;
    const view = EQUIPMENT.adminView(uid => db.users.find(u => u.id === uid)?.name || null);
    json(res, 200, isAdmin(user) ? view : { ...view, proposals: [] });
  },

  // { name } creates a type, { id, name } renames one.
  'POST /api/admin/equipment/types': async (req, res) => {
    const admin = requireCurator(req, res); if (!admin) return;
    const r = await EQUIPMENT.saveType(await readBody(req));
    if (r.error) return json(res, r.status, { error: r.error });
    audit(req, r.created ? 'admin.equipment.create' : 'admin.equipment.rename', { user: admin, msg: r.type.name });
    json(res, 200, { type: r.type, rev: EQUIPMENT.view().rev });
  },

  'POST /api/admin/equipment/types/delete': async (req, res) => {
    const admin = requireCurator(req, res); if (!admin) return;
    const r = await EQUIPMENT.deleteType(text((await readBody(req)).id));
    if (r.error) return json(res, r.status, { error: r.error });
    audit(req, 'admin.equipment.delete', { user: admin, msg: r.type.name });
    json(res, 200, { ok: true, exercises: r.exercises, rev: EQUIPMENT.view().rev });
  },

  // { exId, types }: what a catalogue exercise needs beside its own equipment; [] clears it.
  'POST /api/admin/equipment/needs': async (req, res) => {
    const admin = requireCurator(req, res); if (!admin) return;
    const r = await EQUIPMENT.setNeeds(await readBody(req));
    if (r.error) return json(res, r.status, { error: r.error });
    audit(req, 'admin.equipment.needs', { user: admin, msg: `${r.exId}: ${r.types.join(', ') || '-'}` });
    json(res, 200, { exId: r.exId, types: r.types, rev: EQUIPMENT.view().rev });
  },

  // { id, action: approve | reject | merge, name?, typeId? }
  'POST /api/admin/equipment/proposals/resolve': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    const r = await EQUIPMENT.resolve(body);
    if (r.error) return json(res, r.status, { error: r.error });
    const ev = { approve: 'admin.equipment.approve', merge: 'admin.equipment.merge', reject: 'admin.equipment.reject' }[body.action];
    audit(req, ev, { user: admin, msg: r.proposal.typeName || r.proposal.name });
    json(res, 200, { proposal: r.proposal, rev: EQUIPMENT.view().rev });
  },
};

export const create = () => ({ routes, start });
