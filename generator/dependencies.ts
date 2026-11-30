import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  getLineInfo,
  parse,
  type AnyNode,
  type CallExpression,
  type Expression,
  type MemberExpression,
  type Node,
} from 'acorn';
import { collectNodes, option, Scope } from './definitions.ts';
import type { ModuleInfo } from './modules.ts';
import type { CoreJs, Entry } from './types.ts';

/** Files in `internals/` whose first argument names the global that the call reads. */
const READ_HELPERS: ReadonlySet<string> = new Set([
  'get-built-in',
  'get-built-in-prototype-method',
  'get-built-in-static-method',
]);

const HELPER_FILES: ReadonlySet<string> = new Set(['export', ...READ_HELPERS].map(helper => `internals/${helper}.js`));

/**
 * Entry namespaces in the order of preference. `stable` holds no proposals, so its entries pull in fewer neighbours;
 * a module that only `actual` has still needs an entry.
 */
const ENTRY_PREFIXES = ['core-js/stable/', 'core-js/actual/'];

/** The smallest entry of the first namespace that contains the module; a shorter path breaks a tie in size. */
export function pickEntry(module: string, entries: CoreJs['entries']): Entry | undefined {
  for (const prefix of ENTRY_PREFIXES) {
    // The sort is stable: of two entries equal in size and path length, the first one of `entries` wins.
    const [best] = Object.entries(entries)
      .filter(([entryPath, modules]) => entryPath.startsWith(prefix) && modules.includes(module))
      .map(([entryPath, modules]) => ({ path: entryPath, modules }))
      .sort((a, b) => a.modules.length - b.modules.length || a.path.length - b.path.length);
    if (best !== undefined) {
      return best;
    }
  }
  return undefined;
}

/**
 * The global names that the code of the files reads through `getBuiltIn`, `globalThis` or the target of `$`.
 * core-js reaches a global that a polyfill may define in these forms. A bare name means the code relies on the native
 * object: patch-only code reads `URLSearchParams` so, and a polyfill of it is not needed.
 */
export function globalReads(files: readonly string[]): Set<string> {
  return collectReads(files, new Map(), 'helper');
}

/** The free identifiers of the files: names that no file declares, outside property keys and members. */
export function freeReads(files: readonly string[]): Set<string> {
  return collectReads(files, new Map(), 'free');
}

interface FileReads {
  helper: ReadonlySet<string>;
  free: ReadonlySet<string>;
  /** Read sites whose global name the parser cannot compute, as `line 12: getBuiltIn with …`. */
  unresolved: readonly string[];
}

function readsOf(file: string, cache: Map<string, FileReads>): FileReads {
  let found = cache.get(file);
  if (found === undefined) {
    found = fileReads(readFileSync(file, 'utf8'));
    cache.set(file, found);
  }
  return found;
}

function collectReads(files: readonly string[], cache: Map<string, FileReads>, kind: 'helper' | 'free'): Set<string> {
  const names = new Set<string>();
  for (const file of files) {
    for (const name of readsOf(file, cache)[kind]) {
      names.add(name);
    }
  }
  return names;
}

function fileReads(source: string): FileReads {
  const nodes = collectNodes(parse(source, { ecmaVersion: 'latest', sourceType: 'script' }));
  const scope = new Scope(nodes);
  const writes = new Set(nodes.flatMap(writeTargets));
  const helper = new Set<string>();
  const unresolved: Array<{ start: number; detail: string }> = [];
  for (const node of nodes) {
    const site = writes.has(node) ? undefined : readSite(node, scope);
    if (site === undefined) {
      continue;
    }
    if (site.name === null) {
      const { line } = getLineInfo(source, node.start);
      unresolved.push({ start: node.start, detail: `line ${line}: ${site.form} with a name that is not a constant` });
    } else {
      helper.add(site.name);
    }
  }
  // The node list comes from a stack walk; the warnings keep the order of the file.
  unresolved.sort((a, b) => a.start - b.start);
  return {
    helper,
    free: freeNames(nodes, scope, writes),
    unresolved: [...new Set(unresolved.map(item => item.detail))],
  };
}

/**
 * The target of a plain assignment and the operand of `delete`: the code writes or removes the global there and does
 * not need its value. A compound assignment such as `+=` reads the old value, so it stays a read.
 */
function writeTargets(node: AnyNode): Node[] {
  if (node.type === 'AssignmentExpression' && node.operator === '=') {
    return [node.left];
  }
  if (node.type === 'UnaryExpression' && node.operator === 'delete') {
    return [node.argument];
  }
  return [];
}

/** Identifiers that no file declares, outside property keys, members, labels and write targets. */
function freeNames(nodes: readonly AnyNode[], scope: Scope, writes: ReadonlySet<Node>): Set<string> {
  const notReferences = new Set([...nodes.flatMap(nonReferences), ...writes]);
  const free = new Set<string>();
  for (const node of nodes) {
    if (node.type === 'Identifier' && !notReferences.has(node) && !scope.declares(node.name)) {
      free.add(node.name);
    }
  }
  return free;
}

/** The identifiers of the node that name a property or a label, not a variable. */
function nonReferences(node: AnyNode): Node[] {
  switch (node.type) {
    case 'MemberExpression':
      return node.computed ? [] : [node.property];
    case 'Property':
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return node.computed ? [] : [node.key];
    default:
      return labelNames(node);
  }
}

/** Labels and the words of `new.target` and `import.meta`. */
function labelNames(node: AnyNode): Node[] {
  switch (node.type) {
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return node.label ? [node.label] : [];
    case 'MetaProperty':
      return [node.meta, node.property];
    default:
      return [];
  }
}

/** A read of a global: its name, or `null` when the parser cannot compute it, and the form for the warning. */
interface ReadSite {
  name: string | null;
  form: string;
}

function readSite(node: AnyNode, scope: Scope): ReadSite | undefined {
  switch (node.type) {
    case 'CallExpression':
      return callRead(node, scope);
    case 'MemberExpression':
      return memberRead(node, scope);
    default:
      return undefined;
  }
}

/** `getBuiltIn('X')` and its siblings, or the target of `$`. */
function callRead(call: CallExpression, scope: Scope): ReadSite | undefined {
  const helper = scope.helper(call.callee);
  if (helper === 'export') {
    const [options] = call.arguments;
    const target = options?.type === 'ObjectExpression' ? option(options, 'target') : undefined;
    return target === undefined ? undefined : { name: scope.string(target), form: '$ target' };
  }
  if (helper !== null && READ_HELPERS.has(helper)) {
    return { name: scope.string(call.arguments[0]), form: helper };
  }
  return undefined;
}

/** `globalThis.X` or `globalThis[x]`, through the global or the core-js file. */
function memberRead(member: MemberExpression, scope: Scope): ReadSite | undefined {
  if (!isGlobalThis(scope.trace(member.object))) {
    return undefined;
  }
  if (member.computed) {
    return { name: scope.string(member.property as Expression), form: 'globalThis[…]' };
  }
  return member.property.type === 'Identifier' ? { name: member.property.name, form: 'globalThis.' } : undefined;
}

function isGlobalThis(base: ReturnType<Scope['trace']>): boolean {
  if (base === null || base.path.length > 0) {
    return false;
  }
  return (
    (base.kind === 'name' && base.name === 'globalThis') ||
    (base.kind === 'require' && base.directory === 'internals' && base.name === 'global-this')
  );
}

/** Each global name and the modules with a `global` built-in of it, in the order of the map. */
export function definers(modules: ReadonlyMap<string, ModuleInfo>): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const [name, info] of modules) {
    for (const builtIn of info.builtIns) {
      if (builtIn.kind !== 'global') {
        continue;
      }
      const list = result.get(builtIn.name);
      if (list === undefined) {
        result.set(builtIn.name, [name]);
      } else if (!list.includes(name)) {
        list.push(name);
      }
    }
  }
  return result;
}

/**
 * The closed list of dependencies of every module of `coreJs.modules`, in that order, without the module itself.
 * A dependency needs both signals: the code reads a global that it defines, and the entry of the module includes it.
 * Either signal alone gives false dependencies: internals check for globals and have a fallback, and entries pull in
 * neighbour features.
 */
export function dependencies(coreJs: CoreJs, modules: ReadonlyMap<string, ModuleInfo>): Map<string, string[]> {
  return analyzeDependencies(coreJs, modules).dependencies;
}

export interface DependencyAnalysis {
  dependencies: Map<string, string[]>;
  /**
   * Pairs that a bare name would add to `dependencies`, one line per name and definer. They are not dependencies, but
   * a new core-js release may start to rely on a polyfill through a bare name, and the warning shows such a change.
   */
  freeIdentifiers: string[];
  /**
   * Read sites with a global name that the parser cannot compute, once per file. Such a read may hide a dependency,
   * so the generator shows them instead of dropping them.
   */
  unresolvedReads: string[];
}

/** What the analysis reads: one cache of parsed files for all its steps. */
interface Sources {
  coreJs: CoreJs;
  modules: ReadonlyMap<string, ModuleInfo>;
  byGlobal: ReadonlyMap<string, readonly string[]>;
  cache: Map<string, FileReads>;
}

/** `dependencies` and the warnings about them, from one parse of each file. */
export function analyzeDependencies(coreJs: CoreJs, modules: ReadonlyMap<string, ModuleInfo>): DependencyAnalysis {
  const sources: Sources = { coreJs, modules, byGlobal: definers(modules), cache: new Map() };
  const closed = closedDependencies(sources);
  return {
    dependencies: closed,
    freeIdentifiers: freeIdentifierWarnings(sources, closed),
    unresolvedReads: unresolvedReadWarnings(sources),
  };
}

/** A global that the files of a module read, and another module of the module's entry that defines it. */
interface EntryDefiner {
  global: string;
  definer: string;
  entry: Entry;
}

/** The definers in the entry of `name` of the globals that the files of `name` read in the form `kind`. */
function entryDefiners(sources: Sources, name: string, kind: 'helper' | 'free'): EntryDefiner[] {
  const info = sources.modules.get(name);
  const entry = pickEntry(name, sources.coreJs.entries);
  if (info === undefined || entry === undefined) {
    return [];
  }
  const inEntry = new Set(entry.modules);
  const found: EntryDefiner[] = [];
  for (const global of collectReads(info.files, sources.cache, kind)) {
    for (const definer of sources.byGlobal.get(global) ?? []) {
      if (definer !== name && inEntry.has(definer)) {
        found.push({ global, definer, entry });
      }
    }
  }
  return found;
}

function closedDependencies(sources: Sources): Map<string, string[]> {
  const direct = new Map<string, string[]>();
  const directOf = (name: string): string[] => {
    let found = direct.get(name);
    if (found === undefined) {
      found = [...new Set(entryDefiners(sources, name, 'helper').map(pair => pair.definer))];
      direct.set(name, found);
    }
    return found;
  };
  const closed = new Map<string, string[]>();
  for (const name of sources.coreJs.modules) {
    const reached = closure(name, directOf);
    closed.set(
      name,
      sources.coreJs.modules.filter(module => reached.has(module)),
    );
  }
  return closed;
}

/** The modules that `name` reaches through `directOf`, without `name` itself. */
function closure(name: string, directOf: (name: string) => readonly string[]): Set<string> {
  const visited = new Set<string>([name]);
  const queue = [...directOf(name)];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (!visited.has(next)) {
      visited.add(next);
      // A dependency brings its own dependencies, found by its own entry.
      queue.push(...directOf(next));
    }
  }
  visited.delete(name);
  return visited;
}

function freeIdentifierWarnings(sources: Sources, closed: ReadonlyMap<string, readonly string[]>): string[] {
  const warnings: string[] = [];
  for (const name of sources.coreJs.modules) {
    const known = new Set(closed.get(name));
    for (const { global, definer, entry } of entryDefiners(sources, name, 'free')) {
      if (!known.has(definer)) {
        warnings.push(`${name}: reads ${global} by name; ${definer} defines it and is in ${entry.path}`);
      }
    }
  }
  return warnings;
}

function unresolvedReadWarnings({ coreJs, modules, cache }: Sources): string[] {
  // A file that several modules share gets its warnings once.
  const files = new Set<string>();
  for (const name of coreJs.modules) {
    const info = modules.get(name);
    if (info !== undefined) {
      for (const file of info.files) {
        files.add(file);
      }
    }
  }
  const warnings: string[] = [];
  for (const file of files) {
    const relative = path.relative(coreJs.root, file).split(path.sep).join('/');
    // A helper reads `globalThis[name]` with the name of its argument, and each call site reports that name.
    if (!HELPER_FILES.has(relative)) {
      warnings.push(...readsOf(file, cache).unresolved.map(detail => `${relative} ${detail}`));
    }
  }
  return warnings;
}
