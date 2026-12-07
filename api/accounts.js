// Facts about one account that more than one area asks: is it an admin, can it sign in with a
// password, how many passkeys does it have, and what of it a client is shown.
import { db } from './storage.js';
import { ADMIN_UIDS, FIRST_USER_ADMIN, PASSWORD_LOGIN } from './config.js';
import { audit } from './modules/audit.js';

const isAdmin = user => !!user && (user.admin === true || ADMIN_UIDS.includes(user.id));
// The professional mark is independent of admin (an admin can hold both, and the first user of a
// self-hosted instance usually does). Only an admin sets it; every /api/pro route re-checks it.
const isProfessional = user => !!user && user.professional === true;
// Checked synchronously right before db.users.push, with no await in between, so two
// registrations racing each other cannot both see an empty instance.
function claimFirstAdmin(req, user) {
  if (!FIRST_USER_ADMIN || db.users.length !== 0) return;
  user.admin = true;
  audit(req, 'admin.first-user', { user });
}
// The declarations of age (X1, design.md D12): only that it was made and when, never a birth date.
// `age14` is made at sign-up; `adult` once, when a health consent is first given, and counts for
// every health consent of the account. Accounts older than the rule have neither.
const isAdult = user => !!user && typeof user.adult === 'string' && user.adult !== '';
const hasPassword = u => !!(u && u.pw && typeof u.pw.h === 'string');
// A password that counts for anything: one the instance still lets people sign in with. With
// PASSWORD_LOGIN off, a password kept from when it was on neither signs in nor proves anything
// (proveOwner), and does not keep a profile's last passkey in place.
const passwordWayIn = u => PASSWORD_LOGIN && hasPassword(u);
const acctKey = u => 'acct:' + u.id;
const passkeyCount = u => db.creds.filter(c => c.userId === u.id).length;
const publicUser = u => ({ id: u.id, name: u.name, admin: isAdmin(u), professional: isProfessional(u) });

export { isAdmin, isProfessional, isAdult, claimFirstAdmin, hasPassword, passwordWayIn, acctKey, passkeyCount, publicUser };
