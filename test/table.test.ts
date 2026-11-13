import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dependencies } from '../generator/dependencies.ts';
import { loadCoreJs } from '../generator/load.ts';
import { collectModules } from '../generator/modules.ts';
import type { Table } from '../generator/types.ts';

// These tests read the real core-js and the committed table: they check the data, not the code.
const table = JSON.parse(readFileSync(new URL('../table.json', import.meta.url), 'utf8')) as Table;
const coreJs = loadCoreJs();
const deps = dependencies(coreJs, collectModules(coreJs));

test('the table has the expected features', () => {
  for (const id of [
    'api.structuredClone',
    'javascript.builtins.Array.toSorted',
    'javascript.builtins.TypedArray.toSorted',
    'javascript.builtins.Set.union',
    'api.URL.canParse_static',
    'javascript.builtins.JSON.rawJSON',
    'javascript.builtins.ArrayBuffer.detached',
    'api.URLSearchParams.size',
    'javascript.builtins.Iterator.@@dispose',
  ]) {
    assert.ok(Object.hasOwn(table.features, id), id);
  }
});

test('dependencies on current core-js', () => {
  assert.deepEqual(deps.get('es.iterator.map'), ['es.iterator.constructor']);
  assert.ok(deps.get('es.set.union.v2')?.includes('es.set'));
  assert.ok(deps.get('es.disposable-stack.constructor')?.includes('es.suppressed-error.constructor'));
  assert.ok(!deps.get('es.disposable-stack.constructor')?.includes('es.error.cause'));
  assert.deepEqual(deps.get('web.url-search-params.size') ?? [], []);
  assert.deepEqual(deps.get('es.array.to-sorted') ?? [], []);
  assert.ok(!deps.get('es.map.group-by')?.some(m => m.includes('get-or-insert')));
  assert.deepEqual(deps.get('es.regexp.dot-all'), ['es.regexp.constructor']);
});

test('the table row of Iterator.map', () => {
  assert.deepEqual(table.features['javascript.builtins.Iterator.map'], {
    entry: 'core-js/stable/iterator/map',
    modules: ['es.iterator.map'],
    dependencies: ['es.iterator.constructor'],
  });
});

test('es.error.cause pairs with the cause ids and defines no global', () => {
  for (const id of ['javascript.builtins.Error.Error.options_cause_parameter', 'javascript.builtins.Error.cause']) {
    assert.deepEqual(table.features[id]?.modules, ['es.error.cause'], id);
  }
  assert.ok(!table.features['javascript.builtins.Error']?.modules.includes('es.error.cause'));
  for (const name of [
    'es.aggregate-error.cause',
    'es.suppressed-error.constructor',
    'es.async-disposable-stack.constructor',
  ]) {
    assert.ok(!deps.get(name)?.includes('es.error.cause'), name);
  }
});

test('fetch and Request have no row: core-js only wraps the native ones', () => {
  assert.ok(!Object.hasOwn(table.features, 'api.fetch'));
  assert.ok(!Object.hasOwn(table.features, 'api.Request'));
});

test('definitions that the parser now reads reach the table', () => {
  assert.deepEqual(table.features['api.URL.createObjectURL_static']?.modules, ['web.url']);
  assert.deepEqual(table.features['javascript.builtins.Uint8ClampedArray']?.modules, [
    'es.typed-array.uint8-clamped-array',
  ]);
  assert.deepEqual(table.features['javascript.builtins.String.matchAll']?.modules, ['es.string.match-all']);
  assert.ok(table.features['javascript.builtins.String.match']?.modules.includes('es.string.match'));
  assert.deepEqual(table.features['javascript.builtins.AsyncIterator.@@asyncDispose']?.modules, [
    'es.async-iterator.async-dispose',
  ]);
  assert.deepEqual(table.features['api.DOMException.code']?.modules, ['web.dom-exception.constructor']);
});

test('features are sorted by code unit', () => {
  const ids = Object.keys(table.features);
  assert.deepEqual(
    ids,
    [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  );
});
