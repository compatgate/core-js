import { checkComments } from './comments.ts';
import { analyzeDependencies, pickEntry } from './dependencies.ts';
import { findId } from './ids.ts';
import { COMMENT_EXCEPTIONS, INTERNAL_OBJECTS, MANUAL_PAIRS, NOT_FEATURES } from './lists.ts';
import { readModules } from './modules.ts';
import { GenerationError, type CoreJs, type FeatureRow, type Table } from './types.ts';

export interface Lists {
  notFeatures?: typeof NOT_FEATURES;
  manual?: typeof MANUAL_PAIRS;
  comments?: typeof COMMENT_EXCEPTIONS;
  /** Only its keys: the parser always resolves through `INTERNAL_OBJECTS` itself. */
  internalObjects?: typeof INTERNAL_OBJECTS;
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
  const notFeatures = lists.notFeatures ?? NOT_FEATURES;
  const manual = lists.manual ?? MANUAL_PAIRS;
  const { modules, problems, internalObjects } = readModules(coreJs, manual, notFeatures);
  for (const key of Object.keys(lists.internalObjects ?? INTERNAL_OBJECTS)) {
    if (!internalObjects.has(key)) {
      problems.push(`INTERNAL_OBJECTS entry ${key} resolves no object of any module: remove it`);
    }
  }
  problems.push(...checkComments(coreJs, modules, lists.comments ?? COMMENT_EXCEPTIONS));

  for (const name of Object.keys(notFeatures)) {
    if (!modules.has(name)) {
      problems.push(`NOT_FEATURES entry for ${name}, which is not a module of data.json: remove it`);
    }
  }

  const owners = new Map<string, string[]>();
  for (const name of coreJs.modules) {
    const info = modules.get(name);
    if (info === undefined) {
      continue;
    }
    const ids = new Set<string>();
    const pair = Object.hasOwn(manual, name) ? manual[name] : undefined;
    if (pair?.ids !== undefined) {
      for (const id of pair.ids) {
        if (bcd.ids.has(id)) {
          ids.add(id);
        } else {
          problems.push(`manual id ${id} of ${name} is not in BCD: update MANUAL_PAIRS`);
        }
      }
    }
    if (pair?.ids === undefined) {
      for (const triple of info.triples) {
        const id = findId(triple, bcd.ids);
        if (id !== undefined) {
          ids.add(id);
        }
      }
    }

    if (Object.hasOwn(notFeatures, name)) {
      if (ids.size > 0) {
        problems.push(`NOT_FEATURES entry for ${name}, which defines ${[...ids].join(', ')}: remove it`);
      }
      continue;
    }
    if (ids.size === 0) {
      problems.push(
        `module ${name} without a feature: no triple has a BCD id; add a manual pair or a NOT_FEATURES entry`,
      );
    }
    if (pickEntry(name, coreJs.entries) === undefined) {
      problems.push(`module ${name} without an entry point in core-js/stable or core-js/actual`);
    }
    for (const id of ids) {
      const list = owners.get(id);
      if (list === undefined) {
        owners.set(id, [name]);
      } else {
        list.push(name);
      }
    }
  }

  if (problems.length > 0) {
    throw new GenerationError(problems);
  }

  const analysis = analyzeDependencies(coreJs, modules);
  const order = new Map(coreJs.modules.map((name, index) => [name, index]));
  const features: Array<[string, FeatureRow]> = [];
  for (const [id, own] of owners) {
    const ownSet = new Set(own);
    const dependencies = new Set<string>();
    for (const name of own) {
      for (const dependency of analysis.dependencies.get(name) ?? []) {
        if (!ownSet.has(dependency)) {
          dependencies.add(dependency);
        }
      }
    }
    features.push([
      id,
      {
        // The checks above guarantee an entry for every module that owns a feature.
        entry: pickEntry(own[0]!, coreJs.entries)!.path,
        modules: own,
        dependencies: [...dependencies].sort((a, b) => order.get(a)! - order.get(b)!),
      },
    ]);
  }
  // `<` on strings compares UTF-16 code units, so the order does not depend on the locale.
  features.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    table: {
      coreJs: coreJs.version,
      bcd: bcd.version,
      // `fromEntries` defines own properties, so an id such as `__proto__` stays a key.
      features: Object.fromEntries(features),
    },
    freeIdentifiers: analysis.freeIdentifiers,
    unresolvedReads: analysis.unresolvedReads,
  };
}

/** The form of the generated files: two spaces of indent and a final newline. */
export function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
