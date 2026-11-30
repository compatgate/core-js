import type { BuiltIn } from './built-in.ts';

/**
 * Objects that core-js builds inside `internals/` and that modules then extend. The parser cannot see what these
 * files export, so the list names the object. The key `<file>` is the export of `require('../internals/<file>')`;
 * the key `<file>.<property>` is one property of it, as in `.IteratorPrototype`. One file can export several objects,
 * so a property or a bare export that the list does not name is not an object. An entry that no module uses is stale.
 */
export const INTERNAL_OBJECTS: Readonly<Record<string, { object: string; prototype: boolean }>> = {
  // The file finds %IteratorPrototype% through the native array iterator, or builds it.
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
 * Corrections to the parse of one module. Each field keeps the parse and changes one thing, so that a new core-js
 * release that changes the module shows up as a stale entry instead of a silent copy. Every pair needs a reason.
 */
export interface ManualPair {
  reason: string;
  /**
   * Parsed built-ins that do not polyfill a feature, such as a wrapper that core-js exports over a native global. They
   * leave the module: no row, and no dependency on the module. A built-in that the parse no longer gives is stale.
   */
  exclude?: BuiltIn[];
  /** Built-ins that the parse cannot see. A built-in that the parse already gives is stale. */
  builtIns?: BuiltIn[];
  /**
   * Unresolved definitions that define nothing beyond `builtIns`, by the file and the trimmed text of the line where
   * the call starts. A line number would change with every edit of the file. A site that no longer appears is stale.
   */
  accept?: { file: string; text: string; reason: string }[];
  /**
   * The BCD ids of the module, when the lookup cannot find them from its built-ins. They replace the lookup; the
   * built-ins stay for the comment check and the dependencies. An id that BCD lacks is stale.
   */
  ids?: string[];
}

const WRAPS_FETCH_REASON =
  '`web.url-search-params.constructor` exports `fetch` and `Request` only as wrappers of the native ones, so that ' +
  'they accept a polyfilled `URLSearchParams`. Without native `fetch` it defines neither.';

const WRAPPED_FETCH: BuiltIn[] = [
  { kind: 'global', name: 'fetch' },
  { kind: 'global', name: 'Request' },
];

/** A module that a manual pair names must be a module of `data.json`; otherwise the entry is stale. */
export const MANUAL_PAIRS: Readonly<Record<string, ManualPair>> = {
  'es.aggregate-error.cause': {
    exclude: [{ kind: 'global', name: 'AggregateError' }],
    reason:
      'The module re-exports a wrapper of the existing `AggregateError` that accepts the `cause` option; without ' +
      'native `AggregateError` it wraps nothing. BCD has no id for the option, so the module is also in NOT_FEATURES.',
  },
  'es.error.cause': {
    // The WebAssembly errors also get `cause`, but BCD has no id for that.
    ids: ['javascript.builtins.Error.Error.options_cause_parameter', 'javascript.builtins.Error.cause'],
    accept: [
      {
        file: 'modules/es.error.cause.js',
        text: '$({ global: true, constructor: true, arity: 1, forced: FORCED }, O);',
        reason: 'Exports the wrapper of an existing global error constructor; the ids describe it.',
      },
      {
        file: 'modules/es.error.cause.js',
        text: '$({ target: WEB_ASSEMBLY, stat: true, constructor: true, arity: 1, forced: FORCED }, O);',
        reason: 'Exports the wrapper of an existing WebAssembly error constructor; BCD has no id for its `cause`.',
      },
    ],
    reason:
      'The module wraps the existing error constructors to accept the `cause` option. It fills the exported object ' +
      'by a computed key inside helper functions, and the globals that it re-exports are not new features.',
  },
  'es.function.has-instance': {
    builtIns: [{ kind: 'proto', object: 'Function', member: '@@hasInstance' }],
    reason:
      'The module defines the method through `object-define-property`. The call table does not read that helper: ' +
      'core-js calls it for internal state too, with keys that the parser cannot compute.',
  },
  'es.iterator.constructor': {
    builtIns: [
      { kind: 'proto', object: 'Iterator', member: '@@toStringTag' },
      { kind: 'proto', object: 'Iterator', member: 'constructor' },
    ],
    accept: [
      {
        file: 'modules/es.iterator.constructor.js',
        text: 'defineBuiltInAccessor(IteratorPrototype, key, {',
        reason: 'The local function receives the key as a parameter; its two calls give the two built-ins.',
      },
    ],
    reason: 'The module defines two accessors through a local function; the parser does not follow arguments into it.',
  },
  'es.object.define-getter': underscored('defineGetter'),
  'es.object.define-setter': underscored('defineSetter'),
  'es.object.lookup-getter': underscored('lookupGetter'),
  'es.object.lookup-setter': underscored('lookupSetter'),
  'es.object.proto': underscored('proto'),
  'es.symbol': {
    exclude: [
      { kind: 'proto', object: 'Object', member: 'propertyIsEnumerable' },
      ...members('static', 'Object', [
        'create',
        'defineProperty',
        'defineProperties',
        'getOwnPropertyDescriptor',
        'getOwnPropertyNames',
      ]),
    ],
    accept: [
      {
        file: 'modules/es.symbol.constructor.js',
        text: 'defineWellKnownSymbol(name);',
        reason:
          'A loop over the symbols that other modules created before; those symbols are features of their own ' +
          'modules, such as `es.symbol.iterator`.',
      },
    ],
    reason:
      'Without native `Symbol` the module replaces these `Object` methods so that they hide symbol keys. They are ' +
      'not polyfills of the methods: their own modules are, and `es.symbol` would pull `Symbol` into their answers.',
  },
  'es.symbol.description': {
    exclude: [{ kind: 'global', name: 'Symbol' }],
    reason:
      'The module re-exports a wrapper of the native `Symbol` that keeps the description; without native `Symbol` ' +
      'it does nothing. `es.symbol` polyfills `Symbol`.',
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
    accept: [
      {
        file: 'modules/web.dom-collections.iterator.js',
        text: 'setToStringTag(CollectionPrototype, COLLECTION_NAME, true);',
        reason: 'Sets `@@toStringTag` of each DOM collection; BCD has no id for these tags.',
      },
    ],
    reason:
      'The module copies the array iterator to every DOM collection of `internals/dom-iterables`, and `entries`, ' +
      '`keys`, `values` to the ones flagged as iterable, through `createNonEnumerableProperty` in a loop over their ' +
      'names. The ids are the collections and methods that BCD has.',
  },
  'web.dom-exception.stack': {
    exclude: [{ kind: 'global', name: 'DOMException' }],
    reason:
      'The module re-exports a wrapper of `DOMException` that adds `stack`; `web.dom-exception.constructor` ' +
      'polyfills `DOMException`. BCD has no id for `stack`, so the module is also in NOT_FEATURES.',
  },
  'web.immediate': {
    ids: ['api.Window.clearImmediate', 'api.Window.setImmediate'],
    reason:
      'BCD describes the global functions as members of `Window`. For a global compatgate also tries ' +
      '`api.<interface>.X` for `Window` and the interfaces it inherits from WebIDL; the generator does not load ' +
      'that inheritance, so these ids are given by hand.',
  },
  'web.self': {
    ids: ['api.Window.self', 'api.WorkerGlobalScope.self'],
    reason:
      'BCD describes `self` as a member of `Window` and `WorkerGlobalScope`. For a global compatgate also tries ' +
      '`api.<interface>.X` for `Window` and the interfaces it inherits from WebIDL; the generator does not load ' +
      'that inheritance, so these ids are given by hand.',
  },
  'web.url': {
    exclude: [
      ...WRAPPED_FETCH,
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
    ],
    reason:
      `${WRAPS_FETCH_REASON} \`web.url\` reaches that file through \`web.url.constructor\`: ` +
      '`URL.prototype.searchParams` needs the internal state of `URLSearchParams`. So the parse gives `web.url` every ' +
      'built-in of `URLSearchParams` too. ' +
      '`web.url-search-params` owns them: with them `web.url` would join every row of `URLSearchParams` and pull the ' +
      'URL parser into a project that needs only `URLSearchParams`.',
  },
  'web.url-search-params': { exclude: WRAPPED_FETCH, reason: WRAPS_FETCH_REASON },
  'web.url-search-params.delete': valueParameter('delete'),
  'web.url-search-params.has': valueParameter('has'),
};

function members(kind: 'static' | 'proto', object: string, names: readonly string[]): BuiltIn[] {
  return names.map(member => ({ kind, object, member }));
}

/** BCD drops the underscores of the legacy `Object.prototype.__x__` members in its ids. */
function underscored(member: string): ManualPair {
  return {
    ids: [`javascript.builtins.Object.${member}`],
    reason: `BCD names the id of \`Object.prototype.__${member}__\` without the underscores.`,
  };
}

/** The module patches an existing method so that it takes the `value` argument; BCD has a sub-feature for that. */
function valueParameter(method: string): ManualPair {
  const patched = `URLSearchParams.prototype.${method}`;
  return {
    ids: [`api.URLSearchParams.${method}.value_parameter`],
    reason: `The module patches the existing \`${patched}\` to accept \`value\`; \`web.url-search-params\` defines it.`,
  };
}

/**
 * Submodules that more than one module of `data.json` requires. The parse gives the built-ins of a submodule to every
 * module that reaches it, so each such module but the owner needs a manual pair that excludes them. A shared submodule
 * without an entry fails the generation, and so does an entry for a submodule that one module or none reaches: the
 * entry is stale. The key is the submodule, the value says which module owns it and why the others require it.
 */
export const SHARED_SUBMODULES: Readonly<Record<string, string>> = {
  'web.url-search-params.constructor':
    '`web.url-search-params` owns it. `web.url` requires it for the internal state of `URLSearchParams`, which ' +
    '`URL.prototype.searchParams` needs, and excludes its built-ins.',
};

/**
 * Modules that polyfill no feature with a BCD id. The generation skips them: they get no row, and their unresolved
 * definitions do not count. A module that leaves `data.json` or starts to define a BCD feature fails the generation:
 * the entry is stale.
 */
export const NOT_FEATURES: Readonly<Record<string, string>> = {
  'es.aggregate-error.cause':
    'The module adds the `cause` option to the existing `AggregateError`, and BCD has no id for the option.',
  'es.json.to-string-tag': 'The module defines only `JSON[@@toStringTag]`, and BCD has no id for it.',
  'es.math.to-string-tag': 'The module defines only `Math[@@toStringTag]`, and BCD has no id for it.',
  'web.dom-exception.stack': 'The module adds `stack` to `DOMException`, and BCD has no id for it.',
  'web.dom-exception.to-string-tag':
    'The module defines only `DOMException.prototype[@@toStringTag]`, and BCD has no id for it.',
};
