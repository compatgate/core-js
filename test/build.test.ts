import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTable, formatJson } from '../generator/build.ts';
import { GenerationError } from '../generator/errors.ts';
import { coreJsFixture } from './fixture.ts';

const EXPORT = `var $ = require('../internals/export');`;
const GET_BUILT_IN = `var getBuiltIn = require('../internals/get-built-in');`;
const internals = { 'internals/export.js': ``, 'internals/get-built-in.js': `` };

const bcd = {
  ids: new Set(['javascript.builtins.Math.x', 'javascript.builtins.B', 'javascript.builtins.B.x', 'api.A']),
  version: '1.0.0',
};
const none = { notFeatures: {}, manual: {}, comments: {}, internalObjects: {}, sharedSubmodules: {} };

function problemsOf(action: () => unknown): readonly string[] {
  try {
    action();
  } catch (error) {
    if (error instanceof GenerationError) {
      return error.problems;
    }
    throw error;
  }
  assert.fail('expected a GenerationError');
}

const mathX = coreJsFixture(
  {
    ...internals,
    'modules/es.math.x.js': `${EXPORT} $({ target: 'Math', stat: true }, { x: function () {} });`,
    'modules/es.x.js': ``,
  },
  { entries: { 'core-js/stable/math/x': ['es.math.x'], 'core-js/stable/x': ['es.x'] } },
);

test('a module without a pair fails', () => {
  assert.deepEqual(
    problemsOf(() => buildTable(mathX, bcd, none)),
    ['module es.x without a feature: no built-in has a BCD id; add a manual pair or a NOT_FEATURES entry'],
  );
});

test('a not-feature entry skips the module', () => {
  const table = buildTable(mathX, bcd, { ...none, notFeatures: { 'es.x': 'test' } });
  assert.deepEqual(table, {
    coreJs: '0.0.0',
    bcd: '1.0.0',
    features: {
      'javascript.builtins.Math.x': { modules: ['es.math.x'], dependencies: [] },
    },
  });
});

test('a stale not-feature entry fails', () => {
  const problems = problemsOf(() =>
    buildTable(mathX, bcd, { ...none, notFeatures: { 'es.x': 'test', 'es.math.x': 'test', 'es.gone': 'test' } }),
  );
  assert.deepEqual(problems, [
    'NOT_FEATURES entry for es.gone, which is not a module of data.json: remove it',
    'NOT_FEATURES entry for es.math.x, which defines javascript.builtins.Math.x: remove it',
  ]);
});

test('a module without an entry fails', () => {
  const coreJs = coreJsFixture({
    ...internals,
    'modules/es.math.x.js': `${EXPORT} $({ target: 'Math', stat: true }, { x: function () {} });`,
  });
  assert.deepEqual(
    problemsOf(() => buildTable(coreJs, bcd, none)),
    ['module es.math.x without an entry point in core-js/stable or core-js/actual'],
  );
});

test('a comment without a built-in fails', () => {
  const coreJs = coreJsFixture(
    {
      ...internals,
      'modules/es.math.x.js': `${EXPORT}
        // \`Math.y\` method
        $({ target: 'Math', stat: true }, { x: function () {} });`,
    },
    { entries: { 'core-js/stable/math/x': ['es.math.x'] } },
  );
  assert.deepEqual(
    problemsOf(() => buildTable(coreJs, bcd, none)),
    ['comment without definition in es.math.x: Math.y'],
  );
});

test('all problems come in one error', () => {
  const coreJs = coreJsFixture(
    {
      ...internals,
      'modules/es.math.x.js': `${EXPORT} $({ target: 'Math', stat: true }, { x: function () {} });`,
      'modules/es.x.js': ``,
    },
    { entries: { 'core-js/stable/x': ['es.x'] } },
  );
  assert.equal(problemsOf(() => buildTable(coreJs, bcd, none)).length, 2);
});

test('a manual pair with ids gives rows, and an id that BCD lacks fails', () => {
  const manual = { 'es.x': { ids: ['javascript.builtins.Math.x', 'javascript.builtins.Gone'], reason: 'test' } };
  assert.deepEqual(
    problemsOf(() => buildTable(mathX, bcd, { ...none, manual })),
    ['manual id javascript.builtins.Gone of es.x is not in BCD: update MANUAL_PAIRS'],
  );
  const table = buildTable(mathX, bcd, {
    ...none,
    manual: { 'es.x': { ids: ['javascript.builtins.Math.x'], reason: '' } },
  });
  assert.deepEqual(table.features['javascript.builtins.Math.x']?.modules, ['es.math.x', 'es.x']);
});

test('the ids of a manual pair replace the ids of the parsed built-ins', () => {
  const manual = { 'es.math.x': { ids: ['javascript.builtins.B'], reason: 'test' } };
  const table = buildTable(mathX, bcd, { ...none, manual, notFeatures: { 'es.x': 'test' } });
  assert.deepEqual(Object.keys(table.features), ['javascript.builtins.B']);
});

const rows = coreJsFixture(
  {
    ...internals,
    'modules/es.a.js': `${EXPORT} $({ global: true }, { A: function () {} });`,
    'modules/es.b.js': `${EXPORT} $({ global: true }, { B: function () {} }); $({ target: 'B', proto: true }, { x: 1 });`,
    'modules/es.c.js': `${EXPORT} ${GET_BUILT_IN} getBuiltIn('A'); getBuiltIn('B');
      $({ target: 'B', proto: true }, { x: 1 });`,
  },
  {
    entries: {
      'core-js/stable/a': ['es.a'],
      'core-js/stable/b': ['es.b'],
      'core-js/stable/c': ['es.a', 'es.b', 'es.c'],
    },
  },
);

test('a row unions modules of one id and drops own modules from dependencies', () => {
  assert.deepEqual(buildTable(rows, bcd, none).features['javascript.builtins.B.x'], {
    modules: ['es.b', 'es.c'],
    dependencies: ['es.a'],
  });
});

test('the dependencies of a row follow the order of data.json, not the order of its modules', () => {
  const coreJs = coreJsFixture(
    {
      ...internals,
      'modules/es.d1.js': `${EXPORT} $({ global: true }, { D1: function () {} });`,
      'modules/es.d2.js': `${EXPORT} $({ global: true }, { D2: function () {} });`,
      'modules/es.p.js': `${EXPORT} ${GET_BUILT_IN} getBuiltIn('D2'); $({ target: 'B', proto: true }, { x: 1 });`,
      'modules/es.q.js': `${EXPORT} ${GET_BUILT_IN} getBuiltIn('D1'); $({ target: 'B', proto: true }, { x: 1 });`,
    },
    {
      entries: {
        'core-js/stable/d1': ['es.d1'],
        'core-js/stable/d2': ['es.d2'],
        'core-js/stable/p': ['es.d2', 'es.p'],
        'core-js/stable/q': ['es.d1', 'es.q'],
      },
    },
  );
  const ids = { ids: new Set(['api.D1', 'api.D2', 'javascript.builtins.B.x']), version: '1.0.0' };
  assert.deepEqual(buildTable(coreJs, ids, none).features['javascript.builtins.B.x'], {
    modules: ['es.p', 'es.q'],
    dependencies: ['es.d1', 'es.d2'],
  });
});

test('a global with a constructor entry gets a row for it with the same modules and dependencies', () => {
  const ids = { ids: new Set([...bcd.ids, 'api.A.A']), version: '1.0.0' };
  const table = buildTable(rows, ids, none);
  assert.deepEqual(table.features['api.A.A'], table.features['api.A']);
  assert.deepEqual(table.features['api.A.A'], { modules: ['es.a'], dependencies: [] });
  // Without `api.B.B` in BCD the global `B` keeps one row.
  assert.ok(!Object.hasOwn(table.features, 'api.B.B'));
});

test('features are sorted by code unit, not by locale', () => {
  const coreJs = coreJsFixture({ ...internals, 'modules/es.x.js': `` }, { entries: { 'core-js/stable/x': ['es.x'] } });
  const ids = { ids: new Set(['api.b', 'api.Z', 'api.a']), version: '1.0.0' };
  const manual = { 'es.x': { ids: ['api.b', 'api.Z', 'api.a'], reason: 'test' } };
  // `localeCompare` would give api.a, api.b, api.Z.
  assert.deepEqual(Object.keys(buildTable(coreJs, ids, { ...none, manual }).features), ['api.Z', 'api.a', 'api.b']);
});

test('a comment that names an excluded built-in is not a missed definition', () => {
  const coreJs = coreJsFixture(
    {
      ...internals,
      'modules/es.math.x.js': `${EXPORT}
        // \`Math.y\` method
        $({ target: 'Math', stat: true }, { x: function () {}, y: function () {} });`,
    },
    { entries: { 'core-js/stable/math/x': ['es.math.x'] } },
  );
  const manual = { 'es.math.x': { exclude: [{ kind: 'static', object: 'Math', member: 'y' } as const], reason: '' } };
  assert.deepEqual(Object.keys(buildTable(coreJs, bcd, { ...none, manual }).features), ['javascript.builtins.Math.x']);
});

test('an internal object that resolves nothing fails', () => {
  const internalObjects = { 'gone.Prototype': { object: 'Gone', prototype: true } };
  assert.deepEqual(
    problemsOf(() => buildTable(rows, bcd, { ...none, internalObjects })),
    ['INTERNAL_OBJECTS entry gone.Prototype resolves no object of any module: remove it'],
  );
});

// Two modules of data.json reach one submodule, as `web.url` and `web.url-search-params` reach
// `web.url-search-params.constructor`.
const shared = coreJsFixture(
  {
    ...internals,
    'modules/es.a.js': `require('../modules/es.shared'); ${EXPORT} $({ target: 'Math', stat: true }, { x: 1 });`,
    'modules/es.b.js': `require('../modules/es.shared');`,
    'modules/es.shared.js': `${EXPORT} $({ global: true }, { A: 1 });`,
  },
  { modules: ['es.a', 'es.b'], entries: { 'core-js/stable/a': ['es.a'], 'core-js/stable/b': ['es.b'] } },
);
const ownedByB = { 'es.shared': { owner: 'es.b', reason: 'test' } };

test('a submodule that several modules require fails without a list entry', () => {
  assert.deepEqual(
    problemsOf(() => buildTable(shared, bcd, none)),
    [
      'submodule es.shared is required by es.a, es.b: add it to SHARED_SUBMODULES with the module that keeps its ' +
        'built-ins',
    ],
  );
});

test('a listed shared submodule gives its built-ins only to its owner', () => {
  const table = buildTable(shared, bcd, { ...none, sharedSubmodules: ownedByB });
  assert.deepEqual(table.features, {
    'api.A': { modules: ['es.b'], dependencies: [] },
    'javascript.builtins.Math.x': { modules: ['es.a'], dependencies: [] },
  });
});

test('a comment of a shared submodule is no missed definition in the modules that do not own it', () => {
  const commented = coreJsFixture(
    {
      ...internals,
      'modules/es.a.js': `require('../modules/es.shared'); ${EXPORT} $({ target: 'Math', stat: true }, { x: 1 });`,
      'modules/es.b.js': `require('../modules/es.shared');`,
      'modules/es.shared.js': `${EXPORT}
        // \`A\` constructor
        $({ global: true }, { A: 1 });`,
    },
    { modules: ['es.a', 'es.b'], entries: { 'core-js/stable/a': ['es.a'], 'core-js/stable/b': ['es.b'] } },
  );
  assert.deepEqual(Object.keys(buildTable(commented, bcd, { ...none, sharedSubmodules: ownedByB }).features), [
    'api.A',
    'javascript.builtins.Math.x',
  ]);
});

test('a shared submodule entry whose owner does not require the submodule fails', () => {
  const sharedSubmodules = { 'es.shared': { owner: 'es.c', reason: 'test' } };
  // No module keeps the built-ins then, so es.b is left without a feature too.
  assert.deepEqual(
    problemsOf(() => buildTable(shared, bcd, { ...none, sharedSubmodules })),
    [
      'SHARED_SUBMODULES entry for es.shared names the owner es.c, which does not require it: fix the owner',
      'module es.b without a feature: no built-in has a BCD id; add a manual pair or a NOT_FEATURES entry',
    ],
  );
});

test('a shared submodule entry that one module or none requires is stale', () => {
  assert.deepEqual(
    problemsOf(() =>
      buildTable(mathX, bcd, {
        ...none,
        notFeatures: { 'es.x': 'test' },
        sharedSubmodules: { 'es.gone': { owner: 'es.x', reason: 'test' } },
      }),
    ),
    ['SHARED_SUBMODULES entry for es.gone, which no module requires: remove it'],
  );
  const one = coreJsFixture(
    { ...internals, 'modules/es.a.js': `require('../modules/es.one');`, 'modules/es.one.js': `` },
    { modules: ['es.a'] },
  );
  assert.deepEqual(
    problemsOf(() =>
      buildTable(one, bcd, {
        ...none,
        notFeatures: { 'es.a': 'test' },
        sharedSubmodules: { 'es.one': { owner: 'es.a', reason: 'test' } },
      }),
    ),
    ['SHARED_SUBMODULES entry for es.one, which only es.a requires: remove it'],
  );
});

test('features with keys of Object.prototype are own properties', () => {
  const coreJs = coreJsFixture({ ...internals, 'modules/es.x.js': `` }, { entries: { 'core-js/stable/x': ['es.x'] } });
  const ids = { ids: new Set(['__proto__', 'constructor']), version: '1.0.0' };
  const manual = { 'es.x': { ids: ['__proto__', 'constructor'], reason: 'test' } };
  const table = buildTable(coreJs, ids, { ...none, manual });
  assert.deepEqual(Object.keys(table.features), ['__proto__', 'constructor']);
  assert.equal(Object.getPrototypeOf(table.features), Object.prototype);
});

test('the JSON has two spaces of indent and a final newline', () => {
  assert.equal(formatJson({ a: [1] }), '{\n  "a": [\n    1\n  ]\n}\n');
});
