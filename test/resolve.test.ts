import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePolyfills } from '../src/index.ts';
import { resolveWithTable } from '../src/resolve.ts';

const v = '3.51.0';

function get(feature: string, targets: string | string[], coreJsVersion = v) {
  return resolvePolyfills({ features: [feature], targets, coreJsVersion }).get(feature);
}

test('toSorted is a polyfill on Safari 15.6', () => {
  assert.deepEqual(get('javascript.builtins.Array.toSorted', 'safari 15.6'), {
    status: 'polyfill',
    modules: ['es.array.to-sorted'],
  });
});

test('toSorted is native on Safari 16', () => {
  assert.deepEqual(get('javascript.builtins.Array.toSorted', 'safari 16'), { status: 'native' });
});

test('an unknown id is none', () => {
  assert.deepEqual(get('javascript.builtins.Nope.nope', 'safari 15.6'), { status: 'none' });
});

test('ids named after Object.prototype keys are none', () => {
  const r = resolvePolyfills({
    features: ['constructor', '__proto__', 'toString', 'hasOwnProperty'],
    targets: 'safari 15.6',
    coreJsVersion: v,
  });
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(r.get(id), { status: 'none' });
  }
});

// javascript.builtins.JSON.parse owns es.json.parse, which core-js added in 3.47 (modules-by-versions.json), and Safari
// 15.6 needs it. The row has no dependencies, so only the version of the own module matters.
test('an old core-js gives none with requires', () => {
  assert.deepEqual(get('javascript.builtins.JSON.parse', 'safari 15.6', '3.46.0'), {
    status: 'none',
    requires: '3.47',
  });
});

test('versions compare as numbers', () => {
  assert.deepEqual(get('javascript.builtins.JSON.parse', 'safari 15.6', '3.9.1'), { status: 'none', requires: '3.47' });
  assert.notEqual(get('javascript.builtins.JSON.parse', 'safari 15.6', '3.47.0')?.status, 'none');
});

// No row of the current table has a dependency younger than its own modules, so the test passes its own table:
// es.array.to-sorted is from 3.28, es.iterator.constructor from 3.39.
test('a dependency newer than core-js gives none', () => {
  const table = {
    coreJs: v,
    bcd: '0',
    features: {
      fake: { modules: ['es.array.to-sorted'], dependencies: ['es.iterator.constructor'] },
    },
  };
  const r = resolveWithTable(table, { features: ['fake'], targets: 'safari 15.6', coreJsVersion: '3.30.0' });
  assert.deepEqual(r.get('fake'), { status: 'none', requires: '3.39' });
});

// The modules of both features are newer than 3.20 (es.set.union.v2 is from 3.37, es.array.to-sorted from 3.28), but
// Chrome 130 has both features: no module is needed, so the version of core-js does not matter.
test('a native feature is native even when core-js lacks its modules', () => {
  const r = resolvePolyfills({
    features: ['javascript.builtins.Set.union', 'javascript.builtins.Array.toSorted'],
    targets: 'chrome 130',
    coreJsVersion: '3.20',
  });
  assert.deepEqual(r.get('javascript.builtins.Set.union'), { status: 'native' });
  assert.deepEqual(r.get('javascript.builtins.Array.toSorted'), { status: 'native' });
});

// Chrome 130 needs web.structured-clone but has the iterator helpers, so the version of es.iterator.constructor (3.39)
// does not count.
test('a dependency that the targets do not need does not set requires', () => {
  const table = {
    coreJs: v,
    bcd: '0',
    features: { fake: { modules: ['web.structured-clone'], dependencies: ['es.iterator.constructor'] } },
  };
  const r = resolveWithTable(table, { features: ['fake'], targets: 'chrome 130', coreJsVersion: '3.30.0' });
  assert.deepEqual(r.get('fake'), { status: 'polyfill', modules: ['web.structured-clone'] });
});

test('Iterator.map on Safari 15.6 includes the constructor first', () => {
  assert.deepEqual(get('javascript.builtins.Iterator.map', 'safari 15.6'), {
    status: 'polyfill',
    modules: ['es.iterator.constructor', 'es.iterator.map'],
  });
});

// data.json puts es.iterator.map at Chrome 135 (the constructor is at 122), so 122 would still need the map module.
test('Iterator.map is native on Chrome 135', () => {
  assert.deepEqual(get('javascript.builtins.Iterator.map', 'chrome 135'), { status: 'native' });
});

test('Set.union on Safari 16 does not include es.set', () => {
  const r = get('javascript.builtins.Set.union', 'safari 16');
  assert.equal(r?.status, 'polyfill');
  assert.ok(r?.status === 'polyfill' && !r.modules.includes('es.set'));
});

test('es.map does not capture es.map.group-by', () => {
  const r = get('javascript.builtins.Map', 'ie 11');
  assert.equal(r?.status, 'polyfill');
  assert.ok(r?.status === 'polyfill' && r.modules.includes('es.map') && !r.modules.includes('es.map.group-by'));
});

// Array.@@unscopables owns 14 modules; on Chrome 100 only the three change-by-copy ones are missing.
test('a multi-owner feature lists only the own modules that targets need', () => {
  assert.deepEqual(get('javascript.builtins.Array.@@unscopables', 'chrome 100'), {
    status: 'polyfill',
    modules: ['es.array.to-reversed', 'es.array.to-sorted', 'es.array.to-spliced'],
  });
});

test('URLSearchParams does not pull in the URL parser', () => {
  assert.deepEqual(get('api.URLSearchParams.URLSearchParams', 'ie 11'), {
    status: 'polyfill',
    modules: ['web.url-search-params'],
  });
});

test('a multi-owner feature is native when no own module is needed', () => {
  assert.deepEqual(get('api.URLSearchParams', 'safari 16'), { status: 'native' });
});

test('whitespace-only and empty-element targets throw TypeError', () => {
  for (const targets of [' ', [' '], ['']]) {
    assert.throws(() => resolvePolyfills({ features: [], targets, coreJsVersion: v }), TypeError);
  }
});

test('a version without a patch is accepted and compared correctly', () => {
  assert.deepEqual(get('javascript.builtins.JSON.parse', 'safari 15.6', '3.47'), {
    status: 'polyfill',
    modules: ['es.json.parse'],
  });
  assert.deepEqual(get('javascript.builtins.JSON.parse', 'safari 15.6', '3.9'), { status: 'none', requires: '3.47' });
});

test('targets accept an array', () => {
  assert.deepEqual(
    get('javascript.builtins.Array.toSorted', ['safari 15.6']),
    get('javascript.builtins.Array.toSorted', 'safari 15.6'),
  );
});

test('the keys follow features and repeats collapse', () => {
  const r = resolvePolyfills({
    features: ['b.none', 'javascript.builtins.Array.toSorted', 'b.none'],
    targets: 'safari 15.6',
    coreJsVersion: v,
  });
  assert.deepEqual([...r.keys()], ['b.none', 'javascript.builtins.Array.toSorted']);
});

test('bad input throws TypeError', () => {
  for (const options of [
    { features: 'x', targets: 'safari 15.6', coreJsVersion: v },
    { features: [1], targets: 'safari 15.6', coreJsVersion: v },
    { features: [], targets: '', coreJsVersion: v },
    { features: [], targets: [], coreJsVersion: v },
    { features: [], targets: [1], coreJsVersion: v },
    { features: [], targets: 'safari 15.6', coreJsVersion: '' },
    { features: [], targets: 'safari 15.6', coreJsVersion: 3 },
    { features: [], targets: 'safari 15.6', coreJsVersion: '4.0.0' },
  ]) {
    assert.throws(() => resolvePolyfills(options as never), TypeError);
  }
});

// es.array.to-sorted is from 3.28 and web.url-search-params.size from 3.29: the answer is the newest of the needed
// modules, even when the versions are one minor apart and the older module comes first.
test('requires is the newest version among the needed modules', () => {
  const table = {
    coreJs: v,
    bcd: '0',
    features: { fake: { modules: ['es.array.to-sorted', 'web.url-search-params.size'], dependencies: [] } },
  };
  const r = resolveWithTable(table, { features: ['fake'], targets: 'safari 15.6', coreJsVersion: '3.27.0' });
  assert.deepEqual(r.get('fake'), { status: 'none', requires: '3.29' });
});

test('a coreJsVersion that is not a 3.x string is rejected with the reason', () => {
  for (const coreJsVersion of ['abc', '', 3, '4.0.0']) {
    assert.throws(
      () => resolvePolyfills({ features: [], targets: 'safari 15.6', coreJsVersion } as never),
      /coreJsVersion must be a string like 3\.x or 3\.x\.y/,
    );
  }
});
