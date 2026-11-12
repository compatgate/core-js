import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bcdIds, findId } from '../generator/ids.ts';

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
  const triple = { kind: 'static', object: 'X', member: 'm' } as const;
  assert.equal(findId(triple, all), 'javascript.builtins.X.m');
  all.delete('javascript.builtins.X.m');
  assert.equal(findId(triple, all), 'api.X.m_static');
  all.delete('api.X.m_static');
  assert.equal(findId(triple, all), 'api.X.m');
});

test('findId orders the prototype candidates and ignores _static', () => {
  const triple = { kind: 'proto', object: 'X', member: 'm' } as const;
  assert.equal(findId(triple, new Set(['api.X.m', 'javascript.builtins.X.m'])), 'javascript.builtins.X.m');
  assert.equal(findId(triple, new Set(['api.X.m'])), 'api.X.m');
  assert.equal(findId(triple, new Set(['api.X.m_static'])), undefined);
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
