/* The catalogue of health data (X1, design.md D1): the one definition of "this field is health
 * data" that every outgoing route reads: the Coach's payload today, the professional's `health`
 * scope tomorrow. Declaring a field here is what puts it under the health consent; a field that
 * is not declared is not protected, which is why frontend/src/lib/health-fields.test.js walks the
 * known shape of the state and fails on a field that sounds like health and is not listed.
 *
 * A flat module with no imports, so the server, the phone (frontend/src/lib/coach-local.js
 * imports the Coach core directly) and a professional's projection can all load it.
 *
 * Paths are dotted; `*` stands for any one key (a date, an id). An entry with a `value` only
 * counts when the field holds that value: the tag of a day note is not health data unless it says
 * the day was lost to an injury.
 */
export const HEALTH_FIELDS = Object.freeze([
  Object.freeze({ path: 'coach.profile.limitations', name: 'Limitations in the Coach profile', origin: 'user' }),
  Object.freeze({ path: 'dayNotes.*.tag', value: 'injured', name: 'A day marked as injured', origin: 'user' })
]);

/**
 * The version of the Coach's health notice (X1, design.md D2). The consent is
 * `coach.consent.health = { agreedAt, version, adult }`, next to the general consent and apart
 * from it; raising this number makes every earlier acceptance stop counting until the user accepts
 * the new text.
 */
export const COACH_HEALTH_VERSION = 1;

/**
 * Whether the user's health consent for the Coach stands: given, of the current version, and with
 * the declaration of being of age (D12). `adult` is what a server knows about the account (true or
 * false); a phone with no account passes nothing and the declaration travels in the consent itself.
 * Anything missing, malformed or older is a no: the failure is always towards not sending.
 */
export function healthConsentStands(consent, adult) {
  const h = isObj(consent) ? consent.health : null;
  if (!isObj(h) || !h.agreedAt || h.version !== COACH_HEALTH_VERSION) return false;
  return (adult === undefined ? h.adult : adult) === true;
}

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const segments = path => (typeof path === 'string' && path ? path.split('.') : []);

function matches(pattern, parts) {
  const want = segments(pattern);
  return want.length === parts.length && want.every((w, i) => w === '*' || w === parts[i]);
}

/**
 * Whether the field at `path` is health data. `value` is the field's current value; it only
 * matters for entries that name one. Unknown or malformed paths are not health data (the test
 * over the state's shape is what keeps the catalogue complete).
 */
export function isHealthField(path, value) {
  const parts = segments(path);
  if (!parts.length) return false;
  return HEALTH_FIELDS.some(f => matches(f.path, parts) && (!('value' in f) || f.value === value));
}

/**
 * A copy of the state without the health fields. Pure: the input is not touched. A day note
 * that was only an injury tag keeps its text (free text is not classified, design.md D5) and
 * loses the tag; the rest of the state is returned as it is, shared and not cloned.
 */
export function stripHealth(state) {
  if (!isObj(state)) return state;
  const out = { ...state };
  if (isObj(out.coach) && isObj(out.coach.profile) && 'limitations' in out.coach.profile) {
    const { limitations, ...profile } = out.coach.profile;
    out.coach = { ...out.coach, profile };
  }
  if (isObj(out.dayNotes)) {
    const notes = {};
    for (const [day, note] of Object.entries(out.dayNotes)) {
      notes[day] = isObj(note) && isHealthField(`dayNotes.${day}.tag`, note.tag) ? omit(note, 'tag') : note;
    }
    out.dayNotes = notes;
  }
  return out;
}

function omit(o, key) { const { [key]: _gone, ...rest } = o; return rest; }
