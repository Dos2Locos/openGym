/* pro/training.js: what a professional reads is a whitelist of the athlete's document. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectTraining, DEFAULT_SESSIONS, MAX_SESSIONS } from '../pro/training.js';

const PRIVATE = ['MY-DIARY', 'KNEE-INJURY', 'photo-hash', 'weigh-in', 'tape', 'eff-9'];

const S = {
  unit: 'lb', lang: 'es', targetW: 70, theme: 'dark',
  intake: { limitations: 'KNEE-INJURY' },
  bodyweight: [{ d: '2026-01-01', w: 80, note: 'weigh-in' }],
  measurements: [{ d: '2026-01-01', waist: 80, note: 'tape' }],
  painLog: [{ d: '2026-01-02', area: 'KNEE-INJURY' }],
  customEx: [{ id: 'cx1', n: 'Atlas stone', note: 'MY-DIARY' }, { id: 'cx2', n: 'Never used' }],
  routines: [{ id: 'r1', name: 'Push', emoji: '💪', note: 'MY-DIARY', ex: [
    { id: 'bench', sets: 3, reps: 5, repsMin: 4, repsMax: 6, weight: 60, sg: 'a', note: 'MY-DIARY', inc: 2.5 },
    { id: 'cx1', sets: 2, sec: 30 }
  ] }],
  workouts: [
    { id: 'w1', d: '2026-03-01', name: 'Push', routineId: 'r1', start: 1000, end: 61000, bw: 'weigh-in', note: 'MY-DIARY', photos: ['photo-hash'], prs: ['bench'],
      entries: [{ id: 'bench', note: 'MY-DIARY', media: ['photo-hash'], target: { sets: 3 }, sets: [
        { w: 60, r: 5, done: true, rir: 'eff-9', rpe: 'eff-9', note: 'MY-DIARY' },
        { w: 20, r: 10, done: true, phase: 'warmup' },
        { w: '62.5', r: '4', done: false },
        { sides: { L: { w: 10, r: 8, done: true, rir: 'eff-9' }, R: { w: 10, r: 7, done: false } }, w: 10, r: 15, done: false }
      ] }] },
    { id: 'w0', d: '2026-02-01', entries: [] }
  ]
};

test('it carries the plan and the sessions, and nothing outside the whitelist', () => {
  const out = projectTraining(S);
  const text = JSON.stringify(out);
  for (const secret of PRIVATE) assert.ok(!text.includes(secret), secret);
  assert.deepEqual(Object.keys(out).sort(), ['customExercises', 'routines', 'unit', 'workouts']);
  assert.equal(out.unit, 'lb');
  assert.deepEqual(out.routines, [{ id: 'r1', name: 'Push', exercises: [
    { id: 'bench', sets: 3, reps: 5, repsMin: 4, repsMax: 6, weight: 60, sg: 'a' },
    { id: 'cx1', sets: 2, sec: 30 }
  ] }]);
  assert.deepEqual(out.workouts.map(w => w.id), ['w1', 'w0'], 'newest first');
  const w = out.workouts[0];
  assert.deepEqual(Object.keys(w).sort(), ['date', 'durationMs', 'entries', 'id', 'name', 'routineId']);
  assert.equal(w.durationMs, 60000);
  assert.deepEqual(Object.keys(w.entries[0]).sort(), ['id', 'sets']);
  assert.deepEqual(w.entries[0].sets[0], { done: true, phase: 'work', w: 60, r: 5, sec: 0, min: 0, speed: 0 });
  assert.equal(w.entries[0].sets[1].phase, 'warmup');
  assert.deepEqual([w.entries[0].sets[2].w, w.entries[0].sets[2].r, w.entries[0].sets[2].done], [62.5, 4, false], 'numbers kept as numbers');
  assert.deepEqual(w.entries[0].sets[3].sides, { L: { done: true, w: 10, r: 8 }, R: { done: false, w: 10, r: 7 } }, 'each side as it was, not the aggregate alone');
});

test('only the custom exercises the plan or the sessions point at are named', () => {
  assert.deepEqual(projectTraining(S).customExercises, [{ id: 'cx1', name: 'Atlas stone' }]);
});

test('a field the app adds tomorrow is not delivered until it is added here', () => {
  const grown = structuredClone(S);
  grown.workouts[0].newThing = 'FUTURE';
  grown.workouts[0].entries[0].sets[0].moodScore = 'FUTURE';
  grown.routines[0].coachNotes = 'FUTURE';
  grown.somethingNew = 'FUTURE';
  assert.deepEqual(projectTraining(grown), projectTraining(S));
});

test('only the latest N sessions, and N is bounded', () => {
  const many = { workouts: Array.from({ length: 80 }, (_, i) => ({ id: 'w' + i, d: `2026-01-${String(i % 28 + 1).padStart(2, '0')}`, entries: [] })) };
  assert.equal(projectTraining(many).workouts.length, DEFAULT_SESSIONS);
  assert.equal(projectTraining(many, { limit: 5 }).workouts.length, 5);
  assert.equal(projectTraining(many, { limit: 5000 }).workouts.length, MAX_SESSIONS);
  assert.equal(projectTraining(many, { limit: -3 }).workouts.length, DEFAULT_SESSIONS);
  assert.equal(projectTraining(many, { limit: 'x' }).workouts.length, DEFAULT_SESSIONS);
});

test('a document that is missing, empty or shaped wrong never throws', () => {
  const empty = { unit: 'kg', routines: [], workouts: [], customExercises: [] };
  for (const bad of [null, undefined, 42, 'x', [], {}, { workouts: 5, routines: 'x', customEx: {} }]) assert.deepEqual(projectTraining(bad), empty, String(bad));
  const ragged = projectTraining({
    unit: 'stone',
    routines: [null, 7, { id: 5, name: ['x'], ex: [null, { id: 'a' }, 'str'] }],
    workouts: [null, { d: 'yesterday' }, { d: '2026-03-01', entries: [null, { id: 'a', sets: 'no' }, { id: 'b', sets: [null, 3, { w: 'heavy', r: NaN, done: 'yes' }] }] }],
    customEx: [null, { id: 'a' }, { id: 7 }]
  });
  assert.equal(ragged.unit, 'kg');
  assert.equal(ragged.routines[0].id, '');
  assert.deepEqual(ragged.routines[0].exercises, [{ id: 'a', sets: 1 }]);
  assert.equal(ragged.workouts.length, 1);
  assert.deepEqual(ragged.workouts[0].entries.map(e => [e.id, e.sets.length]), [['a', 0], ['b', 1]]);
  assert.deepEqual(ragged.workouts[0].entries[1].sets[0], { done: false, phase: 'work', w: 0, r: 0, sec: 0, min: 0, speed: 0 });
});

test('long strings are cut, so a shape cannot be abused to carry a message out', () => {
  const out = projectTraining({ routines: [{ id: 'r', name: 'x'.repeat(500), ex: [] }], workouts: [{ d: '2026-03-01', name: 'y'.repeat(500), entries: [] }] });
  assert.equal(out.routines[0].name.length, 80);
  assert.equal(out.workouts[0].name.length, 80);
});
