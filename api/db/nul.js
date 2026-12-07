// What jsonb will not store: U+0000 anywhere in a string, and half of a surrogate pair on its own
// (PostgreSQL refuses both, "unsupported Unicode escape sequence"). Neither is something anyone
// types; both can still turn up in a document an app wrote. Each becomes U+FFFD, the replacement
// character — the one change a stored document may undergo (specs/data-sync: fidelity).
const SUSPECT = /\\u(0000|d[89a-f])/i;

const cleanString = s => s.replaceAll('\0', '�').toWellFormed();

/** `v` with every string, keys included, stored-as-jsonb safe. Returns `v` itself when it already is. */
export function cleanValue(v) {
  if (typeof v === 'string') return cleanString(v);
  if (Array.isArray(v)) return v.map(cleanValue);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[cleanString(k)] = cleanValue(x);
    return out;
  }
  return v;
}

/** The JSON text of a value, made safe the same way. Untouched unless it holds a suspect escape. */
export function cleanNul(text) {
  if (!SUSPECT.test(text)) return text;
  return JSON.stringify(cleanValue(JSON.parse(text)));
}
