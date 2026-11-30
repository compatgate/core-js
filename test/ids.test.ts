import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bcdIds, findId, findIds } from '../generator/ids.ts';

test('findId takes the first existing candidate', () => {
  const ids = new Set(['api.URL.canParse_static', 'api.URL.canParse']);
  assert.equal(findId({ kind: 'static', object: 'URL', member: 'canParse' }, ids), 'api.URL.canParse_static');
  assert.equal(findId({ kind: 'proto', object: 'JSON', member: '@@toStringTag' }, ids), undefined);
});

test('findId prefers javascript.builtins for a global name', () => {
  const both = new Set(['api.URL', 'javascript.builtins.URL']);
  assert.equal(findId({ kind: 'global', name: 'URL' }, both), 'javascript.builtins.URL');
  assert.equal(findId({ kind: 'global', name: 'URL' }, new Set(['api.URL'])), 'api.URL');
  assert.equal(findId({ kind: 'global', name: 'URL' }, new Set()), undefined);
});

test('findId orders the static candidates', () => {
  const all = new Set(['api.X.m', 'api.X.m_static', 'javascript.builtins.X.m']);
  const builtIn = { kind: 'static', object: 'X', member: 'm' } as const;
  assert.equal(findId(builtIn, all), 'javascript.builtins.X.m');
  all.delete('javascript.builtins.X.m');
  assert.equal(findId(builtIn, all), 'api.X.m_static');
  all.delete('api.X.m_static');
  assert.equal(findId(builtIn, all), 'api.X.m');
});

test('findId orders the prototype candidates and ignores _static', () => {
  const builtIn = { kind: 'proto', object: 'X', member: 'm' } as const;
  assert.equal(findId(builtIn, new Set(['api.X.m', 'javascript.builtins.X.m'])), 'javascript.builtins.X.m');
  assert.equal(findId(builtIn, new Set(['api.X.m'])), 'api.X.m');
  assert.equal(findId(builtIn, new Set(['api.X.m_static'])), undefined);
});

test('findIds adds the constructor entry api.X.X of a global only', () => {
  const global = { kind: 'global', name: 'URL' } as const;
  assert.deepEqual(findIds(global, new Set(['api.URL', 'api.URL.URL'])), ['api.URL', 'api.URL.URL']);
  assert.deepEqual(findIds(global, new Set(['api.URL'])), ['api.URL']);
  // `javascript.builtins.X.X` is no constructor entry for compatgate: `new Map()` is `javascript.builtins.Map`.
  const map = { kind: 'global', name: 'Map' } as const;
  assert.deepEqual(findIds(map, new Set(['javascript.builtins.Map', 'javascript.builtins.Map.Map'])), [
    'javascript.builtins.Map',
  ]);
  const proto = { kind: 'proto', object: 'URL', member: 'URL' } as const;
  assert.deepEqual(findIds(proto, new Set(['api.URL.URL'])), ['api.URL.URL']);
  const statics = { kind: 'static', object: 'X', member: 'm' } as const;
  assert.deepEqual(findIds(statics, new Set(['api.X.X', 'api.X.m'])), ['api.X.m']);
});

test('bcdIds lists every path with __compat and skips __meta and browsers', () => {
  const bcd = {
    __meta: { version: '1', __compat: {} },
    browsers: { chrome: { __compat: {} } },
    javascript: {
      builtins: {
        Set: { __compat: {}, union: { __compat: {} }, noCompat: { deep: { __compat: {} } } },
      },
    },
    api: { URL: { canParse: { __compat: {} } } },
  };
  assert.deepEqual(
    [...bcdIds(bcd)].sort(),
    [
      'api.URL.canParse',
      'javascript.builtins.Set',
      'javascript.builtins.Set.noCompat.deep',
      'javascript.builtins.Set.union',
    ].sort(),
  );
});

test('bcdIds ignores values that are not objects', () => {
  const bcd = {
    __meta: null,
    note: 'text',
    api: { URL: { description: 'text', count: 3, missing: null, flag: true, canParse: { __compat: {} } } },
  };
  assert.deepEqual([...bcdIds(bcd)], ['api.URL.canParse']);
});
