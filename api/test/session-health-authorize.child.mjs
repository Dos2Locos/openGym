// Run by session-health-authorize.test.js in a process of its own: it opens the real storage (a
// pool, a writer lock) and so has to be ended with process.exit.
import crypto from 'node:crypto';
const storage = await import('../storage.js');
const { authorizeProfessional } = await import('../session.js');
const { HEALTH_NOTICE_VERSION } = await import('../db/professional.js');
await storage.openStorage({ log: { log() {}, error() {} } });
const { db, saveDb, professionalStore, SECRET } = storage;
const pro = { id: 'p1', name: 'Pro', professional: true }, ath = { id: 'a1', name: 'Ath' };
db.users.push(pro, ath); await saveDb();
const store = professionalStore();
const link = await store.requestLink({ professionalId: 'p1', athleteId: 'a1', requestedBy: 'athlete' });
const payload = `p1:${Date.now() + 86400000}:0`;
const cookie = `gymsid=${payload}.${crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')}`;
const ask = async scope => {
  let status = null;
  const res = { writeHead(c) { status = c; }, end() {} };
  return (await authorizeProfessional({ headers: { cookie }, url: '/x' }, res, 'a1', scope)) ? 200 : status;
};
const out = [];
const step = async (label, scope) => out.push([label, await ask(scope)]);
await store.accept(link.id, 'a1', ['training']);
await store.setScopes(link.id, 'a1', ['training', 'health'], { noticeVersion: HEALTH_NOTICE_VERSION });
await step('training', 'training');
await step('grant without the declaration of age', 'health');
ath.adult = new Date().toISOString(); await saveDb();
await step('grant and declaration', 'health');
await storage.database().query('UPDATE health_consents SET notice_version = notice_version - 1');
await step('older notice', 'health');
await step('older notice, training', 'training');
await store.setScopes(link.id, 'a1', ['training', 'health'], { noticeVersion: HEALTH_NOTICE_VERSION });
await step('accepted again', 'health');
await store.setScopes(link.id, 'a1', ['training']);
await step('withdrawn', 'health');
console.log('RESULT ' + JSON.stringify(out));
process.exit(0);
