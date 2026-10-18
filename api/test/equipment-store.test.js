/* equipment.js: the instance's added equipment types, the needs on catalogue exercises and the
   users' proposals — one document, stored whole on every change and read back on the next start;
   a change that cannot be stored is not kept. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEquipmentStore, PENDING_MAX, NAME_MAX } from '../equipment.js';

// A store over memory: `saved` is what persist() was last handed, `fail` makes the next one throw.
function store(initial = null) {
  const h = { saved: null, writes: 0, fail: false };
  h.eq = createEquipmentStore({
    initial,
    persist: async doc => {
      if (h.fail) { h.fail = false; throw new Error('disk full'); }
      h.writes++;
      h.saved = JSON.parse(JSON.stringify(doc));
    }
  });
  return h;
}

test('nothing stored reads as an empty list, and the first change stores it', async () => {
  const h = store();
  assert.deepEqual(h.eq.view(), { rev: 0, types: [], needs: {} });
  assert.equal(h.writes, 0, 'reading never writes');
  const r = await h.eq.saveType({ name: '  Roman chair ' }, 5);
  assert.equal(r.status, 200);
  assert.match(r.type.id, /^x-[0-9a-f]{8}$/);
  assert.equal(r.type.name, 'Roman chair');
  assert.equal(h.saved.rev, 1);
  assert.equal(h.saved.types[0].name, 'Roman chair');
});

test('a restart reads back what was stored', async () => {
  const a = store();
  const { type } = await a.eq.saveType({ name: 'Step' });
  await a.eq.setNeeds({ exId: '0336', types: [type.id] });
  await a.eq.propose('u1', { name: 'Dip bar', note: 'at the park' });
  const b = store(a.saved);
  assert.deepEqual(b.eq.view(), a.eq.view());
  assert.equal(b.eq.view().rev, 3);
  assert.equal(b.eq.proposalsOf('u1')[0].name, 'Dip bar');
});

test('a stored document of the wrong shape reads as an empty list, and the store still saves', async () => {
  for (const bad of [[], 'x', { rev: -1, types: 'no', needs: [], proposals: {} }]) {
    const h = store(bad);
    assert.deepEqual(h.eq.view(), { rev: 0, types: [], needs: {} });
    assert.equal((await h.eq.saveType({ name: 'Step' })).status, 200);
  }
});

test('a change the store cannot keep leaves the list as it was, and the next one goes through', async () => {
  const h = store();
  await h.eq.saveType({ name: 'Step' });
  const before = JSON.stringify(h.eq.view());
  h.fail = true;
  await assert.rejects(h.eq.saveType({ name: 'Sled' }), /disk full/);
  assert.equal(JSON.stringify(h.eq.view()), before, 'not added, and the revision did not move');
  assert.equal((await h.eq.saveType({ name: 'Sled' })).status, 200, 'the name is free: it never went in');
  assert.equal(h.eq.view().rev, 2);
});

test('changes run one after the other, in the order they were asked for', async () => {
  const h = store();
  const [a, b] = await Promise.all([h.eq.saveType({ name: 'Step' }), h.eq.saveType({ name: 'step' })]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 409, 'the second sees the first');
});

test('names: 1 to 40 characters, never one the list or the catalogue already has', async () => {
  const eq = store().eq;
  assert.equal((await eq.saveType({ name: '   ' })).status, 400);
  assert.equal((await eq.saveType({ name: 'a'.repeat(NAME_MAX + 1) })).status, 400);
  const { type } = (await eq.saveType({ name: 'Step' }));
  assert.equal((await eq.saveType({ name: ' STEP ' })).status, 409);
  assert.equal((await eq.saveType({ name: 'Dumbbell' })).status, 409);
  assert.equal((await eq.saveType({ name: 'mancuerna' })).status, 409, 'a catalogue type in another language');
  assert.equal((await eq.saveType({ id: type.id, name: 'step' })).status, 200, 'its own name, recased');
  assert.equal(eq.view().types.length, 1);
});

test('catalogue types are neither renamed nor deleted', async () => {
  const eq = store().eq;
  assert.equal((await eq.saveType({ id: 'dumbbell', name: 'Dumbbells' })).status, 400);
  assert.equal((await eq.deleteType('dumbbell')).status, 400);
  assert.equal((await eq.deleteType('x-nope')).status, 404);
});

test('renaming keeps the id; deleting takes the type off every exercise', async () => {
  const eq = store().eq;
  const a = (await eq.saveType({ name: 'Balón basket' })).type;
  const b = (await eq.saveType({ name: 'Step' })).type;
  assert.equal((await eq.saveType({ id: a.id, name: 'Balón de baloncesto' })).type.id, a.id);
  (await eq.setNeeds({ exId: '0336', types: [a.id, b.id] }));
  (await eq.setNeeds({ exId: '0662', types: [a.id] }));
  const r = (await eq.deleteType(a.id));
  assert.equal(r.exercises, 2);
  assert.deepEqual(eq.view().needs, { '0336': [b.id] });
});

test('needs: catalogue exercises and added types only; an empty list clears', async () => {
  const eq = store().eq;
  const { type } = (await eq.saveType({ name: 'Step' }));
  assert.equal((await eq.setNeeds({ exId: 'nope', types: [type.id] })).status, 400);
  assert.equal((await eq.setNeeds({ exId: '0336', types: ['dumbbell'] })).status, 400);
  assert.equal((await eq.setNeeds({ exId: '0336', types: ['x-gone'] })).status, 400);
  assert.equal((await eq.setNeeds({ exId: '0336', types: [type.id] })).status, 200);
  assert.equal((await eq.setNeeds({ exId: '0336', types: [] })).status, 200);
  assert.deepEqual(eq.view().needs, {});
});

test('proposals: existing names refused, at most 10 pending per user', async () => {
  const eq = store().eq;
  (await eq.saveType({ name: 'Step' }));
  assert.equal((await eq.propose('u1', { name: 'step ' })).status, 409);
  assert.equal((await eq.propose('u1', { name: 'Kettlebell' })).status, 409);
  assert.equal((await eq.propose('u1', { name: 'Dip bar', note: 'x'.repeat(201) })).status, 400);
  for (let i = 0; i < PENDING_MAX; i++) assert.equal((await eq.propose('u1', { name: 'Thing ' + i })).status, 201);
  assert.equal((await eq.propose('u1', { name: 'One more' })).status, 429);
  assert.equal((await eq.propose('u2', { name: 'One more' })).status, 201, 'the limit is per user');
});

test('resolving: approve creates the type, merge points at one, reject creates nothing', async () => {
  const eq = store().eq;
  const ball = (await eq.saveType({ name: 'Balón de baloncesto' })).type;
  const p1 = (await eq.propose('u1', { name: 'Barra dips' })).proposal;
  const p2 = (await eq.propose('u1', { name: 'Balón basket' })).proposal;
  const p3 = (await eq.propose('u1', { name: 'Cosa rara' })).proposal;

  const a = (await eq.resolve({ id: p1.id, action: 'approve', name: 'Barra de dips' }));
  assert.equal(a.proposal.status, 'approved');
  assert.equal(a.proposal.typeName, 'Barra de dips');
  assert.ok(eq.view().types.some(x => x.name === 'Barra de dips'));

  assert.equal((await eq.resolve({ id: p2.id, action: 'merge', typeId: 'x-nope' })).status, 400);
  const m = (await eq.resolve({ id: p2.id, action: 'merge', typeId: ball.id }));
  assert.deepEqual([m.proposal.status, m.proposal.typeName], ['approved', 'Balón de baloncesto']);

  const r = (await eq.resolve({ id: p3.id, action: 'reject' }));
  assert.equal(r.proposal.status, 'rejected');
  assert.equal(eq.view().types.length, 2);
  assert.equal((await eq.resolve({ id: p3.id, action: 'approve' })).status, 400, 'already resolved');
  assert.deepEqual(eq.proposalsOf('u1').map(p => p.status), ['rejected', 'approved', 'approved']);
  assert.equal(eq.proposalsOf('u2').length, 0);
});

test('names per language: set on create and rename, validated like a main name', async () => {
  const eq = store().eq;
  const r = (await eq.saveType({ name: 'Barra de dips', names: { en: ' Dip bar ', de: 'Dipbarren', fr: '' } }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.type.names, { en: 'Dip bar', de: 'Dipbarren' });
  const id = r.type.id;
  assert.equal((await eq.saveType({ id, name: 'Barra de dips' })).type.names.en, 'Dip bar', 'a rename without names keeps them');
  assert.deepEqual((await eq.saveType({ id, name: 'Barra de dips', names: { en: 'Dip station' } })).type.names, { en: 'Dip station' });
  assert.equal((await eq.saveType({ id, name: 'Barra de dips', names: {} })).type.names, undefined);
  assert.equal((await eq.saveType({ id, name: 'Barra de dips', names: { xx: 'Nope' } })).status, 400);
  assert.equal((await eq.saveType({ id, name: 'Barra de dips', names: { 'de-CH': 'Dipbarren' } })).status, 400, 'derived languages read their base');
  assert.equal((await eq.saveType({ id, name: 'Barra de dips', names: { en: 'Dumbbell' } })).status, 409);
  (await eq.saveType({ name: 'Step', names: { en: 'Aerobic step' } }));
  assert.equal((await eq.saveType({ id, name: 'Barra de dips', names: { en: 'aerobic step' } })).status, 409, 'another type’s translation');
  assert.equal((await eq.saveType({ name: 'Aerobic step' })).status, 409);
});

test('approving keeps the proposer’s name in their language when the admin corrects it', async () => {
  const eq = store().eq;
  const p = (await eq.propose('u1', { name: 'Dip bar', lang: 'en' })).proposal;
  const a = (await eq.resolve({ id: p.id, action: 'approve', name: 'Barra de dips' }));
  const type = eq.view().types.find(x => x.id === a.proposal.typeId);
  assert.equal(type.name, 'Barra de dips');
  assert.deepEqual(type.names, { en: 'Dip bar' });
  const q = (await eq.propose('u1', { name: 'Step', lang: 'xx' })).proposal;
  (await eq.resolve({ id: q.id, action: 'approve' }));
  assert.equal(eq.view().types.find(x => x.name === 'Step').names, undefined, 'an unknown language is not kept');
});
