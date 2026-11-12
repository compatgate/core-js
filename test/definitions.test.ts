import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDefinitions } from '../generator/definitions.ts';

test('$ with global gives global names', () => {
  const src = `var $ = require('../internals/export');
    $({ global: true, forced: true }, { globalThis: globalThis, 'queueMicrotask': function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'global', name: 'globalThis' },
    { kind: 'global', name: 'queueMicrotask' },
  ]);
});

test('$ with target and stat gives static members', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Object', stat: true }, { groupBy: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'static', object: 'Object', member: 'groupBy' }]);
});

test('$ with target and proto gives prototype members', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Array', proto: true }, { toSorted: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Array', member: 'toSorted' }]);
});

test('$ takes the target from a string constant', () => {
  const src = `var $ = require('../internals/export');
    var SYMBOL = 'Symbol';
    $({ target: SYMBOL, stat: true }, { 'for': function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'static', object: 'Symbol', member: 'for' }]);
});

test('the variable name of a helper does not matter', () => {
  const src = `var exportIt = require('../internals/export');
    exportIt({ target: 'Array', proto: true }, { at: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Array', member: 'at' }]);
});

test('defineBuiltIn on a prototype gives a prototype member', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var ErrorPrototype = Error.prototype;
    defineBuiltIn(ErrorPrototype, 'toString', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Error', member: 'toString' }]);
});

test('defineBuiltIn takes the key from a string constant', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var TO_STRING = 'toString';
    var DatePrototype = getBuiltIn('Date').prototype;
    defineBuiltIn(DatePrototype, TO_STRING, function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Date', member: 'toString' }]);
});

test('defineBuiltIn on a constructor gives a static member', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var URLConstructor = getBuiltIn('URL');
    defineBuiltIn(URLConstructor, 'createObjectURL', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'static', object: 'URL', member: 'createObjectURL' }]);
});

test('defineBuiltIn on the global object gives a global name', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var globalThis = require('../internals/global-this');
    defineBuiltIn(globalThis, 'RegExp', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'global', name: 'RegExp' }]);
});

test('defineBuiltIn takes the object from globalThis.X.prototype', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var globalThis = require('../internals/global-this');
    var PromisePrototype = globalThis.Promise.prototype;
    defineBuiltIn(PromisePrototype, 'finally', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Promise', member: 'finally' }]);
});

test('symbol keys become @@ names', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var wellKnownSymbol = require('../internals/well-known-symbol');
    var IteratorPrototype = require('../internals/iterators-core').IteratorPrototype;
    var DISPOSE = wellKnownSymbol('dispose');
    defineBuiltIn(IteratorPrototype, DISPOSE, function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Iterator', member: '@@dispose' }]);
});

test('a symbol key works inline and in $', () => {
  const src = `var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var wellKnownSymbol = require('../internals/well-known-symbol');
    var TO_PRIMITIVE = wellKnownSymbol('toPrimitive');
    defineBuiltIn(Date.prototype, wellKnownSymbol('toPrimitive'), function () {});
    $({ target: 'Symbol', proto: true }, { [TO_PRIMITIVE]: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'proto', object: 'Date', member: '@@toPrimitive' },
    { kind: 'proto', object: 'Symbol', member: '@@toPrimitive' },
  ]);
});

test('defineBuiltInAccessor inside a condition counts', () => {
  const src = `var defineBuiltInAccessor = require('../internals/define-built-in-accessor');
    var URLSearchParamsPrototype = URLSearchParams.prototype;
    if (!('size' in URLSearchParamsPrototype)) defineBuiltInAccessor(URLSearchParamsPrototype, 'size', {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'URLSearchParams', member: 'size' }]);
});

test('exportTypedArrayMethod gives TypedArray prototype members', () => {
  const src = `var ArrayBufferViewCore = require('../internals/array-buffer-view-core');
    var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;
    exportTypedArrayMethod('toSorted', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'TypedArray', member: 'toSorted' }]);
});

test('exportTypedArrayStaticMethod gives TypedArray static members', () => {
  const src = `var exportTypedArrayStaticMethod = require('../internals/array-buffer-view-core').exportTypedArrayStaticMethod;
    exportTypedArrayStaticMethod('from', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'static', object: 'TypedArray', member: 'from' }]);
});

test('defineWellKnownSymbol gives a Symbol static member', () => {
  const src = `var defineWellKnownSymbol = require('../internals/well-known-symbol-define');
    defineWellKnownSymbol('asyncDispose');`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'static', object: 'Symbol', member: 'asyncDispose' }]);
});

test('collection gives the global Map', () => {
  const src = `var collection = require('../internals/collection');
    var collectionStrong = require('../internals/collection-strong');
    collection('Map', function (init) { return function Map() {}; }, collectionStrong);`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'global', name: 'Map' }]);
});

test('createTypedArrayConstructor gives the global Int8Array', () => {
  const src = `var createTypedArrayConstructor = require('../internals/typed-array-constructor');
    createTypedArrayConstructor('Int8', function (init) { return function Int8Array() {}; });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'global', name: 'Int8Array' }]);
});

test('defineIterator gives values, keys, entries and @@iterator by arguments', () => {
  const src = `var defineIterator = require('../internals/iterator-define');
    module.exports = defineIterator(Array, 'Array', function () {}, function () {}, 'values');`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'proto', object: 'Array', member: 'values' },
    { kind: 'proto', object: 'Array', member: 'keys' },
    { kind: 'proto', object: 'Array', member: 'entries' },
    { kind: 'proto', object: 'Array', member: '@@iterator' },
  ]);
});

test('defineIterator without a default kind gives only @@iterator', () => {
  const src = `var defineIterator = require('../internals/iterator-define');
    defineIterator(String, 'String', function () {}, function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'String', member: '@@iterator' }]);
});

test('setSpecies gives a static @@species', () => {
  const src = `var setSpecies = require('../internals/set-species');
    var ARRAY_BUFFER = 'ArrayBuffer';
    setSpecies('Array');
    setSpecies(ARRAY_BUFFER);`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'static', object: 'Array', member: '@@species' },
    { kind: 'static', object: 'ArrayBuffer', member: '@@species' },
  ]);
});

test('setToStringTag gives @@toStringTag on the object or on its prototype', () => {
  const src = `var setToStringTag = require('../internals/set-to-string-tag');
    var globalThis = require('../internals/global-this');
    var getBuiltIn = require('../internals/get-built-in');
    setToStringTag(Math, 'Math', true);
    setToStringTag(globalThis.JSON, 'JSON', true);
    setToStringTag(getBuiltIn('Promise'), 'Promise', false, true);
    setToStringTag(getBuiltIn('Symbol'), 'Symbol');`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'static', object: 'Math', member: '@@toStringTag' },
    { kind: 'static', object: 'JSON', member: '@@toStringTag' },
    { kind: 'proto', object: 'Promise', member: '@@toStringTag' },
    { kind: 'proto', object: 'Symbol', member: '@@toStringTag' },
  ]);
});

test('addToUnscopables gives Array.prototype.@@unscopables once', () => {
  const src = `var addToUnscopables = require('../internals/add-to-unscopables');
    addToUnscopables('keys');
    addToUnscopables('values');`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Array', member: '@@unscopables' }]);
});

test('triples keep the order of the file and have no repeats', () => {
  const src = `var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    $({ target: 'Array', proto: true }, { at: function () {} });
    defineBuiltIn(Array.prototype, 'at', function () {});
    $({ target: 'Array', stat: true }, { of: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'proto', object: 'Array', member: 'at' },
    { kind: 'static', object: 'Array', member: 'of' },
  ]);
});

test('a variable as the options argument of $ goes to unresolved', () => {
  const src = `var $ = require('../internals/export'); var opts = {}; $(opts, { x: 1 });`;
  const result = findDefinitions(src);
  assert.deepEqual(result.triples, []);
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0] ?? '', /^line 1: \$ /);
});

test('a variable source of $ goes to unresolved', () => {
  const src = `var $ = require('../internals/export');
    var exportWrapper = function (NAME) {
      var O = {};
      $({ global: true }, O);
    };`;
  const result = findDefinitions(src);
  assert.deepEqual(result.triples, []);
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0] ?? '', /^line 4: /);
});

test('a function parameter as the object goes to unresolved', () => {
  const src = `var setToStringTag = require('../internals/set-to-string-tag');
    var handle = function (CollectionPrototype, NAME) {
      setToStringTag(CollectionPrototype, NAME, true);
    };`;
  const result = findDefinitions(src);
  assert.deepEqual(result.triples, []);
  assert.equal(result.unresolved.length, 1);
});

test('a reassigned variable is not a constant', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var KEY = 'at';
    KEY = 'with';
    defineBuiltIn(Array.prototype, KEY, function () {});`;
  const result = findDefinitions(src);
  assert.deepEqual(result.triples, []);
  assert.equal(result.unresolved.length, 1);
});

test('a cycle of variables goes to unresolved', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var A = B;
    var B = A;
    defineBuiltIn(A, 'x', function () {});`;
  const result = findDefinitions(src);
  assert.deepEqual(result.triples, []);
  assert.equal(result.unresolved.length, 1);
});

test('calls of other functions are ignored', () => {
  const src = `var uncurryThis = require('../internals/function-uncurry-this');
    var push = uncurryThis([].push);
    push([], 1);`;
  assert.deepEqual(findDefinitions(src), {
    triples: [],
    unresolved: [],
    requires: { modules: [], internals: ['function-uncurry-this'] },
  });
});

function assertOneUnresolved(src: string, pattern: RegExp): void {
  const result = findDefinitions(src);
  assert.deepEqual(result.triples, []);
  assert.equal(result.unresolved.length, 1, result.unresolved.join('\n'));
  assert.match(result.unresolved[0] ?? '', pattern);
}

test('a helper with a second declaration goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    function f(defineBuiltIn) {}
    defineBuiltIn(Array.prototype, 'at', function () {});`,
    /^line 3: defineBuiltIn with a helper that is not a constant$/,
  );
});

test('a reassigned helper goes to unresolved', () => {
  assertOneUnresolved(
    `var $ = require('../internals/export');
    $ = function () {};
    $({ target: 'Array', proto: true }, { at: function () {} });`,
    /^line 3: \$ with a helper that is not a constant$/,
  );
});

test('a helper called through call or apply goes to unresolved', () => {
  const result = findDefinitions(`var defineBuiltIn = require('../internals/define-built-in');
    var exportTypedArrayMethod = require('../internals/array-buffer-view-core').exportTypedArrayMethod;
    defineBuiltIn.call(null, Array.prototype, 'at', function () {});
    exportTypedArrayMethod.apply(null, ['at', function () {}]);`);
  assert.deepEqual(result.triples, []);
  assert.deepEqual(result.unresolved, [
    'line 3: defineBuiltIn with a helper that is not a constant',
    'line 4: exportTypedArrayMethod with a helper that is not a constant',
  ]);
});

test('a conditional alias of a helper goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var define = FLAG ? defineBuiltIn : function () {};
    define(Array.prototype, 'at', function () {});`,
    /^line 3: defineBuiltIn with a helper that is not a constant$/,
  );
});

test('other exports of a helper file are not helpers', () => {
  const src = `var ArrayBufferViewCore = require('../internals/array-buffer-view-core');
    var aTypedArray = ArrayBufferViewCore.aTypedArray;
    function f(aTypedArray) {}
    aTypedArray(this);`;
  assert.deepEqual(findDefinitions(src).unresolved, []);
});

test('a known property of an internals file resolves through the module object', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var IteratorsCore = require('../internals/iterators-core');
    var IteratorPrototype = IteratorsCore.IteratorPrototype;
    defineBuiltIn(IteratorPrototype, 'x', function () {});`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Iterator', member: 'x' }]);
});

test('another property of an internals file goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var IteratorsCore = require('../internals/iterators-core');
    defineBuiltIn(IteratorsCore.BUGGY_SAFARI_ITERATORS, 'x', function () {});`,
    /^line 3: defineBuiltIn with an object that is not a constant$/,
  );
});

test('the bare module object of an internals file goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var IteratorsCore = require('../internals/iterators-core');
    defineBuiltIn(IteratorsCore, 'x', function () {});`,
    /^line 3: defineBuiltIn with an object that is not a constant$/,
  );
});

test('a spread in the options of $ goes to unresolved', () => {
  assertOneUnresolved(
    `var $ = require('../internals/export');
    $({ target: 'Array', ...extra }, { at: function () {} });`,
    /^line 2: \$ with options that have a spread or a computed key$/,
  );
});

test('a computed key in the options of $ goes to unresolved', () => {
  assertOneUnresolved(
    `var $ = require('../internals/export');
    $({ target: 'Array', [STAT]: true }, { at: function () {} });`,
    /^line 2: \$ with options that have a spread or a computed key$/,
  );
});

test('the last of duplicate options of $ wins', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Map', stat: true, target: 'Array' }, { of: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'static', object: 'Array', member: 'of' }]);
});

test('$ without stat and proto exports to the prototype', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Array' }, { at: function () {} });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'proto', object: 'Array', member: 'at' }]);
});

test('an undeclared globalThis is the global object', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    defineBuiltIn(globalThis.Promise.prototype, 'finally', function () {});
    defineBuiltIn(globalThis, 'self', {});`;
  assert.deepEqual(findDefinitions(src).triples, [
    { kind: 'proto', object: 'Promise', member: 'finally' },
    { kind: 'global', name: 'self' },
  ]);
});

test('two declarations of one name are not a constant', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var P = Array.prototype;
    var P = String.prototype;
    defineBuiltIn(P, 'at', function () {});`,
    /^line 4: defineBuiltIn with an object that is not a constant$/,
  );
});

test('setToStringTag on a prototype without STATIC goes to unresolved', () => {
  assertOneUnresolved(
    `var setToStringTag = require('../internals/set-to-string-tag');
    setToStringTag(Array.prototype, 'Array');`,
    /^line 2: setToStringTag with a prototype that is not static$/,
  );
});

test('setToStringTag on the global object goes to unresolved', () => {
  assertOneUnresolved(
    `var setToStringTag = require('../internals/set-to-string-tag');
    var globalThis = require('../internals/global-this');
    setToStringTag(globalThis, 'global', true);`,
    /^line 3: setToStringTag with an object that is not a constant$/,
  );
});

test('collection gives the global Set', () => {
  const src = `var collection = require('../internals/collection');
    collection('Set', function (init) { return function Set() {}; });`;
  assert.deepEqual(findDefinitions(src).triples, [{ kind: 'global', name: 'Set' }]);
});

test('requires are split into modules and internals', () => {
  const src = `require('../modules/es.map.constructor');
    var $ = require('../internals/export');
    require('../modules/es.map.group-by');
    var x = require('../internals/export');
    var other = require('some-package');`;
  assert.deepEqual(findDefinitions(src).requires, {
    modules: ['es.map.constructor', 'es.map.group-by'],
    internals: ['export'],
  });
});
