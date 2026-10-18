/* The api image carries only what api/Dockerfile's COPY lines name. A module server.js imports
   and those lines forget is invisible to every test run from the source tree and shows up only
   when the published image boots — as ERR_MODULE_NOT_FOUND, on every instance that pulled it. So
   the lines are checked here: every file server.js reaches through its relative imports, followed
   all the way down, has to be under one of them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(API, f), 'utf8');

// Every relative import of a file, static or dynamic, as a path from the api root.
const relImports = (file, src) => [...src.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+\.(?:js|mjs|json))['"]/g)]
  .map(m => path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));

// What the COPY lines bring in: whole directories, root-level files by name, or `*.js` for every
// root-level script.
function copied() {
  const rules = read('Dockerfile').split('\n').filter(l => /^COPY\s/.test(l) && !/--from=/.test(l))
    .flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  return file => rules.some(r => {
    if (r === '*.js') return !file.includes('/') && file.endsWith('.js');
    if (fs.existsSync(path.join(API, r)) && fs.statSync(path.join(API, r)).isDirectory()) return file.startsWith(r.replace(/\/$/, '') + '/');
    return r === file;
  });
}

test('every module server.js needs is copied into the image', () => {
  const inImage = copied();
  // The export script is run inside the container (docs/SELF_HOSTING.md): it and what it imports.
  const needed = new Set(['server.js', 'scripts/export-json.mjs']);
  const queue = ['server.js', 'scripts/export-json.mjs'];
  while (queue.length) {
    const f = queue.shift();
    for (const dep of relImports(f, read(f))) {
      assert.ok(!dep.startsWith('../'), `${f} imports ${dep}, outside api/ — the image has no such file`);
      if (!needed.has(dep)) { needed.add(dep); queue.push(dep); }
    }
  }
  // The walk has to reach into the directories, or it proves nothing about them.
  for (const f of ['media.js', 'modules/sync.js', 'coach/routes.js']) assert.ok(needed.has(f), `the walk finds ${f}`);
  const missing = [...needed].filter(f => !inImage(f));
  assert.deepEqual(missing, [], `add ${missing.join(', ')} to the COPY lines in api/Dockerfile`);
});

test('the walk notices a directory the COPY lines leave out', () => {
  const inImage = copied();
  assert.equal(inImage('server.js'), true);
  assert.equal(inImage('modules/sync.js'), true);
  assert.equal(inImage('test/helpers.mjs'), false);
  assert.equal(inImage('nowhere/x.js'), false);
});
