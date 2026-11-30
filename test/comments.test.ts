import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { checkComments, commentPaths } from '../generator/comments.ts';
import { collectModules } from '../generator/modules.ts';
import { coreJsFixture } from './fixture.ts';

const EXPORT_HELPER = 'module.exports = function () {};\n';

function setModule(comment: string, member: string): string {
  return `${comment}
var $ = require('../internals/export');
$({ target: 'Set', proto: true }, { ${member}: function () {} });
`;
}

test('commentPaths reads property paths', () => {
  const src =
    '// `Set.prototype.union` method\n// `URL.canParse` method\n// `%TypedArray%.prototype.toSorted` method\n' +
    '// `Iterator.prototype[@@dispose]` method\n// `CreateArrayIterator` internal method\n' +
    '// `%ArrayIteratorPrototype%.next` method\n// `undefined` case is a Chromium 117 bug';
  assert.deepEqual(commentPaths(src), [
    { kind: 'proto', object: 'Set', member: 'union' },
    { kind: 'static', object: 'URL', member: 'canParse' },
    { kind: 'proto', object: 'TypedArray', member: 'toSorted' },
    { kind: 'proto', object: 'Iterator', member: '@@dispose' },
  ]);
});

test('commentPaths reads a global name and block comments', () => {
  const src =
    '/* `Map` constructor */\n// `Array.prototype.at` method\n// `Foo.bar.baz` method\n// `Promise` constructor';
  assert.deepEqual(commentPaths(src), [
    { kind: 'global', name: 'Map' },
    { kind: 'proto', object: 'Array', member: 'at' },
    { kind: 'global', name: 'Promise' },
  ]);
});

test('a comment with a built-in passes', () => {
  const coreJs = coreJsFixture({
    'modules/es.x.js': setModule('// `Set.prototype.union` method', 'union'),
    'internals/export.js': EXPORT_HELPER,
  });
  const modules = collectModules(coreJs, {});
  assert.deepEqual(checkComments(coreJs, modules, {}), []);
});

test('a comment without a built-in is a problem', () => {
  const coreJs = coreJsFixture({
    'modules/es.x.js': setModule('// `Set.prototype.union` method', 'other'),
    'internals/export.js': EXPORT_HELPER,
  });
  const modules = collectModules(coreJs, {});
  assert.deepEqual(checkComments(coreJs, modules, {}), ['comment without definition in es.x: Set.prototype.union']);
});

test('an exception skips the path', () => {
  const coreJs = coreJsFixture({
    'modules/es.x.js': setModule('// `Set.prototype.union` method', 'other'),
    'internals/export.js': EXPORT_HELPER,
  });
  const modules = collectModules(coreJs, {});
  const exceptions = { 'es.x': [{ path: 'Set.prototype.union', reason: 'test' }] };
  assert.deepEqual(checkComments(coreJs, modules, exceptions), []);
});

test('an exception for a path without a comment is a problem', () => {
  const coreJs = coreJsFixture({
    'modules/es.x.js': setModule('', 'other'),
    'internals/export.js': EXPORT_HELPER,
  });
  const modules = collectModules(coreJs, {});
  const exceptions = { 'es.x': [{ path: 'Set.prototype.union', reason: 'test' }] };
  assert.deepEqual(checkComments(coreJs, modules, exceptions), [
    'stale comment exception for es.x: Set.prototype.union is not in a comment of the module',
  ]);
});

test('an exception for an unknown module is a problem', () => {
  const coreJs = coreJsFixture({ 'modules/es.x.js': 'var a = 1;\n' });
  const modules = collectModules(coreJs, {});
  const exceptions = { 'es.gone': [{ path: 'Set.prototype.union', reason: 'test' }] };
  assert.deepEqual(checkComments(coreJs, modules, exceptions), [
    'stale comment exception for es.gone: the module is not a module of data.json',
  ]);
});

test('comments in submodules count and comments in internals do not', () => {
  const coreJs = coreJsFixture(
    {
      'modules/es.x.js': "require('../modules/web.x-sub');\nrequire('../internals/helper');\n",
      'modules/web.x-sub.js': setModule('// `Set.prototype.union` method', 'union'),
      'internals/export.js': EXPORT_HELPER,
      'internals/helper.js': '// `Map.prototype.nothing` method\nmodule.exports = {};\n',
    },
    { modules: ['es.x'] },
  );
  const modules = collectModules(coreJs, {});
  assert.ok(modules.get('es.x')!.files.some(file => file.endsWith(path.join('internals', 'helper.js'))));
  assert.deepEqual(checkComments(coreJs, modules, {}), []);
});
