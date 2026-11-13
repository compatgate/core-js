import type { Triple } from './types.ts';

/**
 * Objects that core-js builds inside `internals/` and that modules then extend. The parser cannot see what these
 * files export, so the list names the object. The key `<file>` is the export of `require('../internals/<file>')`;
 * the key `<file>.<property>` is one property of it, as in `.IteratorPrototype`. One file can export several objects,
 * so a property or a bare export that the list does not name is not an object.
 */
export const INTERNAL_OBJECTS: Readonly<Record<string, { object: string; prototype: boolean }>> = {
  'iterators-core.IteratorPrototype': { object: 'Iterator', prototype: true },
  // The file exports `globalThis.Promise`: the native constructor that the promise modules patch.
  'promise-native-constructor': { object: 'Promise', prototype: false },
  // The file finds %AsyncIteratorPrototype% through the native async generators, or builds it.
  'async-iterator-prototype': { object: 'AsyncIterator', prototype: true },
};

/**
 * Comment paths that a module names without a definition the parser can see. The key is the module, `path` is the path
 * as the comment writes it. An entry that names an unknown module or a path that no comment of the module has fails
 * the generation: the entry is stale.
 */
export const COMMENT_EXCEPTIONS: Readonly<Record<string, { path: string; reason: string }[]>> = {};

/**
 * A module that the parser or the BCD lookup cannot pair. `triples` replace the parsed triples and go through the BCD
 * lookup as parsed ones do. `ids` name the BCD features of the module when the lookup cannot find them from the
 * triples: the parsed triples stay, because the comment check and the dependencies need what the module defines.
 */
export type ManualPair = { triples: Triple[]; reason: string } | { ids: string[]; reason: string };

const WRAPS_FETCH =
  '`web.url-search-params.constructor` exports `fetch` and `Request` as globals, but only as wrappers of the native ' +
  'ones, so that they accept a polyfilled `URLSearchParams`. Without native `fetch` it defines neither, so the ' +
  'parsed `fetch` and `Request` triples would pair the module with features that it does not polyfill. The list is ' +
  'the parsed triples without those two.';

/**
 * The unresolved definitions of a module with a pair stop counting. A module that leaves `data.json` and an id that
 * leaves BCD fail the generation: the entry is stale.
 */
export const MANUAL_PAIRS: Readonly<Record<string, ManualPair>> = {
  'es.error.cause': {
    // The WebAssembly errors also get `cause`, but BCD has no id for that.
    ids: ['javascript.builtins.Error.Error.options_cause_parameter', 'javascript.builtins.Error.cause'],
    reason:
      'The module wraps the existing error constructors to accept the `cause` option. It fills the exported object ' +
      'by a computed key inside helper functions, so the parser sees no keys, and the globals that it re-exports ' +
      'are not new features.',
  },
  'es.function.has-instance': {
    triples: [{ kind: 'proto', object: 'Function', member: '@@hasInstance' }],
    reason:
      'The module defines the method through `object-define-property`. The call table does not read that helper: ' +
      'core-js calls it for internal state too, with keys that the parser cannot compute.',
  },
  'es.iterator.constructor': {
    triples: [
      { kind: 'global', name: 'Iterator' },
      { kind: 'proto', object: 'Iterator', member: '@@toStringTag' },
      { kind: 'proto', object: 'Iterator', member: 'constructor' },
    ],
    reason:
      'The module defines the two accessors through a local function, and the key comes in as a parameter of that ' +
      'function. The parser does not follow arguments into a function.',
  },
  'es.object.define-getter': underscored('defineGetter'),
  'es.object.define-setter': underscored('defineSetter'),
  'es.object.lookup-getter': underscored('lookupGetter'),
  'es.object.lookup-setter': underscored('lookupSetter'),
  'es.object.proto': underscored('proto'),
  'es.symbol': {
    triples: [
      { kind: 'global', name: 'Symbol' },
      { kind: 'proto', object: 'Symbol', member: 'toString' },
      { kind: 'proto', object: 'Symbol', member: 'description' },
      { kind: 'proto', object: 'Symbol', member: '@@toPrimitive' },
      { kind: 'proto', object: 'Symbol', member: '@@toStringTag' },
      { kind: 'static', object: 'Symbol', member: 'for' },
      { kind: 'static', object: 'Symbol', member: 'keyFor' },
      { kind: 'static', object: 'Symbol', member: 'withoutSetter' },
      { kind: 'static', object: 'Symbol', member: 'useSetter' },
      { kind: 'static', object: 'Symbol', member: 'useSimple' },
      { kind: 'proto', object: 'Object', member: 'propertyIsEnumerable' },
      { kind: 'static', object: 'Object', member: 'create' },
      { kind: 'static', object: 'Object', member: 'defineProperty' },
      { kind: 'static', object: 'Object', member: 'defineProperties' },
      { kind: 'static', object: 'Object', member: 'getOwnPropertyDescriptor' },
      { kind: 'static', object: 'Object', member: 'getOwnPropertyNames' },
      { kind: 'static', object: 'Object', member: 'getOwnPropertySymbols' },
    ],
    reason:
      '`es.symbol.constructor` calls `defineWellKnownSymbol(name)` in a loop over the symbols that other modules ' +
      'created before. Those symbols are features of their own modules, such as `es.symbol.iterator`. The list is ' +
      'the triples that the parser reads from the other calls of the module and its submodules.',
  },
  'web.dom-collections.for-each': {
    ids: ['api.DOMTokenList.forEach', 'api.NodeList.forEach'],
    reason:
      'The module copies `Array.prototype.forEach` to the DOM collections that `internals/dom-iterables` flags as ' +
      'iterable, through `createNonEnumerableProperty` in a loop over their names. BCD has these two of them.',
  },
  'web.dom-collections.iterator': {
    ids: [
      'api.CSSStyleDeclaration.@@iterator',
      'api.DOMTokenList.@@iterator',
      'api.DOMTokenList.entries',
      'api.DOMTokenList.keys',
      'api.DOMTokenList.values',
      'api.NodeList.@@iterator',
      'api.NodeList.entries',
      'api.NodeList.keys',
      'api.NodeList.values',
    ],
    reason:
      'The module copies the array iterator to every DOM collection of `internals/dom-iterables`, and `entries`, ' +
      '`keys`, `values` to the ones flagged as iterable, through `createNonEnumerableProperty` in a loop over their ' +
      'names. The ids are the collections and methods that BCD has.',
  },
  'web.immediate': {
    ids: ['api.Window.clearImmediate', 'api.Window.setImmediate'],
    reason: 'BCD describes the global functions as members of `Window`, which the lookup for a global does not try.',
  },
  'web.self': {
    ids: ['api.Window.self', 'api.WorkerGlobalScope.self'],
    reason:
      'BCD describes `self` as a member of `Window` and `WorkerGlobalScope`, which the lookup for a global does not try.',
  },
  'web.url': {
    triples: [
      { kind: 'global', name: 'URL' },
      ...members('proto', 'URL', [
        'href',
        'origin',
        'protocol',
        'username',
        'password',
        'host',
        'hostname',
        'port',
        'pathname',
        'search',
        'searchParams',
        'hash',
        'toJSON',
        'toString',
        '@@toStringTag',
      ]),
      ...members('static', 'URL', ['createObjectURL', 'revokeObjectURL']),
      ...urlSearchParams(),
    ],
    reason: WRAPS_FETCH,
  },
  'web.url-search-params': { triples: urlSearchParams(), reason: WRAPS_FETCH },
};

function members(kind: 'static' | 'proto', object: string, names: readonly string[]): Triple[] {
  return names.map(member => ({ kind, object, member }));
}

/** BCD drops the underscores of the legacy `Object.prototype.__x__` members in its ids. */
function underscored(member: string): ManualPair {
  return {
    ids: [`javascript.builtins.Object.${member}`],
    reason: `BCD names the id of \`Object.prototype.__${member}__\` without the underscores.`,
  };
}

/** What `web.url-search-params.constructor` defines; `web.url` requires it too. */
function urlSearchParams(): Triple[] {
  return [
    { kind: 'global', name: 'URLSearchParams' },
    ...members('proto', 'URLSearchParams', [
      'append',
      'delete',
      'get',
      'getAll',
      'has',
      'set',
      'sort',
      'forEach',
      'keys',
      'values',
      'entries',
      '@@iterator',
      'toString',
      'size',
      '@@toStringTag',
    ]),
  ];
}

/**
 * Modules that polyfill no feature with a BCD id. The generation skips them: they get no row, and their unresolved
 * definitions do not count. A module that leaves `data.json` or starts to define a BCD feature fails the generation:
 * the entry is stale.
 */
export const NOT_FEATURES: Readonly<Record<string, string>> = {
  'es.json.to-string-tag': 'The module defines only `JSON[@@toStringTag]`, and BCD has no id for it.',
  'es.math.to-string-tag': 'The module defines only `Math[@@toStringTag]`, and BCD has no id for it.',
  'web.dom-exception.to-string-tag':
    'The module defines only `DOMException.prototype[@@toStringTag]`, and BCD has no id for it.',
};
