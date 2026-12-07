import crypto from 'node:crypto';
import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import {
  hashPassword, verifyPassword, needsRehash, passwordProblem, passwordLength, nameKey, BusyError,
  MIN_LENGTH, MAX_LENGTH, makeResetCode, hashResetCode, resetCodeMatches, RESET_TTL_MS, warmUp,
  normalizeEmail, maskEmail
} from '../password.js';
import { dropDeviceLinks } from '../device-link.js';
import { ORIGIN, RP_ID, INVITE_ONLY, PASSWORD_LOGIN } from '../config.js';
import { db, saveDb } from '../storage.js';
import {
  isAdmin, claimFirstAdmin, hasPassword, passwordWayIn, acctKey, passkeyCount, publicUser
} from '../accounts.js';
import { json, readBody, text, b64uToBuf } from '../http.js';
import { sessionVersion, makeSession, sessionOf, readSession, requireAdmin, sessionCookie } from '../session.js';
import { takeChallenge, pairings } from '../ceremonies.js';
import { ADDR_FAILS, ACCOUNT_FAILS, limitAddress, tooMany, addressPaused, strikeAddress } from '../throttle.js';
import { audit } from './audit.js';
import { presence } from './presence.js';

/* ---------- password sign-in (#118) ---------- */
// Optional, per instance (PASSWORD_LOGIN) and per profile: nobody has a password until they set
// one. Passkeys stay the default and the recommended way in. What a password needs that a
// passkey does not — hashing, a policy, the throttle above, a reset an admin can hand out — lives
// in password.js and rate-limit.js; the routes are here because they share the session, invite
// and audit machinery of the passkey routes.
//
// The name someone signs in with is their profile name, compared the way nameKey() folds it.
// Profile names were never unique, so the rule is narrower than that: no two profiles *with a
// password* may share a name. Setting one is refused while the name is taken that way, which is
// also re-checked after every await, where another request could have taken it meanwhile.
//
// An unused reset code holds its profile's name too. The reset has already removed the old
// password, and a name another profile took in the meantime would make the code impossible to
// redeem — there is no rename — and leave that profile locked out. Sign-in itself only ever
// looks at profiles that have a password (passwordHolder).
const passwordHolder = k => db.users.find(u => hasPassword(u) && nameKey(u.name) === k) || null;
const holdsName = u => hasPassword(u) || !!(u.pwReset && u.pwReset.exp > Date.now());
// An e-mail is a second name to sign in with (see "e-mail as a sign-in name" below), so a name
// is also taken by another profile's e-mail — only ever relevant for a name with an "@" in it.
const nameTaken = (name, exceptId) => {
  const k = nameKey(name);
  return db.users.some(u => u.id !== exceptId && ((holdsName(u) && nameKey(u.name) === k) || u.email === k));
};

/* ---------- e-mail as a sign-in name ----------
   Optional, per profile, and only while PASSWORD_LOGIN is on: an address someone may type at the
   password sign-in instead of their profile name. Nothing is ever sent to it — no verification,
   no reset mail; resets stay the admin's one-time code — so the address is never proven to be
   theirs, and it does not need to be: it is only an identifier that points at an account, and the
   password is still what opens it. Stored as `u.email`, folded by normalizeEmail() (password.js).

   It is unique across every profile, and no profile's address may be another password-holding
   profile's name (nameTaken above says the same the other way round), so an identifier never
   points at two accounts. That uniqueness is the one thing an address reveals: setting one that
   is in use answers 409. The route could be made to hide it — accept the address silently and
   leave it pointing nowhere — but then someone who typed their own address on a second profile
   would be told it was saved and find it did not sign in, which is worse. So it answers, and the
   answer is made expensive instead: in Settings only a signed-in owner can ask (session +
   proveOwner, a passkey prompt or a checked password per try), an address already in use counts
   against the caller's address and account (20 free, then 30 s doubling to 15 min), and profile
   creation with a password and an address counts the same way against the caller's address.
   Signup needs no session, so it is the cheaper place to ask: it answers only after hashing the
   new password and, on an invite-only instance, only to someone holding a valid invite code
   (a refusal does not use it up); an open instance answers anyone. What that leaves is what the name-taken answer already gives
   away for names — "some profile here uses this", never which one — at a few tries an hour.

   Sign-in takes it in the same field as the name (loginTarget): an identifier with an "@" is
   looked up as an address first, then as a name, so a profile name that happens to contain an
   "@" still signs in. Wrong passwords count against the account the identifier resolves to, so
   switching between name and address does not reset the pause. The full address is never
   written to the audit log or the console (maskEmail), is not part of /api/me, the Coach, the
   MCP bridge or anything shared, and only its owner (GET /api/account/password) and an admin
   (the user list) ever see it. */
const emailHolder = e => db.users.find(u => hasPassword(u) && u.email === e) || null;
const emailTaken = (e, exceptId) => db.users.some(u => u.id !== exceptId && (u.email === e || (holdsName(u) && nameKey(u.name) === e)));
const EMAIL_ERRORS = {
  invalid: { error: 'that is not an e-mail address', code: 'email-invalid' },
  taken: { error: 'another profile already uses this e-mail address', code: 'email-taken' }
};
// Who a sign-in body names: `identifier` (what the app sends), `name` (what it sent before, and
// what older clients still send — an address typed there works too) or `email` (only an address).
// `key` is what wrong passwords are counted against: the account when there is one, otherwise the
// identifier as folded, so an unknown one is paused exactly like a known one.
function loginTarget(body) {
  const onlyEmail = body.identifier === undefined && body.name === undefined;
  const k = nameKey(text(body.identifier ?? body.name ?? body.email).slice(0, 300));
  if (!k) return null;
  const resolve = () => (k.includes('@') ? emailHolder(k) : null) || (onlyEmail ? null : passwordHolder(k));
  const user = resolve();
  return { k, user, resolve, email: k.includes('@'), key: user ? acctKey(user) : 'id:' + k };
}
const POLICY_ERRORS = {
  'too-short': `the password needs at least ${MIN_LENGTH} characters`,
  'too-long': `the password can have at most ${MAX_LENGTH} characters`,
  'too-common': 'this password is too easy to guess'
};
const policyError = (res, problem) => json(res, 400, { error: POLICY_ERRORS[problem], code: problem });
const WRONG = { error: 'wrong name or password', code: 'bad-credentials' };

// A new password ends every other session of the account, the way "sign out everywhere" does,
// pending pairing codes and device links included; the caller's own is re-issued by the route.
// Always a new record, never an edit of the old one: a check still running against the old one
// tells the two apart by that (see POST /api/login/password).
function setPassword(user, h) {
  user.pw = { h, set: new Date().toISOString() };
  delete user.pwReset;
  user.sv = sessionVersion(user) + 1;
  for (const [k, v] of pairings) if (v.uid === user.id) pairings.delete(k);
  dropDeviceLinks(db, user.id);
}

// A passkey assertion made just now by the signed-in account itself — how someone who has no
// password yet proves it is them before setting one. A session alone is not enough for that:
// it may be a cookie someone walked off with, and a password would turn it into a way in that
// outlives "sign out everywhere". Same ceremony as /api/login/verify, and the credential has
// to belong to this account.
async function passkeyStepUp(user, body) {
  const c = takeChallenge(body.cid);
  const cred = c?.kind === 'login' && db.creds.find(x => x.id === body.credential?.id && x.userId === user.id);
  if (!cred) return false;
  try {
    const v = await verifyAuthenticationResponse({
      response: body.credential, expectedChallenge: c.challenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID,
      requireUserVerification: false,
      credential: { id: cred.id, publicKey: b64uToBuf(cred.publicKey), counter: cred.counter, transports: cred.transports }
    });
    if (!v.verified) return false;
    cred.counter = v.authenticationInfo.newCounter;
    cred.lastUsed = new Date().toISOString();
    return true;
  } catch { return false; }
}

// One password check against the account key `k` (loginTarget), counted as a failure for it and for the caller's
// address before it runs, so that checks sent side by side cannot all start under the same
// allowance (see the throttle above). Answers 429 itself and returns null when either is paused.
// The caller settles it once: failed() for a wrong password, ok() for a right one, void() when the
// answer says nothing against the password — the queue was full, the account is disabled, or the
// password changed while it was being checked.
function passwordAttempt(req, res, k) {
  const addr = 'password|' + limitAddress(req);
  const wait = ACCOUNT_FAILS.retryAfter(k) || ADDR_FAILS.retryAfter(addr);
  if (wait) { tooMany(res, wait); return null; }
  const byName = ACCOUNT_FAILS.attempt(k);
  const byAddr = ADDR_FAILS.attempt(addr);
  const settle = () => { byName.undo(); byAddr.undo(); };
  return {
    // Every slot and the queue behind them taken (BusyError) is not a wrong password.
    async verify(pw, stored) {
      // Longer than any password that can be set: wrong, without hashing a megabyte to find out.
      try { return passwordLength(pw) <= MAX_LENGTH && await verifyPassword(pw, stored); }
      catch (e) { settle(); throw e; }
    },
    // The audit line names the account only when there is one — what someone typed into the
    // name field is sometimes their password. `ev`/`act` are for a password that was not a
    // sign-in at all: the current one, proving a change (proveOwner) is logged as that change.
    failed(user, msg, unknown = 'unknown-name', { ev = 'auth.password.fail', act } = {}) {
      audit(req, ev, user ? { ok: false, user, msg, act } : { ok: false, msg: unknown, act });
      if (byName.lock) audit(req, 'auth.password.locked', user ? { ok: false, user } : { ok: false, msg: unknown });
      if (byAddr.lock) audit(req, 'auth.throttled', { ok: false, msg: 'password' });
    },
    // A right password starts the name over; the address keeps whatever else it has run up.
    ok() { ACCOUNT_FAILS.clear(k); byAddr.undo(); },
    void: settle
  };
}

// Proof that whoever holds this session is the account's owner right now, for the changes that
// add or take away a lasting way in — setting a password, adding a passkey, making a device link,
// removing a passkey or the password. A session on its own is not enough for those: it may be a
// cookie someone walked off with. An addition would outlive "sign out everywhere"; a removal
// would let whoever holds the cookie choose which of the owner's ways in is left — an old
// security key rather than the phone the owner carries — or take away the password that signs
// them in where passkeys do not work.
//
// Either a passkey assertion made for this request (`cid` from /api/login/options, `credential`
// signed by one of this account's passkeys), or the current password — only while the instance
// offers password sign-in. With PASSWORD_LOGIN off, a password kept from when it was on is a
// secret nothing else checks any more, possibly an old or reused one, so it proves nothing either:
// a stolen cookie and a guessed password must not add a passkey on an instance that switched
// passwords off. A profile that only ever had a password is moved onto a passkey while the flag
// is still on (docs/SELF_HOSTING.md). Answers the refusal itself and returns null, or says which
// proof it was ('passkey' | 'password'). Wrong passwords count toward the sign-in pause.
// `act` names the change being confirmed ('email', 'password-set', 'passkey-remove', …): a failed
// proof is logged as `auth.proof.fail` for that change, not as a failed sign-in — the owner was
// signed in all along, and "Password sign-in failed" sent an admin looking for the wrong thing.
async function proveOwner(req, res, user, body, act) {
  if (body.credential) {
    if (await passkeyStepUp(user, body)) return 'passkey';
    audit(req, 'auth.proof.fail', { ok: false, user, msg: 'step-up-failed', act });
    json(res, 403, { error: 'the passkey could not be verified', code: 'passkey' });
    return null;
  }
  if (!passwordWayIn(user)) {
    json(res, 403, { error: 'confirm with your passkey first', code: 'passkey-required' });
    return null;
  }
  const current = typeof body.current === 'string' ? body.current : '';
  const wrongCurrent = () => { json(res, 403, { error: 'your current password is not right', code: 'current-wrong' }); return null; };
  if (!current) {
    json(res, 403, { error: 'enter your current password', code: 'current-required' });
    return null;
  }
  const check = passwordAttempt(req, res, acctKey(user));
  if (!check) return null;
  const rec = user.pw;
  if (!(await check.verify(current, rec.h))) {
    check.failed(user, 'bad-current', undefined, { ev: 'auth.proof.fail', act });
    return wrongCurrent();
  }
  // Changed or removed while it was being checked: it is no longer the current password.
  if (user.pw !== rec) { check.void(); return wrongCurrent(); }
  check.ok();
  return 'password';
}

if (PASSWORD_LOGIN) warmUp();

// Taking the address away: the profile then signs in by its name only. Asks the same proof as
// setting one; a profile without an address gets 200 with none asked.
async function removeEmail(req, res, user, body) {
  if (!user.email) return json(res, 200, { ok: true, email: null });
  const proof = await proveOwner(req, res, user, body, 'email-remove');
  if (!proof) return;
  if (readSession(req) !== user) return json(res, 401, { error: 'not signed in' });
  delete user.email;
  await saveDb();
  audit(req, 'auth.email.remove', { user, msg: proof });
  json(res, 200, { ok: true, email: null });
}

const passwordRoutes = {
  'POST /api/login/password': async (req, res) => {
    const body = await readBody(req);
    const target = loginTarget(body);
    const pw = typeof body.password === 'string' ? body.password : '';
    if (!target || !pw) return json(res, 400, { error: 'name and password required', code: 'missing' });
    const check = passwordAttempt(req, res, target.key);
    if (!check) return;
    const { user } = target;
    const rec = user?.pw;
    if (!(await check.verify(pw, rec?.h))) {
      check.failed(user, 'bad-password', target.email ? 'unknown-email' : 'unknown-name');
      return json(res, 401, WRONG);
    }
    // Right for the password read before the await — which a change, an admin reset or a removal
    // may have replaced since (each puts a new record in user.pw or none; only a rehash edits it
    // in place). A session signed now would carry the account's *new* session version and outlive
    // the "signed out everywhere" that came with it, so the old password gets nothing; it is not
    // counted as a wrong one either.
    const still = () => hasPassword(user) && user.pw === rec && target.resolve() === user;
    if (!still()) {
      check.void();
      return json(res, 401, WRONG);
    }
    if (user.disabled) {
      check.void();
      audit(req, 'auth.password.fail', { ok: false, user, msg: 'account-disabled' });
      return json(res, 403, { error: 'this account has been disabled', code: 'disabled' });
    }
    check.ok();
    // A hash made with older parameters is replaced now, while the password is at hand.
    if (needsRehash(rec.h)) {
      try {
        const h = await hashPassword(pw);
        if (still()) { rec.h = h; await saveDb(); }
      } catch (e) { if (!(e instanceof BusyError)) throw e; }
      // The same question again: the password may have changed while the new hash was made.
      if (!still()) return json(res, 401, WRONG);
    }
    audit(req, 'auth.password.ok', { user });
    json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(user) });
  },

  // For browsers that cannot make a passkey at all: plain http on a LAN address, some Firefox
  // setups. Same invite rules as /api/register/*, checked again and burned after the hash.
  'POST /api/register/password': async (req, res) => {
    const body = await readBody(req);
    const name = text(body.name).trim().slice(0, 40);
    if (!name) return json(res, 400, { error: 'name required', code: 'missing' });
    // The declaration of being at least 14, as on the passkey route (X1, design.md D12).
    if (body.age14 !== true) {
      audit(req, 'auth.register.denied', { ok: false, name, msg: 'age-declaration-missing' });
      return json(res, 400, { error: 'you must declare that you are at least 14 years old', code: 'age14' });
    }
    const code = text(body.code).trim().toUpperCase();
    const invite = () => db.invites.find(i => i.code === code && !i.usedBy && !i.revoked);
    if (INVITE_ONLY && addressPaused(req, res, 'signup')) return;
    if (INVITE_ONLY && !invite()) {
      audit(req, 'auth.register.denied', { ok: false, name, msg: 'invite-rejected' });
      strikeAddress(req, 'signup');
      return json(res, 403, { error: 'a valid invite code is required', code: 'invite' });
    }
    const problem = passwordProblem(body.password, name);
    if (problem) return policyError(res, problem);
    const taken = () => json(res, 409, { error: 'another profile already signs in with this name', code: 'name-taken' });
    if (nameTaken(name)) return taken();
    // An e-mail is optional here. One already in use counts against the address, the way it
    // does in Settings: this route needs no session, so it is the cheaper place to ask. Whether
    // it is in use is only answered after the hash and the invite check that follows it, so on
    // an invite-only instance nobody without a valid code learns anything about addresses.
    const hasEmail = typeof body.email === 'string' && body.email.trim() !== '';
    const email = hasEmail ? normalizeEmail(body.email) : null;
    if (hasEmail && !email) return json(res, 400, EMAIL_ERRORS.invalid);
    const emailRefused = () => {
      strikeAddress(req, 'email');
      audit(req, 'auth.register.fail', { ok: false, name, msg: 'email-taken' });
      return json(res, 409, EMAIL_ERRORS.taken);
    };
    if (email && addressPaused(req, res, 'email')) return;
    const h = await hashPassword(body.password);
    let inv = null;
    if (INVITE_ONLY) {
      inv = invite();
      if (!inv) {
        audit(req, 'auth.register.fail', { ok: false, name, msg: 'invite-invalid' });
        return json(res, 403, { error: 'invite code is no longer valid, ask for a new one', code: 'invite' });
      }
    }
    if (nameTaken(name)) return taken();
    // No await from here to the push: nothing can take the address between this check and it.
    if (email && emailTaken(email)) return emailRefused();
    const created = new Date().toISOString();
    const user = { id: crypto.randomBytes(12).toString('base64url'), name, created, age14: created, pw: { h, set: created }, ...(email ? { email } : {}) };
    if (inv) { user.invitedBy = inv.code; inv.usedBy = user.id; inv.usedAt = created; }
    claimFirstAdmin(req, user);
    db.users.push(user);
    await saveDb();
    audit(req, 'auth.register.ok', { user, msg: inv ? inv.code + ' · password' : 'password' });
    json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(user) });
  },

  // What Settings shows: whether a password is set, and whether it could be removed.
  'GET /api/account/password': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    json(res, 200, {
      set: hasPassword(user), setAt: user.pw?.set || null, passkeys: passkeyCount(user),
      name: user.name, nameTaken: nameTaken(user.name, user.id),
      // Only the owner's own session is ever handed their address.
      email: user.email || null
    });
  },

  // Set or change. Proof first: the current password when there is one, or a passkey assertion
  // made for this request (which is also how a forgotten password is replaced by its owner).
  'POST /api/account/password': async (req, res) => {
    const s = sessionOf(req);
    if (!s) return json(res, 401, { error: 'not signed in' });
    const { user } = s;
    const body = await readBody(req);
    const problem = passwordProblem(body.next, user.name);
    if (problem) return policyError(res, problem);
    const taken = () => json(res, 409, { error: 'another profile already signs in with this name', code: 'name-taken' });
    if (nameTaken(user.name, user.id)) return taken();
    const proof = await proveOwner(req, res, user, body, 'password');
    if (!proof) return;
    const h = await hashPassword(body.next);
    // Everything above awaited: an admin reset, a disable or "sign out everywhere" may have ended
    // this session in the meantime, and a password set now would outlive that.
    if (sessionOf(req)?.user !== user) return json(res, 401, { error: 'not signed in' });
    if (nameTaken(user.name, user.id)) return taken();
    const first = !hasPassword(user);
    setPassword(user, h);
    // Whatever pause wrong guesses put on this account was about a password that no longer exists.
    ACCOUNT_FAILS.clear(acctKey(user));
    await saveDb();
    audit(req, first ? 'auth.password.set' : 'auth.password.change', { user, msg: proof });
    // This session carries on under the new version: a new cookie, or a new token for a phone.
    if (s.bearer) return json(res, 200, { ok: true, token: makeSession(user) });
    json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(user) });
  },

  // Never the last way in: a profile with no passkey keeps its password, because nothing else
  // could sign it in again. Same proof as setting one (proveOwner) — the password itself, or a
  // passkey assertion made for this request — asked only once the removal could go ahead, so a
  // refusal the profile's state already decides spends no passkey prompt and no password check.
  // Existing sessions are left alone; "sign out everywhere" ends them.
  'DELETE /api/account/password': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    const lastWayIn = () => json(res, 409, { error: 'the password is the only way into this profile', code: 'last-way-in' });
    if (!hasPassword(user)) return json(res, 200, { ok: true });
    if (!passkeyCount(user)) return lastWayIn();
    const proof = await proveOwner(req, res, user, body, 'password-remove');
    if (!proof) return;
    // Everything above awaited: the session may have ended, and the profile's last passkey may
    // have been removed by a request that ran alongside this one.
    if (readSession(req) !== user) return json(res, 401, { error: 'not signed in' });
    if (proof === 'passkey') await saveDb();   // the confirming passkey's counter and last use
    if (!hasPassword(user)) return json(res, 200, { ok: true });
    if (!passkeyCount(user)) return lastWayIn();
    delete user.pw;
    await saveDb();
    audit(req, 'auth.password.remove', { user });
    json(res, 200, { ok: true });
  },

  // Set, change (`email`) or remove (`email` empty or null, or DELETE) the address this profile
  // may sign in with. The same proof as a password (proveOwner): an address that points at the
  // account is part of how someone gets in, and a copied session must not choose it. An address
  // already in use is refused only after the proof, and counts against the caller's address and
  // account, so asking whether an address is in use costs a passkey prompt or a password check
  // and runs out after a few tries (see "e-mail as a sign-in name" above).
  'POST /api/account/email': async (req, res) => {
    const s = sessionOf(req);
    if (!s) return json(res, 401, { error: 'not signed in' });
    const { user } = s;
    const body = await readBody(req);
    if (body.email == null || (typeof body.email === 'string' && body.email.trim() === '')) return removeEmail(req, res, user, body);
    const email = normalizeEmail(body.email);
    if (!email) return json(res, 400, EMAIL_ERRORS.invalid);
    if (email === user.email) return json(res, 200, { ok: true, email });
    const acct = 'email|' + acctKey(user);
    const paused = () => {
      const wait = ADDR_FAILS.retryAfter(acct);
      if (wait) tooMany(res, wait);
      return wait > 0 || addressPaused(req, res, 'email');
    };
    if (paused()) return;
    const proof = await proveOwner(req, res, user, body, 'email');
    if (!proof) return;
    if (sessionOf(req)?.user !== user) return json(res, 401, { error: 'not signed in' });
    if (paused()) return;
    if (emailTaken(email, user.id)) {
      if (proof === 'passkey') await saveDb();   // the confirming passkey's counter and last use
      strikeAddress(req, 'email');
      ADDR_FAILS.fail(acct);
      audit(req, 'auth.email.fail', { ok: false, user, msg: 'email-taken' });
      return json(res, 409, EMAIL_ERRORS.taken);
    }
    const first = !user.email;
    user.email = email;
    await saveDb();
    audit(req, first ? 'auth.email.set' : 'auth.email.change', { user, msg: proof + ' · ' + maskEmail(email) });
    json(res, 200, { ok: true, email });
  },
  'DELETE /api/account/email': async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    removeEmail(req, res, user, await readBody(req));
  },

  // An admin hands out a one-time code; the person redeems it below with a password of their
  // choosing. Issuing it ends the old password and every session of the account at once: a
  // reset is asked for when access is lost or in doubt, and a password someone else may know
  // should not keep working for the day the code is valid. Passkeys are left alone. The code is
  // shown once and stored only as a hash. Admin accounts are refused, as they are by disable —
  // one admin must not be able to take over another's login.
  'POST /api/admin/user/password-reset': async (req, res) => {
    const admin = requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    const u = db.users.find(x => x.id === body.id);
    if (!u) return json(res, 404, { error: 'no such user' });
    if (isAdmin(u)) return json(res, 400, { error: 'an admin sets their own password in Settings' });
    if (nameTaken(u.name, u.id)) return json(res, 409, { error: 'another profile already signs in with this name', code: 'name-taken' });
    const code = makeResetCode();
    delete u.pw;
    u.pwReset = { h: hashResetCode(code), exp: Date.now() + RESET_TTL_MS, by: admin.id };
    u.sv = sessionVersion(u) + 1;
    for (const [k, v] of pairings) if (v.uid === u.id) pairings.delete(k);
    dropDeviceLinks(db, u.id);
    presence.delete(u.id);
    await saveDb();
    audit(req, 'admin.password.reset', { user: admin, target: u });
    json(res, 200, { ok: true, name: u.name, code, expires: u.pwReset.exp });
  },

  'POST /api/login/password-reset': async (req, res) => {
    const body = await readBody(req);
    // The name or the e-mail, in the same fields sign-in takes them (loginTarget).
    const k = nameKey(text(body.identifier ?? body.name ?? body.email).slice(0, 300));
    const code = text(body.code).slice(0, 64);
    if (!k || !code) return json(res, 400, { error: 'name and code required', code: 'missing' });
    // Wrong codes count against the address only. A per-name pause would add nothing against a
    // 60-bit code that lives a day, and would let anyone who knows the name keep the real code
    // refused for that whole day — after the reset has already removed the old password.
    if (addressPaused(req, res, 'password')) return;
    const find = () => db.users.find(u => u.pwReset && (nameKey(u.name) === k || u.email === k) && resetCodeMatches(code, u.pwReset)) || null;
    const user = find();
    const invalid = () => json(res, 400, { error: 'that reset code is wrong or has expired', code: 'reset-invalid' });
    const taken = () => json(res, 409, { error: 'another profile already signs in with this name', code: 'name-taken' });
    if (!user) {
      strikeAddress(req, 'password');
      audit(req, 'auth.password.reset', { ok: false, msg: 'reset-invalid' });
      return invalid();
    }
    if (user.disabled) {
      audit(req, 'auth.password.reset', { ok: false, user, msg: 'account-disabled' });
      return json(res, 403, { error: 'this account has been disabled', code: 'disabled' });
    }
    // The code is good and stays good until a password is actually set with it.
    const problem = passwordProblem(body.next, user.name);
    if (problem) return policyError(res, problem);
    if (nameTaken(user.name, user.id)) return taken();
    const h = await hashPassword(body.next);
    // Single use: a second request that raced this one through the hash finds the code gone.
    if (find() !== user) return invalid();
    if (nameTaken(user.name, user.id)) return taken();
    setPassword(user, h);
    ACCOUNT_FAILS.clear(acctKey(user));
    await saveDb();
    audit(req, 'auth.password.reset', { user });
    json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(user) });
  }
};

export { proveOwner };
// Absent entirely while PASSWORD_LOGIN is off, so each of them is a plain 404.
export const create = () => ({ routes: PASSWORD_LOGIN ? passwordRoutes : {} });
