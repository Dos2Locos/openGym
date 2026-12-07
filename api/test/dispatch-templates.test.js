/* dispatch.js: a `{name}` segment in a route key matches one path segment and lands in req.params;
   plain keys still win, and the media route's own special case is not widened. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-disp-'));
const { createServer } = await import('../dispatch.js');

async function withServer(routes, fn) {
  const server = createServer(routes);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { server.closeAllConnections?.(); await new Promise(r => server.close(r)); }
}
const echo = tag => (req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ tag, params: req.params ?? null })); };

test('a templated key captures one segment, decoded, and the method has to match', async () => {
  await withServer({
    'GET /api/x/{id}': echo('one'),
    'DELETE /api/x/{id}/y/{n}': echo('two'),
    'GET /api/x/plain': echo('plain'),
    'GET /api/media/{hash}': echo('media')
  }, async base => {
    const get = async (m, p) => { const r = await fetch(base + p, { method: m }); return { status: r.status, body: await r.json() }; };
    assert.deepEqual((await get('GET', '/api/x/abc')).body, { tag: 'one', params: { id: 'abc' } });
    assert.deepEqual((await get('GET', '/api/x/a%20b')).body.params, { id: 'a b' });
    assert.deepEqual((await get('DELETE', '/api/x/7/y/9')).body, { tag: 'two', params: { id: '7', n: '9' } });
    assert.equal((await get('GET', '/api/x/plain')).body.tag, 'plain', 'a plain key is tried first');
    assert.equal((await get('POST', '/api/x/abc')).status, 404);
    assert.equal((await get('GET', '/api/x/')).status, 404, 'an empty segment is not a match');
    assert.equal((await get('GET', '/api/x/a/b')).status, 404, 'one segment only');
    assert.equal((await get('GET', '/api/x/%E0%A4%A')).status, 404, 'undecodable');
    assert.equal((await get('GET', '/api/media/not-a-hash')).status, 404, 'the media route keeps its own pattern');
    assert.equal((await get('GET', '/api/media/' + 'a'.repeat(64))).body.tag, 'media');
  });
});
