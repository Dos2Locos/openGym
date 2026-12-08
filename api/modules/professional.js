// Professionals (B3): the mark an admin gives, the links between a professional and the athletes
// who let them read their training, the codes that create such links, and the read routes.
//
// Who decides what (design.md D8): an admin designates professionals and *requests* links; only
// the athlete accepts a link and chooses its scopes; a professional or the athlete can break a
// live link; an admin can only withdraw one that is still pending.
//
// The mark lives in the account record (db.users, saved with saveDb); links, codes and the access
// record are rows of their own (db/professional.js) read straight from the database.
import { db, saveDb, professionalStore } from '../storage.js';
import { isProfessional, isAdult } from '../accounts.js';
import { SCOPES, CODE_DEFAULT_DAYS, CODE_MAX_DAYS, HEALTH_NOTICE_VERSION } from '../db/professional.js';
import { json, readBody, text } from '../http.js';
import { requireAdmin, readSession, authorizeProfessional } from '../session.js';
import { projectTraining, DEFAULT_SESSIONS } from '../pro/training.js';
import { ADDR_FAILS, ACCOUNT_FAILS, limitAddress, tooMany } from '../throttle.js';
import { audit } from './audit.js';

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
// What a health grant says in the activity log: the version of the notice accepted.
const NOTICE_MSG = `v${HEALTH_NOTICE_VERSION}`;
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

/**
 * What granting `health` asks of the athlete (X1): the current notice accepted by version, and
 * the declaration of being an adult once per account. Returns the refusal, or null when the
 * scopes need nothing (no `health`, or a grant of the current notice already stands). A declaration
 * sent here is recorded only once the whole request is going ahead (`declare`).
 */
function healthGate(body, athlete, scopes, standing) {
  if (!scopes.includes('health') || standing) return null;
  if (body.healthNotice !== HEALTH_NOTICE_VERSION) return { code: 'notice', error: 'sharing health needs the current health notice accepted' };
  if (!isAdult(athlete) && body.adult !== true) return { code: 'adult', error: 'sharing health needs the declaration of being of age' };
  return null;
}
/** Records the declaration of being of age, once. */
async function declareAdult(athlete) {
  if (isAdult(athlete)) return;
  athlete.adult = new Date().toISOString();
  await saveDb();
}

/** A link as its athlete sees it. */
const athleteView = l => ({
  id: l.id, status: l.status, scopes: l.scopes, requestedBy: l.requestedBy,
  createdAt: l.createdAt, consentedAt: l.consentedAt,
  professional: { id: l.professionalId, name: nameOf(l.professionalId) }
});

/** A code as its professional sees it in a list: never the value, only the last four characters. */
const codeView = c => ({
  id: c.id, last4: c.last4, createdAt: c.createdAt, expiresAt: c.expiresAt, maxUses: c.maxUses, uses: c.uses,
  active: !c.revokedAt && new Date(c.expiresAt) > Date.now() && (c.maxUses == null || c.uses < c.maxUses)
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
    // Which links carry `health` under a grant that still counts (an older notice shows as pending).
    const stand = new Set();
    for (const l of mine) if (l.status === 'active' && l.scopes.includes('health') && await professionalStore().healthGranted(me.id, l.professionalId)) stand.add(l.professionalId);
    const now = Date.now();
    json(res, 200, {
      // The version of the health notice and whether this account has declared being of age, so
      // the screen knows what to ask for and which accepted versions have gone stale.
      healthNotice: { version: HEALTH_NOTICE_VERSION, adult: isAdult(me) },
      links: mine.filter(l => l.status !== 'revoked').map(l => ({ ...athleteView(l), healthStanding: l.scopes.includes('health') && stand.has(l.professionalId) })),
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
    // A grant of the current notice already stands on this link (so keeping `health` asks nothing).
    const standing = !accepting && link.scopes.includes('health') && isAdult(me) && await pro.healthGranted(me.id, link.professionalId);
    const refusal = healthGate(body, me, scopes, standing);
    if (refusal) return json(res, 400, refusal);
    const noticeVersion = scopes.includes('health') ? HEALTH_NOTICE_VERSION : undefined;
    if (scopes.includes('health')) await declareAdult(me);
    const done = accepting ? await pro.accept(link.id, me.id, scopes, { noticeVersion }) : await pro.setScopes(link.id, me.id, scopes, { noticeVersion });
    if (!done) return json(res, 409, { error: 'the link changed, reload and try again' });
    const target = userById(link.professionalId) || { id: link.professionalId };
    audit(req, accepting ? 'pro.link.accept' : 'pro.link.scopes', { user: me, target, msg: scopes.join(',') || 'none' });
    if (scopes.includes('health') && !standing) audit(req, 'pro.health.grant', { user: me, target, msg: NOTICE_MSG });
    else if (!scopes.includes('health') && !accepting && link.scopes.includes('health')) audit(req, 'pro.health.revoke', { user: me, target });
    json(res, 200, { link: athleteView(done) });
  },

  // The declaration of being of age (X1, design.md D12), asked once, when a health consent is first
  // given: to a professional, or to the Coach. Only that it was made and when is kept.
  'POST /api/me/adult': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const body = await readBody(req);
    if (body.adult !== true) return json(res, 400, { error: 'adult must be true', code: 'adult' });
    const first = !isAdult(me);
    await declareAdult(me);
    if (first) audit(req, 'auth.adult.declare', { user: me });
    json(res, 200, { ok: true, adult: true });
  },

  // The athlete's own access record (X1): who read what of theirs and when. The athlete is always
  // the session's; there is no way to ask for another, so there is nothing to check.
  'GET /api/me/pro/access': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const q = new URL(req.url, 'http://x').searchParams;
    const before = q.get('before');
    json(res, 200, await professionalStore().accessPage(me.id, { before: /^\d{1,15}$/.test(before || '') ? before : null, limit: q.get('limit') }));
  },

  // Everything about the account in one readable file: the accesses and the health consents.
  'GET /api/me/pro/access/export': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const data = await professionalStore().exportFor(me.id);
    audit(req, 'pro.access.export', { user: me });
    json(res, 200, { exportedAt: new Date().toISOString(), athlete: { id: me.id, name: me.name }, healthNoticeVersion: HEALTH_NOTICE_VERSION, ...data },
      { 'Content-Disposition': 'attachment; filename="opengym-who-saw-my-data.json"' });
  },

  // Declines a request or breaks a live link; either way it ends as `revoked` and is never reopened.
  'DELETE /api/me/pro/links/{id}': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const pro = professionalStore();
    const link = await pro.getLink(req.params.id);
    if (!link || link.athleteId !== me.id) return json(res, 403, DENIED);
    if (link.status === 'revoked') return json(res, 404, { error: 'no such link' });
    // `?pending=1`: the caller means a request still waiting. If the athlete accepted it meanwhile
    // this must not break the live link by surprise: 404, and the caller reloads.
    if (new URL(req.url, 'http://x').searchParams.get('pending') === '1' && link.status !== 'pending') return json(res, 404, { error: 'no such link' });
    const done = await pro.revoke(link.id, me.id);
    if (!done) return json(res, 404, { error: 'no such link' });
    audit(req, link.status === 'pending' ? 'pro.link.decline' : 'pro.link.revoke', { user: me, target: userById(link.professionalId) || { id: link.professionalId } });
    if (link.scopes.includes('health')) audit(req, 'pro.health.revoke', { user: me, target: userById(link.professionalId) || { id: link.professionalId } });
    json(res, 200, { ok: true });
  },

  /* ---------- codes: a professional hands one out, an athlete redeems it ---------- */
  // The full value is in this answer and nowhere else, ever: only its hash and last four are kept.
  'POST /api/pro/codes': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    const body = await readBody(req);
    const days = body.days == null ? CODE_DEFAULT_DAYS : Number(body.days);
    if (!(days > 0 && days <= CODE_MAX_DAYS)) return json(res, 400, { error: `days must be more than 0 and at most ${CODE_MAX_DAYS}` });
    const maxUses = body.maxUses == null ? null : body.maxUses;
    if (maxUses !== null && !(Number.isInteger(maxUses) && maxUses > 0)) return json(res, 400, { error: 'maxUses must be a positive whole number' });
    const made = await professionalStore().createCode({ professionalId: me.id, days, maxUses });
    audit(req, 'pro.code.create', { user: me, msg: '…' + made.last4 });
    json(res, 200, { code: { ...codeView(made), code: made.code } });
  },

  'GET /api/pro/codes': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    json(res, 200, { codes: (await professionalStore().listCodes(me.id)).map(codeView) });
  },

  // Immediate: the next redemption already fails. Someone else's code and one that does not exist
  // get the same answer.
  'DELETE /api/pro/codes/{id}': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    const pro = professionalStore();
    const done = await pro.revokeCode(req.params.id, me.id);
    if (!done) {
      const mine = (await pro.listCodes(me.id)).some(c => c.id === req.params.id);
      return mine ? json(res, 404, { error: 'already revoked' }) : deny(req, res, me, 'no-code');
    }
    audit(req, 'pro.code.revoke', { user: me, msg: '…' + done.last4 });
    json(res, 200, { ok: true });
  },

  // Redeeming is the athlete's consent: the link is born active with the scopes they choose here.
  // Throttled like sign-in (by address and by account), and an unusable code gets one answer
  // whether it never existed, expired, was revoked, ran out, was the caller's own, or the pair is
  // already linked: nothing here tells a guesser which codes are real.
  'POST /api/me/pro/redeem': async (req, res) => {
    const me = requireUser(req, res); if (!me) return;
    const body = await readBody(req);
    const scopes = parseScopes(body.scopes ?? []);
    if (!scopes || typeof body.code !== 'string' || body.code.length > 64) return json(res, 400, { error: 'send a code and a list of scopes' });
    const acct = 'code:' + me.id, addr = 'code|' + limitAddress(req);
    const wait = ACCOUNT_FAILS.retryAfter(acct) || ADDR_FAILS.retryAfter(addr);
    if (wait) return tooMany(res, wait);
    // Counted as a failure before the answer is known, so redemptions sent side by side cannot
    // all start under one allowance; taken back below when the code turns out to be good.
    const byAcct = ACCOUNT_FAILS.attempt(acct), byAddr = ADDR_FAILS.attempt(addr);
    // The health notice and the age declaration are asked before the code is spent: a refusal
    // for them is the caller's to fix and says nothing about the code.
    const refusal = healthGate(body, me, scopes, false);
    if (refusal) { byAcct.undo(); byAddr.undo(); return json(res, 400, refusal); }
    if (scopes.includes('health')) await declareAdult(me);
    let link;
    try { link = await professionalStore().redeem(body.code, me.id, scopes, { noticeVersion: scopes.includes('health') ? HEALTH_NOTICE_VERSION : undefined }); }
    catch (e) { byAcct.undo(); byAddr.undo(); throw e; }
    if (!link) {
      audit(req, 'pro.code.fail', { ok: false, user: me });
      if (byAcct.lock || byAddr.lock) audit(req, 'auth.throttled', { ok: false, msg: 'code' });
      return json(res, 400, { error: 'that code does not work' });
    }
    ACCOUNT_FAILS.clear(acct); byAddr.undo();
    audit(req, 'pro.code.redeem', { user: me, target: userById(link.professionalId) || { id: link.professionalId }, msg: scopes.join(',') || 'none' });
    if (scopes.includes('health')) audit(req, 'pro.health.grant', { user: me, target: userById(link.professionalId) || { id: link.professionalId }, msg: NOTICE_MSG });
    json(res, 200, { link: athleteView(link) });
  },

  /* ---------- the professional: their own portfolio, nothing of anyone else's ---------- */
  // Names, scopes and since when, plus the requests of their own still waiting for the athlete.
  // No training or health data, so it does not count as an access. `healthStanding` is metadata: it
  // says whether the athlete's health consent still stands (an adult, and the notice they signed is
  // the current one), never anything of what is in it. The old fields stay; `pending` is a list of
  // its own so a client that does not know it cannot mistake a request for an athlete.
  'GET /api/pro/athletes': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    const pro = professionalStore();
    const links = await pro.forProfessional(me.id);
    const athletes = [];
    for (const l of links.filter(l => l.status === 'active')) {
      const row = { linkId: l.id, status: 'active', athlete: { id: l.athleteId, name: nameOf(l.athleteId) }, scopes: l.scopes, since: l.consentedAt };
      if (l.scopes.includes('health')) row.healthStanding = isAdult(userById(l.athleteId)) && await pro.healthGranted(l.athleteId, me.id);
      athletes.push(row);
    }
    const pending = links.filter(l => l.status === 'pending')
      .map(l => ({ linkId: l.id, status: 'pending', athlete: { id: l.athleteId, name: nameOf(l.athleteId) }, requestedBy: l.requestedBy, since: l.createdAt }));
    json(res, 200, { athletes, pending });
  },

  // The one place a professional reads an athlete's data (B3): the `training` scope, a projection
  // of the document on a whitelist, and an entry in the access record written in the same
  // transaction as the read. Nothing here writes to the athlete's state.
  'GET /api/pro/athletes/{id}/training': async (req, res) => {
    const auth = await authorizeProfessional(req, res, req.params.id, 'training'); if (!auth) return;
    const limit = Number(new URL(req.url, 'http://x').searchParams.get('sessions')) || DEFAULT_SESSIONS;
    const read = await professionalStore().readStateLogged({
      professionalId: auth.me.id, athleteId: auth.link.athleteId,
      professionalName: auth.me.name, athleteName: nameOf(auth.link.athleteId),
      scope: 'training', route: 'GET /api/pro/athletes/{id}/training'
    });
    // The link was broken between the check and the read.
    if (read.denied) return deny(req, res, auth.me, 'no-link');
    json(res, 200, { athlete: { id: auth.link.athleteId, name: nameOf(auth.link.athleteId) }, ...projectTraining(read.doc, { limit }) });
  },

  // Breaks a link of one's own, or takes back a request still waiting for the athlete. A link of
  // someone else's and one that does not exist get the same answer.
  'DELETE /api/pro/links/{id}': async (req, res) => {
    const me = requireProfessional(req, res); if (!me) return;
    const pro = professionalStore();
    const link = await pro.getLink(req.params.id);
    if (!link || link.professionalId !== me.id) return deny(req, res, me, 'no-link');
    if (link.status === 'revoked') return json(res, 404, { error: 'no such link' });
    // `?pending=1`: the caller means a request still waiting. If the athlete accepted it meanwhile
    // this must not break the live link by surprise: 404, and the caller reloads.
    if (new URL(req.url, 'http://x').searchParams.get('pending') === '1' && link.status !== 'pending') return json(res, 404, { error: 'no such link' });
    const done = link.status === 'pending' ? await pro.withdrawPending(link.id) : await pro.revoke(link.id, me.id);
    if (!done) return json(res, 404, { error: 'no such link' });
    audit(req, 'pro.link.revoke', { user: me, target: userById(link.athleteId) || { id: link.athleteId }, msg: link.status === 'pending' ? 'pending' : '' });
    json(res, 200, { ok: true });
  }
};

// The retention of the access record (X1, design.md D4): none unless the operator sets it, and
// independent of AUDIT_*. Pruned once at start and then hourly.
const RETENTION_DAYS = () => Math.max(0, +(process.env.PRO_ACCESS_RETENTION_DAYS || 0) || 0);
export async function pruneAccessRecord() {
  const days = RETENTION_DAYS();
  return days ? professionalStore().pruneAccess(days) : 0;
}
async function start() {
  await pruneAccessRecord().catch(e => console.error('access record: prune failed', e.message));
  setInterval(() => pruneAccessRecord().catch(e => console.error('access record: prune failed', e.message)), 3600000).unref();
}

export const create = () => ({ routes, start });
