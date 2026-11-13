import { readFileSync } from 'node:fs';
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

/**
 * Entry namespaces in the order of preference. `stable` holds no proposals, so its entries pull in fewer neighbours;
 * a module that only `actual` has still needs an entry.
 */
const ENTRY_PREFIXES = ['core-js/stable/', 'core-js/actual/'];

/** The smallest entry of the first namespace that contains the module; a shorter path breaks a tie in size. */
export function pickEntry(module: string, entries: CoreJs['entries']): Entry | undefined {
  for (const prefix of ENTRY_PREFIXES) {
    let best: Entry | undefined;
    for (const [path, modules] of Object.entries(entries)) {
      if (!path.startsWith(prefix) || !modules.includes(module)) {
        continue;
      }
      if (
        best === undefined ||
        modules.length < best.modules.length ||
        (modules.length === best.modules.length && path.length < best.path.length)
      ) {
        best = { path, modules };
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
 * object: patch-only code reads `RegExp`, `URLSearchParams` or `TypeError` so, and a polyfill of them is not needed.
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
}

function collectReads(files: readonly string[], cache: Map<string, FileReads>, kind: keyof FileReads): Set<string> {
  const names = new Set<string>();
  for (const file of files) {
    let found = cache.get(file);
    if (found === undefined) {
      found = fileReads(readFileSync(file, 'utf8'));
      cache.set(file, found);
    }
    for (const name of found[kind]) {
      names.add(name);
    }
  }
  return names;
}

function fileReads(source: string): FileReads {
  const nodes = collectNodes(parse(source, { ecmaVersion: 'latest', sourceType: 'script' }));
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
  const add = (name: string | null): void => {
    if (name !== null) {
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
          if (options?.type === 'ObjectExpression') {
            add(scope.string(option(options, 'target')));
          }
        } else if (helper !== null && READ_HELPERS.has(helper)) {
          add(scope.string(node.arguments[0]));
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
            add(scope.string(node.property as Expression));
          } else if (node.property.type === 'Identifier') {
            names.add(node.property.name);
          }
        }
        break;
      }
    }
  }
  return { helper: names, free };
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
  return closeDependencies(coreJs, modules, new Map());
}

function closeDependencies(
  coreJs: CoreJs,
  modules: ReadonlyMap<string, ModuleInfo>,
  cache: Map<string, FileReads>,
): Map<string, string[]> {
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
  const result = new Map<string, string[]>();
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
    result.set(
      name,
      [...visited].sort((a, b) => position(a) - position(b)),
    );
  }
  return result;
}

/**
 * Pairs that a bare name would add to `dependencies`, one line per name and definer. They are not dependencies, but a
 * new core-js release may start to rely on a polyfill through a bare name, and the report shows such a change.
 */
export function freeIdentifierWarnings(coreJs: CoreJs, modules: ReadonlyMap<string, ModuleInfo>): string[] {
  const cache = new Map<string, FileReads>();
  const closed = closeDependencies(coreJs, modules, cache);
  const byGlobal = definers(modules);
  const warnings: string[] = [];
  for (const name of coreJs.modules) {
    const info = modules.get(name);
    const entry = pickEntry(name, coreJs.entries);
    if (info === undefined || entry === undefined) {
      continue;
    }
    const known = new Set(closed.get(name));
    const inEntry = new Set(entry.modules);
    for (const global of collectReads(info.files, cache, 'free')) {
      for (const definer of byGlobal.get(global) ?? []) {
        if (definer !== name && inEntry.has(definer) && !known.has(definer)) {
          warnings.push(`${name}: reads ${global} by name; ${definer} defines it and is in ${entry.path}`);
        }
      }
    }
  }
  return warnings;
}
