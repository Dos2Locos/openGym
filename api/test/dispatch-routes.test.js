// The route table is put together from every module's own routes (server.js). A key two modules
// both declare is refused at start-up rather than one handler quietly replacing the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers.mjs';

tempData();
const { mergeRoutes } = await import('../dispatch.js');

test('routes from different modules end up in one table', () => {
  const a = () => {}, b = () => {};
  const routes = mergeRoutes([{ routes: { 'GET /api/a': a } }, { routes: { 'GET /api/b': b } }, { routes: {} }]);
  assert.deepEqual(Object.keys(routes), ['GET /api/a', 'GET /api/b']);
  assert.equal(routes['GET /api/b'], b);
});

test('a route two modules declare stops the server from starting', () => {
  assert.throws(
    () => mergeRoutes([{ routes: { 'POST /api/x': () => {} } }, { routes: { 'POST /api/x': () => {} } }]),
    /route POST \/api\/x is declared by two modules/
  );
});
