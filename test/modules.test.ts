import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { collectModules } from '../generator/modules.ts';
import { GenerationError } from '../generator/errors.ts';
import { coreJsFixture } from './fixture.ts';

function problemsOf(action: () => unknown): readonly string[] {
  try {
    action();
  } catch (error) {
    assert.ok(error instanceof GenerationError);
    return error.problems;
  }
  assert.fail('expected a GenerationError');
}

const submodules = coreJsFixture(
  {
    'modules/es.map.js': `require('../modules/es.map.constructor');`,
    'modules/es.map.constructor.js': `var collection = require('../internals/collection'); collection('Map', function () {});`,
    'internals/collection.js': ``,
  },
  { modules: ['es.map'] },
);

test('built-ins of a submodule belong to the data.json module', () => {
  const info = collectModules(submodules, {}).get('es.map');
  assert.deepEqual(info?.builtIns, [{ kind: 'global', name: 'Map' }]);
  assert.deepEqual(
    info?.files.map(file => path.relative(submodules.root, file)),
    ['modules/es.map.js', 'modules/es.map.constructor.js', 'internals/collection.js'],
  );
});

test('built-ins of a submodule of a submodule belong to the data.json module', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': `require('../modules/es.a.one');`,
      'modules/es.a.one.js': `require('../modules/es.a.two');`,
      'modules/es.a.two.js': `var $ = require('../internals/export'); $({ global: true }, { two: 1 });`,
      'internals/export.js': ``,
    },
    { modules: ['es.a'] },
  );
  assert.deepEqual(collectModules(coreJs, {}).get('es.a')?.builtIns, [{ kind: 'global', name: 'two' }]);
});

test('a require of another data.json module is not a submodule', () => {
  const coreJs = coreJsFixture({
    'modules/es.a.js': `require('../modules/es.b'); var $ = require('../internals/export'); $({ global: true }, { a: 1 });`,
    'modules/es.b.js': `var $ = require('../internals/export'); $({ global: true }, { b: 1 });`,
    'internals/export.js': ``,
  });
  const modules = collectModules(coreJs, {});
  assert.deepEqual(modules.get('es.a')?.builtIns, [{ kind: 'global', name: 'a' }]);
  assert.equal(modules.get('es.a')?.files.length, 2);
});

test('a submodule without an owner fails', () => {
  const coreJs = coreJsFixture({ 'modules/es.lost.js': `` }, { modules: [] });
  assert.match(problemsOf(() => collectModules(coreJs, {})).join('\n'), /es\.lost.*without owner/);
});

test('esnext modules without an owner are ignored', () => {
  const coreJs = coreJsFixture({ 'modules/esnext.thing.js': `` }, { modules: [] });
  assert.equal(collectModules(coreJs, {}).size, 0);
});

test('a required file that cannot be read is a problem of the module', () => {
  const coreJs = coreJsFixture({ 'modules/es.a.js': `require('../internals/missing');` });
  const problems = problemsOf(() => collectModules(coreJs, {}));
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /^cannot read internals\/missing\.js for es\.a: ENOENT/);
});

test('a file of modules/ other than JavaScript is not a submodule', () => {
  const coreJs = coreJsFixture({ 'modules/es.notes.md': `` }, { modules: [] });
  assert.equal(collectModules(coreJs, {}).size, 0);
});

const pairs = coreJsFixture({
  'modules/es.a.js': `var $ = require('../internals/export');
var defineWellKnownSymbol = require('../internals/well-known-symbol-define');
$({ global: true }, { parsed: 1, wrapper: 1 });
names.forEach(function (name) {
  defineWellKnownSymbol(name);
});`,
  'internals/export.js': ``,
  'internals/well-known-symbol-define.js': ``,
});
const site = { file: 'modules/es.a.js', text: 'defineWellKnownSymbol(name);', reason: 'test' };
const wrapper = { kind: 'global', name: 'wrapper' } as const;

test('a manual pair excludes built-ins, adds built-ins and accepts unresolved sites', () => {
  const manual = {
    'es.a': { exclude: [wrapper], builtIns: [{ kind: 'global', name: 'manual' } as const], accept: [site], reason: '' },
  };
  const info = collectModules(pairs, manual).get('es.a');
  assert.deepEqual(info?.builtIns, [
    { kind: 'global', name: 'parsed' },
    { kind: 'global', name: 'manual' },
  ]);
  assert.deepEqual(info?.excluded, [wrapper]);
});

test('an unresolved definition names its file, line and text', () => {
  assert.deepEqual(
    problemsOf(() => collectModules(pairs, {})),
    [
      'unresolved definition in es.a: modules/es.a.js line 5: defineWellKnownSymbol with a name that is not a constant: ' +
        '`defineWellKnownSymbol(name);`',
    ],
  );
});

test('a stale exclusion fails', () => {
  const manual = { 'es.a': { exclude: [{ kind: 'global', name: 'gone' } as const], accept: [site], reason: '' } };
  assert.deepEqual(
    problemsOf(() => collectModules(pairs, manual)),
    ['stale manual pair for es.a: the excluded gone is no longer parsed'],
  );
});

test('a manual built-in that the parse already gives fails', () => {
  const manual = { 'es.a': { builtIns: [{ kind: 'global', name: 'parsed' } as const], accept: [site], reason: '' } };
  assert.deepEqual(
    problemsOf(() => collectModules(pairs, manual)),
    ['stale manual pair for es.a: the parse already gives parsed'],
  );
});

test('an accepted site that no longer appears fails', () => {
  const manual = { 'es.a': { accept: [site, { ...site, text: 'defineWellKnownSymbol(other);' }], reason: '' } };
  assert.deepEqual(
    problemsOf(() => collectModules(pairs, manual)),
    ['stale manual pair for es.a: no unresolved definition at modules/es.a.js: `defineWellKnownSymbol(other);`'],
  );
});

test('an accepted site of another file does not match', () => {
  const manual = { 'es.a': { accept: [{ ...site, file: 'modules/es.b.js' }], reason: '' } };
  assert.equal(problemsOf(() => collectModules(pairs, manual)).length, 2);
});

test('a manual pair with ids keeps the parsed built-ins', () => {
  const coreJs = coreJsFixture({
    'modules/es.a.js': `var $ = require('../internals/export'); $({ global: true }, { parsed: 1 });`,
    'internals/export.js': ``,
  });
  const manual = { 'es.a': { ids: ['javascript.builtins.Error.cause'], reason: 'test' } };
  assert.deepEqual(collectModules(coreJs, manual).get('es.a')?.builtIns, [{ kind: 'global', name: 'parsed' }]);
});

test('notFeature silences the unresolved definitions of the module', () => {
  const coreJs = coreJsFixture({
    'modules/es.a.js': `var $ = require('../internals/export'); $(options, {});`,
    'internals/export.js': ``,
  });
  assert.equal(
    collectModules(coreJs, { 'es.a': { notFeature: true, reason: 'test' } }).get('es.a')?.builtIns.length,
    0,
  );
  assert.match(problemsOf(() => collectModules(coreJs, {})).join('\n'), /unresolved definition in es\.a/);
});

test('an unresolved definition without a manual pair fails', () => {
  const coreJs = coreJsFixture({
    'modules/es.a.js': `var $ = require('../internals/export'); $(options, {});`,
    'internals/export.js': ``,
  });
  assert.match(
    problemsOf(() => collectModules(coreJs, {})).join('\n'),
    /unresolved definition in es\.a: modules\/es\.a\.js line 1: /,
  );
});

test('an unresolved definition in a submodule names the submodule file', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': `require('../modules/es.a.sub');`,
      'modules/es.a.sub.js': `var $ = require('../internals/export');\n$(options, {});`,
      'internals/export.js': ``,
    },
    { modules: ['es.a'] },
  );
  assert.deepEqual(
    problemsOf(() => collectModules(coreJs, {})),
    [
      'unresolved definition in es.a: modules/es.a.sub.js line 2: $ with options that are not an object literal: ' +
        '`$(options, {});`',
    ],
  );
});

test('a manual pair for an unknown module fails', () => {
  const coreJs = coreJsFixture({ 'modules/es.a.js': `` });
  const manual = { 'es.gone': { builtIns: [], reason: 'test' } };
  assert.match(problemsOf(() => collectModules(coreJs, manual)).join('\n'), /es\.gone/);
});

test('all problems are thrown together', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': `var $ = require('../internals/export'); $(options, {});`,
      'modules/es.lost.js': ``,
      'internals/export.js': ``,
    },
    { modules: ['es.a'] },
  );
  assert.equal(problemsOf(() => collectModules(coreJs, {})).length, 2);
});

test('files include internals transitively and stop on a cycle', () => {
  const coreJs = coreJsFixture({
    'modules/es.a.js': `require('../internals/x');`,
    'internals/x.js': `require('../internals/y');`,
    'internals/y.js': `require('../internals/x');`,
  });
  assert.equal(collectModules(coreJs, {}).get('es.a')?.files.length, 3);
});

test('submodules that require each other terminate without duplicate files', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.a.js': `require('../modules/es.a.one');`,
      'modules/es.a.one.js': `require('../modules/es.a.two');`,
      'modules/es.a.two.js': `require('../modules/es.a.one'); require('../internals/x');`,
      'internals/x.js': ``,
    },
    { modules: ['es.a'] },
  );
  assert.equal(collectModules(coreJs, {}).get('es.a')?.files.length, 4);
});
