import {
  parse,
  type AnyNode,
  type AssignmentExpression,
  type CallExpression,
  type CatchClause,
  type Expression,
  type Function as FunctionNode,
  type LogicalExpression,
  type MemberExpression,
  type Node,
  type ObjectExpression,
  type Pattern,
  type Property,
  type SpreadElement,
  type Super,
  type UpdateExpression,
  type VariableDeclarator,
} from 'acorn';
import { isDeepStrictEqual } from 'node:util';
import { INTERNAL_OBJECTS } from './lists.ts';
import { tripleKey, type Triple } from './triple.ts';

export interface Unresolved {
  /** `line 12: $ with …`, for messages. */
  message: string;
  /** The trimmed source line where the call starts: a manual pair names an accepted site by it, not by the number. */
  text: string;
}

export interface Definitions {
  /** No repeats, in the order of the file. */
  triples: Triple[];
  /** Calls of the table whose arguments the parser cannot compute. */
  unresolved: Unresolved[];
  /** Bare names from `require('../modules/…')` and `require('../internals/…')`, in the order of the file. */
  requires: { modules: string[]; internals: string[] };
  /** Keys of `INTERNAL_OBJECTS` that resolved an object in the file, so that an unused entry shows as stale. */
  internalObjects: string[];
}

type CallName =
  | '$'
  | 'defineBuiltIn'
  | 'defineBuiltIns'
  | 'defineBuiltInAccessor'
  | 'exportTypedArrayMethod'
  | 'exportTypedArrayStaticMethod'
  | 'defineWellKnownSymbol'
  | 'collection'
  | 'createTypedArrayConstructor'
  | 'defineIterator'
  | 'setSpecies'
  | 'setToStringTag'
  | 'addToUnscopables'
  | 'defineSymbolToPrimitive'
  | 'fixRegExpWellKnownSymbolLogic';

/**
 * The defining helpers, keyed by the file in `internals/` and, for a helper that is a property of the file's
 * exports, by the property after a dot. A `Map` keeps keys such as `constructor` away from `Object.prototype`.
 */
const CALLS: ReadonlyMap<string, CallName> = new Map([
  ['export', '$'],
  ['define-built-in', 'defineBuiltIn'],
  ['define-built-ins', 'defineBuiltIns'],
  ['define-built-in-accessor', 'defineBuiltInAccessor'],
  ['array-buffer-view-core.exportTypedArrayMethod', 'exportTypedArrayMethod'],
  ['array-buffer-view-core.exportTypedArrayStaticMethod', 'exportTypedArrayStaticMethod'],
  ['well-known-symbol-define', 'defineWellKnownSymbol'],
  ['collection', 'collection'],
  ['typed-array-constructor', 'createTypedArrayConstructor'],
  ['iterator-define', 'defineIterator'],
  ['set-species', 'setSpecies'],
  ['set-to-string-tag', 'setToStringTag'],
  ['add-to-unscopables', 'addToUnscopables'],
  ['symbol-define-to-primitive', 'defineSymbolToPrimitive'],
  ['fix-regexp-well-known-symbol-logic', 'fixRegExpWellKnownSymbolLogic'],
]);

const REQUIRE_PATH = /^\.\.\/(internals|modules)\/(.+)$/;

/** Names whose values are names with several values nest a few levels deep; the limit stops a pathological source. */
const MAX_DEPTH = 32;

type Target = { kind: 'global' } | { kind: 'object'; object: string; prototype: boolean };

const GLOBAL: Target = { kind: 'global' };

/**
 * Where an expression comes from, with the property accesses after its base. `values` is a name that is not a constant
 * and receives only plain values: only `object` can still resolve it, when all its values give one object.
 */
type Trace =
  | { kind: 'name'; name: string; path: string[] }
  | { kind: 'require'; directory: string; name: string; path: string[] }
  | { kind: 'call'; call: CallExpression; path: string[] }
  | { kind: 'values'; name: string; path: string[] };

/** One step of `trace`: the node to follow next, or the end of the walk. */
type Step = { next: Expression | Super } | { end: Trace | null };

type Argument = Expression | SpreadElement | undefined;

/**
 * What a node does to a name. `declare` and `assign` carry the value that the parser sees; `null` is a declaration
 * without a value. The `unseen` kinds give the name a value that the parser cannot see.
 */
type Binding =
  | { kind: 'declare'; name: string; value: Expression | null }
  | { kind: 'assign'; name: string; value: Expression }
  | { kind: 'declare unseen' | 'assign unseen'; name: string };

type NodeOf<T extends AnyNode['type']> = Extract<AnyNode, { type: T }>;

/** The nodes that bind names, each with what it binds. */
const BINDERS: { readonly [T in AnyNode['type']]?: (node: NodeOf<T>) => Binding[] } = {
  VariableDeclarator: declaratorBindings,
  FunctionDeclaration: functionBindings,
  FunctionExpression: functionBindings,
  ArrowFunctionExpression: functionBindings,
  ClassDeclaration: classBindings,
  ClassExpression: classBindings,
  CatchClause: catchBindings,
  AssignmentExpression: assignmentBindings,
  UpdateExpression: updateBindings,
  ForInStatement: loopBindings,
  ForOfStatement: loopBindings,
};

function bindings(node: AnyNode): Binding[] {
  // A lookup by `node.type` loses the link between the key and the type of its binder.
  const binder = BINDERS[node.type] as ((node: AnyNode) => Binding[]) | undefined;
  return binder === undefined ? [] : binder(node);
}

function unseen(kind: 'declare unseen' | 'assign unseen', patterns: readonly Pattern[]): Binding[] {
  return patterns.flatMap(patternNames).map(name => ({ kind, name }));
}

function declaratorBindings(node: VariableDeclarator): Binding[] {
  return node.id.type === 'Identifier'
    ? [{ kind: 'declare', name: node.id.name, value: node.init ?? null }]
    : unseen('declare unseen', [node.id]);
}

function classBindings(node: NodeOf<'ClassDeclaration' | 'ClassExpression'>): Binding[] {
  return unseen('declare unseen', node.id ? [node.id] : []);
}

function catchBindings(node: CatchClause): Binding[] {
  return unseen('declare unseen', node.param ? [node.param] : []);
}

/** Only `name = value` gives a value that the parser sees; `+=`, a pattern or a member do not. */
function assignmentBindings(node: AssignmentExpression): Binding[] {
  return node.operator === '=' && node.left.type === 'Identifier'
    ? [{ kind: 'assign', name: node.left.name, value: node.right }]
    : unseen('assign unseen', [node.left]);
}

function updateBindings(node: UpdateExpression): Binding[] {
  return unseen('assign unseen', node.argument.type === 'Identifier' ? [node.argument] : []);
}

/** A function name and the parameters receive values that the parser cannot see. */
function functionBindings(node: FunctionNode): Binding[] {
  return unseen('declare unseen', node.id ? [node.id, ...node.params] : node.params);
}

/** A loop variable receives a new value on each pass, even when its declaration has one. */
function loopBindings(node: NodeOf<'ForInStatement' | 'ForOfStatement'>): Binding[] {
  const { left } = node;
  return unseen('assign unseen', left.type === 'VariableDeclaration' ? left.declarations.map(item => item.id) : [left]);
}

export function findDefinitions(source: string): Definitions {
  const program = parse(source, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
  const nodes = collectNodes(program);
  const scope = new Scope(nodes);
  const calls = nodes
    .filter((node): node is CallExpression => node.type === 'CallExpression')
    .sort((a, b) => a.start - b.start);

  const result = new Collector(source.split('\n'));
  for (const call of calls) {
    const required = scope.required(call);
    if (required !== null) {
      result.require(required.directory, required.name);
      continue;
    }
    const name = scope.callName(call);
    if (name !== undefined) {
      READERS[name](scope, result, call, name);
      continue;
    }
    const possible = scope.possibleCallName(call);
    if (possible !== null) {
      result.fail(call, possible, 'with a helper that is not a constant');
    }
  }
  return { ...result.definitions(), internalObjects: [...scope.internalObjects] };
}

export function collectNodes(program: Node): AnyNode[] {
  const nodes: AnyNode[] = [];
  const stack: Node[] = [program];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    nodes.push(node as AnyNode);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) {
            stack.push(item);
          }
        }
      } else if (isNode(value)) {
        stack.push(value);
      }
    }
  }
  return nodes;
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

function patternNames(pattern: Pattern): string[] {
  const names: string[] = [];
  const stack: Pattern[] = [pattern];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'Identifier') {
      names.push(node.name);
    } else {
      stack.push(...subpatterns(node));
    }
  }
  return names;
}

/** The patterns inside a pattern. A member such as `a.b` in `[a.b] = list` binds no name. */
function subpatterns(node: Pattern): Pattern[] {
  switch (node.type) {
    case 'ObjectPattern':
      return node.properties.map(property => (property.type === 'RestElement' ? property : property.value));
    case 'ArrayPattern':
      return node.elements.filter(element => element !== null);
    case 'RestElement':
      return [node.argument];
    case 'AssignmentPattern':
      return [node.left];
    default:
      return [];
  }
}

/**
 * Values of the variables of one file. The parser has no scopes: a name with more than one declaration, a declaration
 * without a value, or an assignment is not a constant. This sends most doubtful values to `unresolved`. One case still
 * gives a wrong value: a name declared once inside a function and used outside it as a global resolves to the inner
 * value, and nothing reports it.
 */
export class Scope {
  readonly #values = new Map<string, Array<Expression | null>>();
  readonly #reassigned = new Set<string>();
  /** Every value that a name receives, from a declaration or from `=`. */
  readonly #sources: Array<[string, Expression]> = [];
  /**
   * Names that receive a value the parser cannot see: a parameter, a function or class name, a catch binding,
   * a pattern, a loop variable, an operator such as `+=` or `++`. Their plain values do not tell what they hold.
   */
  readonly #opaque = new Set<string>();
  /** Local names that `$({ global: true })` exports, and the global that each becomes. */
  readonly #exported = new Map<string, string>();
  /** Internals files and their properties that a name may hold, as `<file>` or `<file>.<property>`. */
  readonly #possible = new Map<string, Set<string>>();
  /** Keys of `INTERNAL_OBJECTS` that `object` used. */
  readonly internalObjects = new Set<string>();

  constructor(nodes: readonly AnyNode[]) {
    for (const node of nodes) {
      for (const binding of bindings(node)) {
        this.#bind(binding);
      }
    }
    this.#collectPossible();
    this.#collectExported(nodes);
  }

  #bind(binding: Binding): void {
    switch (binding.kind) {
      case 'declare':
        this.#declare(binding.name, binding.value);
        break;
      case 'declare unseen':
        this.#declare(binding.name, null);
        this.#opaque.add(binding.name);
        break;
      case 'assign':
        this.#reassigned.add(binding.name);
        this.#sources.push([binding.name, binding.value]);
        break;
      case 'assign unseen':
        this.#reassigned.add(binding.name);
        this.#opaque.add(binding.name);
        break;
    }
  }

  #declare(name: string, value: Expression | null): void {
    const values = this.#values.get(name);
    if (values === undefined) {
      this.#values.set(name, [value]);
    } else {
      values.push(value);
    }
    if (value !== null) {
      this.#sources.push([name, value]);
    }
  }

  /**
   * core-js keeps the native constructor or its own replacement in one local variable and exports that variable as
   * the global. So the variable holds the global whichever branch ran, and definitions on it are definitions on the
   * global. A name exported under two globals stays unknown.
   */
  #collectExported(nodes: readonly AnyNode[]): void {
    const ambiguous = new Set<string>();
    for (const node of nodes) {
      for (const [name, global] of this.#globalNames(node)) {
        const known = this.#exported.get(name);
        if (known !== undefined && known !== global) {
          ambiguous.add(name);
        }
        this.#exported.set(name, global);
      }
    }
    for (const name of ambiguous) {
      this.#exported.delete(name);
    }
  }

  /** The local names that one `$({ global: true }, { Global: name })` exports, each with its global. */
  #globalNames(node: AnyNode): Array<[string, string]> {
    const source = this.#globalSource(node);
    const properties = source === null ? [] : source.properties.map(staticProperty).filter(item => item !== null);
    return properties.flatMap(({ key, value }) =>
      branchNames(value)
        // A parameter or another opaque name may shadow the exported variable inside a function.
        .filter(name => this.declares(name) && !this.#opaque.has(name))
        .map((name): [string, string] => [name, key]),
    );
  }

  #globalSource(node: AnyNode): ObjectExpression | null {
    if (node.type !== 'CallExpression' || this.helper(node.callee) !== 'export') {
      return null;
    }
    const [options, source] = node.arguments;
    return options?.type === 'ObjectExpression' &&
      source?.type === 'ObjectExpression' &&
      this.truthy(option(options, 'global')) === true
      ? source
      : null;
  }

  /** Repeats over all values until no name gains a reference: an alias may come before the name it copies. */
  #collectPossible(): void {
    for (let changed = true; changed;) {
      changed = false;
      for (const [name, value] of this.#sources) {
        let known = this.#possible.get(name);
        if (known === undefined) {
          known = new Set();
          this.#possible.set(name, known);
        }
        for (const reference of this.#references(value)) {
          if (!known.has(reference)) {
            known.add(reference);
            changed = true;
          }
        }
      }
    }
  }

  /**
   * Internals files and their properties that an expression may hold through any declaration of a name or any branch
   * of a condition, as `<file>` or `<file>.<property>`.
   */
  #references(start: Expression | Super): Set<string> {
    const references = new Set<string>();
    const stack: Reach[] = [{ node: start, property: undefined }];
    for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
      for (const reference of this.#held(item.node)) {
        const qualified = qualify(reference, item.property);
        if (qualified !== null) {
          references.add(qualified);
        }
      }
      stack.push(...reaches(item));
    }
    return references;
  }

  /** The internals files and properties that a name or a `require` call holds by itself. */
  #held(node: Expression | Super): Iterable<string> {
    if (node.type === 'Identifier') {
      return this.#possible.get(node.name) ?? [];
    }
    const required = node.type === 'CallExpression' ? this.required(node) : null;
    return required?.directory === 'internals' ? [required.name] : [];
  }

  /**
   * The table helper that a call may reach although `callName` cannot prove it: through a name with several values,
   * a condition, or `.call` and `.apply`. Such a call must not vanish from the result.
   */
  possibleCallName(call: CallExpression): CallName | null {
    for (const candidate of callees(call.callee)) {
      for (const reference of this.#references(candidate)) {
        const name = CALLS.get(reference);
        if (name !== undefined) {
          return name;
        }
      }
    }
    return null;
  }

  /** Whether the file declares the name anywhere: a variable, a function, a parameter, a class or a catch binding. */
  declares(name: string): boolean {
    return this.#values.has(name);
  }

  /** `undefined`: the file does not declare the name, so it is a global. `null`: the value is not a constant. */
  constant(name: string): Expression | null | undefined {
    const values = this.#values.get(name);
    if (values === undefined) {
      return this.#reassigned.has(name) ? null : undefined;
    }
    const [value] = values;
    return values.length === 1 && value !== undefined && !this.#reassigned.has(name) ? value : null;
  }

  required(call: CallExpression): { directory: string; name: string } | null {
    const [argument, ...rest] = call.arguments;
    if (!this.#isGlobalRequire(call.callee) || rest.length > 0 || argument?.type !== 'Literal') {
      return null;
    }
    // A value that is not a string never looks like a relative path.
    const match = REQUIRE_PATH.exec(String(argument.value));
    return match === null ? null : { directory: match[1]!, name: match[2]! };
  }

  #isGlobalRequire(callee: Expression | Super): boolean {
    return callee.type === 'Identifier' && callee.name === 'require' && this.constant('require') === undefined;
  }

  callName(call: CallExpression): CallName | undefined {
    const helper = this.helper(call.callee);
    return helper === null ? undefined : CALLS.get(helper);
  }

  /** The file in `internals/` that a callee comes from, with the property of its exports after a dot. */
  helper(callee: Expression | Super): string | null {
    const trace = this.trace(callee);
    if (trace?.kind !== 'require' || trace.directory !== 'internals' || trace.path.length > 1) {
      return null;
    }
    const [property] = trace.path;
    return property === undefined ? trace.name : `${trace.name}.${property}`;
  }

  /**
   * `_depth` is unused: the walk follows names with a check for cycles and does not recurse. The parameter stays
   * because `dependencies.ts` still passes it.
   */
  trace(start: Expression | Super, _depth?: number): Trace | null {
    const path: string[] = [];
    const seen = new Set<string>();
    let step: Step = { next: start };
    while ('next' in step) {
      step = this.#step(step.next, path, seen);
    }
    return step.end;
  }

  #step(node: Expression | Super, path: string[], seen: Set<string>): Step {
    switch (node.type) {
      case 'MemberExpression':
        return this.#memberStep(node, path);
      case 'Identifier':
        return this.#nameStep(node.name, path, seen);
      case 'LogicalExpression':
        return guardStep(node);
      case 'AssignmentExpression':
        return assignmentStep(node);
      case 'CallExpression':
        return { end: this.#callTrace(node, path) };
      default:
        return { end: null };
    }
  }

  #callTrace(call: CallExpression, path: string[]): Trace {
    const required = this.required(call);
    return required === null ? { kind: 'call', call, path } : { kind: 'require', ...required, path };
  }

  #memberStep(node: MemberExpression, path: string[]): Step {
    const { property } = node;
    const name = node.computed
      ? this.string(property as Expression)
      : property.type === 'Identifier'
        ? property.name
        : null;
    if (name === null) {
      return { end: null };
    }
    path.unshift(name);
    return { next: node.object };
  }

  #nameStep(name: string, path: string[], seen: Set<string>): Step {
    const global = this.#exported.get(name);
    if (global !== undefined) {
      return { end: { kind: 'name', name: global, path } };
    }
    const value = this.constant(name);
    if (value === undefined) {
      return { end: { kind: 'name', name, path } };
    }
    if (seen.has(name)) {
      return { end: null };
    }
    if (value === null) {
      return { end: this.#opaque.has(name) ? null : { kind: 'values', name, path } };
    }
    seen.add(name);
    return { next: value };
  }

  #valuesOf(name: string): Expression[] {
    return this.#sources.filter(([source]) => source === name).map(([, value]) => value);
  }

  #traceArgument(node: Argument): Trace | null {
    return node === undefined || node.type === 'SpreadElement' ? null : this.trace(node);
  }

  /** A string constant: a string literal, or a name whose one value is a string constant. */
  string(node: Argument): string | null {
    const seen = new Set<string>();
    let value: Argument | null = node;
    // A name that `$` exports stands for the global object, not for its value.
    while (value?.type === 'Identifier' && !seen.has(value.name) && !this.#exported.has(value.name)) {
      seen.add(value.name);
      value = this.constant(value.name);
    }
    return value?.type === 'Literal' && typeof value.value === 'string' ? value.value : null;
  }

  /** A property key: a string, or `@@name` for a well-known symbol. */
  key(node: Argument): string | null {
    return this.string(node) ?? this.#symbolKey(node);
  }

  #symbolKey(node: Argument): string | null {
    const trace = this.#traceArgument(node);
    if (
      trace?.kind !== 'call' ||
      trace.path.length > 0 ||
      trace.call.arguments.length !== 1 ||
      this.helper(trace.call.callee) !== 'well-known-symbol'
    ) {
      return null;
    }
    const name = this.string(trace.call.arguments[0]);
    return name === null ? null : `@@${name}`;
  }

  /** `true` or `false` for a constant; `null` when the value is unknown. A missing argument is `false`. */
  truthy(node: Argument): boolean | null {
    if (node === undefined) {
      return false;
    }
    if (node.type === 'Literal') {
      return Boolean(node.value);
    }
    if (node.type === 'Identifier' && node.name === 'undefined' && this.constant('undefined') === undefined) {
      return false;
    }
    const value = this.string(node);
    return value === null ? null : value !== '';
  }

  object(node: Argument): Target | null {
    return this.#object(node, new Set());
  }

  /** `resolving` holds the names whose values are being compared, so that a cycle of values ends. */
  #object(node: Argument, resolving: Set<string>): Target | null {
    const trace = this.#traceArgument(node);
    switch (trace?.kind) {
      case 'values':
        return followPath(this.#agreed(trace.name, resolving), trace.path);
      case 'name':
        return followPath(trace.name === 'globalThis' ? GLOBAL : constructorOf(trace.name), trace.path);
      case 'require':
        return this.#internalObject(trace);
      case 'call':
        return followPath(this.#builtIn(trace.call), trace.path);
      default:
        return null;
    }
  }

  /** core-js assigns a constructor or a prototype in each branch of a check; all branches must agree. */
  #agreed(name: string, resolving: Set<string>): Target | null {
    if (resolving.has(name) || resolving.size > MAX_DEPTH) {
      return null;
    }
    resolving.add(name);
    let found: Target | null = null;
    for (const value of this.#valuesOf(name)) {
      const next = this.#object(value, resolving);
      if (next === null || (found !== null && !isDeepStrictEqual(found, next))) {
        found = null;
        break;
      }
      found = next;
    }
    resolving.delete(name);
    return found;
  }

  #internalObject(trace: Extract<Trace, { kind: 'require' }>): Target | null {
    if (trace.directory !== 'internals') {
      return null;
    }
    if (trace.name === 'global-this') {
      return followPath(GLOBAL, trace.path);
    }
    const [property, ...rest] = trace.path;
    const withProperty = `${trace.name}.${property}`;
    if (property !== undefined && Object.hasOwn(INTERNAL_OBJECTS, withProperty)) {
      return this.#knownObject(withProperty, rest);
    }
    return Object.hasOwn(INTERNAL_OBJECTS, trace.name) ? this.#knownObject(trace.name, trace.path) : null;
  }

  #knownObject(key: string, path: readonly string[]): Target | null {
    this.internalObjects.add(key);
    const entry = INTERNAL_OBJECTS[key]!;
    return followPath({ kind: 'object', object: entry.object, prototype: entry.prototype }, path);
  }

  /** `getBuiltIn('X')` reads the global X; `collection('X', …)` returns the constructor X that it exports. */
  #builtIn(call: CallExpression): Target | null {
    const name = this.string(call.arguments[0]);
    const helper = this.helper(call.callee);
    // A name needs a first argument, so `collection` needs no check of the count.
    const known = (helper === 'get-built-in' && call.arguments.length === 1) || helper === 'collection';
    return known && name !== null ? constructorOf(name) : null;
  }
}

/** A place on the stack of `#references`: an expression, and the property read from it. */
interface Reach {
  node: Expression | Super;
  property: string | undefined;
}

/** The expressions whose references an expression may hold, in the order that keeps the result stable. */
function reaches({ node, property }: Reach): Reach[] {
  switch (node.type) {
    case 'MemberExpression':
      return memberReach(node, property);
    case 'ConditionalExpression':
      return [node.consequent, node.alternate].map(branch => ({ node: branch, property }));
    case 'LogicalExpression':
      return [node.left, node.right].map(branch => ({ node: branch, property }));
    case 'SequenceExpression':
      return node.expressions.slice(-1).map(last => ({ node: last, property }));
    case 'AssignmentExpression':
      return [{ node: node.right, property }];
    default:
      return [];
  }
}

function memberReach(node: MemberExpression, property: string | undefined): Reach[] {
  return property === undefined && !node.computed && node.property.type === 'Identifier'
    ? [{ node: node.object, property: node.property.name }]
    : [];
}

/** A reference with the property read from it. A property of a property is not tracked. */
function qualify(reference: string, property: string | undefined): string | null {
  if (property === undefined) {
    return reference;
  }
  return reference.includes('.') ? null : `${reference}.${property}`;
}

/** The callee and, for `f.call(…)` and `f.apply(…)`, the function `f`. */
function callees(callee: Expression | Super): Array<Expression | Super> {
  const isCallOrApply =
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    (callee.property.name === 'call' || callee.property.name === 'apply');
  return isCallOrApply ? [callee, callee.object] : [callee];
}

/** After `x = a.b = c`, `x` and `a.b` hold one object, and `a.b` says which. */
function assignmentStep(node: AssignmentExpression): Step {
  return node.operator === '=' && node.left.type === 'MemberExpression' ? { next: node.left } : { end: null };
}

/** `A && A.prototype` only checks that `A` exists; a definition needs an object, so the value is the right side. */
function guardStep(node: LogicalExpression): Step {
  const guarded =
    node.operator === '&&' && node.right.type === 'MemberExpression' && sameName(node.left, memberBase(node.right));
  return guarded ? { next: node.right } : { end: null };
}

function sameName(a: Expression | Super, b: Expression | Super): boolean {
  return a.type === 'Identifier' && b.type === 'Identifier' && a.name === b.name;
}

function constructorOf(name: string): Target {
  return { kind: 'object', object: name, prototype: false };
}

/** The object at the end of `path`: a global from the global object, or the prototype of a constructor. */
function followPath(start: Target | null, path: readonly string[]): Target | null {
  let target = start;
  for (const property of path) {
    if (target?.kind === 'global') {
      target = constructorOf(property);
    } else if (target?.prototype === false && property === 'prototype') {
      target = { ...target, prototype: true };
    } else {
      return null;
    }
  }
  return target;
}

class Collector {
  readonly #lines: readonly string[];
  readonly #triples = new Map<string, Triple>();
  readonly #unresolved: Unresolved[] = [];
  readonly #modules = new Set<string>();
  readonly #internals = new Set<string>();

  constructor(lines: readonly string[]) {
    this.#lines = lines;
  }

  add(triple: Triple): void {
    const key = tripleKey(triple);
    if (!this.#triples.has(key)) {
      this.#triples.set(key, triple);
    }
  }

  /** `findDefinitions` parses with locations, so every node has a line, and the line is in the source. */
  fail(node: Node, name: CallName, reason: string): void {
    const { line } = node.loc!.start;
    this.#unresolved.push({ message: `line ${line}: ${name} ${reason}`, text: this.#lines[line - 1]!.trim() });
  }

  require(directory: string, name: string): void {
    (directory === 'modules' ? this.#modules : this.#internals).add(name);
  }

  definitions(): Omit<Definitions, 'internalObjects'> {
    return {
      triples: [...this.#triples.values()],
      unresolved: this.#unresolved,
      requires: { modules: [...this.#modules], internals: [...this.#internals] },
    };
  }
}

/** The object at the start of a chain of member accesses: `A` for `A.prototype.x`. */
function memberBase(node: Expression): Expression | Super {
  let base: Expression | Super = node;
  while (base.type === 'MemberExpression') {
    base = base.object;
  }
  return base;
}

/**
 * The names that a value may be: the expression itself, or the branches of a condition or a logical operator.
 * The left side of `&&` is only a check: the value is the right side whenever the left one is an object.
 */
function branchNames(start: Expression): string[] {
  const names: string[] = [];
  const stack: Expression[] = [start];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'Identifier') {
      names.push(node.name);
    } else if (node.type === 'ConditionalExpression') {
      stack.push(node.consequent, node.alternate);
    } else if (node.type === 'LogicalExpression') {
      stack.push(...(node.operator === '&&' ? [node.right] : [node.left, node.right]));
    }
  }
  return names;
}

function member(target: Target, name: string): Triple {
  if (target.kind === 'global') {
    return { kind: 'global', name };
  }
  return { kind: target.prototype ? 'proto' : 'static', object: target.object, member: name };
}

/** Reads one call of a table helper into triples, or into `unresolved` when its arguments are not constants. */
type Reader = (scope: Scope, result: Collector, call: CallExpression, name: CallName) => void;

const READERS: Readonly<Record<CallName, Reader>> = {
  $: readExport,
  defineBuiltIn: readBuiltIn,
  defineBuiltInAccessor: readBuiltIn,
  defineBuiltIns: readBuiltIns,
  exportTypedArrayMethod: readTypedArrayMethod('proto'),
  exportTypedArrayStaticMethod: readTypedArrayMethod('static'),
  defineWellKnownSymbol: readName(value => [{ kind: 'static', object: 'Symbol', member: value }]),
  collection: readName(value => [{ kind: 'global', name: value }]),
  setSpecies: readName(value => [{ kind: 'static', object: value, member: '@@species' }]),
  // The helper replaces `String.prototype[KEY]` and `RegExp.prototype[@@KEY]` together.
  fixRegExpWellKnownSymbolLogic: readName(value => [
    { kind: 'proto', object: 'String', member: value },
    { kind: 'proto', object: 'RegExp', member: `@@${value}` },
  ]),
  createTypedArrayConstructor: readTypedArrayConstructor,
  // The helper takes no arguments: it always targets `Symbol.prototype[@@toPrimitive]`.
  defineSymbolToPrimitive: always({ kind: 'proto', object: 'Symbol', member: '@@toPrimitive' }),
  defineIterator: readIterator,
  setToStringTag: readToStringTag,
  addToUnscopables: always({ kind: 'proto', object: 'Array', member: '@@unscopables' }),
};

function always(triple: Triple): Reader {
  return (_scope, result) => result.add(triple);
}

/** A helper whose first argument is a name, such as `setSpecies('Array')`. */
function readName(triples: (value: string) => Triple[]): Reader {
  return (scope, result, call, name) => {
    const value = scope.string(call.arguments[0]);
    if (value === null) {
      result.fail(call, name, 'with a name that is not a constant');
      return;
    }
    for (const triple of triples(value)) {
      result.add(triple);
    }
  };
}

/** `defineBuiltIn(O, key, value)` and `defineBuiltInAccessor(O, key, descriptor)`. */
function readBuiltIn(scope: Scope, result: Collector, call: CallExpression, name: CallName): void {
  const target = scope.object(call.arguments[0]);
  const key = scope.key(call.arguments[1]);
  if (target === null) {
    result.fail(call, name, 'with an object that is not a constant');
  } else if (key === null) {
    result.fail(call, name, 'with a key that is not a constant');
  } else {
    result.add(member(target, key));
  }
}

function readTypedArrayMethod(kind: 'proto' | 'static'): Reader {
  return (scope, result, call, name) => {
    const key = scope.key(call.arguments[0]);
    if (key === null) {
      result.fail(call, name, 'with a key that is not a constant');
    } else {
      result.add({ kind, object: 'TypedArray', member: key });
    }
  };
}

/** `createTypedArrayConstructor(TYPE, wrapper, CLAMPED)` names the constructor `TYPE + 'Clamped'? + 'Array'`. */
function readTypedArrayConstructor(scope: Scope, result: Collector, call: CallExpression, name: CallName): void {
  const value = scope.string(call.arguments[0]);
  const clamped = scope.truthy(call.arguments[2]);
  if (value === null) {
    result.fail(call, name, 'with a name that is not a constant');
  } else if (clamped === null) {
    result.fail(call, name, 'with a CLAMPED argument that is not a constant');
  } else {
    result.add({ kind: 'global', name: `${value}${clamped ? 'Clamped' : ''}Array` });
  }
}

/** `$(options, source)`: the options name the object, the keys of the source are the members. */
function readExport(scope: Scope, result: Collector, call: CallExpression): void {
  const [options, source] = call.arguments;
  const target = exportTarget(scope, options);
  if ('reason' in target) {
    result.fail(call, '$', target.reason);
  } else {
    readSource(scope, result, call, '$', target, source);
  }
}

/** The object that `$` exports to, or why the parser cannot tell it. */
function exportTarget(scope: Scope, options: Argument): Target | { reason: string } {
  if (options?.type !== 'ObjectExpression') {
    return { reason: 'with options that are not an object literal' };
  }
  if (options.properties.some(property => staticProperty(property) === null)) {
    return { reason: 'with options that have a spread or a computed key' };
  }
  const global = scope.truthy(option(options, 'global'));
  const stat = scope.truthy(option(options, 'stat'));
  if (global === null || stat === null) {
    return { reason: 'with a global or stat option that is not a constant' };
  }
  if (global) {
    return GLOBAL;
  }
  const object = scope.string(option(options, 'target'));
  // Without `stat`, the export goes to the prototype even when `proto` is missing.
  return object === null
    ? { reason: 'with a target that is not a constant' }
    : { kind: 'object', object, prototype: !stat };
}

/** `defineBuiltIns(O, source, options)` calls `defineBuiltIn(O, key, …)` for each key of the source. */
function readBuiltIns(scope: Scope, result: Collector, call: CallExpression, name: CallName): void {
  const [object, source] = call.arguments;
  const target = scope.object(object);
  if (target === null) {
    result.fail(call, name, 'with an object that is not a constant');
  } else {
    readSource(scope, result, call, name, target, source);
  }
}

/** A member on the target for each key of an object literal; a key that the parser cannot compute goes to `unresolved`. */
function readSource(
  scope: Scope,
  result: Collector,
  call: CallExpression,
  name: CallName,
  target: Target,
  source: Argument,
): void {
  if (source?.type !== 'ObjectExpression') {
    result.fail(call, name, 'with a source that is not an object literal');
    return;
  }
  for (const property of source.properties) {
    const key = sourceKey(scope, property);
    if (key === null) {
      result.fail(property, name, 'with a source key that is not a constant');
    } else {
      result.add(member(target, key));
    }
  }
}

function sourceKey(scope: Scope, property: Property | SpreadElement): string | null {
  if (property.type === 'Property' && property.computed) {
    return scope.key(property.key);
  }
  const known = staticProperty(property);
  return known === null ? null : known.key;
}

/** The key and the value of a property whose key is written out: `{ a: 1 }` or `{ 'a': 1 }`. */
function staticProperty(property: Property | SpreadElement): { key: string; value: Expression } | null {
  if (property.type !== 'Property' || property.computed) {
    return null;
  }
  const { key } = property;
  const name = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? String(key.value) : null;
  return name === null ? null : { key: name, value: property.value };
}

/** The value of one option. A later duplicate key wins, as it does at run time. */
export function option(options: ObjectExpression, name: string): Expression | undefined {
  return options.properties.map(staticProperty).findLast(property => property?.key === name)?.value;
}

/**
 * `defineIterator(Iterable, NAME, IteratorConstructor, next, DEFAULT, …)` always defines `@@iterator` on the prototype.
 * With `DEFAULT` it also exports `values`, `keys` and `entries`.
 */
function readIterator(scope: Scope, result: Collector, call: CallExpression): void {
  const target = scope.object(call.arguments[0]);
  const withDefault = scope.truthy(call.arguments[4]);
  if (target?.kind !== 'object' || target.prototype) {
    result.fail(call, 'defineIterator', 'with an iterable that is not a constant constructor');
    return;
  }
  if (withDefault === null) {
    result.fail(call, 'defineIterator', 'with a default kind that is not a constant');
    return;
  }
  const prototype: Target = { ...target, prototype: true };
  const members = withDefault ? ['values', 'keys', 'entries', '@@iterator'] : ['@@iterator'];
  for (const name of members) {
    result.add(member(prototype, name));
  }
}

/** `setToStringTag(target, TAG, STATIC)` sets the tag on `target.prototype` unless `STATIC` is true. */
function readToStringTag(scope: Scope, result: Collector, call: CallExpression): void {
  const target = scope.object(call.arguments[0]);
  const isStatic = scope.truthy(call.arguments[2]);
  if (target?.kind !== 'object') {
    result.fail(call, 'setToStringTag', 'with an object that is not a constant');
    return;
  }
  if (isStatic === null) {
    result.fail(call, 'setToStringTag', 'with a STATIC argument that is not a constant');
    return;
  }
  if (!isStatic && target.prototype) {
    result.fail(call, 'setToStringTag', 'with a prototype that is not static');
    return;
  }
  result.add(member(isStatic ? target : { ...target, prototype: true }, '@@toStringTag'));
}
