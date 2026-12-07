// The sign-in throttle and the rate-limited audit of anonymous failures.
import { createBackoff, createWindow } from './rate-limit.js';
import { TRUST_PROXY } from './config.js';
import { db } from './storage.js';
import { hasPassword } from './accounts.js';
import { json } from './http.js';
import { ipv6Groups } from './ip.js';
import { audit } from './modules/audit.js';

/* ---------- sign-in throttle ---------- */
// The password routes are counted (rate-limit.js) — only on an instance with PASSWORD_LOGIN on,
// since none of them exists otherwise — and so are the two that redeem a device link (#95).
// Passkey sign-in, passkey registration and phone pairing stay out of it, as they always were:
// nothing there is worth guessing (an assertion is a signature, an invite code 64 random bits, a
// pairing code 40 bits that live five minutes, one per profile), and behind a proxy that hands the
// API one address for every visitor a per-address count on them would let one stranger pause
// everybody's way in. Their failures are still written to the audit log, but only a few per
// address a minute (auditFail below), so a flood of junk cannot push everything else out of it. A
// device-link code is 60 bits that live ten minutes, no more worth guessing than a pairing code,
// but it is counted the way a reset code is: every wrong one is a guess at a way into somebody's
// profile, and the pause it can start only ever stops link redemption, never a sign-in.
// Three counts:
//
//   AUTH_BURST   every request to a counted route, 60 a minute per address. Enough for a
//                household behind one proxy; not enough to run scrypt as fast as one client
//                can ask.
//   ADDR_FAILS   wrong answers per address and per kind (a password or reset code, an invite
//                code on password signup, a device-link code): 20 free, then a pause of 30 s
//                that doubles up to 15 min.
//   ACCOUNT_FAILS  wrong passwords per *account*, whoever sends them: 5 free, then 1 min
//                doubling up to 1 h, forgotten after a day without one or on the next success.
//                This is the one that protects a password — an address is cheap to change, an
//                account is not. It is keyed by the account the name or e-mail resolves to
//                (`acct:<id>`), so typing the e-mail after the name was paused meets the same
//                pause; an identifier that resolves to nobody is counted as typed (`id:<fold>`),
//                so a pause looks the same whether an account is there or not. The count of an
//                account with a password is never evicted to make room for others. Passkeys
//                are never paused by it.
//
// A password check is counted against the name and the address the moment it starts, not when
// its answer comes back (passwordAttempt below): scrypt takes a tenth of a second, and counting
// afterwards let a burst sent at once be checked in full under a single allowance.
//
// Behind a proxy every request can come from the same address (the bundled web container passes
// the real one on; a second proxy in front of it may not). Then the per-address counts act for
// the whole instance: one client can pause *password* sign-in for everybody for a while, and the
// per-name pause is what still protects each password.
const AUTH_BURST = createWindow({ max: 60, windowMs: 60000 });
const ADDR_FAILS = createBackoff({ free: 20, baseMs: 30000, maxMs: 15 * 60000, forgetMs: 3600000 });
const ACCOUNT_FAILS = createBackoff({
  free: 5, baseMs: 60000, maxMs: 3600000, forgetMs: 24 * 3600000,
  // At most one per profile with a password, so this cannot grow without bound.
  keep: k => k.startsWith('acct:') && hasPassword(db.users.find(u => u.id === k.slice(5)))
});
setInterval(() => { AUTH_BURST.sweep(); ADDR_FAILS.sweep(); ACCOUNT_FAILS.sweep(); }, 60000).unref();

// Route -> the kind of failure it can count. Every route listed here also spends the burst
// budget; `null` spends only that.
const THROTTLED = {
  'POST /api/login/password': 'password', 'POST /api/login/password-reset': 'password',
  'POST /api/register/password': 'signup',
  'POST /api/account/password': 'password', 'DELETE /api/account/password': null,
  // Setting an e-mail only spends the budget and asks the address's e-mail pause; an address
  // already in use counts against it (see POST /api/account/email).
  'POST /api/account/email': 'email', 'DELETE /api/account/email': null,
  // Redeeming a device link (#95). Adding or removing a passkey and making a link only spend the
  // budget: the password that may prove them counts its own failures (passwordAttempt).
  // Redeeming a professional's code (B3): a guess at a way into someone's athlete list.
  'POST /api/me/pro/redeem': 'code',
  'POST /api/device-link/options': 'link', 'POST /api/device-link/verify': 'link',
  'POST /api/account/passkeys/options': null, 'POST /api/account/device-link': null,
  'DELETE /api/account/passkeys': null
};

// Which address the throttle counts against. Unlike clientIp() above, which only labels a log
// line, this decides who is refused, so a header is believed only when TRUST_PROXY says the API
// sits behind a proxy that sets it. X-Forwarded-For is read from the right: the last entry is
// the one the trusted proxy added, anything before it is whatever the client claimed. An IPv6
// client is counted by its /64, which is what one household or one VPS is handed — counting the
// full address would give an attacker 2^64 fresh starts.
function limitAddress(req) {
  const sock = String(req.socket?.remoteAddress || '');
  let raw = sock;
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(v => v.trim()).filter(Boolean);
    raw = String(req.headers['cf-connecting-ip'] || '').trim() || xff[xff.length - 1]
      || String(req.headers['x-real-ip'] || '').trim() || sock;
  }
  raw = raw.replace(/^\[|\]$/g, '');
  const g = ipv6Groups(raw.toLowerCase());
  if (g) {
    if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
    return g.slice(0, 4).map(x => x.toString(16)).join(':') + '::/64';
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ? raw : 'unknown';
}
function tooMany(res, secs) {
  json(res, 429, { error: 'too many attempts, try again later', code: 'locked', retryAfter: secs }, { 'Retry-After': String(secs) });
}
// Whether the caller's address is paused for `kind`, answering 429 when it is. A route asks this
// again right before the check it guards, with no await in between: the dispatcher asked before
// the body was read, and requests sent at once all pass that one together.
function addressPaused(req, res, kind) {
  const wait = ADDR_FAILS.retryAfter(kind + '|' + limitAddress(req));
  if (wait) tooMany(res, wait);
  return wait > 0;
}
// One wrong answer against the caller's address. The pause it starts, if any, is recorded once
// — not every refused request after it, which anyone could use to fill the log.
function strikeAddress(req, kind) {
  const lock = ADDR_FAILS.fail(kind + '|' + limitAddress(req));
  if (lock) audit(req, 'auth.throttled', { ok: false, msg: kind });
}

// A failure on a route anyone can call without a session (passkey sign-in and sign-up, pairing)
// is audited like any other, but only the first few per address and event a minute, and only so
// many from everybody together. The log keeps the newest AUDIT_MAX rows, so without this a few
// thousand junk requests (no Origin needed: these routes are CSRF-exempt) pushed every sign-in,
// admin action and deletion out of it in seconds. Nobody is refused anything here: what is
// dropped is a row that says the same thing as the ten before it.
const FAIL_AUDIT = createWindow({ max: 10, windowMs: 60000 });
const FAIL_AUDIT_ALL = createWindow({ max: 120, windowMs: 60000 });
setInterval(() => { FAIL_AUDIT.sweep(); FAIL_AUDIT_ALL.sweep(); }, 60000).unref();
function auditFail(req, ev, f) {
  if (FAIL_AUDIT.take(ev + '|' + limitAddress(req)) || FAIL_AUDIT_ALL.take(ev)) return;
  audit(req, ev, f);
}

export {
  AUTH_BURST, ADDR_FAILS, ACCOUNT_FAILS, THROTTLED, limitAddress, tooMany, addressPaused,
  strikeAddress, auditFail
};
