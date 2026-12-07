// Professionals (B3): the mark an admin gives, the links between a professional and the athletes
// who let them read their training, the codes that create such links, and the read routes.
//
// Who decides what (design.md D8): an admin designates professionals and *requests* links; only
// the athlete accepts a link and chooses its scopes; a professional or the athlete can break a
// live link; an admin can only withdraw one that is still pending.
//
// The mark lives in the account record (db.users, saved with saveDb); links, codes and the access
// record are rows of their own (db/professional.js) read straight from the database.
import { db, saveDb, database } from '../storage.js';
import { isProfessional } from '../accounts.js';
import { createProfessionalStore } from '../db/professional.js';
import { json, readBody, text } from '../http.js';
import { requireAdmin } from '../session.js';
import { audit } from './audit.js';

let store = null;
/** The repository over the database pool, made on first use (the pool exists once storage opened). */
export const professionalStore = () => (store ??= createProfessionalStore(database()));

const nameOf = id => db.users.find(u => u.id === id)?.name ?? '';
const userById = id => db.users.find(u => u.id === id) || null;

/** A link as an admin sees it: who and who, its state and its scopes — nothing of the athlete's training. */
function linkView(l) {
  return {
    id: l.id,
    professional: { id: l.professionalId, name: nameOf(l.professionalId) },
    athlete: { id: l.athleteId, name: nameOf(l.athleteId) },
    status: l.status, scopes: l.scopes, requestedBy: l.requestedBy,
    createdAt: l.createdAt, consentedAt: l.consentedAt
  };
}

const routes = {
  /* ---------- admin: the mark ---------- */
  // Retiring the mark does not delete the links: they stay on file and do nothing, because every
  // /api/pro route checks the mark on each request (design.md D5).
  'PUT /api/admin/users/{id}/professional': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    if (typeof body.professional !== 'boolean') return json(res, 400, { error: 'professional must be true or false' });
    const u = userById(req.params.id);
    if (!u) return json(res, 404, { error: 'no such user' });
    const changed = isProfessional(u) !== body.professional;
    if (changed) {
      if (body.professional) u.professional = true; else delete u.professional;
      await saveDb();
      audit(req, body.professional ? 'admin.professional.grant' : 'admin.professional.revoke', { user: admin, target: u });
    }
    json(res, 200, { ok: true, id: u.id, professional: isProfessional(u) });
  },

  /* ---------- admin: links (metadata only) ---------- */
  'GET /api/admin/pro/links': async (req, res) => {
    if (!requireAdmin(req, res)) return;
    json(res, 200, { links: (await professionalStore().listAll()).map(linkView) });
  },

  // A request, not a grant: it is born `pending` with no scopes and gives no access until the
  // athlete accepts it.
  'POST /api/admin/pro/links': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    const pro = userById(text(body.professionalId));
    const athlete = userById(text(body.athleteId));
    if (!pro || !athlete) return json(res, 404, { error: 'no such user' });
    if (pro.id === athlete.id) return json(res, 400, { error: 'a professional cannot be their own athlete' });
    if (!isProfessional(pro)) return json(res, 400, { error: 'that account is not a professional' });
    const link = await professionalStore().requestLink({ professionalId: pro.id, athleteId: athlete.id, requestedBy: 'admin' });
    if (!link) return json(res, 409, { error: 'these two accounts are already linked' });
    audit(req, 'admin.pro.link.assign', { user: admin, target: athlete, msg: pro.name });
    json(res, 200, { link: linkView(link) });
  },

  // Only a pending request. A live link is the athlete's and the professional's to break, never
  // the operator's.
  'DELETE /api/admin/pro/links/{id}': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const link = await professionalStore().getLink(req.params.id);
    if (!link || link.status === 'revoked') return json(res, 404, { error: 'no such link' });
    if (link.status !== 'pending') return json(res, 403, { error: 'forbidden' });
    const gone = await professionalStore().withdrawPending(link.id);
    if (!gone) return json(res, 403, { error: 'forbidden' });     // it was accepted a moment ago
    audit(req, 'admin.pro.link.withdraw', { user: admin, target: userById(link.athleteId) || { id: link.athleteId }, msg: nameOf(link.professionalId) });
    json(res, 200, { ok: true });
  }
};

export const create = () => ({ routes });
