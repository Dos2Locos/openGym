// Professional links, codes and the access record (B3), straight on the pool. These rows are
// relational (looked up by pair, one live link per pair, cascades on both accounts) and the access
// record has to be written inside the transaction of the read it records, so none of it goes
// through the in-memory `db` object of db/accounts.js.
import crypto from 'node:crypto';
import { withTx } from './pool.js';

export const SCOPES = ['training', 'health'];
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base32: no I, L, O, U
export const CODE_LENGTH = 12;
export const CODE_DEFAULT_DAYS = 14;
export const CODE_MAX_DAYS = 30;
const DAY_MS = 86400000;

const newId = () => crypto.randomBytes(12).toString('base64url');
const hashCode = code => crypto.createHash('sha256').update(code).digest('hex');
export const normalizeCode = s => String(s ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

/** 12 characters of Crockford base32 from the system's random source: 60 bits. */
export function generateCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[bytes[i] & 31];
  return s;
}

/** The scopes in `list` that exist, once each. Anything else is dropped. */
export function cleanScopes(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter(s => SCOPES.includes(s)))];
}

const LINK = `id, professional_id AS "professionalId", athlete_id AS "athleteId", status, scopes,
  requested_by AS "requestedBy", created_at AS "createdAt", consented_at AS "consentedAt",
  revoked_at AS "revokedAt", revoked_by AS "revokedBy"`;
const CODE = `id, professional_id AS "professionalId", last4, created_at AS "createdAt",
  expires_at AS "expiresAt", max_uses AS "maxUses", uses, revoked_at AS "revokedAt"`;

export function createProfessionalStore(pool) {
  // ---- links ----------------------------------------------------------------------------------

  /** A new `pending` link with no scopes. Null when the pair already has a link that is not revoked. */
  async function requestLink({ professionalId, athleteId, requestedBy }) {
    if (professionalId === athleteId) return null;
    const { rows } = await pool.query(
      `INSERT INTO professional_links (id, professional_id, athlete_id, status, requested_by)
       VALUES ($1, $2, $3, 'pending', $4) ON CONFLICT DO NOTHING RETURNING ${LINK}`,
      [newId(), professionalId, athleteId, requestedBy]);
    return rows[0] || null;
  }

  async function getLink(id) {
    const { rows } = await pool.query(`SELECT ${LINK} FROM professional_links WHERE id = $1`, [id]);
    return rows[0] || null;
  }

  /** The link between the pair that is not revoked, if any. */
  async function liveLink(professionalId, athleteId) {
    const { rows } = await pool.query(
      `SELECT ${LINK} FROM professional_links WHERE professional_id = $1 AND athlete_id = $2 AND status <> 'revoked'`,
      [professionalId, athleteId]);
    return rows[0] || null;
  }

  const listBy = (col, uid, all) => pool.query(
    `SELECT ${LINK} FROM professional_links WHERE ${col} = $1 ${all ? '' : "AND status <> 'revoked'"} ORDER BY created_at, id`, [uid]).then(r => r.rows);
  const forProfessional = (uid, { revoked = false } = {}) => listBy('professional_id', uid, revoked);
  const forAthlete = (uid, { revoked = false } = {}) => listBy('athlete_id', uid, revoked);
  const listAll = async () => (await pool.query(`SELECT ${LINK} FROM professional_links WHERE status <> 'revoked' ORDER BY created_at, id`)).rows;

  /** The athlete accepts a pending link and chooses its scopes. Null when it is not theirs or not pending. */
  async function accept(id, athleteId, scopes) {
    const { rows } = await pool.query(
      `UPDATE professional_links SET status = 'active', scopes = $3, consented_at = now()
       WHERE id = $1 AND athlete_id = $2 AND status = 'pending' RETURNING ${LINK}`,
      [id, athleteId, cleanScopes(scopes)]);
    return rows[0] || null;
  }

  /** The athlete replaces the scopes of an active link (removing one never breaks the link). */
  async function setScopes(id, athleteId, scopes) {
    const { rows } = await pool.query(
      `UPDATE professional_links SET scopes = $3 WHERE id = $1 AND athlete_id = $2 AND status = 'active' RETURNING ${LINK}`,
      [id, athleteId, cleanScopes(scopes)]);
    return rows[0] || null;
  }

  /** Breaks or declines a link. `by` is the account that did it. Null when it was already revoked or does not exist. */
  async function revoke(id, by) {
    const { rows } = await pool.query(
      `UPDATE professional_links SET status = 'revoked', scopes = '{}', revoked_at = now(), revoked_by = $2
       WHERE id = $1 AND status <> 'revoked' RETURNING ${LINK}`, [id, by]);
    return rows[0] || null;
  }

  /** Withdraws a pending link (admin, professional). Null when it is active, revoked or missing. */
  async function withdrawPending(id) {
    const { rows } = await pool.query(`DELETE FROM professional_links WHERE id = $1 AND status = 'pending' RETURNING ${LINK}`, [id]);
    return rows[0] || null;
  }

  /** What deleting `uid` would remove: its links (either side) and its codes. */
  async function countFor(uid) {
    const { rows } = await pool.query(
      `SELECT (SELECT count(*)::int FROM professional_links WHERE professional_id = $1 OR athlete_id = $1) AS links,
              (SELECT count(*)::int FROM professional_codes WHERE professional_id = $1) AS codes`, [uid]);
    return rows[0];
  }

  // ---- codes ----------------------------------------------------------------------------------

  /** Makes a code. The full value is in the return value and nowhere else, ever. */
  async function createCode({ professionalId, days = CODE_DEFAULT_DAYS, maxUses = null, now = Date.now() }) {
    const d = Number(days);
    if (!(d > 0) || d > CODE_MAX_DAYS) throw new RangeError(`days must be between 0 and ${CODE_MAX_DAYS}`);
    if (maxUses != null && !(Number.isInteger(maxUses) && maxUses > 0)) throw new RangeError('maxUses must be a positive integer');
    const code = generateCode();
    const { rows } = await pool.query(
      `INSERT INTO professional_codes (id, professional_id, code_hash, last4, expires_at, max_uses)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${CODE}`,
      [newId(), professionalId, hashCode(code), code.slice(-4), new Date(now + d * DAY_MS), maxUses]);
    return { ...rows[0], code };
  }

  const listCodes = async professionalId => (await pool.query(
    `SELECT ${CODE} FROM professional_codes WHERE professional_id = $1 ORDER BY created_at DESC, id`, [professionalId])).rows;

  /** Null when the code is not that professional's or was revoked already. */
  async function revokeCode(id, professionalId) {
    const { rows } = await pool.query(
      `UPDATE professional_codes SET revoked_at = now() WHERE id = $1 AND professional_id = $2 AND revoked_at IS NULL RETURNING ${CODE}`,
      [id, professionalId]);
    return rows[0] || null;
  }

  /**
   * Spends one use of a code. The check and the increment are one statement, so two redemptions of
   * a `max_uses` 1 code cannot both succeed. Null for a code that does not exist, expired, was
   * revoked or ran out: the caller cannot tell which, and neither can the person who typed it.
   */
  async function spendCode(raw, client = pool) {
    const { rows } = await client.query(
      `UPDATE professional_codes SET uses = uses + 1
       WHERE code_hash = $1 AND revoked_at IS NULL AND expires_at > now() AND (max_uses IS NULL OR uses < max_uses)
       RETURNING ${CODE}`, [hashCode(normalizeCode(raw))]);
    return rows[0] || null;
  }

  /**
   * An athlete redeems a code: the use is spent and the link born `active` with their scopes in one
   * transaction, so a failure leaves the code as it was. Null for an unusable code, a code of the
   * athlete's own, or a pair that already has a live link (the use is not spent then either).
   */
  async function redeem(raw, athleteId, scopes) {
    const NONE = new Error('no redemption');
    return withTx(pool, async c => {
      const code = await spendCode(raw, c);
      if (!code || code.professionalId === athleteId) throw NONE;
      const { rows } = await c.query(
        `INSERT INTO professional_links (id, professional_id, athlete_id, status, scopes, requested_by, consented_at)
         VALUES ($1, $2, $3, 'active', $4, 'athlete', now()) ON CONFLICT DO NOTHING RETURNING ${LINK}`,
        [newId(), code.professionalId, athleteId, cleanScopes(scopes)]);
      if (!rows.length) throw NONE;
      return rows[0];
    }).catch(e => { if (e === NONE) return null; throw e; });
  }

  // ---- access record --------------------------------------------------------------------------

  /** Writes one entry using `client`, which must be the transaction of the read it records. */
  const logAccess = (client, { professionalId, athleteId, professionalName = '', athleteName = '', scope, route }) =>
    client.query(
      `INSERT INTO professional_access_log (professional_id, athlete_id, professional_name, athlete_name, scope, route)
       VALUES ($1, $2, $3, $4, $5, $6)`, [professionalId, athleteId, professionalName, athleteName, scope, route]);

  /**
   * One athlete's stored document, read for a professional, with the access recorded in the same
   * transaction: the entry is written, the document read, and both are committed together, so no
   * document leaves without its entry and a failed entry delivers nothing. The link is checked again
   * here with its row held, so a link broken at this very moment lands before the read or after it,
   * never between the check and the read. `{ denied: true }` when the link no longer grants `scope`;
   * otherwise `{ doc }` (null for an athlete that never synced).
   */
  const readStateLogged = ({ professionalId, athleteId, professionalName = '', athleteName = '', scope, route }) =>
    withTx(pool, async c => {
      const { rows } = await c.query(
        `SELECT scopes FROM professional_links WHERE professional_id = $1 AND athlete_id = $2 AND status = 'active' FOR SHARE`,
        [professionalId, athleteId]);
      if (!rows.length || !rows[0].scopes.includes(scope)) return { denied: true };
      await logAccess(c, { professionalId, athleteId, professionalName, athleteName, scope, route });
      const st = await c.query('SELECT doc FROM athlete_state WHERE user_id = $1', [athleteId]);
      return { doc: st.rows[0]?.doc ?? null };
    });

  const accessFor = async (athleteId, limit = 200) => (await pool.query(
    `SELECT id, ts, professional_id AS "professionalId", professional_name AS "professionalName", scope, route
     FROM professional_access_log WHERE athlete_id = $1 ORDER BY ts DESC, id DESC LIMIT $2`, [athleteId, limit])).rows;

  return { requestLink, getLink, liveLink, forProfessional, forAthlete, listAll, accept, setScopes, revoke,
    withdrawPending, countFor, createCode, listCodes, revokeCode, spendCode, redeem, logAccess, readStateLogged, accessFor };
}
