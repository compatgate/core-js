import { checkComments } from './comments.ts';
import { analyzeDependencies, pickEntry } from './dependencies.ts';
import { findIds } from './ids.ts';
import {
  COMMENT_EXCEPTIONS,
  INTERNAL_OBJECTS,
  MANUAL_PAIRS,
  NOT_FEATURES,
  SHARED_SUBMODULES,
  type ManualPair,
} from './lists.ts';
import { readModules, type ModuleInfo } from './modules.ts';
import { GenerationError } from './errors.ts';
import { own } from './guards.ts';
import type { Table } from '../src/table.ts';
import type { CoreJs } from './types.ts';

export interface Lists {
  notFeatures?: typeof NOT_FEATURES;
  manual?: typeof MANUAL_PAIRS;
  comments?: typeof COMMENT_EXCEPTIONS;
  /** Only its keys: the parser always resolves through `INTERNAL_OBJECTS` itself. */
  internalObjects?: typeof INTERNAL_OBJECTS;
  sharedSubmodules?: typeof SHARED_SUBMODULES;
}

export interface Bcd {
  ids: ReadonlySet<string>;
  version: string;
}

export interface Generation {
  table: Table;
  /** Warnings about dependencies: they do not fail the generation, but the CLI prints them. */
  freeIdentifiers: string[];
  unresolvedReads: string[];
}

export function buildTable(coreJs: CoreJs, bcd: Bcd, lists: Lists = {}): Table {
  return generateTable(coreJs, bcd, lists).table;
}

/**
 * Runs the steps of the generator. Every check adds its problems to one list, and the list fails the generation once,
 * so that one run shows everything to fix.
 */
export function generateTable(coreJs: CoreJs, bcd: Bcd, lists: Lists = {}): Generation {
  const {
    notFeatures = NOT_FEATURES,
    manual = MANUAL_PAIRS,
    comments = COMMENT_EXCEPTIONS,
    internalObjects = INTERNAL_OBJECTS,
    sharedSubmodules = SHARED_SUBMODULES,
  } = lists;
  const read = readModules(coreJs, manual, notFeatures, sharedSubmodules);
  const owned = featureModules(coreJs, read.modules, manual, notFeatures, bcd.ids);
  const problems = [
    ...read.problems,
    ...staleKeys(
      internalObjects,
      read.internalObjects,
      key => `INTERNAL_OBJECTS entry ${key} resolves no object of any module: remove it`,
    ),
    ...checkSharedSubmodules(read.reachedBy, sharedSubmodules),
    ...checkComments(coreJs, read.modules, comments),
    ...staleKeys(
      notFeatures,
      read.modules,
      name => `NOT_FEATURES entry for ${name}, which is not a module of data.json: remove it`,
    ),
    ...owned.problems,
  ];
  if (problems.length > 0) {
    throw new GenerationError(problems);
  }

  const analysis = analyzeDependencies(coreJs, read.modules);
  return {
    table: {
      coreJs: coreJs.version,
      bcd: bcd.version,
      features: rows(owned.modules, analysis.dependencies, coreJs.modules),
    },
    freeIdentifiers: analysis.freeIdentifiers,
    unresolvedReads: analysis.unresolvedReads,
  };
}

/** A module of `data.json` that polyfills features, and their BCD ids. */
interface FeatureModule {
  name: string;
  ids: ReadonlySet<string>;
}

/** The keys of a list that `used` does not have, each as a stale-entry problem. */
function staleKeys(list: object, used: { has(key: string): boolean }, problem: (key: string) => string): string[] {
  return Object.keys(list)
    .filter(key => !used.has(key))
    .map(problem);
}

/** The modules that polyfill features, in the order of `data.json`, and the problems of their ids. */
function featureModules(
  coreJs: CoreJs,
  modules: ReadonlyMap<string, ModuleInfo>,
  manual: typeof MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES,
  bcdIds: ReadonlySet<string>,
): { modules: FeatureModule[]; problems: string[] } {
  const result: FeatureModule[] = [];
  const problems: string[] = [];
  for (const [name, info] of modules) {
    const found = idsOf(name, info, own(manual, name), bcdIds);
    problems.push(...found.problems);
    if (Object.hasOwn(notFeatures, name)) {
      if (found.ids.size > 0) {
        problems.push(`NOT_FEATURES entry for ${name}, which defines ${[...found.ids].join(', ')}: remove it`);
      }
      continue;
    }
    if (found.ids.size === 0) {
      problems.push(
        `module ${name} without a feature: no built-in has a BCD id; add a manual pair or a NOT_FEATURES entry`,
      );
    }
    // The dependency rule reads the entry point of the module.
    if (pickEntry(name, coreJs.entries) === undefined) {
      problems.push(`module ${name} without an entry point in core-js/stable or core-js/actual`);
    }
    result.push({ name, ids: found.ids });
  }
  return { modules: result, problems };
}

/** The BCD ids of one module: the ids of its manual pair if it has them, else the ids of its parsed built-ins. */
function idsOf(
  name: string,
  info: ModuleInfo,
  pair: ManualPair | undefined,
  bcdIds: ReadonlySet<string>,
): { ids: Set<string>; problems: string[] } {
  if (pair?.ids === undefined) {
    return { ids: new Set(info.builtIns.flatMap(builtIn => findIds(builtIn, bcdIds))), problems: [] };
  }
  return {
    ids: new Set(pair.ids.filter(id => bcdIds.has(id))),
    problems: pair.ids
      .filter(id => !bcdIds.has(id))
      .map(id => `manual id ${id} of ${name} is not in BCD: update MANUAL_PAIRS`),
  };
}

/** The rows of the table: one per id, sorted by id. */
function rows(
  modules: readonly FeatureModule[],
  dependencies: ReadonlyMap<string, readonly string[]>,
  order: readonly string[],
): Table['features'] {
  // The default sort compares UTF-16 code units, so the order does not depend on the locale.
  const ids = [...new Set(modules.flatMap(module => [...module.ids]))].sort();
  // `fromEntries` defines own properties, so an id such as `__proto__` stays a key.
  return Object.fromEntries(
    ids.map(id => {
      const own = modules.filter(module => module.ids.has(id)).map(module => module.name);
      return [id, { modules: own, dependencies: rowDependencies(own, dependencies, order) }];
    }),
  );
}

/**
 * The dependencies of the modules of one row that are not in the row. Each module has its own list, so the union
 * takes the order of `data.json` from `order`.
 */
function rowDependencies(
  own: readonly string[],
  dependencies: ReadonlyMap<string, readonly string[]>,
  order: readonly string[],
): string[] {
  const needed = new Set<string>();
  for (const [name, list] of dependencies) {
    if (own.includes(name)) {
      for (const dependency of list) {
        needed.add(dependency);
      }
    }
  }
  return order.filter(name => needed.has(name) && !own.includes(name));
}

/**
 * A submodule that several modules reach would give its built-ins to each of them, so each of them would own its
 * features. The list makes such a case a decision: the owner keeps the built-ins, and the others exclude them.
 */
function checkSharedSubmodules(
  reachedBy: ReadonlyMap<string, readonly string[]>,
  shared: typeof SHARED_SUBMODULES,
): string[] {
  const problems: string[] = [];
  for (const [submodule, modules] of reachedBy) {
    if (modules.length > 1 && !Object.hasOwn(shared, submodule)) {
      problems.push(
        `submodule ${submodule} is required by ${modules.join(', ')}: add it to SHARED_SUBMODULES with the module ` +
          'that keeps its built-ins',
      );
    }
  }
  for (const [submodule, { owner }] of Object.entries(shared)) {
    const modules = reachedBy.get(submodule);
    if (modules === undefined) {
      problems.push(`SHARED_SUBMODULES entry for ${submodule}, which no module requires: remove it`);
    } else if (modules.length < 2) {
      problems.push(`SHARED_SUBMODULES entry for ${submodule}, which only ${modules.join(', ')} requires: remove it`);
    } else if (!modules.includes(owner)) {
      problems.push(
        `SHARED_SUBMODULES entry for ${submodule} names the owner ${owner}, which does not require it: fix the owner`,
      );
    }
  }
  return problems;
}

/** The form of the generated files: two spaces of indent and a final newline. */
export function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
