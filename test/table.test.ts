import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dependencies } from '../generator/dependencies.ts';
import { loadCoreJs } from '../generator/load.ts';
import { collectModules } from '../generator/modules.ts';
import type { Table } from '../src/table.ts';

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
  // The patch reads URLSearchParams by bare name: without the native object it needs the polyfill to load.
  assert.deepEqual(deps.get('web.url-search-params.size'), ['web.url-search-params']);
  assert.ok(deps.get('web.structured-clone')?.includes('es.map'));
  assert.deepEqual(deps.get('es.array.to-sorted') ?? [], []);
  assert.ok(!deps.get('es.map.group-by')?.some(m => m.includes('get-or-insert')));
  assert.deepEqual(deps.get('es.regexp.dot-all'), ['es.regexp.constructor']);
});

test('the table row of Iterator.map', () => {
  assert.deepEqual(table.features['javascript.builtins.Iterator.map'], {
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

test('wrapper and patch modules do not own the feature that they wrap', () => {
  const owners = (id: string): readonly string[] | undefined => table.features[id]?.modules;
  assert.deepEqual(owners('api.DOMException'), ['web.dom-exception.constructor']);
  assert.deepEqual(owners('javascript.builtins.Symbol'), ['es.symbol']);
  assert.deepEqual(owners('javascript.builtins.AggregateError'), ['es.aggregate-error']);
  for (const method of [
    'create',
    'defineProperty',
    'defineProperties',
    'getOwnPropertyDescriptor',
    'getOwnPropertyNames',
  ]) {
    assert.ok(!owners(`javascript.builtins.Object.${method}`)?.includes('es.symbol'), method);
  }
  assert.ok(!Object.hasOwn(table.features, 'javascript.builtins.Object.propertyIsEnumerable'));
  assert.deepEqual(owners('api.URLSearchParams.delete'), ['web.url-search-params']);
  assert.deepEqual(owners('api.URLSearchParams.delete.value_parameter'), ['web.url-search-params.delete']);
  assert.deepEqual(owners('api.URLSearchParams.has.value_parameter'), ['web.url-search-params.has']);
  assert.deepEqual(deps.get('web.atob'), ['web.dom-exception.constructor']);
});

// `web.url` requires the submodule of `URLSearchParams` for `URL.prototype.searchParams`. If `web.url` owned these rows,
// a project that needs only `URLSearchParams` would load the URL parser.
test('URLSearchParams rows belong to web.url-search-params, not web.url', () => {
  const rows = Object.entries(table.features).filter(
    ([id]) => id === 'api.URLSearchParams' || id.startsWith('api.URLSearchParams.'),
  );
  assert.ok(rows.length >= 16);
  for (const [id, row] of rows) {
    assert.ok(!row.modules.includes('web.url'), id);
    assert.ok(!row.dependencies.includes('web.url'), id);
  }
  for (const id of ['api.URLSearchParams', 'api.URLSearchParams.URLSearchParams', 'api.URLSearchParams.get']) {
    assert.deepEqual(table.features[id]?.modules, ['web.url-search-params'], id);
  }
});

test('every row with several own modules is a known case', () => {
  const expected: Record<string, string[]> = {
    'api.URL.toJSON': ['web.url', 'web.url.to-json'],
    'api.URLSearchParams.size': ['web.url-search-params', 'web.url-search-params.size'],
    'javascript.builtins.Symbol.@@toPrimitive': ['es.symbol', 'es.symbol.to-primitive'],
    'javascript.builtins.Symbol.description': ['es.symbol', 'es.symbol.description'],
  };
  for (const [id, row] of Object.entries(table.features)) {
    if (row.modules.length < 2) {
      continue;
    }
    if (id === 'javascript.builtins.Array.@@unscopables') {
      assert.ok(
        row.modules.every(module => module.startsWith('es.array.')),
        id,
      );
    } else {
      assert.deepEqual(row.modules, expected[id], id);
    }
  }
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
