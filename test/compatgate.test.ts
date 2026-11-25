import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createResolver, type Resolver } from '@compatgate/core';
import { bcdIds, findIds } from '../generator/ids.ts';
import { loadCoreJs } from '../generator/load.ts';
import { collectModules } from '../generator/modules.ts';
import type { Table } from '../src/table.ts';
import type { Triple } from '../generator/triple.ts';

// A consumer passes `finding.feature` of compatgate to `resolvePolyfills`, so a table id that no finding has is a
// row that no consumer reaches. These tests run the detector on code that uses each feature and compare the ids.

const require = createRequire(import.meta.url);

interface Statement {
  version_added: string | boolean | null;
  version_removed?: string | boolean | null;
  flags?: unknown[];
  prefix?: string;
  alternative_name?: string;
  partial_implementation?: boolean;
}
interface CompatNode {
  __compat?: { spec_url?: string | string[]; support: Record<string, Statement | Statement[] | undefined> };
  [key: string]: unknown;
}
interface Bcd {
  browsers: Record<string, { releases: Record<string, { status: string }> }>;
  [key: string]: unknown;
}

const bcd = require('@mdn/browser-compat-data') as Bcd;
const ids = bcdIds(bcd);
const table = JSON.parse(readFileSync(new URL('../table.json', import.meta.url), 'utf8')) as Table;
const FILE = '/virtual/feature.js';

/**
 * Code that uses a feature. `roots` are the other features that the code names: the target must support them,
 * otherwise the detector reports them instead of the feature. `sameName` lists the methods of other types with the
 * name of a method called on an unknown receiver: the detector skips the call when a target supports any of them.
 */
interface Form {
  code: string;
  roots: string[];
  sameName: string[];
}

// Reasons of the exceptions. The test checks the first two against BCD and the rest against the detector, so an
// exception that no longer holds fails as stale.
const NO_TARGET =
  'No released version of the checked browsers lacks the feature and supports the objects that the code names.';
const SHARED_NAME =
  'Every target that lacks the method supports another method of the same name, and the detector skips such a ' +
  'name on an unknown receiver.';
const API_MEMBER =
  'The detector finds only `javascript.builtins` prototype methods by name: a call on an unknown receiver never ' +
  'gives an `api` id.';
const ACCESSOR = 'The member is an accessor, and the detector never counts a call of an accessor name as a use.';
const SYMBOL_KEY =
  'The detector has no member lookup by a symbol key: `x[Symbol.m]` is a use of `Symbol.m` only, so an `@@m` ' +
  'member gives no finding.';
const UNREPORTED_OBJECT =
  'The detector does not check the methods of DisposableStack and AsyncDisposableStack by name: Vue, express and ' +
  'three.js have methods with these names.';
const PARAMETER = 'The id is an argument of a call, and the detector does not check arguments.';
const PROPERTY_READ = 'The feature is a property, and on an unknown receiver the detector counts only method calls.';
const WORKER =
  'A bare `self` is an alias of the global object and gives no finding, and `window.self` is `api.Window.self`: ' +
  'no code reaches the member of `WorkerGlobalScope`.';
// A defect of compatgate. When compatgate reports the real name, the exception fails as stale.
const LEGACY_NAME =
  'BCD names the legacy `__x__` members without the underscores, and the detector looks a name up by the BCD key: ' +
  '`x.__defineGetter__()` gives no finding, `x.defineGetter()` does. `__proto__` is also a property, which the ' +
  'detector does not count on an unknown receiver.';

/** Table features that the detector does not report, grouped by the reason. */
const EXCEPTION_GROUPS: ReadonlyArray<{ reason: string; ids: readonly string[] }> = [
  {
    reason: NO_TARGET,
    ids: [
      'api.URL.createObjectURL_static',
      'api.URL.revokeObjectURL_static',
      'api.setInterval',
      'api.setTimeout',
      'javascript.builtins.Array.@@iterator',
      'javascript.builtins.Array.concat',
      'javascript.builtins.Array.join',
      'javascript.builtins.Array.push',
      'javascript.builtins.Array.reverse',
      'javascript.builtins.Array.slice',
      'javascript.builtins.Array.sort',
      'javascript.builtins.Array.splice',
      'javascript.builtins.Array.unshift',
      'javascript.builtins.Date.@@toPrimitive',
      'javascript.builtins.Date.getYear',
      'javascript.builtins.Date.setYear',
      'javascript.builtins.Date.toGMTString',
      'javascript.builtins.Date.toString',
      'javascript.builtins.Error.toString',
      'javascript.builtins.Function.@@hasInstance',
      'javascript.builtins.JSON.parse',
      'javascript.builtins.JSON.stringify',
      'javascript.builtins.Number',
      'javascript.builtins.Number.toExponential',
      'javascript.builtins.Number.toFixed',
      'javascript.builtins.Number.toPrecision',
      'javascript.builtins.Object.toString',
      'javascript.builtins.Promise.all',
      'javascript.builtins.Promise.race',
      'javascript.builtins.Promise.reject',
      'javascript.builtins.Promise.resolve',
      'javascript.builtins.Reflect.apply',
      'javascript.builtins.Reflect.construct',
      'javascript.builtins.Reflect.defineProperty',
      'javascript.builtins.Reflect.deleteProperty',
      'javascript.builtins.Reflect.get',
      'javascript.builtins.Reflect.getOwnPropertyDescriptor',
      'javascript.builtins.Reflect.getPrototypeOf',
      'javascript.builtins.Reflect.has',
      'javascript.builtins.Reflect.isExtensible',
      'javascript.builtins.Reflect.ownKeys',
      'javascript.builtins.Reflect.preventExtensions',
      'javascript.builtins.Reflect.set',
      'javascript.builtins.Reflect.setPrototypeOf',
      'javascript.builtins.RegExp',
      'javascript.builtins.RegExp.@@matchAll',
      'javascript.builtins.RegExp.@@replace',
      'javascript.builtins.RegExp.@@search',
      'javascript.builtins.RegExp.@@split',
      'javascript.builtins.RegExp.exec',
      'javascript.builtins.RegExp.test',
      'javascript.builtins.RegExp.toString',
      'javascript.builtins.String.@@iterator',
      'javascript.builtins.String.anchor',
      'javascript.builtins.String.big',
      'javascript.builtins.String.blink',
      'javascript.builtins.String.bold',
      'javascript.builtins.String.fixed',
      'javascript.builtins.String.fontcolor',
      'javascript.builtins.String.fontsize',
      'javascript.builtins.String.italics',
      'javascript.builtins.String.link',
      'javascript.builtins.String.match',
      'javascript.builtins.String.replace',
      'javascript.builtins.String.search',
      'javascript.builtins.String.small',
      'javascript.builtins.String.split',
      'javascript.builtins.String.strike',
      'javascript.builtins.String.sub',
      'javascript.builtins.String.substr',
      'javascript.builtins.String.sup',
      'javascript.builtins.Symbol.@@toPrimitive',
      'javascript.builtins.TypedArray.@@iterator',
      'javascript.builtins.escape',
      'javascript.builtins.parseFloat',
      'javascript.builtins.parseInt',
      'javascript.builtins.unescape',
    ],
  },
  {
    reason: SHARED_NAME,
    ids: [
      'api.DOMException.message',
      'api.DOMException.name',
      'api.URL.search',
      'api.URL.toString',
      'api.URLSearchParams.sort',
      'api.URLSearchParams.toString',
      'javascript.builtins.ArrayBuffer.slice',
      'javascript.builtins.Function.name',
      'javascript.builtins.Iterator.filter',
      'javascript.builtins.Iterator.join',
      'javascript.builtins.Symbol.toString',
      'javascript.builtins.TypedArray.filter',
      'javascript.builtins.TypedArray.indexOf',
      'javascript.builtins.TypedArray.join',
      'javascript.builtins.TypedArray.lastIndexOf',
      'javascript.builtins.TypedArray.reverse',
      'javascript.builtins.TypedArray.slice',
      'javascript.builtins.TypedArray.sort',
      'javascript.builtins.TypedArray.toLocaleString',
      'javascript.builtins.TypedArray.toString',
    ],
  },
  {
    reason: API_MEMBER,
    ids: [
      'api.DOMException.code',
      'api.DOMTokenList.entries',
      'api.DOMTokenList.forEach',
      'api.DOMTokenList.keys',
      'api.DOMTokenList.values',
      'api.NodeList.entries',
      'api.NodeList.forEach',
      'api.NodeList.keys',
      'api.NodeList.values',
      'api.URL.hash',
      'api.URL.host',
      'api.URL.hostname',
      'api.URL.href',
      'api.URL.origin',
      'api.URL.password',
      'api.URL.pathname',
      'api.URL.port',
      'api.URL.protocol',
      'api.URL.searchParams',
      'api.URL.toJSON',
      'api.URL.username',
      'api.URLSearchParams.append',
      'api.URLSearchParams.delete',
      'api.URLSearchParams.entries',
      'api.URLSearchParams.forEach',
      'api.URLSearchParams.get',
      'api.URLSearchParams.getAll',
      'api.URLSearchParams.has',
      'api.URLSearchParams.keys',
      'api.URLSearchParams.set',
      'api.URLSearchParams.size',
      'api.URLSearchParams.values',
    ],
  },
  {
    reason: ACCESSOR,
    ids: [
      'javascript.builtins.ArrayBuffer.detached',
      'javascript.builtins.RegExp.dotAll',
      'javascript.builtins.RegExp.flags',
      'javascript.builtins.RegExp.sticky',
      'javascript.builtins.Symbol.description',
    ],
  },
  {
    reason: SYMBOL_KEY,
    ids: [
      'api.CSSStyleDeclaration.@@iterator',
      'api.DOMTokenList.@@iterator',
      'api.NodeList.@@iterator',
      'api.URLSearchParams.@@iterator',
      'javascript.builtins.Array.@@species',
      'javascript.builtins.Array.@@unscopables',
      'javascript.builtins.ArrayBuffer.@@species',
      'javascript.builtins.AsyncDisposableStack.@@asyncDispose',
      'javascript.builtins.AsyncIterator.@@asyncDispose',
      'javascript.builtins.DisposableStack.@@dispose',
      'javascript.builtins.Iterator.@@dispose',
      'javascript.builtins.Promise.@@species',
      'javascript.builtins.RegExp.@@match',
      'javascript.builtins.RegExp.@@species',
    ],
  },
  {
    reason: UNREPORTED_OBJECT,
    ids: [
      'javascript.builtins.AsyncDisposableStack.adopt',
      'javascript.builtins.AsyncDisposableStack.defer',
      'javascript.builtins.AsyncDisposableStack.disposeAsync',
      'javascript.builtins.AsyncDisposableStack.disposed',
      'javascript.builtins.AsyncDisposableStack.move',
      'javascript.builtins.AsyncDisposableStack.use',
      'javascript.builtins.DisposableStack.adopt',
      'javascript.builtins.DisposableStack.defer',
      'javascript.builtins.DisposableStack.dispose',
      'javascript.builtins.DisposableStack.disposed',
      'javascript.builtins.DisposableStack.move',
      'javascript.builtins.DisposableStack.use',
    ],
  },
  {
    reason: PARAMETER,
    ids: [
      'api.URLSearchParams.delete.value_parameter',
      'api.URLSearchParams.has.value_parameter',
      'javascript.builtins.Error.Error.options_cause_parameter',
    ],
  },
  { reason: PROPERTY_READ, ids: ['javascript.builtins.Error.cause'] },
  { reason: WORKER, ids: ['api.WorkerGlobalScope.self'] },
  {
    reason: LEGACY_NAME,
    ids: [
      'javascript.builtins.Object.defineGetter',
      'javascript.builtins.Object.defineSetter',
      'javascript.builtins.Object.lookupGetter',
      'javascript.builtins.Object.lookupSetter',
      'javascript.builtins.Object.proto',
    ],
  },
];

const EXCEPTIONS = new Map(EXCEPTION_GROUPS.flatMap(({ reason, ids: list }) => list.map(id => [id, reason])));

/**
 * Code written by hand. A row from a manual `ids` pair has no triple to build code from. A triple whose form the
 * detector reads differently gets a form that reaches the same id.
 */
const HAND_FORMS: Readonly<Record<string, Form>> = {
  'api.CSSStyleDeclaration.@@iterator': symbolCall('Symbol.iterator'),
  'api.DOMTokenList.@@iterator': symbolCall('Symbol.iterator'),
  'api.DOMTokenList.entries': plainCall('entries'),
  'api.DOMTokenList.forEach': plainCall('forEach'),
  'api.DOMTokenList.keys': plainCall('keys'),
  'api.DOMTokenList.values': plainCall('values'),
  'api.NodeList.@@iterator': symbolCall('Symbol.iterator'),
  'api.NodeList.entries': plainCall('entries'),
  'api.NodeList.forEach': plainCall('forEach'),
  'api.NodeList.keys': plainCall('keys'),
  'api.NodeList.values': plainCall('values'),
  'api.URLSearchParams.delete.value_parameter': { code: 'x.delete(a, b);', roots: [], sameName: [] },
  'api.URLSearchParams.has.value_parameter': { code: 'x.has(a, b);', roots: [], sameName: [] },
  'api.Window.clearImmediate': { code: 'clearImmediate();', roots: [], sameName: [] },
  'api.Window.self': { code: 'f(window.self);', roots: ['api.Window'], sameName: [] },
  'api.Window.setImmediate': { code: 'setImmediate();', roots: [], sameName: [] },
  'api.WorkerGlobalScope.self': { code: 'f(self);', roots: ['api.Window.self'], sameName: [] },
  'javascript.builtins.Error.Error.options_cause_parameter': {
    code: "new Error('', { cause: 1 });",
    roots: ['javascript.builtins.Error'],
    sameName: [],
  },
  'javascript.builtins.Error.cause': {
    code: "f(new Error('').cause);",
    roots: ['javascript.builtins.Error'],
    sameName: [],
  },
  'javascript.builtins.Object.defineGetter': plainCall('__defineGetter__'),
  'javascript.builtins.Object.defineSetter': plainCall('__defineSetter__'),
  'javascript.builtins.Object.lookupGetter': plainCall('__lookupGetter__'),
  'javascript.builtins.Object.lookupSetter': plainCall('__lookupSetter__'),
  'javascript.builtins.Object.proto': { code: 'f(x.__proto__);', roots: [], sameName: [] },
  // The detector reads a bare `globalThis` as the global object, as it reads `window`; through another alias of the
  // global object `globalThis` is a member, and the member is the feature.
  'javascript.builtins.globalThis': { code: 'f(window.globalThis);', roots: ['api.Window'], sameName: [] },
};

/** A call on an unknown receiver. The DOM collections and the legacy `__x__` methods have no triple to give the name. */
function plainCall(member: string): Form {
  return { code: `x.${member}();`, roots: [], sameName: [] };
}

function symbolCall(symbol: string): Form {
  return { code: `x[${symbol}]();`, roots: [`javascript.builtins.${symbol}`], sameName: [] };
}

/** The triples of each table id as the generator finds them: the code is built from the triple that gave the id. */
function triplesById(): Map<string, Triple[]> {
  const result = new Map<string, Triple[]>();
  for (const info of collectModules(loadCoreJs()).values()) {
    for (const triple of info.triples) {
      for (const id of findIds(triple, ids)) {
        result.set(id, [...(result.get(id) ?? []), triple]);
      }
    }
  }
  return result;
}

function node(id: string): CompatNode | undefined {
  let current: unknown = bcd;
  for (const key of id.split('.')) {
    current = (current as Record<string, unknown> | undefined)?.[key];
  }
  return current as CompatNode | undefined;
}

/**
 * The methods that the detector finds by `name`: the prototype methods of builtins, which BCD marks only by the
 * `.prototype.` of their spec anchor, and the members of interfaces. An underscore in the name of an interface member
 * marks a static member, an event or a sub-feature.
 */
const methodsByName = new Map<string, string[]>();
for (const id of ids) {
  const segments = id.split('.');
  const name = segments.at(-1)!;
  const builtin =
    segments.length === 4 &&
    id.startsWith('javascript.builtins.') &&
    [node(id)?.__compat?.spec_url ?? []].flat().some(url => /\.prototype\./i.test(url));
  const member = segments.length === 3 && segments[0] === 'api' && name !== segments[1] && !name.includes('_');
  if (builtin || member) {
    methodsByName.set(name, [...(methodsByName.get(name) ?? []), id]);
  }
}

/** A symbol key is not an identifier: `@@iterator` is written as `[Symbol.iterator]`, which names `Symbol.iterator`. */
function symbolRoots(member: string): string[] {
  return member.startsWith('@@') ? [`javascript.builtins.Symbol.${member.slice(2)}`] : [];
}

function access(member: string): string {
  return member.startsWith('@@') ? `[Symbol.${member.slice(2)}]` : `.${member}`;
}

/**
 * The receivers whose type the detector knows. A call on one names the method of that type exactly, so the check
 * covers the object part of the id too. Typed arrays have no such receiver: `new Uint8Array()` has no known type.
 */
const TYPED_RECEIVERS: Readonly<Record<string, string>> = {
  Array: '[]',
  String: "''",
  RegExp: '/a/',
  Number: '(1)',
  BigInt: '1n',
  Boolean: 'true',
  Set: 'new Set()',
  Map: 'new Map()',
};

function form(id: string, triple: Triple): Form {
  switch (triple.kind) {
    case 'global':
      // compatgate names `new X()` by the constructor entry `api.X.X` and `X()` by the plain id.
      return id === `api.${triple.name}.${triple.name}`
        ? { code: `new ${triple.name}();`, roots: [], sameName: [] }
        : { code: `${triple.name}();`, roots: [], sameName: [] };
    case 'static':
      return {
        code: `${triple.object}${access(triple.member)}();`,
        roots: [id.split('.').slice(0, -1).join('.'), ...symbolRoots(triple.member)],
        sameName: [],
      };
    case 'proto': {
      const receiver = Object.hasOwn(TYPED_RECEIVERS, triple.object) ? TYPED_RECEIVERS[triple.object] : undefined;
      if (receiver !== undefined) {
        // A typed receiver is a use of its object: without the object the detector reports the object. The detector
        // does not skip a name that another type supports here.
        return {
          code: `${receiver}${access(triple.member)}();`,
          roots: [`javascript.builtins.${triple.object}`, ...symbolRoots(triple.member)],
          sameName: [],
        };
      }
      // The code does not name the object, so the target need not support it.
      return {
        code: `x${access(triple.member)}();`,
        roots: symbolRoots(triple.member),
        sameName: (methodsByName.get(triple.member) ?? []).filter(other => other !== id),
      };
    }
  }
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/**
 * The first version with full support that lasts to the latest release: a flag, a prefix, another name or partial
 * support is no full support. `≤37` counts as 37. Undefined when no such version exists.
 */
function since(id: string, browser: string): string | undefined {
  let first: string | undefined;
  for (const statement of [node(id)?.__compat?.support[browser] ?? []].flat()) {
    const added = statement.version_added;
    if (
      typeof added !== 'string' ||
      added === 'preview' ||
      (statement.version_removed !== undefined && statement.version_removed !== false) ||
      statement.flags !== undefined ||
      statement.prefix !== undefined ||
      statement.alternative_name !== undefined ||
      statement.partial_implementation === true
    ) {
      continue;
    }
    const version = added.replace('≤', '');
    if (first === undefined || compareVersions(version, first) < 0) {
      first = version;
    }
  }
  return first;
}

function supports(id: string, browser: string, version: string): boolean {
  const first = since(id, browser);
  return first !== undefined && compareVersions(version, first) >= 0;
}

// Desktop browsers: browserslist has their old versions too. Their BCD names are their browserslist names.
const BROWSERS = ['chrome', 'firefox', 'safari', 'edge', 'opera'];

const resolvers = new Map<string, Resolver>();
function resolver(targets: string): Resolver {
  let result = resolvers.get(targets);
  if (result === undefined) {
    // `allow: []` replaces the lookup of compatgate.jsonc, so no config above the process directory applies.
    result = createResolver({ targets, allow: [] });
    resolvers.set(targets, result);
  }
  return result;
}

const known = new Map<string, boolean>();
/** BCD may list a release that the caniuse-lite data of browserslist does not have yet. */
function knownToBrowserslist(target: string): boolean {
  let result = known.get(target);
  if (result === undefined) {
    try {
      resolver(target).resolve(FILE);
      result = true;
    } catch {
      result = false;
    }
    known.set(target, result);
  }
  return result;
}

/**
 * Per browser, the newest released version that lacks the feature and every method of `sameName`, and supports the
 * roots. The newest version keeps other gaps out of the findings. The browsers join into one query. Undefined when
 * no browser has such a version.
 */
function targetsFor(id: string, roots: readonly string[], sameName: readonly string[]): string | undefined {
  const targets: string[] = [];
  for (const browser of BROWSERS) {
    const version = Object.entries(bcd.browsers[browser]!.releases)
      .filter(([, release]) => release.status === 'retired' || release.status === 'current')
      .map(([candidate]) => candidate)
      .sort(compareVersions)
      .reverse()
      .find(
        candidate =>
          !supports(id, browser, candidate) &&
          roots.every(root => supports(root, browser, candidate)) &&
          sameName.every(other => !supports(other, browser, candidate)) &&
          knownToBrowserslist(`${browser} ${candidate}`),
      );
    if (version !== undefined) {
      targets.push(`${browser} ${version}`);
    }
  }
  return targets.length > 0 ? targets.join(', ') : undefined;
}

interface Failure {
  id: string;
  code?: string;
  targets?: string;
  findings?: Array<{ feature: string; alternatives: string[] }>;
  problem: string;
}

/** Checks one form of `id`: a finding has the id, or the exception of the id still holds. */
function checkForm(id: string, current: Form): Failure | undefined {
  const exception = EXCEPTIONS.get(id);
  const targets = targetsFor(id, current.roots, current.sameName);
  if (targets === undefined) {
    const reason =
      current.sameName.length > 0 && targetsFor(id, current.roots, []) !== undefined ? SHARED_NAME : NO_TARGET;
    return exception === reason ? undefined : { id, code: current.code, problem: `no target: ${reason}` };
  }
  if (exception === NO_TARGET || exception === SHARED_NAME) {
    return { id, code: current.code, targets, problem: 'the exception is stale: a target exists' };
  }
  const { findings } = resolver(targets).check(current.code, FILE);
  const matched = findings.some(finding => finding.feature === id || finding.alternatives.includes(id));
  if (matched === (exception === undefined)) {
    return undefined;
  }
  return {
    id,
    code: current.code,
    targets,
    findings: findings.map(({ feature, alternatives }) => ({ feature, alternatives })),
    problem: exception === undefined ? 'no finding has the id' : 'the exception is stale: a finding has the id',
  };
}

test('every table feature matches a compatgate finding', () => {
  const triples = triplesById();
  const failures: Failure[] = [];
  for (const id of Object.keys(table.features)) {
    const forms = Object.hasOwn(HAND_FORMS, id)
      ? [HAND_FORMS[id]!]
      : // Several modules may define the same triple: one form each is enough.
        [
          ...new Map(
            (triples.get(id) ?? []).map(triple => form(id, triple)).map(built => [built.code, built]),
          ).values(),
        ];
    if (forms.length === 0) {
      failures.push({ id, problem: 'no triple gives the id: add a hand form' });
    }
    for (const current of forms) {
      const failure = checkForm(id, current);
      if (failure !== undefined) {
        failures.push(failure);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('every exception names a table feature', () => {
  const listed = EXCEPTION_GROUPS.flatMap(({ ids: list }) => list);
  for (const id of [...listed, ...Object.keys(HAND_FORMS)]) {
    assert.ok(Object.hasOwn(table.features, id), `${id} is not a table feature: remove it from the list`);
  }
  // A second entry of an id would hide the reason of the first one.
  assert.equal(EXCEPTIONS.size, listed.length, 'an id is in two exception groups');
});
