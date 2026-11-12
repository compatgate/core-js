import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { coreJsFixture } from './fixture.ts';

const coreJs = coreJsFixture({
  'modules/es.a.js': 'a',
  'internals/helper.js': 'h',
  'modules/web.b.js': 'b',
});

test('coreJsFixture writes the files and lists modules in the order of the files', () => {
  assert.equal(readFileSync(path.join(coreJs.root, 'internals/helper.js'), 'utf8'), 'h');
  assert.deepEqual(coreJs.modules, ['es.a', 'web.b']);
  assert.deepEqual(Object.keys(coreJs.data), ['es.a', 'web.b']);
});
