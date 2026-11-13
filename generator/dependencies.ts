import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse, type Expression, type Node } from 'acorn';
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
    let best: Entry | undefined;
    for (const [entryPath, modules] of Object.entries(entries)) {
      if (!entryPath.startsWith(prefix) || !modules.includes(module)) {
        continue;
      }
      if (
        best === undefined ||
        modules.length < best.modules.length ||
        (modules.length === best.modules.length && entryPath.length < best.path.length)
      ) {
        best = { path: entryPath, modules };
      }
    }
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
  const nodes = collectNodes(parse(source, { ecmaVersion: 'latest', sourceType: 'script', locations: true }));
  const scope = new Scope(nodes);

  // Identifiers in these places are names of properties or labels, not references to a variable.
  const notReferences = new Set<Node>();
  for (const node of nodes) {
    switch (node.type) {
      case 'MemberExpression':
        if (!node.computed) {
          notReferences.add(node.property);
        }
        break;
      case 'Property':
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (!node.computed) {
          notReferences.add(node.key);
        }
        break;
      case 'LabeledStatement':
      case 'BreakStatement':
      case 'ContinueStatement':
        if (node.label) {
          notReferences.add(node.label);
        }
        break;
      case 'MetaProperty':
        notReferences.add(node.meta);
        notReferences.add(node.property);
        break;
    }
  }

  const names = new Set<string>();
  const free = new Set<string>();
  const unresolved: Array<{ start: number; detail: string }> = [];
  const add = (name: string | null, node: Node, form: string): void => {
    if (name === null) {
      const detail = `line ${node.loc?.start.line ?? 0}: ${form} with a name that is not a constant`;
      unresolved.push({ start: node.start, detail });
    } else {
      names.add(name);
    }
  };
  for (const node of nodes) {
    switch (node.type) {
      case 'Identifier':
        if (!notReferences.has(node) && !scope.declares(node.name)) {
          free.add(node.name);
        }
        break;
      case 'CallExpression': {
        const helper = scope.helper(node.callee);
        if (helper === 'export') {
          const [options] = node.arguments;
          const target = options?.type === 'ObjectExpression' ? option(options, 'target') : undefined;
          if (target !== undefined) {
            add(scope.string(target), node, '$ target');
          }
        } else if (helper !== null && READ_HELPERS.has(helper)) {
          add(scope.string(node.arguments[0]), node, helper);
        }
        break;
      }
      case 'MemberExpression': {
        const base = scope.trace(node.object, 0);
        const isGlobalThis =
          base !== null &&
          base.path.length === 0 &&
          ((base.kind === 'name' && base.name === 'globalThis') ||
            (base.kind === 'require' && base.directory === 'internals' && base.name === 'global-this'));
        if (isGlobalThis) {
          if (node.computed) {
            add(scope.string(node.property as Expression), node, 'globalThis[…]');
          } else if (node.property.type === 'Identifier') {
            names.add(node.property.name);
          }
        }
        break;
      }
    }
  }
  // The node list comes from a stack walk; the warnings keep the order of the file.
  unresolved.sort((a, b) => a.start - b.start);
  return { helper: names, free, unresolved: [...new Set(unresolved.map(item => item.detail))] };
}

/** Each global name and the modules with a `global` triple of it, in the order of the map. */
export function definers(modules: ReadonlyMap<string, ModuleInfo>): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const [name, info] of modules) {
    for (const triple of info.triples) {
      if (triple.kind !== 'global') {
        continue;
      }
      const list = result.get(triple.name);
      if (list === undefined) {
        result.set(triple.name, [name]);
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

/** `dependencies` and the warnings about them, from one parse of each file. */
export function analyzeDependencies(coreJs: CoreJs, modules: ReadonlyMap<string, ModuleInfo>): DependencyAnalysis {
  const cache = new Map<string, FileReads>();
  const byGlobal = definers(modules);
  const direct = new Map<string, readonly string[]>();

  const directOf = (name: string): readonly string[] => {
    let found = direct.get(name);
    if (found !== undefined) {
      return found;
    }
    const info = modules.get(name);
    const entry = pickEntry(name, coreJs.entries);
    const result = new Set<string>();
    if (info !== undefined && entry !== undefined) {
      const inEntry = new Set(entry.modules);
      for (const global of collectReads(info.files, cache, 'helper')) {
        for (const definer of byGlobal.get(global) ?? []) {
          if (definer !== name && inEntry.has(definer)) {
            result.add(definer);
          }
        }
      }
    }
    found = [...result];
    direct.set(name, found);
    return found;
  };

  const order = new Map(coreJs.modules.map((name, index) => [name, index]));
  const position = (name: string): number => order.get(name) ?? Number.MAX_SAFE_INTEGER;
  const closed = new Map<string, string[]>();
  for (const name of coreJs.modules) {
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
    closed.set(
      name,
      [...visited].sort((a, b) => position(a) - position(b)),
    );
  }

  const freeIdentifiers: string[] = [];
  const unresolvedReads: string[] = [];
  const reported = new Set<string>();
  for (const name of coreJs.modules) {
    const info = modules.get(name);
    if (info === undefined) {
      continue;
    }
    for (const file of info.files) {
      if (reported.has(file)) {
        continue;
      }
      reported.add(file);
      const relative = path.relative(coreJs.root, file).split(path.sep).join('/');
      // A helper reads `globalThis[name]` with the name of its argument, and each call site reports that name.
      if (HELPER_FILES.has(relative)) {
        continue;
      }
      unresolvedReads.push(...readsOf(file, cache).unresolved.map(detail => `${relative} ${detail}`));
    }
    const entry = pickEntry(name, coreJs.entries);
    if (entry === undefined) {
      continue;
    }
    const known = new Set(closed.get(name));
    const inEntry = new Set(entry.modules);
    for (const global of collectReads(info.files, cache, 'free')) {
      for (const definer of byGlobal.get(global) ?? []) {
        if (definer !== name && inEntry.has(definer) && !known.has(definer)) {
          freeIdentifiers.push(`${name}: reads ${global} by name; ${definer} defines it and is in ${entry.path}`);
        }
      }
    }
  }
  return { dependencies: closed, freeIdentifiers, unresolvedReads };
}
