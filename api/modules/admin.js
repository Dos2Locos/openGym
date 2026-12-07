import crypto from 'node:crypto';
import * as coachConfig from '../coach/config.js';
import { dropDeviceLinks } from '../device-link.js';
import { INVITE_ONLY, PASSWORD_LOGIN } from '../config.js';
import { db, saveDb, getState, records, lastSyncOf } from '../storage.js';
import { isAdmin, isProfessional, hasPassword } from '../accounts.js';
import { professionalStore } from './professional.js';
import { json, readBody, text } from '../http.js';
import { requireAdmin } from '../session.js';
import { audit, AUDIT_ON } from './audit.js';
import { presence, livePresence } from './presence.js';
import { MEDIA } from './media.js';

const routes = {
  /* ---------- admin dashboard ---------- */
  // One row per user, cheap enough for a personal instance (reads each state file once).
  'GET /api/admin/users': async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const users = await Promise.all(db.users.map(async u => {
      const S = (await getState(u.id)) || {};
      const workouts = records(S.workouts);
      const last = workouts[workouts.length - 1];
      return {
        id: u.id, name: u.name, created: u.created || null,
        disabled: !!u.disabled, admin: isAdmin(u), professional: isProfessional(u), invitedBy: u.invitedBy || null,
        workouts: workouts.length,
        lastWorkout: last ? last.d : null,
        lastSync: lastSyncOf(u, S),
        hasPush: db.subs.some(s => s.userId === u.id),
        live: livePresence(u.id),
        // The sign-in e-mail is an admin's to see (to hand out a reset code, to tell two
        // profiles apart), and only while the instance takes passwords at all.
        ...(PASSWORD_LOGIN ? { password: hasPassword(u), email: u.email || null } : {})
      };
    }));
    json(res, 200, { users, invite_only: INVITE_ONLY, audit: AUDIT_ON, ...(PASSWORD_LOGIN ? { password_login: true } : {}), now: Date.now() });
  },

  // Drill-down for one user: account metadata and counts, no training data.
  'GET /api/admin/user': async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const u = db.users.find(x => x.id === id);
    if (!u) return json(res, 404, { error: 'no such user' });
    const S = (await getState(u.id)) || {};
    json(res, 200, {
      user: {
        id: u.id, name: u.name, created: u.created || null, disabled: !!u.disabled, admin: isAdmin(u), professional: isProfessional(u), invitedBy: u.invitedBy || null,
        // Only on an instance with password sign-in: whether they have one, and until when an
        // unused reset code is good.
        ...(PASSWORD_LOGIN ? { password: hasPassword(u), email: u.email || null, resetUntil: u.pwReset?.exp > Date.now() ? u.pwReset.exp : null } : {})
      },
      unit: S.unit || 'kg',
      // What deleting this account would also remove, for the first confirmation (B3).
      pro: await professionalStore().countFor(u.id),
      lastSync: lastSyncOf(u, S),
      // How much there is, never what it is: the operator runs the box, the training and health
      // data are the user's own (docs/dev/PROFESSIONAL_PLATFORM.md, decision 9). records() drops
      // null and shapeless entries, so the counts are what a valid document holds.
      counts: {
        workouts: records(S.workouts).length,
        bodyweight: records(S.bodyweight).length,
        measurements: records(S.measurements).length,
        routines: records(S.routines).length
      },
      // Kept, empty, for an older admin panel bundled in an APK that has not updated yet: it reads
      // `.length` on these and would throw on a missing key. Nothing of the user's is in them.
      workouts: [], bodyweight: [], routines: []
    });
  },

  'POST /api/admin/user/disable': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    const u = db.users.find(x => x.id === body.id);
    if (!u) return json(res, 404, { error: 'no such user' });
    if (isAdmin(u)) return json(res, 400, { error: 'cannot disable an admin' });
    u.disabled = !!body.disabled;
    if (u.disabled) presence.delete(u.id);   // drop them off "training now" at once
    // A device link made before the lock would otherwise still be waiting when it is lifted.
    if (u.disabled) dropDeviceLinks(db, u.id);
    await saveDb();
    audit(req, u.disabled ? 'admin.user.disable' : 'admin.user.enable', { user: admin, target: u });
    json(res, 200, { ok: true, id: u.id, disabled: u.disabled });
  },

  // Disable locks an account out; this removes it. The one destructive action in the app, so the
  // client asks twice and this end refuses the two cases that cannot be undone from the UI
  // afterwards: an admin deleting themselves, and the last admin standing (issue #107).
  // The invite code that let them in stays burned — it was used, and freeing it would quietly
  // widen an invite-only instance. `GET /api/admin/user` is the export: the dashboard offers it
  // before the confirm, so the training history can be kept if anyone wants it.
  'POST /api/admin/user/delete': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    const u = db.users.find(x => x.id === body.id);
    if (!u) return json(res, 404, { error: 'no such user' });
    if (u.id === admin.id) return json(res, 400, { error: 'you cannot delete your own account' });
    if (isAdmin(u) && db.users.filter(isAdmin).length <= 1) return json(res, 400, { error: 'cannot delete the last admin' });
    const name = u.name;
    db.users = db.users.filter(x => x.id !== u.id);
    db.creds = (db.creds || []).filter(c => c.userId !== u.id);
    db.subs = (db.subs || []).filter(x => x.userId !== u.id);
    dropDeviceLinks(db, u.id);
    // One save removes the account and, with it, everything stored against it: the training
    // history, passkeys, push subscriptions, device links and the Coach's data (storage.js).
    // Until it is through, nothing is gone — a failed save answers 500 with the account intact.
    await saveDb();
    presence.delete(u.id);
    try { coachConfig.clearProfileAuth(u.id); } catch { /* nothing stored */ }
    // Their photos and videos — the one place a profile's folder under uploads/ is removed — only
    // once the account's removal is saved, so a failed one leaves them where they were.
    try { MEDIA.removeUser(u.id); } catch (e) { console.error('media: could not remove uploads of', u.id, e.message); }
    // Logged with the name, because the id is about to mean nothing to anyone reading this back.
    audit(req, 'admin.user.delete', { user: admin, msg: name });
    json(res, 200, { ok: true, id: u.id });
  },

  'GET /api/admin/invites': async (req, res) => {
    if (!requireAdmin(req, res)) return;
    // resolve usedBy uid → name for display
    const invites = db.invites.map(i => ({
      ...i, usedByName: i.usedBy ? (db.users.find(u => u.id === i.usedBy) || {}).name || null : null
    }));
    json(res, 200, { invites, invite_only: INVITE_ONLY });
  },

  'POST /api/admin/invites/new': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    let code;
    // 16 hex chars = 64 bits, up from 8 chars / 32 bits. Passkey signup has no rate limiting by
    // design (that's the reverse proxy's job) and /api/register/options tells a caller whether a
    // code is good, so the code itself has to be the thing that isn't worth guessing. Codes already
    // in db.json keep working — validation is an exact string compare, never a length or format check.
    do { code = crypto.randomBytes(8).toString('hex').toUpperCase(); } while (db.invites.some(i => i.code === code));
    const invite = { code, note: text(body.note).slice(0, 60), createdBy: admin.id, created: new Date().toISOString() };
    db.invites.push(invite);
    await saveDb();
    audit(req, 'admin.invite.create', { user: admin, msg: code });
    json(res, 200, { invite });
  },

  'POST /api/admin/invites/revoke': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    const inv = db.invites.find(i => i.code === text(body.code).toUpperCase());
    if (!inv) return json(res, 404, { error: 'no such code' });
    if (inv.usedBy) return json(res, 400, { error: 'already used, cannot revoke' });
    db.invites = db.invites.filter(i => i.code !== inv.code);
    await saveDb();
    audit(req, 'admin.invite.revoke', { user: admin, msg: inv.code });
    json(res, 200, { ok: true });
  },
};

export const create = () => ({ routes });
