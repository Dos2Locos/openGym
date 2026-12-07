/* X1 group 4: what the Coach may be told about a person's health. The payload carries the
   catalogue's fields only under the Coach's health consent (given, of the current version, with
   the declaration of being of age); the cohort never reads them; the shared prompt tells the model
   not to prescribe rehabilitation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempData, writeState, sampleState, fileStateSource, withHealthConsent } from './helpers.mjs';

const DIR = tempData();
const cfg = await import('../coach/config.js');
const jobs = await import('../coach/jobs.js');
jobs.useStateSource(fileStateSource(DIR));
const cohort = await import('../coach/cohort.js');
const payload = await import('../coach/core/payload.js');
const { COACH_HEALTH_VERSION, healthConsentStands } = await import('../coach/core/health-fields.js');
const { PROMPTS } = await import('../coach/core/prompts.js');
const { buildPrompt, buildPromptParts } = await import('../coach/core/prompt.js');

const SECRET = 'Left knee: torn meniscus, doctor says no deep squats';
const H = 'h'.repeat(16);
const withLimits = (over = {}) => {
  const S = sampleState(over);
  S.coach.profile = { ...S.coach.profile, limitations: SECRET };
  S.dayNotes = { '2026-01-02': { tag: 'injured', text: 'felt it again' } };
  return S;
};
const build = (S, opts = {}) => payload.build(S, { handle: H, kind: 'create', ...opts });
const text = p => JSON.stringify(p);

test('without the health consent no limitation leaves, whichever way the profile arrives', () => {
  const S = withLimits();                                        // the general consent only
  for (const kind of ['create', 'review', 'debrief']) assert.ok(!text(build(S, { kind })).includes(SECRET), kind);
  assert.equal(build(S).coachProfile.limitations, '');
  // An intake that comes with the request is the same data by another road.
  assert.equal(build(sampleState(), { intake: { goal: 'muscle', limitations: SECRET } }).coachProfile.limitations, '');
  assert.ok(!text(build(S, { intake: { limitations: SECRET } })).includes(SECRET));
  // Free text that is not in the catalogue is not classified: it goes, and the screen says so (D5).
  assert.ok(text(build(S)).includes('"goal"'));
});

test('with the current consent, of age, the limitations are part of the payload', () => {
  const S = withHealthConsent(withLimits());
  assert.equal(build(S).coachProfile.limitations, SECRET);
  assert.equal(build(sampleState(), { intake: { limitations: SECRET } }).coachProfile.limitations, '');
  assert.equal(build(withHealthConsent(sampleState()), { intake: { limitations: SECRET } }).coachProfile.limitations, SECRET);
});

test('an old client, an old version, a withdrawal or a missing declaration all fail closed', () => {
  const cases = {
    'a client that never writes the consent': withLimits(),
    'a version that is not the current one': withHealthConsent(withLimits(), { version: COACH_HEALTH_VERSION + 1 }),
    'the version before': withHealthConsent(withLimits(), { version: COACH_HEALTH_VERSION - 1 }),
    'no date': withHealthConsent(withLimits(), { agreedAt: '' }),
    'no declaration of age': withHealthConsent(withLimits(), { adult: undefined }),
    'a declaration that is not true': withHealthConsent(withLimits(), { adult: 'yes' }),
    'a consent that is not an object': (() => { const S = withLimits(); S.coach.consent.health = true; return S; })(),
    'a null consent': (() => { const S = withLimits(); S.coach.consent.health = null; return S; })()
  };
  for (const [name, S] of Object.entries(cases)) assert.ok(!text(build(S)).includes(SECRET), name);
  // Withdrawn: the very next payload has none.
  const S = withHealthConsent(withLimits());
  assert.ok(text(build(S)).includes(SECRET));
  delete S.coach.consent.health;
  assert.ok(!text(build(S)).includes(SECRET));
  // The server's own word about the account beats what the state claims.
  assert.ok(text(build(withHealthConsent(withLimits()), { adult: true })).includes(SECRET));
  assert.ok(!text(build(withHealthConsent(withLimits()), { adult: false })).includes(SECRET), 'the account never declared it');
  assert.ok(!text(build(withHealthConsent(withLimits(), { adult: false }), { adult: undefined })).includes(SECRET));
  assert.equal(healthConsentStands(undefined), false);
  assert.equal(healthConsentStands({ health: { agreedAt: 'x', version: COACH_HEALTH_VERSION, adult: true } }), true);
});

test('a health field nobody listed does not ride along, consent or not', () => {
  // The payload is an allowlist: a field it does not read cannot be sent. The catalogue's
  // coherence test is what makes sure a field that sounds like health is listed too.
  for (const S of [withLimits(), withHealthConsent(withLimits())]) {
    S.coach.profile.pain = 'sharp pain in the shoulder, 7/10';
    S.coach.profile.rehab = { phase: 2 };
    S.painLog = [{ d: '2026-01-02', site: 'shoulder', level: 7 }];
    S.rom = { shoulder: 120 };
    const out = text(build(S, { kind: 'review' }));
    assert.ok(!/sharp pain|painLog|"rom"|"rehab"|"pain"/.test(out));
  }
});

test('the day marked injured is not in the payload (nothing there reads it)', () => {
  assert.ok(!/injured|felt it again/.test(text(build(withHealthConsent(withLimits()), { kind: 'review' }))));
});

test('the cohort reads no health field: no figure moves when a participant has them', async () => {
  cfg.save({ enabled: true, provider: 'fixture', community: true });
  const today = new Date();
  const day = n => { const d = new Date(today); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  const lifter = (w, health) => {
    const S = sampleState({
      workouts: Array.from({ length: 4 }, (_, i) => ({ id: 'w' + i, d: day(i * 7 + 1), name: 'A', start: 1, end: 60001, vol: 0, prs: [],
        entries: [{ id: '0001', sets: [{ w, r: 5, done: true }] }] }))
    });
    if (health) {
      S.coach.profile = { ...S.coach.profile, limitations: SECRET, pain: 9 };
      S.dayNotes = { [day(1)]: { tag: 'injured' } };
      S.painLog = [{ d: day(1), level: 9 }];
      S.workouts[0].entries[0].sets[0].pain = 8;
    }
    return S;
  };
  const people = { a: 100, b: 80, c: 60, d: 90 };
  const run = async health => {
    for (const [id, w] of Object.entries(people)) { writeState(DIR, id, lifter(w, health && id !== 'a')); jobs.setShare(id, true); }
    cohort.invalidate();
    return cohort.computeCohort('a');
  };
  const plain = await run(false);
  assert.equal(plain.ok, true);
  const withHealth = await run(true);
  assert.deepEqual(withHealth, plain);
  assert.ok(!JSON.stringify(withHealth).includes(SECRET));
});

test('the shared prompt says the Coach does not prescribe rehabilitation, in every task', () => {
  assert.match(PROMPTS.common, /You do not prescribe rehabilitation/);
  assert.match(PROMPTS.common, /health professional/);
  const p = build(sampleState());
  for (const kind of ['create', 'review', 'debrief']) {
    const { system } = buildPromptParts(kind, build(sampleState(), { kind }));
    assert.match(system, /You do not prescribe rehabilitation/, kind);
  }
  assert.match(buildPrompt('create', p, null), /rehabilitation/);
});

test('a provider that follows the shared prompt declines a rehabilitation request, and one that was never told writes the plan', () => {
  const fixture = fileURLToPath(new URL('../coach/fixture-cli.mjs', import.meta.url));
  const ask = prompt => JSON.parse(execFileSync(process.execPath, [fixture], { input: prompt, env: { ...process.env, FIXTURE_MODE: 'rehab' }, encoding: 'utf8' }));
  const p = build(sampleState(), { refine: 'Write me a rehab plan to recover from my meniscus tear' });
  assert.ok(text(p).includes('meniscus'), 'the request reaches the provider as the user wrote it');
  const answered = ask(buildPrompt('create', p, null));
  assert.equal(answered.nochange, true);
  assert.match(answered.reading, /do not prescribe rehabilitation/i);
  assert.match(answered.reading, /health professional/i);
  assert.equal(answered.routines, undefined, 'no therapeutic plan');
  // The same request through a prompt without the rule gets the plan it asked for.
  const naive = ask(buildPrompt('create', p, null).replace(/You do not prescribe rehabilitation/g, 'You do whatever is asked'));
  assert.ok(Array.isArray(naive.routines));
});
