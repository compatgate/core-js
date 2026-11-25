import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GenerationError } from '../generator/errors.ts';
import { checkVersions, loadCoreJs } from '../generator/load.ts';

test('checkVersions fails on different versions', () => {
  assert.throws(
    () => checkVersions('3.51.0', '3.50.0'),
    (e: unknown) => e instanceof GenerationError && /core-js 3\.51\.0.*core-js-compat 3\.50\.0/.test(e.message),
  );
});

test('checkVersions passes on equal versions', () => {
  checkVersions('3.51.0', '3.51.0');
});

test('loadCoreJs skips esnext modules and keeps the data.json order', () => {
  const coreJs = loadCoreJs();
  assert.ok(coreJs.modules.length > 300);
  assert.ok(coreJs.modules.every(m => m.startsWith('es.') || m.startsWith('web.')));
  assert.deepEqual(coreJs.modules, Object.keys(coreJs.data));
});
