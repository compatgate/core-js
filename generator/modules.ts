import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { findDefinitions } from './definitions.ts';
import { MANUAL_PAIRS, NOT_FEATURES, type ManualPair } from './lists.ts';
import { formatTriple, GenerationError, type CoreJs, type Triple } from './types.ts';

export interface ModuleInfo {
  triples: Triple[];
  /**
   * Parsed triples that a manual pair excludes. They are not features of the module, but the parser saw them, so a
   * comment that names one is not a missed definition.
   */
  excluded: Triple[];
  /** Absolute paths: the module, its submodules and every internals file they require, for steps 2 and 4. */
  files: string[];
}

/**
 * Reads each module of `data.json` with the submodules it requires. A submodule is a file in `modules/` that is not
 * a `data.json` module: core-js splits one feature across such files, so their triples belong to the owner.
 */
export function collectModules(
  coreJs: CoreJs,
  manual: typeof MANUAL_PAIRS = MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES = NOT_FEATURES,
): Map<string, ModuleInfo> {
  const { modules, problems } = readModules(coreJs, manual, notFeatures);
  if (problems.length > 0) {
    throw new GenerationError(problems);
  }
  return modules;
}

export interface ReadModules {
  modules: Map<string, ModuleInfo>;
  problems: string[];
  /** Keys of `INTERNAL_OBJECTS` that some file used. */
  internalObjects: Set<string>;
  /** Each submodule and the `data.json` modules that reach it, in the order of `data.json`. */
  reachedBy: Map<string, string[]>;
}

interface Site {
  file: string;
  text: string;
  message: string;
}

/** `collectModules` without the throw: the table build adds the problems of the later steps to these. */
export function readModules(
  coreJs: CoreJs,
  manual: typeof MANUAL_PAIRS,
  notFeatures: typeof NOT_FEATURES,
): ReadModules {
  const known = new Set(coreJs.modules);
  const problems: string[] = [];
  const reachedBy = new Map<string, string[]>();
  const result = new Map<string, ModuleInfo>();
  const internalObjects = new Set<string>();

  for (const name of Object.keys(manual)) {
    if (!known.has(name)) {
      problems.push(`manual pair for ${name}, which is not a module of data.json: remove it from MANUAL_PAIRS`);
    }
  }

  for (const name of coreJs.modules) {
    const triples = new Map<string, Triple>();
    const unresolved: Site[] = [];
    const files: string[] = [];
    const seen = new Set<string>();
    const stack = [path.join(coreJs.root, 'modules', `${name}.js`)];

    for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      let source: string;
      try {
        source = readFileSync(file, 'utf8');
      } catch (error) {
        problems.push(`cannot read ${path.relative(coreJs.root, file)} for ${name}: ${(error as Error).message}`);
        continue;
      }
      files.push(file);

      const definitions = findDefinitions(source);
      for (const key of definitions.internalObjects) {
        internalObjects.add(key);
      }
      const isInternal = path.basename(path.dirname(file)) === 'internals';
      if (!isInternal) {
        for (const triple of definitions.triples) {
          triples.set(`${triple.kind} ${formatTriple(triple)}`, triple);
        }
        // The line number alone does not say which file of the module it belongs to.
        const relative = path.relative(coreJs.root, file).split(path.sep).join('/');
        unresolved.push(...definitions.unresolved.map(site => ({ file: relative, ...site })));
      }

      // Reversed, so that the stack visits the requires in the order of the file.
      const next: string[] = [];
      for (const internal of definitions.requires.internals) {
        next.push(path.join(coreJs.root, 'internals', `${internal}.js`));
      }
      for (const required of definitions.requires.modules) {
        if (!known.has(required)) {
          const owners = reachedBy.get(required);
          if (owners === undefined) {
            reachedBy.set(required, [name]);
          } else if (!owners.includes(name)) {
            owners.push(name);
          }
          next.push(path.join(coreJs.root, 'modules', `${required}.js`));
        }
      }
      stack.push(...next.reverse());
    }

    const excluded: Triple[] = [];
    const left = Object.hasOwn(manual, name)
      ? applyPair(name, manual[name]!, triples, excluded, unresolved, problems)
      : unresolved;
    // A module without a feature gets no row, so its unresolved definitions cannot hide a feature.
    if (!Object.hasOwn(notFeatures, name)) {
      for (const site of left) {
        problems.push(`unresolved definition in ${name}: ${site.file} ${site.message}: \`${site.text}\``);
      }
    }
    result.set(name, { triples: [...triples.values()], excluded, files });
  }

  for (const file of readdirSync(path.join(coreJs.root, 'modules')).sort()) {
    const name = path.basename(file, '.js');
    if (file.endsWith('.js') && /^(es|web)\./.test(name) && !known.has(name) && !reachedBy.has(name)) {
      problems.push(`submodule ${name} without owner: no module of data.json requires it`);
    }
  }

  return { modules: result, problems, internalObjects, reachedBy };
}

/**
 * Applies the exclusions and the extra triples of a manual pair to `triples` in place, moves the excluded triples to
 * `excluded`, and returns the unresolved sites
 * that the pair does not accept. Every part of the pair that no longer matches the parse is a stale-entry problem.
 */
function applyPair(
  name: string,
  pair: ManualPair,
  triples: Map<string, Triple>,
  excluded: Triple[],
  unresolved: readonly Site[],
  problems: string[],
): Site[] {
  const key = (triple: Triple): string => `${triple.kind} ${formatTriple(triple)}`;
  for (const triple of pair.exclude ?? []) {
    if (triples.delete(key(triple))) {
      excluded.push(triple);
    } else {
      problems.push(`stale manual pair for ${name}: the excluded ${formatTriple(triple)} is no longer parsed`);
    }
  }
  for (const triple of pair.triples ?? []) {
    if (triples.has(key(triple))) {
      problems.push(`stale manual pair for ${name}: the parse already gives ${formatTriple(triple)}`);
    } else {
      triples.set(key(triple), triple);
    }
  }
  const accepted = pair.accept ?? [];
  const used = new Set<number>();
  const left: Site[] = [];
  for (const site of unresolved) {
    const index = accepted.findIndex(entry => entry.file === site.file && entry.text === site.text);
    if (index === -1) {
      left.push(site);
    } else {
      used.add(index);
    }
  }
  accepted.forEach((entry, index) => {
    if (!used.has(index)) {
      problems.push(`stale manual pair for ${name}: no unresolved definition at ${entry.file}: \`${entry.text}\``);
    }
  });
  return left;
}
