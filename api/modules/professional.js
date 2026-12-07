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
import { createProfessionalStore, SCOPES } from '../db/professional.js';
import { json, readBody, text } from '../http.js';
import { requireAdmin, readSession } from '../session.js';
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

const DENIED = { error: 'forbidden' };
const ENDED_VISIBLE_MS = 30 * 86400000;   // how long an athlete is shown a link the other side ended

/** The signed-in account, or a 401. */
function requireUser(req, res) {
  const user = readSession(req);
  if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
  return user;
}
/**
 * A signed-in professional, or the refusal. Every /api/pro route starts here, so retiring the mark
 * takes effect on the next request. The refusal is the same 403 whatever the reason, and is logged.
 */
function requireProfessional(req, res) {
  const user = requireUser(req, res); if (!user) return null;
  if (!isProfessional(user)) { audit(req, 'pro.denied', { ok: false, user, msg: 'not-professional' }); json(res, 403, DENIED); return null; }
  return user;
}
const deny = (req, res, user, why) => { audit(req, 'pro.denied', { ok: false, user, msg: why }); json(res, 403, DENIED); };

/** The scopes of a request body: an array of known names, or null when it is anything else. */
function parseScopes(v) {
  if (!Array.isArray(v) || !v.every(x => SCOPES.includes(x))) return null;
  return [...new Set(v)];
}

/** A link as its athlete sees it. */
const athleteView = l => ({
  id: l.id, status: l.status, scopes: l.scopes, requestedBy: l.requestedBy,
  createdAt: l.createdAt, consentedAt: l.consentedAt,
  professional: { id: l.professionalId, name: nameOf(l.professionalId) }
});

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
  },
  /* ---------- the athlete: their links, and the only place a scope is granted ---------- */
  'GET /api/me/pro': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const mine = await professionalStore().forAthlete(me.id, { revoked: true });
    const now = Date.now();
    json(res, 200, {
      links: mine.filter(l => l.status !== 'revoked').map(athleteView),
      // What the other side ended (a professional breaking a link, or taking back a request), so
      // the athlete is told rather than left wondering; what they ended themselves is not repeated.
      ended: mine.filter(l => l.status === 'revoked' && l.revokedBy !== me.id && now - new Date(l.revokedAt) < ENDED_VISIBLE_MS).map(athleteView)
    });
  },

  // A pending request becomes active here, with the scopes the athlete picks (none unless they do);
  // an active link has its scopes replaced. Nobody else can: not the professional, not an admin.
  'PATCH /api/me/pro/links/{id}': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const body = await readBody(req);
    const scopes = parseScopes(body.scopes);
    if (!scopes) return json(res, 400, { error: `scopes must be a list of: ${SCOPES.join(', ')}` });
    const pro = professionalStore();
    const link = await pro.getLink(req.params.id);
    if (!link || link.athleteId !== me.id) return json(res, 403, DENIED);
    if (link.status === 'revoked') return json(res, 404, { error: 'no such link' });
    const accepting = link.status === 'pending';
    const done = accepting ? await pro.accept(link.id, me.id, scopes) : await pro.setScopes(link.id, me.id, scopes);
    if (!done) return json(res, 409, { error: 'the link changed, reload and try again' });
    audit(req, accepting ? 'pro.link.accept' : 'pro.link.scopes', { user: me, target: userById(link.professionalId) || { id: link.professionalId }, msg: scopes.join(',') || 'none' });
    json(res, 200, { link: athleteView(done) });
  },

  // Declines a request or breaks a live link; either way it ends as `revoked` and is never reopened.
  'DELETE /api/me/pro/links/{id}': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const pro = professionalStore();
    const link = await pro.getLink(req.params.id);
    if (!link || link.athleteId !== me.id) return json(res, 403, DENIED);
    if (link.status === 'revoked') return json(res, 404, { error: 'no such link' });
    const done = await pro.revoke(link.id, me.id);
    if (!done) return json(res, 404, { error: 'no such link' });
    audit(req, link.status === 'pending' ? 'pro.link.decline' : 'pro.link.revoke', { user: me, target: userById(link.professionalId) || { id: link.professionalId } });
    json(res, 200, { ok: true });
  },

  /* ---------- the professional: their own portfolio, nothing of anyone else's ---------- */
  // Names, scopes and since when. No training or health data, so it does not count as an access.
  'GET /api/pro/athletes': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    const links = (await professionalStore().forProfessional(me.id)).filter(l => l.status === 'active');
    json(res, 200, { athletes: links.map(l => ({ linkId: l.id, athlete: { id: l.athleteId, name: nameOf(l.athleteId) }, scopes: l.scopes, since: l.consentedAt })) });
  },

  // Breaks a link of one's own, or takes back a request still waiting for the athlete. A link of
  // someone else's and one that does not exist get the same answer.
  'DELETE /api/pro/links/{id}': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    const pro = professionalStore();
    const link = await pro.getLink(req.params.id);
    if (!link || link.professionalId !== me.id) return deny(req, res, me, 'no-link');
    if (link.status === 'revoked') return json(res, 404, { error: 'no such link' });
    const done = link.status === 'pending' ? await pro.withdrawPending(link.id) : await pro.revoke(link.id, me.id);
    if (!done) return json(res, 404, { error: 'no such link' });
    audit(req, 'pro.link.revoke', { user: me, target: userById(link.athleteId) || { id: link.athleteId }, msg: link.status === 'pending' ? 'pending' : '' });
    json(res, 200, { ok: true });
  }
};

export const create = () => ({ routes });
