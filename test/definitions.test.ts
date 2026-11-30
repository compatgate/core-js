import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDefinitions } from '../generator/definitions.ts';

test('$ with global gives global names', () => {
  const src = `var $ = require('../internals/export');
    $({ global: true, forced: true }, { globalThis: globalThis, 'queueMicrotask': function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'global', name: 'globalThis' },
    { kind: 'global', name: 'queueMicrotask' },
  ]);
});

test('$ with target and stat gives static members', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Object', stat: true }, { groupBy: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'static', object: 'Object', member: 'groupBy' }]);
});

test('$ with target and proto gives prototype members', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Array', proto: true }, { toSorted: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Array', member: 'toSorted' }]);
});

test('$ takes the target from a string constant', () => {
  const src = `var $ = require('../internals/export');
    var SYMBOL = 'Symbol';
    $({ target: SYMBOL, stat: true }, { 'for': function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'static', object: 'Symbol', member: 'for' }]);
});

test('the variable name of a helper does not matter', () => {
  const src = `var exportIt = require('../internals/export');
    exportIt({ target: 'Array', proto: true }, { at: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Array', member: 'at' }]);
});

test('defineBuiltIn on a prototype gives a prototype member', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var ErrorPrototype = Error.prototype;
    defineBuiltIn(ErrorPrototype, 'toString', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Error', member: 'toString' }]);
});

test('defineBuiltIn takes the key from a string constant', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var TO_STRING = 'toString';
    var DatePrototype = getBuiltIn('Date').prototype;
    defineBuiltIn(DatePrototype, TO_STRING, function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Date', member: 'toString' }]);
});

test('defineBuiltIn on a constructor gives a static member', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var URLConstructor = getBuiltIn('URL');
    defineBuiltIn(URLConstructor, 'createObjectURL', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'static', object: 'URL', member: 'createObjectURL' }]);
});

test('defineBuiltIn on the global object gives a global name', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var globalThis = require('../internals/global-this');
    defineBuiltIn(globalThis, 'RegExp', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'global', name: 'RegExp' }]);
});

test('defineBuiltIn takes the object from globalThis.X.prototype', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var globalThis = require('../internals/global-this');
    var PromisePrototype = globalThis.Promise.prototype;
    defineBuiltIn(PromisePrototype, 'finally', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Promise', member: 'finally' }]);
});

test('symbol keys become @@ names', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var wellKnownSymbol = require('../internals/well-known-symbol');
    var IteratorPrototype = require('../internals/iterators-core').IteratorPrototype;
    var DISPOSE = wellKnownSymbol('dispose');
    defineBuiltIn(IteratorPrototype, DISPOSE, function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Iterator', member: '@@dispose' }]);
});

test('a symbol key works inline and in $', () => {
  const src = `var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var wellKnownSymbol = require('../internals/well-known-symbol');
    var TO_PRIMITIVE = wellKnownSymbol('toPrimitive');
    defineBuiltIn(Date.prototype, wellKnownSymbol('toPrimitive'), function () {});
    $({ target: 'Symbol', proto: true }, { [TO_PRIMITIVE]: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'proto', object: 'Date', member: '@@toPrimitive' },
    { kind: 'proto', object: 'Symbol', member: '@@toPrimitive' },
  ]);
});

test('defineBuiltInAccessor inside a condition counts', () => {
  const src = `var defineBuiltInAccessor = require('../internals/define-built-in-accessor');
    var URLSearchParamsPrototype = URLSearchParams.prototype;
    if (!('size' in URLSearchParamsPrototype)) defineBuiltInAccessor(URLSearchParamsPrototype, 'size', {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'URLSearchParams', member: 'size' }]);
});

test('exportTypedArrayMethod gives TypedArray prototype members', () => {
  const src = `var ArrayBufferViewCore = require('../internals/array-buffer-view-core');
    var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;
    exportTypedArrayMethod('toSorted', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'TypedArray', member: 'toSorted' }]);
});

test('exportTypedArrayStaticMethod gives TypedArray static members', () => {
  const src = `var exportTypedArrayStaticMethod = require('../internals/array-buffer-view-core').exportTypedArrayStaticMethod;
    exportTypedArrayStaticMethod('from', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'static', object: 'TypedArray', member: 'from' }]);
});

test('defineWellKnownSymbol gives a Symbol static member', () => {
  const src = `var defineWellKnownSymbol = require('../internals/well-known-symbol-define');
    defineWellKnownSymbol('asyncDispose');`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'static', object: 'Symbol', member: 'asyncDispose' }]);
});

test('collection gives the global Map', () => {
  const src = `var collection = require('../internals/collection');
    var collectionStrong = require('../internals/collection-strong');
    collection('Map', function (init) { return function Map() {}; }, collectionStrong);`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'global', name: 'Map' }]);
});

test('createTypedArrayConstructor gives the global Int8Array', () => {
  const src = `var createTypedArrayConstructor = require('../internals/typed-array-constructor');
    createTypedArrayConstructor('Int8', function (init) { return function Int8Array() {}; });`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'global', name: 'Int8Array' }]);
});

test('defineIterator gives values, keys, entries and @@iterator by arguments', () => {
  const src = `var defineIterator = require('../internals/iterator-define');
    module.exports = defineIterator(Array, 'Array', function () {}, function () {}, 'values');`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'proto', object: 'Array', member: 'values' },
    { kind: 'proto', object: 'Array', member: 'keys' },
    { kind: 'proto', object: 'Array', member: 'entries' },
    { kind: 'proto', object: 'Array', member: '@@iterator' },
  ]);
});

test('defineIterator without a default kind gives only @@iterator', () => {
  const src = `var defineIterator = require('../internals/iterator-define');
    defineIterator(String, 'String', function () {}, function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'String', member: '@@iterator' }]);
});

test('setSpecies gives a static @@species', () => {
  const src = `var setSpecies = require('../internals/set-species');
    var ARRAY_BUFFER = 'ArrayBuffer';
    setSpecies('Array');
    setSpecies(ARRAY_BUFFER);`;
  assert.deepEqual(findDefinitions(src).builtIns, [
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
  assert.deepEqual(findDefinitions(src).builtIns, [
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
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Array', member: '@@unscopables' }]);
});

test('built-ins keep the order of the file and have no repeats', () => {
  const src = `var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    $({ target: 'Array', proto: true }, { at: function () {} });
    defineBuiltIn(Array.prototype, 'at', function () {});
    $({ target: 'Array', stat: true }, { of: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'proto', object: 'Array', member: 'at' },
    { kind: 'static', object: 'Array', member: 'of' },
  ]);
});

test('a variable as the options argument of $ goes to unresolved', () => {
  const src = `var $ = require('../internals/export'); var opts = {}; $(opts, { x: 1 });`;
  const result = findDefinitions(src);
  assert.deepEqual(result.builtIns, []);
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0]?.message ?? '', /^line 1: \$ /);
});

test('a variable source of $ goes to unresolved', () => {
  const src = `var $ = require('../internals/export');
    var exportWrapper = function (NAME) {
      var O = {};
      $({ global: true }, O);
    };`;
  const result = findDefinitions(src);
  assert.deepEqual(result.builtIns, []);
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0]?.message ?? '', /^line 4: /);
});

test('a function parameter as the object goes to unresolved', () => {
  const src = `var setToStringTag = require('../internals/set-to-string-tag');
    var handle = function (CollectionPrototype, NAME) {
      setToStringTag(CollectionPrototype, NAME, true);
    };`;
  const result = findDefinitions(src);
  assert.deepEqual(result.builtIns, []);
  assert.equal(result.unresolved.length, 1);
});

test('a reassigned variable is not a constant', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var KEY = 'at';
    KEY = 'with';
    defineBuiltIn(Array.prototype, KEY, function () {});`;
  const result = findDefinitions(src);
  assert.deepEqual(result.builtIns, []);
  assert.equal(result.unresolved.length, 1);
});

test('a cycle of variables goes to unresolved', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var A = B;
    var B = A;
    defineBuiltIn(A, 'x', function () {});`;
  const result = findDefinitions(src);
  assert.deepEqual(result.builtIns, []);
  assert.equal(result.unresolved.length, 1);
});

test('calls of other functions are ignored', () => {
  const src = `var uncurryThis = require('../internals/function-uncurry-this');
    var push = uncurryThis([].push);
    push([], 1);`;
  assert.deepEqual(findDefinitions(src), {
    builtIns: [],
    unresolved: [],
    requires: { modules: [], internals: ['function-uncurry-this'] },
    internalObjects: [],
  });
});

function assertOneUnresolved(src: string, pattern: RegExp): void {
  const result = findDefinitions(src);
  assert.deepEqual(result.builtIns, []);
  assert.equal(result.unresolved.length, 1, result.unresolved.map(item => item.message).join('\n'));
  assert.match(result.unresolved[0]?.message ?? '', pattern);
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
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(result.unresolved, [
    {
      message: 'line 3: defineBuiltIn with a helper that is not a constant',
      text: "defineBuiltIn.call(null, Array.prototype, 'at', function () {});",
    },
    {
      message: 'line 4: exportTypedArrayMethod with a helper that is not a constant',
      text: "exportTypedArrayMethod.apply(null, ['at', function () {}]);",
    },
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
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Iterator', member: 'x' }]);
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
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'static', object: 'Array', member: 'of' }]);
});

test('$ without stat and proto exports to the prototype', () => {
  const src = `var $ = require('../internals/export');
    $({ target: 'Array' }, { at: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Array', member: 'at' }]);
});

test('an undeclared globalThis is the global object', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    defineBuiltIn(globalThis.Promise.prototype, 'finally', function () {});
    defineBuiltIn(globalThis, 'self', {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [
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
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'global', name: 'Set' }]);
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

test('a local constructor that $ exports as a global stands for that global', () => {
  const src = `var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var setToStringTag = require('../internals/set-to-string-tag');
    var URLConstructor = function URL(url) {};
    var URLPrototype = URLConstructor.prototype;
    defineBuiltIn(URLPrototype, 'toJSON', function () {});
    defineBuiltIn(URLConstructor, 'createObjectURL', function () {});
    setToStringTag(URLConstructor, 'URL');
    $({ global: true, constructor: true }, { URL: URLConstructor });`;
  assert.deepEqual(findDefinitions(src), {
    builtIns: [
      { kind: 'proto', object: 'URL', member: 'toJSON' },
      { kind: 'static', object: 'URL', member: 'createObjectURL' },
      { kind: 'proto', object: 'URL', member: '@@toStringTag' },
      { kind: 'global', name: 'URL' },
    ],
    unresolved: [],
    requires: { modules: [], internals: ['export', 'define-built-in', 'set-to-string-tag'] },
    internalObjects: [],
  });
});

test('both branches of a conditional export stand for the global', () => {
  const src = `var $ = require('../internals/export');
    var defineBuiltInAccessor = require('../internals/define-built-in-accessor');
    var $DOMException = function DOMException() {};
    var NativeDOMException = function () {};
    defineBuiltInAccessor($DOMException.prototype, 'code', {});
    defineBuiltInAccessor(NativeDOMException.prototype, 'name', {});
    $({ global: true }, { DOMException: FORCED ? $DOMException : NativeDOMException });`;
  const result = findDefinitions(src);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(result.builtIns, [
    { kind: 'proto', object: 'DOMException', member: 'code' },
    { kind: 'proto', object: 'DOMException', member: 'name' },
    { kind: 'global', name: 'DOMException' },
  ]);
});

/** One unresolved definition at line 4, next to the built-ins that the export of the source gives. */
function assertUnresolvedAtLine4(src: string): void {
  const result = findDefinitions(src);
  assert.equal(result.unresolved.length, 1, result.unresolved.map(item => item.message).join('\n'));
  assert.match(result.unresolved[0]?.message ?? '', /^line 4: defineBuiltIn with an object that is not a constant$/);
}

test('a name that $ exports under two globals goes to unresolved', () => {
  assertUnresolvedAtLine4(`var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var C = function () {};
    defineBuiltIn(C.prototype, 'x', function () {});
    $({ global: true }, { A: C, B: C });`);
});

test('$ with a target does not make a name stand for a global', () => {
  assertUnresolvedAtLine4(`var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var C = function () {};
    defineBuiltIn(C.prototype, 'x', function () {});
    $({ target: 'Object', stat: true }, { C: C });`);
});

test('a guard A && A.prototype resolves to A.prototype', () => {
  const src = `var defineBuiltInAccessor = require('../internals/define-built-in-accessor');
    var globalThis = require('../internals/global-this');
    var NativeSymbol = globalThis.Symbol;
    var SymbolPrototype = NativeSymbol && NativeSymbol.prototype;
    defineBuiltInAccessor(SymbolPrototype, 'description', {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Symbol', member: 'description' }]);
});

test('a guard by another name goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var P = FLAG && Array.prototype;
    defineBuiltIn(P, 'at', function () {});`,
    /^line 3: defineBuiltIn with an object that is not a constant$/,
  );
});

test('a chained assignment resolves to the member that receives the value', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var create = require('../internals/object-create');
    var getBuiltIn = require('../internals/get-built-in');
    var DOMExceptionPrototype = getBuiltIn('DOMException').prototype = create(Error.prototype);
    defineBuiltIn(DOMExceptionPrototype, 'x', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'DOMException', member: 'x' }]);
});

test('a name whose values all give one object resolves', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var globalThis = require('../internals/global-this');
    var PromisePrototype = getBuiltIn('Promise').prototype;
    var NativePromise;
    NativePromise = globalThis.Promise;
    if (FLAG) PromisePrototype = NativePromise && NativePromise.prototype;
    defineBuiltIn(PromisePrototype, 'then', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Promise', member: 'then' }]);
});

test('a name that a loop, an operator or a pattern changes goes to unresolved', () => {
  for (const change of ['for (P in O) {}', 'P += 1;', '[P] = list;', 'P++;']) {
    assertOneUnresolved(
      `var defineBuiltIn = require('../internals/define-built-in');
    P = Array.prototype;
    ${change}
    defineBuiltIn(P, 'at', function () {});`,
      /^line 4: defineBuiltIn with an object that is not a constant$/,
    );
  }
});

test('a name that a for-in loop declares goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    for (var P in O) {}
    P = Array.prototype;
    defineBuiltIn(P, 'at', function () {});`,
    /^line 4: defineBuiltIn with an object that is not a constant$/,
  );
});

test('defineBuiltIns gives a member for each key of the source', () => {
  const src = `var defineBuiltIns = require('../internals/define-built-ins');
    var getBuiltIn = require('../internals/get-built-in');
    var URLSearchParamsPrototype = getBuiltIn('URLSearchParams').prototype;
    defineBuiltIns(URLSearchParamsPrototype, { append: function () {}, 'delete': function () {} }, { enumerable: true });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'proto', object: 'URLSearchParams', member: 'append' },
    { kind: 'proto', object: 'URLSearchParams', member: 'delete' },
  ]);
});

test('the result of collection is the constructor that it names', () => {
  const src = `var collection = require('../internals/collection');
    var defineBuiltIns = require('../internals/define-built-ins');
    var $WeakMap = collection('WeakMap', wrapper, collectionWeak);
    var WeakMapPrototype = $WeakMap.prototype;
    defineBuiltIns(WeakMapPrototype, { set: function set(key, value) {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'global', name: 'WeakMap' },
    { kind: 'proto', object: 'WeakMap', member: 'set' },
  ]);
});

test('defineBuiltIns with a source that is not an object literal goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIns = require('../internals/define-built-ins');
    defineBuiltIns(Array.prototype, methods);`,
    /^line 2: defineBuiltIns with a source that is not an object literal$/,
  );
});

test('defineSymbolToPrimitive gives Symbol.prototype.@@toPrimitive', () => {
  const src = `var defineSymbolToPrimitive = require('../internals/symbol-define-to-primitive');
    defineSymbolToPrimitive();`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Symbol', member: '@@toPrimitive' }]);
});

test('fixRegExpWellKnownSymbolLogic gives the String method and the RegExp symbol method', () => {
  const src = `var fixRegExpWellKnownSymbolLogic = require('../internals/fix-regexp-well-known-symbol-logic');
    fixRegExpWellKnownSymbolLogic('match', function (MATCH, nativeMatch) { return []; });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'proto', object: 'String', member: 'match' },
    { kind: 'proto', object: 'RegExp', member: '@@match' },
  ]);
});

test('createTypedArrayConstructor with CLAMPED gives the global Uint8ClampedArray', () => {
  const src = `var createTypedArrayConstructor = require('../internals/typed-array-constructor');
    createTypedArrayConstructor('Uint8', function (init) {}, true);`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'global', name: 'Uint8ClampedArray' }]);
});

test('createTypedArrayConstructor with an unknown CLAMPED goes to unresolved', () => {
  assertOneUnresolved(
    `var createTypedArrayConstructor = require('../internals/typed-array-constructor');
    createTypedArrayConstructor('Uint8', function (init) {}, CLAMPED);`,
    /^line 2: createTypedArrayConstructor with a CLAMPED argument that is not a constant$/,
  );
});

test('a parameter that also receives a value goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    function f(P) { P = Array.prototype; }
    var P = Array.prototype;
    defineBuiltIn(P, 'at', function () {});`,
    /^line 4: defineBuiltIn with an object that is not a constant$/,
  );
});

test('a multi-valued name whose values disagree goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var P = Array.prototype;
    if (FLAG) P = String.prototype;
    defineBuiltIn(P, 'at', function () {});`,
    /^line 4: defineBuiltIn with an object that is not a constant$/,
  );
});

test('the guard on the left of && in an export is not the exported object', () => {
  const src = `var $ = require('../internals/export');
    var getBuiltIn = require('../internals/get-built-in');
    var defineBuiltIn = require('../internals/define-built-in');
    var NATIVE = getBuiltIn('Headers');
    var W = function fetch() {};
    defineBuiltIn(NATIVE, 'x', function () {});
    defineBuiltIn(W, 'y', function () {});
    $({ global: true }, { fetch: NATIVE && W });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'static', object: 'Headers', member: 'x' },
    { kind: 'static', object: 'fetch', member: 'y' },
    { kind: 'global', name: 'fetch' },
  ]);
});

test('a parameter that shadows an exported name is not the global', () => {
  const result = findDefinitions(`var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var C = function () {};
    function patch(C) { defineBuiltIn(C.prototype, 'x', function () {}); }
    $({ global: true }, { C: C });`);
  assert.deepEqual(result.builtIns, [{ kind: 'global', name: 'C' }]);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    ['line 4: defineBuiltIn with an object that is not a constant'],
  );
});

test('an unresolved call keeps the text of its line', () => {
  const result = findDefinitions(`var defineWellKnownSymbol = require('../internals/well-known-symbol-define');
    names.forEach(function (name) {
      defineWellKnownSymbol(name);
    });`);
  assert.deepEqual(result.unresolved, [
    {
      message: 'line 3: defineWellKnownSymbol with a name that is not a constant',
      text: 'defineWellKnownSymbol(name);',
    },
  ]);
});

test('the internal objects that resolve an object are listed', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    var IteratorPrototype = require('../internals/iterators-core').IteratorPrototype;
    defineBuiltIn(IteratorPrototype, 'x', function () {});`;
  assert.deepEqual(findDefinitions(src).internalObjects, ['iterators-core.IteratorPrototype']);
});

test('only the global require with one path is a require', () => {
  for (const src of [
    `load('../modules/es.map.constructor');`,
    `require('../modules/es.map.group-by', 1);`,
    `require();`,
    `var require = load; require('../internals/export');`,
  ]) {
    assert.deepEqual(findDefinitions(src).requires, { modules: [], internals: [] }, src);
  }
});

test('a key that names itself through a computed member goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var KEY = O[KEY];
    defineBuiltIn(Array.prototype, KEY, function () {});`,
    /^line 3: defineBuiltIn with a key that is not a constant$/,
  );
});

test('a name that names itself goes to unresolved', () => {
  assertOneUnresolved(
    `var setSpecies = require('../internals/set-species');
    var A = B;
    var B = A;
    setSpecies(A);`,
    /^line 4: setSpecies with a name that is not a constant$/,
  );
});

test('a guard other than A && A.prototype goes to unresolved', () => {
  for (const guard of [
    'Array || Array.prototype',
    'FLAG.x && getBuiltIn("Array").prototype',
    'Array && getBuiltIn("Array").prototype',
    'Array && Array',
  ]) {
    assertOneUnresolved(
      `var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var P = ${guard};
    defineBuiltIn(P, 'at', function () {});`,
      /^line 4: defineBuiltIn with an object that is not a constant$/,
    );
  }
});

test('a chained assignment to a name goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var P = Q = Array.prototype;
    defineBuiltIn(P, 'at', function () {});`,
    /^line 3: defineBuiltIn with an object that is not a constant$/,
  );
});

test('a missing argument goes to unresolved', () => {
  const result = findDefinitions(`var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var defineBuiltIns = require('../internals/define-built-ins');
    var setSpecies = require('../internals/set-species');
    var setToStringTag = require('../internals/set-to-string-tag');
    $();
    $({ target: 'Array' });
    defineBuiltIn();
    defineBuiltIn(Array.prototype);
    defineBuiltIns(Array.prototype);
    setSpecies();
    setToStringTag();`);
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [
      'line 6: $ with options that are not an object literal',
      'line 7: $ with a source that is not an object literal',
      'line 8: defineBuiltIn with an object that is not a constant',
      'line 9: defineBuiltIn with a key that is not a constant',
      'line 10: defineBuiltIns with a source that is not an object literal',
      'line 11: setSpecies with a name that is not a constant',
      'line 12: setToStringTag with an object that is not a constant',
    ],
  );
});

test('a spread argument goes to unresolved', () => {
  const result = findDefinitions(`var defineBuiltIn = require('../internals/define-built-in');
    var setSpecies = require('../internals/set-species');
    defineBuiltIn(...args);
    defineBuiltIn(Array.prototype, ...keys);
    setSpecies(...names);`);
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [
      'line 3: defineBuiltIn with an object that is not a constant',
      'line 4: defineBuiltIn with a key that is not a constant',
      'line 5: setSpecies with a name that is not a constant',
    ],
  );
});

test('a member of a string is not a key', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    defineBuiltIn(Array.prototype, 'at'.name, function () {});`,
    /^line 2: defineBuiltIn with a key that is not a constant$/,
  );
});

test('an empty string is a key', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    defineBuiltIn(Array.prototype, '', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Array', member: '' }]);
});

test('$ reads undefined, strings and literal keys in its options', () => {
  const src = `var $ = require('../internals/export');
    var YES = 'yes';
    var NO = '';
    $({ target: 'Array', stat: undefined }, { at: function () {} });
    $({ target: 'Array', stat: YES }, { of: function () {} });
    $({ target: 'Array', stat: NO }, { with: function () {} });
    $({ 'target': 'Object', 'stat': true }, { groupBy: function () {} });`;
  assert.deepEqual(findDefinitions(src).builtIns, [
    { kind: 'proto', object: 'Array', member: 'at' },
    { kind: 'static', object: 'Array', member: 'of' },
    { kind: 'proto', object: 'Array', member: 'with' },
    { kind: 'static', object: 'Object', member: 'groupBy' },
  ]);
});

test('a declared undefined is not the undefined value', () => {
  assertOneUnresolved(
    `var $ = require('../internals/export');
    var undefined = 1;
    $({ target: 'Array', stat: undefined }, { at: function () {} });`,
    /^line 3: \$ with a global or stat option that is not a constant$/,
  );
});

test('$ with an unknown stat goes to unresolved', () => {
  assertOneUnresolved(
    `var $ = require('../internals/export');
    $({ target: 'Array', stat: STAT }, { at: function () {} });`,
    /^line 2: \$ with a global or stat option that is not a constant$/,
  );
});

test('a name that a pattern, a function, a class or a catch declares goes to unresolved', () => {
  for (const declaration of [
    'var { a: P } = O;',
    'var { ...P } = O;',
    'var [, P] = O;',
    'var [...P] = O;',
    'var [P = 1] = O;',
    'function f({ x: [P] }) {}',
    'var f = (P) => P;',
    'function P() {}',
    'class P {}',
    'try {} catch (P) {}',
    '({ P } = O);',
  ]) {
    assertOneUnresolved(
      `var defineBuiltIn = require('../internals/define-built-in');
    ${declaration}
    P = Array.prototype;
    defineBuiltIn(P, 'at', function () {});`,
      /^line 4: defineBuiltIn with an object that is not a constant$/,
    );
  }
});

test('a member in a pattern declares no name', () => {
  const src = `var defineBuiltIn = require('../internals/define-built-in');
    [O.P] = list;
    P = Array.prototype;
    defineBuiltIn(P, 'at', function () {});`;
  assert.deepEqual(findDefinitions(src).builtIns, [{ kind: 'proto', object: 'Array', member: 'at' }]);
});

test('the values of a name must agree on the global object', () => {
  const result = findDefinitions(`var defineBuiltIn = require('../internals/define-built-in');
    var G = globalThis;
    if (FLAG) G = require('../internals/global-this');
    defineBuiltIn(G, 'self', {});
    var P = globalThis;
    if (FLAG) P = Array;
    defineBuiltIn(P, 'at', function () {});
    var Q = Array;
    if (FLAG) Q = globalThis;
    defineBuiltIn(Q, 'at', function () {});`);
  assert.deepEqual(result.builtIns, [{ kind: 'global', name: 'self' }]);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [
      'line 7: defineBuiltIn with an object that is not a constant',
      'line 10: defineBuiltIn with an object that is not a constant',
    ],
  );
});

test('a name that $ exports as a global is not a string constant', () => {
  const result = findDefinitions(`var $ = require('../internals/export');
    var setSpecies = require('../internals/set-species');
    var NAME = 'Map';
    setSpecies(NAME);
    $({ global: true }, { Name: NAME });`);
  assert.deepEqual(result.builtIns, [{ kind: 'global', name: 'Name' }]);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    ['line 4: setSpecies with a name that is not a constant'],
  );
});

test('a symbol key needs one constant name and no member after the call', () => {
  const result = findDefinitions(`var defineBuiltIn = require('../internals/define-built-in');
    var wellKnownSymbol = require('../internals/well-known-symbol');
    defineBuiltIn(Array.prototype, wellKnownSymbol('iterator').description, function () {});
    defineBuiltIn(Array.prototype, wellKnownSymbol(), function () {});
    defineBuiltIn(Array.prototype, wellKnownSymbol('iterator', 1), function () {});
    defineBuiltIn(Array.prototype, wellKnownSymbol(NAME), function () {});
    defineBuiltIn(Array.prototype, Symbol('iterator'), function () {});`);
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [3, 4, 5, 6, 7].map(line => `line ${line}: defineBuiltIn with a key that is not a constant`),
  );
});

test('a global export reads written-out keys and skips the others', () => {
  const result = findDefinitions(`var $ = require('../internals/export');
    var defineBuiltIn = require('../internals/define-built-in');
    var C = function () {};
    var D = function () {};
    defineBuiltIn(C, 'x', function () {});
    defineBuiltIn(D, 'y', function () {});
    $({ global: true }, { 'Quoted': C, [KEY]: D, ...rest });`);
  assert.deepEqual(result.builtIns, [
    { kind: 'static', object: 'Quoted', member: 'x' },
    { kind: 'global', name: 'Quoted' },
  ]);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [
      'line 6: defineBuiltIn with an object that is not a constant',
      'line 7: $ with a source key that is not a constant',
      'line 7: $ with a source key that is not a constant',
    ],
  );
});

test('a member after a helper or a computed member of a helper file is not a helper call', () => {
  const result = findDefinitions(`var core = require('../internals/array-buffer-view-core');
    core.exportTypedArrayMethod.x('at', function () {});
    core[exportTypedArrayMethod]('at', function () {});`);
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(result.unresolved, []);
});

test('a helper behind a comma goes to unresolved', () => {
  assertOneUnresolved(
    `var define = (0, 1, require('../internals/define-built-in'));
    define(Array.prototype, 'at', function () {});`,
    /^line 2: defineBuiltIn with a helper that is not a constant$/,
  );
});

test('a cycle of names with several values goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    var A, B;
    A = B;
    B = A;
    if (FLAG) A = Array.prototype;
    defineBuiltIn(A, 'at', function () {});`,
    /^line 6: defineBuiltIn with an object that is not a constant$/,
  );
});

/** `P0 = P1, P1 = P2, …`: a chain of names with several values that ends in `Array.prototype`. */
function chainOfValues(length: number): string {
  const names = Array.from({ length }, (_, index) => `P${index}`);
  const assignments = names.map((name, index) => `${name} = ${names[index + 1] ?? 'Array.prototype'};`);
  return `var defineBuiltIn = require('../internals/define-built-in');
    var ${names.join(', ')};
    ${assignments.join('\n')}
    defineBuiltIn(P0, 'at', function () {});`;
}

test('a chain of 33 names with several values resolves and a longer one does not', () => {
  assert.deepEqual(findDefinitions(chainOfValues(33)).builtIns, [{ kind: 'proto', object: 'Array', member: 'at' }]);
  const longer = findDefinitions(chainOfValues(34));
  assert.deepEqual(longer.builtIns, []);
  assert.equal(longer.unresolved.length, 1);
});

test('only getBuiltIn and collection name an object by their argument', () => {
  const result = findDefinitions(`var defineBuiltIn = require('../internals/define-built-in');
    var getBuiltIn = require('../internals/get-built-in');
    var collection = require('../internals/collection');
    defineBuiltIn(load('Array'), 'a', function () {});
    defineBuiltIn(load('Array', 1), 'b', function () {});
    defineBuiltIn(getBuiltIn(NAME).prototype, 'c', function () {});
    defineBuiltIn(getBuiltIn('Array', 1), 'd', function () {});
    defineBuiltIn(collection('Set'), 'e', function () {});`);
  assert.deepEqual(result.builtIns, [
    { kind: 'static', object: 'Set', member: 'e' },
    { kind: 'global', name: 'Set' },
  ]);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [4, 5, 6, 7].map(line => `line ${line}: defineBuiltIn with an object that is not a constant`),
  );
});

test('a member other than prototype goes to unresolved', () => {
  const result = findDefinitions(`var defineBuiltIn = require('../internals/define-built-in');
    defineBuiltIn(Array.from, 'x', function () {});
    defineBuiltIn(Array.prototype.prototype, 'x', function () {});`);
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(
    result.unresolved.map(item => item.message),
    [2, 3].map(line => `line ${line}: defineBuiltIn with an object that is not a constant`),
  );
});

test('a loop variable with an initializer goes to unresolved', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    for (var P = Array.prototype in O) {}
    defineBuiltIn(P, 'at', function () {});`,
    /^line 3: defineBuiltIn with an object that is not a constant$/,
  );
});

test('only the last expression after commas is the value of a name', () => {
  const result = findDefinitions(`var define = (0, require('../internals/define-built-in'), wrap);
    define(Array.prototype, 'at', function () {});`);
  assert.deepEqual(result.builtIns, []);
  assert.deepEqual(result.unresolved, []);
});

test('a private member is not an object', () => {
  assertOneUnresolved(
    `var defineBuiltIn = require('../internals/define-built-in');
    class A { #p; m() { defineBuiltIn(this.#p, 'at', function () {}); } }`,
    /^line 2: defineBuiltIn with an object that is not a constant$/,
  );
});
