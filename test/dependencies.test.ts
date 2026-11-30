import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import {
  analyzeDependencies,
  definers,
  dependencies,
  freeReads,
  globalReads,
  pickEntry,
} from '../generator/dependencies.ts';
import { collectModules, type ModuleInfo } from '../generator/modules.ts';
import { coreJsFixture } from './fixture.ts';

test('pickEntry takes the smallest stable entry, then the shortest path', () => {
  const entries = {
    'core-js/stable/iterator': ['es.iterator.constructor', 'es.iterator.map', 'es.iterator.filter'],
    'core-js/stable/iterator/map-long': ['es.iterator.constructor', 'es.iterator.map'],
    'core-js/stable/iterator/map': ['es.iterator.constructor', 'es.iterator.map'],
    'core-js/actual/iterator/map': ['es.iterator.map'],
    'core-js/stable/array/at': ['es.array.at'],
  };
  assert.deepEqual(pickEntry('es.iterator.map', entries), {
    path: 'core-js/stable/iterator/map',
    modules: ['es.iterator.constructor', 'es.iterator.map'],
  });
});

test('pickEntry falls back to actual', () => {
  const entries = {
    'core-js/full/set/union': ['esnext.set.union'],
    'core-js/actual/set': ['es.set', 'es.set.union.v2', 'es.set.intersection.v2'],
    'core-js/actual/set/union': ['es.set', 'es.set.union.v2'],
  };
  assert.deepEqual(pickEntry('es.set.union.v2', entries), {
    path: 'core-js/actual/set/union',
    modules: ['es.set', 'es.set.union.v2'],
  });
});

test('pickEntry ignores core-js/modules entries', () => {
  const entries = {
    'core-js/modules/es.array.at': ['es.array.at'],
    'core-js/stable/array': ['es.array.at', 'es.array.flat'],
    'core-js/full/array/at': ['es.array.at'],
  };
  assert.equal(pickEntry('es.array.at', entries)?.path, 'core-js/stable/array');
  assert.equal(pickEntry('es.array.flat', { 'core-js/modules/es.array.flat': ['es.array.flat'] }), undefined);
});

test('pickEntry prefers fewer modules to a shorter path, and the first entry on a full tie', () => {
  const entries = {
    'core-js/stable/a/b': ['es.a', 'es.b'],
    'core-js/stable/a/be': ['es.a', 'es.b'],
    'core-js/stable/a/long-path': ['es.a'],
    'core-js/stable/a': ['es.a', 'es.c'],
  };
  assert.equal(pickEntry('es.a', entries)?.path, 'core-js/stable/a/long-path');
  assert.equal(pickEntry('es.b', entries)?.path, 'core-js/stable/a/b');
  const tie = { 'core-js/stable/x': ['es.x'], 'core-js/stable/y': ['es.x'] };
  assert.equal(pickEntry('es.x', tie)?.path, 'core-js/stable/x');
});

const READ_CASES = {
  'free identifier': `Iterator;`,
  getBuiltIn: `var getBuiltIn = require('../internals/get-built-in'); getBuiltIn('Iterator');`,
  getBuiltInPrototypeMethod: `var method = require('../internals/get-built-in-prototype-method'); method('Iterator', 'map');`,
  getBuiltInStaticMethod: `var method = require('../internals/get-built-in-static-method'); method('Iterator', 'from');`,
  'globalThis.X': `var globalThis = require('../internals/global-this'); globalThis.Iterator;`,
  "globalThis['X']": `var global = require('../internals/global-this'); global['Iterator'];`,
  'bare globalThis.X': `globalThis.Iterator;`,
  '$ target': `var $ = require('../internals/export'); $({ target: 'Iterator', proto: true }, { map: 1 });`,
  local: `var Iterator = 1; Iterator;`,
  parameter: `function f(Iterator) { return Iterator; }`,
  catch: `try {} catch (Iterator) { Iterator; }`,
  'function expression': `(function Iterator() { return Iterator; });`,
  property: `var o = { Iterator: 1 }; o.Iterator; o.Iterator = 2;`,
  'local getBuiltIn': `function getBuiltIn() {} getBuiltIn('Iterator');`,
  'local globalThis': `var globalThis = {}; globalThis.Iterator;`,
  'label and meta property': `Iterator: for (;;) { if (ok) continue Iterator; break Iterator; }
    for (;;) { break; } function f() { return new.target; }`,
  'class member': `class C { Iterator() {} static Iterator = 1; }`,
  'computed key': `var o = { [Iterator]: 1 }; class C { [Iterator]() {} }`,
  'member of a member': `var globalThis = require('../internals/global-this'); globalThis.Iterator.prototype;`,
  'private member': `class C { #Iterator; m() { return globalThis.#Iterator; } }`,
  '$ without options': `var $ = require('../internals/export'); $();`,
  'other helper': `var isCallable = require('../internals/is-callable'); isCallable('Iterator');`,
  'member of another global': `self.Iterator;`,
  'member of another internal': `var store = require('../internals/shared-store'); store.Iterator;`,
  'global write': `var globalThis = require('../internals/global-this'); globalThis.Iterator = 1; Iterator = 2;`,
  'global delete': `var globalThis = require('../internals/global-this'); delete globalThis.Iterator;`,
  'compound write': `var globalThis = require('../internals/global-this'); globalThis.Iterator += 1; Iterator += 1;`,
  'typeof read': `var globalThis = require('../internals/global-this'); typeof globalThis.Iterator; typeof Iterator;`,
};

const reads = coreJsFixture(
  Object.fromEntries(Object.values(READ_CASES).map((code, index) => [`modules/case${index}.js`, code])),
);

function fileOf(name: keyof typeof READ_CASES): string {
  return path.join(reads.root, 'modules', `case${Object.keys(READ_CASES).indexOf(name)}.js`);
}

function readsOf(name: keyof typeof READ_CASES): Set<string> {
  return globalReads([fileOf(name)]);
}

for (const form of [
  'getBuiltIn',
  'getBuiltInPrototypeMethod',
  'getBuiltInStaticMethod',
  'globalThis.X',
  "globalThis['X']",
  'bare globalThis.X',
  '$ target',
] as const) {
  test(`globalReads sees ${form}`, () => {
    assert.ok(readsOf(form).has('Iterator'));
  });
}

// core-js reads a global by bare name when it relies on the native object, as patch-only code does. A polyfill that
// may define the global is reached through getBuiltIn, globalThis or the target of $.
test('a free identifier is not a global read', () => {
  assert.ok(!readsOf('free identifier').has('Iterator'));
  assert.ok(freeReads([fileOf('free identifier')]).has('Iterator'));
});

test('a declared local name is not a free read', () => {
  for (const form of ['local', 'parameter', 'catch', 'function expression'] as const) {
    assert.ok(!freeReads([fileOf(form)]).has('Iterator'), form);
  }
});

test('a property key or a member after a dot is not a free read', () => {
  const found = freeReads([fileOf('property')]);
  assert.ok(!found.has('Iterator'));
  assert.ok(!found.has('o'));
});

test('a label, a class member or a meta property is not a free read', () => {
  assert.deepEqual(freeReads([fileOf('label and meta property')]), new Set(['ok']));
  assert.deepEqual(freeReads([fileOf('class member')]), new Set());
});

test('a plain assignment or a delete is not a read', () => {
  for (const form of ['global write', 'global delete'] as const) {
    assert.ok(!readsOf(form).has('Iterator'), form);
    assert.ok(!freeReads([fileOf(form)]).has('Iterator'), form);
  }
});

test('a compound assignment or another unary operator reads the value', () => {
  for (const form of ['compound write', 'typeof read'] as const) {
    assert.ok(readsOf(form).has('Iterator'), form);
    assert.ok(freeReads([fileOf(form)]).has('Iterator'), form);
  }
});

test('a computed key is a free read', () => {
  assert.deepEqual(freeReads([fileOf('computed key')]), new Set(['Iterator']));
});

test('a member of a member of globalThis is not a read', () => {
  assert.deepEqual(readsOf('member of a member'), new Set(['Iterator']));
});

test('a call of $ without options reads nothing', () => {
  assert.deepEqual(readsOf('$ without options'), new Set());
});

test('only globalThis and the reading helpers name a read global', () => {
  for (const form of [
    'other helper',
    'member of another global',
    'member of another internal',
    'private member',
  ] as const) {
    assert.ok(!readsOf(form).has('Iterator'), form);
  }
});

test('a helper is recognised by its file, not by its variable name', () => {
  assert.ok(!readsOf('local getBuiltIn').has('Iterator'));
  assert.ok(!readsOf('local globalThis').has('Iterator'));
});

/** `$({ global: true }, { X: … })` makes the module a definer of the global `X`. */
function defines(name: string): string {
  return `var $ = require('../internals/export'); $({ global: true }, { ${name}: function () {} });`;
}

function getsBuiltIn(name: string): string {
  return `var getBuiltIn = require('../internals/get-built-in'); getBuiltIn('${name}');`;
}

const iterator = {
  'modules/es.iterator.constructor.js': defines('Iterator'),
  'modules/es.iterator.map.js': `require('../internals/iterator-helper');
    var $ = require('../internals/export'); $({ target: 'Iterator', proto: true, real: true }, { map: 1 });`,
  'modules/es.iterator.filter.js': `var $ = require('../internals/export'); $({ target: 'Object', stat: true }, { filter: 1 });`,
  'internals/export.js': ``,
  'internals/iterator-helper.js': `var getBuiltIn = require('../internals/get-built-in'); getBuiltIn('Iterator');`,
  'internals/get-built-in.js': ``,
};

test('definers maps a global name to the modules with that global built-in', () => {
  const modules = new Map<string, ModuleInfo>([
    ['es.a', { builtIns: [{ kind: 'global', name: 'A' }], excluded: [], files: [] }],
    ['es.b', { builtIns: [{ kind: 'static', object: 'A', member: 'from' }], excluded: [], files: [] }],
    [
      'es.c',
      {
        builtIns: [
          { kind: 'global', name: 'A' },
          { kind: 'global', name: 'C' },
        ],
        excluded: [],
        files: [],
      },
    ],
  ]);
  assert.deepEqual(
    definers(modules),
    new Map([
      ['A', ['es.a', 'es.c']],
      ['C', ['es.c']],
    ]),
  );
});

test('a read in internals counts', () => {
  const coreJs = coreJsFixture(
    { ...iterator, 'modules/es.iterator.map.js': `require('../internals/iterator-helper');` },
    { entries: { 'core-js/stable/iterator/map': ['es.iterator.constructor', 'es.iterator.map'] } },
  );
  const result = dependencies(coreJs, collectModules(coreJs, {}));
  assert.deepEqual(result.get('es.iterator.map'), ['es.iterator.constructor']);
});

test('a definer outside the entry is dropped', () => {
  const coreJs = coreJsFixture(iterator, { entries: { 'core-js/stable/iterator/map': ['es.iterator.map'] } });
  assert.deepEqual(dependencies(coreJs, collectModules(coreJs, {})).get('es.iterator.map'), []);
});

test('an entry module without a read is not a dependency', () => {
  const coreJs = coreJsFixture(
    { ...iterator, 'modules/es.iterator.filter.js': defines('Other') },
    {
      entries: { 'core-js/stable/iterator/map': ['es.iterator.constructor', 'es.iterator.map', 'es.iterator.filter'] },
    },
  );
  const modules = collectModules(coreJs, {});
  assert.deepEqual(definers(modules).get('Other'), ['es.iterator.filter']);
  const result = dependencies(coreJs, modules);
  assert.deepEqual(result.get('es.iterator.map'), ['es.iterator.constructor']);
  assert.deepEqual(result.get('es.iterator.constructor'), []);
});

test('every module has a list, empty without an entry', () => {
  const coreJs = coreJsFixture(iterator);
  const result = dependencies(coreJs, collectModules(coreJs, {}));
  assert.deepEqual(
    result,
    new Map([
      ['es.iterator.constructor', []],
      ['es.iterator.map', []],
      ['es.iterator.filter', []],
    ]),
  );
});

test('dependencies close over dependencies of dependencies', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': getsBuiltIn('B'),
      'modules/es.b.js': `${getsBuiltIn('C')} ${defines('B')}`,
      'modules/es.c.js': defines('C'),
      'internals/export.js': ``,
      'internals/get-built-in.js': ``,
    },
    {
      modules: ['es.c', 'es.b', 'es.a'],
      entries: {
        'core-js/stable/a/with-b': ['es.b', 'es.a'],
        'core-js/stable/b': ['es.c', 'es.b'],
        'core-js/stable/c': ['es.c'],
      },
    },
  );
  const result = dependencies(coreJs, collectModules(coreJs, {}));
  assert.deepEqual(result.get('es.a'), ['es.c', 'es.b']);
  assert.deepEqual(result.get('es.b'), ['es.c']);
  assert.deepEqual(result.get('es.c'), []);
});

test('mutual dependencies terminate and exclude the module itself', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': `${getsBuiltIn('B')} ${defines('A')}`,
      'modules/es.b.js': `${getsBuiltIn('A')} ${defines('B')}`,
      'internals/export.js': ``,
      'internals/get-built-in.js': ``,
    },
    { entries: { 'core-js/stable/ab': ['es.a', 'es.b'] } },
  );
  const result = dependencies(coreJs, collectModules(coreJs, {}));
  assert.deepEqual(result.get('es.a'), ['es.b']);
  assert.deepEqual(result.get('es.b'), ['es.a']);
});

test('analyzeDependencies lists bare reads of a definer in the entry that are not dependencies', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.url.js': defines('URL'),
      'modules/es.params.js': defines('URLSearchParams'),
      'modules/es.url.parse.js': `var $ = require('../internals/export'); $({ target: 'URL', stat: true }, { parse: 1 });
        URL; URLSearchParams;`,
      'modules/es.params.size.js': `URLSearchParams.prototype;`,
      'internals/export.js': ``,
    },
    {
      entries: {
        'core-js/stable/url': ['es.params', 'es.url', 'es.url.parse', 'es.params.size'],
        'core-js/stable/url/parse': ['es.url', 'es.url.parse'],
      },
    },
  );
  const modules = collectModules(coreJs, {});
  const analysis = analyzeDependencies(coreJs, modules);
  assert.deepEqual(analysis.dependencies.get('es.url.parse'), ['es.url']);
  assert.deepEqual(analysis.freeIdentifiers, [
    'es.params.size: reads URLSearchParams by name; es.params defines it and is in core-js/stable/url',
  ]);
});

test('analyzeDependencies lists read sites with a name that is not a constant, once per file and line', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': `require('../internals/shared');
        var $ = require('../internals/export');
        $({ target: NAME, proto: true }, { x: 1 });`,
      'modules/es.b.js': `require('../internals/shared');`,
      'internals/shared.js': `var getBuiltIn = require('../internals/get-built-in');
        var globalThis = require('../internals/global-this');
        getBuiltIn(name);
        globalThis[key]; globalThis[key];
        getBuiltIn('Known');
        globalThis[key] = 1;
        delete globalThis[key];`,
      'internals/export.js': ``,
      // The helper reads the global of its argument; the call sites report the names.
      'internals/get-built-in.js': `var globalThis = require('../internals/global-this'); globalThis[namespace];`,
      'internals/global-this.js': ``,
    },
    { entries: { 'core-js/stable/a': ['es.a'], 'core-js/stable/b': ['es.b'] } },
  );
  // The target of `$` is also an unresolved definition; notFeature lets the module through.
  const modules = collectModules(coreJs, { 'es.a': { notFeature: true, reason: 'test' } });
  assert.deepEqual(analyzeDependencies(coreJs, modules).unresolvedReads, [
    'modules/es.a.js line 3: $ target with a name that is not a constant',
    'internals/shared.js line 3: get-built-in with a name that is not a constant',
    'internals/shared.js line 4: globalThis[…] with a name that is not a constant',
  ]);
});
